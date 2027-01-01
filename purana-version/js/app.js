/* Screen logic: reads the controls, shows the previews, offers the downloads. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const WORK = 500; // working pixels across the circle
  const MIN_GAP_MM = 9; // smallest distance between two inner nails
  const PRESETS = {
    40: { inner: 80, best: { rim: 240, lines: 4400 }, fast: { rim: 200, lines: 2400 } },
    50: { inner: 100, best: { rim: 300, lines: 5500 }, fast: { rim: 240, lines: 3000 } },
    60: { inner: 120, best: { rim: 360, lines: 6600 }, fast: { rim: 288, lines: 3600 } },
  };
  const QUALITY_THREAD = { best: '0.1', fast: '0.15' };
  const MODES = {
    mono: { canvas: '#ffffff', colours: [['Kala', '#111111']] },
    grey: { canvas: '#b4b4b4', colours: [['Kala', '#111111'], ['Grey', '#6b6b6b'], ['Safed', '#ffffff']] },
    colour: {
      canvas: '#ffffff',
      colours: [['Kala', '#111111'], ['Laal', '#c4262e'], ['Neela', '#1c5fb5'], ['Peela', '#f0c419'], ['Safed', '#ffffff']],
    },
  };

  const state = {
    image: null,
    inner: [], // {x, y} in mm
    edited: false,
    colours: [],
    result: null,
    info: null,
    running: false,
    cancel: false,
    target: null,
    focus: null,
    face: null, // {x, top, w} in photo pixels
    oval: false, // the last look had to fall back to the oval
    weight: null,
    moves: [], // {a, b, color}: one entry per line, in order
    step: 0,
    timer: null,
  };

  const work = document.createElement('canvas');
  work.width = work.height = WORK;
  const workCtx = work.getContext('2d', { willReadFrequently: true });
  const source = $('source');
  const sctx = source.getContext('2d');
  const preview = $('preview');
  const pctx = preview.getContext('2d');

  const num = (id) => {
    const el = $(id);
    const v = Number(el.value);
    const min = el.min === '' ? -Infinity : Number(el.min);
    const max = el.max === '' ? Infinity : Number(el.max);
    return Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
  };
  const diameterMm = () => ($('size').value === 'custom' ? num('customCm') : Number($('size').value)) * 10;
  const threadMm = () => Number($('thread').value);
  const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const rimList = () => Engine.rimNails(Math.round(num('rim')), diameterMm());
  const allNails = () => rimList().concat(Engine.labelInner(state.inner));

  /* ---------- photo ---------- */

  function readPhoto() {
    workCtx.fillStyle = '#fff';
    workCtx.fillRect(0, 0, WORK, WORK);
    const img = state.image;
    const scale = photoScale();
    const w = img.width * scale;
    const h = img.height * scale;
    workCtx.drawImage(img, (WORK - w) / 2 + num('panX') * WORK * num('zoom'), (WORK - h) / 2 + num('panY') * WORK * num('zoom'), w, h);
    const data = workCtx.getImageData(0, 0, WORK, WORK).data;
    const rgb = new Float32Array(WORK * WORK * 3);
    for (let i = 0; i < WORK * WORK; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * 4 + k] / 255;
    return rgb;
  }

  const FACE_VIEW = 1.55; // circle diameter, in face widths

  function photoScale() { return (WORK / Math.min(state.image.width, state.image.height)) * num('zoom'); }

  function findFace() {
    const img = state.image;
    const small = document.createElement('canvas');
    small.width = 150;
    small.height = Math.max(1, Math.round((150 * img.height) / img.width));
    const ctx = small.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, small.width, small.height);
    const data = ctx.getImageData(0, 0, small.width, small.height).data;
    const rgb = new Float32Array(small.width * small.height * 3);
    for (let i = 0; i < small.width * small.height; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * 4 + k] / 255;
    const f = Engine.findFace(rgb, small.width, small.height);
    const s = img.width / 150;
    return f && { x: f.x * s, top: f.top * s, w: f.w * s };
  }

  /* Finds the face, fills the circle with it and sets the light. */
  function setUpPhoto() {
    const img = state.image;
    state.face = findFace();
    const f = state.face;
    const side = Math.min(img.width, img.height);
    $('zoom').value = f ? side / (FACE_VIEW * f.w) : 1;
    $('panX').value = f ? (img.width / 2 - f.x) / side : 0;
    $('panY').value = f ? (img.height / 2 - f.top - 0.6 * f.w) / side : 0;
    $('faceNote').textContent = f
      ? 'Chehra mil gaya aur circle mein bara kar diya gaya.'
      : 'Chehra khud nahi mila. Zoom aur upar / neeche se chehre ko circle mein bara karein, aur Style mein "Ghana background" chunein.';
    autoTune();
  }

  /* The face as it lies in the working picture. */
  function faceInView() {
    const s = photoScale();
    const f = state.face;
    return {
      x: (f.x - state.image.width / 2) * s + WORK / 2 + num('panX') * WORK * num('zoom'),
      top: (f.top - state.image.height / 2) * s + WORK / 2 + num('panY') * WORK * num('zoom'),
      w: f.w * s,
    };
  }

  const usesPortrait = () => $('look').value === 'auto' && state.face && $('mode').value !== 'colour';

  function autoTune() {
    if (usesPortrait()) { // the portrait look does its own light
      $('bright').value = 0;
      $('contrast').value = 1;
      return;
    }
    const { bright, contrast } = Engine.autoLevels(Engine.toGray(readPhoto()), WORK);
    $('bright').value = bright;
    $('contrast').value = contrast;
  }

  function computeTarget() {
    const b = num('bright');
    const c = num('contrast');
    state.weight = null;
    if (usesPortrait()) {
      state.focus = null;
      showLookOptions();
      const made = Engine.portrait(readPhoto(), WORK, faceInView(), {
        level: 1 - num('darkness'), sharp: num('sharp'), bright: b, contrast: c, skin: num('skin'),
      });
      state.target = made.target;
      state.weight = made.weight;
      return;
    }
    let rgb = readPhoto().map((v) => Math.min(1, Math.max(0, (v - 0.5) * c + 0.5 + b)));
    if ($('mode').value !== 'colour') {
      const g = Engine.toGray(rgb);
      for (let i = 0; i < g.length; i++) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = g[i];
    }
    rgb = applyLook(rgb);
    state.target = Engine.sharpen(rgb, WORK, num('sharp'));
  }

  function showLookOptions() {
    const look = $('look').value;
    const face = usesPortrait();
    const masked = look === 'dark' || look === 'light';
    $('lookOptions').hidden = !face && !masked;
    $('levelRow').hidden = !face && look !== 'dark';
    $('skinRow').hidden = !face;
    $('maskRow').hidden = !masked;
    $('maskNote').hidden = !masked;
    $('ovalRows').hidden = !masked || !state.oval;
  }

  function applyLook(rgb) {
    const look = $('look').value;
    state.focus = null;
    showLookOptions();
    if (look === 'plain') return rgb;
    const { mask, used } = Engine.subjectMask(rgb, WORK, {
      mode: look === 'auto' ? 'auto' : $('maskMode').value,
      oval: { x: num('ovalX'), y: num('ovalY'), w: num('ovalW'), h: num('ovalH') },
    });
    if (look === 'auto') return used === 'auto' ? whitenLightBackground(rgb, mask) : rgb;
    state.oval = used === 'oval';
    showLookOptions();
    $('maskNote').textContent = $('maskMode').value === 'auto' && used === 'oval'
      ? 'Background saada nahi mila, is liye oval istemal ho raha hai. Isay chehre par set karein.'
      : '';
    state.focus = mask;
    return Engine.styleTarget(rgb, mask, look === 'light' ? 1 : 1 - num('darkness'));
  }

  /* A plain light wall becomes pure white, so that no thread is spent on it. Dark ones stay. */
  function whitenLightBackground(rgb, mask) {
    const gray = Engine.toGray(rgb);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] < 0.05) { sum += gray[i]; n++; }
    if (!n || sum / n < 0.5) return rgb;
    return rgb.map((v, i) => { const m = mask[(i / 3) | 0]; return m * v + 1 - m; });
  }

  function autoNails() {
    state.edited = false;
    if (!state.target) return;
    state.inner = Engine.innerNails(Engine.toGray(state.target), WORK, diameterMm(), Math.round(num('inner')), MIN_GAP_MM);
  }

  function suggestSize() {
    const e = Engine.edges(Engine.toGray(state.target), WORK);
    let detail = 0;
    let total = 0;
    for (let y = 0; y < WORK; y++) {
      for (let x = 0; x < WORK; x++) {
        if (Math.hypot(x - WORK / 2, y - WORK / 2) > WORK / 2) continue;
        total++;
        if (e[y * WORK + x] > 0.25) detail++;
      }
    }
    const share = detail / total;
    const cm = share < 0.05 ? 40 : share < 0.11 ? 50 : 60;
    $('suggest').textContent = `Is photo ke liye andaza: ${cm} cm (tafseel ${Math.round(share * 100)}%).`;
  }

  /* ---------- drawing ---------- */

  function drawSource() {
    const W = source.width;
    sctx.clearRect(0, 0, W, W);
    sctx.fillStyle = '#fff';
    sctx.fillRect(0, 0, W, W);
    const D = diameterMm();
    const scale = (W - 20) / D;
    if (state.target) {
      const img = workCtx.createImageData(WORK, WORK);
      for (let i = 0; i < WORK * WORK; i++) {
        for (let k = 0; k < 3; k++) img.data[i * 4 + k] = state.target[i * 3 + k] * 255;
        img.data[i * 4 + 3] = 255;
      }
      const tmp = document.createElement('canvas');
      tmp.width = tmp.height = WORK;
      tmp.getContext('2d').putImageData(img, 0, 0);
      sctx.save();
      sctx.beginPath();
      sctx.arc(W / 2, W / 2, (W - 20) / 2, 0, Math.PI * 2);
      sctx.clip();
      sctx.drawImage(tmp, 10, 10, W - 20, W - 20);
      sctx.restore();
    }
    const dot = (n, r, colour) => {
      sctx.beginPath();
      sctx.arc(W / 2 + n.x * scale, W / 2 + n.y * scale, r, 0, Math.PI * 2);
      sctx.fillStyle = colour;
      sctx.fill();
    };
    rimList().forEach((n, i) => dot(n, 2.5, i === 0 ? '#2563eb' : '#8a5a2b'));
    state.inner.forEach((n) => dot(n, 4.5, '#e11d48'));
    $('nailCount').textContent = `Frame: ${Math.round(num('rim'))} nails, andar: ${state.inner.length} nails` +
      (state.edited ? ' (aap ne badli hain)' : '') + '. Neeli nail = N1.';
  }

  function paintBoard(ctx, W, info = state.info) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, W);
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, (W - 20) / 2, 0, Math.PI * 2);
    ctx.fillStyle = info.canvas;
    ctx.fill();
  }

  function paintLines(ctx, W, from, to, info = state.info, moves = state.moves) {
    const { nails, diameter, colors } = info;
    const scale = (W - 20) / diameter;
    ctx.lineWidth = info.threadMm * scale;
    // one stroke per line, so that crossing threads build up darkness as real ones do
    for (let i = from; i < to; i++) {
      const m = moves[i];
      ctx.strokeStyle = colors[m.color].hex;
      ctx.beginPath();
      ctx.moveTo(W / 2 + nails[m.a].x * scale, W / 2 + nails[m.a].y * scale);
      ctx.lineTo(W / 2 + nails[m.b].x * scale, W / 2 + nails[m.b].y * scale);
      ctx.stroke();
    }
  }

  // finished lines are kept on a hidden canvas, so the next step only has to add one line
  const laid = document.createElement('canvas');
  laid.width = laid.height = preview.width;
  const lctx = laid.getContext('2d');
  let laidSteps = -1;

  function drawPreview() {
    const W = preview.width;
    if (!state.result) {
      laidSteps = -1;
      pctx.fillStyle = '#fff';
      pctx.fillRect(0, 0, W, W);
      return;
    }
    if (laidSteps < 0 || laidSteps > state.step) {
      paintBoard(lctx, W);
      laidSteps = 0;
    }
    paintLines(lctx, W, laidSteps, state.step);
    laidSteps = state.step;
    pctx.drawImage(laid, 0, 0);

    const { nails, diameter } = state.info;
    const scale = (W - 20) / diameter;
    const spot = (n, r, colour) => {
      pctx.beginPath();
      pctx.arc(W / 2 + n.x * scale, W / 2 + n.y * scale, r, 0, Math.PI * 2);
      pctx.fillStyle = colour;
      pctx.fill();
    };
    pctx.strokeStyle = '#c99a62';
    pctx.lineWidth = 6;
    pctx.beginPath();
    pctx.arc(W / 2, W / 2, (W - 8) / 2, 0, Math.PI * 2);
    pctx.stroke();
    const move = state.moves[state.step];
    if (!move) return;
    nails.forEach((n) => spot(n, 3, '#8a5a2b'));
    const a = nails[move.a];
    const b = nails[move.b];
    pctx.strokeStyle = '#e11d48';
    pctx.lineWidth = 5;
    pctx.beginPath();
    pctx.moveTo(W / 2 + a.x * scale, W / 2 + a.y * scale);
    pctx.lineTo(W / 2 + b.x * scale, W / 2 + b.y * scale);
    pctx.stroke();
    spot(a, 13, '#15803d');
    spot(b, 16, '#e11d48');
  }

  /* ---------- practice ---------- */

  function patternId() {
    let h = 7;
    for (const m of state.moves) h = (h * 31 + m.b) | 0;
    return `string-art-step-${state.moves.length}-${h}`;
  }

  // storage can be switched off in the browser; the tool works without it
  const remember = (step) => { try { localStorage.setItem(patternId(), String(step)); } catch (e) { /* not kept */ } };
  const recall = () => { try { return Number(localStorage.getItem(patternId())) || 0; } catch (e) { return 0; } };

  function movesOf(info) {
    const moves = [];
    for (const s of info.segments) {
      for (let i = 1; i < s.path.length; i++) moves.push({ a: s.path[i - 1], b: s.path[i], color: s.color });
    }
    return moves;
  }

  function showPattern(info, lines) {
    state.info = info;
    state.result = { lines, segments: info.segments };
    state.moves = movesOf(info);
    laidSteps = -1;
    showStats();
    $('results').hidden = false;
    $('practice').hidden = false;
    $('step').max = $('jump').max = state.moves.length;
    setStep(state.moves.length);
  }

  function setStep(n, mark) {
    const total = state.moves.length;
    state.step = Math.min(total, Math.max(0, Math.round(n) || 0));
    const move = state.moves[state.step];
    const last = state.moves[total - 1];
    const label = (i) => state.info.nails[i].label;
    $('step').value = state.step;
    $('fromNail').textContent = move ? label(move.a) : label(last.b);
    $('toNail').textContent = move ? label(move.b) : 'Mukammal';
    const many = state.info.colors.length > 1 && move ? `Dhaaga: ${state.info.colors[move.color].name}. ` : '';
    const ahead = state.moves.slice(state.step + 1, state.step + 7).map((m) => label(m.b)).join(', ');
    $('upcoming').textContent = many + (ahead ? `Us ke baad: ${ahead}` : '');
    $('stepText').textContent = `Step ${state.step} / ${total} (${((state.step / total) * 100).toFixed(1)}%)`;
    if (mark) remember(state.step);
    drawPreview();
  }

  function say() {
    const move = state.moves[state.step];
    if (!$('voice').checked || !move || !('speechSynthesis' in window)) return;
    const nail = state.info.nails[move.b];
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(nail.rim ? nail.label.slice(1) : `I ${nail.label.slice(1)}`));
  }

  function stop() {
    clearTimeout(state.timer);
    state.timer = null;
    $('play').textContent = 'Chalao';
  }

  function tick() {
    const ms = Number($('speed').value);
    setStep(state.step + Math.max(1, Math.round(33 / ms)), true);
    if (ms >= 1000) say();
    if (state.step >= state.moves.length) return stop();
    state.timer = setTimeout(tick, Math.max(33, ms));
  }

  function play() {
    if (state.timer) return stop();
    if (state.step >= state.moves.length) setStep(0);
    $('play').textContent = 'Ruko';
    const ms = Number($('speed').value);
    if (ms >= 1000) say();
    state.timer = setTimeout(tick, Math.max(33, ms));
  }

  function go(n) {
    stop();
    setStep(n, true);
    say();
  }

  /* ---------- changes ---------- */

  function invalidate() {
    markSample(null);
    state.result = null;
    state.cancel = true;
    stop();
    $('results').hidden = true;
    $('practice').hidden = true;
    if (!state.running) {
      $('status').textContent = state.image ? 'Tayyar. "Linkage banayein" dabayein.' : 'Pehle photo select karein.';
    }
    drawPreview();
  }

  function showGap() {
    $('gap').textContent = `Nails ke beech gap: ${((Math.PI * diameterMm()) / Math.round(num('rim'))).toFixed(1)} mm`;
  }


  function refresh(renail) {
    invalidate();
    showGap();
    if (state.image) {
      computeTarget();
      if (renail && !state.edited) autoNails();
      suggestSize();
    }
    drawSource();
  }

  function renderColours() {
    const box = $('colours');
    box.textContent = '';
    state.colours.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'colour-row';
      const pick = document.createElement('input');
      pick.type = 'color';
      pick.value = c.hex;
      pick.setAttribute('aria-label', `Dhaaga ${i + 1} ka rang`);
      pick.addEventListener('input', () => { c.hex = pick.value; invalidate(); });
      const name = document.createElement('input');
      name.type = 'text';
      name.value = c.name;
      name.setAttribute('aria-label', `Dhaaga ${i + 1} ka naam`);
      name.addEventListener('input', () => { c.name = name.value; invalidate(); });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'secondary';
      del.textContent = 'x';
      del.setAttribute('aria-label', `${c.name} hatayein`);
      del.disabled = state.colours.length === 1;
      del.addEventListener('click', () => { state.colours.splice(i, 1); renderColours(); invalidate(); });
      row.append(pick, name, del);
      box.append(row);
    });
  }

  function setMode() {
    const m = MODES[$('mode').value];
    state.colours = m.colours.map(([name, hex]) => ({ name, hex }));
    $('canvasColour').value = m.canvas;
    renderColours();
    if (state.image) autoTune();
    refresh(false);
  }

  /* ---------- solving ---------- */

  const nextTick = () => new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
    ch.port2.postMessage(0);
  });

  /* Everything the solver needs, taken from the controls as they stand. */
  function makeJob() {
    const nails = allNails();
    const colors = state.colours.map((c) => ({ name: c.name.trim() || 'Dhaaga', hex: c.hex, rgb: hexToRgb(c.hex) }));
    const canvas = $('canvasColour').value;
    return {
      opts: {
        target: state.target, focus: state.focus, weight: state.weight, size: WORK, diameter: diameterMm(), nails,
        threadMm: threadMm(), background: hexToRgb(canvas), colors, maxLines: Math.round(num('lines')),
      },
      info: { diameter: diameterMm(), threadMm: threadMm(), nails, colors, canvas, segments: [], summary: [] },
    };
  }

  async function generate() {
    if (!state.image || state.running) return;
    state.running = true;
    state.cancel = false;
    $('generate').disabled = true;
    $('cancel').hidden = false;
    $('progress').hidden = false;
    $('progress').value = 0;
    stop();
    $('results').hidden = true;
    $('practice').hidden = true;
    state.result = null;
    drawPreview();

    const job = makeJob();
    try {
      const result = await Engine.solve({
        ...job.opts,
        onProgress: (p, lines) => {
          $('progress').value = p;
          $('status').textContent = `${lines} lines, ${Math.round(p * 100)}%...`;
        },
        pause: async () => {
          await nextTick();
          if (state.cancel) throw new Error('cancelled');
        },
      });
      if (state.cancel) throw new Error('cancelled');
      if (!result.lines) {
        $('status').textContent = 'Koi line nahi bani. Contrast barhayein ya dhaage aur canvas ka rang badlein.';
        return;
      }
      showPattern({ ...job.info, segments: result.segments }, result.lines);
      $('status').textContent = `Ho gaya: ${result.lines} lines.`;
    } catch (err) {
      if (err.message === 'cancelled') {
        $('status').textContent = 'Rok diya.';
      } else {
        $('status').textContent = /same colour/.test(err.message)
          ? 'Dhaage aur canvas ka rang ek jaisa hai. Koi ek badlein.'
          : `Masla: ${err.message}`;
        console.error(err);
      }
    } finally {
      state.running = false;
      $('generate').disabled = !state.image;
      $('cancel').hidden = true;
      $('progress').hidden = true;
    }
  }

  /* ---------- samples ---------- */

  const SETTINGS = ['zoom', 'panX', 'panY', 'bright', 'contrast', 'sharp', 'look', 'darkness', 'skin', 'quality', 'rim', 'inner', 'lines', 'thread'];
  const NUMERIC = new Set(['zoom', 'panX', 'panY', 'bright', 'contrast', 'sharp', 'darkness', 'skin']);
  let run = null; // the samples being made now

  const readSettings = () => Object.fromEntries(SETTINGS.map((id) => [id, NUMERIC.has(id) ? num(id) : $(id).value]));
  const writeSettings = (v) => { for (const id of SETTINGS) $(id).value = v[id]; };

  /* Solves in a background worker, so that the page stays usable. */
  function solveInWorker(current, opts, onProgress) {
    return new Promise((resolve, reject) => {
      const code = `const Engine = ${Engine.source};
        onmessage = async (e) => {
          try {
            const result = await Engine.solve({ ...e.data, onProgress: (p) => postMessage({ p }) });
            postMessage({ result });
          } catch (err) { postMessage({ error: err.message }); }
        };`;
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      let worker;
      const end = (fn, value) => { current.workers.delete(stopWorker); worker.terminate(); URL.revokeObjectURL(url); fn(value); };
      const stopWorker = () => end(reject, new Error('cancelled'));
      try { worker = new Worker(url); } catch (err) { URL.revokeObjectURL(url); reject(new Error('no worker')); return; }
      current.workers.add(stopWorker);
      worker.onerror = () => end(reject, new Error('no worker'));
      worker.onmessage = (e) => {
        if (e.data.result) end(resolve, e.data.result);
        else if (e.data.error) end(reject, new Error(e.data.error));
        else onProgress(e.data.p);
      };
      worker.postMessage(opts);
    });
  }

  async function solveSample(current, opts, onProgress) {
    try {
      return await solveInWorker(current, opts, onProgress);
    } catch (err) {
      if (err.message !== 'no worker') throw err;
      const pause = async () => { await nextTick(); if (current.stopped) throw new Error('cancelled'); };
      return Engine.solve({ ...opts, onProgress, pause }); // the browser allows no workers here
    }
  }

  /* Builds the job of one sample without disturbing what the user sees. */
  function prepareSample(sample) {
    const keep = readSettings();
    const held = { inner: state.inner, edited: state.edited, target: state.target, weight: state.weight, focus: state.focus, oval: state.oval };
    applySample(sample);
    const job = makeJob();
    sample.inner = state.inner;
    writeSettings(keep);
    Object.assign(state, held);
    showLookOptions();
    return job;
  }

  function applySample(sample) {
    writeSettings({ ...sample.base, ...sample.set });
    if (sample.preset) applyPreset();
    if (sample.set.look) autoTune();
    computeTarget();
    if (sample.inner) state.inner = sample.inner;
    else if (num('inner') > 0 && !state.edited) autoNails();
    else if (num('inner') === 0 && !state.edited) state.inner = [];
  }

  function markSample(card) {
    for (const el of $('sampleGrid').children) el.setAttribute('aria-pressed', String(el === card));
  }

  function pickSample(sample) {
    if (state.running) state.cancel = true;
    invalidate();
    state.edited = false;
    applySample(sample);
    drawSource();
    showGap();
    showPattern({ ...sample.info, summary: [] }, sample.lines);
    markSample(sample.card);
    $('status').textContent = `Chuna gaya: ${sample.title}. Neeche se PDF download karein, ya sliders se aur badlein.`;
  }

  function sampleCard(sample) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sample';
    card.disabled = true;
    card.setAttribute('aria-pressed', 'false');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 600;
    canvas.setAttribute('aria-hidden', 'true');
    const title = document.createElement('strong');
    title.textContent = sample.title;
    const note = document.createElement('span');
    note.textContent = sample.note;
    const stats = document.createElement('span');
    stats.textContent = 'Intezar...';
    card.append(canvas, title, note, stats);
    card.addEventListener('click', () => { if (run) run.picked = true; pickSample(sample); });
    Object.assign(sample, { card, canvas, stats });
    return card;
  }

  function stopSamples() {
    if (!run) return;
    run.stopped = true;
    [...run.workers].forEach((stop) => stop());
    run = null;
  }

  async function makeSamples(fresh) {
    if (!state.image) return;
    stopSamples();
    const current = { stopped: false, picked: false, workers: new Set() };
    run = current;
    const base = readSettings();
    const samples = Variants.list(base, Boolean(usesPortrait())).map((v) => ({ ...v, base }));
    if (fresh !== true) Object.assign(samples[0], { title: 'Abhi wali', note: 'Jo settings abhi lagi hain' });
    $('samples').hidden = false;
    $('stopSamples').hidden = false;
    $('sampleGrid').replaceChildren(...samples.map(sampleCard));
    let done = 0;
    const note = () => { $('sampleNote').textContent = `${done} / ${samples.length} tayyar...`; };
    note();
    const queue = samples.slice();
    const work = async () => {
      while (queue.length && !current.stopped) {
        const sample = queue.shift();
        try {
          await nextTick();
          const job = prepareSample(sample);
          const result = await solveSample(current, job.opts, (p) => { sample.stats.textContent = `${Math.round(p * 100)}%`; });
          if (current.stopped) return;
          if (!result.lines) { sample.stats.textContent = 'Koi line nahi bani'; continue; }
          sample.lines = result.lines;
          sample.info = { ...job.info, segments: result.segments };
          // drawn large and shrunk, so that the fine threads blend as they do from a distance
          const large = document.createElement('canvas');
          large.width = large.height = 1200;
          const ctx = large.getContext('2d');
          paintBoard(ctx, 1200, sample.info);
          paintLines(ctx, 1200, 0, result.lines, sample.info, movesOf(sample.info));
          const small = sample.canvas.getContext('2d');
          small.imageSmoothingQuality = 'high';
          small.drawImage(large, 0, 0, 600, 600);
          const t = totals(sample.info, result.lines);
          sample.stats.textContent = `${result.lines} lines, ${Math.ceil(t.total)} m, ${t.hours.toFixed(1)} ghante`;
          sample.card.disabled = false;
          done++;
          note();
          if (sample === samples[0] && !current.picked && !state.result) pickSample(sample);
        } catch (err) {
          if (current.stopped) return;
          sample.stats.textContent = `Masla: ${err.message}`;
          console.error(err);
        }
      }
    };
    const lanes = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2));
    await Promise.all(Array.from({ length: lanes }, work));
    if (run !== current) return;
    run = null;
    $('stopSamples').hidden = true;
    $('sampleNote').textContent = `${done} namoone tayyar. Click karne se bara ho kar neeche khulega.`;
  }

  /* ---------- results ---------- */

  function totals(info, lines) {
    const metres = Engine.threadLengths(info.segments, info.nails, info.colors.length);
    return {
      metres,
      total: metres.reduce((a, b) => a + b, 0),
      hours: (lines * 7 + info.nails.length * 40) / 3600,
    };
  }

  function showStats() {
    const { info, result } = state;
    const { metres, total, hours } = totals(info, result.lines);
    const rimCount = info.nails.filter((n) => n.rim).length;
    const rows = [
      ['Size (diameter)', `${info.diameter / 10} cm`],
      ['Nails', `${info.nails.length} (frame ${rimCount}, andar ${info.nails.length - rimCount})`],
      ['Frame nails ka gap', `${((Math.PI * info.diameter) / rimCount).toFixed(1)} mm`],
      ['Lines', String(result.lines)],
      ...info.colors.map((c, i) => [`Dhaaga: ${c.name}`, `${Math.ceil(metres[i])} m`]),
      ['Dhaaga kul (10% extra ke saath kharidein)', `${Math.ceil(total * 1.1)} m`],
      ['Banane ka waqt (andaza)', `${hours.toFixed(1)} ghante`],
    ];
    const table = $('stats');
    table.textContent = '';
    for (const [k, v] of rows) {
      const tr = table.insertRow();
      tr.insertCell().textContent = k;
      tr.insertCell().textContent = v;
    }
    info.summary = [
      `Size: ${info.diameter / 10} cm, frame nails: ${rimCount}, andar nails: ${info.nails.length - rimCount}`,
      `Lines: ${result.lines}, dhaaga: ${Math.ceil(total)} m, motai: ${info.threadMm} mm`,
      'N = frame wali nail, I = andar wali nail',
    ];
    const cost = num('costBoard') + (num('costThread') * total * 1.1) / 1000 +
      (num('costNails') * info.nails.length) / 100 + num('costHour') * hours;
    $('total').textContent = `Ek piece ki andazan laagat: ${Math.round(cost).toLocaleString('en-US')}`;
  }

  function download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ---------- nail editing ---------- */

  let drag = null;

  function pointerMm(ev) {
    const box = source.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * source.width;
    const py = ((ev.clientY - box.top) / box.height) * source.height;
    const scale = (source.width - 20) / diameterMm();
    return { x: (px - source.width / 2) / scale, y: (py - source.width / 2) / scale, tolerance: 9 / scale };
  }

  source.addEventListener('pointerdown', (ev) => {
    if (!state.image || ev.button !== 0) return;
    const p = pointerMm(ev);
    let index = -1;
    let best = p.tolerance;
    state.inner.forEach((n, i) => {
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d <= best) { best = d; index = i; }
    });
    if (index < 0 && Math.hypot(p.x, p.y) > diameterMm() / 2 - 5) return;
    drag = { index, start: p, moved: false };
    source.setPointerCapture(ev.pointerId);
  });

  source.addEventListener('pointermove', (ev) => {
    if (!drag || drag.index < 0) return;
    const p = pointerMm(ev);
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < p.tolerance / 2) return;
    if (Math.hypot(p.x, p.y) > diameterMm() / 2 - 5) return;
    drag.moved = true;
    state.inner[drag.index] = { x: p.x, y: p.y };
    state.edited = true;
    drawSource();
  });

  source.addEventListener('pointerup', () => {
    if (!drag) return;
    if (drag.index < 0) state.inner.push({ x: drag.start.x, y: drag.start.y });
    else if (!drag.moved) state.inner.splice(drag.index, 1);
    state.edited = true;
    drag = null;
    invalidate();
    drawSource();
  });

  source.addEventListener('pointercancel', () => { drag = null; });

  /* ---------- controls ---------- */

  $('file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      state.image = await createImageBitmap(file);
    } catch (err) {
      $('status').textContent = 'Ye file khul nahi saki. JPG ya PNG try karein.';
      return;
    }
    state.edited = false;
    $('generate').disabled = state.running;
    $('autoTune').disabled = false;
    for (const id of ['sharp', 'look', 'darkness', 'skin', 'quality']) resetControl($(id));
    applyPreset();
    setUpPhoto();
    refresh(true);
    makeSamples(true);
  });

  function resetControl(el) {
    if (el.tagName === 'SELECT') el.selectedIndex = [...el.options].findIndex((o) => o.defaultSelected);
    else el.value = el.defaultValue;
  }

  $('moreSamples').addEventListener('click', makeSamples);
  $('stopSamples').addEventListener('click', () => {
    stopSamples();
    $('stopSamples').hidden = true;
    $('sampleNote').textContent = 'Rok diya. Jo tayyar hain un mein se chun sakte hain.';
    for (const el of $('sampleGrid').children) if (el.disabled) el.lastChild.textContent = 'Nahi bana';
  });

  for (const id of ['zoom', 'panX', 'panY', 'bright', 'contrast', 'sharp', 'darkness', 'skin', 'ovalW', 'ovalH', 'ovalX', 'ovalY']) $(id).addEventListener('input', () => refresh(true));

  $('size').addEventListener('change', () => {
    const before = state.lastDiameter;
    $('customRow').hidden = $('size').value !== 'custom';
    applyPreset();
    resize(before);
    makeSamples(); // the old samples were for another size
  });

  function applyPreset() {
    const base = PRESETS[$('size').value] || PRESETS[50];
    const q = $('quality').value;
    $('rim').value = base[q].rim;
    $('lines').value = base[q].lines;
    $('thread').value = QUALITY_THREAD[q];
    $('inner').value = $('look').value === 'light' ? base.inner : 0;
  }

  $('quality').addEventListener('change', () => { applyPreset(); refresh(true); });
  $('look').addEventListener('change', () => {
    applyPreset();
    if (state.image) autoTune();
    state.edited = false;
    state.inner = [];
    refresh(true);
  });
  $('autoTune').addEventListener('click', () => { setUpPhoto(); refresh(true); });
  $('maskMode').addEventListener('change', () => refresh(true));
  $('customCm').addEventListener('change', () => { resize(state.lastDiameter); makeSamples(); });

  /* Nails moved by hand keep their place on the face when the size changes. */
  function resize(before) {
    const after = diameterMm();
    if (state.edited) state.inner = state.inner.map((n) => ({ x: (n.x * after) / before, y: (n.y * after) / before }));
    state.lastDiameter = after;
    refresh(true);
  }

  $('rim').addEventListener('change', () => { $('rim').value = Math.round(num('rim')); refresh(false); });
  $('inner').addEventListener('change', () => {
    $('inner').value = Math.round(num('inner'));
    state.edited = false;
    refresh(true);
  });
  $('lines').addEventListener('change', invalidate);
  $('thread').addEventListener('change', invalidate);
  $('canvasColour').addEventListener('input', invalidate);
  $('mode').addEventListener('change', () => { setMode(); makeSamples(); });
  $('addColour').addEventListener('click', () => {
    state.colours.push({ name: `Rang ${state.colours.length + 1}`, hex: '#2e7d32' });
    renderColours();
    invalidate();
  });
  $('autoNails').addEventListener('click', () => { autoNails(); invalidate(); drawSource(); });
  $('clearNails').addEventListener('click', () => { state.inner = []; state.edited = true; invalidate(); drawSource(); });
  $('generate').addEventListener('click', generate);
  $('cancel').addEventListener('click', () => { state.cancel = true; });
  for (const id of ['costBoard', 'costThread', 'costNails', 'costHour']) {
    $(id).addEventListener('input', () => { if (state.result) showStats(); });
  }

  const cm = () => state.info.diameter / 10;
  $('dlTemplate').addEventListener('click', () => download(`template-${cm()}cm.pdf`, Output.templatePdf(state.info, { tiled: false }), 'application/pdf'));
  $('dlTiles').addEventListener('click', () => download(`template-${cm()}cm-A4.pdf`, Output.templatePdf(state.info, { tiled: true }), 'application/pdf'));
  $('dlLinkPdf').addEventListener('click', () => download(`linkage-${cm()}cm.pdf`, Output.linkagePdf(state.info), 'application/pdf'));
  $('dlLinkTxt').addEventListener('click', () => download(`linkage-${cm()}cm.txt`, Output.linkageText(state.info), 'text/plain'));

  $('dlPattern').addEventListener('click', () => download(`pattern-${cm()}cm.json`, Output.patternJson(state.info), 'application/json'));
  $('dlPng').addEventListener('click', () => {
    const big = document.createElement('canvas');
    big.width = big.height = 2400;
    const ctx = big.getContext('2d');
    paintBoard(ctx, 2400);
    paintLines(ctx, 2400, 0, state.moves.length);
    big.toBlob((blob) => download(`string-art-${cm()}cm.png`, blob, 'image/png'));
  });
  $('openPattern').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      if (state.running) throw new Error('Pehle chalta hua kaam rokein.');
      const info = Output.parsePattern(await file.text());
      markSample(null);
      showPattern(info, info.segments.reduce((n, s) => n + s.path.length - 1, 0));
      const at = recall();
      setStep(at);
      $('status').textContent = at ? `Pattern khul gaya, aap step ${at} par the.` : 'Pattern khul gaya.';
    } catch (err) {
      $('status').textContent = err.message;
    }
    ev.target.value = '';
  });

  $('play').addEventListener('click', play);
  $('next').addEventListener('click', () => go(state.step + 1));
  $('prev').addEventListener('click', () => go(state.step - 1));
  $('first').addEventListener('click', () => go(0));
  $('last').addEventListener('click', () => { stop(); setStep(state.moves.length); }); // looking is not progress
  $('step').addEventListener('input', () => { stop(); setStep(Number($('step').value), true); });
  $('jump').addEventListener('change', () => go(num('jump')));
  document.addEventListener('keydown', (ev) => {
    if (!state.result || ev.target.closest('input, select, button')) return;
    if (ev.key === 'ArrowRight' || ev.key === ' ') { ev.preventDefault(); go(state.step + 1); }
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(state.step - 1); }
  });

  state.lastDiameter = diameterMm();
  setMode();
})();
