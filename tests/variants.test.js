'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../js/variants.js');

const base = { zoom: 1.8, sharp: 0.8, skin: 0.3, darkness: 0.78, contrast: 1, bright: 0, look: 'auto', quality: 'best' };

test('a face gives nine samples, each changing one thing', () => {
  const all = V.list(base, true);
  assert.strictEqual(all.length, 9);
  assert.deepStrictEqual(all[0].set, {});
  for (const v of all.slice(1)) assert.strictEqual(Object.keys(v.set).length, 1, v.title);
  assert.strictEqual(new Set(all.map((v) => v.title)).size, 9);
});

test('samples stay inside the range of the controls and useless ones are dropped', () => {
  const all = V.list({ ...base, zoom: 1, skin: 0.5, sharp: 2 }, true);
  const titles = all.map((v) => v.title);
  assert.ok(!titles.includes('Chehra door') && !titles.includes('Chehra gehra') && !titles.includes('Tafseel tez'));
  assert.ok(titles.includes('Chehra halka'));
});

test('without a face other looks are offered, and quality flips', () => {
  const titles = V.list({ ...base, quality: 'fast' }, false).map((v) => v.title);
  assert.ok(titles.includes('Ghana background') && titles.includes('Zyada lines') && !titles.includes('Chehra halka'));
});
