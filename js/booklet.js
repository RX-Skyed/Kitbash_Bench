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
  const sh = shapeOf(mk, gr, W, H); if (sh) sh.margin = m; return sh;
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

/* ------------------------------------------------------------------------------------------- colours -- */
// What the booklet's colours say (Kit Assembler's reading, with thresholds loosened for faded scans):
//  yellow = glue: the surfaces that touch and bond; blue (or a variant's tint) = the part just added, in a picture
//  of the model so far, so a drawing that's partly blue is the model, not a loose part.
export function hsvOf(r, g, b) {
  r /= 255; g /= 255; b /= 255; const v = Math.max(r, g, b), lo = Math.min(r, g, b), span = v - lo, s = v > 0 ? span / v : 0;
  let hue = 0; if (span > 1e-6) hue = v === r ? ((g - b) / span) % 6 : v === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return [(hue * 60 + 360) % 360, s, v];
}
/** Per-pixel glue yellow and model blue for a page: { yellow, blue }. The blue is measured against the paper's own cast. */
export const COLOURS = { yHue: [30, 70], ySat: 0.35, yVal: 0.45, blue: 8, bVal: 0.3 };
export function colourMaps(pg, cfg = COLOURS) {
  const { w, h, data: d } = pg, n = w * h, yellow = new Uint8Array(n), blue = new Uint8Array(n), casts = [];
  const [h0, h1] = cfg.yHue, ys = cfg.ySat, yv = cfg.yVal, bl = cfg.blue;   // (bVal: the blue's least brightness)
  for (let i = 0; i < n; i += 13) { const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2]; if (r + g + b > 600) casts.push(b - r); }
  casts.sort((a, b) => a - b); const cast = casts.length ? casts[casts.length >> 1] : 0;
  for (let i = 0; i < n; i++) {
    const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2], [hu, s, v] = hsvOf(r, g, b);
    const isY = hu > h0 && hu < h1 && s > ys && v > yv;
    if (isY) yellow[i] = 1;
    // blue: bluer than the paper, not too dark (dark grey header bars have a blue cast too) and not white
    else if ((b - r) - cast >= bl && b >= g && v >= (cfg.bVal ?? 0.3) && r + g + b < 640 && (b - r) >= 0.07 * b) blue[i] = 1;
  }
  return { yellow: close(yellow, w, h, 1), blue, cast };
}
/** A drawing's colours: share of blue, share of yellow, and the yellow spots (page pixels, at most `most`). */
export function drawingColours(pg, d, maps, most = 500) {
  const { w } = pg, dw = d.x1 - d.x0, dh = d.y1 - d.y0, near = dilate(d.mask, dw, dh, 2);   // glue is often painted on the outline itself
  let nb = 0, ny = 0, area = 0; const spots = [], blues = [];
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const k = y * dw + x, i = (d.y0 + y) * w + d.x0 + x;
    if (d.mask[k]) { area++; if (maps.blue[i]) { nb++; blues.push([d.x0 + x + 0.5, d.y0 + y + 0.5]); } }
    if (near[k] && maps.yellow[i]) { ny++; spots.push([d.x0 + x + 0.5, d.y0 + y + 0.5]); }
  }
  // an even sample of the spots
  const pick = spots.length <= most ? spots : Array.from({ length: most }, (_, j) => spots[Math.floor(j * spots.length / most)]);
  const bpick = blues.length <= most ? blues : Array.from({ length: most }, (_, j) => blues[Math.floor(j * blues.length / most)]);
  return { blue: area ? nb / area : 0, yellow: area ? ny / area : 0, glue: pick, blues: bpick };
}

/* ------------------------------------------------------------- which way round: inner lines and light -- */
// Two checks that don't depend on guessing the booklet's lighting. Both work inside the outline, where a part seen
// from the front and from the back differ even when their outlines are the same.
//  - Inner lines: booklets ink the edges inside a part (where one bit overlaps another, plate rims, creases). The 3D
//    part gives the same lines (jumps in depth, sharp turns of the surface). They're compared by how near each line
//    lies to a line in the other picture (a distance map), so a slight offset doesn't spoil it.
//  - Fitted light: whatever light the booklet used, its shading should follow which way the surface faces. The grey
//    levels are fitted to the rendered surface directions (an ambient level plus a light direction, least squares);
//    how much of the shading that explains (R²) says whether this way round is believable.

