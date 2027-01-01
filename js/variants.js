/* Which samples to make from one photo. Pure logic, no DOM. Each sample changes one thing of the base settings. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Variants = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = {
    zoom: [1, 4], sharp: [0, 2], skin: [0, 0.5], darkness: [0.5, 0.9], contrast: [0.5, 2.2], bright: [-0.4, 0.4],
  };

  /* base = values of the controls. Returns [{title, note, set}], where set holds the changed values.
     A change that runs into the end of its range and changes nothing is left out. */
  function list(base, hasFace) {
    const to = (key, value) => {
      const [lo, hi] = LIMITS[key];
      return { [key]: +Math.min(hi, Math.max(lo, value)).toFixed(2) };
    };
    const other = base.quality === 'fast'
      ? { title: 'Zyada lines', note: 'Patla dhaaga, zyada mehnat', set: { quality: 'best' }, preset: true }
      : { title: 'Kam mehnat', note: 'Mota dhaaga, kam lines', set: { quality: 'fast' }, preset: true };
    const first = { title: 'Auto', note: 'Tool ki apni settings', set: {} };
    const closer = { title: 'Chehra qareeb', note: 'Zoom zyada', set: to('zoom', base.zoom * 1.2) };
    const wider = { title: 'Chehra door', note: 'Baal aur kandhe bhi', set: to('zoom', base.zoom / 1.3) };
    const crisp = { title: 'Tafseel tez', note: 'Sharpen zyada', set: to('sharp', base.sharp + 0.8) };
    const strong = { title: 'Contrast zyada', note: 'Kala aur safed ka farq barha', set: to('contrast', base.contrast * 1.35) };
    const all = hasFace
      ? [
        first,
        { title: 'Chehra halka', note: 'Jild ka grey kam', set: to('skin', base.skin - 0.14) },
        { title: 'Chehra gehra', note: 'Jild ka grey zyada', set: to('skin', base.skin + 0.12) },
        closer, wider, crisp, strong,
        { title: 'Background halka', note: 'Peeche dhaaga kam', set: to('darkness', base.darkness - 0.2) },
        other,
      ]
      : [
        first,
        { title: 'Ghana background', note: 'Peeche dhaaga zyada', set: { look: 'dark' } },
        { title: 'Roshan', note: 'Roshni zyada', set: to('bright', base.bright + 0.12) },
        { title: 'Gehra', note: 'Roshni kam', set: to('bright', base.bright - 0.12) },
        closer, crisp, strong,
        { title: 'Andar nails', note: 'Safed background, andar bhi nails', set: { look: 'light' }, preset: true },
        other,
      ];
    return all.filter((v, i) => i === 0 || Object.keys(v.set).some((k) => v.set[k] !== base[k]));
  }

  return { list };
});
