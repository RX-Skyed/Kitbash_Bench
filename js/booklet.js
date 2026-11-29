// Reading an instruction booklet, without any AI: its pages as pictures, the part drawings on them (found by their
// outlines and shading against the paper), the panels that make the steps (split by the booklet's ruled lines), and
// which loaded part each drawing is (its outline against the part's outline seen from 300 directions).

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.379/build/';

/** The pages of a PDF, or pictures of pages, as { w, h, data (RGBA), name }. */
export async function loadPages(files, dpi = 144, progress = () => {}) {
  const out = [];
  for (const f of files) {
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      const pdfjs = await import(PDFJS + 'pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        progress(i / doc.numPages, `Reading page ${i} of ${doc.numPages}…`);
        const pg = await doc.getPage(i), vp = pg.getViewport({ scale: dpi / 72 });
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        const cx = cv.getContext('2d', { willReadFrequently: true }); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: cx, viewport: vp }).promise;
        out.push({ w: cv.width, h: cv.height, data: cx.getImageData(0, 0, cv.width, cv.height).data, name: `${f.name} p${i}` });
      }
    } else {
      const bmp = await createImageBitmap(f), s = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, cv.width, cv.height);
      out.push({ w: cv.width, h: cv.height, data: cx.getImageData(0, 0, cv.width, cv.height).data, name: f.name });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ pixel tools -- */
function gray(pg) { const n = pg.w * pg.h, g = new Float32Array(n), d = pg.data; for (let i = 0; i < n; i++) g[i] = (d[4 * i] + d[4 * i + 1] + d[4 * i + 2]) / 3; return g; }
function satOf(pg) { const n = pg.w * pg.h, s = new Float32Array(n), d = pg.data; for (let i = 0; i < n; i++) { const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2]; s[i] = Math.max(r, g, b) - Math.min(r, g, b); } return s; }
function blur(src, w, h, sigma) {
  const r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1); let ks = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-i * i / (2 * sigma * sigma)); ks += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -r; i <= r; i++) s += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))]; tmp[y * w + x] = s; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -r; i <= r; i++) s += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x]; out[y * w + x] = s; }
  return out;
}
function sobel(g, w, h) {
  const e = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], p = g[i + w - 1], q = g[i + w], s = g[i + w + 1];
    const gx = (c + 2 * f + s) - (a + 2 * d + p), gy = (p + 2 * q + s) - (a + 2 * b + c); e[i] = Math.hypot(gx, gy);
  }
  return e;
}
/** Summed-area table of a 0/1 (or any) image, (w+1)×(h+1). */
function integral(m, w, h) {
  const S = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += m[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row; } }
  return S;
}
const boxSum = (S, w, h, x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1); const W = w + 1; return S[y1 * W + x1] - S[y0 * W + x1] - S[y1 * W + x0] + S[y0 * W + x0]; };
function boxMean(g, w, h, r) { const S = integral(g, w, h), o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = boxSum(S, w, h, x - r, y - r, x + r + 1, y + r + 1), n = (Math.min(w, x + r + 1) - Math.max(0, x - r)) * (Math.min(h, y + r + 1) - Math.max(0, y - r)); o[y * w + x] = a / n; } return o; }
function dilate(m, w, h, r) { const S = integral(m, w, h), o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = boxSum(S, w, h, x - r, y - r, x + r + 1, y + r + 1) > 0 ? 1 : 0; return o; }
function erode(m, w, h, r) { const S = integral(m, w, h), o = new Uint8Array(w * h), full = (2 * r + 1) ** 2; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const inside = x >= r && y >= r && x < w - r && y < h - r; o[y * w + x] = inside && boxSum(S, w, h, x - r, y - r, x + r + 1, y + r + 1) >= full ? 1 : 0; } return o; }
const close = (m, w, h, r) => erode(dilate(m, w, h, r), w, h, r), open = (m, w, h, r) => dilate(erode(m, w, h, r), w, h, r);
/** Fill the holes: whatever background the border can't reach becomes foreground. */
function fillHoles(m, w, h) {
  const seen = new Uint8Array(w * h), st = [];
  const push = i => { if (!m[i] && !seen[i]) { seen[i] = 1; st.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (st.length) { const i = st.pop(), x = i % w; if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < w * (h - 1)) push(i + w); }
  const o = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) o[i] = m[i] || !seen[i] ? 1 : 0; return o;
}
/** Fill the holes smaller than `most` pixels. */
function fillSmallHoles(m, w, h, most) {
  const inv = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) inv[i] = m[i] ? 0 : 1;
  const { lab, blobs } = components(inv, w, h), fill = new Set(blobs.filter(b => b.area < most && b.x0 > 0 && b.y0 > 0 && b.x1 < w && b.y1 < h).map(b => b.id));
  const o = m.slice(); for (let i = 0; i < w * h; i++) if (fill.has(lab[i])) o[i] = 1; return o;
}
/** Connected blobs: { label image, blobs: [{ id, area, x0, y0, x1, y1 }] }. */
function components(m, w, h) {
  const lab = new Int32Array(w * h), blobs = []; let id = 0; const st = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || lab[s]) continue;
    id++; let area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; lab[s] = id; st.push(s);
    while (st.length) {
      const i = st.pop(), x = i % w, y = (i / w) | 0; area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && m[j] && !lab[j]) { lab[j] = id; st.push(j); }
    }
    blobs.push({ id, area, x0, y0, x1: x1 + 1, y1: y1 + 1 });
  }
  return { lab, blobs };
}
/** Straight runs of foreground at least L long, across (dir 'h') or down ('v'). */
function longRuns(m, w, h, L, dir) {
  const o = new Uint8Array(w * h), runs = [];
  if (dir === 'h') for (let y = 0; y < h; y++) { let s = -1; for (let x = 0; x <= w; x++) { const on = x < w && m[y * w + x]; if (on && s < 0) s = x; if (!on && s >= 0) { if (x - s >= L) { for (let k = s; k < x; k++) o[y * w + k] = 1; runs.push({ y, x0: s, x1: x }); } s = -1; } } }
  else for (let x = 0; x < w; x++) { let s = -1; for (let y = 0; y <= h; y++) { const on = y < h && m[y * w + x]; if (on && s < 0) s = y; if (!on && s >= 0) { if (y - s >= L) { for (let k = s; k < y; k++) o[k * w + x] = 1; runs.push({ x, y0: s, y1: y }); } s = -1; } } }
  return { mask: o, runs };
}
/** Runs a pixel or two apart, merged into lines. */
function mergeRuns(runs, key, a0, a1) {
  runs.sort((p, q) => p[key] - q[key]); const out = [];
  for (const r of runs) { const l = out.find(o => Math.abs(o[key] - r[key]) <= 3 && r[a0] < o[a1] && r[a1] > o[a0]); if (l) { l[a0] = Math.min(l[a0], r[a0]); l[a1] = Math.max(l[a1], r[a1]); l[key] = (l[key] + r[key]) / 2; } else out.push({ ...r }); }
  return out;
}

