/* Printable files. A tiny vector PDF writer, so the site needs no libraries and works offline. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Output = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PT = 72 / 25.4;
  const MARGIN = 30; // blank border round the circle, mm
  const OVERLAP = 10; // overlap between A4 tiles, mm
  const A4 = { w: 210, h: 297, pad: 10 };
  const f = (n) => (Math.round(n * 1000) / 1000).toString();

  /* Standard PDF fonts only cover basic characters. */
  const clean = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');

  /* All page methods take millimetres measured from the top left corner. */
  function createPage(wmm, hmm) {
    const ops = [];
    const X = (x) => f(x * PT);
    const Y = (y) => f((hmm - y) * PT);
    const page = {
      wmm, hmm, ops,
      line(x1, y1, x2, y2, width = 0.2, gray = 0) {
        ops.push(`${f(gray)} G ${f(width * PT)} w ${X(x1)} ${Y(y1)} m ${X(x2)} ${Y(y2)} l S`);
      },
      circle(cx, cy, r, width = 0.2, gray = 0, fill = false) {
        const k = 0.5523 * r;
        ops.push(`${f(gray)} ${fill ? 'g' : 'G'} ${f(width * PT)} w ${X(cx + r)} ${Y(cy)} m ` +
          `${X(cx + r)} ${Y(cy + k)} ${X(cx + k)} ${Y(cy + r)} ${X(cx)} ${Y(cy + r)} c ` +
          `${X(cx - k)} ${Y(cy + r)} ${X(cx - r)} ${Y(cy + k)} ${X(cx - r)} ${Y(cy)} c ` +
          `${X(cx - r)} ${Y(cy - k)} ${X(cx - k)} ${Y(cy - r)} ${X(cx)} ${Y(cy - r)} c ` +
          `${X(cx + k)} ${Y(cy - r)} ${X(cx + r)} ${Y(cy - k)} ${X(cx + r)} ${Y(cy)} c ${fill ? 'f' : 'S'}`);
      },
      /* angle is in degrees, clockwise on the page; size is the letter height in mm */
      text(x, y, value, size = 3, angle = 0) {
        const a = (-angle * Math.PI) / 180;
        const c = Math.cos(a);
        const s = Math.sin(a);
        ops.push(`0 g BT /F1 ${f(size * PT)} Tf ${f(c)} ${f(s)} ${f(-s)} ${f(c)} ${X(x)} ${Y(y)} Tm (${clean(value)}) Tj ET`);
      },
      clip(x, y, w, h) {
        ops.push(`q ${X(x)} ${Y(y + h)} ${f(w * PT)} ${f(h * PT)} re W n`);
      },
      unclip() {
        ops.push('Q');
      },
    };
    return page;
  }

  function build(pages) {
    const objects = [];
    const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
    objects.push('<< /Type /Catalog /Pages 2 0 R >>');
    objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    pages.forEach((p, i) => {
      const stream = p.ops.join('\n');
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(p.wmm * PT)} ${f(p.hmm * PT)}] ` +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
      objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });

    let out = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  }

  /* Draws the nail template with its top left corner at (ox, oy). */
  function drawTemplate(page, info, ox, oy) {
    const r = info.diameter / 2;
    const cx = ox + MARGIN + r;
    const cy = oy + MARGIN + r;
    page.circle(cx, cy, r, 0.2, 0.6);
    const cross = (x, y, s) => {
      page.line(x - s, y, x + s, y, 0.15);
      page.line(x, y - s, x, y + s, 0.15);
      page.circle(x, y, 0.4, 0.1, 0, true);
    };
    for (const n of info.nails) {
      const x = cx + n.x;
      const y = cy + n.y;
      cross(x, y, 1.5);
      if (n.rim) {
        // number written outwards, along the radius; flipped on the left so it is not upside down
        const num = n.label.slice(1);
        const a = Math.atan2(n.y, n.x);
        const left = Math.cos(a) < -1e-9;
        const size = 2.4;
        const start = left ? 3 + num.length * size * 0.556 : 3;
        const tx = x + Math.cos(a) * start;
        const ty = y + Math.sin(a) * start;
        const deg = (a * 180) / Math.PI + (left ? 180 : 0);
        const shift = size * 0.35;
        const rad = (deg * Math.PI) / 180;
        page.text(tx - Math.sin(rad) * shift, ty + Math.cos(rad) * shift, num, size, deg);
      } else {
        page.text(x + 1, y - 1, n.label, 2);
      }
    }
    page.line(cx - 8, cy, cx + 8, cy, 0.3);
    page.line(cx, cy - 8, cx, cy + 8, 0.3);
    page.text(cx - 6, oy + 8, 'TOP / UPAR', 4);
    // ruler to confirm the printer did not rescale
    const ry = oy + MARGIN * 2 + info.diameter - 6;
    page.line(ox + 5, ry, ox + 105, ry, 0.3);
    page.line(ox + 5, ry - 2, ox + 5, ry + 2, 0.3);
    page.line(ox + 105, ry - 2, ox + 105, ry + 2, 0.3);
    page.text(ox + 5, ry - 3, 'Check: ye line theek 10 cm honi chahiye (print 100%)', 2.5);
  }

  function tiles(diameter) {
    const total = diameter + 2 * MARGIN;
    const viewW = A4.w - 2 * A4.pad;
    const viewH = A4.h - 2 * A4.pad;
    const stepX = viewW - OVERLAP;
    const stepY = viewH - OVERLAP;
    return {
      viewW, viewH, stepX, stepY,
      cols: Math.ceil((total - OVERLAP) / stepX),
      rows: Math.ceil((total - OVERLAP) / stepY),
    };
  }

  function templatePdf(info, opts) {
    if (!opts.tiled) {
      const side = info.diameter + 2 * MARGIN;
      const page = createPage(side, side);
      drawTemplate(page, info, 0, 0);
      return build([page]);
    }
    const t = tiles(info.diameter);
    const pages = [];
    for (let row = 0; row < t.rows; row++) {
      for (let col = 0; col < t.cols; col++) {
        const page = createPage(A4.w, A4.h);
        page.clip(A4.pad, A4.pad, t.viewW, t.viewH);
        drawTemplate(page, info, A4.pad - col * t.stepX, A4.pad - row * t.stepY);
        page.unclip();
        // crop corners and the place of this sheet in the grid
        for (const x of [A4.pad, A4.pad + t.viewW]) {
          for (const y of [A4.pad, A4.pad + t.viewH]) {
            page.line(x - 4, y, x + 4, y, 0.15, 0.5);
            page.line(x, y - 4, x, y + 4, 0.15, 0.5);
          }
        }
        page.text(A4.pad, A4.h - 3, `Row ${row + 1}/${t.rows}, Column ${col + 1}/${t.cols} - ${OVERLAP} mm overlap`, 3);
        pages.push(page);
      }
    }
    return build(pages);
  }

  /* One entry per thread move, plus a heading wherever a new run of one colour begins. */
  function steps(info) {
    const out = [];
    let n = 0;
    info.segments.forEach((s, i) => {
      const from = info.nails[s.path[0]].label;
      out.push({ head: `Hissa ${i + 1}: ${info.colors[s.color].name} - shuru ${from}` });
      for (let k = 1; k < s.path.length; k++) {
        n++;
        out.push({ text: `${n}. ${info.nails[s.path[k - 1]].label} -> ${info.nails[s.path[k]].label}` });
      }
    });
    return out;
  }

  function linkageText(info) {
    const lines = ['STRING ART - NAIL LINKAGE', ...info.summary, ''];
    for (const s of steps(info)) lines.push(s.head ? `\n=== ${s.head} ===` : s.text);
    return lines.join('\n') + '\n';
  }

  function linkagePdf(info) {
    const COLS = 4;
    const colW = 48;
    const rowH = 4.8;
    const bottom = 285;
    const pages = [];
    let page;
    let top;
    let col;
    let y;
    const newPage = () => {
      page = createPage(A4.w, A4.h);
      pages.push(page);
      top = 18;
      if (pages.length === 1) {
        page.text(10, 14, 'String art - nail linkage', 6);
        info.summary.forEach((s, i) => page.text(10, 21 + i * 5, s, 3.5));
        top = 24 + info.summary.length * 5;
      }
      page.text(A4.w - 25, 8, `Page ${pages.length}`, 3);
      col = 0;
      y = top;
    };
    const advance = () => {
      y += rowH;
      if (y > bottom) {
        col++;
        y = top;
        if (col === COLS) newPage();
      }
    };
    newPage();
    for (const s of steps(info)) {
      const x = 10 + col * colW;
      if (s.head) {
        page.text(x, y, s.head, 2.8);
        page.line(x, y + 1.2, x + colW - 6, y + 1.2, 0.3);
      } else {
        page.circle(x + 1.2, y - 1.1, 1.2, 0.15, 0.4); // tick box
        page.text(x + 4, y, s.text, 3);
      }
      advance();
    }
    return build(pages);
  }

  /* A saved pattern holds everything needed to go on with the work another day. */
  function patternJson(info) {
    return JSON.stringify({
      app: 'string-art-studio', version: 1,
      diameter: info.diameter, threadMm: info.threadMm, canvas: info.canvas,
      colors: info.colors.map((c) => ({ name: c.name, hex: c.hex })),
      nails: info.nails.map((n) => ({ x: +n.x.toFixed(3), y: +n.y.toFixed(3), label: n.label, rim: n.rim })),
      segments: info.segments,
    });
  }

  function parsePattern(text) {
    const bad = () => new Error('Ye String Art Studio ki pattern file nahi hai.');
    let d;
    try { d = JSON.parse(text); } catch (e) { throw bad(); }
    const hex = (v) => /^#[0-9a-f]{6}$/i.test(v);
    const number = (v) => typeof v === 'number' && Number.isFinite(v);
    const ok = d && d.app === 'string-art-studio' && d.version === 1 &&
      number(d.diameter) && d.diameter > 0 && number(d.threadMm) && d.threadMm > 0 && hex(d.canvas) &&
      Array.isArray(d.colors) && d.colors.length > 0 && d.colors.every((c) => c && typeof c.name === 'string' && hex(c.hex)) &&
      Array.isArray(d.nails) && d.nails.length > 1 &&
      d.nails.every((n) => n && number(n.x) && number(n.y) && typeof n.label === 'string' && typeof n.rim === 'boolean') &&
      Array.isArray(d.segments) && d.segments.length > 0 &&
      d.segments.every((s) => s && d.colors[s.color] && Array.isArray(s.path) && s.path.length > 1 &&
        s.path.every((i) => Number.isInteger(i) && d.nails[i]));
    if (!ok) throw bad();
    return { diameter: d.diameter, threadMm: d.threadMm, canvas: d.canvas, colors: d.colors, nails: d.nails, segments: d.segments, summary: [] };
  }

  return { patternJson, parsePattern, MARGIN, OVERLAP, tiles, templatePdf, linkageText, linkagePdf };
});
