/* Small sums for the winding bench: where a nail is, how long is left, when to change thread. Pure logic, no DOM. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Bench = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_PACE = 7; // seconds per line, until the real pace is known

  /* One entry per line, in order. */
  function movesOf(info) {
    const moves = [];
    for (const s of info.segments) {
      for (let i = 1; i < s.path.length; i++) moves.push({ a: s.path[i - 1], b: s.path[i], color: s.color });
    }
    return moves;
  }

  /* Place of a nail as on a clock face, to the nearest half hour: "3", "7:30". */
  function clock(nail) {
    const turn = (Math.atan2(nail.x, -nail.y) / (2 * Math.PI) + 1) % 1;
    const half = Math.round(turn * 24) % 24;
    return `${Math.floor(half / 2) || 12}${half % 2 ? ':30' : ''}`;
  }

  /* Seconds per line from the last gaps between steps. Breaks and double taps do not count. */
  function pace(gaps) {
    const real = gaps.filter((s) => s >= 0.8 && s <= 60).slice(-30);
    return real.length < 5 ? DEFAULT_PACE : real.reduce((a, b) => a + b, 0) / real.length;
  }

  function duration(seconds) {
    const min = Math.round(seconds / 60);
    if (min < 1) return '1 min se kam';
    const h = Math.floor(min / 60);
    if (!h) return `${min} min`;
    return min % 60 ? `${h} ghante ${min % 60} min` : `${h} ghante`;
  }

  /* What the hands must do before this step, besides going to the next nail. */
  function threadNote(moves, step, info) {
    const move = moves[step];
    if (!move) return '';
    const nail = info.nails[move.a].label;
    const name = info.colors[move.color].name;
    if (step === 0) return `${name} dhaaga ${nail} par bandhein`;
    const before = moves[step - 1];
    if (before.color !== move.color) return `Dhaaga badlein: ${name}, ${nail} par bandhein`;
    if (before.b !== move.a) return `Dhaaga kaatein aur ${nail} par dobara bandhein`;
    return '';
  }

  /* Numbers of the A4 sheets on which the template draws nothing. t = Output.tiles(diameter). */
  function emptySheets(t, diameter, margin) {
    const mid = margin + diameter / 2;
    const reach = diameter / 2 + 10; // the nail numbers stand outside the circle
    const rulerY = margin * 2 + diameter - 6; // the 10 cm check line, from x = 5 to 105, with its text above
    const out = [];
    for (let row = 0; row < t.rows; row++) {
      for (let col = 0; col < t.cols; col++) {
        const x = col * t.stepX;
        const y = row * t.stepY;
        const dx = Math.max(x - mid, 0, mid - x - t.viewW);
        const dy = Math.max(y - mid, 0, mid - y - t.viewH);
        const ruler = x <= 105 && y <= rulerY + 2 && y + t.viewH >= rulerY - 6;
        if (Math.hypot(dx, dy) > reach && !ruler) out.push(row * t.cols + col + 1);
      }
    }
    return out;
  }

  return { emptySheets, DEFAULT_PACE, movesOf, clock, pace, duration, threadNote };
});