/**
 * How bright the paper is round each pixel: the paper is the brightest thing near anywhere, so the brightest of the
 * cells round it (cells big enough that one always holds paper, even inside a large drawing), smoothed.
 */
function paperOf(g, w, h, cell) {
  const cw = Math.ceil(w / cell), ch = Math.ceil(h / cell), mx = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = ((y / cell) | 0) * cw + ((x / cell) | 0); if (g[y * w + x] > mx[k]) mx[k] = g[y * w + x]; }
  // a cell's paper: a high value among the 5×5 cells round it (the 80th centile, so a stray white speck doesn't count)
  const pc = new Float32Array(cw * ch), win = [];
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    win.length = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = cx + dx, Y = cy + dy; if (X >= 0 && Y >= 0 && X < cw && Y < ch) win.push(mx[Y * cw + X]); }
    win.sort((a, b) => a - b); pc[cy * cw + cx] = win[Math.floor(win.length * 0.8)];
  }
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const fy = Math.min(ch - 1, Math.max(0, y / cell - 0.5)), y0 = fy | 0, y1 = Math.min(ch - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) { const fx = Math.min(cw - 1, Math.max(0, x / cell - 0.5)), x0 = fx | 0, x1 = Math.min(cw - 1, x0 + 1), tx = fx - x0;
      o[y * w + x] = (pc[y0 * cw + x0] * (1 - tx) + pc[y0 * cw + x1] * tx) * (1 - ty) + (pc[y1 * cw + x0] * (1 - tx) + pc[y1 * cw + x1] * tx) * ty; } }
  return o;
}
/**
 * Blobs joined only by thin strokes (the dashed arrows from a part to where it goes) taken apart: the thick cores
 * that survive an opening are the parts; each grows back over the foreground round it, but only so far, so a long
 * arrow doesn't come along.
 */
function splitThin(fg, w, h, r, reach) {
  const cores = open(fg, w, h, r), { lab: cl, blobs: cb } = components(cores, w, h), keep = new Int32Array(cb.length + 1);
  let k = 0; for (const b of cb) if (b.area > 0.0006 * w * h) keep[b.id] = ++k;
  const lab = new Int32Array(w * h); let front = [];
  for (let i = 0; i < w * h; i++) if (cl[i] && keep[cl[i]]) { lab[i] = keep[cl[i]]; front.push(i); }
  for (let step = 0; step < reach && front.length; step++) {
    const next = [];
    for (const i of front) { const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && fg[j] && !lab[j]) { lab[j] = lab[i]; next.push(j); } }
    front = next;
  }
  const blobs = Array.from({ length: k }, (_, n) => ({ id: n + 1, area: 0, x0: w, y0: h, x1: 0, y1: 0 }));
  for (let i = 0; i < w * h; i++) { const l = lab[i]; if (!l) continue; const b = blobs[l - 1], x = i % w, y = (i / w) | 0; b.area++; if (x < b.x0) b.x0 = x; if (y < b.y0) b.y0 = y; if (x >= b.x1) b.x1 = x + 1; if (y >= b.y1) b.y1 = y + 1; }
  return { lab, blobs: blobs.filter(b => b.area) };
}

/* ------------------------------------------------------------------------------------- finding drawings -- */
/**
 * The part drawings on a page, and its ruled separators. A drawing is a blob of outline and shading unlike the paper;
 * long straight lines (panel borders, rules, header bars) are taken out first so they don't join everything up, and
 * thin dashed arrows are opened away. Each drawing: { x0, y0, x1, y1, mask (its box, 0/1), area }.
 */
export function findDrawings(pg, opt = {}) {
  const { edge = 55, ink = 40, core = 0, reach = 12 } = opt;
  const { w, h } = pg, g0 = gray(pg), g = blur(g0, w, h, 1.6), e = sobel(g, w, h), sat = satOf(pg), paper = paperOf(g, w, h, opt.cell || 24);
  let fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fg[i] = e[i] > edge || paper[i] - g[i] > ink || sat[i] > 70 ? 1 : 0;
  // ruled lines are thin: look for long runs only among the thin strokes (a big shaded part has long runs too)
  // (outlines count as thin too: the edge of the scanned page, the borders of tinted panels)
  const thick = open(fg, w, h, 3), thin = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) thin[i] = (fg[i] && !thick[i]) || e[i] > edge ? 1 : 0;
  const H = longRuns(thin, w, h, 61, 'h'), V = longRuns(thin, w, h, 61, 'v'), lines = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) lines[i] = H.mask[i] | V.mask[i];
  const lineD = dilate(lines, w, h, 3);
  for (let i = 0; i < w * h; i++) if (lineD[i]) fg[i] = 0;
  const fgRaw = opt.debug ? fg.slice() : null;
  fg = open(fg, w, h, 1); fg = close(fg, w, h, 6); fg = fillHoles(fg, w, h); fg = open(fg, w, h, 3);
  const { lab, blobs } = core ? splitThin(fg, w, h, core, reach) : components(fg, w, h), out = [], titles = [];
  // title bars (a dark band most of the way across): a new model starts under one
  { const dk = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) dk[i] = g0[i] < 70 ? 1 : 0;
    const rows = []; for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) c += dk[y * w + x]; rows.push(c / w); }
    let s = -1; for (let y = 0; y <= h; y++) { const on = y < h && rows[y] > 0.45; if (on && s < 0) s = y; if (!on && s >= 0) { if (y - s > 0.03 * h) titles.push({ y0: s, y1: y }); s = -1; } } }
  for (const b of blobs) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0, fill = b.area / (bw * bh);
    if (b.area < 0.002 * w * h || b.area > 0.2 * w * h || fill > 0.85) continue;
    if (bh < 0.03 * h) continue;                                         // a line of text
    const near = Math.min(b.x0, b.y0, w - b.x1, h - b.y1) < 0.03 * Math.min(w, h);
    if (near && Math.max(bw / bh, bh / bw) > 5) continue;                // a strip along the edge of the scan
    let dark = 0; for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (lab[y * w + x] === b.id && g0[y * w + x] < 60) dark++;
    if (dark > 0.5 * b.area) continue;                                   // header bars, black boxes
    let mid = 0; for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const v = g0[y * w + x]; if (lab[y * w + x] === b.id && v >= 75 && v <= 210) mid++; }
    const shaded = mid / b.area;
    const mask = new Uint8Array(bw * bh); for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) mask[(y - b.y0) * bw + x - b.x0] = lab[y * w + x] === b.id ? 1 : 0;
    out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, mask, area: b.area, shaded });
  }
  // separators that make the steps: lines most of the way across or down the page
  const seps = { h: mergeRuns(H.runs, 'y', 'x0', 'x1').filter(l => l.x1 - l.x0 > 0.33 * w), v: mergeRuns(V.runs, 'x', 'y0', 'y1').filter(l => l.y1 - l.y0 > 0.2 * h) };
  // a photo page (the painted model) is mostly mid-tones; instruction pages are mostly paper
  let mid = 0; for (let i = 0; i < w * h; i++) if (g0[i] >= 70 && g0[i] < 200) mid++;
  return { drawings: out, seps, titles, tone: mid / (w * h), ...(opt.debug ? { fg, paper, fgRaw, runs: { h: H.runs, v: V.runs } } : {}) };
}
/** Cut a drawing out of a box you drew: unlike the box's edge (the paper there), or edged; the blob nearest its middle. */
export function cutBox(pg, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(pg.w, Math.round(x1)); y1 = Math.min(pg.h, Math.round(y1));
  const w = x1 - x0, h = y1 - y0; if (w < 8 || h < 8) return null;
  const sub = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) sub.data.set(pg.data.subarray(((y0 + y) * pg.w + x0) * 4, ((y0 + y) * pg.w + x1) * 4), y * w * 4);
  const d = sub.data, border = [];
  for (let x = 0; x < w; x++) for (const y of [0, 1, 2, h - 3, h - 2, h - 1]) border.push(4 * (y * w + x));
  for (let y = 0; y < h; y++) for (const x of [0, 1, 2, w - 3, w - 2, w - 1]) border.push(4 * (y * w + x));
  const med = k => { const v = border.map(i => d[i + k]).sort((a, b) => a - b); return v[v.length >> 1]; }, mu = [med(0), med(1), med(2)];
  const dev = border.map(i => Math.hypot(d[i] - mu[0], d[i + 1] - mu[1], d[i + 2] - mu[2])).sort((a, b) => a - b), t = Math.max(18, dev[(dev.length * 0.9) | 0] * 1.5);
  const g = blur(gray(sub), w, h, 1.2), e = sobel(g, w, h);
  let fg = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) fg[i] = Math.hypot(d[4 * i] - mu[0], d[4 * i + 1] - mu[1], d[4 * i + 2] - mu[2]) > t || e[i] > 60 ? 1 : 0;
  fg = close(fg, w, h, 3); fg = fillHoles(fg, w, h); fg = open(fg, w, h, 2);
  const { lab, blobs } = components(fg, w, h); if (!blobs.length) return null;
  let best = null, bs = -Infinity;
  for (const b of blobs) { const cx = (b.x0 + b.x1) / 2 - w / 2, cy = (b.y0 + b.y1) / 2 - h / 2, s = b.area * (1 - 0.5 * (Math.abs(cx) / w + Math.abs(cy) / h)); if (s > bs) { bs = s; best = b; } }
  const bw = best.x1 - best.x0, bh = best.y1 - best.y0, mask = new Uint8Array(bw * bh);
  for (let y = best.y0; y < best.y1; y++) for (let x = best.x0; x < best.x1; x++) mask[(y - best.y0) * bw + x - best.x0] = lab[y * w + x] === best.id ? 1 : 0;
  return { x0: x0 + best.x0, y0: y0 + best.y0, x1: x0 + best.x1, y1: y0 + best.y1, mask, area: best.area, manual: true };
}