/** Distance (pixels) from every pixel to the nearest set one: two passes of a 3-4 chamfer. */
export function distanceMap(on, w, h) {
  const INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = on[i] ? 0 : INF;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 3); if (y > 0) { v = Math.min(v, d[i - w] + 3); if (x > 0) v = Math.min(v, d[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); } d[i] = v; }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3); if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4); if (x > 0) v = Math.min(v, d[i + w - 1] + 4); } d[i] = v; }
  for (let i = 0; i < w * h; i++) d[i] /= 3;
  return d;
}
/**
 * A drawing's inside: its inked lines (dark and thin against the shading round them, away from the outline), a
 * distance map to them, its grey levels, and the pixels fit to read shading from (inside, off the lines, not glue or
 * blue). Kept with the box.
 */
export function drawingInterior(pg, d, maps = null) {
  const w = d.x1 - d.x0, h = d.y1 - d.y0, g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((d.y0 + y) * pg.w + d.x0 + x) * 4; g[y * w + x] = 0.299 * pg.data[i] + 0.587 * pg.data[i + 1] + 0.114 * pg.data[i + 2]; }
  const r = Math.sqrt(d.area || d.mask.reduce((a, v) => a + v, 0)) / Math.sqrt(Math.PI), keep = Math.max(2, Math.round(r / 18));
  const inner = erodeN(d.mask, w, h, keep), mean = boxMean(g, w, h, Math.max(3, Math.round(r / 12))), lines = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) lines[i] = inner[i] && g[i] < mean[i] - 18 && g[i] < 150 ? 1 : 0;
  const near = dilate(lines, w, h, 1), use = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, P = (d.y0 + y) * pg.w + d.x0 + x;
    use[i] = inner[i] && !near[i] && !(maps && (maps.yellow[P] || maps.blue[P])) ? 1 : 0; }
  let n = 0; for (const v of lines) n += v;
  return { w, h, lines, n, dt: distanceMap(lines, w, h), grey: g, use, r };
}
/**
 * The inner lines of a rendered part: depth jumps (one bit in front of another) and sharp creases, inside the
 * outline. depth: 0..1 across the part's depth; normal: 3 numbers a pixel (camera space).
 */
export function renderedLines(mask, depth, normal, S, jump = 0.035, crease = 0.77) {
  const inner = erodeN(mask, S, S, 2), out = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x; if (!inner[i]) continue;
    for (const j of [i + 1, i + S]) {
      if (!mask[j]) continue;
      const dn = normal[3 * i] * normal[3 * j] + normal[3 * i + 1] * normal[3 * j + 1] + normal[3 * i + 2] * normal[3 * j + 2];
      if (Math.abs(depth[i] - depth[j]) > jump || dn < crease) { out[i] = 1; break; }
    }
  }
  return out;
}
/**
 * The inner-lines and fitted-light scores of a rendered turn against a drawing. Pictures are lined up by their
 * middles and sizes (the turn is already in the render). dShape/rShape: { cx, cy, radius } in drawing box pixels /
 * render pixels. Returns { lines (0..1, or null when the drawing has too few lines), light (R², 0..1) }.
 */
