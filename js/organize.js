// Organize parts by their folders and file names, and find where they connect. No AI: words in the paths, and the
// flat faces and cups of each mesh.
//
//  - nameInfo(path)   what a numbered file name says ("3_flag_arm_2"): model 3 "flag", an arm, option 2 of its kind;
//                     "1_medic_body_head": a body with its head already on; "head_4": head 4 of a shared pile.
//  - optionGroups()   files that are alternates for one spot: numbered variants ("flag_arm_1/2/3", "kommy_1/2"), and a
//                     part with something already on it beside the plain one ("body_head" or "body" + a head).
//
//  - kindOf(path)     which kind of part a file is (head, body, arm, hand, weapon, leg, base, backpack, accessory),
//                     read from its folder names first and then its file name; and which side (left / right).
//  - modelSets(list)  which model each part belongs to ("leader", "heavy gunner", "scout"): the words left in its
//                     path once the kind, side, numbers and the words every part shares are taken out. Bodies (or
//                     heads, if there are no bodies) anchor the sets; every other part joins the set whose words it
//                     shares most, or the shared pile if it shares none.
//  - flats(tri)       the flat faces of a mesh (cut faces, where parts glue on), biggest first.
//  - joinFace(tri)    the face a limb most likely joins by: a big flat (or cupped) face at one end of the part.
//  - standUp(tri)     which way a body or legs stand: up (big flat end and two legs down, taller than wide) and
//                     front (toes forward), as the turn that puts it feet down facing -Y.
//  - bodySpots(tri)   where a body takes its head, arms, legs and backpack: flats or cups at the top, sides,
//                     bottom and back, or the box's own spots if it has none.

export const KINDS = [
  { id: 'body', label: 'Bodies', words: ['body', 'bodies', 'torso', 'torsos', 'chest', 'chests', 'trunk', 'hull', 'core', 'abdomen', 'waist'] },
  { id: 'head', label: 'Heads', words: ['head', 'heads', 'helmet', 'helmets', 'helm', 'helms', 'face', 'faces', 'skull'] },
  { id: 'arm', label: 'Arms', words: ['arm', 'arms', 'forearm', 'forearms', 'upperarm', 'upperarms'] },
  { id: 'hand', label: 'Hands', words: ['hand', 'hands', 'fist', 'fists', 'claw', 'claws', 'gauntlet', 'gauntlets', 'palm'] },
  { id: 'weapon', label: 'Weapons', words: ['weapon', 'weapons', 'gun', 'guns', 'rifle', 'rifles', 'pistol', 'pistols', 'sword', 'swords', 'blade', 'blades', 'axe', 'axes',
    'hammer', 'hammers', 'cannon', 'cannons', 'bolter', 'bolters', 'launcher', 'launchers', 'flamer', 'flamers', 'melta', 'plasma', 'spear', 'spears', 'shield', 'shields', 'bow',
    'knife', 'knives', 'staff', 'mace', 'maul', 'lance', 'chainsword', 'missile', 'missiles', 'beam', 'saber', 'sabre', 'rifle', 'bazooka'] },
  { id: 'leg', label: 'Legs', words: ['leg', 'legs', 'lower', 'hip', 'hips', 'pelvis', 'thigh', 'thighs', 'shin', 'shins', 'foot', 'feet', 'boot', 'boots'] },
  { id: 'base', label: 'Bases', words: ['base', 'bases', 'stand', 'stands', 'plinth', 'plinths'] },
  { id: 'backpack', label: 'Backpacks', words: ['backpack', 'backpacks', 'bag', 'bags', 'back', 'backs', 'pack', 'packs', 'jetpack', 'jetpacks', 'jumppack', 'thruster', 'thrusters', 'booster', 'boosters', 'wings', 'wing', 'cape', 'capes', 'cloak'] },
  { id: 'acc', label: 'Accessories', words: ['accessory', 'accessories', 'acc', 'accs', 'bits', 'bit', 'extra', 'extras', 'misc', 'detail', 'details', 'gear', 'pouch', 'pouches', 'grenade', 'grenades',
    'antenna', 'antennae', 'banner', 'banners', 'icon', 'icons', 'purity', 'seal', 'seals', 'scroll', 'scrolls', 'tabard', 'tabards', 'belt', 'belts', 'holster', 'holsters', 'scabbard', 'scabbards',
    'pauldron', 'pauldrons', 'shoulder', 'shoulders', 'shoulderpad', 'shoulderpads', 'pad', 'pads', 'plume', 'plumes', 'crest', 'crests', 'horn', 'horns', 'trophy', 'trophies',
    'spike', 'spikes', 'chain', 'chains', 'ornament', 'ornaments', 'decoration', 'decorations', 'addon', 'addons', 'attachment', 'attachments', 'option', 'options', 'trim', 'tassel', 'tassels',
    'vial', 'vials', 'sheath', 'sheaths', 'strap', 'straps', 'cable', 'cables', 'hose', 'hoses', 'vent', 'vents', 'exhaust', 'exhausts', 'scope', 'scopes', 'magazine', 'magazines', 'mag', 'mags'] },
];
export const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
const WORD_KIND = new Map(KINDS.flatMap(k => k.words.map(w => [w, k.id])));
/** Accessories that say on their own which part they go on (a pauldron on an arm, a plume on a head). */
const ACC_OF = { pauldron: 'arm', pauldrons: 'arm', shoulder: 'arm', shoulders: 'arm', shoulderpad: 'arm', shoulderpads: 'arm', pad: 'arm', pads: 'arm',
  plume: 'head', plumes: 'head', crest: 'head', crests: 'head', horn: 'head', horns: 'head',
  belt: 'leg', belts: 'leg', pouch: 'leg', pouches: 'leg', holster: 'leg', holsters: 'leg', scabbard: 'leg', scabbards: 'leg', tabard: 'leg', tabards: 'leg',
  scope: 'weapon', scopes: 'weapon', magazine: 'weapon', magazines: 'weapon', mag: 'weapon', mags: 'weapon', sheath: 'weapon', sheaths: 'weapon' };
