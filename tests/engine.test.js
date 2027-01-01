'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');

const D = 500; // mm
const SIZE = 200; // working pixels

function image(fn) {
  const rgb = new Float32Array(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = fn(x, y);
      rgb.set([v, v, v], (y * SIZE + x) * 3);
    }
  }
  return rgb;
}

test('toGray uses luminance weights', () => {
  const g = E.toGray(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]));
  assert.ok(Math.abs(g[0] - 0.299) < 1e-3);
  assert.ok(Math.abs(g[1] - 0.587) < 1e-3);
  assert.ok(Math.abs(g[2] - 0.114) < 1e-3);
});

test('rim nails sit on the circle, numbered from the top, clockwise', () => {
  const n = E.rimNails(200, D);
  assert.strictEqual(n.length, 200);
  assert.strictEqual(n[0].label, 'N1');
  assert.ok(Math.abs(n[0].x) < 1e-6 && Math.abs(n[0].y + D / 2) < 1e-6);
  assert.ok(n[50].x > 249 && Math.abs(n[50].y) < 1e-6); // quarter turn = right side
  for (const p of n) assert.ok(Math.abs(Math.hypot(p.x, p.y) - D / 2) < 1e-6);
});

test('inner nails are on edges, inside the circle and spaced apart', () => {
  // dark square in the middle of a white picture
  const gray = E.toGray(image((x, y) => (x > 60 && x < 140 && y > 60 && y < 140 ? 0 : 1)));
  const nails = E.innerNails(gray, SIZE, D, 40, 12);
  assert.ok(nails.length > 10 && nails.length <= 40);
  const px = D / SIZE;
  for (const p of nails) {
    assert.ok(Math.hypot(p.x, p.y) < D / 2 - 12);
    const x = p.x / px + SIZE / 2, y = p.y / px + SIZE / 2;
    const edgeDist = Math.min(Math.abs(x - 60), Math.abs(x - 140), Math.abs(y - 60), Math.abs(y - 140));
    assert.ok(edgeDist < 5, 'nail away from any edge');
  }
  for (let i = 0; i < nails.length; i++) {
    for (let j = i + 1; j < nails.length; j++) {
      assert.ok(Math.hypot(nails[i].x - nails[j].x, nails[i].y - nails[j].y) >= 12);
    }
  }
});

test('labelInner numbers nails top to bottom', () => {
  const out = E.labelInner([{ x: 0, y: 50 }, { x: 0, y: -50 }]);
  assert.deepStrictEqual(out.map((n) => [n.label, n.y]), [['I1', -50], ['I2', 50]]);
});

async function solveDisc(extra) {
  const target = image((x, y) => (Math.hypot(x - 100, y - 100) < 40 ? 0 : 1));
  const nails = E.rimNails(80, D);
  return E.solve(Object.assign({
    target, size: SIZE, diameter: D, nails, threadMm: 0.5,
    background: [1, 1, 1], colors: [{ name: 'Kala', rgb: [0, 0, 0] }], maxLines: 300,
  }, extra));
}

test('solver darkens the dark area and reduces error', async () => {
  const r = await solveDisc();
  assert.ok(r.lines > 50 && r.lines <= 300);
  assert.ok(r.errorAfter < r.errorBefore * 0.8, `${r.errorBefore} -> ${r.errorAfter}`);
});

test('solver output is one continuous thread per colour with no repeated pair', async () => {
  const r = await solveDisc();
  assert.strictEqual(r.segments.length, 1);
  const path = r.segments[0].path;
  assert.strictEqual(path.length - 1, r.lines);
  const seen = new Set();
  for (let i = 1; i < path.length; i++) {
    assert.notStrictEqual(path[i], path[i - 1]);
    const key = [path[i], path[i - 1]].sort().join('-');
    assert.ok(!seen.has(key), 'pair used twice');
    seen.add(key);
  }
});

test('solver stops by itself on a blank picture', async () => {
  const r = await E.solve({
    target: image(() => 1), size: SIZE, diameter: D, nails: E.rimNails(40, D), threadMm: 0.5,
    background: [1, 1, 1], colors: [{ name: 'Kala', rgb: [0, 0, 0] }], maxLines: 100,
  });
  assert.strictEqual(r.lines, 0);
  assert.deepStrictEqual(r.segments, []);
});