export function interiorScores(I, dShape, rMask, rLines, rNormal, rShape, S) {
  const k = dShape.radius / rShape.radius, toD = (c, r) => [dShape.cx + (c - rShape.cx) * k, dShape.cy + (r - rShape.cy) * k], toR = (x, y) => [rShape.cx + (x - dShape.cx) / k, rShape.cy + (y - dShape.cy) / k];
  // inner lines: how many of each picture's lines lie near a line of the other (a soft count), then their harmony
  let lines = null;
  let nR = 0; for (const v of rLines) nR += v;
  if (I.n >= 25 && nR >= 8) {
    const sig = Math.max(1.5, 0.035 * I.r), sigR = sig / k, rdt = distanceMap(rLines, S, S);
    let p = 0, np = 0; for (let i = 0; i < S * S; i++) if (rLines[i]) { const [x, y] = toD(i % S, (i / S) | 0), X = Math.round(x), Y = Math.round(y); np++;
      if (X >= 0 && Y >= 0 && X < I.w && Y < I.h) { const dd = I.dt[Y * I.w + X]; p += Math.exp(-((dd / sig) ** 2)); } }
    let r = 0, nr = 0; const st = Math.max(1, Math.floor(I.n / 2000));
    for (let i = 0, c = 0; i < I.w * I.h; i++) if (I.lines[i] && (c++ % st === 0)) { const [x, y] = toR(i % I.w, (i / I.w) | 0), X = Math.round(x), Y = Math.round(y); nr++;
      if (X >= 0 && Y >= 0 && X < S && Y < S) { const dd = rdt[Y * S + X]; r += Math.exp(-((dd / sigR) ** 2)); } }
    p = np ? p / np : 0; r = nr ? r / nr : 0; lines = p + r > 0 ? 2 * p * r / (p + r) : 0;
  }
  // fitted light: grey ≈ a + b·nx + c·ny + d·nz over the drawing's shading pixels that the render covers
  const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], B = [0, 0, 0, 0], rows = [];
  const st = Math.max(1, Math.floor(I.w * I.h / 6000));
  for (let i = 0; i < I.w * I.h; i += st) { if (!I.use[i]) continue; const [x, y] = toR(i % I.w, (i / I.w) | 0), X = Math.round(x), Y = Math.round(y);
    if (X < 0 || Y < 0 || X >= S || Y >= S) continue; const j = Y * S + X; if (!rMask[j]) continue;
    // the surface direction there, averaged over a few pixels (a pixel's offset shouldn't swing it)
    let nx = 0, ny = 0, nz = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const XX = X + dx, YY = Y + dy; if (XX < 0 || YY < 0 || XX >= S || YY >= S) continue; const q = YY * S + XX; if (!rMask[q]) continue; nx += rNormal[3 * q]; ny += rNormal[3 * q + 1]; nz += rNormal[3 * q + 2]; c++; }
    const f = [1, nx / c, ny / c, nz / c], g = I.grey[i]; rows.push([f, g]);
    for (let a = 0; a < 4; a++) { B[a] += f[a] * g; for (let b = 0; b < 4; b++) A[a][b] += f[a] * f[b]; } }
  let light = 0, dir = null;
  if (rows.length >= 40) {
    for (let a = 0; a < 4; a++) A[a][a] += 1e-3;                                  // steady when a direction hardly varies
    const coef = solve4(A, B);
    if (coef) { let mu = 0; for (const [, g] of rows) mu += g; mu /= rows.length; let ss = 0, sr = 0;
      for (const [f, g] of rows) { const e = g - (coef[0] + coef[1] * f[1] + coef[2] * f[2] + coef[3] * f[3]); sr += e * e; ss += (g - mu) ** 2; }
      light = ss > 1e-6 ? Math.max(0, 1 - sr / ss) : 0; const L = Math.hypot(coef[1], coef[2], coef[3]) || 1; dir = [coef[1] / L, coef[2] / L, coef[3] / L]; }
  }
  return { lines, light, dir, cover: rows.length };
}
function solve4(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 4; c++) { let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < 4; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => r[4] / r[i]);
}

/* ------------------------------------------------------------------------------------------- sprues -- */
// A photo of a sprue (the frame the parts come on), as the kit makers show them: every part lies flat, one scale for
// all, each with its number moulded on the runner beside it. The parts are found by taking the runners away (they
// are the long bands of one width; parts hang off them by thin gates), and the numbers by the same font reading
// as the booklet's, tried every way up (sprue numbers run any way round).

/** Inside-distance (pixels) of a 0/1 mask: how far each foreground pixel is from the background. */
function insideDistance(fg, w, h) { const bg = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) bg[i] = fg[i] ? 0 : 1; return distanceMap(bg, w, h); }
/** The width of the runners: the commonest thickness along the middle lines of the shapes (runners are most of them). */
function runnerWidth(fg, D, w, h) {
  const hist = new Float64Array(256);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, d = D[i]; if (!fg[i] || d < 1.5) continue;
    // a ridge: not smaller than its neighbours across either way
    const rx = (d > D[i - 1] && d >= D[i + 1]) || (d >= D[i - 1] && d > D[i + 1]), ry = (d > D[i - w] && d >= D[i + w]) || (d >= D[i - w] && d > D[i + w]);
    if (rx || ry) { const t = Math.min(255, Math.round(2 * d)); hist[t] += 1; }
  }
  // smoothed, the strongest thickness (thick parts make a long low tail, runners one tall peak)
  let best = 0, bv = -1; for (let t = 3; t < 200; t++) { const v = hist[t - 1] + 2 * hist[t] + hist[t + 1]; if (v > bv) { bv = v; best = t; } }
  return best || 8;
}
/** Grow labels over a mask, breadth first, at most `reach` steps, never into `stop`. */
function growLabels(lab, allow, stop, w, h, reach) {
  let front = []; for (let i = 0; i < w * h; i++) if (lab[i]) front.push(i);
  for (let s = 0; s < reach && front.length; s++) {
    const next = [];
    for (const i of front) { const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && allow[j] && !stop[j] && !lab[j]) { lab[j] = lab[i]; next.push(j); } }
    front = next;
  }
}
/**
 * The parts and numbers on a sprue photo: { parts: [{ id, x0, y0, x1, y1, mask, area }], nums: [{ n, txt, x0, y0,
 * x1, y1, score, turn }], runner (width in pixels), fg }. Each part takes the number nearest it (part.n, part.txt).
 */
