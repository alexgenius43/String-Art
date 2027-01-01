/* Screen logic: reads the controls, makes the designs, prepares the files and guides the winding. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const all = (selector, from = document) => [...from.querySelectorAll(selector)];
  const WORK = 500; // working pixels across the circle
  const DRAFT = 170; // the same while a slider or the photo is moving
  const MIN_GAP_MM = 9; // smallest distance between two inner nails
  const PAD = 20; // blank pixels round the circle in a picture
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
  // every control that shapes a design, with the name shown when it was changed
  const SETTINGS = {
    size: 'size', customCm: 'size', quality: 'kaam', look: 'andaz', maskMode: 'pehchan',
    zoom: 'zoom', panX: 'jagah', panY: 'jagah', bright: 'roshni', contrast: 'contrast', sharp: 'tafseel',
    darkness: 'background', skin: 'jild', ovalW: 'oval', ovalH: 'oval', ovalX: 'oval', ovalY: 'oval',
    mode: 'rang', canvasColour: 'canvas', thread: 'dhaaga', rim: 'nails', inner: 'nails', lines: 'lines',
  };
  const MODE_HINTS = {
    result: 'Ye dhaage ka andaza hai. "Door se dekhein" dabayein: string art door se hi saaf nazar aata hai.',
    compare: 'Laal line ko daayen baayen kheenchein. Ek taraf photo, doosri taraf dhaaga.',
    photo: 'Photo ko pakar kar khiskayein. Zoom: slider, do ungliyan, ya Ctrl / Cmd ke sath mouse wheel.',
    nails: 'Khaali jagah par click se nayi nail, nail par click se hatayein, pakar kar khiskayein. Neeli nail N1 hai.',
  };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  const state = {
    image: null,
    fileName: '',
    inner: [], // {x, y} in mm
    edited: false, // inner nails were changed by hand
    colours: [],
    target: null,
    size: WORK, // pixels across the target
    focus: null,
    weight: null,
    face: null, // {x, top, w} in photo pixels
    oval: false, // the last look had to fall back to the oval
    design: null, // the chosen design: {title, info, lines, settings?, colours?, inner?, edited?, card?}
    dirty: false, // the controls no longer match the chosen design
    seq: 0, // goes up with every choice and change, so that late results do not override newer wishes
    info: null, // the pattern of the chosen design
    moves: [], // {a, b, color}: one entry per line, in order
    step: 0,
    timer: null,
    gaps: [], // seconds between the last steps
    lastStepAt: 0,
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

  // storage can be switched off or full; the tool works without it
  const store = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } },
    remove(key) { try { localStorage.removeItem(key); } catch (e) { /* nothing kept */ } },
  };

  function make(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  }

  /* ---------- messages ---------- */

  let toastTimer = 0;
  function toast(text, action, run) {
    const [message, button] = $('toast').children;
    message.textContent = text;
    button.hidden = !action;
    button.textContent = action || '';
    button.onclick = () => { $('toast').hidden = true; run(); };
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, action ? 9000 : 5000);
  }

  /* ---------- screens ---------- */

  const view = () => document.body.dataset.view;

  function showView(name) {
    if (name !== 'welcome' && name !== 'design' && !state.info) return;
    if (view() === 'wind' && name !== 'wind') leaveBench();
    document.body.dataset.view = name;
    for (const el of all('.view')) el.hidden = el.id !== `view-${name}`;
    all('.top nav button').forEach((b) => {
      if (b.dataset.go === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    scrollTo(0, 0);
    if (name === 'welcome') openWelcome();
    else demo.stop();
    if (name === 'prep') openPrep();
    if (name === 'wind') openBench();
  }

  function updateNav() {
    for (const b of all('.top nav button')) b.disabled = b.dataset.go === 'design' ? !state.image && !state.info : !state.info;
  }

  /* ---------- photo ---------- */

  let res = WORK; // pixels across the circle in the sums below

  function readPhoto() {
    workCtx.fillStyle = '#fff';
    workCtx.fillRect(0, 0, res, res);
    const img = state.image;
    const scale = photoScale();
    const w = img.width * scale;
    const h = img.height * scale;
    workCtx.drawImage(img, (res - w) / 2 + num('panX') * res * num('zoom'), (res - h) / 2 + num('panY') * res * num('zoom'), w, h);
    const data = workCtx.getImageData(0, 0, res, res).data;
    const rgb = new Float32Array(res * res * 3);
    for (let i = 0; i < res * res; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * 4 + k] / 255;
    return rgb;
  }

  const FACE_VIEW = 1.55; // circle diameter, in face widths

  function photoScale() { return (res / Math.min(state.image.width, state.image.height)) * num('zoom'); }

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
      : 'Chehra khud nahi mila. Photo ko pakar kar chehre ko circle mein bara karein, aur Andaz mein "Ghana background" chunein.';
    autoTune();
  }

  /* The face as it lies in the working picture. */
  function faceInView() {
    const s = photoScale();
    const f = state.face;
    return {
      x: (f.x - state.image.width / 2) * s + res / 2 + num('panX') * res * num('zoom'),
      top: (f.top - state.image.height / 2) * s + res / 2 + num('panY') * res * num('zoom'),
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
    const { bright, contrast } = Engine.autoLevels(Engine.toGray(readPhoto()), res);
    $('bright').value = bright;
    $('contrast').value = contrast;
  }

  function computeTarget() {
    state.size = res;
    const b = num('bright');
    const c = num('contrast');
    state.weight = null;
    if (usesPortrait()) {
      state.focus = null;
      showLookOptions();
      const made = Engine.portrait(readPhoto(), res, faceInView(), {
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
    state.target = Engine.sharpen(rgb, res, num('sharp'));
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
    const { mask, used } = Engine.subjectMask(rgb, res, {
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

  /* The photo as the engine aims at it, and the nails when they are being edited. */
  function drawSource() {
    const W = source.width;
    sctx.fillStyle = '#fff';
    sctx.fillRect(0, 0, W, W);
    if (state.target) {
      const S = state.size;
      const img = workCtx.createImageData(S, S);
      for (let i = 0; i < S * S; i++) {
        for (let k = 0; k < 3; k++) img.data[i * 4 + k] = state.target[i * 3 + k] * 255;
        img.data[i * 4 + 3] = 255;
      }
      const tmp = document.createElement('canvas');
      tmp.width = tmp.height = S;
      tmp.getContext('2d').putImageData(img, 0, 0);
      sctx.save();
      sctx.beginPath();
      sctx.arc(W / 2, W / 2, (W - PAD) / 2, 0, Math.PI * 2);
      sctx.clip();
      sctx.drawImage(tmp, PAD / 2, PAD / 2, W - PAD, W - PAD);
      sctx.restore();
    }
    $('nailCount').textContent = `Frame ${Math.round(num('rim'))}, andar ${state.inner.length}${state.edited ? ' (aap ne badli hain)' : ''}`;
    if (mode() !== 'nails') return;
    const scale = (W - PAD) / diameterMm();
    const dot = (n, r, colour) => {
      sctx.beginPath();
      sctx.arc(W / 2 + n.x * scale, W / 2 + n.y * scale, r, 0, Math.PI * 2);
      sctx.fillStyle = colour;
      sctx.fill();
    };
    rimList().forEach((n, i) => dot(n, i ? 2.5 : 6, i ? '#8a5a2b' : '#1f6feb'));
    state.inner.forEach((n) => dot(n, 5, '#e11d48'));
  }

  function paintBoard(ctx, W, info, pad = PAD) {
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, (W - pad) / 2, 0, Math.PI * 2);
    ctx.fillStyle = info.canvas;
    ctx.fill();
  }

  function paintLines(ctx, W, from, to, info, moves, pad = PAD) {
    const { nails, diameter, colors } = info;
    const scale = (W - pad) / diameter;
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

  function paintWhole(canvas, info, moves) {
    const W = canvas.width;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, W);
    paintBoard(ctx, W, info);
    paintLines(ctx, W, 0, moves.length, info, moves);
  }

  /* Drawn large and shrunk, so that the fine threads blend as they do from a distance. */
  function paintSmall(canvas, info, moves) {
    const large = document.createElement('canvas');
    large.width = large.height = 1200;
    paintWhole(large, info, moves);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(large, 0, 0, canvas.width, canvas.height);
  }

  /* Winds a design on a canvas in the given time. Returns a function that stops it. */
  function animate(canvas, info, moves, ms, done = () => {}) {
    if (calm.matches) { paintWhole(canvas, info, moves); done(); return () => {}; }
    const W = canvas.width;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, W);
    paintBoard(ctx, W, info);
    let laid = 0;
    let start = 0;
    let frame = requestAnimationFrame(function draw(now) {
      start = start || now;
      const t = Math.min(1, (now - start) / ms);
      const upTo = Math.round(moves.length * t * t); // slow first lines, then faster
      paintLines(ctx, W, laid, upTo, info, moves);
      laid = upTo;
      if (t < 1) frame = requestAnimationFrame(draw);
      else done();
    });
    return () => cancelAnimationFrame(frame);
  }

  let stopPreview = () => {};
  function drawPreview(ms) {
    stopPreview();
    if (!state.info) { pctx.fillStyle = '#fff'; pctx.fillRect(0, 0, preview.width, preview.width); return; }
    if (ms) stopPreview = animate(preview, state.info, state.moves, ms);
    else paintWhole(preview, state.info, state.moves);
  }

  /* ---------- design screen ---------- */

  const mode = () => $('piece').dataset.mode;

  function setMode(name) {
    $('piece').dataset.mode = name;
    updateDesign();
    drawSource();
  }

  /* Brings every button and hint in line with the state. */
  function updateDesign() {
    const now = mode();
    const has = Boolean(state.info);
    for (const b of all('#modes button')) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === now));
      b.disabled = (b.dataset.mode !== 'photo' && b.dataset.mode !== 'nails' && !has) || (b.dataset.mode !== 'result' && !state.image);
    }
    $('stageHint').textContent = MODE_HINTS[now];
    $('nailTools').hidden = now !== 'nails';
    $('viewTools').hidden = now === 'nails';
    $('far').disabled = $('replay').disabled = !has;
    $('controls').hidden = !state.image;
    $('panelNote').hidden = Boolean(state.image);

    const busy = Boolean(making);
    const waiting = !busy && Boolean(run && run.auto && run.seq === state.seq); // the first sample will be shown when ready
    const ask = state.dirty && !busy && !waiting;
    $('dock').classList.toggle('dirty', ask);
    $('generate').hidden = $('resample').hidden = !ask;
    $('revert').hidden = !state.dirty || busy || !state.design;
    $('choose').hidden = state.dirty || busy || !has;
    $('cancel').hidden = $('progress').hidden = !busy;
    $('moreSamples').hidden = Boolean(run) || !state.image;
    $('moreSamples').disabled = state.dirty || !state.design;
    $('stopSamples').hidden = !run;
    $('pieceName').textContent = busy ? 'Design ban raha hai'
      : waiting ? 'Namoone ban rahe hain' : state.dirty ? 'Settings badal gayin' : state.design ? state.design.title : '';
    updateNav();
  }

  const say = (text) => { $('status').textContent = text; };

  function describe(design) {
    const t = totals(design.info, design.lines);
    return `${design.lines} lines, ${Math.ceil(t.total)} m dhaaga, andazan ${Bench.duration(t.hours * 3600)}`;
  }

  /* The controls were changed by the user. The chosen design stays until a new one is ready. */
  function changed(showPhoto = true) {
    if (!state.image) return;
    state.seq++;
    state.dirty = true;
    if (making) cancelMaking();
    say(state.design ? 'Purana design mehfooz hai. Naya banayein ya wapas jayein.' : 'Design banayein dabayein.');
    if (showPhoto && mode() !== 'photo' && mode() !== 'nails') $('piece').dataset.mode = 'photo';
    updateDesign();
  }

  let pending = null; // the full picture is still to be made
  /* Shows a small draft at once, however fast a slider moves, and the full picture when it rests. */
  function refresh(renail) {
    changed();
    if (pending) clearTimeout(pending.timer);
    const job = { renail: renail || Boolean(pending && pending.renail), frame: pending ? pending.frame : 0 };
    job.timer = setTimeout(() => { if (pending === job) redraw(job.renail); }, 220);
    job.frame = job.frame || requestAnimationFrame(() => {
      if (!pending) return;
      pending.frame = 0;
      syncControls();
      if (!state.image) return;
      res = DRAFT;
      computeTarget();
      res = WORK;
      drawSource();
    });
    pending = job;
  }

  function dropPending() {
    if (!pending) return;
    clearTimeout(pending.timer);
    cancelAnimationFrame(pending.frame);
    pending = null;
  }

  function redraw(renail) {
    dropPending();
    syncControls();
    if (state.image) {
      computeTarget();
      if (renail && !state.edited) autoNails();
      suggestSize();
    }
    drawSource();
  }

  /* ---------- controls: buttons for selects, values beside sliders ---------- */

  function buildSegments() {
    for (const select of all('select[data-segment]')) {
      const group = make('div', { className: `segment ${select.dataset.segment}` });
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', select.getAttribute('aria-label'));
      for (const option of select.options) {
        const b = make('button', { type: 'button', textContent: option.textContent });
        b.dataset.value = option.value;
        b.addEventListener('click', () => {
          if (select.value === option.value) return;
          select.value = option.value;
          select.dispatchEvent(new Event('change'));
          syncControls();
        });
        group.append(b);
      }
      select.hidden = true;
      select.after(group);
    }
  }

  function syncControls() {
    for (const select of all('select[data-segment]')) {
      for (const b of select.nextElementSibling.children) b.setAttribute('aria-pressed', String(b.dataset.value === select.value));
    }
    for (const label of all('.slide')) {
      const input = label.querySelector('input');
      const span = input.max - input.min;
      const signed = Number(input.min) < 0;
      const value = signed ? (input.value / input.max) * 100 : ((input.value - input.min) / span) * 100;
      label.querySelector('output').textContent = input.id === 'zoom' ? `${Number(input.value).toFixed(1)}x` : `${signed && value > 0 ? '+' : ''}${Math.round(value)}`;
    }
    $('customRow').hidden = $('size').value !== 'custom';
    $('gap').textContent = `Nails ke beech gap: ${((Math.PI * diameterMm()) / Math.round(num('rim'))).toFixed(1)} mm`;
  }

  const isRange = (id) => $(id).type === 'range';
  const readSettings = () => Object.fromEntries(Object.keys(SETTINGS).map((id) => [id, isRange(id) ? num(id) : $(id).value]));
  const writeSettings = (v) => { for (const id of Object.keys(SETTINGS)) $(id).value = v[id]; };
  const copyColours = (list) => list.map((c) => ({ ...c }));

  function renderColours() {
    const box = $('colours');
    box.textContent = '';
    state.colours.forEach((c, i) => {
      const pick = make('input', { type: 'color', value: c.hex });
      pick.setAttribute('aria-label', `Dhaaga ${i + 1} ka rang`);
      pick.addEventListener('input', () => { c.hex = pick.value; changed(false); });
      const name = make('input', { type: 'text', value: c.name });
      name.setAttribute('aria-label', `Dhaaga ${i + 1} ka naam`);
      name.addEventListener('input', () => { c.name = name.value; changed(false); });
      const del = make('button', { type: 'button', className: 'plain', textContent: 'Hatao', disabled: state.colours.length === 1 });
      del.setAttribute('aria-label', `${c.name} hatayein`);
      del.addEventListener('click', () => { state.colours.splice(i, 1); renderColours(); changed(false); });
      box.append(make('div', { className: 'colour-row' }, pick, name, del));
    });
  }

  function setColourMode() {
    const m = MODES[$('mode').value];
    state.colours = m.colours.map(([name, hex]) => ({ name, hex }));
    $('canvasColour').value = m.canvas;
    renderColours();
  }

  function applyPreset() {
    const base = PRESETS[$('size').value] || PRESETS[50];
    const q = $('quality').value;
    $('rim').value = base[q].rim;
    $('lines').value = base[q].lines;
    $('thread').value = QUALITY_THREAD[q];
    $('inner').value = $('look').value === 'light' ? base.inner : 0;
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

  const newBatch = (seq) => ({ stopped: false, seq, workers: new Set() });

  /* Solves in a background worker, so that the page stays usable. */
  function solveInWorker(batch, opts, onProgress) {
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
      const end = (fn, value) => { batch.workers.delete(stopWorker); worker.terminate(); URL.revokeObjectURL(url); fn(value); };
      const stopWorker = () => end(reject, new Error('cancelled'));
      try { worker = new Worker(url); } catch (err) { URL.revokeObjectURL(url); reject(new Error('no worker')); return; }
      batch.workers.add(stopWorker);
      worker.onerror = () => end(reject, new Error('no worker'));
      worker.onmessage = (e) => {
        if (e.data.result) end(resolve, e.data.result);
        else if (e.data.error) end(reject, new Error(e.data.error));
        else onProgress(e.data.p);
      };
      worker.postMessage(opts);
    });
  }

  async function solve(batch, opts, onProgress) {
    try {
      return await solveInWorker(batch, opts, onProgress);
    } catch (err) {
      if (err.message !== 'no worker') throw err;
      const pause = async () => { await nextTick(); if (batch.stopped) throw new Error('cancelled'); };
      return Engine.solve({ ...opts, onProgress, pause }); // the browser allows no workers here
    }
  }

  function stopBatch(batch) {
    batch.stopped = true;
    [...batch.workers].forEach((stop) => stop());
  }

  const problem = (err) => (/same colour/.test(err.message)
    ? 'Dhaage aur canvas ka rang ek jaisa hai. Koi ek badlein.' : `Masla: ${err.message}`);

  /* ---------- design cards ---------- */

  function addCard(design, grid) {
    const canvas = make('canvas', { width: 320, height: 320, className: 'disc' });
    canvas.setAttribute('aria-hidden', 'true');
    const stats = make('span', { textContent: 'Intezar' });
    const card = make('button', { type: 'button', className: 'card making', disabled: true },
      canvas, make('strong', { textContent: design.title }), make('span', { textContent: design.note }), stats);
    card.setAttribute('aria-pressed', 'false');
    card.addEventListener('click', () => pickDesign(design));
    Object.assign(design, { card, canvas, stats });
    grid.append(card);
  }

  function cardProgress(design, p) {
    design.stats.textContent = `${Math.round(p * 100)}%`;
    design.card.style.setProperty('--p', p * 100);
  }

  function finishCard(design, info, result) {
    design.info = { ...info, segments: result.segments };
    design.lines = result.lines;
    paintSmall(design.canvas, design.info, Bench.movesOf(design.info));
    design.stats.textContent = Bench.duration(totals(design.info, result.lines).hours * 3600);
    design.card.classList.remove('making');
    design.card.disabled = false;
  }

  function failCard(design, text) {
    design.stats.textContent = text;
    design.card.classList.remove('making');
  }

  const remember = (design) => Object.assign(design, {
    settings: readSettings(), colours: copyColours(state.colours), inner: state.inner.slice(), edited: state.edited,
  });

  function pickDesign(design, ms = 900) {
    if (making) cancelMaking();
    dropPending();
    state.seq++;
    state.dirty = false;
    state.design = design;
    if (design.settings) {
      writeSettings(design.settings);
      state.colours = copyColours(design.colours);
      state.inner = design.inner.slice();
      state.edited = design.edited;
      state.lastDiameter = diameterMm();
      renderColours();
      redraw(false);
    }
    showPattern(design.info);
    for (const card of all('.card')) card.setAttribute('aria-pressed', String(card === design.card));
    if (mode() !== 'compare') $('piece').dataset.mode = 'result';
    say(describe(design));
    updateDesign();
    drawPreview(ms);
  }

  function showPattern(info) {
    state.info = info;
    state.moves = Bench.movesOf(info);
    state.gaps = [];
    state.lastStepAt = 0;
    bench.laid = -1;
    state.step = savedStep();
  }

  /* ---------- samples ---------- */

  let run = null; // the samples being made now

  /* Builds the job of one sample without disturbing what the user sees. */
  function prepareSample(sample, base) {
    const keep = readSettings();
    const held = { colours: state.colours, inner: state.inner, edited: state.edited, target: state.target, size: state.size, weight: state.weight, focus: state.focus, oval: state.oval };
    writeSettings({ ...base.settings, ...sample.set });
    state.colours = base.colours;
    state.edited = base.edited;
    state.inner = base.inner;
    if (sample.preset) applyPreset();
    if (sample.set.look) autoTune();
    computeTarget();
    if (!state.edited) autoNails();
    remember(sample);
    const job = makeJob();
    writeSettings(keep);
    Object.assign(state, held);
    showLookOptions();
    return job;
  }

  async function makeSamples(fresh) {
    if (!state.image) return;
    if (run) stopBatch(run);
    if (pending) redraw(pending.renail);
    const batch = newBatch(state.seq);
    run = batch;
    const base = remember({});
    let samples = Variants.list(base.settings, Boolean(usesPortrait()));
    const auto = batch.auto = fresh || state.dirty; // is the first one what the user asked to see
    if (auto) say('');
    if (!fresh) {
      if (state.dirty) Object.assign(samples[0], { title: 'Abhi wali', note: 'Jo settings abhi lagi hain' });
      else samples = samples.slice(1); // the chosen design is the first one already
      if (state.design && state.design.card && state.design.card.parentNode === $('sampleGrid')) {
        $('mineGrid').prepend(state.design.card);
        $('mineWrap').hidden = false;
      }
    }
    $('sampleGrid').textContent = '';
    samples.forEach((s) => addCard(s, $('sampleGrid')));
    let done = 0;
    const note = () => { $('sampleNote').textContent = `${done} / ${samples.length} tayyar`; };
    note();
    updateDesign();
    const queue = samples.slice();
    const lane = async () => {
      while (queue.length && !batch.stopped) {
        const sample = queue.shift();
        try {
          await nextTick();
          const job = prepareSample(sample, base);
          const first = sample === samples[0] && auto;
          const result = await solve(batch, job.opts, (p) => {
            cardProgress(sample, p);
            if (first && batch.seq === state.seq && !making) say(`Pehla design ${Math.round(p * 100)}%`);
          });
          if (batch.stopped) return;
          if (!result.lines) { throw new Error('koi line nahi bani. Contrast barhayein.'); }
          finishCard(sample, job.info, result);
          done++;
          note();
          if (first && batch.seq === state.seq) pickDesign(sample);
        } catch (err) {
          if (batch.stopped) return;
          failCard(sample, problem(err));
          if (sample === samples[0] && auto && batch.seq === state.seq) { batch.auto = false; updateDesign(); say(problem(err)); }
          console.error(err);
        }
      }
    };
    const lanes = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2));
    await Promise.all(Array.from({ length: lanes }, lane));
    if (run !== batch) return;
    run = null;
    $('sampleNote').textContent = `${done} namoone. Jo behtar lage us par click karein.`;
    updateDesign();
  }

  function stopSamples() {
    if (!run) return;
    stopBatch(run);
    run = null;
    for (const card of all('#sampleGrid .making')) card.remove();
    $('sampleNote').textContent = 'Rok diya. Jo tayyar hain un mein se chunein.';
    if (!state.design && !state.dirty) changed();
    updateDesign();
  }

  /* ---------- one design from the controls ---------- */

  let making = null;
  let madeCount = 0;

  function cancelMaking() {
    const batch = making;
    making = null;
    stopBatch(batch);
    batch.design.card.remove();
    madeCount--;
    $('mineWrap').hidden = !$('mineGrid').children.length;
  }

  function whatChanged(settings, before) {
    if (!before) return 'Aap ki settings';
    const names = Object.keys(SETTINGS).filter((id) => String(settings[id]) !== String(before[id])).map((id) => SETTINGS[id]);
    const list = [...new Set(names)];
    if (!list.length) return 'Nails ya rang badle';
    return `Badla: ${list.slice(0, 3).join(', ')}${list.length > 3 ? '...' : ''}`;
  }

  async function generate() {
    if (!state.image || making) return;
    if (pending) redraw(pending.renail);
    const design = remember({ title: `Mera design ${++madeCount}` });
    design.note = whatChanged(design.settings, state.design && state.design.settings);
    const batch = Object.assign(newBatch(state.seq), { design });
    making = batch;
    addCard(design, $('mineGrid'));
    $('mineGrid').prepend(design.card);
    $('mineWrap').hidden = false;
    $('progress').value = 0;
    say('');
    updateDesign();
    try {
      const job = makeJob();
      const result = await solve(batch, job.opts, (p) => {
        cardProgress(design, p);
        $('progress').value = p;
        say(`${Math.round(p * 100)}%`);
      });
      if (batch.stopped) return;
      if (!result.lines) throw new Error('koi line nahi bani. Contrast barhayein ya dhaage aur canvas ka rang badlein.');
      making = null;
      finishCard(design, job.info, result);
      pickDesign(design);
    } catch (err) {
      if (batch.stopped) return;
      cancelMaking();
      updateDesign();
      say(problem(err));
      console.error(err);
    }
  }

  /* ---------- loading ---------- */

  async function loadPhoto(file) {
    let image;
    try {
      image = await createImageBitmap(file);
    } catch (err) {
      const text = 'Ye file khul nahi saki. JPG ya PNG try karein.';
      if (view() === 'welcome') $('welcomeError').textContent = text;
      else toast(text);
      return;
    }
    if (run) stopBatch(run);
    run = null;
    if (making) cancelMaking();
    dropPending();
    Object.assign(state, { image, fileName: file.name.replace(/\.[^.]+$/, '') || 'Photo', edited: false, inner: [], design: null, info: null, moves: [], dirty: false });
    state.seq++;
    madeCount = 0;
    $('mineGrid').textContent = '';
    $('mineWrap').hidden = true;
    $('welcomeError').textContent = '';
    for (const id of ['sharp', 'look', 'darkness', 'skin', 'quality']) resetControl($(id));
    applyPreset();
    $('piece').dataset.mode = 'photo';
    showView('design');
    drawPreview();
    setUpPhoto();
    redraw(true);
    makeSamples(true);
  }

  async function loadPattern(file) {
    try {
      openPattern(Output.parsePattern(await file.text()), file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      if (view() === 'welcome') $('welcomeError').textContent = err.message;
      else toast(err.message);
    }
  }

  function openPattern(info, title) {
    if (run) stopBatch(run);
    run = null;
    if (making) cancelMaking();
    dropPending();
    Object.assign(state, { image: null, target: null, fileName: '', dirty: false });
    for (const id of ['sampleGrid', 'mineGrid', 'sampleNote']) $(id).textContent = '';
    $('mineWrap').hidden = true;
    $('piece').dataset.mode = 'result';
    pickDesign({ title, info, lines: info.segments.reduce((n, s) => n + s.path.length - 1, 0) }, 0);
    showView('wind');
    if (state.step) toast(`Khush aamdeed. Aap step ${state.step} par the.`);
  }

  function openFile(file) {
    if (!file) return;
    if (/\.json$/i.test(file.name) || file.type === 'application/json') loadPattern(file);
    else loadPhoto(file);
  }

  function resetControl(el) {
    if (el.tagName === 'SELECT') el.selectedIndex = [...el.options].findIndex((o) => o.defaultSelected);
    else el.value = el.defaultValue;
  }

  /* ---------- work in progress, kept in this browser ---------- */

  function patternId() {
    let h = 7;
    for (const m of state.moves) h = (h * 31 + m.b) | 0;
    return `${state.moves.length}-${h}`;
  }
  const stepKey = (id) => `string-art-step-${id}`;
  const savedStep = () => Math.min(state.moves.length, Math.max(0, Number(store.get(stepKey(patternId()), 0)) || 0));
  const title = () => (state.fileName ? `${state.fileName}, ${state.design.title}` : state.design.title);

  function keepProject() {
    const id = patternId();
    const list = store.get('string-art-projects', []);
    if (list.some((p) => p.id === id)) return;
    const small = document.createElement('canvas');
    small.width = small.height = 112;
    paintSmall(small, state.info, state.moves);
    list.unshift({ id, title: title(), lines: state.moves.length, cm: state.info.diameter / 10, thumb: small.toDataURL('image/jpeg', 0.8) });
    const kept = store.set(`string-art-pattern-${id}`, Output.patternJson(state.info)) && store.set('string-art-projects', list);
    if (!kept) {
      store.remove(`string-art-pattern-${id}`);
      toast('Browser mein ye kaam save nahi ho saka. Tayyari mein "Pattern file" download kar lein.');
    }
  }

  function renderProjects() {
    const list = store.get('string-art-projects', []);
    $('projects').hidden = !list.length;
    $('projectList').replaceChildren(...list.map((p) => {
      const step = Number(store.get(stepKey(p.id), 0)) || 0;
      const bar = make('progress', { max: p.lines, value: step });
      bar.setAttribute('aria-hidden', 'true');
      const open = make('button', { type: 'button', className: 'project' },
        make('img', { src: p.thumb, alt: '' }), make('strong', { textContent: p.title }),
        make('span', { textContent: step >= p.lines ? 'Mukammal' : `Step ${step} / ${p.lines}, ${p.cm} cm` }), bar);
      open.addEventListener('click', () => {
        try { openPattern(Output.parsePattern(store.get(`string-art-pattern-${p.id}`, '')), p.title); } catch (err) { $('welcomeError').textContent = err.message; }
      });
      const del = make('button', { type: 'button', className: 'quiet', textContent: 'Hatao' });
      del.setAttribute('aria-label', `${p.title} hatayein`);
      del.addEventListener('click', () => {
        const pattern = store.get(`string-art-pattern-${p.id}`, '');
        store.remove(`string-art-pattern-${p.id}`);
        store.set('string-art-projects', list.filter((q) => q !== p));
        renderProjects();
        toast('Kaam hata diya.', 'Wapas lao', () => {
          store.set(`string-art-pattern-${p.id}`, pattern);
          store.set('string-art-projects', list);
          renderProjects();
        });
      });
      return make('li', {}, open, del);
    }));
  }

  /* ---------- welcome: the engine draws an eye and winds it ---------- */

  const demo = { stop() { this.halt(); clearTimeout(this.timer); }, halt: () => {}, timer: 0, info: null, moves: [], asked: false };

  function openWelcome() {
    renderProjects();
    if (demo.info) playDemo();
    else if (!demo.asked) makeDemo();
  }

  function playDemo() {
    demo.stop();
    if (view() !== 'welcome') return;
    demo.halt = animate($('demo'), demo.info, demo.moves, 9000, () => {
      if (!calm.matches) demo.timer = setTimeout(playDemo, 7000);
    });
  }

  function drawEye(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.scale(size / 300, size / 300);
    const skin = x.createRadialGradient(150, 160, 60, 150, 150, 165);
    skin.addColorStop(0, '#e2e2e2');
    skin.addColorStop(0.65, '#b4b4b4');
    skin.addColorStop(1, '#3c3c3c');
    x.fillStyle = skin;
    x.fillRect(0, 0, 300, 300);
    const lids = (drop) => {
      x.beginPath();
      x.moveTo(38, 172);
      x.bezierCurveTo(88, 92 + drop, 196, 84 + drop, 264, 160);
      x.bezierCurveTo(214, 214, 104, 226, 38, 172);
    };
    x.filter = 'blur(7px)';
    lids(-16);
    x.fillStyle = '#6a6a6a';
    x.fill();
    x.filter = 'none';
    lids(0);
    x.fillStyle = '#ffffff';
    x.fill();
    x.save();
    lids(0);
    x.clip();
    const iris = x.createRadialGradient(152, 150, 14, 152, 150, 54);
    iris.addColorStop(0, '#2a2a2a');
    iris.addColorStop(0.45, '#8e8e8e');
    iris.addColorStop(0.8, '#5c5c5c');
    iris.addColorStop(1, '#080808');
    x.fillStyle = iris;
    x.beginPath();
    x.arc(152, 150, 54, 0, 7);
    x.fill();
    x.fillStyle = '#000';
    x.beginPath();
    x.arc(152, 150, 23, 0, 7);
    x.fill();
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(170, 130, 10, 0, 7);
    x.fill();
    x.restore();
    x.lineCap = 'round';
    x.strokeStyle = '#000';
    x.lineWidth = 9;
    x.beginPath();
    x.moveTo(38, 172);
    x.bezierCurveTo(88, 92, 196, 84, 264, 160);
    x.stroke();
    x.lineWidth = 3;
    for (let i = 0; i <= 13; i++) {
      const t = 0.12 + (i / 13) * 0.82;
      const u = 1 - t;
      const px = u * u * u * 38 + 3 * u * u * t * 88 + 3 * u * t * t * 196 + t * t * t * 264;
      const py = u * u * u * 172 + 3 * u * u * t * 92 + 3 * u * t * t * 84 + t * t * t * 160;
      x.beginPath();
      x.moveTo(px, py);
      x.quadraticCurveTo(px + (t - 0.45) * 22, py - 15, px + (t - 0.4) * 52, py - 26);
      x.stroke();
    }
    x.filter = 'blur(2px)';
    x.lineWidth = 17;
    x.beginPath();
    x.moveTo(46, 84);
    x.bezierCurveTo(96, 34, 190, 30, 262, 74);
    x.stroke();
    const data = x.getImageData(0, 0, size, size).data;
    const rgb = new Float32Array(size * size * 3);
    for (let i = 0; i < size * size; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * 4 + k] / 255;
    return rgb;
  }

  async function makeDemo() {
    demo.asked = true;
    const size = 300;
    const info = { diameter: 500, threadMm: 0.15, nails: Engine.rimNails(240, 500), colors: [{ name: 'Kala', hex: '#111111', rgb: [0.07, 0.07, 0.07] }], canvas: '#ffffff', segments: [] };
    $('demoNote').textContent = 'Misaal ban rahi hai...';
    try {
      const result = await solve(newBatch(0), {
        target: drawEye(size), focus: null, weight: null, size, diameter: 500, nails: info.nails,
        threadMm: info.threadMm, background: [1, 1, 1], colors: info.colors, maxLines: 3000,
      }, () => {});
      demo.info = { ...info, segments: result.segments };
      demo.moves = Bench.movesOf(demo.info);
      $('demoNote').textContent = `Isi tool ki misaal: 240 nails, ek dhaaga, ${result.lines} lines`;
      playDemo();
    } catch (err) {
      $('demoNote').textContent = '';
      console.error(err);
    }
  }

  /* ---------- prepare screen ---------- */

  function totals(info, lines) {
    const metres = Engine.threadLengths(info.segments, info.nails, info.colors.length);
    return {
      metres,
      total: metres.reduce((a, b) => a + b, 0),
      hours: (lines * Bench.DEFAULT_PACE + info.nails.length * 40) / 3600,
    };
  }

  function openPrep() {
    const { info } = state;
    const lines = state.moves.length;
    const { metres, total, hours } = totals(info, lines);
    const rimCount = info.nails.filter((n) => n.rim).length;
    const innerCount = info.nails.length - rimCount;
    const cm = info.diameter / 10;
    paintSmall($('prepThumb'), info, state.moves);
    $('prepName').textContent = state.design.title;
    $('facts').replaceChildren(...[
      ['Lines', lines.toLocaleString('en-US')],
      ['Nails ka gap', `${((Math.PI * info.diameter) / rimCount).toFixed(1)} mm`],
      ['Dhaage ki motai', `${info.threadMm.toFixed(2)} mm`],
      ['Waqt (andaza)', Bench.duration(hours * 3600)],
    ].flatMap(([k, v]) => [make('dt', { textContent: k }), make('dd', { textContent: v })]));
    const item = (big, small) => make('li', {}, make('strong', { textContent: big }), make('span', { textContent: small }));
    $('shopping').replaceChildren(
      item(`${cm} cm`, 'circle ke liye board, kam az kam 12 mm mota MDF ya lakri'),
      item(String(info.nails.length), innerCount ? `nails: frame ${rimCount}, andar ${innerCount}` : 'nails, sab ek jaisi'),
      ...info.colors.map((c, i) => item(`${Math.ceil(metres[i] * 1.1)} m`, `${c.name} dhaaga, 10% extra shamil`)),
    );
    info.summary = [
      `Size: ${cm} cm, frame nails: ${rimCount}, andar nails: ${innerCount}`,
      `Lines: ${lines}, dhaaga: ${Math.ceil(total)} m, motai: ${info.threadMm} mm`,
      'N = frame wali nail, I = andar wali nail',
    ];
    $('nailsNote').textContent = 'Har nishan par ek nail. Sab ki oonchai barabar rakhein. N1 sab se upar hai aur ginti ghari ki taraf chalti hai.' +
      (innerCount ? ' I se shuru hone wale number chehre ke andar hain.' : '');
    drawSheets(info.diameter);
    const ticks = store.get(`string-art-prep-${patternId()}`, {});
    for (const box of all('[data-todo]')) box.checked = Boolean(ticks[box.dataset.todo]);
    showCost();
  }

  /* How the A4 pages lie over the circle. */
  function drawSheets(diameter) {
    const t = Output.tiles(diameter);
    const w = t.stepX * (t.cols - 1) + t.viewW;
    const h = t.stepY * (t.rows - 1) + t.viewH;
    const svg = $('sheets');
    const shape = (tag, attrs, text) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      if (text) el.textContent = text;
      return el;
    };
    svg.setAttribute('viewBox', `-4 -4 ${w + 8} ${h + 8}`);
    svg.textContent = '';
    for (let row = 0; row < t.rows; row++) {
      for (let col = 0; col < t.cols; col++) {
        const x = col * t.stepX;
        const y = row * t.stepY;
        svg.append(shape('rect', { x, y, width: t.viewW, height: t.viewH, fill: '#fff', 'fill-opacity': 0.7, stroke: '#7d898d', 'stroke-width': 3 }),
          shape('text', { x: x + t.viewW / 2, y: y + t.viewH / 2 + 18, 'text-anchor': 'middle', 'font-size': 52, fill: '#525e66' }, String(row * t.cols + col + 1)));
      }
    }
    const mid = Output.MARGIN + diameter / 2;
    svg.append(shape('circle', { cx: mid, cy: mid, r: diameter / 2, fill: 'none', stroke: '#b5202c', 'stroke-width': 6 }));
    const pages = t.cols * t.rows;
    const empty = Bench.emptySheets(t, diameter, Output.MARGIN);
    for (const n of empty) svg.querySelectorAll('rect')[n - 1].setAttribute('fill', '#c3cccd');
    $('dlTiles').textContent = `Template PDF, ${pages} A4 pages`;
    $('sheetsNote').textContent = empty.length ? `Page ${empty.join(', ')} khaali ${empty.length > 1 ? 'hain' : 'hai'}, print na karein` : `${pages} pages jor kar poora circle banta hai`;
  }

  const COSTS = ['costBoard', 'costThread', 'costNails', 'costHour'];

  function showCost() {
    const { total, hours } = totals(state.info, state.moves.length);
    const cost = num('costBoard') + (num('costThread') * total * 1.1) / 1000 +
      (num('costNails') * state.info.nails.length) / 100 + num('costHour') * hours;
    $('total').textContent = cost ? `Ek piece ki andazan laagat: ${Math.round(cost).toLocaleString('en-US')}` : 'Apni qeematein likhein, ek piece ki laagat yahan aa jayegi.';
  }

  function download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    make('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ---------- winding bench ---------- */

  const board = $('board');
  const bctx = board.getContext('2d');
  const BOARD_PAD = 190; // room for the nail numbers
  // finished lines are kept on a hidden canvas, so the next step only has to add one line
  const bench = { canvas: document.createElement('canvas'), laid: -1, lock: null };
  bench.canvas.width = bench.canvas.height = board.width;

  function drawBoard() {
    const W = board.width;
    const { info, moves, step } = state;
    const ctx = bench.canvas.getContext('2d');
    if (bench.laid < 0 || bench.laid > step) {
      ctx.clearRect(0, 0, W, W);
      paintBoard(ctx, W, info, BOARD_PAD);
      bench.laid = 0;
    }
    paintLines(ctx, W, bench.laid, step, info, moves, BOARD_PAD);
    bench.laid = step;
    bctx.clearRect(0, 0, W, W);
    bctx.drawImage(bench.canvas, 0, 0);

    const scale = (W - BOARD_PAD) / info.diameter;
    const at = (n) => [W / 2 + n.x * scale, W / 2 + n.y * scale];
    const spot = (n, r, colour) => {
      bctx.beginPath();
      bctx.arc(...at(n), r, 0, Math.PI * 2);
      bctx.fillStyle = colour;
      bctx.fill();
    };
    const label = (n, text, size, colour) => {
      const d = Math.hypot(n.x, n.y) || 1;
      const out = n.rim ? size * 0.5 + 24 : size * 0.7 + 14;
      const [x, y] = at(n);
      const lx = x + (n.x / d) * out;
      const ly = y + (n.y / d) * out;
      bctx.font = `700 ${size}px "DIN Condensed", "Avenir Next Condensed", Bahnschrift, "Arial Narrow", sans-serif`;
      bctx.textAlign = 'center';
      bctx.textBaseline = 'middle';
      if (!n.rim || size > 40) {
        const w = bctx.measureText(text).width + 20;
        bctx.fillStyle = '#0e1317';
        bctx.fillRect(lx - w / 2, ly - size * 0.55, w, size * 1.1);
      }
      bctx.fillStyle = colour;
      bctx.fillText(text, lx, ly + size * 0.06);
    };
    const rimCount = info.nails.filter((n) => n.rim).length;
    info.nails.forEach((n, i) => {
      spot(n, n.rim ? 3.5 : 5, '#c08f5a');
      if (n.rim && (i === 0 || ((i + 1) % 10 === 0 && i + 5 < rimCount))) label(n, String(i + 1), 26, '#a5b2b9');
    });
    const move = moves[step];
    if (!move) return;
    const a = info.nails[move.a];
    const b = info.nails[move.b];
    bctx.strokeStyle = '#ff3d47';
    bctx.lineWidth = 6;
    bctx.beginPath();
    bctx.moveTo(...at(a));
    bctx.lineTo(...at(b));
    bctx.stroke();
    spot(a, 13, '#55d6a0');
    spot(b, 17, '#ff3d47');
    label(a, a.label, 46, '#55d6a0');
    label(b, b.label, 60, '#ff6269');
  }

  function openBench() {
    keepProject();
    $('jump').max = state.moves.length;
    state.lastStepAt = 0;
    setStep(state.step);
    keepAwake();
  }

  function leaveBench() {
    stopPlay();
    if (bench.lock) bench.lock.release().catch(() => {});
    bench.lock = null;
  }

  /* Hands are busy, so the screen should not go dark. */
  async function keepAwake() {
    if (!navigator.wakeLock || bench.lock) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (view() !== 'wind') { lock.release(); return; }
      bench.lock = lock;
      lock.addEventListener('release', () => { if (bench.lock === lock) bench.lock = null; });
    } catch (e) { /* not allowed here */ }
  }

  function setStep(n, save) {
    const { moves, info } = state;
    const total = moves.length;
    const step = state.step = Math.min(total, Math.max(0, Math.round(n) || 0));
    const move = moves[step];
    const nail = (i) => info.nails[i];
    const place = (i) => (nail(i).rim ? `ghari par ${Bench.clock(nail(i))} ki jagah` : 'chehre ke andar');
    const from = move ? move.a : moves[total - 1].b;
    $('fromNail').textContent = nail(from).label;
    $('fromPlace').textContent = place(from);
    $('toLabel').textContent = move ? 'Is nail tak' : 'Aakhri line lag gayi';
    $('toNail').textContent = move ? nail(move.b).label : 'Mukammal';
    $('toNail').classList.toggle('word', !move);
    $('toPlace').textContent = move ? place(move.b) : `${nail(from).label} par dhaaga baandh kar kaat dein`;
    $('threadNote').textContent = Bench.threadNote(moves, step, info);
    $('upcoming').replaceChildren(...moves.slice(step + 1, step + 6).map((m) => make('li', { textContent: nail(m.b).label })));
    $('upcoming').parentNode.style.visibility = step + 1 < total ? '' : 'hidden';
    $('windProgress').max = total;
    $('windProgress').value = step;
    $('stepText').textContent = `${step.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} lines (${(Math.floor((step / total) * 1000) / 10).toFixed(1)}%)`;
    $('leftText').textContent = move ? `${state.gaps.length < 5 ? 'andazan' : 'aap ki raftaar se'} ${Bench.duration((total - step) * Bench.pace(state.gaps))} baqi` : '';
    $('prev').disabled = step === 0;
    $('next').disabled = !move;
    if (save) store.set(stepKey(patternId()), step);
    drawBoard();
  }

  function speak() {
    const move = state.moves[state.step];
    if (!$('voice').checked || !move || !('speechSynthesis' in window)) return;
    const nail = state.info.nails[move.b];
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(nail.rim ? nail.label.slice(1) : `I ${nail.label.slice(1)}`));
  }

  /* One line done: this is also how the pace is learnt. */
  function advance() {
    if (state.step >= state.moves.length) return;
    const now = performance.now();
    if (state.lastStepAt) {
      const gap = (now - state.lastStepAt) / 1000;
      if (gap >= 0.8 && gap <= 60) state.gaps.push(gap);
      if (state.gaps.length > 30) state.gaps.shift();
    }
    state.lastStepAt = now;
    setStep(state.step + 1, true);
    speak();
  }

  function stopPlay() {
    clearTimeout(state.timer);
    state.timer = null;
    $('play').textContent = 'Khud chalao';
    $('play').setAttribute('aria-pressed', 'false');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  function schedule() {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      advance();
      if (state.step >= state.moves.length) stopPlay();
      else schedule();
    }, Number($('speed').value));
  }

  function play() {
    if (state.timer) return stopPlay();
    if (state.step >= state.moves.length) return;
    $('play').textContent = 'Ruko';
    $('play').setAttribute('aria-pressed', 'true');
    speak();
    schedule();
  }

  const next = () => { if (state.timer) schedule(); advance(); };
  function back() {
    stopPlay();
    state.lastStepAt = 0;
    setStep(state.step - 1, true);
    speak();
  }

  /* A jump can lose the place in hours of work, so it can always be taken back. */
  function jumpTo(n) {
    stopPlay();
    const before = state.step;
    const id = patternId();
    state.lastStepAt = 0;
    setStep(n, true);
    if (before !== state.step) {
      toast(`Step ${before} se ${state.step} par aa gaye.`, 'Wapas jao', () => { if (patternId() === id) setStep(before, true); });
    }
  }

  /* ---------- pointer on the picture: move the photo or edit the nails ---------- */

  let drag = null;
  const fingers = new Map();

  function pointerMm(ev) {
    const box = source.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * source.width;
    const py = ((ev.clientY - box.top) / box.height) * source.height;
    const scale = (source.width - PAD) / diameterMm();
    return { x: (px - source.width / 2) / scale, y: (py - source.width / 2) / scale, tolerance: Math.max(9, (12 * source.width) / box.width) / scale };
  }

  function zoomTo(z) {
    $('zoom').value = z;
    refresh(true);
  }
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  source.addEventListener('pointerdown', (ev) => {
    if (!state.image || ev.button !== 0) return;
    source.setPointerCapture(ev.pointerId);
    if (mode() === 'photo') {
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (fingers.size === 2) drag = { pinch: spread(), zoom: num('zoom') };
      else drag = { photo: true, x: ev.clientX, y: ev.clientY, panX: num('panX'), panY: num('panY') };
      return;
    }
    const p = pointerMm(ev);
    let index = -1;
    let best = p.tolerance;
    state.inner.forEach((n, i) => {
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d <= best) { best = d; index = i; }
    });
    if (index < 0 && Math.hypot(p.x, p.y) > diameterMm() / 2 - 5) return;
    drag = { index, start: p, moved: false };
  });

  source.addEventListener('pointermove', (ev) => {
    if (fingers.has(ev.pointerId)) fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (!drag) return;
    if (drag.pinch) {
      if (fingers.size === 2) zoomTo((drag.zoom * spread()) / drag.pinch);
      return;
    }
    if (drag.photo) {
      if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 4) return; // a click that trembled
      drag.moved = true;
      const full = source.getBoundingClientRect().width * ((source.width - PAD) / source.width) * num('zoom');
      $('panX').value = drag.panX + (ev.clientX - drag.x) / full;
      $('panY').value = drag.panY + (ev.clientY - drag.y) / full;
      refresh(true);
      return;
    }
    if (drag.index < 0) return;
    const p = pointerMm(ev);
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < p.tolerance / 2) return;
    if (Math.hypot(p.x, p.y) > diameterMm() / 2 - 5) return;
    drag.moved = true;
    state.inner[drag.index] = { x: p.x, y: p.y };
    state.edited = true;
    drawSource();
  });

  function pointerEnd(ev) {
    fingers.delete(ev.pointerId);
    const was = drag;
    drag = null;
    if (!was || was.photo || was.pinch || ev.type === 'pointercancel') return;
    if (was.index < 0) state.inner.push({ x: was.start.x, y: was.start.y });
    else if (!was.moved) state.inner.splice(was.index, 1);
    state.edited = true;
    changed(false);
    drawSource();
  }
  source.addEventListener('pointerup', pointerEnd);
  source.addEventListener('pointercancel', pointerEnd);
  source.addEventListener('wheel', (ev) => {
    // a plain wheel scrolls the page; a trackpad pinch arrives with ctrlKey set
    if (mode() !== 'photo' || !state.image || !(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    zoomTo(num('zoom') * Math.exp(-ev.deltaY * 0.002));
  }, { passive: false });

  /* ---------- wiring ---------- */

  for (const b of all('[data-go]')) b.addEventListener('click', () => showView(b.dataset.go));
  $('home').addEventListener('click', () => showView('welcome'));
  for (const b of all('[data-pick]')) b.addEventListener('click', () => $(b.dataset.pick).click());
  for (const id of ['file', 'openPattern']) {
    $(id).addEventListener('change', (ev) => { const file = ev.target.files[0]; openFile(file); ev.target.value = ''; });
  }
  let dragDepth = 0;
  const showDrop = (on) => { dragDepth = on ? dragDepth : 0; $('drop').hidden = !on; };
  const hasFile = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
  document.addEventListener('dragenter', (ev) => { if (hasFile(ev)) { dragDepth++; showDrop(true); } });
  document.addEventListener('dragleave', (ev) => { if (hasFile(ev) && --dragDepth <= 0) showDrop(false); });
  document.addEventListener('dragover', (ev) => { if (hasFile(ev)) ev.preventDefault(); });
  document.addEventListener('drop', (ev) => {
    if (!hasFile(ev)) return;
    ev.preventDefault();
    showDrop(false);
    openFile(ev.dataTransfer.files[0]);
  });
  document.addEventListener('paste', (ev) => {
    const file = [...ev.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (file && (view() === 'welcome' || view() === 'design')) loadPhoto(file);
  });

  for (const b of all('#modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));
  $('cut').addEventListener('input', () => $('piece').style.setProperty('--cut', `${$('cut').value}%`));
  $('far').addEventListener('click', () => {
    const on = $('piece').classList.toggle('far');
    $('far').setAttribute('aria-pressed', String(on));
  });
  $('replay').addEventListener('click', () => { setMode('result'); drawPreview(12000); });
  $('moreSamples').addEventListener('click', () => makeSamples(false));
  $('resample').addEventListener('click', () => makeSamples(false));
  $('stopSamples').addEventListener('click', stopSamples);
  $('generate').addEventListener('click', generate);
  $('cancel').addEventListener('click', () => { cancelMaking(); say('Rok diya.'); updateDesign(); });
  $('revert').addEventListener('click', () => pickDesign(state.design, 0));
  $('choose').addEventListener('click', () => showView('prep'));

  for (const id of Object.keys(SETTINGS).filter(isRange)) $(id).addEventListener('input', () => refresh(true));

  /* Nails moved by hand keep their place on the face when the size changes. */
  function resize() {
    const before = state.lastDiameter;
    const after = diameterMm();
    if (state.edited) state.inner = state.inner.map((n) => ({ x: (n.x * after) / before, y: (n.y * after) / before }));
    state.lastDiameter = after;
    refresh(true);
  }
  $('size').addEventListener('change', () => { applyPreset(); resize(); });
  $('customCm').addEventListener('change', resize);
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
  $('rim').addEventListener('change', () => { $('rim').value = Math.round(num('rim')); refresh(false); });
  $('inner').addEventListener('change', () => {
    $('inner').value = Math.round(num('inner'));
    state.edited = false;
    refresh(true);
  });
  $('lines').addEventListener('change', () => { $('lines').value = Math.round(num('lines')); changed(false); });
  $('thread').addEventListener('change', () => changed(false));
  $('canvasColour').addEventListener('input', () => changed(false));
  $('mode').addEventListener('change', () => {
    setColourMode();
    if (state.image) autoTune();
    refresh(false);
  });
  $('addColour').addEventListener('click', () => {
    state.colours.push({ name: `Rang ${state.colours.length + 1}`, hex: '#2e7d32' });
    renderColours();
    changed(false);
  });
  $('autoNails').addEventListener('click', () => { if (pending) redraw(false); autoNails(); changed(false); drawSource(); });
  $('clearNails').addEventListener('click', () => { state.inner = []; state.edited = true; changed(false); drawSource(); });

  for (const box of all('[data-todo]')) {
    box.addEventListener('change', () => {
      store.set(`string-art-prep-${patternId()}`, Object.fromEntries(all('[data-todo]').map((b) => [b.dataset.todo, b.checked])));
    });
  }
  const costs = store.get('string-art-costs', {});
  for (const id of COSTS) {
    if (costs[id]) $(id).value = costs[id];
    $(id).addEventListener('input', () => {
      showCost();
      store.set('string-art-costs', Object.fromEntries(COSTS.map((c) => [c, num(c)])));
    });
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
    paintWhole(big, state.info, state.moves);
    const name = `string-art-${cm()}cm.png`;
    big.toBlob((blob) => download(name, blob, 'image/png'));
  });

  $('next').addEventListener('click', next);
  $('prev').addEventListener('click', back);
  $('play').addEventListener('click', play);
  $('speed').addEventListener('change', () => { if (state.timer) schedule(); });
  $('first').addEventListener('click', () => jumpTo(0));
  $('jumpForm').addEventListener('submit', (ev) => { ev.preventDefault(); jumpTo(num('jump')); });
  $('full').hidden = !document.documentElement.requestFullscreen;
  $('full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
  document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Chhoti screen' : 'Poori screen'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && view() === 'wind') keepAwake(); });
  document.addEventListener('keydown', (ev) => {
    if (view() !== 'wind' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest('input, select')) return;
    const onButton = ev.target.closest('button'); // there the space bar already presses the button
    if (ev.key === 'ArrowRight' || (ev.key === ' ' && !onButton)) { ev.preventDefault(); next(); }
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); back(); }
  });

  buildSegments();
  setColourMode();
  state.lastDiameter = diameterMm();
  syncControls();
  updateDesign();
  showView('welcome');
})();
