// FlightGear AC3D modelleri + animasyon XML'leri -> model.glb + rig.json
// Kullanım: node tools/build-aircraft.mjs [ucak...]   (argümansız: hepsi, paralel süreçlerde)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { XMLParser } from 'fast-xml-parser';
import earcut from 'earcut';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { AIRCRAFT } from './aircraft-config.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const arr = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const num = (x, d = 0) => { const v = typeof x === 'object' && x !== null ? +x['#text'] : +x; return Number.isFinite(v) ? v : d; };
const text = (x) => String(typeof x === 'object' && x !== null ? x['#text'] : x).trim();

// ---------- AC3D ayrıştırıcı. Koordinat: AC (x geri, y yukarı, z sol) -> model (X sağ, Y yukarı, Z geri)
function parseAC(file) {
  const L = fs.readFileSync(file, 'latin1').split(/\r?\n/);
  const materials = [], objects = [];
  let k = 0;
  const readObject = (parentLoc, groups) => {
    const o = { groups, name: '', loc: [...parentLoc], verts: [], surfs: [], texture: null, crease: 45, texrep: [1, 1], texoff: [0, 0] };
    k++;
    while (k < L.length) {
      const l = L[k];
      if (l.startsWith('name ')) { o.name = l.slice(5).trim().replace(/^"|"$/g, ''); k++; }
      else if (l.startsWith('loc ')) { const p = l.slice(4).trim().split(/\s+/).map(Number); o.loc = o.loc.map((v, i) => v + p[i]); k++; }
      else if (l.startsWith('texture ')) { o.texture = l.slice(8).trim().replace(/^"|"$/g, ''); k++; }
      else if (l.startsWith('texrep ')) { o.texrep = l.slice(7).trim().split(/\s+/).map(Number); k++; }
      else if (l.startsWith('texoff ')) { o.texoff = l.slice(7).trim().split(/\s+/).map(Number); k++; }
      else if (l.startsWith('crease ')) { o.crease = +l.slice(7); k++; }
      else if (l.startsWith('data ')) { k += 2; }
      else if (l.startsWith('numvert ')) {
        const n = +l.slice(8); k++;
        for (let i = 0; i < n; i++, k++) { const p = L[k].trim().split(/\s+/); o.verts.push([+p[0], +p[1], +p[2]]); }
      } else if (l.startsWith('SURF ')) {
        const s = { flags: parseInt(l.slice(5).trim(), 16), mat: 0, refs: [] }; k++;
        while (!L[k].startsWith('refs ')) { if (L[k].startsWith('mat ')) s.mat = +L[k].slice(4); k++; }
        const n = +L[k].slice(5); k++;
        for (let i = 0; i < n; i++, k++) { const p = L[k].trim().split(/\s+/); s.refs.push([+p[0], +p[1], +p[2]]); }
        if ((s.flags & 0xf) === 0 && n >= 3) o.surfs.push(s);
      } else if (l.startsWith('kids ')) {
        const n = +l.slice(5); k++;
        if (o.surfs.length) objects.push(o);
        for (let i = 0; i < n; i++) { while (!L[k].startsWith('OBJECT')) k++; readObject(o.loc, [...groups, o.name]); }
        return;
      } else k++;
    }
  };
  while (k < L.length && !L[k].startsWith('OBJECT')) {
    if (L[k].startsWith('MATERIAL')) {
      const m = L[k].match(/MATERIAL\s+("[^"]*"|\S+)\s+rgb\s+(\S+)\s+(\S+)\s+(\S+)\s+amb\s+\S+\s+\S+\s+\S+\s+emis\s+(\S+)\s+(\S+)\s+(\S+)\s+spec\s+(\S+)\s+(\S+)\s+(\S+)\s+shi\s+(\S+)\s+trans\s+(\S+)/);
      if (m) materials.push({ name: m[1].replace(/"/g, ''), rgb: [+m[2], +m[3], +m[4]], emis: [+m[5], +m[6], +m[7]], shi: +m[11], trans: +m[12] });
    }
    k++;
  }
  readObject([0, 0, 0], []);
  return { materials, objects };
}

// ---------- Nesne -> malzemeye göre üçgen listeleri (kırılma açısıyla yumuşatılmış normaller)
function triangulate(o, xf) {
  const V = o.verts.map((v) => { const a = v[0] + o.loc[0], b = v[1] + o.loc[1], c = v[2] + o.loc[2]; return xf([-c, b, a]); });
  const cosC = Math.cos((o.crease * Math.PI) / 180);
  const N = o.surfs.map((s) => { // Newell (alan ağırlıklı)
    const n = [0, 0, 0];
    for (let i = 0; i < s.refs.length; i++) {
      const p = V[s.refs[i][0]], q = V[s.refs[(i + 1) % s.refs.length][0]];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    return n;
  });
  const U = N.map((n) => { const l = Math.hypot(...n) || 1; return n.map((v) => v / l); });
  const around = new Map();
  o.surfs.forEach((s, i) => { if (s.flags & 0x10) for (const r of s.refs) { let a = around.get(r[0]); if (!a) around.set(r[0], (a = [])); a.push(i); } });
  const groups = new Map();
  o.surfs.forEach((s, si) => {
    if (!N[si].some((v) => v !== 0)) return;
    const key = `${s.mat}|${s.flags & 0x20 ? 2 : 1}`;
    let g = groups.get(key); if (!g) groups.set(key, (g = { mat: s.mat, two: !!(s.flags & 0x20), pos: [], nor: [], uv: [] }));
    const corner = s.refs.map(([vi, u, v]) => {
      let n = U[si];
      if (s.flags & 0x10) {
        const acc = [0, 0, 0];
        for (const j of around.get(vi)) if (U[j][0] * U[si][0] + U[j][1] * U[si][1] + U[j][2] * U[si][2] >= cosC) { acc[0] += N[j][0]; acc[1] += N[j][1]; acc[2] += N[j][2]; }
        const l = Math.hypot(...acc); if (l > 1e-12) n = acc.map((x) => x / l);
      }
      return { p: V[vi], n, uv: [u * o.texrep[0] + o.texoff[0], 1 - (v * o.texrep[1] + o.texoff[1])] };
    });
    let idx;
    if (corner.length === 3) idx = [0, 1, 2];
    else {
      const a = U[si].map(Math.abs), ax = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2, i1 = (ax + 1) % 3, i2 = (ax + 2) % 3;
      idx = earcut(corner.flatMap((c) => [c.p[i1], c.p[i2]]));
      if (U[si][ax] < 0) idx.reverse(); // earcut yönü izdüşümdeki yöne göre
      const t = idx.length >= 3 ? triDot(corner, idx, U[si]) : 1; if (t < 0) idx.reverse();
    }
    for (const i of idx) { g.pos.push(...corner[i].p); g.nor.push(...corner[i].n); g.uv.push(...corner[i].uv); }
  });
  return [...groups.values()];
}
function triDot(c, idx, n) {
  let s = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, d] = [c[idx[i]].p, c[idx[i + 1]].p, c[idx[i + 2]].p];
    const u = b.map((v, j) => v - a[j]), w = d.map((v, j) => v - a[j]);
    s += (u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2];
  }
  return s;
}

// ---------- Animasyon XML -> düz liste (FG x geri,y sağ,z yukarı -> model Y,Z,X)
const toModel = ([x, y, z]) => [y, z, x];
function parseAnims(file, cfg, skipped) {
  const d = new XMLParser({ ignoreAttributes: false }).parse(fs.readFileSync(file, 'utf8').replaceAll('-engine-vector<', '-vector<')).PropertyList; // F-22 XML'i lüle paletlerini yanlış adla çağırıyor
  const out = [];
  for (const a of arr(d.animation)) {
    if (a.type === undefined) continue;
    const type = text(a.type), objs = arr(a['object-name']).map(text);
    if (!objs.length) continue;
    const pt = (n) => n && [num(n['x-m'] ?? n.x), num(n['y-m'] ?? n.y), num(n['z-m'] ?? n.z)];
    if (type === 'locked-track') {
      out.push({ type, objs, center: toModel(pt(a.center)), lock: toModel(pt(a['lock-axis'])), track: toModel(pt(a['track-axis'])), target: text(a['target-name']), targetCenter: toModel(pt(a['target-center'])),
        slave: a['slave-name'] ? text(a['slave-name']) : undefined, slaveCenter: a['slave-center'] ? toModel(pt(a['slave-center'])) : undefined });
      continue;
    }
    if (!['rotate', 'translate', 'spin'].includes(type) || a.property === undefined) continue;
    const fg = text(a.property).replace(/^\//, ''), prop = cfg.props[fg];
    if (!prop) { skipped.add(`${type} ${fg}`); continue; }
    let center = pt(a.center) ?? [0, 0, 0], axis;
    const ax = a.axis ?? {};
    if (ax['x1-m'] !== undefined) {
      const p = [num(ax['x1-m']), num(ax['y1-m']), num(ax['z1-m'])], q = [num(ax['x2-m']), num(ax['y2-m']), num(ax['z2-m'])];
      axis = q.map((v, i) => v - p[i]); if (type !== 'translate') center = p.map((v, i) => (v + q[i]) / 2);
    } else axis = pt(ax);
    const l = Math.hypot(...axis) || 1;
    const r = { type, objs, prop, center: toModel(center), axis: toModel(axis.map((v) => v / l)) };
    const entries = arr(a.interpolation?.entry);
    if (entries.length) r.table = entries.map((e) => [num(e.ind), num(e.dep)]);
    else {
      r.factor = a.factor !== undefined ? num(a.factor) : 1;
      r.offset = num(a['offset-deg'] ?? a['offset-m'] ?? a.offset);
      const mn = a['min-deg'] ?? a['min-m'] ?? a.min, mx = a['max-deg'] ?? a['max-m'] ?? a.max;
      if (mn !== undefined) r.min = num(mn); if (mx !== undefined) r.max = num(mx);
    }
    out.push(r);
  }
  return out;
}

const srgb = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

async function build(id) {
  const cfg = AIRCRAFT[id], src = path.join(ROOT, '.cache', id), dst = path.join(ROOT, 'public/aircraft', id);
  fs.mkdirSync(dst, { recursive: true });
  const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene();
  const texCache = new Map(), matCache = new Map(), skipped = new Set(), anims = [], nodes = new Map();
  let tris = 0; const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9], names = [];

  const texture = async (name) => {
    const f = cfg.textures[name] ?? cfg.textures[path.basename(name)];
    if (!f) return null;
    if (texCache.has(f)) return texCache.get(f);
    const img = sharp(path.join(src, f)), meta = await img.metadata(), size = Math.min(cfg.maxTex ?? 4096, Math.max(meta.width, meta.height));
    const webp = await img.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality: 88, alphaQuality: 90 }).toBuffer();
    const st = meta.hasAlpha ? await sharp(path.join(src, f)).stats() : null;
    const t = { tex: doc.createTexture(f).setImage(webp).setMimeType('image/webp'), alpha: !!st && st.channels[3].min < 250 };
    texCache.set(f, t); return t;
  };
  const material = async (m, two, texName, objName) => {
    const over = (cfg.materials ?? []).find((r) => r.match.test(objName) || (texName && r.match.test(texName)) || r.match.test('mat:' + m.name)) ?? {};
    const t = over.noTexture ? null : texName ? await texture(texName) : null;
    const key = JSON.stringify([t && [...texCache].find(([, v]) => v === t)[0], m.rgb, m.trans, m.emis, two, over.name]);
    if (matCache.has(key)) return matCache.get(key);
    const alpha = over.alpha ?? 1 - m.trans, rgb = over.color ?? (t ? m.rgb.map((c) => Math.min(1, c * (cfg.texGain ?? 1))) : m.rgb);
    const g = doc.createMaterial(over.name ?? m.name).setBaseColorFactor([...rgb.map(srgb), alpha]).setDoubleSided(two || !!over.two)
      .setRoughnessFactor(over.rough ?? cfg.rough ?? 0.45).setMetallicFactor(over.metal ?? cfg.metal ?? 0);
    if (m.emis.some((v) => v > 0.05)) g.setEmissiveFactor(m.emis.map((v) => srgb(v) * 0.6));
    if (t) g.setBaseColorTexture(t.tex);
    if (alpha < 0.99) g.setAlphaMode('BLEND'); else if (t?.alpha) g.setAlphaMode('MASK').setAlphaCutoff(0.5);
    matCache.set(key, g); return g;
  };

  for (let pi = 0; pi < cfg.parts.length; pi++) {
    const part = cfg.parts[pi];
    const { materials, objects } = parseAC(path.join(src, part.ac));
    const off = toModel(part.offset ?? [0, 0, 0]), roll = ((part.roll ?? 0) * Math.PI) / 180, cr = Math.cos(roll), sr = Math.sin(roll);
    // FG roll: x(geri) ekseni etrafında -> model Z ekseni; animasyonlar parça uzayında, ofset dışta uygulanır
    const xfN = (p) => p;
    const list = part.xml ? parseAnims(path.join(src, part.xml), cfg, skipped) : [];
    list.push(...(part.extra ?? []));
    const present = new Set(objects.map((o) => o.name));
    const base = anims.length;
    for (const a of list) {
      const objs = a.objs.filter((n) => present.has(n));
      if (a.type === 'locked-track' && !present.has(a.target)) continue;
      if (objs.length || a.slave) anims.push({ ...a, objs: objs.map((n) => `${pi}/${n}`), target: a.target && `${pi}/${a.target}`, slave: a.slave && `${pi}/${a.slave}` });
    }
    const mine = anims.slice(base).map((a, i) => ({ a, i: base + i }));
    const tracked = new Set(mine.flatMap(({ a }) => [a.target, a.slave].filter(Boolean)));
    for (const o of objects) {
      if ((cfg.exclude ?? []).some((r) => r.test(o.name)) || (part.exclude ?? []).some((r) => r.test(o.name)) || o.groups.some((n) => (cfg.excludeGroups ?? []).includes(n))) continue;
      const full = `${pi}/${o.name}`, seq = mine.filter(({ a }) => a.objs.includes(full) || a.slave === full).map(({ i }) => i);
      const offKey = part.offset || part.roll ? `@${pi}` : '';
      const nodeKey = tracked.has(full) ? full : seq.length ? `s${seq.join('_')}${offKey}` : `static${offKey}`;
      names.push(o.name);
      let nd = nodes.get(nodeKey);
      if (!nd) nodes.set(nodeKey, (nd = { seq, prims: new Map(), objs: [], off, rot: [0, 0, Math.sin(roll / 2), Math.cos(roll / 2)] }));
      nd.objs.push(full);
      for (const g of triangulate(o, xfN)) {
        const m = await material(materials[g.mat] ?? { name: 'def', rgb: [0.7, 0.7, 0.7], emis: [0, 0, 0], trans: 0 }, g.two, o.texture, o.name);
        let p = nd.prims.get(m); if (!p) nd.prims.set(m, (p = { pos: [], nor: [], uv: [] }));
        for (const k of ['pos', 'nor', 'uv']) for (const v of g[k]) p[k].push(v);
        tris += g.pos.length / 9;
        for (let i = 0; i < g.pos.length; i += 3) {
          const x = g.pos[i] * cr - g.pos[i + 1] * sr + off[0], y = g.pos[i] * sr + g.pos[i + 1] * cr + off[1], z = g.pos[i + 2] + off[2];
          [x, y, z].forEach((v, a) => { if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; });
        }
      }
    }
  }
  // GLB yaz
  const rigNodes = []; let ni = 0;
  for (const [, nd] of nodes) {
    const mesh = doc.createMesh('m' + ni);
    for (const [m, g] of nd.prims) {
      const map = new Map(), P = [], Nn = [], T = [], I = [];
      for (let i = 0; i < g.pos.length / 3; i++) {
        const v = [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], g.nor[i * 3], g.nor[i * 3 + 1], g.nor[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]];
        const key = v.map((x) => Math.round(x * 2e4)).join(',');
        let j = map.get(key);
        if (j === undefined) { j = P.length / 3; map.set(key, j); P.push(v[0], v[1], v[2]); Nn.push(v[3], v[4], v[5]); T.push(v[6], v[7]); }
        I.push(j);
      }
      const acc = (a, t) => doc.createAccessor().setType(t).setArray(a).setBuffer(buf);
      mesh.addPrimitive(doc.createPrimitive().setMaterial(m).setIndices(acc(new Uint32Array(I), 'SCALAR')).setAttribute('POSITION', acc(new Float32Array(P), 'VEC3'))
        .setAttribute('NORMAL', acc(new Float32Array(Nn), 'VEC3')).setAttribute('TEXCOORD_0', acc(new Float32Array(T), 'VEC2')));
    }
    // meshopt nicemlemesi düğüm dönüşümünü değiştirdiği için dıştaki düğüm adlandırılır, mesh çocuk düğümdedir
    const outer = doc.createNode('n' + ni), inner = doc.createNode('g' + ni).setMesh(mesh); outer.addChild(inner);
    scene.addChild(outer);
    rigNodes.push({ node: 'n' + ni, seq: nd.seq, objs: nd.objs, off: nd.off, rot: nd.rot }); ni++;
  }
  await MeshoptEncoder.ready;
  await doc.transform(prune({ keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeTexcoord: 14 }));
  const glb = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).writeBinary(doc);
  fs.writeFileSync(path.join(dst, 'model.glb'), glb);
  const clean = anims.map(({ objs, ...a }) => a);
  fs.writeFileSync(path.join(dst, 'rig.json'), JSON.stringify({ anims: clean, nodes: rigNodes, min, max }));
  console.log(`[${id}] ${(tris / 1000).toFixed(1)}k üçgen, ${nodes.size} düğüm, ${matCache.size} malzeme, glb ${(glb.length / 1048576).toFixed(1)}MB, sınır ${min.map((v) => v.toFixed(2))} .. ${max.map((v) => v.toFixed(2))}`);
  if (process.env.VERBOSE) {
    console.log('  atlanan animasyon:', [...skipped].join(' ; '));
    for (const a of anims) if (a.prop) console.log(`  ${a.type} ${a.prop} f=${a.factor ?? ''} o=${a.offset ?? ''} t=${a.table ? JSON.stringify(a.table) : ''} ax=${a.axis.map((v) => v.toFixed(2))} :: ${a.objs.join(',')}`);
  }
}

const ids = process.argv.slice(2);
if (ids.length === 1) await build(ids[0]);
else await Promise.all((ids.length ? ids : Object.keys(AIRCRAFT)).map((id) => new Promise((ok, no) => {
  spawn(process.execPath, [import.meta.filename, id], { stdio: 'inherit' }).on('exit', (c) => (c ? no(new Error(id)) : ok()));
})));