export function findSprue(pg, opt = {}) {
  const { w, h } = pg, d = pg.data;
  // the background: the colour round the edge of the photo (a white or grey sheet)
  const border = []; for (let x = 0; x < w; x += 2) for (const y of [0, 1, h - 2, h - 1]) border.push(4 * (y * w + x)); for (let y = 0; y < h; y += 2) for (const x of [0, 1, w - 2, w - 1]) border.push(4 * (y * w + x));
  const med = k => { const v = border.map(i => d[i + k]).sort((a, b) => a - b); return v[v.length >> 1]; }, mu = [med(0), med(1), med(2)];
  const dev = border.map(i => Math.hypot(d[i] - mu[0], d[i + 1] - mu[1], d[i + 2] - mu[2])).sort((a, b) => a - b), t = Math.max(opt.minDev || 22, dev[(dev.length * 0.95) | 0] * 1.6);
  const g0 = gray(pg), g = blur(g0, w, h, 1), e = sobel(g, w, h);
  let fg = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) fg[i] = Math.hypot(d[4 * i] - mu[0], d[4 * i + 1] - mu[1], d[4 * i + 2] - mu[2]) > t || e[i] > 90 ? 1 : 0;
  fg = close(fg, w, h, 1); fg = fillSmallHoles(fg, w, h, Math.max(30, w * h * 0.0004)); fg = open(fg, w, h, 1);
  let D = insideDistance(fg, w, h); const wr = opt.runner || runnerWidth(fg, D, w, h);
  // runners and gates opened away: what's left in pieces is the parts; the long network spanning the photo is the frame
  const r = Math.max(1, Math.round(0.3 * wr)), opened = open(fg, w, h, r), { lab: ol, blobs: ob } = components(opened, w, h);
  const span = b => Math.hypot(b.x1 - b.x0, b.y1 - b.y0), diag = Math.hypot(w, h);
  const runnerIds = new Set(ob.filter(b => span(b) > 0.45 * diag || (Math.max(b.x1 - b.x0, b.y1 - b.y0) > 6 * wr && b.area < 1.35 * wr * Math.max(b.x1 - b.x0, b.y1 - b.y0))).map(b => b.id));
  // parts fused to the frame by a thick gate: their bulk is thicker than any runner
  const R = Math.max(r + 1, Math.ceil(0.62 * wr)), thick = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) thick[i] = ol[i] && runnerIds.has(ol[i]) && D[i] > R ? 1 : 0;
  const { lab: tl, blobs: tb } = components(thick, w, h);
  const minArea = Math.max(25, 0.6 * wr * wr);
  const lab = new Int32Array(w * h); let k = 0; const idOf = new Map();
  for (const b of ob) if (!runnerIds.has(b.id) && b.area >= minArea * 0.4) idOf.set('o' + b.id, ++k);
  for (const b of tb) if (b.area >= Math.max(12, 0.6 * wr * wr)) idOf.set('t' + b.id, ++k);
  for (let i = 0; i < w * h; i++) { if (ol[i] && idOf.has('o' + ol[i])) lab[i] = idOf.get('o' + ol[i]); else if (tl[i] && idOf.has('t' + tl[i])) lab[i] = idOf.get('t' + tl[i]); }
  // the runners: the frame network, less the thick bodies grown back to their size
  const stop = new Uint8Array(w * h);
  { const tg = new Int32Array(w * h); for (let i = 0; i < w * h; i++) if (tl[i] && idOf.has('t' + tl[i])) tg[i] = 1; growLabels(tg, fg, new Uint8Array(w * h), w, h, R + 1);
    for (let i = 0; i < w * h; i++) stop[i] = ol[i] && runnerIds.has(ol[i]) && !tg[i] ? 1 : 0; }
  // each part grows back over the photo's foreground (its thin bits, its edges), but never onto a runner
  // each part grows back over the photo's foreground (its edges, its thin bits), never onto a runner; how far each
  // pixel is from the part's thick core is kept: a long thin stretch that runs on to a runner is a gate, not the part
  const dist = new Int32Array(w * h).fill(-1);
  { let front = []; for (let i = 0; i < w * h; i++) if (lab[i]) { dist[i] = 0; front.push(i); }
    for (let st = 1; front.length && st < 40 * wr; st++) { const next = [];
      for (const i of front) { const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && fg[j] && !stop[j] && !lab[j]) { lab[j] = lab[i]; dist[j] = st; next.push(j); } }
      front = next; } }
  const gateMask = new Uint8Array(w * h);
  { const far = new Uint8Array(w * h), edge = Math.max(3, r); for (let i = 0; i < w * h; i++) far[i] = dist[i] > edge ? 1 : 0;
    const touch = dilate(stop, w, h, 1), { lab: gl } = components(far, w, h), gate = new Set();
    for (let i = 0; i < w * h; i++) if (gl[i] && touch[i]) gate.add(gl[i]);
    for (let i = 0; i < w * h; i++) if (gl[i] && gate.has(gl[i])) { lab[i] = 0; gateMask[i] = 1; } }
  // thin parts (a blade, a spear) the opening took away entirely: what's left that isn't runner or gate
  { const rest = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) rest[i] = fg[i] && !lab[i] && !stop[i] && !gateMask[i] ? 1 : 0;
    const { lab: rl, blobs: rb } = components(rest, w, h);
    const touch = dilate(stop, w, h, 1);
    for (const b of rb) {
      const L = Math.max(b.x1 - b.x0, b.y1 - b.y0); if (b.area < minArea * 0.5 || L < 1.2 * wr) continue;
      // its own thickest bit, then the gate (a thinner stretch on to a runner) taken off as above
      const px = []; let mx = 0; for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const i = y * w + x; if (rl[i] === b.id) { px.push(i); if (D[i] > mx) mx = D[i]; } }
      const dd = new Map(); let front = px.filter(i => D[i] >= Math.max(0.65 * mx, mx - 2)); for (const i of front) dd.set(i, 0);
      for (let st = 1; front.length; st++) { const next = []; for (const i of front) { const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) if (j >= 0 && rl[j] === b.id && !dd.has(j)) { dd.set(j, st); next.push(j); } } front = next; }
      const farPx = new Uint8Array(w * h); for (const [i, v] of dd) if (v > Math.max(3, r)) farPx[i] = 1;
      const { lab: fl } = components(farPx, w, h), cut = new Set(); for (const [i] of dd) if (fl[i] && touch[i]) cut.add(fl[i]);
      const keep = px.filter(i => !(fl[i] && cut.has(fl[i]))); if (keep.length < minArea * 0.4) continue;
      for (const i of px) if (fl[i] && cut.has(fl[i])) gateMask[i] = 1;
      const id = ++k; for (const i of keep) lab[i] = id;
    } }
  const parts = Array.from({ length: k }, (_, n) => ({ id: n + 1, area: 0, x0: w, y0: h, x1: 0, y1: 0 }));
  for (let i = 0; i < w * h; i++) { const l = lab[i]; if (!l) continue; const b = parts[l - 1], x = i % w, y = (i / w) | 0; b.area++; if (x < b.x0) b.x0 = x; if (y < b.y0) b.y0 = y; if (x >= b.x1) b.x1 = x + 1; if (y >= b.y1) b.y1 = y + 1; }
  const out = parts.filter(b => b.area >= minArea).map(b => { const bw = b.x1 - b.x0, bh = b.y1 - b.y0, mask = new Uint8Array(bw * bh);
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) mask[(y - b.y0) * bw + x - b.x0] = lab[y * w + x] === b.id ? 1 : 0; return { ...b, mask }; });
  const nums = opt.noNumbers ? [] : sprueNumbers(pg, g0, fg, stop, lab, wr, opt);
  // a number sits by its part, or by where the part's gate meets the runner: the gates count as their parts' here
  const labG = lab.slice(); growLabels(labG, gateMask, new Uint8Array(w * h), w, h, Math.round(40 * wr));
  numberParts(out, nums, labG, w, h, wr);
  return { parts: out, nums, runner: wr, lines: runnerLines(stop, w, h, wr) };
}
/**
 * The moulded numbers: small marks on the runners and their tabs (darker or lighter than the plastic round them),
 * in ones and twos, read with the booklet's digits at each quarter turn; the turn that reads best wins.
 */
