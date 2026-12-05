// Kitbash Bench · gap filler: a solid that fills the slit between two parts, so they print (or merge) as one with no
// void at the seam. The field is worked out on the page (it needs the parts' search trees); this turns it into a
// closed surface with Manifold's level set.
//
// The field is a morphological closing of the two parts together, kept to the band near both of them: a ball of the
// closing radius can't get into a slit narrower than twice that radius, so the slit fills; flat and rounded outsides
// stay where they are; inside corners where the two parts meet get a small fillet of the same radius.
import { unpinch } from './solid.js';

export function buildGapFill(M, p) {
  const { F, dims: [nx, ny, nz], origin: o, h } = p, idx = (i, j, k) => (k * ny + j) * nx + i;
  const field = q => {
    let x = (q[0] - o[0]) / h, y = (q[1] - o[1]) / h, z = (q[2] - o[2]) / h;
    x = Math.min(nx - 1.0001, Math.max(0, x)); y = Math.min(ny - 1.0001, Math.max(0, y)); z = Math.min(nz - 1.0001, Math.max(0, z));
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k, g = idx(i, j, k), sy = nx, sz = nx * ny;
    const L = (u, v, t) => u + (v - u) * t;
    return L(L(L(F[g], F[g + 1], fx), L(F[g + sy], F[g + sy + 1], fx), fy), L(L(F[g + sz], F[g + sz + 1], fx), L(F[g + sz + sy], F[g + sz + sy + 1], fx), fy), fz);
  };
  const m0 = M.Manifold.levelSet(field, { min: [o[0] + h, o[1] + h, o[2] + h], max: [o[0] + (nx - 2) * h, o[1] + (ny - 2) * h, o[2] + (nz - 2) * h] }, h, 0);
  const bits = m0.decompose(), keep = bits.filter(x => x.volume() > 6 * h * h * h);
  bits.forEach(x => { if (!keep.includes(x)) x.delete(); });
  m0.delete();
  if (!keep.length) return { positions: new Float32Array(0), volume: 0, pieces: 0 };
  const u = keep.length === 1 ? keep[0] : M.Manifold.compose(keep);
  const res = u.simplify(h * 0.15); if (u !== res) u.delete();
  if (keep.length > 1) keep.forEach(x => { try { x.delete(); } catch (e) {} });
  try {
    const g = res.getMesh(), np = g.numProp, V0 = g.vertProperties, T = Array.from(g.triVerts);
    const V1 = new Float32Array(V0.length / np * 3); for (let i = 0; i < V1.length / 3; i++) { V1[3 * i] = V0[i * np]; V1[3 * i + 1] = V0[i * np + 1]; V1[3 * i + 2] = V0[i * np + 2]; }
    const { V } = unpinch(V1, T), pos = new Float32Array(T.length * 3);
    for (let i = 0; i < T.length; i++) { const q = 3 * T[i]; pos[3 * i] = V[q]; pos[3 * i + 1] = V[q + 1]; pos[3 * i + 2] = V[q + 2]; }
    return { positions: pos, volume: res.volume(), pieces: keep.length };
  } finally { res.delete(); }
}

/** Exact Euclidean distance (in cells) from every cell to the nearest set cell of mask (Felzenszwalb & Huttenlocher). */
export function distanceToMask(mask, nx, ny, nz) {
  const N = nx * ny * nz, INF = 1e20, D = new Float32Array(N);
  for (let g = 0; g < N; g++) D[g] = mask[g] ? 0 : INF;
  const n = Math.max(nx, ny, nz), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) f[q] = get(q);
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let q = 0; q < len; q++) set(q, d[q]);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { const b = (k * ny + j) * nx; pass(nx, q => D[b + q], (q, x) => { D[b + q] = x; }); }
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const b = k * ny * nx + i; pass(ny, q => D[b + q * nx], (q, x) => { D[b + q * nx] = x; }); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const b = j * nx + i, s = nx * ny; pass(nz, q => D[b + q * s], (q, x) => { D[b + q * s] = x; }); }
  for (let g = 0; g < N; g++) D[g] = Math.sqrt(D[g]);
  return D;
}

/*
 * A plug for a seam, from the two parts' outlines where they meet (cut a little way into each): taken together as you
 * choose, made into a shape (the outline itself, its hull, a box or a round), grown or shrunk, its corners rounded,
 * scaled, then stood up as a slab across the gap. All in the seam's own frame: x and y across it, z through it.
 */
export function buildPlug(M, p) {
  const CS = M.CrossSection, q = p.q, junk = [];
  const keep = x => { if (x) junk.push(x); return x; };
  const mk = polys => polys?.length ? keep(CS(polys, 'EvenOdd')) : null;
  try {
    const a = mk(p.A), b = mk(p.B);
    const area = x => x ? x.area() : 0;
    let cs = q.take === 'fixed' ? a : q.take === 'moving' ? b : q.take === 'either' ? (a && b ? keep(a.add(b)) : a || b) : (a && b ? keep(a.intersect(b)) : a || b);
    if (area(cs) < 1e-4) cs = a && b ? keep(a.add(b)) : a || b;            // they don't overlap: both together
    if (area(cs) < 1e-4) return { positions: new Float32Array(0), area: 0 };
    const bb = cs.bounds(), [x0, y0] = bb.min, [x1, y1] = bb.max, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (q.shape === 'hull') cs = keep(CS.hull([cs]));
    else if (q.shape === 'box') cs = keep(CS.square([x1 - x0, y1 - y0], true).translate([cx, cy]));
    else if (q.shape === 'round') cs = keep(CS.circle(0.5, 72).scale([x1 - x0, y1 - y0]).translate([cx, cy]));
    if (q.grow) cs = keep(cs.offset(q.grow, 'Round'));
    if (q.round > 0) cs = keep(keep(keep(cs.offset(q.round, 'Round')).offset(-2 * q.round, 'Round')).offset(q.round, 'Round'));
    if (q.scale && q.scale !== 100) cs = keep(keep(keep(cs.translate([-cx, -cy])).scale(q.scale / 100)).translate([cx, cy]));
    if (area(cs) < 1e-4) return { positions: new Float32Array(0), area: 0 };
    const m = cs.extrude(Math.max(0.05, q.thick), 0, 0, [1, 1], true);
    try {
      const g = m.getMesh(), np = g.numProp, P = g.vertProperties, T = g.triVerts, pos = new Float32Array(T.length * 3);
      for (let i = 0; i < T.length; i++) { const k = T[i] * np; pos[3 * i] = P[k]; pos[3 * i + 1] = P[k + 1]; pos[3 * i + 2] = P[k + 2]; }
      return { positions: pos, area: cs.area(), volume: m.volume() };
    } finally { m.delete(); }
  } finally { junk.forEach(x => { try { x.delete(); } catch (e) {} }); }
}