/* --------------------------------------------------------------------------------------- outline matching -- */
export const N = 40, WORDS = (N * N) >> 5;
/** An outline, centred on its middle of mass, scaled by its spread and turned by `ang` (degrees), as N×N bits. */
export function canon(mask, w, h, ang = 0) {
  let sx = 0, sy = 0, n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { sx += x; sy += y; n++; }
  const bits = new Uint32Array(WORDS); if (n < 20) return { bits, n: 0 };
  const cx = sx / n, cy = sy / n; let rr = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) rr += (x - cx) ** 2 + (y - cy) ** 2;
  const r = Math.sqrt(rr / n) * 2.6, a = ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); let on = 0;
  for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
    const ox = (u + 0.5 - N / 2) / (N / 2) * r, oy = (v + 0.5 - N / 2) / (N / 2) * r;     // turn the sampling grid by ang
    const x = Math.round(cx + c * ox - s * oy), y = Math.round(cy + s * ox + c * oy);
    if (x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]) { const k = v * N + u; bits[k >> 5] |= 1 << (k & 31); on++; }
  }
  return { bits, n: on };
}
const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
/** Directions spread evenly over the sphere. */
export function sphereDirs(n) { const out = []; for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, phi = Math.acos(1 - 2 * t), th = Math.PI * (1 + Math.sqrt(5)) * (i + 0.5); out.push([Math.cos(th) * Math.sin(phi), Math.sin(th) * Math.sin(phi), Math.cos(phi)]); } return out; }
/**
 * Which part a drawing looks like: the drawing at 24 turns against every view of every part, by overlap (IoU).
 * bank: [{ key, views: [{ bits, n }] }]. Returns [{ key, iou, view, ang }] best first (the best view per part).
 */
export function matchMask(bank, mask, w, h) {
  const rots = []; for (let a = 0; a < 360; a += 15) rots.push({ a, ...canon(mask, w, h, a) });
  const out = [];
  for (const P of bank) {
    let best = { iou: -1 };
    for (let v = 0; v < P.views.length; v++) {
      const B = P.views[v]; if (!B.n) continue;
      for (const R of rots) {
        let inter = 0; for (let k = 0; k < WORDS; k++) inter += pop(R.bits[k] & B.bits[k]);
        const iou = inter / (R.n + B.n - inter); if (iou > best.iou) best = { iou, view: v, ang: R.a };
      }
    }
    out.push({ key: P.key, ...best });
  }
  return out.sort((a, b) => b.iou - a.iou);
}

/* ------------------------------------------------------------------------------------------------ steps -- */
/**
 * Which panel (step) each drawing is in: the page split by its separators. A drawing's panel is named by the nearest
 * separator above, below, left and right of its middle that spans it; panels are put in reading order (down the page,
 * then across). Returns step numbers per drawing, counting on from `first`.
 */
export function stepsOf(page, drawings, seps, first = 0) {
  const keyOf = d => {
    const cx = (d.x0 + d.x1) / 2, cy = (d.y0 + d.y1) / 2;
    const above = seps.h.filter(l => l.y < cy && l.x0 <= cx && l.x1 >= cx).reduce((a, l) => Math.max(a, l.y), 0);
    const below = seps.h.filter(l => l.y > cy && l.x0 <= cx && l.x1 >= cx).reduce((a, l) => Math.min(a, l.y), page.h);
    const left = seps.v.filter(l => l.x < cx && l.y0 <= cy && l.y1 >= cy).reduce((a, l) => Math.max(a, l.x), 0);
    const right = seps.v.filter(l => l.x > cx && l.y0 <= cy && l.y1 >= cy).reduce((a, l) => Math.min(a, l.x), page.w);
    return { above, below, left, right, k: `${Math.round(above)},${Math.round(below)},${Math.round(left)},${Math.round(right)}` };
  };
  const keys = drawings.map(keyOf), uniq = [...new Map(keys.map(k => [k.k, k])).values()].sort((a, b) => (a.above - b.above) || (a.left - b.left));
  const idx = new Map(uniq.map((k, i) => [k.k, first + i]));
  return { steps: keys.map(k => idx.get(k.k)), count: uniq.length };
}