/** The part kinds that are parts in their own right (everything but accessories). */
export const MAIN_KINDS = ['body', 'head', 'arm', 'hand', 'weapon', 'leg', 'backpack', 'base'];
const SIDE_WORDS = { l: 'L', left: 'L', lft: 'L', lh: 'L', r: 'R', right: 'R', rgt: 'R', rh: 'R' };
const NOISE = new Set(['stl', 'part', 'parts', 'piece', 'pieces', 'final', 'fixed', 'presupported', 'supported', 'unsupported', 'sup', 'nosup', 'hollow', 'hollowed', 'mirror', 'mirrored', 'for',
  'the', 'and', 'of', 'a', 'an', 'with', 'obj', 'repaired', 'fixed', 'merged', 'export', 'exported', 'no', 'v', 'ver', 'version', 'copy', 'new', 'old', 'alt', 'option', 'opt', 'variant', 'var', 'x', 'mm', 'scale', 'scaled', 'resin', 'fdm', 'print', 'files', 'stls', 'model', 'models']);

/** The words of a path: split on anything not a letter or digit, and on camelCase. */
export function words(s) {
  return String(s).replace(/\.stl$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
const kindOfWord = w => WORD_KIND.get(w) || (w.length > 3 && w.endsWith('s') ? WORD_KIND.get(w.slice(0, -1)) : null) || null;

/** The kind a file name says, the noun last: "arm_bolter_left" is an arm, "head_plume" a plume (an accessory). */
function nameKind(file) {
  const ws = words(file), ks = ws.map(w => [w, kindOfWord(w)]).filter(([, k]) => k);
  if (!ks.length) return { main: null, acc: false, accOf: null };
  const mains = ks.filter(([, k]) => k !== 'acc').map(([, k]) => k), last = ks[ks.length - 1];
  let main = null;
  for (const pref of ['body', 'head', 'leg', 'backpack', 'base']) if (mains.includes(pref)) { main = pref; break; }
  if (!main) main = mains.includes('hand') ? 'hand' : mains.includes('arm') ? 'arm' : mains[mains.length - 1] || null;
  const acc = last[1] === 'acc';
  return { main, acc, accOf: acc ? ACC_OF[last[0]] || null : null };
}
/** What one folder name says: a part kind, an accessory, or an accessory of a kind ("Head accessories", "Pauldrons"). */
function folderKind(seg) {
  const ws = words(seg), main = ws.map(kindOfWord).find(k => k && k !== 'acc') || null, aw = ws.find(w => kindOfWord(w) === 'acc');
  return { main, acc: !!aw, accOf: aw ? ACC_OF[aw] || null : null };
}
/**
 * Which kind of part a path is, which side, and for an accessory, which part it goes on (`of`). Folders are read
 * outermost first, then the file name: the first part kind found is the part ("Arms/…"); a folder inside it that
 * is a hand or weapon makes it that ("Arms/Hands/…"); an accessory folder or word inside it makes it an accessory of
 * that part ("Heads/Accessories/…", "Arms/Pauldrons/…", "Body/Purity seals/…"), as does a kind inside an accessory
 * folder ("Accessories/Heads/…").
 */
export function kindOf(path) {
  const segs = String(path || '').split('/'), file = segs.pop(), side = sideOf(file) || segs.map(sideOf).filter(Boolean).pop() || null;
  const ni = nameInfo(file), steps = [...segs.map(folderKind), ni.num != null && ni.tail.length ? nameKind(ni.tail.join('_')) : nameKind(file)];
  let main = null, acc = false, accOf = null, from = null;
  steps.forEach((st, i) => {
    const where = i < segs.length ? 'folder' : 'name';
    if (st.acc && !(where === 'name' && acc)) {                   // an accessory: of the part it says, or the part it's in
      acc = true; accOf = st.main || accOf || st.accOf; from ||= where; return;
    }
    if (!st.main) return;
    if (acc) { accOf ||= st.main; return; }                         // a part kind inside an accessory folder
    if (!main) { main = st.main; from = where; return; }
    if (st.main !== main && (st.main === 'hand' || st.main === 'weapon') && where === 'folder') main = st.main;   // Arms/Hands, Arms/Weapons
  });
  if (acc) return { kind: 'acc', of: accOf || main || null, side, from, has: [] };
  // a part with another already on it ("body_head"): the first is what it is, the rest what it has
  const has = main ? [...new Set(ni.tailKinds.filter(k => k !== main && k !== 'acc' && k !== 'weapon'))] : [];
  return { kind: main, of: null, side, from, has };
}
/**
 * What a file name says when it's numbered by model ("3_flag_arm_2", "10_ppsh_body_head", "head_4", "4_kommy_1"):
 * { num (the model's number, or null), model (its name: the words before the first part kind), tail (the words from
 * there on), tailKinds, variant (a closing number: one of several options), stem (the name without that number) }.
 */
export function nameInfo(file) {
  const ws = words(String(file).split('/').pop()).filter(w => !NOISE.has(w));
  let num = null, rest = ws;
  if (ws.length > 1 && /^\d+$/.test(ws[0])) { num = +ws[0]; rest = ws.slice(1); }
  let variant = null;
  if (rest.length > 1 && /^\d+$/.test(rest[rest.length - 1])) { variant = +rest[rest.length - 1]; rest = rest.slice(0, -1); }
  else if (num == null && rest.length === 2 && /^\d+$/.test(rest[1])) { variant = +rest[1]; rest = rest.slice(0, 1); }
  const at = rest.findIndex(w => kindOfWord(w) && kindOfWord(w) !== 'weapon' || (kindOfWord(w) === 'weapon' && rest.slice(rest.indexOf(w) + 1).every(x => !kindOfWord(x))));
  // the model's name runs up to the first part kind (a weapon word is a model's name if a part kind follows it: "7_flamer_arms")
  let cut = num == null ? 0 : rest.findIndex((w, i) => { const k = kindOfWord(w); return k && (k !== 'weapon' || !rest.slice(i + 1).some(x => kindOfWord(x) && kindOfWord(x) !== 'weapon')); });
  if (num != null && cut < 0) cut = rest.length;
  if (num != null && cut === 0 && rest.length > 1) cut = 1;                      // "8_bag_bag": the first is the name
  const model = num == null ? '' : rest.slice(0, cut).filter(w => !SIDE_WORDS[w]).join(' '), tail = num == null ? rest : rest.slice(cut);
  const tailKinds = tail.map(kindOfWord).filter(Boolean);
  void at;
  return { num, model, tail, tailKinds, variant, stem: [num ?? '', ...rest].join('_') };
}
/**
 * Files that are alternates for one spot. rows: [{ id, model, kind, side, has, info: nameInfo }]. Returns
 * [{ key, label, ids, def }]: numbered variants of the same thing ("flag_arm_1/2/3", "kommy_1/2"); and a part that
 * has another already on it beside the plain one ("body_head" and "body": the plain one then takes a head of its own).
 */
export function optionGroups(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (r.info?.variant == null || r.model == null) continue;                   // numbered spares nobody owns (head_1…head_10) are a shared pile, not one spot's alternates
    const key = `v|${r.model ?? ''}|${r.info.stem}`;
    if (!groups.has(key)) groups.set(key, { key, label: r.info.stem.replace(/^\d+_/, '').replace(/_/g, ' '), ids: [] });
    groups.get(key).ids.push(r.id);
  }
  const out = [...groups.values()].filter(g => g.ids.length > 1);
  for (const g of out) { const rs = g.ids.map(id => rows.find(r => r.id === id)).sort((a, b) => a.info.variant - b.info.variant); g.ids = rs.map(r => r.id); g.def = g.ids[0]; g.why = 'variants'; }
  // "body_head" beside "body" (same model): a choice between the ready-made one and the plain one with a head of its own
  const byModel = new Map(); for (const r of rows) if (r.model != null && r.kind) { const k = `${r.model}|${r.kind}|${r.side || ''}`; if (!byModel.has(k)) byModel.set(k, []); byModel.get(k).push(r); }
  for (const [k, rs] of byModel) {
    const plain = rs.filter(r => !r.has?.length && r.info?.variant == null), made = rs.filter(r => r.has?.length && r.info?.variant == null);
    if (!plain.length || !made.length) continue;
    out.push({ key: `h|${k}`, label: `${made[0].kind} with ${made[0].has.join(' and ')}, or without`, ids: [...made, ...plain].map(r => r.id), def: made[0].id, why: 'made' });
  }
  return out;
}
function sideOf(s) {
  const ws = words(s);
  for (let i = ws.length - 1; i >= 0; i--) if (SIDE_WORDS[ws[i]]) return SIDE_WORDS[ws[i]];
  const m = /(?:^|[^a-z])([lr])(?:[^a-z]|$)/i.exec(String(s).replace(/\.stl$/i, '')); return m ? m[1].toUpperCase() : null;
}
/** The words that might name a model: not a kind, side, number or filler word. */
function modelWords(path) {
  return [...new Set(words(path).filter(w => !kindOfWord(w) && !SIDE_WORDS[w] && !NOISE.has(w) && !/^\d+$/.test(w) && !/^v\d+$/.test(w) && !/^x?\d+x?$/.test(w) && w.length > 1))];
}

/**
 * Which model each part belongs to. `list` is [{ id, path, kind }]. Returns { sets: [{ key, label, ids }], shared: ids,
 * of: Map(id -> key | null) }. Words every part shares (the kit's name, "space marine") are left out first.
 */
export function modelSets(list) {
  // numbered file names ("1_medic_…", "2_radio_…"): the number is the model; everything else is shared
  const nums = list.map(p => [p, nameInfo(p.path)]).filter(([, i]) => i.num != null);
  if (nums.length >= 3 && new Set(nums.map(([, i]) => i.num)).size >= 2) {
    const sets = new Map(), of = new Map(), shared = [];
    for (const [p, i] of nums) { const key = String(i.num); if (!sets.has(key)) sets.set(key, { key, names: new Map(), ids: [] }); const st = sets.get(key); st.ids.push(p.id); of.set(p.id, key); if (i.model) st.names.set(i.model, (st.names.get(i.model) || 0) + 1); }
    for (const p of list) if (!of.has(p.id)) { shared.push(p.id); of.set(p.id, null); }
    const title = w => w.replace(/\b\w/g, c => c.toUpperCase());
    const out = [...sets.values()].sort((a, b) => +a.key - +b.key).map(st => { const nm = [...st.names].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; return { key: st.key, label: `${st.key} ${title(nm)}`.trim(), ids: st.ids }; });
    return { sets: out, shared, of, numbered: true };
  }
  const ws = new Map(list.map(p => [p.id, modelWords(p.path)]));
  const count = new Map(); for (const w of ws.values()) for (const x of w) count.set(x, (count.get(x) || 0) + 1);
  const common = new Set([...count].filter(([, n]) => n >= Math.max(2, list.length * 0.8)).map(([w]) => w));
  for (const [id, w] of ws) ws.set(id, w.filter(x => !common.has(x)));
  // anchors: bodies, else heads; one set per distinct word set among them
  let anchors = list.filter(p => p.kind === 'body'); if (anchors.length < 2) anchors = list.filter(p => p.kind === 'body' || p.kind === 'head');
  const sets = new Map();
  for (const a of anchors) { const w = ws.get(a.id); const key = w.length ? [...w].sort().join(' ') : ''; if (!sets.has(key)) sets.set(key, { key, words: new Set(w), order: w, ids: [] }); }
  // with no anchor words, sets are the distinct word sets of the parts themselves (if that gives a few, not dozens)
  if (sets.size <= 1 && !anchors.some(a => ws.get(a.id).length)) {
    sets.clear();
    const keys = new Map(); for (const p of list) { const w = ws.get(p.id); if (!w.length) continue; const k = [...w].sort().join(' '); keys.set(k, (keys.get(k) || 0) + 1); }
    const good = [...keys].filter(([, n]) => n >= 2);
    if (good.length >= 2 && good.length <= Math.max(3, list.length / 3)) for (const [k] of good) { const first = list.find(p => [...ws.get(p.id)].sort().join(' ') === k); sets.set(k, { key: k, words: new Set(k.split(' ')), order: first ? ws.get(first.id) : k.split(' '), ids: [] }); }
  }
  const of = new Map(), shared = [];
  for (const p of list) {
    const w = ws.get(p.id); let best = null, bs = 0;
    for (const s of sets.values()) {
      if (!s.words.size) continue;
      const hit = w.filter(x => s.words.has(x)).length; if (!hit) continue;
      const sc = hit / (s.words.size + w.length - hit);              // Jaccard: shares most, adds least
      if (sc > bs) { bs = sc; best = s; }
    }
    if (!best && sets.has('') && p.kind && w.length === 0 && sets.size === 1) best = sets.get('');
    if (best) { best.ids.push(p.id); of.set(p.id, best.key); } else { shared.push(p.id); of.set(p.id, null); }
  }
  // only one model here (a folder opened for one model): everything is its
  const only = [...sets.values()];
  if (only.length === 1) { for (const id of shared) { only[0].ids.push(id); of.set(id, only[0].key); } shared.length = 0; }
  const title = ws => ws.length ? ws.map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : 'Model';
  return { sets: [...sets.values()].filter(s => s.ids.length).map(s => ({ key: s.key, label: title(s.order || []), ids: s.ids })), shared, of };
}

// ---------------------------------------------------------------------------
// Connection spots
// ---------------------------------------------------------------------------
/**
 * Triangles of a mesh in some frame: { pos: Float32Array (x,y,z per corner), idx: index array or null }.
 * Returns flat faces [{ n: [x,y,z], c: [x,y,z], area, r (rough radius) }], biggest first: triangles grouped by
 * normal (to ~8°) and by plane height (to ~2% of the part's size), then joined where they touch the same plane.
 */
export function flats(tri, opts = {}) {
  const { pos } = tri, idx = tri.idx || Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[i + a]); mx[a] = Math.max(mx[a], pos[i + a]); }
  const size = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, dq = size * (opts.planeTol || 0.02), nq = opts.normalSteps || 7;
  const buckets = new Map(); let total = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (!l) continue;
    const ar = l / 2; total += ar; nx /= l; ny /= l; nz /= l;
    const cx = (pos[a] + pos[b] + pos[c]) / 3, cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
    const d = nx * cx + ny * cy + nz * cz;
    const key = `${Math.round(nx * nq)},${Math.round(ny * nq)},${Math.round(nz * nq)},${Math.round(d / dq)}`;
    let B = buckets.get(key); if (!B) { B = { n: [0, 0, 0], c: [0, 0, 0], area: 0, pts: [] }; buckets.set(key, B); }
    B.n[0] += nx * ar; B.n[1] += ny * ar; B.n[2] += nz * ar; B.c[0] += cx * ar; B.c[1] += cy * ar; B.c[2] += cz * ar; B.area += ar;
    if (B.pts.length < 400) B.pts.push(cx, cy, cz);
  }
  const out = [];
  for (const B of buckets.values()) {
    if (B.area < total * (opts.minShare ?? 0.004)) continue;
    const nl = Math.hypot(...B.n) || 1, n = B.n.map(x => x / nl), c = B.c.map(x => x / B.area);
    // a flat is flat: its triangles' normals must agree (summed normal nearly as long as the area)
    if (nl / B.area < 0.97) continue;
    let r = 0; for (let i = 0; i < B.pts.length; i += 3) r = Math.max(r, Math.hypot(B.pts[i] - c[0], B.pts[i + 1] - c[1], B.pts[i + 2] - c[2]));
    out.push({ n, c, area: B.area, r, share: B.area / total });
  }
  // the same plane split across two buckets (a normal on a bin's edge): join them
  out.sort((a, b) => b.area - a.area);
  const merged = [];
  for (const f of out) {
    const m = merged.find(g => g.n[0] * f.n[0] + g.n[1] * f.n[1] + g.n[2] * f.n[2] > 0.985 && Math.abs((f.c[0] - g.c[0]) * g.n[0] + (f.c[1] - g.c[1]) * g.n[1] + (f.c[2] - g.c[2]) * g.n[2]) < dq * 1.5
      && Math.hypot(f.c[0] - g.c[0], f.c[1] - g.c[1], f.c[2] - g.c[2]) < (g.r + f.r) * 1.2);
    if (m) { const A = m.area + f.area; m.c = m.c.map((x, i) => (x * m.area + f.c[i] * f.area) / A); m.area = A; m.share += f.share; m.r = Math.max(m.r, f.r); }
    else merged.push({ ...f });
  }
  return { flats: merged.sort((a, b) => b.area - a.area), box: { mn, mx, size }, total };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mid = box => box.mn.map((v, i) => (v + box.mx[i]) / 2);