test('a colour keeps its own continuous path across blocks', async () => {
  const r = await solveDisc({
    colors: [{ name: 'Kala', rgb: [0, 0, 0] }, { name: 'Grey', rgb: [0.5, 0.5, 0.5] }],
    blockSize: 25,
  });
  const last = {};
  for (const s of r.segments) {
    if (last[s.color] !== undefined) assert.strictEqual(s.path[0], last[s.color]);
    last[s.color] = s.path[s.path.length - 1];
  }
});

test('thread length adds chords plus wrap allowance', () => {
  const nails = [{ x: 0, y: 0 }, { x: 1000, y: 0 }];
  const out = E.threadLengths([{ color: 0, path: [0, 1, 0] }], nails, 1);
  assert.ok(Math.abs(out[0] - (2 + 2 * E.WRAP_M)) < 1e-9);
});

test('solver rejects a missing thread width instead of drawing nothing', async () => {
  await assert.rejects(solveDisc({ threadMm: NaN }), /thread width/);
});

// light grey wall with a darker "head" in the middle
const portrait = image((x, y) => (Math.hypot(x - 100, y - 100) < 50 ? (x < 100 ? 0.3 : 0.7) : 0.9));
const at = (a, x, y) => a[y * SIZE + x];

test('auto mask separates a plain background from the subject', () => {
  const m = E.subjectMask(portrait, SIZE, { mode: 'auto' });
  assert.ok(at(m.mask, 100, 100) > 0.9);
  assert.ok(at(m.mask, 100, 20) < 0.1);
  assert.strictEqual(m.used, 'auto');
});

test('auto mask falls back to the oval when it finds no background', () => {
  const noise = image((x, y) => ((x * 37 + y * 91) % 17) / 17);
  const m = E.subjectMask(noise, SIZE, { mode: 'auto', oval: { x: 0, y: 0, w: 0.6, h: 0.8 } });
  assert.strictEqual(m.used, 'oval');
  assert.ok(at(m.mask, 100, 100) > 0.9 && at(m.mask, 10, 100) < 0.1);
});

test('dark look blackens the background and keeps the highlights of the subject light', () => {
  const { mask } = E.subjectMask(portrait, SIZE, { mode: 'auto' });
  const out = E.styleTarget(portrait, mask, 0.15);
  assert.ok(Math.abs(out[(20 * SIZE + 100) * 3] - 0.15) < 0.02);
  assert.ok(out[(100 * SIZE + 120) * 3] > 0.9);
  assert.ok(out[(100 * SIZE + 80) * 3] < 0.1);
});

test('light look turns the background white', () => {
  const { mask } = E.subjectMask(portrait, SIZE, { mode: 'auto' });
  const out = E.styleTarget(portrait, mask, 1);
  assert.ok(out[(20 * SIZE + 100) * 3] > 0.98);
});

test('soft grey look keeps every tone between the thread-dense grey and light grey', () => {
  const { mask } = E.subjectMask(portrait, SIZE, { mode: 'auto' });
  const out = E.styleTarget(portrait, mask, 0.22, 0.22, 0.95);
  assert.ok(Math.min(...out) > 0.219 && Math.max(...out) < 0.951);
});

test('refining passes improve on the greedy result', async () => {
  const plain = await solveDisc({ passes: 0 });
  const refined = await solveDisc({ passes: 2 });
  assert.ok(refined.errorAfter < plain.errorAfter, `${plain.errorAfter} -> ${refined.errorAfter}`);
});

test('solver keeps to the line budget', async () => {
  const r = await solveDisc({ maxLines: 120 });
  assert.ok(r.lines <= 120);
});

test('white thread on a black canvas fills the light parts', async () => {
  const r = await solveDisc({ background: [0, 0, 0], colors: [{ name: 'Safed', rgb: [1, 1, 1] }] });
  assert.ok(r.lines > 50 && r.errorAfter < r.errorBefore);
});

test('same colour thread and canvas is refused', async () => {
  await assert.rejects(solveDisc({ colors: [{ name: 'Safed', rgb: [1, 1, 1] }] }), /same colour/);
});

