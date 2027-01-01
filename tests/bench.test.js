const test = require('node:test');
const assert = require('node:assert');
const Bench = require('../js/bench.js');
const Engine = require('../js/engine.js');

test('nails are placed as on a clock, N1 at the top', () => {
  const nails = Engine.rimNails(240, 500);
  assert.equal(Bench.clock(nails[0]), '12');
  assert.equal(Bench.clock(nails[60]), '3');
  assert.equal(Bench.clock(nails[120]), '6');
  assert.equal(Bench.clock(nails[150]), '7:30');
  assert.equal(Bench.clock(nails[239]), '12');
  assert.equal(Bench.clock(nails[10]), '12:30');
});

test('pace starts from the default and ignores breaks and double taps', () => {
  assert.equal(Bench.pace([]), 7);
  assert.equal(Bench.pace([4, 4, 4, 4]), 7);
  assert.equal(Bench.pace([4, 0.1, 4, 900, 4, 4, 4]), 4);
});

test('durations read naturally', () => {
  assert.equal(Bench.duration(20), '1 min se kam');
  assert.equal(Bench.duration(600), '10 min');
  assert.equal(Bench.duration(7200), '2 ghante');
  assert.equal(Bench.duration(3599), '1 ghante');
  assert.equal(Bench.duration(5400), '1 ghante 30 min');
});

test('thread notes appear only when the hands must do something', () => {
  const info = {
    nails: [0, 1, 2, 3].map((i) => ({ x: i, y: 0, label: `N${i + 1}` })),
    colors: [{ name: 'Kala' }, { name: 'Laal' }],
    segments: [{ color: 0, path: [0, 1, 2] }, { color: 0, path: [3, 1] }, { color: 1, path: [1, 2] }],
  };
  const moves = Bench.movesOf(info);
  assert.equal(moves.length, 4);
  assert.match(Bench.threadNote(moves, 0, info), /Kala dhaaga N1 par/);
  assert.equal(Bench.threadNote(moves, 1, info), '');
  assert.match(Bench.threadNote(moves, 2, info), /kaatein aur N4/);
  assert.match(Bench.threadNote(moves, 3, info), /badlein: Laal, N2/);
  assert.equal(Bench.threadNote(moves, 4, info), '');
});

test('sheets called empty really hold no drawing in the PDF', () => {
  const Output = require('../js/output.js');
  for (const diameter of [200, 400, 500, 600, 800]) {
    const nails = Engine.rimNails(300, diameter);
    const t = Output.tiles(diameter);
    const empty = Bench.emptySheets(t, diameter, Output.MARGIN);
    const info = { diameter, nails };
    const pdf = Buffer.from(Output.templatePdf(info, { tiled: true })).toString('latin1');
    const pages = pdf.split('stream\n').filter((_, i) => i % 2 === 1);
    const PT = 72 / 25.4;
    const pad = 10;
    for (const n of empty) {
      // start points of all lines and texts of this page, inside the clipped part (before Q)
      const body = pages[n - 1].split('\nQ')[0];
      const points = [...body.matchAll(/(-?[\d.]+) (-?[\d.]+) (?:m|l|Tm)\b/g)].map((m) => [m[1] / PT, 297 - m[2] / PT]);
      assert.ok(points.length > 300);
      const seen = points.filter(([x, y]) => x > pad && x < pad + t.viewW && y > pad && y < pad + t.viewH);
      assert.deepEqual(seen, [], `diameter ${diameter}, page ${n}`);
    }
  }
  assert.ok(Bench.emptySheets(Output.tiles(500), 500, Output.MARGIN).includes(4));
});