const half = box => box.mn.map((v, i) => (box.mx[i] - v) / 2);
/** How far out a point sits along direction n, as a share of the box's half-size that way (1 = on the box's face). */
function outAlong(box, c, n) {
  const m = mid(box), h = half(box), reach = Math.abs(n[0]) * h[0] + Math.abs(n[1]) * h[1] + Math.abs(n[2]) * h[2] || 1;
  return dot(sub(c, m), n) / reach;
}
/** A cup or socket: the inside of a curved hollow at an end of the part, found by the vertices around the end. */
function cupAt(tri, box, axis, sign) {
  const { pos } = tri, m = mid(box), h = half(box), e = sign * h[axis], ends = [];
  for (let i = 0; i < pos.length; i += 3) { const d = (pos[i + axis] - m[axis]) * sign; if (d > Math.abs(e) * 0.82) ends.push(i); }
  if (ends.length < 6) return null;
  const c = [0, 0, 0]; for (const i of ends) for (let a = 0; a < 3; a++) c[a] += pos[i + a] / ends.length;
  const n = [0, 0, 0]; n[axis] = sign;
  return { n, c, area: 0, r: Math.min(...h.filter((_, i) => i !== axis)), share: 0, cup: true };
}
/** The face a limb (arm, leg, head, hand, weapon, backpack) most likely joins by. */
export function joinFace(tri, kind) {
  const F = flats(tri), box = F.box, hh = half(box), ax = hh.indexOf(Math.max(...hh)), along = [0, 0, 0]; along[ax] = 1;
  let best = null, bs = 0;
  for (const f of F.flats.slice(0, 24)) {
    const out = outAlong(box, f.c, f.n);                       // a cut face sits on the outside of the part, facing out
    if (out < 0.55) continue;
    // limbs join at an end of their length, rarely along a side
    const sc = f.share * (0.4 + 0.6 * Math.min(1, out)) * (f.share > 0.01 ? 1 : 0.4) * (0.1 + 0.9 * Math.abs(dot(f.n, along))) ** 2;
    if (sc > bs) { bs = sc; best = f; }
  }
  if (best && best.share >= 0.008) return { ...best, how: 'flat' };
  // no clear flat: a cup or ball at one end of its longest side
  const sign = 1;
  const cup = cupAt(tri, box, ax === 2 && kind === 'head' ? 2 : ax, ax === 2 && kind === 'head' ? -1 : sign);
  return cup ? { ...cup, how: 'end' } : null;
}
/**
 * Where a body takes each part. Z is up and the model faces -Y (front), so its left is +X. Each spot is
 * { n, c, how: 'flat' | 'box' }: the best flat facing that way in that part of the body, else the box's spot.
 */
