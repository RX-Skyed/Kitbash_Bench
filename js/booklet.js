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
  return { drawings: out, seps, titles, tone: mid / (w * h), ...(opt.debug ? { fg, paper } : {}) };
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