function sprueNumbers(pg, g0, fg, runner, lab, wr, opt) {
  const { w, h } = pg, near = dilate(runner, w, h, Math.max(2, Math.round(wr)));
  // the plastic's own brightness round each pixel (the background left out)
  const rr = Math.max(3, Math.round(wr)), gm = new Float32Array(w * h); for (let i = 0; i < w * h; i++) gm[i] = fg[i] ? g0[i] : 0;
  const Sg = integral(gm, w, h), Sf = integral(fg, w, h), local = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!near[i] || !fg[i]) continue; const n = boxSum(Sf, w, h, x - rr, y - rr, x + rr + 1, y + rr + 1); local[i] = n ? boxSum(Sg, w, h, x - rr, y - rr, x + rr + 1, y + rr + 1) / n : g0[i]; }
  // how much each pixel differs from the plastic round it, on or just beside a runner, not on a part
  const diff = new Float32Array(w * h), vals = [];
  for (let i = 0; i < w * h; i++) if (near[i] && fg[i] && !lab[i]) { diff[i] = g0[i] - local[i]; vals.push(Math.abs(diff[i])); }
  vals.sort((a, b) => a - b); const sd = (vals[(vals.length * 0.68) | 0] || 8) + 1, T = Math.max(opt.markDev || 18, 2.2 * sd);
  const out = [];
  for (const sign of [-1, 1]) {                                             // darker marks, then lighter ones
    const ink = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) ink[i] = sign * diff[i] > T ? 1 : 0;
    const { lab: il, blobs } = components(ink, w, h), gl = blobs.filter(b => { const L = Math.max(b.x1 - b.x0, b.y1 - b.y0), S = Math.min(b.x1 - b.x0, b.y1 - b.y0); return L >= Math.max(5, 0.35 * wr) && L <= 2.2 * wr && S >= 1 && b.area >= 0.12 * L * S; });
    // neighbours of one size make a number (1 or 2 digits, maybe 3)
    const used = new Set();
    for (const a of gl) {
      if (used.has(a)) continue; const grp = [a]; used.add(a);
      for (let more = true; more;) { more = false; for (const b of gl) if (!used.has(b) && grp.some(c => gap(c, b) < 0.6 * Math.max(sz(c), sz(b)) && sz(b) < 1.6 * sz(c) && sz(c) < 1.6 * sz(b))) { grp.push(b); used.add(b); more = true; } }
      if (grp.length > 3) continue;
      const best = readTurned(grp, il, sign * 1, diff, w, T); if (opt.trace) opt.trace.push({ sign, n: grp.length, box: [grp[0].x0, grp[0].y0], best }); if (best && best.score >= (opt.minRead || 0.55)) out.push(best);
    }
  }
  // the same number found dark and light: keep the better read
  out.sort((a, b) => b.score - a.score); const keep = [];
  for (const n of out) if (!keep.some(o => Math.min(o.x1, n.x1) > Math.max(o.x0, n.x0) && Math.min(o.y1, n.y1) > Math.max(o.y0, n.y0))) keep.push(n);
  return keep;
}
const sz = b => Math.max(b.x1 - b.x0, b.y1 - b.y0);
const gap = (a, b) => Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
/** A group of marks read as a number at each quarter turn: { n, txt, x0, y0, x1, y1, score, turn }. */
function readTurned(grp, il, sign, diff, w, T) {
  let best = null; const reads = [];
  for (let q = 0; q < 4; q++) {
    // in the turned frame the digits run left to right and stand upright
    const tf = (x, y) => q === 0 ? [x, y] : q === 1 ? [y, -x] : q === 2 ? [-x, -y] : [-y, x];
    const glyphs = grp.map(b => { const cs = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => tf(x, y)); return { b, u0: Math.min(...cs.map(c => c[0])), v0: Math.min(...cs.map(c => c[1])), u1: Math.max(...cs.map(c => c[0])), v1: Math.max(...cs.map(c => c[1])) }; }).sort((a, b) => a.u0 - b.u0);
    // upright digits are taller than wide, and side by side
    if (glyphs.some(gq => gq.u1 - gq.u0 > 1.25 * (gq.v1 - gq.v0))) continue;
    if (glyphs.length > 1 && glyphs.some((gq, i) => i && gq.u0 < glyphs[i - 1].u1 - 0.3 * (gq.u1 - gq.u0))) continue;
    let txt = '', sc = 1;
    for (const { b, u0, v0, u1, v1 } of glyphs) {
      const gw = Math.round(u1 - u0), gh = Math.round(v1 - v0);
      const get = (u, v) => {                                         // back from the turned frame to the photo
        const U = u0 + u + 0.5, Vv = v0 + v + 0.5, [x, y] = q === 0 ? [U, Vv] : q === 1 ? [-Vv, U] : q === 2 ? [-U, -Vv] : [Vv, -U];
        const X = Math.floor(x), Y = Math.floor(y); if (X < b.x0 || Y < b.y0 || X >= b.x1 || Y >= b.y1) return 0;
        const i = Y * w + X; return il[i] === b.id ? Math.min(1, Math.max(0.4, sign * diff[i] / (2 * T))) : 0;
      };
      const [, , dig, ds] = classifyGlyph(get, Math.max(1, gw), Math.max(1, gh));
      txt += dig; sc = Math.min(sc, ds);
    }
    const n = parseInt(txt, 10); if (!n) continue;
    if (txt === '1' && sc < 0.8) continue;
    // a turn that reads only as well as another is unsure (6 and 9 turned over); the plain way up wins ties
    reads.push({ n, txt, score: sc, turn: q * 90 });
    if (!best || sc > best.score + 0.02) best = { n, txt, score: sc, turn: q * 90, x0: Math.min(...grp.map(b => b.x0)), y0: Math.min(...grp.map(b => b.y0)), x1: Math.max(...grp.map(b => b.x1)), y1: Math.max(...grp.map(b => b.y1)) };
  }
  // another reading at another turn (a 6 turned over reads 9): kept, for when two parts claim one number
  if (best) { const alt = reads.filter(r => r.txt !== best.txt).sort((a, b) => b.score - a.score)[0]; if (alt && alt.score > best.score - 0.25) best.alt = alt; }
  return best;
}
/** Each number to the part nearest it (on its runner, beside its gate); a part with two numbers keeps the nearer. */
function numberParts(parts, nums, lab, w, h, wr) {
  const byId = new Map(parts.map(p => [p.id, p])), pairs = [];
  for (const nb of nums) {
    const cx = (nb.x0 + nb.x1) / 2, cy = (nb.y0 + nb.y1) / 2, R = Math.round(5 * wr), best = new Map();
    for (let y = Math.max(0, Math.round(cy - R)); y < Math.min(h, cy + R); y += 1) for (let x = Math.max(0, Math.round(cx - R)); x < Math.min(w, cx + R); x += 1) {
      const l = lab[y * w + x]; if (!l || !byId.has(l)) continue; const dd = Math.hypot(x - cx, y - cy); if (!best.has(l) || dd < best.get(l)) best.set(l, dd);
    }
    for (const [l, dd] of best) pairs.push({ nb, p: byId.get(l), dd });
  }
  pairs.sort((a, b) => a.dd - b.dd); const took = new Set();
  for (const { nb, p } of pairs) if (!took.has(nb) && p.n == null) { p.n = nb.n; p.txt = nb.txt; p.num = nb; took.add(nb); }
  // one number on two parts: the less sure reading takes its other reading (6 and 9), if no part has that one
  for (let again = true; again;) { again = false;
    for (const a of parts) for (const b of parts) {
      if (a === b || a.n == null || a.n !== b.n) continue;
      const weak = [a, b].filter(q => q.num?.alt && !parts.some(o => o.n === q.num.alt.n)).sort((x, y) => (x.num.score - (x.num.turn ? 0.05 : 0)) - (y.num.score - (y.num.turn ? 0.05 : 0)))[0];
      if (weak) { const al = weak.num.alt; weak.n = al.n; weak.txt = al.txt; weak.num = { ...weak.num, ...al, alt: null }; again = true; }
    } }
}
/**
 * The best one-to-one assignment (Hungarian method): cost[i][j] for rows i (sprue parts) and columns j (files), rows
 * ≤ columns. Returns the column of each row.
 */