export function bodySpots(tri) {
  const F = flats(tri), box = F.box, m = mid(box), h = half(box);
  const rel = c => [(c[0] - m[0]) / (h[0] || 1), (c[1] - m[1]) / (h[1] || 1), (c[2] - m[2]) / (h[2] || 1)];
  const want = {
    head:     { n: [0, 0, 1],  ok: r => r[2] > 0.2, box: [0, 0, 1] },
    armL:     { n: [1, 0, 0],  ok: r => r[0] > 0.3 && r[2] > -0.4, box: [1, 0, 0.55] },
    armR:     { n: [-1, 0, 0], ok: r => r[0] < -0.3 && r[2] > -0.4, box: [-1, 0, 0.55] },
    legs:     { n: [0, 0, -1], ok: r => r[2] < -0.2, box: [0, 0, -1] },
    backpack: { n: [0, 1, 0],  ok: r => r[1] > 0.3, box: [0, 1, 0.3] },
  };
  const spots = {};
  for (const [k, w] of Object.entries(want)) {
    let best = null, bs = 0;
    for (const f of F.flats.slice(0, 40)) {
      const al = dot(f.n, w.n); if (al < 0.6) continue;
      const r = rel(f.c); if (!w.ok(r)) continue;
      const sc = f.share * al * (0.5 + 0.5 * Math.max(0, outAlong(box, f.c, f.n)));
      if (sc > bs) { bs = sc; best = f; }
    }
    spots[k] = best && best.share > 0.004 ? { n: best.n, c: best.c, r: best.r, area: best.area, how: 'flat' }
      : { n: w.n, c: w.box.map((v, i) => m[i] + v * h[i]), r: Math.min(h[0], h[1], h[2]) * 0.5, how: 'box' };
  }
  return { spots, box };
}

