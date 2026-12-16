/* IronSplit – 3D-figuren för övningarna.
   Varje övning har ett startläge och ett slutläge i ledvinklar (EX längre ner). Vinklarna blandas jämnt i takt med
   appens rörelsecykel (fcycle i index.html), händer och fötter hålls kvar mot golv, bänk och stång, och redskapen byggs i 3D.
   Musklerna som jobbar lyser rött i takt med rörelsen: huvudmuskler fullt, hjälpmuskler svagare (M3D i index.html).
   Byggs till fig3d.min.js med: npm run build:fig3d */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {MeshSurfaceSampler} from 'three/addons/math/MeshSurfaceSampler.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

// Samma ordning som i tools/figure/build_mh.py (MUSCLES).
const MUSCLES = ['', 'chest', 'abs', 'back', 'traps', 'delt', 'rdelt', 'bi', 'tri', 'fore', 'quad', 'ham', 'glute', 'calf',
  'chestup', 'serratus', 'obl', 'lowback', 'rhomb', 'cuff', 'sdelt', 'brach', 'forex', 'adduct', 'abduct', 'hipflex', 'soleus', 'tibialis'];
const SECONDARY = .45;           // hjälpmusklerna lyser så här mycket av huvudmusklernas styrka
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), X = V(1, 0, 0), Z = V(0, 0, 1);

let renderer, scene, camera, toonGrad;
const act = new Float32Array(MUSCLES.length), uAct = {value: act};
// styrkelagret (o.mw2): en bestående färg per muskel under dagens glöd; uHot = glödens färg
const act2 = new Float32Array(MUSCLES.length), uAct2 = {value: act2}, uHot = {value: new THREE.Color(.92, .12, .07)}, uC2 = {value: new THREE.Color(.05, .78, .4)};
const models = {};               // 'man' | 'kvinna' -> {root, bones, rest, S}
let loading = null;