/* -------------------------------------------------------------------------------------- part numbers -- */
// The small black numbers printed beside the parts, read by comparing each character with digits drawn from
// ordinary fonts (no AI). Letters are drawn too, so that a word's characters read as letters and are left out.
const GW = 16, GH = 24, DIGITS = '0123456789', RIVALS = 'ACEFGHKMNPRTUVWXYacefghkmnprtuvwxyabd';
let glyphBank = null;
function glyphVector(get, w, h) {
  // the ink (0..1, any size) stretched to GW×GH, made zero-mean and unit length: [vector, aspect, picture]
  const pic = new Float32Array(GW * GH);
  for (let v = 0; v < GH; v++) for (let u = 0; u < GW; u++) {
    const x = (u + 0.5) / GW * w - 0.5, y = (v + 0.5) / GH * h - 0.5, x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = Math.min(1, Math.max(0, x - x0)), ty = Math.min(1, Math.max(0, y - y0));
    pic[v * GW + u] = (get(x0, y0) * (1 - tx) + get(x1, y0) * tx) * (1 - ty) + (get(x0, y1) * (1 - tx) + get(x1, y1) * tx) * ty;
  }
  let m = 0; for (const p of pic) m += p; m /= pic.length;
  const vec = new Float32Array(pic.length); let n = 0; for (let i = 0; i < pic.length; i++) { vec[i] = pic[i] - m; n += vec[i] * vec[i]; }
  n = Math.sqrt(n) || 1; for (let i = 0; i < vec.length; i++) vec[i] /= n;
  return { vec, aspect: w / h, pic };
}
function glyphTemplates() {
  if (glyphBank) return glyphBank;
  const out = [], S = 96, cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S });
  const c = cv.getContext('2d', { willReadFrequently: true });
  const fonts = ['Arial', 'Helvetica', 'Liberation Sans', 'DejaVu Sans', 'Segoe UI', 'Roboto', 'sans-serif'];
  for (const f of fonts) for (const wt of ['normal', 'bold']) for (const ch of DIGITS + RIVALS) {
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S); c.fillStyle = '#fff'; c.font = `${wt} 64px "${f}"`; c.textBaseline = 'middle'; c.fillText(ch, 16, S / 2);
    const d = c.getImageData(0, 0, S, S).data; let x0 = S, y0 = S, x1 = -1, y1 = -1;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (d[(y * S + x) * 4] > 76) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) continue;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, g = glyphVector((x, y) => d[((y0 + y) * S + x0 + x) * 4] / 255, w, h);
    out.push({ ch, ...g });
  }
  return (glyphBank = out);
}
/** What character a piece of ink is: [char, score, best digit, its score]. */
function classifyGlyph(get, w, h) {
  const g = glyphVector(get, w, h), T = glyphTemplates(); let best = null, bestS = -2, dig = null, digS = -2;
  for (const t of T) {
    let s = 0; for (let i = 0; i < g.vec.length; i++) s += g.vec[i] * t.vec[i];
    s -= 0.25 * Math.abs(Math.log(g.aspect / t.aspect));                  // a "1" is thin, an "0" round
    if (s > bestS) { bestS = s; best = t.ch; }
    if (DIGITS.includes(t.ch) && s > digS) { digS = s; dig = t.ch; }
  }
  // 3 or 8: an 8 is closed on its left
  if (dig === '3' || dig === '8') {
    const first = []; for (let v = 0; v < GH; v++) { let u = 0; while (u < GW && g.pic[v * GW + u] < 0.45) u++; first.push(u); }
    const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
    const up = med(first.slice(Math.round(GH * 0.27), Math.round(GH * 0.4))), lo = med(first.slice(Math.round(GH * 0.62), Math.round(GH * 0.75)));
    const is8 = Math.max(up, lo) < GW * 0.27; dig = is8 ? '8' : '3'; if (best === '3' || best === '8') best = dig;
  }
  return [best, bestS, dig, digS];
}
/**
 * The part numbers on a page: [{ n, x0, y0, x1, y1, h, score }]. Characters are dark blobs of number size on the
 * paper; neighbours on one line make a number; a run of characters that's a word (or a line of text) is left out.
 */
export function findNumbers(pg, opt = {}) {
  const { w, h } = pg, g0 = gray(pg), paper = paperOf(blur(g0, w, h, 1.2), w, h, opt.cell || 24), ink = new Uint8Array(w * h), soft = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const d = paper[i] - g0[i]; soft[i] = Math.min(1, Math.max(0, (d - 25) / 90)); ink[i] = d > (opt.dark || 70) ? 1 : 0; }
  const { lab, blobs } = components(ink, w, h), minH = (opt.minH || 0.008) * h, maxH = (opt.maxH || 0.03) * h, glyphs = [];
  for (const b of blobs) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    if (bh < minH || bh > maxH || bw > 1.2 * bh || bw < 0.12 * bh || b.area < 0.08 * bw * bh) continue;
    glyphs.push({ ...b, w: bw, h: bh, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2 });
  }
  // characters on one line, close together, of one size
  const near = (a, b) => Math.abs(a.h - b.h) < 0.25 * Math.max(a.h, b.h) && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.6 * Math.min(a.h, b.h);
  glyphs.sort((a, b) => a.x0 - b.x0);
  const used = new Set(), runs = [];
  for (const g of glyphs) {
    if (used.has(g)) continue; const run = [g]; used.add(g);
    for (;;) { const last = run[run.length - 1], nx = glyphs.find(o => !used.has(o) && o.x0 >= last.x1 - 1 && o.x0 - last.x1 < 0.55 * last.h && near(last, o)); if (!nx) break; run.push(nx); used.add(nx); }
    runs.push(run);
  }
  const out = [];
  for (const run of runs) {
    if (run.length > 3) continue;                                                  // a word
    const x0 = Math.min(...run.map(g => g.x0)), x1 = Math.max(...run.map(g => g.x1)), y0 = Math.min(...run.map(g => g.y0)), y1 = Math.max(...run.map(g => g.y1)), H = y1 - y0;
    // text: more characters of this size on the same line just beyond it
    const crowd = glyphs.filter(o => !run.includes(o) && near(run[0], o) && (o.x1 > x0 - 1.6 * H && o.x0 < x1 + 1.6 * H)).length;
    if (crowd) continue;
    let txt = '', sc = 1;
    for (const gl of run) {
      const get = (x, y) => lab[(gl.y0 + y) * w + gl.x0 + x] === gl.id ? soft[(gl.y0 + y) * w + gl.x0 + x] || 0.5 : 0;
      const [best, bs, dig, ds] = classifyGlyph(get, gl.w, gl.h);
      if (!DIGITS.includes(best) || ds < (opt.min || 0.62)) { txt = ''; break; }
      txt += dig; sc = Math.min(sc, ds);
    }
    if (!txt) continue;
    const n = parseInt(txt, 10); if (!n) continue;
    if (txt === '1' && sc < 0.8) continue;                                         // a stray stroke reads as 1 too easily
    out.push({ n, txt, x0, y0, x1, y1, h: H, score: sc });
  }
  return out;
}