// ---------------------------------------------------------------------------
// Standing a figure up. A body (or a pair of legs) saved lying on its back or upside down is turned so its feet are
// down and it faces the front (-Y, Z up, the frame bodySpots works in). No AI: the shape's long axis, which end has
// the big flat (feet, base or waist cut) and two legs, and which way the feet point.

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Eigenvectors of a symmetric 3×3 (Jacobi), largest value first. */
function eig3(A) {
  const a = A.map(r => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0; for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] ** 2;
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = c * kp - s * kq; a[k][q] = s * kp + c * kq; }
      for (let k = 0; k < 3; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = c * pk - s * qk; a[q][k] = s * pk + c * qk; }
      for (let k = 0; k < 3; k++) { const kp = v[k][p], kq = v[k][q]; v[k][p] = c * kp - s * kq; v[k][q] = s * kp + c * kq; }
    }
  }
  return [0, 1, 2].map(i => ({ value: a[i][i], vector: norm([v[0][i], v[1][i], v[2][i]]) })).sort((x, y) => y.value - x.value);
}
/** Points spread over the surface by area (so a big flat triangle counts as much as many small ones). */
function surfacePoints(tri, want = 6000) {
  const { pos } = tri, idx = tri.idx || Uint32Array.from({ length: pos.length / 3 }, (_, i) => i), areas = new Float64Array(idx.length / 3);
  let total = 0;
  for (let t = 0, k = 0; t < idx.length; t += 3, k++) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    areas[k] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; total += areas[k];
  }
  const out = []; let carry = 0, seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0, k = 0; t < idx.length; t += 3, k++) {
    carry += areas[k] / (total || 1) * want; const n = Math.floor(carry); carry -= n;
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    for (let j = 0; j < n; j++) {
      let r1 = rnd(), r2 = rnd(); if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      out.push([pos[a] + r1 * (pos[b] - pos[a]) + r2 * (pos[c] - pos[a]), pos[a + 1] + r1 * (pos[b + 1] - pos[a + 1]) + r2 * (pos[c + 1] - pos[a + 1]), pos[a + 2] + r1 * (pos[b + 2] - pos[a + 2]) + r2 * (pos[c + 2] - pos[a + 2])]);
    }
  }
  return { pts: out, total };
}
/** How many separate pieces a slice of points makes, seen along the up axis (two legs = 2). */
function blobs(pts2, cell) {
  if (pts2.length < 8) return 0;
  const cells = new Map(); for (const [x, y] of pts2) cells.set(Math.floor(x / cell) + ',' + Math.floor(y / cell), 0);
  const seen = new Set(), sizes = [];
  for (const key of cells.keys()) {
    if (seen.has(key)) continue; let n = 0; const stack = [key]; seen.add(key);
    while (stack.length) {
      const k = stack.pop(); n++; const [i, j] = k.split(',').map(Number);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const q = (i + di) + ',' + (j + dj); if (cells.has(q) && !seen.has(q)) { seen.add(q); stack.push(q); } }
    }
    sizes.push(n);
  }
  const big = Math.max(...sizes); return sizes.filter(s => s >= Math.max(3, big * 0.25)).length;
}
/**
 * Which way a figure (kind 'body' or 'leg') stands. Returns { R (3×3 rows, world → stood up), up, front, angle (degrees
 * it turns), sure (0…1), why } or null for a part too small to read. Up becomes +Z and front -Y.
 */