export function assign(cost) {
  const n = cost.length, m = cost[0]?.length || 0; if (!n || !m) return [];
  const big = n > m, N = Math.max(n, m), C = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => i < n && j < m ? cost[i][j] : 1e3));
  const u = new Float64Array(N + 1), v = new Float64Array(N + 1), p = new Int32Array(N + 1), way = new Int32Array(N + 1);
  for (let i = 1; i <= N; i++) {
    p[0] = i; let j0 = 0; const minv = new Float64Array(N + 1).fill(Infinity), used = new Uint8Array(N + 1);
    do {
      used[j0] = 1; const i0 = p[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= N; j++) if (!used[j]) { const cur = C[i0 - 1][j - 1] - u[i0] - v[j]; if (cur < minv[j]) { minv[j] = cur; way[j] = j0; } if (minv[j] < delta) { delta = minv[j]; j1 = j; } }
      for (let j = 0; j <= N; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Array(n).fill(-1); for (let j = 1; j <= N; j++) if (p[j] && p[j] <= n && j <= m) out[p[j] - 1] = j - 1;
  return big ? out : out;
}

/**
 * The runners as straight lines: the runner pixels thinned to their middle lines (on a grid about a third of a
 * runner wide), traced from junction to junction and straightened. [[x0, y0, x1, y1], …] in pixels.
 */
export function runnerLines(mask, w, h, wr) {
  const f = Math.max(1, Math.round(wr / 3)), W = Math.ceil(w / f), H = Math.ceil(h / f), g = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) g[((y / f) | 0) * W + ((x / f) | 0)] = 1;
  // Zhang–Suen thinning
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : g[y * W + x]);
  for (let changed = true; changed;) { changed = false;
    for (const pass of [0, 1]) { const del = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (!g[y * W + x]) continue;
        const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
        const B = p.reduce((a, b) => a + b, 0); if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++; if (A !== 1) continue;
        if (pass === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
        del.push(y * W + x); }
      for (const i of del) g[i] = 0; if (del.length) changed = true; } }
  // trace the middle lines between their ends and junctions
  const nb = i => { const x = i % W, y = (i / W) | 0, o = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && at(x + dx, y + dy)) o.push((y + dy) * W + x + dx); return o; };
  const node = i => nb(i).length !== 2, seenE = new Set(), out = [];
  const key = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  const simplify = (pts, tol) => { if (pts.length < 3) return pts; const [a, b] = [pts[0], pts[pts.length - 1]]; let mi = 0, md = 0;
    for (let k = 1; k < pts.length - 1; k++) { const p = pts[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / L; if (d > md) { md = d; mi = k; } }
    return md > tol ? [...simplify(pts.slice(0, mi + 1), tol).slice(0, -1), ...simplify(pts.slice(mi), tol)] : [a, b]; };
  for (let s = 0; s < W * H; s++) {
    if (!g[s] || !node(s)) continue;
    for (const n0 of nb(s)) {
      if (seenE.has(key(s, n0))) continue;
      const path = [s]; let prev = s, cur = n0; seenE.add(key(s, n0));
      while (true) { path.push(cur); if (node(cur)) break; const nx = nb(cur).find(j => j !== prev && !seenE.has(key(cur, j))); if (nx == null) break; seenE.add(key(cur, nx)); prev = cur; cur = nx; }
      if (path.length < 3) continue;
      const pts = simplify(path.map(i => [(i % W + 0.5) * f, (((i / W) | 0) + 0.5) * f]), 1.5 * f);
      for (let k = 0; k + 1 < pts.length; k++) out.push([pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]]);
    }
  }
  return joinLines(out, wr);
}
/** Runner lines made continuous: stubs with a loose end dropped, and loose ends carried on to the runner they were heading for. */
function joinLines(lines, wr) {
  const len = l => Math.hypot(l[2] - l[0], l[3] - l[1]);
  const onSeg = (x, y, l) => { const dx = l[2] - l[0], dy = l[3] - l[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - l[0]) * dx + (y - l[1]) * dy) / L2)); return [l[0] + t * dx, l[1] + t * dy, Math.hypot(l[0] + t * dx - x, l[1] + t * dy - y)]; };
  const free = (ls, l, e) => { const x = l[2 * e], y = l[2 * e + 1]; return !ls.some(o => o !== l && onSeg(x, y, o)[2] < 0.7 * wr); };
  let ls = lines.filter(l => len(l) > 0.3 * wr);
  for (let pass = 0; pass < 3; pass++) ls = ls.filter(l => !(len(l) < 1.6 * wr && (free(ls, l, 0) || free(ls, l, 1))));   // stubs
  const add = [];
  for (const l of ls) for (const e of [0, 1]) {
    if (!free(ls, l, e)) continue;
    const x = l[2 * e], y = l[2 * e + 1], ox = l[2 * (1 - e)], oy = l[2 * (1 - e) + 1], L = len(l) || 1, dx = (x - ox) / L, dy = (y - oy) / L;
    let best = null, bd = 3.5 * wr;
    for (const o of [...ls, ...add]) { if (o === l) continue; const [px, py, d] = onSeg(x, y, o); if (d < 1e-3 || d >= bd) continue;
      const ahead = ((px - x) * dx + (py - y) * dy) / d; if (ahead < -0.2) continue; best = [px, py]; bd = d; }
    if (best) add.push([x, y, best[0], best[1]]);
  }
  return [...ls, ...add];
}
