'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');
const O = require('../js/output.js');

const nails = E.rimNails(240, 500).concat(E.labelInner([{ x: 10, y: 20 }]));
const info = {
  diameter: 500,
  nails,
  colors: [{ name: 'Kala', rgb: [0, 0, 0] }],
  segments: [{ color: 0, path: [0, 100, 240, 7] }],
  summary: ['Size: 50 cm'],
};
const str = (bytes) => Buffer.from(bytes).toString('latin1');
const boxes = (pdf) => [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [+m[1], +m[2]]);

function checkXref(pdf) {
  const start = +pdf.match(/startxref\n(\d+)/)[1];
  assert.ok(pdf.slice(start).startsWith('xref'));
  const entries = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n /gm)];
  entries.forEach((m, i) => assert.ok(pdf.slice(+m[1]).startsWith(`${i + 1} 0 obj`)));
}

test('full size template is one page at true scale', () => {
  const pdf = str(O.templatePdf(info, { tiled: false }));
  assert.ok(pdf.startsWith('%PDF-1.4'));
  const b = boxes(pdf);
  assert.strictEqual(b.length, 1);
  const side = ((500 + 2 * O.MARGIN) * 72) / 25.4;
  assert.ok(Math.abs(b[0][0] - side) < 0.1 && Math.abs(b[0][1] - side) < 0.1);
  assert.ok(pdf.includes('(240)') && pdf.includes('(I1)'));
  checkXref(pdf);
});

test('tiled template uses A4 pages that cover the whole design', () => {
  const pdf = str(O.templatePdf(info, { tiled: true }));
  const b = boxes(pdf);
  const t = O.tiles(500);
  assert.strictEqual(b.length, t.cols * t.rows);
  assert.ok(Math.abs(b[0][0] - (210 * 72) / 25.4) < 0.1);
  assert.ok(t.cols * t.stepX + O.OVERLAP >= 500 + 2 * O.MARGIN);
  assert.ok(t.rows * t.stepY + O.OVERLAP >= 500 + 2 * O.MARGIN);
  checkXref(pdf);
});

test('linkage text lists every step from nail to nail', () => {
  const txt = O.linkageText(info);
  assert.ok(txt.includes('1. N1 -> N101'));
  assert.ok(txt.includes('2. N101 -> I1'));
  assert.ok(txt.includes('3. I1 -> N8'));
  assert.ok(txt.includes('Size: 50 cm'));
});

test('linkage PDF paginates long sequences and escapes text', () => {
  const path = Array.from({ length: 1001 }, (_, i) => i % 240);
  const pdf = str(O.linkagePdf(Object.assign({}, info, {
    segments: [{ color: 0, path }],
    colors: [{ name: 'Kala (main)', rgb: [0, 0, 0] }],
  })));
  assert.ok(boxes(pdf).length >= 5);
  assert.ok(pdf.includes('Kala \\(main\\)'));
  assert.ok(pdf.includes('(1000. '));
  checkXref(pdf);
});

const saved = Object.assign({}, info, { threadMm: 0.1, canvas: '#ffffff', colors: [{ name: 'Kala', hex: '#111111' }] });

test('a saved pattern opens again with the same steps', () => {
  const back = O.parsePattern(O.patternJson(saved));
  assert.deepStrictEqual(back.segments, saved.segments);
  assert.strictEqual(back.nails.length, nails.length);
  assert.strictEqual(O.linkageText(back).includes('2. N101 -> I1'), true);
});

test('broken or foreign pattern files are refused', () => {
  assert.throws(() => O.parsePattern('hello'), /pattern file/);
  assert.throws(() => O.parsePattern('{}'), /pattern file/);
  const broken = JSON.parse(O.patternJson(saved));
  broken.segments[0].path[1] = 9999;
  assert.throws(() => O.parsePattern(JSON.stringify(broken)), /pattern file/);
});
