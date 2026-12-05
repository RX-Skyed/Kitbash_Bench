// Batch simplify: thinning out a dense mesh (a scan, a sculpt) with meshoptimizer's quadric simplifier
// (https://github.com/zeux/meshoptimizer, MIT licence, in js/vendor). Settings, in millimetres:
//   tol      how far the surface may move (the stop point in "tolerance" mode, a cap in the others)
//   creases  how hard sharp edges are kept (the surface's facing direction counts as well as its position)
//   lockBase keep the flat bottom exactly as it is; lockBorder keep the edges of holes; prune drop loose bits smaller than tol
//   move     let points slide to where they fit best (smoother when cutting a lot)
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { MeshoptSimplifier as MS } from './vendor/meshopt_simplifier.js';

export const ready = MS.ready;
export const stlBytes = tris => 84 + 50 * tris;

/** An indexed mesh from a triangle soup (an STL as loaded): identical points welded into one. */
export function weldSoup(soup) {
  const pos = soup instanceof Float32Array ? soup : new Float32Array(soup), n = pos.length / 3;
  const remap = MS.generatePositionRemap(pos, 3), keep = new Int32Array(n).fill(-1); let k = 0;
  for (let i = 0; i < n; i++) if (remap[i] === i) keep[i] = k++;
  const positions = new Float32Array(k * 3); for (let i = 0; i < n; i++) if (keep[i] >= 0) positions.set(pos.subarray(3 * i, 3 * i + 3), 3 * keep[i]);
  const indices = new Uint32Array(n); for (let i = 0; i < n; i++) indices[i] = keep[remap[i]];
  return { positions, indices };
}
/** Area-weighted normal at each point. */
function vertexNormals(P, I) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { N[v] += nx; N[v + 1] += ny; N[v + 2] += nz; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}
/** How many triangles to aim for, from the settings. 0: as few as the tolerance allows. */
export function targetTris(tris, opt) {
  if (opt.mode === 'pct') return Math.max(4, Math.round(tris * opt.pct / 100));
  if (opt.mode === 'size') return Math.max(4, Math.min(tris, Math.floor((opt.sizeMB * 1e6 - 84) / 50)));
  return 0;
}
/**
 * Simplify { positions, indices } (in the mesh's own units; unit = mm per unit, for a scaled part). zs: each point's
 * height on the bench (for keeping the base), or null. Returns { positions, indices, tris, error (mm) }.
 */
export function simplifyMesh(mesh, opt, unit = 1, zs = null) {
  const I = mesh.indices, tris0 = I.length / 3, P = opt.move ? mesh.positions.slice() : mesh.positions;
  const target = targetTris(tris0, opt) * 3, err = Math.max(1e-6, (opt.mode === 'tol' ? opt.tol : opt.cap > 0 ? opt.cap : 1e9) / unit);
  const flags = ['ErrorAbsolute']; if (opt.lockBorder) flags.push('LockBorder'); if (opt.prune) flags.push('Prune');
  let lock = null;
  // the base: only its outline is held (the flat inside thins out without leaving the plane, as flats do)
  if (opt.lockBase && zs) { let lo = Infinity; for (const z of zs) if (z < lo) lo = z; const h = lo + (opt.baseH ?? 0.05); lock = new Uint8Array(zs.length);
    for (let t = 0; t < I.length; t += 3) { const a = zs[I[t]] < h, b = zs[I[t + 1]] < h, c = zs[I[t + 2]] < h; if ((a || b || c) && !(a && b && c)) for (let k = 0; k < 3; k++) if (zs[I[t + k]] < h) lock[I[t + k]] = 1; } }
  let idx, e;
  if (opt.creases > 0 || lock || opt.move) {
    const N = vertexNormals(P, I), w = Math.max(0, opt.creases || 0) * 0.01, ws = [w, w, w];
    if (opt.move) { const ii = I.slice(); const [count, ee] = MS.simplifyWithUpdate(ii, P, 3, N, 3, ws, lock, target, err, flags); idx = ii.subarray(0, count); e = ee; }
    else [idx, e] = MS.simplifyWithAttributes(I, P, 3, N, 3, ws, lock, target, err, flags);
  } else [idx, e] = MS.simplify(I, P, 3, target, err, flags);
  // just the points still used
  const ii = Uint32Array.from(idx), [remap, unique] = MS.compactMesh(ii), out = new Float32Array(unique * 3);
  for (let v = 0; v < remap.length; v++) { const r = remap[v]; if (r !== 0xffffffff && r < unique) out.set(P.subarray(3 * v, 3 * v + 3), 3 * r); }
  return { positions: out, indices: ii, tris: ii.length / 3, error: e * unit };
}
export function geometryOf(r) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(r.positions, 3)); g.setIndex(new THREE.BufferAttribute(r.indices, 1)); return g;
}
/**
 * How far the surface really moved: from points spread over the original to the nearest point of the result (mm).
 * Returns { max, p99, mean, per: Float32Array per original point (for the colour map) }.
 */
export function deviation(orig, res, unit = 1, sample = 120000) {
  const bvh = new MeshBVH(geometryOf(res)), P = orig.positions, n = P.length / 3, step = Math.max(1, Math.floor(n / sample)), per = new Float32Array(n).fill(-1), d = [];
  const v = new THREE.Vector3(), hit = {};
  for (let i = 0; i < n; i += step) { v.fromArray(P, 3 * i); const h = bvh.closestPointToPoint(v, hit); if (!h) continue; const x = h.distance * unit; per[i] = x; d.push(x); }
  d.sort((a, b) => a - b);
  return { max: d[d.length - 1] || 0, p99: d[Math.floor(d.length * 0.99)] || 0, mean: d.reduce((a, b) => a + b, 0) / (d.length || 1), per, step };
}

/**
 * Simplify, then check: if more than 1% of the surface moved further than the tolerance, do it again a little
 * tighter (up to three times). Returns the result with its measured deviation (dev).
 */
export function simplifyChecked(mesh, opt, unit = 1, zs = null) {
  let o = { ...opt }, r = simplifyMesh(mesh, o, unit, zs), dev = deviation(mesh, r, unit, 60000);
  const lim = opt.mode === 'tol' ? opt.tol : opt.cap > 0 ? opt.cap : 0;
  for (let k = 0; opt.strict && lim && dev.p99 > lim * 1.02 && k < 3; k++) {
    const f = Math.max(0.3, Math.min(0.95, lim / dev.p99 * 0.95));
    if (o.mode === 'tol') o.tol = o.tol * f; else o.cap = (o.cap > 0 ? o.cap : lim) * f;
    r = simplifyMesh(mesh, o, unit, zs); dev = deviation(mesh, r, unit, 60000);
  }
  r.dev = dev; return r;
}