/* ---------------------------------------------------------------------------- the drawing of each number -- */
/**
 * The drawing each part number labels: { n, txt, num (where the number is), x0, y0, x1, y1, mask, blue }.
 * Drawings are taken apart where only thin strokes (arrows) join them; a number takes the drawing nearest it, and
 * two numbers on one drawing share it out, each taking the side nearer it. A drawing that is partly blue shows a
 * part just added to the model so far: the blue part is the numbered one.
 */
export function findParts(pg, nums, opt = {}) {
  const { w, h } = pg, D = findDrawings(pg, { ...opt, debug: true }), sat = satOf(pg), d = pg.data;
  // a gentler clean-up than for finding drawings: holes are filled only if small (a loop of two arrows between two
  // parts must not become one solid blob)
  let fg = open(D.fgRaw, w, h, 1); fg = close(fg, w, h, 3); fg = fillSmallHoles(fg, w, h, (opt.hole ?? 0.0008) * w * h);
  for (const n of nums) for (let y = Math.max(0, n.y0 - 3); y < Math.min(h, n.y1 + 3); y++) for (let x = Math.max(0, n.x0 - 3); x < Math.min(w, n.x1 + 3); x++) fg[y * w + x] = 0;
  const core = open(fg, w, h, opt.core ?? 2), { lab, blobs } = components(core, w, h);
  // drawings, not specks or strips of scanner noise along a panel's edge
  const big = new Set(blobs.filter(b => b.area > 0.0004 * w * h && !(Math.min(b.x1 - b.x0, b.y1 - b.y0) < 0.02 * h && Math.max((b.x1 - b.x0) / (b.y1 - b.y0), (b.y1 - b.y0) / (b.x1 - b.x0)) > 4)).map(b => b.id));
  // each number's nearest drawing, and the nearest point on it
  const claims = new Map();
  for (const n of nums) {
    const R = Math.round(8 * n.h), cx = (n.x0 + n.x1) / 2, cy = (n.y0 + n.y1) / 2; let best = null, bd = Infinity;
    for (let y = Math.max(0, n.y0 - R); y < Math.min(h, n.y1 + R); y++) for (let x = Math.max(0, n.x0 - R); x < Math.min(w, n.x1 + R); x++) {
      const l = lab[y * w + x]; if (!l || !big.has(l)) continue;
      const dx = Math.max(n.x0 - x, 0, x - n.x1), dy = Math.max(n.y0 - y, 0, y - n.y1), dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = { l, i: y * w + x }; }
    }
    if (!best) continue;
    if (!claims.has(best.l)) claims.set(best.l, []);
    claims.get(best.l).push({ n, seed: best.i, dist: Math.sqrt(bd) });
  }
  // share out each drawing among its numbers: whichever number's seed is nearer along the drawing
  const own = new Int32Array(w * h), parts = [];
  const flood = (seeds, inside) => { const front = seeds.map(([i, id]) => { own[i] = id; return i; });
    for (let q = 0; q < front.length; q++) { const i = front[q], x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && !own[j] && inside(j)) { own[j] = own[i]; front.push(j); } } };
  for (const [l, cs] of claims) {
    const base = parts.length; cs.forEach(c => parts.push({ n: c.n.n, txt: c.n.txt, num: { x0: c.n.x0, y0: c.n.y0, x1: c.n.x1, y1: c.n.y1 }, dist: c.dist }));
    if (cs.length > 1) {
      // several numbers on one drawing: open it harder until each number has a piece of its own (parts joined by
      // arrowheads, or just touching); what nobody claims (the model so far, drawn between them) is left out
      const b = blobs.find(o => o.id === l), bw = b.x1 - b.x0, bh = b.y1 - b.y0, loc = new Uint8Array(bw * bh);
      for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) loc[(y - b.y0) * bw + x - b.x0] = lab[y * w + x] === l ? 1 : 0;
      let done = false;
      for (let r = 3; r <= 9 && !done; r++) {
        const { lab: ll, blobs: lb } = components(open(loc, bw, bh, r), bw, bh), keep = new Set(lb.filter(o => o.area > 0.0015 * w * h).map(o => o.id));
        const pick = cs.map(c => { let bi = -1, bd2 = Infinity; const n = c.n;
          for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const q = ll[y * bw + x]; if (!q || !keep.has(q)) continue; const X = x + b.x0, Y = y + b.y0, dx = Math.max(n.x0 - X, 0, X - n.x1), dy = Math.max(n.y0 - Y, 0, Y - n.y1), dd = dx * dx + dy * dy; if (dd < bd2) { bd2 = dd; bi = y * bw + x; } }
          return bi; });
        if (opt.dbg) console.log('split', cs.map(c => c.n.txt).join('+'), 'r', r, 'pieces', [...keep].length, 'pick', pick.map(i => i < 0 ? -1 : [i % bw + b.x0, (i / bw | 0) + b.y0, ll[i]]).join(' '));
        if (pick.some(i => i < 0)) continue;
        if (cs.some((c, k) => { const X = pick[k] % bw + b.x0, Y = (pick[k] / bw | 0) + b.y0, n = c.n; return Math.hypot(Math.max(n.x0 - X, 0, X - n.x1), Math.max(n.y0 - Y, 0, Y - n.y1)) > 5 * n.h; })) continue;
        const ids = pick.map(i => ll[i]); if (new Set(ids).size !== ids.length) continue;
        cs.forEach((c, k) => { const q = ids[k]; flood([[((pick[k] / bw | 0) + b.y0) * w + b.x0 + pick[k] % bw, base + k + 1]], j => { const X = j % w - b.x0, Y = (j / w | 0) - b.y0; return X >= 0 && Y >= 0 && X < bw && Y < bh && ll[Y * bw + X] === q; }); });
        done = true;
      }
      if (done) continue;
    }
    flood(cs.map((c, k) => [c.seed, base + k + 1]), j => lab[j] === l);
  }
  // grow back a little over the thin bits the opening took off (sword tips, fingers), but not along arrows
  let front = []; for (let i = 0; i < w * h; i++) if (own[i]) front.push(i);
  for (let s = 0; s < (opt.reach ?? 5) && front.length; s++) { const nx = []; for (const i of front) { const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && fg[j] && !own[j]) { own[j] = own[i]; nx.push(j); } } front = nx; }
  const box = parts.map(() => ({ x0: w, y0: h, x1: 0, y1: 0, area: 0 }));
  for (let i = 0; i < w * h; i++) { const k = own[i]; if (!k) continue; const b = box[k - 1], x = i % w, y = (i / w) | 0; b.area++; if (x < b.x0) b.x0 = x; if (y < b.y0) b.y0 = y; if (x >= b.x1) b.x1 = x + 1; if (y >= b.y1) b.y1 = y + 1; }
  const isBlue = i => { const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2]; return b - r >= 10 && b >= g + 1 && r + g + b < 600; };   // scans fade the blue a lot
  const out = [];
  parts.forEach((p, k) => {
    const b = box[k]; if (!b.area) return;
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0; let mask = new Uint8Array(bw * bh), blue = new Uint8Array(bw * bh), nb = 0;
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const i = y * w + x; if (own[i] === k + 1) { mask[(y - b.y0) * bw + x - b.x0] = 1; if (isBlue(i)) { blue[(y - b.y0) * bw + x - b.x0] = 1; nb++; } } }
    mask = fillHoles(mask, bw, bh);
    const share = nb / b.area;
    let part = { ...p, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, mask, area: b.area, blue: false, share };
    // partly blue, partly grey: the blue is the part this number adds
    if (share > 0.12 && share < 0.75) {
      let bm = close(blue, bw, bh, 3); bm = fillHoles(bm, bw, bh); const { lab: bl, blobs: bb } = components(bm, bw, bh);
      const top = bb.sort((a, c) => c.area - a.area)[0];
      // ...if it's a good share of the drawing and the number is nearer the blue than the rest
      const dist = (test) => { let best = Infinity; const n = p.num; for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (test(y * bw + x)) { const X = x + b.x0, Y = y + b.y0, dd = Math.hypot(Math.max(n.x0 - X, 0, X - n.x1), Math.max(n.y0 - Y, 0, Y - n.y1)); if (dd < best) best = dd; } return best; };
      if (top && top.area > 0.2 * b.area && dist(i => bl[i] === top.id) < dist(i => mask[i] && bl[i] !== top.id)) {
        const mw = top.x1 - top.x0, mh = top.y1 - top.y0, m2 = new Uint8Array(mw * mh);
        for (let y = top.y0; y < top.y1; y++) for (let x = top.x0; x < top.x1; x++) if (bl[y * bw + x] === top.id) m2[(y - top.y0) * mw + x - top.x0] = 1;
        part = { ...part, x0: b.x0 + top.x0, y0: b.y0 + top.y0, x1: b.x0 + top.x1, y1: b.y0 + top.y1, mask: m2, area: top.area, blue: true };
      }
    }
    out.push(part);
  });
  return out;
}