export function standUp(tri, kind = 'body') {
  const { pts } = surfacePoints(tri, 6000); if (pts.length < 50) return null;
  const c = [0, 0, 0]; for (const p of pts) for (let a = 0; a < 3; a++) c[a] += p[a] / pts.length;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / pts.length; }
  const F = flats(tri, { minShare: 0.002 }).flats;
  // the ways up worth trying: the world's axes, the shape's own axes, and away from each big flat (a sole, a base, a cut)
  const cands = [];
  const addC = u => { u = norm(u); if (!cands.some(v => dot(u, v) > 0.985)) cands.push(u); };
  for (const u of [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]]) addC(u);
  for (const e of eig3(C)) { addC(e.vector); addC(e.vector.map(x => -x)); }
  for (const f of F.slice(0, 10)) if (f.share > 0.004) addC(f.n.map(x => -x));
  const rate = u => {
    const along = pts.map(p => dot(sub(p, c), u)); let lo = Infinity, hi = -Infinity; for (const t of along) { if (t < lo) lo = t; if (t > hi) hi = t; }
    const span = hi - lo || 1, e1 = norm(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(u, e1);
    let w1 = [Infinity, -Infinity], w2 = [Infinity, -Infinity];
    const flat2 = pts.map(p => { const x = dot(p, e1), y = dot(p, e2); w1 = [Math.min(w1[0], x), Math.max(w1[1], x)]; w2 = [Math.min(w2[0], y), Math.max(w2[1], y)]; return [x, y]; });
    const width = Math.max(w1[1] - w1[0], w2[1] - w2[0]) || 1, cell = width / 22;
    const slice = (a, b) => flat2.filter((_, i) => along[i] >= lo + a * span && along[i] <= lo + b * span);
    const why = []; let s = 0;
    // 1. a big flat at the bottom facing down (soles, a base, a waist cut) and none as big on top
    const endFlat = sg => F.filter(f => dot(f.n, u) * sg > 0.9 && (dot(sub(f.c, c), u) - (sg > 0 ? hi : lo)) * sg > -span * 0.1).reduce((t, f) => t + f.share, 0);
    const fTop = endFlat(1), fBot = endFlat(-1);
    if (Math.max(fTop, fBot) > 0.01) { const d = (fBot - fTop) / Math.max(fTop, fBot); s += 1.6 * d; if (d > 0.3) why.push('flat end down'); }
    // 2. two legs at the bottom, one head or neck at the top
    const bLo = Math.max(blobs(slice(0, 0.08), cell), blobs(slice(0.04, 0.16), cell));
    const bHi = Math.max(blobs(slice(0.92, 1), cell), blobs(slice(0.84, 0.96), cell));
    const legs = bLo >= 2 && bHi <= 1; if (legs) { s += 1.2; why.push('legs down'); } else if (bHi >= 2 && bLo <= 1) s -= 1.2;
    // 3. a figure stands taller than it's wide
    s += 0.9 * Math.max(-1, Math.min(1, span / width - 1));
    // 4. the weight is in the upper body (shoulders, arms, weapon, pack)
    const mean = along.reduce((a, b) => a + b, 0) / along.length, lean = (mean - (lo + hi) / 2) / (span / 2);
    s += Math.max(-0.4, Math.min(0.4, lean * 2));
    // 5. a part already standing is believed a little: with nothing else to go on, it stays as it is
    s += 0.35 * u[2];
    return { u, s, why, legs, width };
  };
  const rated = cands.map(rate).sort((a, b) => b.s - a.s), best = rated[0], next = rated.find(r => dot(r.u, best.u) < 0.9);
  const why = best.why, legsDown = best.legs;
  const width = best.width, score = best.s - (next ? next.s : 0);
  // square it up: soles or a base under it say exactly which way is up; else a world axis it's close to
  let axis = best.u;
  const al = pts.map(p => dot(sub(p, c), axis)), lo0 = Math.min(...al), sp0 = Math.max(...al) - lo0 || 1;
  const sole = F.filter(f => f.share > 0.008 && dot(f.n, axis) < -0.9 && dot(sub(f.c, c), axis) - lo0 < sp0 * 0.12).sort((a, b) => b.share - a.share)[0];
  if (sole) axis = sole.n.map(x => -x);
  else { const w = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].find(v => Math.abs(dot(v, axis)) > 0.978); if (w) axis = w.map(x => x * Math.sign(dot(w, axis))); }
  const up = axis;
  // which way it faces: feet point forward of where the body stands (toes ahead of the heels)
  const along2 = pts.map(p => dot(sub(p, c), up)), lo2 = Math.min(...along2), span2 = (Math.max(...along2) - lo2) || 1;
  const band = (a, b) => { const s = [0, 0, 0]; let n = 0; pts.forEach((p, i) => { const t = (along2[i] - lo2) / span2; if (t >= a && t <= b) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; n++; } }); return n ? s.map(x => x / n) : null; };
  const feet = band(0, 0.1), hips = band(0.35, 0.65);
  const flatOff = v => sub(v, up.map(x => x * dot(v, up)));
  let front = null, how = '';
  if (feet && hips && (legsDown || kind === 'leg')) {
    const off = flatOff(sub(feet, hips)), l = Math.hypot(...off);
    if (l > width * 0.07) { front = norm(off); how = 'toes'; }
  }
  if (!front) {
    // no feet to go by: the least turn that stands it up (a file saved Y-up or upside down was turned about one
    // axis, and turning it back the shortest way puts its front where it was meant to be)
    const k = cross(up, [0, 0, 1]), sn = Math.hypot(...k), cs = up[2];
    let f;
    if (sn < 1e-6) f = cs > 0 ? [0, -1, 0] : [0, 1, 0];                 // already up; or upside down: turned about X
    else { // the front is whatever the shortest turn (about k) brings to -Y: turn -Y back the other way
      const a = norm(k), v = [0, -1, 0], th = -Math.atan2(sn, cs), ct = Math.cos(th), st = Math.sin(th), av = cross(a, v), ad = dot(a, v);
      f = [0, 1, 2].map(i => v[i] * ct + av[i] * st + a[i] * ad * (1 - ct));
    }
    front = norm(flatOff(f)); how = 'kept';
  }
  { const w = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => flatOff(v)).filter(v => Math.hypot(...v) > 0.95).map(norm)   // toes splay a little: square it up
      .flatMap(v => [v, v.map(x => -x)]).find(v => dot(v, front) > 0.97); if (w) front = w; }
  why.push(how === 'toes' ? 'toes forward' : 'facing kept');
  const right = cross(front, up);                             // the model's right (its left is +X when it faces -Y)
  const S = [right, front, up], T = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
  // R = Tᵀ-columns · S-rows: maps right→-X, front→-Y, up→+Z
  const R = [0, 1, 2].map(i => [0, 1, 2].map(j => T[0][i] * S[0][j] + T[1][i] * S[1][j] + T[2][i] * S[2][j]));
  const tr = R[0][0] + R[1][1] + R[2][2], angle = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180 / Math.PI;
  return { R, up, front, angle, sure: Math.min(1, score / 1.5), why: why.join(', ') };
}