/* ── material: tecknad skuggning, kontur och muskelglöd ── */
function gradient() {
  const t = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 185, 185, 185, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
function toon(m) {
  const t = new THREE.MeshToonMaterial({color: m.color, map: m.map, gradientMap: toonGrad, side: m.side});
  if (m.map && (m.transparent || m.alphaTest)) t.alphaTest = .5;
  return t;
}
function muscleShader(mat, geo) {
  if (!geo.getAttribute('_muscle')) return;
  geo.setAttribute('aMuscle', geo.getAttribute('_muscle'));
  geo.setAttribute('aMw', geo.getAttribute('_mw'));
  geo.setAttribute('aFs', geo.getAttribute('_fs'));
  mat.onBeforeCompile = s => {
    s.uniforms.uAct = uAct; s.uniforms.uAct2 = uAct2; s.uniforms.uHot = uHot; s.uniforms.uC2 = uC2;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float aMuscle; attribute float aMw; attribute float aFs; uniform float uAct[${MUSCLES.length}]; uniform float uAct2[${MUSCLES.length}];
      varying float vA; varying float vB; varying float vMw; varying float vS;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vA = uAct[int(aMuscle + .5)]; vB = uAct2[int(aMuscle + .5)]; vMw = aMw; vS = aFs;
      transformed += objectNormal * vA * aMw * .004;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec3 uHot; uniform vec3 uC2; varying float vA; varying float vB; varying float vMw; varying float vS;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float k = vA * smoothstep(.02, .6, vMw), k2 = vB * smoothstep(.02, .6, vMw);
      float fib = .86 + .14 * smoothstep(-.7, .7, sin(vS));
      diffuseColor.rgb = mix(diffuseColor.rgb, uC2 * fib, k2 * .65);
      diffuseColor.rgb = mix(diffuseColor.rgb, uHot * fib, k * .7);
      diffuseColor.rgb *= 1. - .28 * vA * smoothstep(.0, .12, vMw) * (1. - smoothstep(.12, .3, vMw));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uHot * k * .4 + uC2 * k2 * .12;`);
  };
}
function outline(mesh) {
  const m = new THREE.MeshBasicMaterial({color: 0x1d2433, side: THREE.BackSide});
  m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <project_vertex>', 'transformed += normalize(objectNormal) * .0035;\n#include <project_vertex>'); };
  const o = new THREE.SkinnedMesh(mesh.geometry, m);
  o.bind(mesh.skeleton, mesh.bindMatrix);
  o.frustumCulled = false;
  return o;
}

/* ── laddning ── */
function setup() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, .05, 30);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c0d0, 1.6));
  const d = new THREE.DirectionalLight(0xffffff, 2.2); d.position.set(1.5, 3, 3); scene.add(d);
  toonGrad = gradient();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.MeshBasicMaterial({color: 0xdfe3ea}));
  floor.rotation.x = -Math.PI / 2; floor.name = 'floor'; scene.add(floor);
}
const BONE = n => n.replace(/^mixamorig:?/, '').replace(/[^A-Za-z0-9]/g, '');
function load(key) {
  if (models[key]) return Promise.resolve(models[key]);
  setup();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return loader.loadAsync(`models/${key}.glb`).then(g => {
    const root = g.scene, bones = {}, extra = [];
    root.traverse(o => {
      if (o.isBone) bones[BONE(o.name)] = o;
      if (o.isMesh) {
        o.material = toon(o.material);
        muscleShader(o.material, o.geometry);
        o.frustumCulled = false;
        if (o.isSkinnedMesh && !o.material.alphaTest) extra.push(o);
      }
    });
    for (const o of extra) o.parent.add(outline(o));
    root.updateMatrixWorld(true);
    const rest = {};
    for (const [n, b] of Object.entries(bones))
      rest[n] = {q: b.quaternion.clone(), wq: b.getWorldQuaternion(new THREE.Quaternion()), p: b.getWorldPosition(V())};
    const P = n => rest[n].p, dn = (a, b) => P(b).clone().sub(P(a)).normalize();
    // vilans riktningar och referenser för varje kroppsdel (modellen tittar mot +Z, vänster = +X)
    const ref = {};
    for (const s of ['Left', 'Right']) {
      const sg = s === 'Left' ? 1 : -1;
      const up = dn(s + 'Arm', s + 'ForeArm'), fo = dn(s + 'ForeArm', s + 'Hand'), hd = dn(s + 'Hand', s + 'HandMiddle1');
      const rad = P(s + 'HandIndex1').clone().sub(P(s + 'HandPinky1')).normalize();
      const upB = perp(fo, up), af = perp(upB, fo), palm = V().crossVectors(fo, rad).multiplyScalar(sg);
      const th = dn(s + 'UpLeg', s + 'Leg'), sn = dn(s + 'Leg', s + 'Foot'), ft = dn(s + 'Foot', s + 'ToeBase'), as = perp(Z, sn);
      ref[s] = {up, upB, fo, foR: perp(rad, fo), hd, hdR: perp(rad, hd), frRest: 90 - sg * sang(af, palm, fo),
        th, thB: perp(Z, th), sn, snB: as, ft, ftR: V().crossVectors(sn, as).normalize(), pf0: Math.atan2(ft.dot(sn), ft.dot(as)),
        la: P(s + 'Arm').distanceTo(P(s + 'ForeArm')), lf: P(s + 'ForeArm').distanceTo(P(s + 'Hand')),
        lt: P(s + 'UpLeg').distanceTo(P(s + 'Leg')), ls: P(s + 'Leg').distanceTo(P(s + 'Foot'))};
    }
    // huvudets topp sett från huvudleden i vila (tvillingens huvud är stort, utsnittet ska rymma det)
    const headUp = V(0, new THREE.Box3().setFromObject(root).max.y - P('Head').y, 0);
    const m = {root, bones, rest, ref, headUp, ankle: P('RightFoot').y, toe: P('RightToeBase').y};
    models[key] = m;
    return m;
  });
}

/* ── ställningar i 3D ──
   Varje övning (EX längst ner) har ett startläge A och ett slutläge B i ledvinklar (grader):
   p bäckenets lutning framåt (−90 = ryggläge, 90 = magläge), tf bålen böjd framåt, nf nacken, sh axlarna upp,
   a  = arm  [höjning, plan (0 fram, 90 ut, 180 bak), armbåge, underarm (90 handflata fram/upp, 0 tummen fram, −90 handflata bak/ner), rotation utåt, handled],
   l  = ben  [höjning, plan, knä, fot (+ häl upp), rotation utåt]; aL/aR och lL/lR för en sida.
   Vinklarna blandas jämnt mellan A och B, så att lemmarna behåller längd och rörelsen blir mjuk. */
const R = Math.PI / 180, DOWN = V(0, -1, 0);
function perp(v, d) { return v.clone().sub(d.clone().multiplyScalar(v.dot(d))).normalize(); }
function sang(a, b, ax) { return Math.atan2(V().crossVectors(a, b).dot(ax), a.dot(b)) / R; }   // vinkel a→b runt ax
const rot = (v, ax, deg) => v.clone().applyAxisAngle(ax.clone().normalize(), deg * R);
const qa = (deg, ax = X) => new THREE.Quaternion().setFromAxisAngle(ax, deg * R);
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
function frame(dir, ref, out) {
  let b = ref.clone().sub(dir.clone().multiplyScalar(ref.dot(dir)));
  if (b.lengthSq() < 1e-8) b = perp(Math.abs(dir.y) < .9 ? UP : Z, dir);
  b.normalize();
  return out.makeBasis(dir, b, V().crossVectors(dir, b));
}
function setQ(m, n, q) { const b = m.bones[n]; b.parent.getWorldQuaternion(_pq); b.quaternion.copy(_pq.invert().multiply(q)); b.updateMatrixWorld(true); }
// vrid benet så att vilans (riktning, referens) blir (d, r) i världen
function orient(m, n, d, r, rd, rr) {
  frame(rd, rr, _m1); frame(d, r, _m2);
  setQ(m, n, _q.setFromRotationMatrix(_m2.multiply(_m1.transpose())).multiply(m.rest[n].wq));
}
// lemmens riktning och böjriktning i kroppens ram
function limb(el, pl, sg) {
  const h = V(Math.sin(pl * R) * sg, 0, Math.cos(pl * R)), ax = V().crossVectors(DOWN, h).normalize();
  return {d: rot(DOWN, ax, el), b: rot(Z, ax, el)};
}
function arm(m, s, a, Q) {
  const [el = 0, pl = 0, ef = 0, fr = 0, hr = 0, wf = 0] = a, sg = s === 'Left' ? 1 : -1, rf = m.ref[s];
  const L = limb(el, pl, sg), d = L.d, b = rot(L.b, d, -sg * hr), c = Math.cos(ef * R), sn = Math.sin(ef * R);
  const f = d.clone().multiplyScalar(c).addScaledVector(b, sn), af = b.clone().multiplyScalar(c).addScaledVector(d, -sn);
  const palm = rot(af, f, sg * (90 - fr)), rad = V().crossVectors(palm, f).multiplyScalar(sg);
  // underarmen vrids halva vägen, handen resten: då vrids varken armbåge eller handled för mycket
  const radF = V().crossVectors(rot(af, f, sg * (90 - (rf.frRest + fr) / 2)), f).multiplyScalar(sg);
  const hd = f.clone().multiplyScalar(Math.cos(wf * R)).addScaledVector(palm, Math.sin(wf * R));
  const H = {d, b, f, palm, rad, radF, hd};
  for (const v of Object.values(H)) v.applyQuaternion(Q);
  orient(m, s + 'Arm', H.d, H.b, rf.up, rf.upB);
  orient(m, s + 'ForeArm', H.f, H.radF, rf.fo, rf.foR);
  orient(m, s + 'Hand', H.hd, H.rad, rf.hd, rf.hdR);
  return H;
}
function leg(m, s, l, Q, flat) {
  const [hf = 0, pl = 0, kf = 0, pf = 0, hr = 0] = l, sg = s === 'Left' ? 1 : -1, rf = m.ref[s];
  const L = limb(hf, pl, sg), t = L.d, b = rot(L.b, t, -sg * hr), c = Math.cos(kf * R), sn = Math.sin(kf * R);
  const sh = t.clone().multiplyScalar(c).addScaledVector(b, -sn), as = b.clone().multiplyScalar(c).addScaledVector(t, sn);
  for (const v of [t, b, sh, as]) v.applyQuaternion(Q);
  const a = rf.pf0 + pf * R;
  let ft, lat;
  if (flat) {   // foten plant mot golvet (med hälen lyft pf grader)
    let fw = as.clone().setY(0); if (fw.lengthSq() < 1e-3) fw = Z.clone().applyQuaternion(Q).setY(0); fw.normalize();
    ft = fw.clone().multiplyScalar(Math.cos(a)).addScaledVector(DOWN, Math.sin(a)); lat = V().crossVectors(DOWN, fw).normalize();
  } else { ft = as.clone().multiplyScalar(Math.cos(a)).addScaledVector(sh, Math.sin(a)); lat = V().crossVectors(sh, as).normalize(); }
  orient(m, s + 'UpLeg', t, b, rf.th, rf.thB);
  orient(m, s + 'Leg', sh, as, rf.sn, rf.snB);
  orient(m, s + 'Foot', ft, lat, rf.ft, rf.ftR);
}
function restPose(m) { for (const [n, b] of Object.entries(m.bones)) b.quaternion.copy(m.rest[n].q); }
const BASE = V(0, 1, 0);
function body(m, P, off) {
  restPose(m);
  const Qp = qa(P.yw || 0, UP).multiply(qa(P.p || 0)), tf = P.tf || 0, tb = P.tb || 0;
  const Qs = k => Qp.clone().multiply(qa(tf * k)).multiply(qa(tb * k, Z)), Qt = Qs(1);
  const h = m.bones.Hips;
  h.position.copy(h.parent.worldToLocal(BASE.clone().add(off)));
  setQ(m, 'Hips', Qp.clone().multiply(m.rest.Hips.wq));
  ['Spine', 'Spine1', 'Spine2'].forEach((n, i) => setQ(m, n, Qs((i + 1) / 3).multiply(m.rest[n].wq)));
  setQ(m, 'Neck', Qt.clone().multiply(qa((P.nf || 0) / 2)).multiply(m.rest.Neck.wq));
  setQ(m, 'Head', Qt.clone().multiply(qa(P.nf || 0)).multiply(m.rest.Head.wq));
  setQ(m, 'LeftShoulder', Qt.clone().multiply(qa(-(P.sh || 0), Z)).multiply(m.rest.LeftShoulder.wq));
  setQ(m, 'RightShoulder', Qt.clone().multiply(qa(P.sh || 0, Z)).multiply(m.rest.RightShoulder.wq));
  const H = {};
  for (const s of ['Left', 'Right']) {
    H[s] = arm(m, s, P['a' + s[0]], Qt);
    leg(m, s, P['l' + s[0]], Qp, P.fl === true || P.fl === s[0]);
  }
  m.root.updateMatrixWorld(true);
  return {Qp, Qt, H};
}
// Tvåbens-IK: handleden till target, armbågen åt samma håll som i ställningen.
function reach(m, s, target, H) {
  const rf = m.ref[s], a = rf.la, b = rf.lf;
  const sp = m.bones[s + 'Arm'].getWorldPosition(V()), el = m.bones[s + 'ForeArm'].getWorldPosition(V());
  const t = target.clone().sub(sp), d = Math.min(t.length(), (a + b) * .999), n = t.normalize();
  const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x));
  const E = sp.clone().addScaledVector(n, x).addScaledVector(perp(el.sub(sp), n), h);
  const d1 = E.clone().sub(sp).normalize(), f1 = sp.addScaledVector(n, d).sub(E).normalize();
  const bend = f1.clone().sub(d1.clone().multiplyScalar(f1.dot(d1)));
  orient(m, s + 'Arm', d1, bend.lengthSq() > 1e-4 ? bend : H.b, rf.up, rf.upB);
  orient(m, s + 'ForeArm', f1, H.radF, rf.fo, rf.foR);
  orient(m, s + 'Hand', H.hd, H.rad, rf.hd, rf.hdR);
}
// Knät pekar alltid åt samma håll som tårna (knäna faller inte inåt).
function legTo(m, s, target, footQ) {
  const rf = m.ref[s], a = rf.lt, b = rf.ls, r = m.rest;
  const toe = r[s + 'ToeBase'].p.clone().sub(r[s + 'Foot'].p).applyQuaternion(footQ.clone().multiply(r[s + 'Foot'].wq.clone().invert()));
  const hp = m.bones[s + 'UpLeg'].getWorldPosition(V()), kn = hp.clone().add(toe);
  const t = target.clone().sub(hp), d = Math.min(t.length(), (a + b) * .999), n = t.normalize();
  const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x));
  // knät på cirkeln runt höft–fot-linjen, i det lodräta planet längs foten (sett framifrån: knät rakt över tårna)
  const C = hp.clone().addScaledVector(n, x), u = perp(kn.sub(hp), n), w = V().crossVectors(n, u);
  const N = V().crossVectors(UP, toe.setY(0).normalize()), a1 = h * N.dot(u), b1 = h * N.dot(w), c1 = -N.dot(C.clone().sub(target)), R2 = Math.hypot(a1, b1);
  let th0 = 0;
  if (R2 > 1e-6 && Math.abs(c1) <= R2) { const f = Math.atan2(b1, a1), g = Math.acos(c1 / R2); th0 = Math.cos(f + g) > Math.cos(f - g) ? f + g : f - g; }
  const E = C.addScaledVector(u, h * Math.cos(th0)).addScaledVector(w, h * Math.sin(th0));
  const th = E.clone().sub(hp).normalize(), sh = hp.addScaledVector(n, d).sub(E).normalize();
  orient(m, s + 'UpLeg', th, perp(sh.clone().negate(), th), rf.th, rf.thB);
  orient(m, s + 'Leg', sh, perp(th, sh), rf.sn, rf.snB);
  setQ(m, s + 'Foot', footQ);
}
// Fingrarna sluter sig runt ett handtag.
const CURL = {1: .95, 2: 1.35, 3: .8};
function curl(m, s) {
  const i1 = m.bones[s + 'HandIndex1'].getWorldPosition(V()), p1 = m.bones[s + 'HandPinky1'].getWorldPosition(V());
  const ax = p1.sub(i1).normalize().multiplyScalar(s === 'Left' ? -1 : 1), wq = new THREE.Quaternion();
  for (const f of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) for (const j of [1, 2, 3]) {
    const b = m.bones[s + 'Hand' + f + j]; if (!b) continue;
    b.getWorldQuaternion(wq).premultiply(_q.setFromAxisAngle(ax, (f === 'Thumb' ? .35 : CURL[j])));
    setQ(m, s + 'Hand' + f + j, wq);
  }
}
// Greppet: mitt i handflatan; axeln tvärs över handen (pekfinger → lillfinger) som handtaget ligger längs.
function grip(m, s) {
  const B = n => m.bones[s + 'Hand' + n].getWorldPosition(V());
  const w = B(''), i1 = B('Index1'), p1 = B('Pinky1'), m1 = B('Middle1');
  const across = p1.clone().sub(i1).normalize(), along = m1.clone().sub(w).normalize();
  const palm = V().crossVectors(along, across).multiplyScalar(s === 'Left' ? 1 : -1);
  return {p: m1.clone().lerp(w, .2).addScaledVector(palm, .025), across, palm, w};
}

/* ── kontakt med golv, bänk och stång ── */
// ytan under en kroppsdel: [ben, avstånd ner till ytan]
const CP = {soles: m => [['LeftFoot', m.ankle], ['RightFoot', m.ankle], ['LeftToeBase', m.toe], ['RightToeBase', m.toe]],
  soleL: m => [['LeftFoot', m.ankle], ['LeftToeBase', m.toe]], soleR: m => [['RightFoot', m.ankle], ['RightToeBase', m.toe]],
  toes: m => [['LeftToeBase', m.toe], ['RightToeBase', m.toe]], knees: () => [['LeftLeg', .06], ['RightLeg', .06]],
  elbows: () => [['LeftForeArm', .045], ['RightForeArm', .045]], back: () => [['Spine1', .13], ['Spine2', .13], ['Hips', .11]],
  front: () => [['Spine2', .12], ['Hips', .12]], hips: () => [['Hips', .11]]};
const low = (m, list) => Math.min(...list.flatMap(k => CP[k](m)).map(([n, o]) => m.bones[n].getWorldPosition(V()).y - o));
const avg = (m, names) => names.reduce((s, n) => s.add(m.bones[n].getWorldPosition(V())), V()).divideScalar(names.length);

/* ── blandning av ställningar ── */
const ARM = [6, 90, 8, 0], LEG = [3, 90, 3, 0];
function norm(base, o, hint = {}) {
  const P = {...base, ...o};
  for (const [k, d] of [['a', ARM], ['l', LEG]]) for (const s of 'LR') {
    const h = hint[k + s] || hint[k];
    P[k + s] = o[k + s] || o[k] || base[k + s] || (h ? [d[0], h[1], d[2], d[3]] : d);
  }
  return P;
}
// slutläget kan ha fler värden än startläget (t.ex. armvridning): de som saknas i start räknas som 0
function mix(A, B, t) {
  const P = {};
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const b = B[k] ?? A[k], a = A[k] ?? (typeof b === 'number' ? 0 : b);   // saknas i startläget = 0 (neutralt)
    P[k] = typeof a === 'number' ? a + (b - a) * t : Array.isArray(a) ? Array.from({length: Math.max(a.length, b.length)}, (_, i) => { const v = a[i] ?? 0; return v + ((b[i] ?? v) - v) * t; }) : t < .5 ? a : b;
  }
  return P;
}
function walkPose(A, t) {
  const s = Math.sin(t * 2 * Math.PI), P = {...A};
  const k = v => 6 + 40 * Math.max(0, Math.sin(v * 2 * Math.PI - 1.4));
  P.lL = [22 * s, 4, k(t)]; P.lR = [-22 * s, 4, k(t + .5)];
  return P;
}

/* ── redskap ── */
const MAT = {};
function mat(c) { return MAT[c] || (MAT[c] = new THREE.MeshToonMaterial({color: c, gradientMap: toonGrad})); }
const STEEL = 0x8a93a3, PAD = 0x2f3644, IRON = 0x353a44, HANDLE = 0x596273, ROPE = 0x23272f, FRAME = 0x4a5263, PLATE = 0x2a2e36, PIN = 0xd23c2c, RUBBER = 0x1c1f25;
const box = c => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(c));
const cyl = (c, n = 16) => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, n), mat(c));
// stoppad dyna med rundade kanter i verkliga mått (skalas inte, så rundningen blir jämn)
const rbox = (w, h, d, c = PAD) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * .45), mat(c));
// lägg en låda eller cylinder mellan två punkter; w = bredd i sidled (X), d = tjocklek
function span(o, a, b, w, d) {
  const v = b.clone().sub(a), len = v.length() || 1e-3;
  o.position.copy(a).add(b).multiplyScalar(.5);
  o.quaternion.setFromUnitVectors(UP, v.divideScalar(len));
  o.scale.set(w, len, d ?? w);
}
// sexkantshantel: räfflat handtag, krage och gummihuvud
// lägg en del i verkliga mått mellan två punkter (längden längs Y)
function put(o, a, b) { o.position.copy(a).add(b).multiplyScalar(.5); o.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize()); }
function dumbbell() {
  const g = new THREE.Group(), bar = cyl(STEEL);
  bar.scale.set(.015, .3, .015); g.add(bar);
  for (const k of [-1, 1]) {
    const h = cyl(RUBBER, 6); h.scale.set(.058, .075, .058); h.position.y = k * .125; g.add(h);
    const c = cyl(STEEL); c.scale.set(.026, .012, .026); c.position.y = k * .082; g.add(c);
  }
  return g;
}
// skivstång: hylsor, krage och två skivor per sida (en stor, en mindre utanför)
function barbell(len, pr) {
  const g = new THREE.Group(), bar = cyl(STEEL);
  bar.scale.set(.013, len, .013); g.add(bar);
  for (const k of [-1, 1]) {
    const sl = cyl(STEEL); sl.scale.set(.025, .3 * len, .025); sl.position.y = k * .4 * len; g.add(sl);
    const col = cyl(HANDLE); col.scale.set(.04, .025, .04); col.position.y = k * .255 * len; g.add(col);
    const p = cyl(PLATE, 28); p.scale.set(pr, .045, pr); p.position.y = k * .3 * len; g.add(p);
    const rim = cyl(IRON, 28); rim.scale.set(pr * .55, .05, pr * .55); rim.position.y = k * .3 * len; g.add(rim);
    const p2 = cyl(PLATE, 24); p2.scale.set(pr * .7, .03, pr * .7); p2.position.y = k * (.3 * len + .042); g.add(p2);
  }
  return g;
}
// riktig kettlebell (models/gym); handtagets överkant i origo
function kettlebell() {
  const g = new THREE.Group(), k = K.gym('kettlebell', V());
  k.position.y = -.27; g.add(k);
  return g;
}
// Byggstenar. Fasta delar placeras en gång från startläget (c), rörliga uppdateras varje bildruta (L).
const pt = (x, y, z) => V(x, y, z);
const K = {
  // fasta
  // stoppad dyna på en stålram; ben med tvärgående fot ner till golvet
  pad: (a, b, w = .3, t = .07, legs = true) => {
    const g = new THREE.Group(), o = rbox(w, a.distanceTo(b), t); put(o, a, b); g.add(o);
    const fr = box(FRAME); span(fr, a.clone().lerp(b, .06), a.clone().lerp(b, .94), w * .55, t * .5); fr.position.y -= t * .55; g.add(fr);
    if (legs) for (const p of [a.clone().lerp(b, .12), a.clone().lerp(b, .88)]) if (p.y > .12) {
      const l = box(FRAME); span(l, p.clone().setY(p.y - t * .6), p.clone().setY(0), .045, .045); g.add(l);
      g.add(K.block(V(p.x, .015, p.z), [w + .12, .03, .06], FRAME));
    }
    return g;
  },
  // stolpe med fotplatta i golvet
  post: (p, h, r = .025) => { const g = new THREE.Group(), o = cyl(FRAME, 8); span(o, p.clone().setY(0), p.clone().setY(h), r * 1.4); g.add(o);
    g.add(K.block(V(p.x, .012, p.z), [r * 7, .024, r * 7], FRAME)); return g; },
  rail: (a, b, r = .02) => { const o = cyl(STEEL); span(o, a, b, r); return o; },
  block: (c, s, col = PAD) => { const o = col === PAD ? rbox(...s) : box(col); o.position.copy(c); if (col !== PAD) o.scale.set(...s); return o; },
  // vikttorn som i gymmet: ram med två stolpar, styrstänger, viktskivor med valsprint, trissa överst och skyddsplåt bak
  stack: (p, face = p.z > 0 ? -1 : 1) => {   // face: skyddsplåten på sidan bort från den som tränar
    const g = new THREE.Group(), H = 2.05, add = (o, x, y, z, s) => { o.position.set(p.x + x, y, p.z + z * face); if (s) o.scale.set(...s); g.add(o); return o; };
    add(box(FRAME), 0, .03, 0, [.66, .06, .5]);
    for (const x of [-.29, .29]) add(box(FRAME), x, H / 2, 0, [.07, H, .09]);
    add(box(FRAME), 0, H, 0, [.66, .09, .14]);
    add(box(IRON), 0, H / 2 + .1, -.13, [.5, H - .25, .02]);
    for (const x of [-.13, .13]) add(cyl(STEEL), x, H / 2, 0, [.009, H - .1, .009]);
    for (let i = 0; i < 16; i++) add(box(i % 2 ? PLATE : IRON), 0, .1 + i * .046, 0, [.34, .04, .17]);
    add(box(STEEL), 0, .1 + 16 * .046 + .01, 0, [.36, .03, .19]);
    add(cyl(STEEL), 0, .55, 0, [.008, .6, .008]);
    const pin = add(cyl(PIN), 0, .1 + 6 * .046, .1, [.012, .09, .012]); pin.rotation.x = Math.PI / 2;
    const wh = add(new THREE.Mesh(new THREE.TorusGeometry(.055, .014, 8, 20), mat(STEEL)), 0, H - .1, .05); wh.rotation.y = Math.PI / 2;
    return g;
  },
};
// rörliga: f(L) ger läget i bildrutan
const M = {
  dbs: (sides = 'LR') => [...sides].map(k => { const o = dumbbell(), s = k === 'L' ? 'Left' : 'Right'; return [o, L => { const g = L.g(s); o.position.copy(g.p); o.quaternion.setFromUnitVectors(UP, g.across); }]; }),
  // en hantel med båda händerna under övre viktskivan, hängande lodrätt
  db1: () => { const o = dumbbell(); return [[o, L => { o.position.copy(L.gm()).add(V(0, -.13, 0)); o.quaternion.identity(); }]]; },
  bb: (len = 1.6, pr = .2) => { const o = barbell(len, pr); return [[o, L => { o.position.copy(L.bar ? L.bar.c : L.gm()); o.quaternion.setFromUnitVectors(UP, L.bar ? L.bar.ax : L.ax()); }]]; },
  rod: (len = .6) => { const o = cyl(STEEL); return [[o, L => { const c = L.bar ? L.bar.c : L.gm(), ax = L.bar ? L.bar.ax : L.ax(); span(o, c.clone().addScaledVector(ax, -len / 2), c.clone().addScaledVector(ax, len / 2), .015); }]]; },
  rope: () => { const o = cyl(ROPE); return [[o, L => { const a = L.g('Left').p, b = L.g('Right').p; span(o, a, b, .016); }]]; },
  // handtag: gummigrepp med stålgavlar
  handles: (sides = 'LR') => [...sides].map(k => { const o = new THREE.Group(), gr = cyl(RUBBER), e = [cyl(STEEL), cyl(STEEL)], s = k === 'L' ? 'Left' : 'Right'; o.add(gr, ...e);
    return [o, L => { const g = L.g(s), a = g.p.clone().addScaledVector(g.across, -.07), b = g.p.clone().addScaledVector(g.across, .07);
      span(gr, a, b, .018); span(e[0], a.clone().addScaledVector(g.across, -.015), a, .024); span(e[1], b, b.clone().addScaledVector(g.across, .015), .024); }]; }),
  kb: () => { const o = kettlebell(); return [[o, L => { const x = L.ax(), f = L.p('RightHand').sub(L.p('RightForeArm')), y = perp(f.negate(), x);
    o.position.copy(L.gm()); o.quaternion.setFromRotationMatrix(_m1.makeBasis(x, y, V().crossVectors(x, y))); }]]; },
  // kabeln från en trissa (hjul i ett hus) till handtaget
  cable: (from, to) => { const o = cyl(ROPE), s = new THREE.Group(), w = new THREE.Mesh(new THREE.TorusGeometry(.04, .012, 8, 18), mat(STEEL)), hb = box(FRAME);
    hb.scale.set(.03, .11, .11); s.add(w, hb); s.position.copy(from);
    return [[o, L => span(o, from, to(L), .005)], [s, L => { const d = to(L).sub(from); s.rotation.y = Math.atan2(d.x, d.z) + Math.PI / 2; }]]; },
  lever: (piv, to, r = .02) => { const o = cyl(STEEL), hub = cyl(PAD); hub.position.copy(piv); hub.quaternion.setFromUnitVectors(UP, X); hub.scale.set(.04, .08, .04); return [[o, L => span(o, piv, to(L), r)], [hub, () => {}]]; },
  mpad: (a, b, w = .3, t = .07) => { let o; const g = new THREE.Group(); return [[g, L => { const A = a(L), B = b(L);
    if (!o) { o = rbox(w, A.distanceTo(B), t); g.add(o); } put(o, A, B); }]]; },
  roller: (at, len = .36, r = .05) => { const o = new THREE.Group(), f = cyl(PAD, 20), ax = cyl(STEEL); o.add(f, ax);
    return [[o, L => { const c = at(L); span(f, c.clone().setX(c.x - len / 2), c.clone().setX(c.x + len / 2), r); span(ax, c.clone().setX(c.x - len / 2 - .05), c.clone().setX(c.x + len / 2 + .05), .015); }]]; },
};

/* ── riktiga redskap: modeller i models/gym (CC BY, upphovspersonerna står i appens inställningar) ──
   s: skala till meter, ry: vridning (grader) så att den som tränar tittar mot +Z, mx: spegelvänd (vikttornet bort från kameran), cut: lådor [x0,y0,z0,x1,y1,z1] i meter
   (efter skala och vridning) där modellens rörliga delar tas bort, eftersom koden ritar dem i takt med figuren.
   mv: lådor (eller test p => bool) för en rörlig del, piv: dess vridpunkt. */
const GYM = {
  legcurl: {s: 1, mx: true, cut: [[-.6, .3, .42, 0, .8, .8]]},
  // Y-armen med handtagen: nära linjen från vridpunkten upp mot handtagen, men inte vikttornets båge
  latpull: {s: .0285, ry: 180, mv: [{piv: [.16, 1.58, .36], t: p => { const z = p.z - .36, y = p.y - 1.58, t = -z * .718 + y * .695;
    return p.y > 1.45 && t > -.06 && t < 1 && Math.abs(-z * .695 - y * .718) < .12 && (p.x > -.3 || p.y > 2); }}]},
  // släden ovanför skenorna
  legpress: {s: .85, ry: -90, mv: [{t: p => p.y > .5 + p.z && p.z > -.15 && p.z < .8}]},
  // armarna med armbågsdynorna, var och en runt sin lodräta axel
  chest: {s: 1, ry: -90, mv: [{piv: [-.025, 2.4, .4], t: p => p.y > .9 && p.y < 2.35 && p.x > -.03 && p.x < .55 && Math.abs(p.z - .4) < .15},
    {piv: [-.395, 2.4, .4], t: p => p.y > .9 && p.y < 2.35 && p.x < -.39 && p.x > -.95 && Math.abs(p.z - .4) < .15}]},
  pullupbar: {s: .0125}, romanchair: {s: .19, ry: -90},
  incline: {s: 1}, weightroom1: {s: 1.1}, kettlebell: {s: .6},
};
const gymSrc = {};
let gymBusy = 0;
function gymLoad(n) {
  if (gymSrc[n]) return gymSrc[n];
  gymBusy++;
  return gymSrc[n] = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`models/gym/${n}.glb`).then(g => {
    const G = GYM[n], o = g.scene, w = new THREE.Group();
    o.scale.set(G.mx ? -G.s : G.s, G.s, G.s); o.rotation.y = (G.ry || 0) * R; w.add(o); w.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(V());
    o.position.set(-c.x, -b.min.y, -c.z); w.updateMatrixWorld(true);
    const bx = l => (l || []).map(a => new THREE.Box3(V(a[0], a[1], a[2]), V(a[3], a[4], a[5])));
    const cut = bx(G.cut), meshes = [];
    o.traverse(x => { if (x.isMesh) meshes.push(x); });
    // rörliga delar: trianglarna där t(p) är sant flyttas till gruppen 'mv0', 'mv1' … med origo i vridpunkten piv
    const parts = (G.mv || []).map((d, i) => { const g = new THREE.Group(); g.name = 'mv' + i; if (d.piv) g.position.set(...d.piv); return {g, t: [{containsPoint: d.t}]}; });
    for (const x of meshes) {
      x.material = toon(x.material); if (G.mx) x.material.side = THREE.DoubleSide;
      x.geometry = x.geometry.clone();
      for (const {g, t} of parts) {
        const y = new THREE.Mesh(x.geometry.clone(), x.material);
        y.matrix.copy(x.matrixWorld).premultiply(new THREE.Matrix4().makeTranslation(-g.position.x, -g.position.y, -g.position.z));
        y.matrix.decompose(y.position, y.quaternion, y.scale);
        keepTris(y, t, true, x.matrixWorld); if (y.geometry.index.count) g.add(y);
        keepTris(x, t, false);
      }
      if (cut.length) keepTris(x, cut, false);
    }
    for (const {g} of parts) w.add(g);
    return w;
  }).finally(() => { gymBusy--; });
}
// behåller trianglarna vars mittpunkt ligger i (inside) eller utanför lådorna, mätt i världens mått (m)
function keepTris(mesh, boxes, inside, m = mesh.matrixWorld) {
  const g = mesh.geometry;
  const pos = g.getAttribute('position'), idx = g.index ? g.index.array : [...Array(pos.count).keys()], keep = [];
  const a = V(), b = V(), d = V();
  for (let i = 0; i < idx.length; i += 3) {
    a.fromBufferAttribute(pos, idx[i]).applyMatrix4(m); b.fromBufferAttribute(pos, idx[i + 1]).applyMatrix4(m); d.fromBufferAttribute(pos, idx[i + 2]).applyMatrix4(m);
    const c = a.add(b).add(d).multiplyScalar(1 / 3);
    if (boxes.some(x => x.containsPoint(c)) === inside) keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
}
// lägsta punkten på en del längs riktningen d (världens mått)
function minAlong(o, d) {
  let lo = Infinity; const v = V(); o.updateMatrixWorld(true);
  o.traverse(x => { if (!x.isMesh) return; const p = x.geometry.getAttribute('position'), ix = x.geometry.index.array;
    for (let i = 0; i < ix.length; i++) lo = Math.min(lo, v.fromBufferAttribute(p, ix[i]).applyMatrix4(x.matrixWorld).dot(d)); });
  return lo;
}
// redskapet står på golvet; punkten (x, z) i modellen hamnar rakt under p. Det visas när modellen har laddats.
K.gym = (n, p, x = 0, z = 0) => {
  const g = new THREE.Group(); g.position.set(p.x - x, 0, p.z - z);
  gymLoad(n).then(src => g.add(src.clone()));
  return g;
};
// samma, med en rörlig del (GYM[n].mv) som f(L, mv) flyttar eller vrider varje bildruta
M.gym = (n, p, x, z, f) => {
  const g = K.gym(n, p, x, z), base = [];
  return [[g, L => { const ms = (GYM[n].mv || []).map((_, i) => g.getObjectByName('mv' + i)); if (!ms[0]) return;
    ms.forEach((m, i) => { if (!base[i]) base[i] = [m.position.clone(), m.quaternion.clone()]; m.position.copy(base[i][0]); m.quaternion.copy(base[i][1]); });
    f(L, ...ms); }]];
};

/* ── övningarna ── */
// Hjälp för redskapens lägen i startläget: c.A(ben), c.B(ben), c.t(ben, x, y, z) i bålens ram, c.g(sida) greppet.
const SIT = {p: -5, l: [85, 8, 90], fl: true};
const LIE = {p: -90, l: [18, 180, 85], fl: true};
// vridpunkt för en hävarm: lika långt från greppet i start- och slutläget, åt framåt-uppåt-hållet
function arcPiv(a, b, r, back) {
  const m = avg2(a, b), d = b.clone().sub(a); let n = V(0, -d.z, d.y).normalize(); if ((n.z + n.y < 0) !== !!back) n.negate();
  r = Math.max(r, d.length() * .8); return m.addScaledVector(n, Math.sqrt(r * r - d.lengthSq() / 4));
}
// samma sak för armar som svänger i sidled (vridpunkt på en lodrät axel, en bit ovanför händerna)
function arcPivH(a, b, r, up) {
  const m = avg2(a, b), d = b.clone().sub(a); d.y = 0; const n = V(d.z, 0, -d.x).normalize(); if (n.x * m.x > 0) n.negate();
  r = Math.max(r, d.length() * .6); return m.addScaledVector(n, Math.sqrt(r * r - d.lengthSq() / 4)).setY(m.y + up);
}
const seat = (c, w = .36) => K.pad(c.t('Hips', 0, -.12, -.02).setX(0).add(V(0, 0, -.2)), c.t('Hips', 0, -.12, -.02).setX(0).add(V(0, 0, .2)), w, .08);
// ryggstöd med en stålbalk ner till sätets ram
const back = (c, top = 'Neck', w = .36) => { const a = c.t('Hips', 0, .02, -.14).setX(0), b = c.t(top, 0, .02, -.14).setX(0), g = K.pad(a, b, w, .08, false), r = box(FRAME);
  span(r, a.clone().lerp(b, .6).add(V(0, 0, -.06)), a.clone().setY(Math.max(.05, a.y - .25)).add(V(0, 0, -.06)), .05, .05); g.add(r); return g; };
const mid = (L, a, b, k = .5) => L.p(a).lerp(L.p(b), k);
// flat bänk framför ett halvrack (huvudet mot racket)
const rackBench = c => K.gym('weightroom1', c.A('Hips'), .02, .5);
// pressmaskin: vikttorn bakom, två hävarmar från vridpunkter som sitter i en ram (tvärbalk, balk till tornet, stolpar till golvet)
function pressArms(c, behind) {
  const st = c.t('Hips', 0, 0, behind), piv = ['Left', 'Right'].map(s => arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), .75));
  const out = piv.map(p => p.clone().setX(p.x + Math.sign(p.x || 1) * .07)), mid = avg2(piv[0], piv[1]);
  const beam = mid.y > c.A('Head').y ? [K.rail(mid, V(st.x, mid.y, st.z), .03)] : []; // balken till tornet bara när den går över huvudet
  return [K.stack(st), K.rail(out[0], out[1], .028), ...beam, ...out.map(p => K.post(p, p.y, .028)),
    ...M.handles(), ...['Left', 'Right'].flatMap((s, i) => M.lever(piv[i], L => L.g(s).p, .03))];
}
const EX = {
  'Machine Chest Press': {at: 'seat', A: {...SIT, a: [70, 105, 100, 0, 20]}, B: {a: [88, 18, 5, 0]}, gr: 'LR',
    pr: c => [seat(c), back(c), ...pressArms(c, -.65)]},
  'Incline Chest Press Machine': {at: 'seat', A: {p: -30, l: [60, 8, 90], fl: true, a: [68, 100, 100, 0, 20]}, B: {a: [92, 18, 5, 0]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), ...pressArms(c, -.7)]},
  'Pec Deck': {at: 'seat', cam: 25, A: {...SIT, a: [86, 100, 88, 0, 88]}, B: {a: [86, 22, 88, 0, 5]}, gr: 'LR',
    pr: c => pecDeck(c)},
  'Cable Crossover': {at: 'stand', cam: 25, A: {p: 12, lR: [20, 8, 14], lL: [14, 172, 6], fl: true, a: [100, 95, 25, -40]}, B: {a: [48, 20, 18, -10]}, gr: 'LR',
    pr: c => [...M.handles(), ...[1, -1].flatMap(x => [K.post(V(x, 0, c.g('Left').p.z), 2.25, .035), ...M.cable(V(x * .96, 2.1, c.g('Left').p.z), L => L.g(x > 0 ? 'Left' : 'Right').p)])]},
  'Dumbbell Bench Press': {at: 'fix', y: .62, cam: -75, A: {...LIE, a: [50, 100, 100, -90]}, B: {a: [90, 10, 2, -90]}, gr: 'LR', pr: c => [rackBench(c), ...M.dbs()]},
  'Barbell Bench Press': {at: 'fix', y: .62, cam: -40, bar: .82, barSh: 1.9, A: {...LIE, a: [50, 100, 100, -90]}, B: {a: [90, 14, 2, -90]}, gr: 'LR',
    pr: c => [rackBench(c), ...M.bb()]},
  'Incline Dumbbell Press': {at: 'seat', cam: -70, A: {p: -50, l: [42, 8, 92], fl: true, a: [72, 105, 90, -90]}, B: {a: [92, 10, 2, -90]}, gr: 'LR',
    pr: c => [K.gym('incline', c.A('Hips'), 0, .22), ...M.dbs()]},
  'Dumbbell Fly': {at: 'fix', y: .62, cam: -70, A: {...LIE, a: [88, 98, 22, 0]}, B: {a: [90, 8, 15, 0]}, gr: 'LR', pr: c => [rackBench(c), ...M.dbs()]},
  'Push-Up': {at: 'floor', fc: ['toes'], anc: ['LeftToeBase', 'RightToeBase'], hold: 'floor', hand: 'flat', cam: -75,
    A: {p: 80, l: [-20, 0, 0, 0], a: [40, 140, 95, -90]}, B: {p: 68, a: [66, 8, 0, -90]}, pr: () => []},
  'Lat Pulldown': {at: 'seat', bar: .95, cam: -130, A: {p: -12, l: [80, 10, 95], fl: true, a: [168, 45, 12, -90], sh: 12}, B: {a: [45, 118, 125, -90], sh: 0}, gr: 'LR',
    pr: c => latArm(c)},
  'Close-Grip Lat Pulldown': {at: 'seat', bar: .16, A: {p: -12, l: [80, 10, 95], fl: true, a: [170, 15, 6, 0], sh: 12}, B: {a: [38, 15, 122, 0], sh: 0}, gr: 'LR',
    // viktmagasinet står framför, med en balk upp till trissan ovanför huvudet
    pr: c => [seat(c), K.stack(V(0, 0, c.bar.c.z + .55)), K.block(V(0, c.bar.c.y + .6, c.bar.c.z + .28), [.08, .08, .62], IRON), K.block(c.t('LeftLeg', 0, .14, -.06).setX(0), [.4, .1, .1]), ...M.rod(.22), ...M.cable(c.bar.c.clone().add(V(0, .6, 0)), L => L.bar.c)]},
  'Assisted Pull-Up': {at: 'hang', bar: .9, cam: -70, A: {a: [172, 42, 4, -90], l: [2, 8, 90], fl: false}, B: {a: [62, 118, 132, -90], p: -6}, gr: 'LR',
    pr: c => [K.gym('pullupbar', c.bar.c, 0, .085), ...M.mpad(L => mid(L, 'LeftLeg', 'RightLeg').add(V(.2, -.08, -.05)), L => mid(L, 'LeftLeg', 'RightLeg').add(V(-.2, -.08, -.05)), .3, .07)]},
  'Pull-Up': {at: 'hang', bar: .9, cam: -70, A: {a: [172, 42, 4, -90], l: [4, 8, 28], fl: false}, B: {a: [62, 118, 132, -90], p: -6, l: [10, 8, 40]}, gr: 'LR', pr: c => [K.gym('pullupbar', c.bar.c, 0, .085)]},
  'Seated Cable Row': {at: 'seat', y: .5, bar: .14, A: {p: 15, l: [112, 8, 22], fl: false, a: [104, 6, 6, 0]}, B: {p: -6, l: [92, 8, 22], a: [45, 178, 125, 0]}, gr: 'LR',
    pr: c => [K.pad(c.t('Hips', 0, -.12, 0).setX(0).add(V(0, 0, -.25)), c.t('Hips', 0, -.12, 0).setX(0).add(V(0, 0, .25)), .34, .08),
      ...((f, h) => [K.block(f.clone().add(V(0, .02, .12)), [.5, .36, .05], FRAME), K.block(V(0, .04, (h.z + f.z) / 2 + .2), [.12, .08, f.z - h.z + .9], FRAME), K.stack(V(0, 0, f.z + .62))])(avg2(c.A('LeftFoot'), c.A('RightFoot')), c.A('Hips')),
      ...M.rod(.2), ...M.cable(avg2(c.A('LeftFoot'), c.A('RightFoot')).add(V(0, -.05, .2)), L => L.bar.c)]},
  'High Row Machine': {at: 'seat', A: {...SIT, a: [148, 25, 10, 0]}, B: {a: [38, 150, 112, 0]}, gr: 'LR',
    pr: c => [seat(c), K.block(V(0, c.A('Spine2').y, c.A('Spine2').z + .42), [.34, .45, .08]), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), 1.05), L => L.g(s).p, .028)), ...((p, w) => [-1, 1].map(k => K.block(V(k * w, p.y / 2, p.z + .04), [.08, p.y, .08], IRON)).concat(K.block(V(0, p.y, p.z), [w * 2 + .08, .07, .07], IRON)))(arcPiv(c.A('LeftHand'), c.B('LeftHand'), 1.05), Math.abs(c.A('LeftHand').x) + .12)]},
  'Seated Machine Row': {at: 'seat', A: {...SIT, a: [94, 8, 6, 0]}, B: {a: [45, 175, 135, 0]}, gr: 'LR',
    pr: c => [seat(c), K.block(V(0, c.A('Spine2').y, c.A('Spine2').z + .42), [.34, .45, .08]), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), .75, true), L => L.g(s).p, .026))]},
  'Straight-Arm Pulldown': {at: 'stand', bar: .55, A: {p: 22, l: [24, 8, 12], fl: true, a: [132, 10, 8, -90]}, B: {a: [18, 8, 5, -90]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.bar.c.z + .45)), ...M.rod(.7), ...M.cable(V(0, 2.05, c.bar.c.z + .3), L => L.bar.c)]},
  'One-Arm Dumbbell Row': {at: 'floor', fc: ['soleR'], anc: ['Hips'], cam: -60, holdL: true,
    A: {p: 78, lL: [78, 6, 92, 20], lR: [62, 10, 14], fl: 'R', aL: [78, 12, 0, -90], aR: [78, 8, 5, 0]}, B: {aR: [45, 178, 95, 0]}, gr: 'R',
    pr: c => [K.pad(c.A('LeftLeg').add(V(-.05, -.1, -.1)), c.A('LeftHand').add(V(-.05, -.08, .1)).setY(c.A('LeftLeg').y - .1), .3, .08), ...M.dbs('R')]},
  'Barbell Row': {bal: true, at: 'stand', bar: .55, A: {p: 50, tf: 5, l: [62, 10, 34], fl: true, a: [55, 10, 5, -90]}, B: {a: [42, 178, 112, -90]}, gr: 'LR', pr: () => M.bb()},
  'Machine Shoulder Press': {at: 'seat', A: {...SIT, a: [85, 78, 105, 0, 92]}, B: {a: [165, 72, 10, 0, 40]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), K.stack(c.t('Hips', 0, 0, -.65)), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), .7, true), L => L.g(s).p, .026))]},
  'Dumbbell Shoulder Press': {at: 'seat', A: {...SIT, a: [82, 88, 102, -90, 90]}, B: {a: [168, 80, 8, -90, 55]}, gr: 'LR', pr: c => [seat(c), back(c, 'Head'), ...M.dbs()]},
  'Cable Lateral Raise': {at: 'stand', cam: 25, A: {fl: true, aR: [18, -15, 12, 0], aL: [35, 70, 70, 0]}, B: {aR: [86, 90, 15, -10]}, gr: 'R',
    pr: c => [K.post(V(.62, 0, 0), 2.1, .035), ...M.handles('R'), ...M.cable(V(.6, .15, 0), L => L.g('Right').p)]},
  // hävarmarna vrider sig runt axelleden; dynorna ligger mot armbågens utsida
  'Machine Lateral Raise': {at: 'seat', cam: 25, A: {...SIT, a: [10, 90, 92, 0]}, B: {a: [86, 90, 92, 0]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(c.A(s + 'Arm').add(V(s === 'Left' ? .07 : -.07, .02, -.06)), L => L.p(s + 'ForeArm').add(V(s === 'Left' ? .06 : -.06, 0, 0)), .03)), ...['Left', 'Right'].flatMap(s => M.mpad(L => L.p(s + 'ForeArm').add(V(s === 'Left' ? .05 : -.05, 0, -.08)), L => L.p(s + 'ForeArm').add(V(s === 'Left' ? .05 : -.05, 0, .08)), .09, .09))]},
  'Dumbbell Lateral Raise': {at: 'stand', cam: 25, A: {fl: true, a: [12, 90, 12, 0]}, B: {a: [86, 90, 15, -15]}, gr: 'LR', pr: () => M.dbs()},
  // trissan i pannhöjd, repet dras mot ansiktet med armbågarna högt och händerna ut bredvid öronen
  'Face Pull': {at: 'stand', A: {fl: true, p: -4, lR: [14, 8, 8], lL: [10, 176, 4], a: [112, 14, 8, -10]}, B: {a: [90, 95, 120, -10, 80]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.gm.z + 1.05)), ...M.rope(), ...M.cable(V(0, c.A('Head').y + .08, c.gm.z + .9), L => L.gm())]},
  'Reverse Pec Deck': {at: 'seat', cam: -140, A: {...SIT, a: [88, 12, 10, -90]}, B: {a: [88, 105, 10, -90]}, gr: 'LR',
    // bröstet mot dynan framför, armarna svänger bakåt runt en lodrät axel ovanför axeln
    pr: c => [seat(c), K.block(V(0, c.A('Spine2').y, c.A('Spine2').z + .42), [.34, .5, .08]), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPivH(c.A(s + 'Hand'), c.B(s + 'Hand'), .5, .3), L => L.g(s).p, .026))]},
  'Bent-Over Reverse Fly': {bal: true, at: 'stand', cam: 30, A: {p: 55, l: [67, 10, 46], fl: true, a: [55, 0, 15, 0]}, B: {a: [88, 95, 15, 0]}, gr: 'LR', pr: () => M.dbs()},
  // tvillingen på startsidan: står avslappnat och andas
  'Twin': {at: 'stand', cam: -20, noFloor: true, A: {fl: true, a: [7, 90, 14, 0]}, B: {sh: 6, a: [10, 90, 18, 0], nf: -4}, pr: () => []},
  // segerpose när passet är klart: armarna upp i ett V
  'Victory': {at: 'stand', cam: -20, noFloor: true, A: {fl: true, a: [118, 80, 22, 0]}, B: {a: [155, 75, 25, 0]}, pr: () => []},
  // tvillingens små stunder på Idag: vinkar hej, tar en tugga, spänner musklerna när man trycker på den
  'Wave': {at: 'stand', cam: -20, noFloor: true, A: {fl: true, a: [7, 90, 14, 0], aR: [105, 75, 40, 90], nf: -4}, B: {aR: [105, 75, 85, 90]}, pr: () => []},
  'Eat': {at: 'stand', cam: -20, noFloor: true, A: {fl: true, a: [7, 90, 14, 0], aR: [35, 15, 95, 0]}, B: {aR: [55, 10, 150, 0], nf: 6}, pr: () => []},
  'Flex': {at: 'stand', cam: -20, noFloor: true, A: {fl: true, a: [82, 95, 75, 90, 85], sh: 4}, B: {a: [92, 95, 112, 90, 90], sh: 8}, pr: () => []},
  'Dumbbell Shrug': {at: 'stand', cam: 25, A: {fl: true, a: [5, 90, 3, 0]}, B: {sh: 30}, gr: 'LR', pr: () => M.dbs()},
  'Cable Shrug': {at: 'stand', cam: -55, A: {fl: true, a: [5, 90, 3, 0]}, B: {sh: 30}, gr: 'LR',
    // kabeltorn framför, kablarna går från den nedre trissan upp till händerna
    pr: c => [K.stack(V(0, 0, .55)), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.cable(V(c.g(s).p.x * .5, .12, .42), L => L.g(s).p))]},
  'Barbell Shrug': {at: 'stand', cam: 25, bar: .5, A: {fl: true, a: [8, 15, 3, -90]}, B: {sh: 30}, gr: 'LR', pr: () => M.bb()},
  'Dumbbell Biceps Curl': {at: 'stand', A: {fl: true, a: [4, 18, 6, 90]}, B: {a: [14, 10, 140, 90]}, gr: 'LR', pr: () => M.dbs()},
  'Hammer Curl': {at: 'stand', A: {fl: true, a: [4, 18, 6, 0]}, B: {a: [14, 10, 138, 0]}, gr: 'LR', pr: () => M.dbs()},
  'Cable Biceps Curl': {at: 'stand', bar: .42, A: {fl: true, a: [6, 12, 8, 90]}, B: {a: [14, 8, 135, 90]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.bar.c.z + .55)), ...M.rod(.5), ...M.cable(V(0, .1, c.bar.c.z + .45), L => L.bar.c)]},
  'EZ-Bar Curl': {at: 'stand', bar: .44, A: {fl: true, a: [5, 12, 6, 65]}, B: {a: [14, 8, 135, 65]}, gr: 'LR', pr: () => M.bb(1.25, .15)},
  'Incline Dumbbell Curl': {at: 'seat', cam: -70, A: {p: -40, l: [50, 8, 90], fl: true, a: [40, 178, 5, 90]}, B: {a: [40, 178, 135, 90]}, gr: 'LR',
    pr: c => [K.gym('incline', c.A('Hips'), 0, .22), ...M.dbs()]},
  'Preacher Curl Machine': {at: 'seat', bar: .42, cam: -50, A: {p: 20, l: [100, 8, 90], fl: true, a: [74, 12, 22, 90]}, B: {a: [74, 12, 120, 90]}, gr: 'LR',
    pr: c => preacherPad(c).concat([seat(c), K.block(V(0, .03, c.A('Hips').z + .2), [.1, .06, .6], FRAME),
      ...M.rod(.5), ...['Left', 'Right'].flatMap(s => M.lever(c.A(s + 'ForeArm').add(V(s === 'Left' ? .1 : -.1, -.02, 0)), L => L.g(s).p.add(V(s === 'Left' ? .1 : -.1, 0, 0))))])},
  'Cable Triceps Pushdown': {at: 'stand', bar: .26, A: {fl: true, p: 8, l: [8, 8, 8], a: [14, 5, 105, -90]}, B: {a: [10, 5, 5, -90]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.bar.c.z + .35)), ...M.rod(.32), ...M.cable(V(0, 2.1, c.bar.c.z + .1), L => L.bar.c)]},
  'Overhead Cable Triceps Extension': {at: 'stand', A: {fl: true, p: 25, lR: [30, 8, 15], lL: [12, 176, 10], a: [162, 12, 135, 0]}, B: {a: [160, 12, 8, 0]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.gm.z - 1)), ...M.rope(), ...M.cable(V(0, c.gm.y, c.gm.z - .85), L => L.gm())]},
  'Overhead Dumbbell Extension': {at: 'seat', A: {...SIT, a: [170, 6, 145, 0, -18]}, B: {a: [172, 6, 8, 0, -18]}, gr: 'LR', pr: c => [seat(c), back(c, 'Spine2'), ...M.db1()]},
  'Triceps Dip Machine': {at: 'seat', A: {...SIT, a: [60, 176, 125, 0]}, B: {a: [8, 172, 5, 0]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), .35, true).setZ(c.A('Hips').z - .05), L => L.g(s).p, .026))]},
  'Bench Dip': {at: 'hang', hy: .5, hand: 'flat', cam: -75, A: {p: 0, l: [62, 8, 0, 0], fl: false, a: [18, 178, 5, -90]}, B: {a: [58, 178, 95, -90], l: [72, 8, 0, 0]},
    pr: c => [K.pad(c.A('LeftHand').setX(0).add(V(0, -.07, -.48)), c.A('LeftHand').setX(0).add(V(0, -.07, -.06)), .5, .08)]},
  'Dumbbell Skull Crusher': {at: 'fix', y: .62, cam: -75, A: {...LIE, a: [98, 6, 5, 0]}, B: {a: [102, 6, 125, 0]}, gr: 'LR', pr: c => [rackBench(c), ...M.dbs()]},
  'Dumbbell Wrist Curl': {at: 'seat', y: .58, A: {p: 25, l: [115, 10, 92], fl: true, a: [38, 8, 78, 90, 0, -45]}, B: {a: [38, 8, 78, 90, 0, 50]}, gr: 'LR', pr: c => [seat(c), ...M.dbs()]},
  'Reverse Wrist Curl': {at: 'seat', y: .58, A: {p: 25, l: [115, 10, 92], fl: true, a: [38, 8, 78, -90, 0, 50]}, B: {a: [38, 8, 78, -90, 0, -40]}, gr: 'LR', pr: c => [seat(c), ...M.dbs()]},
  'Cable Crunch': {at: 'floor', fc: ['knees', 'toes'], anc: ['LeftLeg', 'RightLeg'], A: {p: 20, l: [20, 8, 92, 30], a: [152, 15, 148, 0], nf: 10}, B: {p: 40, tf: 55, l: [40, 8, 92, 30], nf: 25}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.gm.z + 1.25)), ...M.rope(), ...M.cable(V(0, 2.05, c.gm.z + 1.05), L => L.gm())]},
  'Ab Machine': {at: 'seat', A: {...SIT, a: [138, 22, 150, 0]}, B: {p: 5, tf: 38, l: [95, 8, 90], nf: 15}, gr: 'LR',
    pr: c => [seat(c), ...M.handles(), ...['Left', 'Right'].flatMap(s => M.lever(arcPiv(c.A(s + 'Hand'), c.B(s + 'Hand'), .55, true).setX(s === 'Left' ? .26 : -.26), L => L.g(s).p, .026))]},
  'Hanging Knee Raise': {at: 'hang', bar: .9, cam: -70, A: {a: [174, 40, 3, -90], l: [2, 8, 5], fl: false}, B: {p: -12, l: [100, 8, 100]}, gr: 'LR', pr: c => [K.gym('pullupbar', c.bar.c, 0, .085)]},
  'Plank': {at: 'floor', fc: ['elbows', 'toes'], anc: ['LeftForeArm', 'RightForeArm', 'LeftToeBase', 'RightToeBase'], cam: -75,
    A: {p: 82, l: [-20, 0, 0, 0], a: [82, 10, 90, 0]}, pr: () => []},
  'Crunch': {at: 'floor', fc: ['back'], anc: ['Hips'], cam: -75, A: {p: -90, l: [55, 8, 105], fl: true, nf: 12, a: [150, 70, 150, 0, 90]}, B: {tf: 32, nf: 25}, pr: () => []},
  'Leg Press': {at: 'seat', y: .3, cam: -80, A: {p: -45, l: [137, 6, 92, 0], a: [25, 70, 30, 0]}, B: {l: [94, 6, 8, 0]}, gr: 'LR',
    pr: c => legPress(c)},
  'Hack Squat Machine': {at: 'stand', A: {p: -18, l: [-5, 12, 5], fl: true, a: [40, 65, 130, 0]}, B: {l: [80, 15, 115]}, gr: 'LR',
    pr: c => [...M.mpad(L => L.t('Hips', 0, -.05, -.15), L => L.t('Head', 0, .05, -.15), .38, .08),
      ...['Left', 'Right'].flatMap(s => M.mpad(L => L.t(s + 'Arm', 0, .07, -.1), L => L.t(s + 'Arm', 0, .07, .08), .11, .08)),
      ...[.28, -.28].flatMap(x => { const a = c.t('Hips', 0, -.5, -.25).setX(x), b = c.t('Head', 0, .4, -.25).setX(x); return [K.rail(a, b, .03), K.post(b, b.y, .03)]; }),
      K.block(avg2(c.A('LeftFoot'), c.A('RightFoot')).setY(.04).add(V(0, 0, .05)), [.75, .06, .5], FRAME), K.block(V(0, .03, c.A('Hips').z - .3), [.8, .06, .12], FRAME),
      ...M.handles()]},
  'Leg Extension': {at: 'seat', A: {p: -10, l: [80, 8, 90, 0], a: [25, 40, 30, 0]}, B: {l: [80, 8, 5, 0]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), ...M.roller(L => shinPad(L, 1)), ...[.24, -.24].flatMap(x => M.lever(mid2(c.A('LeftLeg'), c.A('RightLeg')).setX(x), L => shinPad(L, 1).setX(x)))]},
  'Smith Machine Squat': {at: 'stand', barBack: true, A: {fl: true, l: [3, 15, 3], a: [60, 120, 120, -90]}, B: {p: 42, l: [130, 18, 122]}, gr: 'LR',
    pr: c => [...M.bb(), ...[.62, -.62].map(x => K.post(V(x, 0, c.bar.c.z), 2.3, .03))]},
  'Barbell Squat': {bal: true, at: 'stand', barBack: true, A: {fl: true, l: [3, 15, 3], a: [60, 120, 120, -90]}, B: {p: 42, l: [130, 18, 122]}, gr: 'LR', pr: () => M.bb()},
  'Goblet Squat': {bal: true, at: 'stand', A: {fl: true, l: [3, 18, 3], a: [28, 30, 150, 0, -15]}, B: {p: 25, l: [122, 22, 125]}, gr: 'LR', pr: () => M.db1()},
  'Bulgarian Split Squat': {at: 'floor', fc: ['soleR'], anc: ['RightFoot'], A: {p: 10, lR: [25, 8, 10], lL: [22, 180, 95, 40], fl: 'R', a: [10, 15, 3, 0]},
    B: {p: 20, lR: [104, 8, 106], lL: [5, 180, 118, 40], a: [20, 15, 3, 0]}, gr: 'LR',
    pr: c => [K.pad(c.A('LeftToeBase').add(V(-.05, -.07, .1)), c.A('LeftToeBase').add(V(-.05, -.07, -.3)), .4, .08), ...M.dbs()]},
  'Dumbbell Lunge': {at: 'floor', fc: ['soles'], anc: ['RightFoot', 'LeftToeBase'], A: {lR: [22, 8, 5], lL: [22, 180, 5, 25], fl: 'R'}, B: {p: 8, lR: [88, 8, 92], lL: [6, 180, 98, 30], a: [8, 15, 3, 0]}, gr: 'LR', pr: () => M.dbs()},
  'Dumbbell Step-Up': {at: 'floor', fc: ['soleL'], anc: ['RightFoot'], A: {lR: [72, 8, 82], lL: [3, 8, 3], fl: true}, B: {lR: [3, 8, 3], lL: [22, 8, 70]}, gr: 'LR',
    pr: c => [K.block(c.A('RightFoot').setY((c.A('RightFoot').y - c.ankle) / 2).add(V(.04, 0, .1)), [.42, c.A('RightFoot').y - c.ankle, .3]), ...M.dbs()]},
  'Seated Leg Curl': {at: 'seat', A: {p: -15, l: [75, 8, 5, 0], a: [25, 40, 30, 0]}, B: {l: [75, 8, 95, 0]}, gr: 'LR',
    pr: c => [K.gym('legcurl', mid2(c.A('LeftLeg'), c.A('RightLeg')), -.25, .25), ...M.roller(L => shinPad(L, -1)),
      ...[.24, -.24].flatMap(x => M.lever(mid2(c.A('LeftLeg'), c.A('RightLeg')).setX(x), L => shinPad(L, -1).setX(x)))]},
  'Lying Leg Curl': {at: 'fix', y: .78, cam: -75, A: {p: 90, l: [0, 8, 5, 0], a: [160, 25, 70, 0]}, B: {l: [0, 8, 112, 0]}, gr: 'LR',
    pr: c => [K.pad(c.t('LeftLeg', 0, 0, .13).setX(0), c.t('Spine2', 0, .1, .14).setX(0), .32, .08), ...M.roller(L => shinPad(L, -1))]},
  'Dumbbell Romanian Deadlift': {bal: true, at: 'stand', A: {fl: true, a: [3, 10, 0, -90]}, B: {p: 62, l: [72, 8, 26], a: [62, 10, 0, -90]}, gr: 'LR', pr: () => M.dbs()},
  'Barbell Romanian Deadlift': {bal: true, at: 'stand', bar: .5, A: {fl: true, a: [3, 10, 0, -90]}, B: {p: 62, l: [72, 8, 26], a: [62, 10, 0, -90]}, gr: 'LR', pr: () => M.bb()},
  'Cable Pull-Through': {at: 'stand', A: {fl: true, p: 65, l: [78, 18, 22], a: [48, 0, 0, 0]}, B: {p: 0, l: [3, 18, 3], a: [5, 0, 0, 0]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.A('LeftFoot').z - 1.1)), ...M.rope(), ...M.cable(V(0, .15, c.A('LeftFoot').z - .95), L => L.gm())]},
  'Hip Thrust Machine': {holdFeet: true, at: 'floor', fc: ['soles'], anc: ['Spine2'], cam: -75, A: {p: -55, l: [50, 12, 100], fl: true, a: [25, 80, 20, 0]}, B: {p: -88, l: [5, 12, 92]},
    pr: c => [K.pad(c.t('Spine2', 0, 0, -.16).setX(0), c.t('Spine2', 0, 0, -.16).setX(0).add(V(0, 0, -.5)), .45, .08),
      ...M.mpad(L => L.t('Hips', .27, 0, .15), L => L.t('Hips', -.27, 0, .15), .14, .14),
      // hävarmar från en axel vid fötterna upp till höftdynan
      ...[.3, -.3].flatMap(x => M.lever(V(x, .3, c.A('LeftFoot').z + .1), L => L.t('Hips', x, 0, .15).setX(x), .03))]},
  'Barbell Hip Thrust': {holdFeet: true, at: 'floor', fc: ['soles'], anc: ['Spine2'], cam: -75, barHip: true, A: {p: -55, l: [50, 12, 100], fl: true, a: [30, 60, 40, -90]}, B: {p: -88, l: [5, 12, 92]}, gr: 'LR',
    pr: c => [K.pad(c.t('Spine2', 0, 0, -.16).setX(0), c.t('Spine2', 0, 0, -.16).setX(0).add(V(0, 0, -.5)), .45, .08), ...M.bb()]},
  'Glute Bridge': {holdFeet: true, at: 'floor', fc: ['back', 'soles'], anc: ['Spine2'], cam: -75, holdA: true, A: {p: -90, l: [45, 10, 140], fl: true, a: [12, 60, 0, -90]}, B: {p: -112, l: [2, 10, 100], nf: 30}, pr: () => []},  // höften upp: axlar, höft och knän i en rak linje
  'Hip Abduction Machine': {at: 'seat', cam: 25, A: {...SIT, l: [88, 2, 90], a: [25, 50, 30, 0]}, B: {l: [88, 38, 90]}, gr: 'LR',
    pr: c => [seat(c), back(c, 'Head'), K.block(V(0, .03, c.A('Hips').z + .1), [.7, .06, .12], FRAME),
      ...['Left', 'Right'].flatMap(s => { const k = s === 'Left' ? 1 : -1; return [...M.mpad(L => L.p(s + 'Leg').add(V(k * .08, 0, -.14)), L => L.p(s + 'Leg').add(V(k * .08, 0, .05)), .07, .12),
        ...M.lever(V(k * .1, .22, c.A(s + 'Leg').z - .05), L => L.p(s + 'Leg').add(V(k * .1, -.02, -.04)), .025)]; })]},
  'Cable Glute Kickback': {at: 'floor', fc: ['soleL'], anc: ['LeftFoot'], A: {p: 22, lL: [24, 8, 8], lR: [30, 8, 25, 10], fl: 'L', a: [92, 8, 20, -90]}, B: {lR: [30, 180, 10, 10]}, gr: 'LR',
    pr: c => [K.stack(V(0, 0, c.gm.z + .25)), ...M.rod(.5), ...M.cable(V(-.1, .12, c.gm.z + .1), L => L.p('RightFoot'))]},
  'Standing Calf Raise Machine': {at: 'floor', fc: ['toes'], anc: ['LeftToeBase', 'RightToeBase'], A: {fl: true, l: [3, 10, 3, -15], a: [35, 60, 135, 0]}, B: {l: [3, 10, 3, 24]}, gr: 'LR',
    pr: c => [calfBlock(c), ...['Left', 'Right'].flatMap(s => M.mpad(L => L.p(s + 'Arm').lerp(L.p(s + 'Shoulder'), .5).add(V(0, .08, -.12)), L => L.p(s + 'Arm').lerp(L.p(s + 'Shoulder'), .5).add(V(0, .08, .05)), .12, .07)),
      ...[.45, -.45].map(x => K.post(V(x, 0, c.A('Hips').z - .2), 2.1, .03)), K.stack(V(0, 0, c.A('Hips').z - .6)),
      ...M.mpad(L => L.t('LeftArm', .04, .09, -.03), L => L.t('RightArm', -.04, .09, -.03), .1, .07),
      ...M.lever(V(0, 1.15, c.A('Hips').z - .45), L => L.t('Neck', 0, .06, -.1), .035)]},
  'Dumbbell Calf Raise': {at: 'floor', fc: ['toes'], anc: ['LeftToeBase', 'RightToeBase'], A: {fl: true, l: [3, 10, 3, -15], a: [4, 20, 2, 0]}, B: {l: [3, 10, 3, 24]}, gr: 'LR', pr: c => [calfBlock(c), ...M.dbs()]},
  'Smith Machine Calf Raise': {at: 'floor', fc: ['toes'], anc: ['LeftToeBase', 'RightToeBase'], barBack: true, A: {fl: true, l: [3, 10, 3, -15], a: [60, 120, 120, -90]}, B: {l: [3, 10, 3, 24]}, gr: 'LR',
    pr: c => [calfBlock(c), ...M.bb(), ...[.62, -.62].map(x => K.post(V(x, 0, c.bar.c.z), 2.3, .03))]},
  'Seated Calf Raise Machine': {at: 'seat', A: {...SIT, l: [88, 8, 95, -12], a: [30, 40, 40, 0]}, B: {l: [96, 8, 103, 22]}, gr: 'LR',
    pr: c => [seat(c), K.block(mid2(c.A('LeftToeBase'), c.A('RightToeBase')).add(V(0, -c.toe - .05, -.02)), [.5, .1, .14]), ...M.mpad(L => mid(L, 'LeftUpLeg', 'LeftLeg', .8).add(V(.12, .1, 0)), L => mid(L, 'RightUpLeg', 'RightLeg', .8).add(V(-.12, .1, 0)), .1, .08)]},
  'Leg Press Calf Raise': {at: 'seat', y: .3, cam: -80, A: {p: -45, l: [100, 12, 8, -10], a: [25, 70, 30, 0]}, B: {l: [100, 12, 8, 25]}, gr: 'LR', pr: c => legPress(c, true)},
  '45° Back Extension': {at: 'fix', y: 1, cam: -75, A: {p: 130, l: [85, 8, 0, 10], a: [40, -40, 135, 0]}, B: {p: 45, l: [0, 8, 0, 10]},
    pr: c => [K.gym('romanchair', c.A('Hips'), 0, .05)]},
  'Superman': {at: 'floor', fc: ['front', 'toes'], anc: ['Hips'], cam: -75, A: {p: 90, l: [0, 8, 0, 40], a: [175, 15, 5, -90]}, B: {tf: -16, nf: -15, a: [192, 15, 5, -90], l: [14, 180, 0, 40]}, pr: () => []},
  'Suitcase Carry': {at: 'walk', A: {fl: true, aR: [4, 15, 3, 0], aL: [25, 90, 10, 0], tb: 6}, gr: 'R', pr: () => M.dbs('R')},
  "Farmer's Walk": {at: 'walk', A: {fl: true, a: [5, 15, 3, 0]}, gr: 'LR', pr: () => M.dbs()},
  'Dead Hang': {at: 'hang', bar: .9, cam: -70, A: {a: [174, 40, 3, -90], l: [2, 8, 6, 15], fl: false}, gr: 'LR', pr: c => [K.gym('pullupbar', c.bar.c, 0, .085)]},
  'Kettlebell Swing': {at: 'stand', A: {fl: true, p: 62, l: [72, 22, 25], a: [40, 5, 0, -90]}, B: {p: -3, l: [2, 22, 3], a: [96, 5, 0, -90]}, gr: 'LR', pr: () => M.kb()},
};
// fötterna står fast: [avstånd från mitten i meter, tåvinkel utåt i grader]
const STANCE = {'Barbell Squat': [.2, 25], 'Smith Machine Squat': [.2, 25], 'Goblet Squat': [.2, 25], 'Hack Squat Machine': [.16, 15], 'Kettlebell Swing': [.2, 15],
  'Cable Pull-Through': [.2, 15], 'Barbell Row': [.15, 10], 'Dumbbell Romanian Deadlift': [.12, 5], 'Barbell Romanian Deadlift': [.12, 5]};
function stance(X3) { return X3.at === 'stand' ? STANCE[X3.name] || [.12, 10] : null; }
function avg2(a, b) { return a.clone().add(b).multiplyScalar(.5); }
function mid2(a, b) { return avg2(a, b); }
// rullen framför (+1) eller bakom (−1) smalbenen, strax ovanför fotleden
function shinPad(L, side) {
  const k = mid(L, 'LeftLeg', 'RightLeg'), a = mid(L, 'LeftFoot', 'RightFoot'), d = a.clone().sub(k).normalize();
  return k.lerp(a, .85).addScaledVector(V().crossVectors(X, d), side * .075).setX(0);
}
// scottbänkens dyna: under överarmarnas baksida (mellan armen och låren), på en pelare
function preacherPad(c) {
  const sh = mid2(c.A('LeftArm'), c.A('RightArm')), el = mid2(c.A('LeftForeArm'), c.A('RightForeArm')), d = el.clone().sub(sh).normalize();
  // tecknade figurens överarm är kort mot bröstkorgen: dynan ligger under armbågarna och sticker ut framför bröstet, lutad som överarmen
  const n = V(0, -.08, -.01), a = el.clone().addScaledVector(d, -.15).add(n), b = el.clone().addScaledVector(d, .14).add(n);
  const foot = b.clone().add(V(0, -.07, -.08)), brace = box(FRAME); span(brace, a.clone().lerp(b, .5).add(V(0, -.05, 0)), foot.clone().setY(foot.y - .1), .05, .05);
  return [K.pad(a, b, .62, .12, false), brace, K.post(foot.clone().setY(foot.y - .1), foot.y - .1, .03)];
}
function calfBlock(c) { const t = mid2(c.A('LeftToeBase'), c.A('RightToeBase')); return K.block(V(0, (t.y - c.toe) / 2, t.z - .02), [.6, t.y - c.toe, .2]); }
// latmaskinen: Y-armen vrids runt sin axel så att handtagen följer händerna
function latArm(c) {
  // handtagen sitter 0,54 m över och 0,63 m bakom vridpunkten (mot den som sitter)
  return M.gym('latpull', c.A('Hips'), .15, -.53, (L, m) => {
    const pv = m.getWorldPosition(V()), h = L.gm();
    m.rotateX(Math.atan2(h.z - pv.z, h.y - pv.y) - Math.atan2(-.63, .54));
  });
}
// pec deck: varje arm svänger runt sin axel så att dynan ligger mot underarmen
function pecDeck(c) {
  const yaw = (m, s, a0) => { const pv = m.getWorldPosition(V()), e = mid(L0, s + 'ForeArm', s + 'Hand'); m.rotateY(Math.atan2(e.x - pv.x, e.z - pv.z) - a0); };
  let L0;
  return M.gym('chest', c.A('Hips'), -.21, .5, (L, l, r) => { L0 = L; yaw(l, 'Left', Math.PI / 2); yaw(r, 'Right', -Math.PI / 2); });
}
function legPress(c, calf) {
  // släden glider längs skenorna (45° uppåt framåt) lika långt som fötterna rör sig längs dem
  const f = L => mid(L, 'LeftToeBase', 'RightToeBase').lerp(mid(L, 'LeftFoot', 'RightFoot'), calf ? .1 : .5), dir = V(0, 1, 1).normalize();
  let low;   // fotplattans yta i vila (släden ligger lägst längs dir där)
  return M.gym('legpress', c.A('Hips'), 0, -.2, (L, m) => {
    if (low == null) low = minAlong(m, dir);
    m.position.addScaledVector(dir, f(L).dot(dir) + .07 - low);
  });
}

/* ── en bildruta ── */
const GR = {L: 'Left', R: 'Right'};
function setup3(m, X3) {
  // startläget placeras: fast höjd för höften, eller på golvet via kontaktpunkterna
  const PA = norm({}, X3.A, X3.B), PB = norm(PA, X3.B || {});
  const st = {PA, PB, off: V()};
  const at = X3.at;
  const anc = X3.anc || (at === 'stand' ? ['LeftFoot', 'RightFoot'] : at === 'hang' ? ['LeftHand', 'RightHand'] : ['Hips']);
  body(m, PA, st.off);
  if (at === 'seat' || at === 'fix') st.off.y = (X3.y ?? .6) - m.bones.Hips.getWorldPosition(V()).y;
  else if (at === 'hang') { const h = avg(m, anc); st.off.set(-h.x, (X3.hy ?? 2.2) - h.y, -h.z); }
  else { const a = avg(m, anc); st.off.set(-a.x, -low(m, X3.fc || ['soles']), -a.z); }
  if (at === 'walk') { st.off.x = st.off.z = 0; }
  body(m, PA, st.off);
  st.anc = anc; st.ancA = avg(m, anc);
  return st;
}
function place(m, X3, st, P) {
  const off = st.off.clone();
  let pose = body(m, P, off);
  if (X3.at === 'walk') { off.y -= low(m, ['soles']); pose = body(m, P, off); }
  else if (X3.at !== 'seat' && X3.at !== 'fix') { off.add(st.ancA.clone().sub(avg(m, st.anc))); pose = body(m, P, off); }
  // balans: stången (eller kroppens tyngdpunkt) rakt över mitten av foten; höften flyttas, fötterna står kvar (legTo)
  if (X3.bal && st.footP) {
    const mid = (st.footP.Left.z + st.footP.Right.z) / 2 + (m.rest.LeftToeBase.p.z - m.rest.LeftFoot.p.z) / 2;
    off.z += mid - loadAt(m, X3, pose).z; pose = body(m, P, off);
  }
  // benen räcker inte till fötterna: sänk höften lite (knäna böjs) i stället för att fötterna glider
  if (st.footP && X3.at === 'stand') {
    const over = Math.max(...['Left', 'Right'].map(s => m.bones[s + 'UpLeg'].getWorldPosition(V()).distanceTo(st.footP[s]) - (m.ref[s].lt + m.ref[s].ls) * .985));
    if (over > 0) { off.y -= over; pose = body(m, P, off); }
  }
  return pose;
}
const SEG = {Hips: .14, Spine: .1, Spine1: .1, Spine2: .14, Head: .08, LeftUpLeg: .1, RightUpLeg: .1, LeftLeg: .05, RightLeg: .05,
  LeftArm: .03, RightArm: .03, LeftForeArm: .02, RightForeArm: .02, LeftHand: .01, RightHand: .01};
// gemensam tyngdpunkt för kropp och vikt (stången väger ungefär halva kroppsvikten, hantlar en fjärdedel)
function loadAt(m, X3, pose) {
  const c = V(); let w = 0;
  for (const [n, k] of Object.entries(SEG)) { c.addScaledVector(m.bones[n].getWorldPosition(V()), k); w += k; }
  const g = X3.barBack ? barAt(m, X3, pose).c : X3.gr === 'R' ? grip(m, 'Right').p : avg2(grip(m, 'Left').p, grip(m, 'Right').p);
  const lw = (X3.barBack || X3.bar ? .5 : .25) * w;
  return c.addScaledVector(g, lw).divideScalar(w + lw);
}
// händerna: greppa stången, hållas kvar i golvet eller där de var i startläget
function hands(m, X3, st, pose, L) {
  const tg = {};
  if (X3.hand === 'flat') for (const s of ['Left', 'Right']) {
    const f = Z.clone().applyQuaternion(qa(pose.P.yw || 0, UP)), H = pose.H[s];
    H.hd = f.clone(); H.palm = DOWN.clone(); H.rad = V().crossVectors(DOWN, f).multiplyScalar(s === 'Left' ? 1 : -1); H.radF = H.rad.clone();
  }
  if (X3.hold === 'floor' || X3.at === 'hang' && X3.hand === 'flat') for (const s of ['Left', 'Right']) tg[s] = st.holdP[s];
  if (X3.holdA) for (const s of ['Left', 'Right']) tg[s] = st.holdP[s];
  if (X3.holdL) tg.Left = st.holdP.Left;
  if (L.bar) for (const [s, k] of [['Left', 1], ['Right', -1]]) {
    const g = grip(m, s), w = m.bones[s + 'Hand'].getWorldPosition(V());
    tg[s] = L.bar.c.clone().addScaledVector(L.bar.ax, k * L.bar.w / 2).add(w.sub(g.p));
  }
  for (const s in tg) reach(m, s, tg[s], pose.H[s]);
  if (st.footP) for (const s of ['Left', 'Right']) legTo(m, s, st.footP[s], st.footQ[s]);
  if (X3.hand === 'flat' && !Object.keys(tg).length) for (const s of ['Left', 'Right']) { const H = pose.H[s], rf = m.ref[s]; orient(m, s + 'Hand', H.hd, H.rad, rf.hd, rf.hdR); }
}
// stångens läge: på ryggen, över höften eller mitt mellan händerna med fast greppbredd
function barAt(m, X3, pose) {
  const ax = X.clone().applyQuaternion(pose.Qt);
  if (X3.barBack) return {c: m.bones.Neck.getWorldPosition(V()).add(V(0, -.03, -.07).applyQuaternion(pose.Qt)), ax, w: .64};
  if (X3.barHip) return {c: m.bones.Hips.getWorldPosition(V()).add(V(0, -.02, .15).applyQuaternion(pose.Qp)), ax: X.clone().applyQuaternion(pose.Qp), w: .7};
  if (!X3.bar) return null;
  const g = avg2(grip(m, 'Left').p, grip(m, 'Right').p);
  // greppbredd: fast mått, eller (barSh) gånger axelbredden så att den följer kroppen
  const w = X3.barSh ? X3.barSh * m.bones.LeftArm.getWorldPosition(V()).distanceTo(m.bones.RightArm.getWorldPosition(V())) : X3.bar;
  return {c: g, ax, w};
}
function frameFor(m, X3, st, P) {
  const pose = place(m, X3, st, P);
  pose.P = P;
  const L = {p: n => m.bones[n].getWorldPosition(V()), g: s => grip(m, s), Qt: pose.Qt, Qp: pose.Qp,
    t: (n, x, y, z) => m.bones[n].getWorldPosition(V()).add(V(x, y, z).applyQuaternion(pose.Qt))};
  L.bar = barAt(m, X3, pose);
  if (L.bar && st.barFix) L.bar = st.barFix;
  hands(m, X3, st, pose, L);
  for (const k of X3.gr || '') curl(m, GR[k]);
  m.root.updateMatrixWorld(true);
  L.gm = () => avg2(grip(m, 'Left').p, grip(m, 'Right').p);
  L.ax = () => grip(m, 'Left').p.sub(grip(m, 'Right').p).normalize();
  return L;
}
// bygg övningen för en modell: startläge, fasta redskap och kamerans utsnitt
function build(m, n) {
  const X3 = EX[n]; if (!X3) return null;
  X3.name = n;
  const st = setup3(m, X3);
  // händer som hålls kvar: läget i startläget (i golvet för armhävningar)
  let pose = place(m, X3, st, st.PA);
  st.holdP = {};
  for (const s of ['Left', 'Right']) { const w = m.bones[s + 'Hand'].getWorldPosition(V()); if (X3.hold === 'floor') w.y = .045; st.holdP[s] = w; }
  pose.P = st.PA;
  const ft = stance(X3);
  // i startläget står fötterna rakt under vikten (stången över mitten av foten)
  const z0 = X3.bal ? loadAt(m, X3, pose).z - (m.rest.LeftToeBase.p.z - m.rest.LeftFoot.p.z) / 2 : 0;
  if (ft) { st.footP = {}; st.footQ = {}; for (const [s, k] of [['Left', 1], ['Right', -1]]) { st.footP[s] = V(k * ft[0], m.ankle, z0); st.footQ[s] = qa(k * ft[1], UP).multiply(m.rest[s + 'Foot'].wq); } }
  else if (X3.holdFeet) { st.footP = {}; st.footQ = {}; for (const s of ['Left', 'Right']) { st.footP[s] = m.bones[s + 'Foot'].getWorldPosition(V()); st.footQ[s] = m.bones[s + 'Foot'].getWorldQuaternion(new THREE.Quaternion()); } }
  if (X3.at === 'hang' && X3.bar) { const b = barAt(m, X3, pose); st.barFix = b; }
  const LA = frameFor(m, X3, st, st.PA);
  const snap = {}; for (const k of Object.keys(m.bones)) snap[k] = LA.p(k);
  const QtA = LA.Qt.clone(), barA = LA.bar;
  const gA = {Left: grip(m, 'Left'), Right: grip(m, 'Right')};
  const QpB = frameFor(m, X3, st, st.PB).Qp.clone();
  const snapB = {}; for (const k of Object.keys(m.bones)) snapB[k] = m.bones[k].getWorldPosition(V());
  const c = {A: k => snap[k].clone(), B: k => snapB[k].clone(), t: (k, x, y, z) => snap[k].clone().add(V(x, y, z).applyQuaternion(QtA)), tB: (k, x, y, z) => snapB[k].clone().add(V(x, y, z).applyQuaternion(QpB)),
    g: s => ({...gA[s], p: gA[s].p.clone()}), gm: avg2(gA.Left.p, gA.Right.p), bar: barA, ankle: m.ankle, toe: m.toe};
  const g = new THREE.Group(), ups = [];
  for (const it of X3.pr(c)) {
    if (Array.isArray(it)) { g.add(it[0]); ups.push(it[1]); } else g.add(it);
  }
  // utsnitt: kropp och redskap i start- och slutläget
  const box3 = new THREE.Box3();
  for (const P of [st.PA, st.PB]) {
    const L = frameFor(m, X3, st, P); ups.forEach(f => f(L));
    for (const b of Object.values(m.bones)) box3.expandByPoint(b.getWorldPosition(V()));
    const hq = m.bones.Head.getWorldQuaternion(new THREE.Quaternion()).multiply(m.rest.Head.wq.clone().invert());
    box3.expandByPoint(m.bones.Head.getWorldPosition(V()).add(m.headUp.clone().applyQuaternion(hq)));
    g.updateMatrixWorld(true); box3.expandByObject(g);
  }
  box3.expandByScalar(.12); box3.min.y = Math.min(box3.min.y, 0);
  return {X3, st, group: g, update: L => ups.forEach(f => f(L)), box: box3};
}
function poseAt(X3, st, c) {
  if (X3.at === 'walk') return walkPose(st.PA, c.t);
  return mix(st.PA, st.PB, c.t);
}

/* ── utseende: 'solid' (vanlig figur), 'dots' (punktmoln, som när en 3D-modell laddas) eller 'lines' (leder och ben
   som ljuspunkter, med rörelsespår och knävinkel). Samma rörelser och redskap i alla tre. ── */
const LOOK = {mode: 'solid', dark: true, calm: false, fill: null};
const DOT = {body: [.43, .89, 1], hot: [1, .36, .2], prop: [.7, .78, .92]};
const DOT_L = {body: [.1, .2, .42], hot: [.88, .2, .1], prop: [.3, .36, .48]};
// tvillingen på Idag: färgskiftning från fötterna (turkos) via bålen (lila) till huvudet (rosa)
const RAIN = {dark: [[.25, .95, .85], [.62, .5, 1], [1, .45, .72]], light: [[0, .55, .58], [.43, .24, .86], [.88, .16, .5]]};
function rainbow(y, pal, out) {
  const k = Math.min(1, Math.max(0, y)) * 2, i = Math.min(1, Math.floor(k)), f = k - i, a = pal[i], b = pal[i + 1];
  for (let j = 0; j < 3; j++) out[j] = a[j] + (b[j] - a[j]) * f;
  return out;
}
// prickarna lever i shadern, som när en 3D-modell byggs upp:
// - ett vågflöde glider över ytan (närliggande prickar rör sig tillsammans)
// - kroppens prickar som inte är "fyllda" än (dagens framsteg) virvlar i ett moln runt kroppen och dras in när fyllnaden ökar
// - en liten del strömmar hela tiden från molnet in till sin plats
// - ett ljusband sveper uppåt. uMove 0 = stilla (lugnt läge); uBody 1 = kroppen (bara den har moln)
function dotMaterial() {
  return new THREE.ShaderMaterial({transparent: true, depthWrite: false,
    uniforms: {uScale: {value: 600}, uA: {value: 1}, uT: {value: 0}, uMove: {value: 1}, uK: {value: 1}, uBody: {value: 0}, uFill: {value: 1}, uC: {value: new THREE.Vector3()}, uH: {value: 1.7}},
    vertexShader: `attribute vec3 color; attribute float size; attribute float seed; uniform float uScale, uT, uMove, uK, uBody, uFill, uH; uniform vec3 uC; varying vec3 vC; varying float vA;
      void main(){
        float s = seed, t = uT;
        vec3 p = position;
        p += vec3(sin(t * 1.1 + p.y * 9. / uK + s * 6.), sin(t * .9 + p.x * 9. / uK + s * 5.), cos(t * 1.3 + p.y * 7. / uK + s * 4.)) * .009 * uK * uMove;
        float a = 1.;
        if (uBody > .5) {
          float kf = clamp((uFill - s) / .1, 0., 1.);
          float ph = fract(t * .07 + s * 13.), ks = (s > .94 && uMove > .5) ? smoothstep(.05, .95, ph) : 1.;
          float k = min(kf, ks);
          if (k < 1.) {
            // oberoende slumptal per prick (annars bildar molnet streck)
            vec3 h = fract(sin(vec3(s * 127.1, s * 311.7, s * 74.7)) * 43758.5453);
            float ang = t * (.3 + .35 * h.x) + h.y * 6.2832, rad = uH * (.08 + .13 * sqrt(h.z));
            vec3 orb = uC + vec3(cos(ang) * rad, (fract(h.x * 17.3 + h.z * 5.1) - .48) * uH * .82 + sin(t * .7 + h.y * 9.) * .06, sin(ang) * rad);
            float e = k * k * (3. - 2. * k);
            p = mix(orb, p, e);
            a = mix(.55, 1., e) * (ks < 1. ? smoothstep(0., .12, ph) : 1.);
            if (uMove < .5) a *= kf;
          }
        }
        vec4 w = modelMatrix * vec4(p, 1.);
        float band = smoothstep(.12, 0., abs(fract(w.y * .55 - t * .18) - .5)) * uMove;
        vC = color * (1. + band * .8); vA = a * (.78 + .22 * sin(t * 2. + s * 90.) * uMove);
        vec4 mv = viewMatrix * w; gl_PointSize = size * uScale / -mv.z * (1. + band * .4); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC; varying float vA; uniform float uA; void main(){ float d = length(gl_PointCoord - .5); if (d > .5) discard; gl_FragColor = vec4(vC, uA * vA * smoothstep(.5, .1, d)); }`});
}
const HIDE = new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: false});
const dotMats = [];
const mkDotMat = a => { const m = dotMaterial(); m.uniforms.uA.value = a; dotMats.push(m); return m; };
function pointsGeo(n) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n).fill(.011), 1));
  g.setAttribute('seed', new THREE.BufferAttribute(Float32Array.from({length: n}, Math.random), 1));
  return g;
}
// kroppens punkter: var n:te hörn på de hudade näten, flyttas med skelettet varje bildruta
function bodyDots(m) {
  if (m.dots) return m.dots;
  const src = []; m.root.traverse(o => { if (o.isSkinnedMesh && !o.material.isMeshBasicMaterial) src.push(o); });
  const total = src.reduce((a, o) => a + o.geometry.getAttribute('position').count, 0), step = Math.max(1, Math.round(total / 7000)), list = [];
  for (const o of src) { const c = o.geometry.getAttribute('position').count; for (let i = 0; i < c; i += step) list.push([o, i]); }
  const pts = new THREE.Points(pointsGeo(list.length), mkDotMat(1)); pts.frustumCulled = false; pts.geometry.getAttribute('size').array.fill(.014);
  const jit = Float32Array.from(list, () => Math.random());
  return m.dots = {src, list, pts, jit};
}
const rc = [0, 0, 0];
function updateBodyDots(m, now) {
  const D = bodyDots(m), pos = D.pts.geometry.getAttribute('position'), col = D.pts.geometry.getAttribute('color'), v = V(), pal = LOOK.dark ? DOT : DOT_L;
  let lo = 1e9, hi = -1e9; if (D.lo == null) { D.lo = 0; D.hi = 1.75; }
  for (let k = 0; k < D.list.length; k++) {
    const [o, i] = D.list[k];
    o.applyBoneTransform(i, v.fromBufferAttribute(o.geometry.getAttribute('position'), i)).applyMatrix4(o.matrixWorld);
    pos.setXYZ(k, v.x, v.y, v.z);
    const mu = o.geometry.getAttribute('_muscle'), mw = o.geometry.getAttribute('_mw');
    const a = mu ? act[Math.round(mu.getX(i))] * Math.min(1, (mw ? mw.getX(i) : 0) * 3) : 0, tw = .82 + .18 * Math.sin(now * .003 + D.jit[k] * 40);
    if (v.y < lo) lo = v.y; if (v.y > hi) hi = v.y;
    // höjd 0–1 från förra bildrutans lägsta till högsta prick
    const bc = LOOK.rainbow ? rainbow((v.y - D.lo) / (D.hi - D.lo || 1), LOOK.dark ? RAIN.dark : RAIN.light, rc) : pal.body;
    const ht = LOOK.hot || pal.hot;
    col.setXYZ(k, (bc[0] + (ht[0] - bc[0]) * a) * tw, (bc[1] + (ht[1] - bc[1]) * a) * tw, (bc[2] + (ht[2] - bc[2]) * a) * tw);
  }
  D.lo = lo; D.hi = hi;
  pos.needsUpdate = col.needsUpdate = true;
}
// redskapens punkter: utspridda över ytan, som barn till varje nät så att rörliga delar följer med
const propGeo = new WeakMap();
function propDots(mesh) {
  if (mesh.userData.dots) return mesh.userData.dots;
  let g = propGeo.get(mesh.geometry);
  if (!g) {
    mesh.updateMatrixWorld(true);
    const s = mesh.matrixWorld.getMaxScaleOnAxis(), geo = mesh.geometry, p = geo.getAttribute('position'), ix = geo.index ? geo.index.array : null, a = V(), b = V(), c = V();
    let area = 0; const n = ix ? ix.length : p.count;
    for (let i = 0; i < n; i += 3) { a.fromBufferAttribute(p, ix ? ix[i] : i); b.fromBufferAttribute(p, ix ? ix[i + 1] : i + 1); c.fromBufferAttribute(p, ix ? ix[i + 2] : i + 2); area += b.sub(a).cross(c.sub(a)).length() / 2; }
    const count = Math.max(12, Math.min(5000, Math.round(area * s * s * 5200)));
    g = pointsGeo(count);
    if (n >= 3) { const smp = new MeshSurfaceSampler(new THREE.Mesh(geo)).build(), t = V();
      for (let i = 0; i < count; i++) { smp.sample(t); g.getAttribute('position').setXYZ(i, t.x, t.y, t.z); } }
    g.getAttribute('size').array.fill(.0055 / s);
    propGeo.set(mesh.geometry, g);
  }
  const pts = new THREE.Points(g, mkDotMat(.55)); pts.frustumCulled = false; pts.userData.isDots = true;
  mesh.updateMatrixWorld(true); pts.material.uniforms.uK.value = 1 / mesh.matrixWorld.getMaxScaleOnAxis();
  mesh.add(pts); mesh.userData.dots = pts; mesh.userData.mat0 = mesh.material;
  return pts;
}
function propLook(group) {
  const pal = LOOK.dark ? DOT : DOT_L, meshes = [];
  group.traverse(o => { if (o.isMesh && !o.userData.isDots) meshes.push(o); });
  for (const o of meshes) {
    if (LOOK.mode === 'solid') { if (o.userData.dots) { o.userData.dots.visible = false; o.material = o.userData.mat0; } continue; }
    const p = propDots(o); p.visible = true; o.material = HIDE; p.material.uniforms.uA.value = LOOK.dark ? .7 : .85;
    const col = p.geometry.getAttribute('color'); if (col.getX(0) !== pal.prop[0]) { for (let i = 0; i < col.count; i++) col.setXYZ(i, ...pal.prop); col.needsUpdate = true; }
  }
}
// linjeläget: leder som stora punkter, ben som punktrader, spår efter händer och fötter, knävinkeln som båge
const BONES = [['Hips', 'Spine1'], ['Spine1', 'Spine2'], ['Spine2', 'Neck'], ['Neck', 'Head'], ['Spine2', 'LeftArm'], ['Spine2', 'RightArm'],
  ['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['RightArm', 'RightForeArm'], ['RightForeArm', 'RightHand'],
  ['Hips', 'LeftUpLeg'], ['Hips', 'RightUpLeg'], ['LeftUpLeg', 'LeftLeg'], ['LeftLeg', 'LeftFoot'], ['LeftFoot', 'LeftToeBase'],
  ['RightUpLeg', 'RightLeg'], ['RightLeg', 'RightFoot'], ['RightFoot', 'RightToeBase']];
const TRAIL = ['LeftHand', 'RightHand', 'LeftToeBase', 'RightToeBase'], TN = 26, SEGN = 9, ARCN = 18;
let skel = null;
function skelDots() {
  if (skel) return skel;
  const n = BONES.length * SEGN + TRAIL.length * TN + ARCN + 1;
  const pts = new THREE.Points(pointsGeo(n), mkDotMat(1)); pts.frustumCulled = false; pts.material.userData.skel = true;
  return skel = {pts, hist: TRAIL.map(() => []), last: 0};
}
const info = {knee: 0, safe: true};
function updateSkel(m, now) {
  const S = skelDots(), pos = S.pts.geometry.getAttribute('position'), col = S.pts.geometry.getAttribute('color'), sz = S.pts.geometry.getAttribute('size');
  const P = n => m.bones[n].getWorldPosition(V()), pal = LOOK.dark ? DOT : DOT_L, joint = LOOK.dark ? [1, 1, 1] : [.1, .14, .22];
  let k = 0;
  const put = (p, c, s) => { pos.setXYZ(k, p.x, p.y, p.z); col.setXYZ(k, ...c); sz.setX(k, s); k++; };
  for (const [a, b] of BONES) { const A = P(a), B2 = P(b); for (let i = 0; i < SEGN; i++) put(A.clone().lerp(B2, i / (SEGN - 1)), i === 0 || i === SEGN - 1 ? joint : pal.body, i === 0 || i === SEGN - 1 ? .034 : .014); }
  // spår: en punkt var 40:e ms, tonar bort
  if (now - S.last > 40) { S.last = now; TRAIL.forEach((n, i) => { S.hist[i].unshift(P(n)); S.hist[i].length = Math.min(S.hist[i].length, TN); }); }
  TRAIL.forEach((n, i) => { for (let j = 0; j < TN; j++) { const h = S.hist[i][j]; const f = 1 - j / TN; if (h) put(h, pal.body.map(x => x * f), .022 * f); else put(V(0, -9, 0), [0, 0, 0], 0); } });
  // knävinkel (vänster ben): grön inom ett tryggt omfång
  const kn = P('LeftLeg'), u = P('LeftUpLeg').sub(kn).normalize(), w = P('LeftFoot').sub(kn).normalize(), ang = Math.acos(Math.max(-1, Math.min(1, u.dot(w))));
  info.knee = Math.round(ang / R); info.safe = info.knee >= 70 && info.knee <= 172;
  const gc = info.safe ? [.25, .9, .5] : [1, .7, .2], ax = V().crossVectors(u, w).normalize();
  for (let i = 0; i < ARCN; i++) put(kn.clone().addScaledVector(u.clone().applyAxisAngle(ax, ang * i / (ARCN - 1)), .11), gc, .02);
  put(kn, gc, .05);
  pos.needsUpdate = col.needsUpdate = sz.needsUpdate = true;
}
function applyLookTo(m, B, now) {
  const solid = LOOK.mode === 'solid';
  m.root.traverse(o => { if (o.isMesh) o.visible = solid; });
  const D = bodyDots(m), Sk = skelDots();
  // tätheten: dagens framsteg (0–1) ger 45–100 % av prickarna på kroppen, resten virvlar runt; ändras mjukt
  const U = D.pts.material.uniforms; U.uBody.value = 1; m.bones.Hips.getWorldPosition(U.uC.value); U.uC.value.y += .1;
  const fu = D.pts.material.uniforms.uFill, goal = LOOK.fill == null ? 1 : .45 + .55 * LOOK.fill;
  fu.value += (goal - fu.value) * (LOOK.calm ? 1 : .04);
  if (LOOK.mode === 'dots') { updateBodyDots(m, now); if (!D.pts.parent) scene.add(D.pts); } else if (D.pts.parent) scene.remove(D.pts);
  if (LOOK.mode === 'lines') { updateSkel(m, now); if (!Sk.pts.parent) scene.add(Sk.pts); } else if (Sk.pts.parent) scene.remove(Sk.pts);
  for (const k in models) if (models[k] !== m && models[k].dots && models[k].dots.pts.parent) scene.remove(models[k].dots.pts);
  propLook(B.group);
  const fl = scene.getObjectByName('floor'); if (fl && !solid) fl.visible = false;
}

/* ── ritning ── */
const views = new WeakMap();     // svg -> {canvas, ctx, ex, yaw}
function view(svg, n) {
  let v = views.get(svg);
  // samma figur kan byta rörelse (tvillingen vinkar, äter …): behåll duken
  if (v && v.canvas.isConnected) { v.ex = n; return v; }
  const canvas = document.createElement('canvas');
  canvas.className = 'fig fig3d';
  canvas.setAttribute('aria-hidden', 'true');
  svg.parentNode.insertBefore(canvas, svg);
  svg.style.display = 'none';
  v = {canvas, ctx: canvas.getContext('2d'), ex: n, yaw: 0};
  // dra i sidled för att vrida figuren
  let x0 = null;
  canvas.addEventListener('pointerdown', e => { x0 = e.clientX; v.moved = false; });
  canvas.addEventListener('pointermove', e => { if (x0 == null) return; const d = e.clientX - x0; if (Math.abs(d) > 3) v.moved = true; v.yaw += d * .01; x0 = e.clientX; });
  addEventListener('pointerup', () => { x0 = null; });
  canvas.addEventListener('click', e => { if (v.moved) e.stopPropagation(); }, true);
  views.set(svg, v); svg._c3 = canvas;
  return v;
}
const built = {};                // 'man|övning' -> byggd övning
// o = {sex: 'f' | 'm', m: [[huvudmuskler], [hjälpmuskler]]} från appen. Returnerar false om 3D inte kan ritas (då visas den platta figuren).
function draw(svg, D, c, J, o = {}) {
  const key = o.sex === 'f' ? 'kvinna' : 'man', m = models[key], n = svg.dataset.ex;
  if (!EX[n]) return false;
  if (!m) { if (!loading) loading = load(key).catch(e => { console.warn('3D-figuren kunde inte laddas', e); window.FIG3D.failed = true; }).finally(() => { loading = null; }); return false; }
  const v = view(svg, n), id = key + '|' + n, B = built[id] || (built[id] = build(m, n));
  if (!m.root.parent) { for (const k in models) if (models[k].root.parent) scene.remove(models[k].root); scene.add(m.root); }
  if (scene.userData.props !== B.group) { if (scene.userData.props) scene.remove(scene.userData.props); scene.add(B.group); scene.userData.props = B.group; }
  if (o.fill != null) LOOK.fill = o.fill; LOOK.rainbow = o.rainbow != null ? o.rainbow : n === 'Twin';
  if (o.look) LOOK.mode = o.look; if (o.dark != null) LOOK.dark = o.dark; if (o.calm != null) LOOK.calm = o.calm;
  const L = frameFor(m, B.X3, B.st, poseAt(B.X3, B.st, c));
  B.update(L);
  const fl = scene.getObjectByName('floor'); if (fl) fl.visible = !B.X3.noFloor;
  // muskler: huvudmuskler fullt, hjälpmuskler svagare
  act.fill(0);
  const mm = o.m || [D.m || [], []];
  for (const k of mm[1]) { const i = MUSCLES.indexOf(k); if (i > 0) act[i] = Math.max(act[i], c.e * SECONDARY); }
  for (const k of mm[0]) { const i = MUSCLES.indexOf(k); if (i > 0) act[i] = c.e; }
  // o.mw: egen styrka per muskel 0–1 (t.ex. hur laddad den är), o.hot: egen glödfärg
  if (o.mw) for (const k in o.mw) { const i = MUSCLES.indexOf(k); if (i > 0) act[i] = Math.max(act[i], o.mw[k]); }
  LOOK.hot = o.hot || null;
  uHot.value.setRGB(...(o.hot || [.92, .12, .07]));
  act2.fill(0); if (o.mw2) for (const k in o.mw2) { const i = MUSCLES.indexOf(k); if (i > 0) act2[i] = o.mw2[k]; }
  const w = Math.max(1, Math.round(v.canvas.clientWidth * Math.min(devicePixelRatio, 2))), h = Math.max(1, Math.round(v.canvas.clientHeight * Math.min(devicePixelRatio, 2)));
  if (v.canvas.width !== w || v.canvas.height !== h) { v.canvas.width = w; v.canvas.height = h; }
  const sz = renderer.getSize(new THREE.Vector2());
  if (sz.x !== w || sz.y !== h) renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  // kamera: snett framifrån höger sida (cam = grader runt figuren)
  const yaw = (o.cam ?? B.X3.cam ?? -60) * R + v.yaw, ctr = B.box.getCenter(V()), size = B.box.getSize(V());
  const rad = Math.max(size.x, size.z) * .5, t = Math.tan(camera.fov * Math.PI / 360);
  const dist = (Math.max(size.y / 2 / t, rad / (t * camera.aspect)) + rad) * (o.far || 1);
  if (o.focus) { const f = m.bones[o.focus].getWorldPosition(V()), y2 = (o.yaw ?? yaw); camera.position.set(f.x + Math.sin(y2) * .6, f.y + .1, f.z + Math.cos(y2) * .6); camera.lookAt(f); }
  else { camera.position.set(ctr.x + Math.sin(yaw) * dist, ctr.y + dist * .12, ctr.z + Math.cos(yaw) * dist); camera.lookAt(ctr); }
  for (const d of dotMats) { d.uniforms.uScale.value = h / 2 / Math.tan(camera.fov * Math.PI / 360) * (LOOK.dark ? 1 : 1.4); if (!LOOK.calm) d.uniforms.uT.value = performance.now() / 1000; d.uniforms.uMove.value = LOOK.calm ? 0 : d.userData.skel ? .4 : 1; }
  applyLookTo(m, B, performance.now());
  renderer.render(scene, camera);
  v.ctx.clearRect(0, 0, w, h);
  v.ctx.drawImage(renderer.domElement, 0, 0);
  return true;
}

// granskning: ledernas lägen i en bildruta, för formkontrollen i tools/figure
function probe(key, n, t) {
  const m = models[key], B = built[key + '|' + n] || (built[key + '|' + n] = build(m, n));
  const L = frameFor(m, B.X3, B.st, poseAt(B.X3, B.st, {t}));
  const o = {}; for (const k of Object.keys(m.bones)) if (!/Hand.+\d/.test(k)) o[k] = L.p(k).toArray();
  o.load = (B.X3.bar || B.X3.barBack || B.X3.barHip) && L.bar ? L.bar.c.toArray() : B.X3.gr === 'R' ? grip(m, 'Right').p.toArray() : L.gm().toArray();
  o.grips = [grip(m, 'Left').p.toArray(), grip(m, 'Right').p.toArray()];
  if (B.X3.bal) o.com = loadAt(m, B.X3, {Qt: L.Qt, Qp: L.Qp}).toArray();
  return o;
}
window.FIG3D = {draw, probe, look: (mode, dark, calm) => { LOOK.mode = mode; if (dark != null) LOOK.dark = dark; if (calm != null) LOOK.calm = calm; if (skel) skel.hist.forEach(h => h.length = 0); }, info, gymReady: () => !gymBusy, scene: () => scene, reset: () => { for (const k in built) delete built[k]; }, MUSCLES, models, EX, failed: false, ready: () => !window.FIG3D.failed};