test('autoLevels spreads a flat picture from dark to light', () => {
  const gray = E.toGray(image((x) => 0.4 + 0.2 * (x / SIZE)));
  const { bright, contrast } = E.autoLevels(gray, SIZE);
  assert.ok(contrast > 2);
  assert.ok(Math.abs(bright) < 0.05);
});

test('sharpen raises contrast at an edge and leaves flat areas alone', () => {
  const src = image((x) => (x < 100 ? 0.4 : 0.6));
  const out = E.sharpen(src, SIZE, 1);
  assert.ok(at(E.toGray(out), 99, 100) < 0.39 && at(E.toGray(out), 100, 100) > 0.61);
  assert.ok(Math.abs(at(E.toGray(out), 20, 100) - 0.4) < 1e-4);
});

/* A skin coloured oval with dark eyes and mouth on a wall. */
function portraitPhoto(w, h, face, skin, wall) {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5 - face.x) / face.w;
      const v = (y + 0.5 - face.top) / face.w;
      const eye = Math.hypot((Math.abs(u) - 0.2) / 0.08, (v - 0.5) / 0.04) < 1;
      const c = Math.hypot(u / 0.5, (v - 0.65) / 0.65) < 1 ? (eye ? [0.1, 0.08, 0.07] : skin) : wall;
      rgb.set(c, (y * w + x) * 3);
    }
  }
  return rgb;
}

test('findFace finds dark and light skin, and copes with pictures without a face', () => {
  const face = { x: 80, top: 50, w: 50 };
  for (const skin of [[0.85, 0.65, 0.55], [0.7, 0.48, 0.36], [0.36, 0.23, 0.17]]) {
    const f = E.findFace(portraitPhoto(150, 200, face, skin, [0.6, 0.62, 0.65]), 150, 200);
    assert.ok(f, `skin ${skin}`);
    assert.ok(Math.abs(f.x - 80) < 3 && Math.abs(f.w - 50) < 5 && Math.abs(f.top - 50) < 6, JSON.stringify(f));
  }
  assert.strictEqual(E.findFace(new Float32Array(150 * 200 * 3).fill(0.5), 150, 200), null);
  assert.strictEqual(E.findFace(new Float32Array(150 * 200 * 3).map((_, i) => [0.7, 0.48, 0.36][i % 3]), 150, 200), null);
});

test('portrait gives a light face with dark eyes on a dark background, even on a light wall', () => {
  const face = { x: 100, top: 45, w: 110 };
  const opts = { level: 0.22, sharp: 0.8, bright: 0, contrast: 1 };
  const { target, weight } = E.portrait(portraitPhoto(SIZE, SIZE, face, [0.7, 0.48, 0.36], [0.9, 0.9, 0.9]), SIZE, face, opts);
  const g = E.toGray(target);
  assert.ok(at(g, 100, 130) > 0.8, 'cheek');
  assert.ok(at(g, 122, 100) < 0.2, 'eye');
  assert.ok(at(g, 8, 100) < 0.25, 'wall');
  assert.ok(at(weight, 122, 100) > 2 * at(weight, 8, 100), 'features count more');
  assert.ok(weight.every(Number.isFinite) && target.every(Number.isFinite));
});

test('a wall in the colour of the skin does not eat the face', () => {
  const face = { x: 100, top: 45, w: 110 };
  const opts = { level: 0.22, sharp: 0.8, bright: 0, contrast: 1 };
  const g = E.toGray(E.portrait(portraitPhoto(SIZE, SIZE, face, [0.8, 0.6, 0.5], [0.82, 0.62, 0.52]), SIZE, face, opts).target);
  assert.ok(at(g, 100, 130) > 0.8);
});

test('grey skin keeps the face lighter than its eyes and the eyes count most', () => {
  const face = { x: 100, top: 45, w: 110 };
  const opts = { level: 0.22, sharp: 0.8, bright: 0, contrast: 1, skin: 0.3 };
  const { target, weight } = E.portrait(portraitPhoto(SIZE, SIZE, face, [0.7, 0.48, 0.36], [0.9, 0.9, 0.9]), SIZE, face, opts);
  const g = E.toGray(target);
  assert.ok(at(g, 100, 130) > 0.55 && at(g, 100, 130) <= 0.701);
  assert.ok(at(g, 122, 100) < 0.15);
  assert.ok(at(weight, 122, 92) > 2 * at(weight, 100, 60));
});