/* ------------------------------------------------------------------------------ outline + detail matching -- */
// A drawing and a part's picture from one direction are compared the way Kit Assembler does it (MIT): each is
// sampled on 20 rings round its middle at 90 angles (4° apart), as two layers, the filled outline and the lines
// inside it where the shading changes sharply. Turning the picture just shifts the angles, so every turn is tried
// at once with a Fourier transform. The match is the Dice overlap at the best turn.
export const RINGS = 20, ANGLES = 90, REACH = 2.2, BINS = ANGLES / 2 + 1;
const CHW = [1, 0.5], COS = new Float32Array(ANGLES * BINS), SIN = new Float32Array(ANGLES * BINS);
for (let k = 0; k < BINS; k++) for (let t = 0; t < ANGLES; t++) { COS[k * ANGLES + t] = Math.cos(2 * Math.PI * k * t / ANGLES); SIN[k * ANGLES + t] = Math.sin(2 * Math.PI * k * t / ANGLES); }
const WT = new Float32Array(2 * RINGS); for (let c = 0; c < 2; c++) for (let r = 0; r < RINGS; r++) WT[c * RINGS + r] = Math.sqrt((r + 0.5) / RINGS) * Math.sqrt(CHW[c]);
function gaussF(src, w, h, sigma) { return sigma < 0.3 ? Float32Array.from(src) : blur(src, w, h, sigma); }
function erodeN(m, w, h, n) { let o = m; for (let k = 0; k < n; k++) o = erode(o, w, h, 1); return o; }
/** The shading lines inside an outline, 0..1 whatever the size. */
function detailLines(grey, mask, w, h, radius) {
  const sm = gaussF(grey, w, h, Math.max(0.7, radius / 30)), e = sobel(sm, w, h), inside = erodeN(mask, w, h, Math.max(1, Math.round(radius / 15)));
  const vals = []; for (let i = 0; i < w * h; i++) if (inside[i]) vals.push(e[i]);
  if (!vals.length) return new Float32Array(w * h);
  vals.sort((a, b) => a - b); const top = vals[Math.floor(vals.length * 0.95)] || 1, o = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) o[i] = inside[i] ? Math.min(1, e[i] / top) : 0;
  return o;
}
function sampleAt(img, w, h, x, y) {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = x - x0, ty = y - y0;
  return (img[y0 * w + x0] * (1 - tx) + img[y0 * w + x1] * tx) * (1 - ty) + (img[y1 * w + x0] * (1 - tx) + img[y1 * w + x1] * tx) * ty;
}
/**
 * A picture's shape description: { grid (2×RINGS×ANGLES, weighted), spec (its spectrum), energy, radius (px) }.
 * mask: 0/1, grey: brightness (0..255) or null.
 */
export function shapeOf(mask, grey, w, h) {
  let n = 0, sx = 0, sy = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { n++; sx += x; sy += y; }
  if (n < 20) return null;
  const cx = sx / n, cy = sy / n, radius = Math.sqrt(n / Math.PI), sigma = Math.max(0.6, radius / 25);
  const fill = new Float32Array(w * h); for (let i = 0; i < w * h; i++) fill[i] = mask[i] ? 1 : 0;
  const layers = [gaussF(fill, w, h, sigma), grey ? gaussF(detailLines(grey, mask, w, h, radius), w, h, sigma) : new Float32Array(w * h)];
  const grid = new Float32Array(2 * RINGS * ANGLES);
  for (let c = 0; c < 2; c++) for (let r = 0; r < RINGS; r++) {
    const rad = (r + 0.5) / RINGS * REACH * radius, wt = WT[c * RINGS + r];
    for (let t = 0; t < ANGLES; t++) { const a = 2 * Math.PI * t / ANGLES; grid[(c * RINGS + r) * ANGLES + t] = wt * sampleAt(layers[c], w, h, cx + rad * Math.cos(a), cy + rad * Math.sin(a)); }
  }
  let energy = 0; for (const v of grid) energy += v * v;
  // spectrum of each row (real DFT), for trying every turn at once
  const spec = new Float32Array(2 * RINGS * BINS * 2);
  for (let row = 0; row < 2 * RINGS; row++) for (let k = 0; k < BINS; k++) {
    let re = 0, im = 0; for (let t = 0; t < ANGLES; t++) { const v = grid[row * ANGLES + t]; re += v * COS[k * ANGLES + t]; im -= v * SIN[k * ANGLES + t]; }
    spec[(row * BINS + k) * 2] = re; spec[(row * BINS + k) * 2 + 1] = im;
  }
  return { spec, energy, radius, cx, cy, n };
}
/**
 * How alike a drawing and a view are at their best turn: [dice 0..1, turn in degrees]. The turn is the one that
 * lines the view up with the drawing, in the same sense as matchMask's `ang` (the drawing ≈ the view turned by it).
 */