// ---------------------------------------------------------------------------
// Telling the kind of a part from its shape, for files whose names don't say. No AI: measurements of the mesh (how
// long, wide and thin it is, its flat cut faces, two legs at one end), its size beside its model's body, how its cut
// face fits one of the body's, and the parts already named in the same load as examples.

/** Measurements of a part's shape that don't change when it's turned. */
export function shapeFeatures(tri) {
  const { pts, total } = surfacePoints(tri, 3000); if (pts.length < 30) return null;
  const c = [0, 0, 0]; for (const p of pts) for (let a = 0; a < 3; a++) c[a] += p[a] / pts.length;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / pts.length; }
  const E = eig3(C), axes = E.map(e => e.vector), proj = axes.map(u => pts.map(p => dot(sub(p, c), u)));
  const range = proj.map(t => { let lo = Infinity, hi = -Infinity; for (const x of t) { if (x < lo) lo = x; if (x > hi) hi = x; } return [lo, hi]; });
  const ext = range.map(([lo, hi]) => hi - lo || 1e-6), order = [0, 1, 2].sort((i, j) => ext[j] - ext[i]);
  const [L, M, S] = order.map(i => ext[i]);
  const F = flats(tri, { minShare: 0.003 }).flats;
  // cut faces: big flats out on the part's skin, and which way each faces (along its long, middle or thin side)
  const cuts = F.filter(f => f.share > 0.015).map(f => {
    const w = order.map(i => Math.abs(dot(f.n, axes[i]))), ax = w.indexOf(Math.max(...w)), i = order[ax];
    const at = (dot(sub(f.c, c), axes[i]) - range[i][0]) / ext[i];       // 0…1 along that side
    return { share: f.share, r: f.r, area: f.area, ax, end: at < 0.15 || at > 0.85, n: f.n };
  });
  // two legs (or two prongs) at one end of its long side
  const li = order[0], e1 = axes[order[1]], e2 = axes[order[2]], cell = M / 22;
  const endBlobs = (a, b) => blobs(pts.filter((_, k) => { const t = (proj[li][k] - range[li][0]) / ext[li]; return t >= a && t <= b; }).map(p => [dot(p, e1), dot(p, e2)]), cell);
  // legs are long: two pieces near the end and still two a quarter of the way up (two short prongs aren't legs)
  const legEnds = [Math.min(Math.max(endBlobs(0, 0.08), endBlobs(0.04, 0.16)), endBlobs(0.2, 0.3)), Math.min(Math.max(endBlobs(0.92, 1), endBlobs(0.84, 0.96)), endBlobs(0.7, 0.8))];
  // how much of the part is box-like (a slab or disc fills its box; a figure doesn't)
  const fill = Math.min(1, total / (2 * (L * M + M * S + L * S)));
  return { L, M, S, size: Math.hypot(L, M, S), area: total, cuts, legs: legEnds[0] >= 2 && legEnds[1] <= 1 || legEnds[1] >= 2 && legEnds[0] <= 1,
    fill, biggest: F[0]?.share || 0, nCuts: cuts.filter(c => c.share > 0.04).length };
}
/** The numbers a part is compared by against the named examples. */
export function featureVector(f, bodySize) {
  return [Math.log(f.size / (bodySize || f.size)), Math.log(f.L / f.M), Math.log(f.M / f.S), Math.min(6, f.nCuts) / 3, f.biggest * 3, f.fill, f.legs ? 1 : 0];
}
const soft = (x, lo, hi, w) => x < lo ? Math.exp(-(((lo - x) / w) ** 2)) : x > hi ? Math.exp(-(((x - hi) / w) ** 2)) : 1;
/**
 * The likeliest kind of a part from its shape. f: shapeFeatures; ctx: { bodySize (its model's body, or the biggest
 * part), spots (the body's bodySpots, to fit its cut face to), examples: [{ v: featureVector, kind }] of named
 * parts, bodyLegs: its body has legs of its own }. Returns { kind, sure (0…1), why, scores }.
 */
