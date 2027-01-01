/* String art engine: pure logic, no DOM. Units: mm, origin = circle centre, y points down. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    api.source = `(${factory})()`; // lets background workers run the same code, also from a double-clicked page
    root.Engine = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SOLVE_SIZE = 300; // pixels across the circle used by the one-thread solver
  const MAX_DENSITY = 2.2; // beyond this, extra thread is no longer visible
  const WRAP_M = 0.008; // thread used going round one nail, metres

  function toGray(rgb) {
    const out = new Float32Array(rgb.length / 3);
    for (let i = 0; i < out.length; i++) {
      out[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
    }
    return out;
  }

  function rimNails(count, diameter) {
    const r = diameter / 2;
    return Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      return { x: r * Math.cos(a), y: r * Math.sin(a), label: 'N' + (i + 1), rim: true };
    });
  }

  /* Box blur. A running sum keeps it equally fast for every radius. */
  function blurred(src, size, radius) {
    let a = src;
    const last = size - 1;
    const n = 2 * radius + 1;
    for (const [along, across] of [[1, size], [size, 1]]) {
      const out = new Float32Array(size * size);
      for (let line = 0; line < size; line++) {
        const start = line * across;
        const at = (k) => a[start + (k < 0 ? 0 : k > last ? last : k) * along];
        let s = 0;
        for (let k = -radius; k <= radius; k++) s += at(k);
        for (let k = 0; k < size; k++) {
          out[start + k * along] = s / n;
          s += at(k + radius + 1) - at(k - radius);
        }
      }
      a = out;
    }
    return a;
  }

  /* Background = what can be reached from the top and side edge of the circle
     without the colour changing much. The bottom is skipped: shoulders sit there. */
  function backgroundFill(rgb, size) {
    const mid = size / 2;
    const seeds = [];
    for (let i = 0; i < 360; i++) {
      const a = (i / 360) * Math.PI * 2;
      if (Math.sin(a) > 0.3) continue;
      const x = Math.floor(mid + Math.cos(a) * mid * 0.96);
      const y = Math.floor(mid + Math.sin(a) * mid * 0.96);
      seeds.push(y * size + x);
    }
    const median = [0, 1, 2].map((c) => seeds.map((p) => rgb[p * 3 + c]).sort((a, b) => a - b)[seeds.length >> 1]);
    const diff = (p, ref) => Math.max(...[0, 1, 2].map((c) => Math.abs(rgb[p * 3 + c] - ref[c])));
    const bg = new Uint8Array(size * size);
    const stack = seeds.filter((p) => diff(p, median) < 0.14);
    stack.forEach((p) => { bg[p] = 1; });
    while (stack.length) {
      const p = stack.pop();
      const here = [rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]];
      const x = p % size;
      const near = [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, p - size, p + size];
      for (const q of near) {
        if (q < 0 || q >= size * size || bg[q]) continue;
        if (diff(q, median) < 0.14 && diff(q, here) < 0.05) {
          bg[q] = 1;
          stack.push(q);
        }
      }
    }
    return bg;
  }

  /* Soft mask, 1 = the person, 0 = background. Oval values are fractions of the circle. */
  function subjectMask(rgb, size, opts) {
    const inCircle = (x, y) => Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= size / 2;
    if (opts.mode === 'auto') {
      const bg = backgroundFill(rgb, size);
      let found = 0;
      let total = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (!inCircle(x, y)) continue;
          total++;
          found += bg[y * size + x];
        }
      }
      if (found / total > 0.08 && found / total < 0.85) {
        const hard = new Float32Array(size * size);
        for (let i = 0; i < hard.length; i++) hard[i] = 1 - bg[i];
        return { mask: blurred(hard, size, Math.max(1, Math.round(size / 100))), used: 'auto' };
      }
    }
    const o = opts.oval || { x: 0, y: 0, w: 0.62, h: 0.8 };
    const mask = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = ((x + 0.5) / size - 0.5 - o.x) / (o.w / 2);
        const dy = ((y + 0.5) / size - 0.5 - o.y) / (o.h / 2);
        const t = Math.min(1, Math.max(0, (1.2 - Math.hypot(dx, dy)) / 0.4));
        mask[y * size + x] = t * t * (3 - 2 * t);
      }
    }
    return { mask, used: 'oval' };
  }

  /* Stretches the person to the tones from `dark` to `light` and paints the background one flat level. */
  function styleTarget(rgb, mask, level, dark = 0, light = 1) {
    const gray = toGray(rgb);
    const inside = [];
    for (let i = 0; i < gray.length; i++) if (mask[i] > 0.5) inside.push(gray[i]);
    inside.sort((a, b) => a - b);
    const lo = inside.length ? inside[Math.floor(inside.length * 0.02)] : 0;
    const hi = inside.length ? inside[Math.floor(inside.length * 0.98)] : 1;
    const span = Math.max(0.2, hi - lo);
    const out = new Float32Array(rgb.length);
    for (let i = 0; i < out.length; i++) {
      const p = (i / 3) | 0;
      const m = mask[p];
      const v = Math.min(1, Math.max(0, (rgb[i] - lo) / span));
      out[i] = m * (dark + (light - dark) * v) + (1 - m) * level;
    }
    return out;
  }

  /* Local contrast boost, so that eyes and lips survive being drawn with straight threads. */
  function sharpen(rgb, size, amount) {
    if (!(amount > 0)) return rgb;
    const gray = toGray(rgb);
    const r = Math.max(1, Math.round(size / 150));
    const soft = blurred(blurred(gray, size, r), size, r);
    return rgb.map((v, i) => {
      const p = (i / 3) | 0;
      return Math.min(1, Math.max(0, v + amount * (gray[p] - soft[p])));
    });
  }

  /* Brightness and contrast that spread the tones in the middle of the picture from black to white.
     They fit the formula (v - 0.5) * contrast + 0.5 + bright. */
  function autoLevels(gray, size) {
    const mid = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < size * 0.32) mid.push(gray[y * size + x]);
      }
    }
    mid.sort((a, b) => a - b);
    const lo = mid[Math.floor(mid.length * 0.02)];
    const hi = mid[Math.floor(mid.length * 0.98)];
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const contrast = clamp(0.95 / Math.max(0.05, hi - lo), 0.8, 2.2);
    return { contrast, bright: clamp((0.5 - (lo + hi) / 2) * contrast, -0.4, 0.4) };
  }

  /* Skin of any shade sits in one small area of the chroma plane. */
  function isSkin(r, g, b) {
    const cb = 128 + (-0.169 * r - 0.331 * g + 0.5 * b) * 255;
    const cr = 128 + (0.5 * r - 0.419 * g - 0.081 * b) * 255;
    return 0.299 * r + 0.587 * g + 0.114 * b > 0.16 && r > b && cb > 77 && cb < 127 && cr > 134 && cr < 174;
  }

  /* Finds the main face from its skin colour. Returns {x, top, w} in pixels: middle, hairline and
     width of the face, or null. Meant for a small copy of the photo, about 150 pixels wide. */
  function findFace(rgb, w, h) {
    const skin = new Uint8Array(w * h);
    for (let p = 0; p < skin.length; p++) skin[p] = isSkin(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]) ? 1 : 0;
    let best = null;
    for (let i = 0; i < skin.length; i++) {
      if (!skin[i]) continue;
      skin[i] = 0;
      const stack = [i];
      const left = new Int32Array(h).fill(w);
      const right = new Int32Array(h).fill(-1);
      let count = 0;
      let sum = 0;
      while (stack.length) {
        const p = stack.pop();
        const x = p % w;
        const y = (p / w) | 0;
        count++;
        sum += x;
        left[y] = Math.min(left[y], x);
        right[y] = Math.max(right[y], x);
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
          if (q >= 0 && q < skin.length && skin[q]) { skin[q] = 0; stack.push(q); }
        }
      }
      if (count < skin.length * 0.01) continue;
      const score = count * Math.exp(-(((sum / count / w - 0.5) / 0.3) ** 2));
      if (!best || score > best.score) best = { score, left, right };
    }
    if (!best) return null;
    const rows = [];
    for (let y = 0; y < h; y++) if (best.right[y] >= 0) rows.push(y);
    const width = (y) => Math.max(0, best.right[y] - best.left[y] + 1);
    const widest = Math.max(...rows.slice(0, Math.ceil(rows.length * 0.75)).map(width)); // a bare neck may follow below
    const top = rows.find((y) => width(y) > widest * 0.4);
    const widths = [];
    const middles = [];
    for (let y = top; y < h && y < top + widest * 0.9 && width(y); y++) {
      widths.push(width(y));
      middles.push((best.left[y] + best.right[y] + 1) / 2);
    }
    widths.sort((a, b) => a - b);
    middles.sort((a, b) => a - b);
    const face = { x: middles[middles.length >> 1], top, w: widths[Math.floor(widths.length * 0.8)] };
    const likely = face.w > w * 0.08 && face.w < w * 0.75 && top < h * 0.6 &&
      Math.abs(face.x / w - 0.5) < 0.35 && rows[rows.length - 1] - top > face.w * 0.6;
    return likely ? face : null;
  }

  /* Portrait look: an evenly lit face with clear features on a dark, flat background.
     face is in pixels of this square picture. weight tells the solver where accuracy matters.
     skin = how grey the lightest skin is. Straight threads cannot stop at an eye: on white skin each one
     leaves a scratch. On light grey skin the scratches become an even tone and the eyes stand out. */
  function portrait(rgb, size, face, opts) {
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const { level, sharp, bright, contrast, skin = 0 } = opts;
    const gray = toGray(rgb);
    const wide = (a, r) => blurred(blurred(a, size, r), size, r);
    const mask = new Float32Array(size * size);
    const middle = new Uint8Array(size * size); // surely face, never the wall beside it
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot((x + 0.5 - face.x) / (0.52 * face.w), (y + 0.5 - face.top - 0.6 * face.w) / (0.76 * face.w));
        middle[y * size + x] = d < 0.85 ? 1 : 0;
        const t = clamp((1.08 - d) / 0.16);
        mask[y * size + x] = t * t * (3 - 2 * t);
      }
    }

    // a plain wall is cut away exactly; the edge moves in a little so that no light rim stays
    const plain = subjectMask(rgb, size, { mode: 'auto' });
    let core = 0;
    let kept = 0;
    for (let i = 0; i < mask.length; i++) if (middle[i]) { core++; kept += plain.mask[i]; }
    if (plain.used === 'auto' && kept > core * 0.8) { // a wall in the colour of the skin would eat the face
      const inner = blurred(plain.mask, size, Math.max(1, Math.round(size / 160)));
      for (let i = 0; i < mask.length; i++) mask[i] *= clamp((inner[i] - 0.6) / 0.35);
    }
    // soften a light that falls from one side
    const r = Math.max(1, Math.round(face.w * 0.15));
    const light = wide(gray.map((v, i) => v * mask[i]), r);
    const cover = wide(mask, r);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] > 0.5) { sum += light[i] / cover[i]; n++; }
    const mean = n ? sum / n : 0.5;
    const even = gray.map((v, i) => (mask[i] > 0 && light[i] > 0 ? v * Math.pow((mean * cover[i]) / light[i], 0.5 * mask[i]) : v));

    const inside = [];
    for (let i = 0; i < mask.length; i++) if (middle[i] && mask[i] > 0.6) inside.push(even[i]);
    inside.sort((a, b) => a - b);
    const hi = inside.length ? inside[Math.floor(inside.length * 0.88)] : 1;
    // a smooth face has few dark spots; its skin must still come out light
    const lo = inside.length ? Math.min(inside[Math.floor(inside.length * 0.03)], hi * 0.45) : 0;
    const span = Math.max(0.1, hi - lo);
    let tone = even.map((v) => clamp(((v - lo) / span - 0.5) * contrast + 0.5 + bright));
    const around = wide(tone, Math.max(1, Math.round(size / 36)));
    tone = tone.map((v, i) => clamp(v + 0.3 * (v - around[i]) * mask[i]));
    const near = wide(tone, Math.max(1, Math.round(size / 167)));
    tone = tone.map((v, i) => clamp(v + sharp * (v - near[i])));

    tone = tone.map((v, i) => mask[i] * v + (1 - mask[i]) * Math.min(v, level));

    const flat = wide(tone, Math.max(1, Math.round(size / 31)));
    const weight = tone.map((v, i) => {
      const u = ((i % size) + 0.5 - face.x) / face.w;
      const w = (((i / size) | 0) + 0.5 - face.top) / face.w;
      const eyes = Math.exp(-(((Math.abs(u) - 0.21) / 0.15) ** 2 + ((w - 0.42) / 0.1) ** 2));
      const nose = 0.7 * Math.exp(-((u / 0.13) ** 2 + ((w - 0.7) / 0.12) ** 2));
      return (0.5 + mask[i] * (1 + 3 * Math.abs(v - flat[i]))) * (1 + 3 * Math.max(eyes, nose));
    });
    const target = new Float32Array(rgb.length);
    for (let i = 0; i < target.length; i++) target[i] = tone[(i / 3) | 0] * (1 - skin);
    return { target, weight };
  }

  /* Sobel edge strength, after a small blur so that photo noise does not attract nails. */
  function edges(gray, size) {
    const blur = new Float32Array(gray);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += gray[(y + dy) * size + x + dx];
        blur[y * size + x] = s / 9;
      }
    }
    const out = new Float32Array(size * size);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const p = (dx, dy) => blur[(y + dy) * size + x + dx];
        const gx = p(1, -1) + 2 * p(1, 0) + p(1, 1) - p(-1, -1) - 2 * p(-1, 0) - p(-1, 1);
        const gy = p(-1, 1) + 2 * p(0, 1) + p(1, 1) - p(-1, -1) - 2 * p(0, -1) - p(1, -1);
        out[y * size + x] = Math.hypot(gx, gy);
      }
    }
    return out;
  }

  /* Picks up to `count` points on the strongest edges, at least `minGap` mm apart.
     Points near the middle are preferred, because that is where the face usually is. */
  function innerNails(gray, size, diameter, count, minGap) {
    const e = edges(gray, size);
    const px = diameter / size;
    const limit = diameter / 2 - Math.max(minGap, diameter * 0.03);
    const cand = [];
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const s = e[y * size + x];
        if (s < 0.25) continue;
        const mx = (x + 0.5 - size / 2) * px;
        const my = (y + 0.5 - size / 2) * px;
        const r = Math.hypot(mx, my);
        if (r >= limit) continue;
        const centre = 1 - 0.6 * (r / (diameter / 2));
        cand.push({ x: mx, y: my, s: s * centre });
      }
    }
    cand.sort((a, b) => b.s - a.s);
    const picked = [];
    for (const c of cand) {
      if (picked.length >= count) break;
      if (picked.every((p) => Math.hypot(p.x - c.x, p.y - c.y) >= minGap)) picked.push({ x: c.x, y: c.y });
    }
    return picked;
  }

  function labelInner(points) {
    return points
      .slice()
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((p, i) => ({ x: p.x, y: p.y, label: 'I' + (i + 1), rim: false }));
  }

  /* Pixel indices crossed by a straight line, one per step along the longer axis. */
  function linePixels(a, b, size, buf) {
    const dx = b.px - a.px;
    const dy = b.py - a.py;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    let n = 0;
    for (let i = 0; i <= steps; i++) {
      let x = Math.round(a.px + (dx * i) / steps - 0.5);
      let y = Math.round(a.py + (dy * i) / steps - 0.5);
      x = x < 0 ? 0 : x >= size ? size - 1 : x;
      y = y < 0 ? 0 : y >= size ? size - 1 : y;
      buf[n++] = y * size + x;
    }
    return { n, stretch: Math.hypot(dx, dy) / steps };
  }

  /* Solver for a single thread colour.
     Every crossing thread adds a fixed amount of density, so lines can be added and taken away freely.
     1. The tones are scaled so that the line budget is just enough to draw the whole picture.
     2. A greedy pass lays one continuous thread.
     3. Refining passes revisit every nail on the path and move it where the picture gains most.
        The thread stays continuous, because only the nail between two neighbours changes. */
  async function solveSingle(opts) {
    const { size, diameter, nails, threadMm, background, colors, maxLines } = opts;
    const onProgress = opts.onProgress || (() => {});
    const pause = opts.pause || (() => Promise.resolve());
    const passes = opts.passes === undefined ? 2 : opts.passes;
    const S = Math.min(size, SOLVE_SIZE);
    const px = diameter / S;
    const P = nails.length;
    const mid = S / 2;
    const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const paper = lum(background);
    const range = lum(colors[0].rgb) - paper;
    if (Math.abs(range) < 0.05) throw new Error('thread and canvas have the same colour');

    // how much thread each spot wants, 0..1
    const gray = toGray(opts.target);
    const want = new Float32Array(S * S);
    let area = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (Math.hypot(x + 0.5 - mid, y + 0.5 - mid) > mid) continue;
        let s = 0;
        let n = 0;
        const y1 = Math.ceil(((y + 1) * size) / S);
        const x1 = Math.ceil(((x + 1) * size) / S);
        for (let yy = Math.floor((y * size) / S); yy < y1; yy++) {
          for (let xx = Math.floor((x * size) / S); xx < x1; xx++) { s += gray[yy * size + xx]; n++; }
        }
        want[y * S + x] = Math.min(1, Math.max(0, (s / n - paper) / range));
        area += want[y * S + x] * px * px;
      }
    }
    const density = Math.min(MAX_DENSITY, (maxLines * threadMm * diameter * 0.7) / Math.max(area, 1));

    const rest = new Float32Array(S * S); // density still missing
    const weight = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const p = y * S + x;
        if (Math.hypot(x + 0.5 - mid, y + 0.5 - mid) > mid) continue;
        rest[p] = density * want[p];
        weight[p] = opts.weight
          ? opts.weight[Math.floor(((y + 0.5) * size) / S) * size + Math.floor(((x + 0.5) * size) / S)]
          : 1 + 0.5 * Math.exp(-(((y / S - 0.45) / 0.25) ** 2 + ((x / S - 0.5) / 0.25) ** 2)); // the face
      }
    }
    const error = () => rest.reduce((s, v) => s + v * v, 0) / rest.length;

    const scale = (mid - 1.5) / (diameter / 2);
    const X = nails.map((n) => mid + n.x * scale - 0.5);
    const Y = nails.map((n) => mid + n.y * scale - 0.5);
    const allowed = new Uint8Array(P * P);
    for (let a = 0; a < P; a++) {
      for (let b = 0; b < P; b++) {
        const min = nails[a].rim && nails[b].rim ? 0.12 : 0.04;
        allowed[a * P + b] = Math.hypot(nails[a].x - nails[b].x, nails[a].y - nails[b].y) > diameter * min ? 1 : 0;
      }
    }

    // Walks a line along its longer axis, sharing each step between the two nearest pixels.
    // dir 0 measures the gain of adding the line, +1 adds it, -1 takes it away.
    let steps = 1;
    function walk(a, b, dir) {
      const steep = Math.abs(Y[b] - Y[a]) > Math.abs(X[b] - X[a]);
      const U = steep ? Y : X;
      const V = steep ? X : Y;
      const s = U[a] < U[b] ? a : b;
      const e = s === a ? b : a;
      const slope = (V[e] - V[s]) / (U[e] - U[s] || 1);
      const d = (threadMm / px) * Math.sqrt(1 + slope * slope);
      const u0 = Math.round(U[s]);
      const u1 = Math.round(U[e]);
      const su = steep ? S : 1;
      const sv = steep ? 1 : S;
      let v = V[s] + slope * (u0 - U[s]);
      let gain = 0;
      for (let u = u0; u <= u1; u++, v += slope) {
        const v0 = v | 0;
        const p = u * su + v0 * sv;
        const q = p + sv;
        const dq = d * (v - v0);
        const dp = d - dq;
        if (dir === 0) gain += weight[p] * dp * (2 * rest[p] - dp) + weight[q] * dq * (2 * rest[q] - dq);
        else { rest[p] -= dir * dp; rest[q] -= dir * dq; }
      }
      steps = u1 - u0 + 1;
      return gain;
    }

    const used = new Uint8Array(P * P);
    const lay = (a, b, dir) => {
      walk(a, b, dir);
      used[a * P + b] = used[b * P + a] = dir > 0 ? 1 : 0;
    };
    const free = (a, b) => allowed[a * P + b] && !used[a * P + b];

    const errorBefore = error();
    const path = [0];
    const part = 1 / (1 + passes);
    while (path.length <= maxLines) {
      const a = path[path.length - 1];
      let best = -1;
      let bestScore = 0;
      for (let b = 0; b < P; b++) {
        if (!free(a, b)) continue;
        const score = walk(a, b, 0) / steps;
        if (score > bestScore) { bestScore = score; best = b; }
      }
      if (best < 0) break;
      lay(a, best, 1);
      path.push(best);
      if (path.length % 60 === 0) {
        onProgress((path.length / maxLines) * part, path.length - 1);
        await pause();
      }
    }
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 1; i < path.length - 1; i++) {
        const a = path[i - 1];
        const b = path[i + 1];
        const old = path[i];
        lay(a, old, -1);
        lay(old, b, -1);
        let best = old;
        let bestGain = walk(a, old, 0) + walk(old, b, 0) + 1e-9;
        for (let x = 0; x < P; x++) {
          if (!free(a, x) || !free(x, b)) continue;
          const gain = walk(a, x, 0) + walk(x, b, 0);
          if (gain > bestGain) { bestGain = gain; best = x; }
        }
        lay(a, best, 1);
        lay(best, b, 1);
        path[i] = best;
        if (i % 30 === 0) {
          onProgress(part * (1 + pass + i / path.length), path.length - 1);
          await pause();
        }
      }
    }
    const lines = path.length - 1;
    return { segments: lines ? [{ color: 0, path }] : [], lines, errorBefore, errorAfter: error() };
  }

  /* Greedy solver for several colours. Each step lays the line that lowers the squared error per unit
     length the most. Every colour is one continuous thread; with several colours
     the work is grouped into blocks so the builder does not keep swapping spools. */
  async function solve(opts) {
    const { target, size, diameter, nails, threadMm, background, colors, maxLines } = opts;
    const blockSize = opts.blockSize || 150;
    const onProgress = opts.onProgress || (() => {});
    const pause = opts.pause || (() => Promise.resolve());
    if (!(threadMm > 0)) throw new Error('thread width must be a positive number');
    if (colors.length === 1) return solveSingle(opts);
    const px = diameter / size;
    const alpha = Math.min(1, threadMm / px);
    const minLen = (opts.minLineMm || diameter * 0.04) / px;
    const pts = nails.map((n) => ({ px: n.x / px + size / 2, py: n.y / px + size / 2 }));
    const N = pts.length;

    const mono = colors.every((c) => isGrey(c.rgb)) && isGrey(background);
    const ch = mono ? 1 : 3;
    const goal = mono ? toGray(target) : target;
    const canvas = new Float32Array(size * size * ch);
    for (let i = 0; i < canvas.length; i++) canvas[i] = background[i % ch];

    // edges count for more, so eyes and lips are not sacrificed to flat areas
    const e = edges(toGray(target), size);
    const weight = new Float32Array(size * size);
    for (let i = 0; i < weight.length; i++) weight[i] = (1 + Math.min(2, e[i])) * (opts.focus ? 1 + 1.5 * opts.focus[i] : 1);

    const error = () => {
      let s = 0;
      let count = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) > size / 2) continue;
          const i = y * size + x;
          for (let c = 0; c < ch; c++) s += (canvas[i * ch + c] - goal[i * ch + c]) ** 2;
          count += ch;
        }
      }
      return s / count;
    };

    const used = colors.map(() => new Uint8Array(N * N));
    const current = colors.map(() => 0);
    const started = colors.map(() => false);
    const buf = new Int32Array(size * 2 + 4);

    function bestFrom(from, color) {
      const rgb = colors[color].rgb;
      let best = null;
      for (let to = 0; to < N; to++) {
        if (to === from || used[color][from * N + to]) continue;
        const a = pts[from];
        const b = pts[to];
        if (Math.hypot(b.px - a.px, b.py - a.py) < minLen) continue;
        const { n, stretch } = linePixels(a, b, size, buf);
        const al = Math.min(1, alpha * stretch);
        let gain = 0;
        for (let k = 0; k < n; k++) {
          const i = buf[k];
          const w = weight[i];
          for (let c = 0; c < ch; c++) {
            const have = canvas[i * ch + c];
            const want = goal[i * ch + c];
            const next = have + (rgb[c] - have) * al;
            gain += w * ((have - want) * (have - want) - (next - want) * (next - want));
          }
        }
        const score = gain / n;
        if (score > 1e-6 && (!best || score > best.score)) best = { from, to, color, score };
      }
      return best;
    }

    /* A colour that has not started yet may begin at any nail. */
    function bestStart(color) {
      let best = null;
      const step = Math.max(1, Math.floor(N / 24));
      for (let from = 0; from < N; from += step) {
        const b = bestFrom(from, color);
        if (b && (!best || b.score > best.score)) best = b;
      }
      return best;
    }

    function draw(move) {
      const { n, stretch } = linePixels(pts[move.from], pts[move.to], size, buf);
      const al = Math.min(1, alpha * stretch);
      const rgb = colors[move.color].rgb;
      for (let k = 0; k < n; k++) {
        const i = buf[k];
        for (let c = 0; c < ch; c++) canvas[i * ch + c] += (rgb[c] - canvas[i * ch + c]) * al;
      }
      used[move.color][move.from * N + move.to] = 1;
      used[move.color][move.to * N + move.from] = 1;
      current[move.color] = move.to;
      started[move.color] = true;
    }

    const errorBefore = error();
    const segments = [];
    let lines = 0;
    while (lines < maxLines) {
      let move = null;
      for (let c = 0; c < colors.length; c++) {
        const b = started[c] ? bestFrom(current[c], c) : bestStart(c);
        if (b && (!move || b.score > move.score)) move = b;
      }
      if (!move) break;
      const color = move.color;
      const segment = { color, path: [move.from] };
      let inBlock = 0;
      while (move && lines < maxLines && (colors.length === 1 || inBlock < blockSize)) {
        draw(move);
        segment.path.push(move.to);
        lines++;
        inBlock++;
        if (lines % 25 === 0) {
          onProgress(lines / maxLines, lines);
          await pause();
        }
        move = lines < maxLines ? bestFrom(current[color], color) : null;
      }
      segments.push(segment);
    }

    return { segments, lines, errorBefore, errorAfter: error() };
  }

  function isGrey(c) {
    return Math.abs(c[0] - c[1]) < 0.02 && Math.abs(c[1] - c[2]) < 0.02;
  }

  /* Metres of thread per colour index. */
  function threadLengths(segments, nails, colorCount) {
    const out = new Array(colorCount).fill(0);
    for (const s of segments) {
      for (let i = 1; i < s.path.length; i++) {
        const a = nails[s.path[i - 1]];
        const b = nails[s.path[i]];
        out[s.color] += Math.hypot(a.x - b.x, a.y - b.y) / 1000 + WRAP_M;
      }
    }
    return out;
  }

  return { WRAP_M, subjectMask, styleTarget, sharpen, findFace, portrait, autoLevels, toGray, rimNails, edges, innerNails, labelInner, linePixels, solve, threadLengths };
});