export function compareShapes(a, v) {
  const X = new Float32Array(BINS * 2);
  for (let row = 0; row < 2 * RINGS; row++) for (let k = 0; k < BINS; k++) {
    const o = (row * BINS + k) * 2, ar = a.spec[o], ai = -a.spec[o + 1], vr = v.spec[o], vi = v.spec[o + 1];
    X[2 * k] += ar * vr - ai * vi; X[2 * k + 1] += ar * vi + ai * vr;
  }
  // corr[t] = Σ a(θ) v(θ + t): an inverse real DFT, evaluated at every t
  let best = -Infinity, bt = 0;
  for (let t = 0; t < ANGLES; t++) {
    let s = X[0];
    for (let k = 1; k < BINS - 1; k++) s += 2 * (X[2 * k] * COS[k * ANGLES + t] - X[2 * k + 1] * SIN[k * ANGLES + t]);
    s += X[2 * (BINS - 1)] * COS[(BINS - 1) * ANGLES + t];
    if (s > best) { best = s; bt = t; }
  }
  const dice = 2 * (best / ANGLES) / Math.max(a.energy + v.energy, 1e-6);
  return [dice, ((360 - bt * 360 / ANGLES) % 360 + 360) % 360];
}
/**
 * A drawing against every view of every part: for each part its best view, turn and likeness, best first.
 * bank: [{ key, views: [{ shape, rmm }] }]. Returns [{ key, sim, view, ang, rmm }].
 */
export function matchShape(bank, shape) {
  const out = [];
  for (const P of bank) {
    let best = { sim: -1 };
    for (let v = 0; v < P.views.length; v++) { const S = P.views[v].shape; if (!S) continue; const [sim, ang] = compareShapes(shape, S); if (sim > best.sim) best = { sim, view: v, ang, rmm: P.views[v].rmm }; }
    out.push({ key: P.key, ...best });
  }
  return out.sort((a, b) => b.sim - a.sim);
}
/** A drawing on a page described for matching: its outline, and the page's shading inside it. */
export function drawingShape(pg, d) {
  const w = d.x1 - d.x0, h = d.y1 - d.y0, grey = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((d.y0 + y) * pg.w + d.x0 + x) * 4; grey[y * w + x] = 0.299 * pg.data[i] + 0.587 * pg.data[i + 1] + 0.114 * pg.data[i + 2]; }
  // a margin round it, so the rings don't run off the edge
  const m = Math.round(Math.max(w, h) * 0.6), W = w + 2 * m, H = h + 2 * m, mk = new Uint8Array(W * H), gr = new Float32Array(W * H).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { mk[(y + m) * W + x + m] = d.mask[y * w + x]; gr[(y + m) * W + x + m] = grey[y * w + x]; }
  return shapeOf(mk, gr, W, H);
}

/* ------------------------------------------------------------------------------------------ shading -- */
// The second look (Kit Assembler's shaded re-order): the part drawn shaded the way the booklet shades it, lit from
// the upper left, turned as matched, compared with the drawing's own shading where the outlines overlap.
export const SG = 64, SREACH = 1.5;
/** Grey levels and detail lines on a SG×SG square round the outline, each scaled to mean 0 and spread 1. */
export function shadeNorm(mask, grey, w, h) {
  let n = 0, sx = 0, sy = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { n++; sx += x; sy += y; }
  if (n < 30) return null;
  const cx = sx / n, cy = sy / n, r = Math.sqrt(n / Math.PI), m = new Uint8Array(SG * SG), v = new Float32Array(SG * SG), mf = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) mf[i] = mask[i] ? 1 : 0;
  for (let j = 0; j < SG; j++) for (let i = 0; i < SG; i++) {
    const x = cx + ((i + 0.5) / SG * 2 - 1) * SREACH * r, y = cy + ((j + 0.5) / SG * 2 - 1) * SREACH * r;
    m[j * SG + i] = sampleAt(mf, w, h, x, y) > 0.5 ? 1 : 0; v[j * SG + i] = sampleAt(grey, w, h, x, y);
  }
  const stdz = (a, inside) => { let s = 0, s2 = 0, c = 0; for (let i = 0; i < a.length; i++) if (inside[i]) { s += a[i]; s2 += a[i] * a[i]; c++; } if (c < 10) return false; const mu = s / c, sd = Math.max(Math.sqrt(Math.max(s2 / c - mu * mu, 0)), 1e-3); for (let i = 0; i < a.length; i++) a[i] = inside[i] ? (a[i] - mu) / sd : 0; return true; };
  if (!stdz(v, m)) return null;
  const e = sobel(blur(v, SG, SG, 0.8), SG, SG), inner = erodeN(m, SG, SG, 2); for (let i = 0; i < e.length; i++) if (!inner[i]) e[i] = 0;
  stdz(e, m);
  return { m, v, e };
}
export function shadeLikeness(a, b, lines = 0.3) {
  let n = 0, g = 0, l = 0; for (let i = 0; i < SG * SG; i++) if (a.m[i] && b.m[i]) { n++; g += a.v[i] * b.v[i]; l += a.e[i] * b.e[i]; }
  if (n < 20) return 0;
  return (1 - lines) * Math.max(g / n, 0) + lines * Math.max(l / n, 0);
}
/** The drawing's own shading, for shadeLikeness. */
export function drawingShade(pg, d) {
  const w = d.x1 - d.x0, h = d.y1 - d.y0, grey = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((d.y0 + y) * pg.w + d.x0 + x) * 4; grey[y * w + x] = 0.299 * pg.data[i] + 0.587 * pg.data[i + 1] + 0.114 * pg.data[i + 2]; }
  return shadeNorm(d.mask, grey, w, h);
}

/* ------------------------------------------------------------------------------------------- bubbles -- */
/**
 * Speech bubbles: boxes of lighter, whiter paper inside a step. The parts inside one are joined first, and the
 * result is what the bubble's spike points at. Returns [{ x0, y0, x1, y1, area }], smallest first (an inner bubble
 * is built before the one round it).
 */