export function guessKind(f, ctx = {}) {
  const rel = f.size / (ctx.bodySize || f.size), long = f.L / f.M, thin = f.M / f.S, endCuts = f.cuts.filter(c => c.end), why = {};
  const sc = {};
  // a base: a low slab or disc, flat top and bottom, round from above
  sc.base = soft(thin, 4.5, 99, 1) * soft(long, 1, 1.35, 0.3) * soft(f.biggest, 0.18, 1, 0.08) * soft(f.fill, 0.5, 1, 0.15);
  why.base = 'a flat slab or disc';
  // legs: two legs at one end
  // (beside a body that has its own legs, a second pair is unlikely)
  sc.leg = (f.legs ? 0.9 : 0.05) * soft(rel, 0.3, ctx.bodyLegs ? 0.8 : 1.15, 0.2) * soft(long, 1, 3, 0.6) * (ctx.bodyLegs ? 0.4 : 1);
  why.leg = 'two legs at one end';
  // a body: as big as its model, cut faces on several sides (neck, shoulders, waist)
  const sides = new Set(f.cuts.map(c => c.ax + ':' + Math.sign(c.n[0] + c.n[1] * 2 + c.n[2] * 4))).size;
  sc.body = soft(rel, 0.85, 1.5, 0.2) * (0.35 + 0.65 * Math.min(1, sides / 3)) * soft(long, 1, 3, 0.8) * (f.legs ? 1 : 0.85);
  why.body = 'as big as its model, cut faces on several sides';
  // a head: compact, about as wide as tall, one cut face underneath
  sc.head = soft(rel, 0.12, 0.45, 0.1) * soft(f.L / f.S, 1, 1.7, 0.35) * (endCuts.length || f.nCuts ? 1 : 0.6) * soft(f.nCuts, 0, 2, 1);
  why.head = 'compact, one cut face for the neck';
  // an arm: long, a cut face at one end (the shoulder)
  sc.arm = soft(rel, 0.25, 0.75, 0.15) * soft(long, 1.7, 4, 0.5) * (endCuts.length ? 1 : 0.45) * (f.legs ? 0.4 : 1);
  why.arm = 'long, a cut face at one end';
  // a weapon: very long and narrow
  sc.weapon = soft(rel, 0.3, 1.6, 0.3) * soft(long, 3.6, 99, 0.8) * soft(f.fill, 0, 0.7, 0.2);
  why.weapon = 'very long and narrow';
  // a backpack: wide and shallow, one big flat side against the back
  const backFlat = f.cuts.filter(c => c.ax === 2).reduce((a, c) => Math.max(a, c.share), 0);
  sc.backpack = soft(rel, 0.25, 0.7, 0.15) * soft(long, 1, 1.8, 0.4) * soft(thin, 1.6, 4.5, 0.3) * soft(backFlat, 0.08, 1, 0.05);
  why.backpack = 'wide and shallow, a flat side for the back';
  // a hand: small, a cut face at the wrist
  sc.hand = soft(rel, 0.06, 0.18, 0.05) * soft(long, 1, 2.6, 0.6) * (endCuts.length ? 1 : 0.5);
  why.hand = 'small, a cut face at the wrist';
  // its cut face fits one of the body's: the size of the neck, a shoulder, the waist, the back
  if (ctx.spots && endCuts.length) {
    const fitKind = { head: 'head', armL: 'arm', armR: 'arm', legs: 'leg', backpack: 'backpack' };
    for (const [k, sp] of Object.entries(ctx.spots)) {
      if (sp.how !== 'flat' || !sp.area) continue;
      const best = Math.max(...endCuts.map(cu => Math.exp(-((Math.log(cu.area / sp.area) / 0.25) ** 2))));
      const kk = fitKind[k]; if (best > 0.5 && sc[kk] > 0.05) { sc[kk] += 0.25 * best; why[kk] += `, its cut face fits the body's ${k === 'legs' ? 'waist' : k === 'head' ? 'neck' : k === 'backpack' ? 'back' : 'shoulder'}`; }
    }
  }
  // the parts named in the same load: the nearest few by shape vote
  if (ctx.examples?.length) {
    const v = featureVector(f, ctx.bodySize), near = ctx.examples.map(e => ({ e, d: Math.hypot(...v.map((x, i) => x - e.v[i])) })).sort((a, b) => a.d - b.d).slice(0, 3);
    for (const { e, d } of near) if (d < 0.6 && e.kind in sc) { const w = 0.3 * (1 - d / 0.6); sc[e.kind] += w; if (!why[e.kind].includes('like')) why[e.kind] += ', shaped like a named ' + e.kind; }
  }
  const ranked = Object.entries(sc).sort((a, b) => b[1] - a[1]), [k1, s1] = ranked[0], s2 = ranked[1][1];
  if (s1 < 0.25) {
    if (rel < 0.15) return { kind: 'acc', sure: 0.3, why: 'small, nothing else it looks like', scores: sc };
    return { kind: null, sure: 0, why: 'no clear shape', scores: sc };
  }
  return { kind: k1, sure: Math.min(1, (s1 - s2) / Math.max(s1, 1e-6) + 0.2), why: why[k1], scores: sc };
}
/** Two parts that are mirror images (a left and a right arm): the same size and shape, the same cut faces. */
export function mirrorPair(f1, f2) {
  const close = (a, b, t) => Math.abs(a - b) / Math.max(a, b) < t;
  return close(f1.L, f2.L, 0.04) && close(f1.M, f2.M, 0.05) && close(f1.S, f2.S, 0.06) && close(f1.area, f2.area, 0.05) && Math.abs(f1.biggest - f2.biggest) < 0.03;
}