export function findBubbles(pg, opt = {}) {
  const { w, h } = pg, g = blur(gray(pg), w, h, 2), vals = [];
  for (let i = 0; i < w * h; i += 7) vals.push(g[i]);
  vals.sort((a, b) => a - b); const page = vals[Math.floor(vals.length * 0.5)];          // the usual paper
  const lift = opt.lift ?? 12, light = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) light[i] = g[i] > page + lift && g[i] > 200 ? 1 : 0;
  // the drawings and numbers inside a bubble break up its paper: close over them, then fill
  { const { lab, blobs } = components(light, w, h), edge = new Set(blobs.filter(b => b.x0 === 0 || b.y0 === 0 || b.x1 === w || b.y1 === h).map(b => b.id));   // the white margin round a scan
    for (let i = 0; i < w * h; i++) if (edge.has(lab[i])) light[i] = 0; }
  let m = fillHoles(light, w, h); m = open(m, w, h, opt.open ?? 8);
  const { blobs } = components(m, w, h), out = [];
  for (const b of blobs) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0, near = Math.min(b.x0, b.y0, w - b.x1, h - b.y1) < 0.02 * Math.min(w, h);
    if (near || b.area < 0.006 * w * h || b.area > 0.3 * w * h || bw < 0.06 * w || bh < 0.04 * h) continue;
    if (b.area / (bw * bh) < 0.55) continue;
    out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, area: bw * bh });
  }
  // and boxes drawn with a thin frame (an inner bubble on paper of the same shade)
  const D = opt.drawings || findDrawings(pg, { debug: true }), hs = mergeRuns(D.runs.h, 'y', 'x0', 'x1').filter(l => l.x1 - l.x0 > 0.06 * w), vs = mergeRuns(D.runs.v, 'x', 'y0', 'y1').filter(l => l.y1 - l.y0 > 0.04 * h), tol = 0.012 * w;
  for (const t of hs) for (const b of hs) {
    if (b.y - t.y < 0.04 * h || Math.abs(b.x0 - t.x0) > tol || Math.abs(b.x1 - t.x1) > tol) continue;
    const x0 = Math.max(t.x0, b.x0), x1 = Math.min(t.x1, b.x1), span = l => l.y0 <= t.y + tol && l.y1 >= b.y - tol;
    if (!vs.some(l => Math.abs(l.x - x0) < tol && span(l)) || !vs.some(l => Math.abs(l.x - x1) < tol && span(l))) continue;
    const area = (x1 - x0) * (b.y - t.y); if (area > 0.3 * w * h || area < 0.006 * w * h || x1 - x0 > 0.8 * w) continue;   // not a header band across the page
    out.push({ x0, y0: t.y, x1, y1: b.y, area, framed: true });
  }
  // the same bubble found twice, or split in two by a drawing across it: one
  const merged = [];
  for (const q of out.sort((a, b) => b.area - a.area)) {
    const m = merged.find(o => { const ix = Math.min(o.x1, q.x1) - Math.max(o.x0, q.x0), iy = Math.min(o.y1, q.y1) - Math.max(o.y0, q.y0);
      if (ix > 0 && iy > 0 && ix * iy > 0.6 * Math.min(o.area, q.area) && !(q.framed && o.framed)) return true;     // mostly the same box
      return !o.framed && !q.framed && iy > 0.7 * Math.min(o.y1 - o.y0, q.y1 - q.y0) && ix > -0.04 * w; });          // side by side halves
    if (m) { m.x0 = Math.min(m.x0, q.x0); m.y0 = Math.min(m.y0, q.y0); m.x1 = Math.max(m.x1, q.x1); m.y1 = Math.max(m.y1, q.y1); m.area = (m.x1 - m.x0) * (m.y1 - m.y0); m.framed ||= q.framed; }
    else merged.push({ ...q });
  }
  return merged.sort((a, b) => a.area - b.area);
}

/* -------------------------------------------------------------------------------------------- step boxes -- */
/**
 * The step boxes: a solid black square with a white number (1, 2…), and for a sub-step a white box beside it with a
 * letter (1a, 1b…). Returns [{ x0, y0, x1, y1, num, letter, label }] (num 0 if the digits didn't read).
 */
export function findStepMarkers(pg) {
  const { w, h } = pg, g0 = gray(pg), dark = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) dark[i] = g0[i] < 70 ? 1 : 0;
  const { lab, blobs } = components(dark, w, h), out = [];
  for (const b of blobs) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    if (bh < 0.018 * h || bh > 0.06 * h || bw < 0.6 * bh || bw > 1.6 * bh) continue;
    // solid, with something white inside (the number): the box's own pixels fill most of it, its holes the rest
    let mine = 0; for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (lab[y * w + x] === b.id) mine++;
    const fill = mine / (bw * bh); if (fill < 0.55 || fill > 0.95) continue;
    // the white inside, read as digits
    const inner = { x0: b.x0 + Math.round(bw * 0.08), y0: b.y0 + Math.round(bh * 0.08), x1: b.x1 - Math.round(bw * 0.08), y1: b.y1 - Math.round(bh * 0.08) };
    const iw = inner.x1 - inner.x0, ih = inner.y1 - inner.y0, white = new Uint8Array(iw * ih);
    for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) white[y * iw + x] = g0[(inner.y0 + y) * w + inner.x0 + x] > 150 ? 1 : 0;
    const { lab: wl, blobs: wb } = components(white, iw, ih), glyphs = wb.filter(o => o.y1 - o.y0 > 0.35 * ih && o.x0 > 0 && o.x1 < iw).sort((p, q) => p.x0 - q.x0);
    if (!glyphs.length || glyphs.length > 2) continue;
    let txt = '';
    for (const gl of glyphs) { const [best, , dig, ds] = classifyGlyph((x, y) => wl[(gl.y0 + y) * iw + gl.x0 + x] === gl.id ? 1 : 0, gl.x1 - gl.x0, gl.y1 - gl.y0); if (ds < 0.5) { txt = ''; break; } txt += dig; }
    if (!txt) continue;
    // a letter in a white box just to the right?
    let letter = '';
    { const lx0 = b.x1, lx1 = Math.min(w, b.x1 + bw), ly0 = b.y0, ly1 = b.y1, lw = lx1 - lx0, lh = ly1 - ly0;
      if (lw > 4) { let bright = 0; for (let y = ly0; y < ly1; y++) for (let x = lx0; x < lx1; x++) if (g0[y * w + x] > 190) bright++;
        if (bright > 0.45 * lw * lh) { const ink = new Uint8Array(lw * lh); for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) ink[y * lw + x] = g0[(ly0 + y) * w + lx0 + x] < 100 ? 1 : 0;
          const { lab: il, blobs: ib } = components(ink, lw, lh), gs = ib.filter(o => o.y1 - o.y0 > 0.3 * lh && o.x0 > 1 && o.y0 > 1 && o.x1 < lw - 1 && o.y1 < lh - 1).sort((p, q) => q.area - p.area);
          if (gs[0]) { const gl = gs[0], T = glyphTemplates(); const g = glyphVector((x, y) => il[(gl.y0 + y) * lw + gl.x0 + x] === gl.id ? 1 : 0, gl.x1 - gl.x0, gl.y1 - gl.y0); let bs = -2;
            for (const t of T) if ('abcdefgh'.includes(t.ch)) { let s = 0; for (let i = 0; i < g.vec.length; i++) s += g.vec[i] * t.vec[i]; if (s > bs) { bs = s; letter = t.ch; } }
            if (bs < 0.5) letter = ''; } } } }
    out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, num: parseInt(txt, 10) || 0, letter, label: txt + letter });
  }
  return out;
}
/**
 * Steps from the step boxes: a drawing belongs to the nearest box above it (and not to its right), as a builder reads
 * the panels. Returns a key per drawing, '' where no box owns it.
 */
export function stepOfMarkers(markers, d) {
  const cx = (d.x0 + d.x1) / 2, cy = (d.y0 + d.y1) / 2;
  let best = null; for (const m of markers) if (m.y0 <= cy + 5 && m.x0 <= cx) { if (!best || m.y0 > best.y0 + 10 || (Math.abs(m.y0 - best.y0) <= 10 && m.x0 > best.x0)) best = m; }
  return best;
}
