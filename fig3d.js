/* IronSplit – 3D-figuren för övningarna.
   Rörelserna kommer från appens egna övningsdata (FIGS: startläge, slutläge, takt). fpose() ger ledernas
   lägen i 2D för varje bildruta; här vrids 3D-skelettets ben så att varje kroppsdel pekar åt samma håll,
   kontaktpunkter (fötter i golvet, höft på sätet, händer på stången) hålls kvar, och redskapen byggs i 3D.
   Musklerna som jobbar lyser rött i takt med rörelsen: huvudmuskler fullt, hjälpmuskler svagare (M3D).
   Byggs till fig3d.min.js med: npm run build:fig3d */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';

// Samma ordning som i tools/figure/build_mh.py (MUSCLES).
const MUSCLES = ['', 'chest', 'abs', 'back', 'traps', 'delt', 'rdelt', 'bi', 'tri', 'fore', 'quad', 'ham', 'glute', 'calf',
  'chestup', 'serratus', 'obl', 'lowback', 'rhomb', 'cuff', 'sdelt', 'brach', 'forex', 'adduct', 'abduct', 'hipflex', 'soleus', 'tibialis'];
const SECONDARY = .45;           // hjälpmusklerna lyser så här mycket av huvudmusklernas styrka
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), X = V(1, 0, 0), Z = V(0, 0, 1);

let renderer, scene, camera, toonGrad;
const act = new Float32Array(MUSCLES.length), uAct = {value: act};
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
    s.uniforms.uAct = uAct;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float aMuscle; attribute float aMw; attribute float aFs; uniform float uAct[${MUSCLES.length}];
      varying float vA; varying float vMw; varying float vS;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vA = uAct[int(aMuscle + .5)]; vMw = aMw; vS = aFs;
      transformed += objectNormal * vA * aMw * .004;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying float vA; varying float vMw; varying float vS;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float k = vA * smoothstep(.02, .6, vMw);
      float fib = .86 + .14 * smoothstep(-.7, .7, sin(vS));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.92, .12, .07) * fib, k * .7);
      diffuseColor.rgb *= 1. - .28 * vA * smoothstep(.0, .12, vMw) * (1. - smoothstep(.12, .3, vMw));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(.5, .03, .02) * k * .35;`);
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
    const P = n => rest[n].p;
    // 2D-figuren har benlängd TH+SH pixlar; det ger skalan meter per pixel
    const leg = P('RightUpLeg').distanceTo(P('RightLeg')) + P('RightLeg').distanceTo(P('RightFoot'));
    const m = {root, bones, rest, S: leg / (FG.TH + FG.SH), ankle: P('RightFoot').y, hipOff: P('Hips').clone().sub(P('RightUpLeg').clone().add(P('LeftUpLeg')).multiplyScalar(.5))};
    models[key] = m;
    return m;
  });
}

/* ── från 2D till 3D ── */
// Sidovy: figuren tittar åt höger i bilden = +Z i 3D. Närmaste armen och benet (el, wr, kn …) är höger sida.
// Framifrån: bildens högra sida (sh, el, wr …) är figurens vänstra sida = +X.
function mapper(front, S) {
  const pt = (p, x = 0) => front ? V((p[0] - 100) * S, (FG.FLOOR - p[1]) * S, x) : V(x, (FG.FLOOR - p[1]) * S, (p[0] - 100) * S);
  const dir = (a, b) => front ? V(b[0] - a[0], a[1] - b[1], 0).normalize() : V(0, a[1] - b[1], b[0] - a[0]).normalize();
  return {pt, dir};
}
// Vrid ett ben så att det pekar i riktning d, med böjaxeln axis (sidovy: X, framifrån: Z) hållen vinkelrät.
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
function frame(dir, axis, out) {
  const b = axis.clone().sub(dir.clone().multiplyScalar(axis.dot(dir)));
  if (b.lengthSq() < 1e-6) b.copy(Math.abs(dir.y) < .9 ? UP : Z);
  b.normalize();
  return out.makeBasis(dir, b, V().crossVectors(dir, b));
}
function aim(m, name, child, d, axis) {
  const b = m.bones[name], r = m.rest[name];
  const rd = m.rest[child].p.clone().sub(r.p).normalize();
  frame(rd, axis, _m1); frame(d, axis, _m2);
  _q.setFromRotationMatrix(_m2.multiply(_m1.transpose())).multiply(r.wq);
  b.parent.getWorldQuaternion(_pq);
  b.quaternion.copy(_pq.invert().multiply(_q));
  b.updateMatrixWorld(true);
}
// Tvåbens-IK: för handen (eller foten) till target, armbågen böjs mot pole.
function ik(m, up, lo, end, target, pole, axis) {
  const a = m.rest[up].p.distanceTo(m.rest[lo].p), b = m.rest[lo].p.distanceTo(m.rest[end].p);
  const s = m.bones[up].getWorldPosition(V()), t = target.clone().sub(s);
  const d = Math.min(t.length(), (a + b) * .999), n = t.normalize();
  const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x));
  const side = pole.clone().sub(n.clone().multiplyScalar(pole.dot(n))).normalize();
  const el = s.clone().addScaledVector(n, x).addScaledVector(side, h);
  aim(m, up, lo, el.clone().sub(s).normalize(), axis);
  aim(m, lo, end, s.addScaledVector(n, d).sub(el).normalize(), axis);
}
function restPose(m) {
  for (const [n, b] of Object.entries(m.bones)) b.quaternion.copy(m.rest[n].q);
}
function pose(m, D, J) {
  const front = D.v === 'f', {pt, dir} = mapper(front, m.S), ax = front ? Z : X;
  restPose(m);
  const hips = m.bones.Hips, hc = front ? J.hc : J.hp;
  // bålen
  // framifrån betyder kortare bål (tl < 1) att figuren fäller fram från höften, mot kameran
  const tl = front && D.A.tl, lean = d => tl ? V(d.x, d.y * tl, Math.sqrt(1 - tl * tl) * Math.abs(d.y)).normalize() : d;
  const trunk = front ? lean(dir(J.hc, J.shc)) : dir(J.hp, J.sh);
  aim(m, 'Hips', 'Neck', trunk, ax);
  const sh = front ? J.shc : J.sh;
  if (J.hd) aim(m, 'Neck', 'Head', tl ? V(0, .5, .87) : dir(sh, J.hd), ax);
  // armar och ben. Sidovy: lätt utåt så att armarna inte går genom kroppen
  const out = (d, sx) => front ? d : d.clone().add(V(sx * .12, 0, 0)).normalize();
  const limbs = front
    ? [['Left', 'sh', 'el', 'wr', 'hp', 'kn', 'an', 'to'], ['Right', 'sh2', 'el2', 'wr2', 'hp2', 'kn2', 'an2', 'to2']]
    : [['Right', 'sh', 'el', 'wr', 'hp', 'kn', 'an', 'to'], ['Left', 'sh', 'el2', 'wr2', 'hp', 'kn2', 'an2', 'to2']];
  for (const [s, S0, E, W, H, K, A, T] of limbs) {
    const sx = s === 'Left' ? 1 : -1;
    if (J[E]) aim(m, s + 'Arm', s + 'ForeArm', out(dir(J[S0], J[E]), sx), ax);
    if (J[W]) aim(m, s + 'ForeArm', s + 'Hand', out(dir(J[E], J[W]), sx * .5), ax);
    if (J[K]) aim(m, s + 'UpLeg', s + 'Leg', dir(J[H], J[K]), ax);
    if (J[A]) aim(m, s + 'Leg', s + 'Foot', dir(J[K], J[A]), ax);
    if (J[T]) aim(m, s + 'Foot', s + 'ToeBase', front ? V(0, -.35, 1).normalize() : dir(J[A], J[T]), ax);
  }
  // läge: höftleden på 2D-höften, sedan flyttas allt så att kontaktpunkterna hamnar rätt
  const want = pt(hc).add(m.hipOff);
  hips.parent.worldToLocal(want); hips.position.copy(want);
  m.root.updateMatrixWorld(true);
  const off = V(), anchors = D._anchors;
  for (const [j, bone] of anchors) off.add(pt(J[j]).sub(m.bones[bone].getWorldPosition(V())));
  if (anchors.length) off.divideScalar(anchors.length);
  if (D._feet) off.y = 0;
  hips.position.add(hips.parent.worldToLocal(m.bones.Hips.getWorldPosition(V()).add(off)).sub(hips.position));
  m.root.updateMatrixWorld(true);
  if (D._feet) {   // skorna står på golvet
    const y = Math.min(m.bones.RightFoot.getWorldPosition(V()).y, m.bones.LeftFoot.getWorldPosition(V()).y);
    m.root.position.y += m.ankle - y;
    m.root.updateMatrixWorld(true);
  }
  // stången på övre ryggen: händerna greppar stången axelbrett, armbågarna pekar ner
  const bar = D._barBack;
  if (bar) {
    const c = m.bones.RightArm.getWorldPosition(V()).add(V(0, -bar[2] * m.S, bar[1] * m.S)).setX(0);
    for (const [s, x] of [['Left', .26], ['Right', -.26]])
      ik(m, s + 'Arm', s + 'ForeArm', s + 'Hand', c.clone().setX(x), V(0, -1, -.4), ax);
  }
  // händerna i golvet ligger platt med fingrarna framåt
  if (!front) for (const [s, w] of [['Right', 'wr'], ['Left', 'wr2']]) {
    const h = m.bones[s + 'Hand'];
    if (J[w] && J[w][1] > FG.FLOOR - 12 && h) {
      const wp = h.getWorldPosition(V());
      if (wp.y < .12) aim(m, s + 'Hand', s + 'HandMiddle1', V(0, -.15, 1).normalize(), ax);
    }
  }
}
// Kontaktpunkter: leder som står still mellan start- och slutläge (2D), t.ex. fötterna i knäböj.
const JB = {an: 'RightFoot', an2: 'LeftFoot', wr: 'RightHand', wr2: 'LeftHand', hp: 'RightUpLeg', kn: 'RightLeg'};
function anchors(D) {
  if (D._anchors) return;
  const bb = (D.pr || []).find(p => p[0] === 'bb' && Array.isArray(p[1]) && p[1][0] === 'sh');
  if (bb && D.v !== 'f') D._barBack = bb[1];
  const front = D.v === 'f', A = D._A, B = D._B, list = [];
  const jb = front ? {an: 'LeftFoot', an2: 'RightFoot', wr: 'LeftHand', wr2: 'RightHand', hp: 'LeftUpLeg', kn: 'LeftLeg'} : JB;
  const still = j => A[j] && B[j] && Math.hypot(A[j][0] - B[j][0], A[j][1] - B[j][1]) < 3;
  D._feet = !D.nf && ['an', 'an2'].some(j => A[j] && A[j][1] > FG.FLOOR - 8 && still(j));
  for (const j of D._feet ? ['an', 'an2'] : ['hp', 'wr', 'wr2', 'an', 'an2', 'kn'])
    if (still(j)) list.push([j, jb[j]]);
  if (!list.length && !D._feet) list.push(['hp', jb.hp]);
  D._anchors = list;
}

/* ── redskap ── */
const MAT = {};
function mat(c) { return MAT[c] || (MAT[c] = new THREE.MeshToonMaterial({color: c, gradientMap: toonGrad})); }
const STEEL = 0x8a93a3, PAD = 0x2f3644, IRON = 0x353a44, HANDLE = 0x596273;
function box(c) { return new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(c)); }
function cyl(c) { return new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16), mat(c)); }
// lägg en låda eller cylinder mellan två punkter
function span(o, a, b, w, d) {
  const len = a.distanceTo(b) || 1e-3;
  o.position.copy(a).add(b).multiplyScalar(.5);
  o.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  o.scale.set(w, len, d ?? w);
}
function dumbbell() {
  const g = new THREE.Group(), bar = cyl(HANDLE), p1 = cyl(IRON), p2 = cyl(IRON);
  bar.scale.set(.016, .3, .016); p1.scale.set(.055, .07, .055); p2.scale.set(.055, .07, .055);
  p1.position.y = .12; p2.position.y = -.12; g.add(bar, p1, p2);
  return g;
}
function barbell() {
  const g = new THREE.Group(), bar = cyl(STEEL);
  bar.scale.set(.014, 1.6, .014); g.add(bar);
  for (const y of [-.62, .62, -.68, .68]) { const p = cyl(IRON); p.scale.set(.2, .05, .2); p.position.y = y; g.add(p); }
  return g;
}
function kettlebell() {
  const g = new THREE.Group(), b = new THREE.Mesh(new THREE.SphereGeometry(.09, 20, 14), mat(IRON));
  const h = new THREE.Mesh(new THREE.TorusGeometry(.055, .012, 8, 20, Math.PI), mat(IRON));
  b.position.y = -.1; h.position.y = -.02; g.add(b, h);
  return g;
}
// Bygg redskapen för en övning. Varje redskap får en update(J, m) som placerar det för bildrutan.
function props(D, m) {
  const front = D.v === 'f', {pt} = mapper(front, m.S), S = m.S, g = new THREE.Group(), ups = [];
  const one = !!(D.A.w2 || D.A.a2) && !front;                 // en arm jobbar (t.ex. enarmsrodd)
  const hands = front ? ['LeftHand', 'RightHand'] : one ? ['RightHand'] : ['RightHand', 'LeftHand'];
  const jb = front ? {wr: 'LeftHand', wr2: 'RightHand', el: 'LeftForeArm', el2: 'RightForeArm', kn: 'LeftLeg', kn2: 'RightLeg', an: 'LeftFoot', an2: 'RightFoot', sh: 'LeftArm', sh2: 'RightArm', hp: 'LeftUpLeg', hp2: 'RightUpLeg'}
    : {wr: 'RightHand', wr2: 'LeftHand', el: 'RightForeArm', el2: 'LeftForeArm', kn: 'RightLeg', kn2: 'LeftLeg', an: 'RightFoot', an2: 'LeftFoot', sh: 'RightArm', hp: 'RightUpLeg', hn: 'RightHand'};
  const wp = n => m.bones[n].getWorldPosition(V());
  const at = (v, J) => {                                       // 2D-punkt, ledens namn eller [led, dx, dy] -> 3D
    if (typeof v === 'string') return jb[v] ? wp(jb[v]) : pt(J[v]);
    if (Array.isArray(v) && typeof v[0] === 'string') {
      const b = jb[v[0]] ? wp(jb[v[0]]) : pt(J[v[0]]);
      return b.add(front ? V(v[1] * S, -v[2] * S, 0) : V(0, -v[2] * S, v[1] * S));
    }
    return pt(v);
  };
  const lat = (p, x) => front ? p : p.setX(x);
  const add = (o, f) => { g.add(o); ups.push(f); };
  for (const pr of D.pr || []) {
    const [k, ...a] = pr;
    if (k === 'seat') {
      const s = box(PAD), post = cyl(STEEL);
      add(s, () => { const c = pt([a[0], a[1] + 3.5]); s.position.copy(c); s.scale.set(front ? a[2] * S : .36, 7 * S, front ? .36 : a[2] * S); });
      add(post, () => span(post, pt([a[0], a[1] + 7]), pt([a[0], FG.FLOOR]), .025));
    } else if (k === 'bench') {
      const s = box(PAD); add(s, () => { const c = pt([(a[0] + a[1]) / 2, a[2] + 4]); s.position.copy(c); s.scale.set(front ? (a[1] - a[0]) * S : .3, 8 * S, front ? .3 : (a[1] - a[0]) * S); });
      for (const x of [a[0] + 8, a[1] - 8]) { const l = cyl(STEEL); add(l, () => span(l, pt([x, a[2] + 8]), pt([x, FG.FLOOR]), .022)); }
    } else if (k === 'back') {
      const s = box(PAD); add(s, J => span(s, at(a[0], J).setX(0), at(a[1], J).setX(0), front ? .3 : .36, 9 * S));
    } else if (k === 'ln') {
      const handle = typeof a[0] !== 'number' && typeof a[1] !== 'number' && [a[0], a[1]].every(v => Array.isArray(v) && v[0] === 'wr');
      if (handle) { const b = cyl(HANDLE); add(b, () => { const p = hands.map(wp), c = p[0].clone().add(p[p.length - 1]).multiplyScalar(.5); span(b, c.clone().setX(-.45), c.clone().setX(.45), .015); }); continue; }
      const pad = a[3] === 'fq', w = (a[2] || 4) * S;
      const xs = front || pad ? [0] : D._barBack ? [-.62, .62] : [-.28, .28];
      for (const x of xs) {
        const o = pad ? box(PAD) : cyl(STEEL);
        add(o, J => { const p = at(a[0], J), q = at(a[1], J); if (!front) { p.setX(x); q.setX(x); } pad ? span(o, p, q, front ? w : .34, w) : span(o, p, q, Math.max(.018, w / 2)); });
      }
    } else if (k === 'lev') {
      for (const h of front ? ['LeftHand'] : hands) {
        const l = cyl(STEEL), piv = cyl(PAD);
        add(l, J => { const q = wp(h), p = lat(at(a[0], J), q.x); span(l, p, q, .02); });
        add(piv, J => { const q = wp(h), p = lat(at(a[0], J), q.x); piv.position.copy(p); piv.quaternion.setFromUnitVectors(UP, X); piv.scale.set(.03, .06, .03); });
      }
    } else if (k === 'cab') {
      const targets = a[1] === 'wr2' ? [jb.wr2] : a[1] === 'wr' ? (front ? [jb.wr] : hands) : [null];
      for (const h of targets) {
        const c = cyl(0x23272f), pl = new THREE.Mesh(new THREE.SphereGeometry(.04, 12, 8), mat(STEEL));
        add(c, J => { const q = h ? wp(h) : at(a[1], J), p = lat(at(a[0], J), front ? 0 : hands.length > 1 ? 0 : q.x); if (!front && hands.length > 1) q.setX(0); span(c, p, q, .005); pl.position.copy(p); });
        add(pl, () => {});
      }
    } else if (k === 'grip') {
      for (const h of front ? [jb[a[0]] || 'LeftHand'] : hands) { const o = cyl(HANDLE); add(o, () => { const p = wp(h); span(o, p.clone().setX(p.x - .06), p.clone().setX(p.x + .06), .016); }); }
    } else if (k === 'db') {
      for (const h of front ? [jb[a[0]] || 'LeftHand', 'RightHand'] : hands) { const o = dumbbell(); add(o, () => { o.position.copy(wp(h)); o.quaternion.setFromUnitVectors(UP, X); }); }
    } else if (k === 'bb') {
      const o = barbell(); add(o, J => { if (D._barBack) { o.position.copy(at(a[0], J).setX(0)); o.quaternion.setFromUnitVectors(UP, X); return; } const p = hands.map(wp), c = p[0].clone().add(p[p.length - 1]).multiplyScalar(.5); c.x = 0; o.position.copy(c); o.quaternion.setFromUnitVectors(UP, X); });
    } else if (k === 'kb') {
      const o = kettlebell(); add(o, () => { const p = hands.map(wp), c = p[0].clone().add(p[p.length - 1]).multiplyScalar(.5); if (!front) c.x = 0; o.position.copy(c); });
    } else if (k === 'pad') {
      const o = cyl(PAD); add(o, J => { const c = at(a[0], J); if (!front && typeof a[0] !== 'string' && !Array.isArray(a[0])) c.setX(0); else if (!front) c.setX(0); o.position.copy(c); o.quaternion.setFromUnitVectors(UP, front ? Z : X); o.scale.set((a[1] || 6) * S, front ? .12 : .36, (a[1] || 6) * S); });
    } else if (k === 'plat') {
      const o = box(PAD); add(o, J => { const c = at(a[0], J); if (!front) c.setX(0); const ang = a[1] * Math.PI / 180, d = front ? V(Math.sin(ang), -Math.cos(ang), 0) : V(0, -Math.cos(ang), Math.sin(ang)), h = (a[2] || 40) / 2 * S; span(o, c.clone().addScaledVector(d, -h), c.clone().addScaledVector(d, h), front ? .5 : .4, 6 * S); });
    } else if (k === 'stk') {
      const o = box(IRON); add(o, () => { const c = pt([a[0], a[1] + a[2] / 2]); if (!front) c.setX(0); o.position.copy(c); o.scale.set(.3, a[2] * S, 18 * S); });
    } else if (k === 'box') {
      const o = box(PAD); add(o, () => { o.position.copy(pt([a[0] + a[2] / 2, a[1] + a[3] / 2])); o.scale.set(front ? a[2] * S : .4, a[3] * S, front ? .4 : a[2] * S); });
    } else if (k === 'bar') {
      const o = cyl(STEEL); add(o, J => { const c = at(a[0], J); span(o, c.clone().setX(-.6), c.clone().setX(.6), .016); });
    }
  }
  return {group: g, update: (J) => ups.forEach(f => f(J))};
}

/* ── ritning ── */
const views = new WeakMap();     // svg -> {canvas, ctx, ex, props, yaw, size}
function view(svg, n) {
  let v = views.get(svg);
  if (v && v.ex === n && v.canvas.isConnected) return v;
  const canvas = document.createElement('canvas');
  canvas.className = 'fig fig3d';
  canvas.setAttribute('aria-hidden', 'true');
  svg.parentNode.insertBefore(canvas, svg);
  svg.style.display = 'none';
  v = {canvas, ctx: canvas.getContext('2d'), ex: n, yaw: 0};
  // dra i sidled för att vrida figuren
  let x0 = null;
  canvas.addEventListener('pointerdown', e => { x0 = e.clientX; v.moved = false; });
  canvas.addEventListener('pointermove', e => { if (x0 == null) return; const d = e.clientX - x0; if (Math.abs(d) > 3) v.moved = true; v.yaw += d * .01; x0 = e.clientX; v.dirty = true; });
  addEventListener('pointerup', () => { x0 = null; });
  canvas.addEventListener('click', e => { if (v.moved) e.stopPropagation(); }, true);
  views.set(svg, v); svg._c3 = canvas;
  return v;
}
// o = {sex: 'f' | 'm', m: [[huvudmuskler], [hjälpmuskler]]} från appen
function draw(svg, D, c, J, o = {}) {
  const key = o.sex === 'f' ? 'kvinna' : 'man', m = models[key];
  if (!m) { if (!loading) loading = load(key).catch(e => { console.warn('3D-figuren kunde inte laddas', e); window.FIG3D.failed = true; }).finally(() => { loading = null; }); return false; }
  const n = svg.dataset.ex, v = view(svg, n);
  if (!m.root.parent) { for (const k in models) if (models[k].root.parent) scene.remove(models[k].root); scene.add(m.root); }
  if (v.model !== key || !v.props) {
    if (v.props) scene.remove(v.props.group);
    v.props = props(D, m); v.model = key;
    // bildutsnitt: figur och redskap i start- och slutläge
    anchors(D);
    const box3 = new THREE.Box3();
    for (const P of [D._A, D._B]) {
      pose(m, D, P); v.props.update(P);
      for (const b of Object.values(m.bones)) box3.expandByPoint(b.getWorldPosition(V()));
      v.props.group.updateMatrixWorld(true); box3.expandByObject(v.props.group);
    }
    box3.expandByScalar(.14); if (!D.nf) box3.min.y = Math.min(box3.min.y, 0);
    v.box = box3;
  }
  if (scene.userData.props !== v.props.group) { if (scene.userData.props) scene.remove(scene.userData.props); scene.add(v.props.group); scene.userData.props = v.props.group; }
  scene.getObjectByName('floor').visible = !D.nf;
  anchors(D);
  pose(m, D, J);
  v.props.update(J);
  // muskler: huvudmuskler fullt, hjälpmuskler svagare
  act.fill(0);
  const mm = o.m || [D.m || [], []];
  for (const k of mm[1]) { const i = MUSCLES.indexOf(k); if (i > 0) act[i] = Math.max(act[i], c.e * SECONDARY); }
  for (const k of mm[0]) { const i = MUSCLES.indexOf(k); if (i > 0) act[i] = c.e; }
  // kamera: sidovyer snett från höger sida, frontvyer snett framifrån
  const w = Math.max(1, Math.round(v.canvas.clientWidth * Math.min(devicePixelRatio, 2))), h = Math.max(1, Math.round(v.canvas.clientHeight * Math.min(devicePixelRatio, 2)));
  if (v.canvas.width !== w || v.canvas.height !== h) { v.canvas.width = w; v.canvas.height = h; }
  const sz = renderer.getSize(new THREE.Vector2());
  if (sz.x !== w || sz.y !== h) renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const yaw = (D.v === 'f' ? .35 : -1.05) + v.yaw, ctr = v.box.getCenter(V()), size = v.box.getSize(V());
  const rad = Math.max(size.x, size.z) * .5, t = Math.tan(camera.fov * Math.PI / 360);
  const dist = Math.max(size.y / 2 / t, (rad * 2) / 2 / (t * camera.aspect)) + rad;
  camera.position.set(ctr.x + Math.sin(yaw) * dist, ctr.y + dist * .12, ctr.z + Math.cos(yaw) * dist);
  camera.lookAt(ctr);
  renderer.render(scene, camera);
  v.ctx.clearRect(0, 0, w, h);
  v.ctx.drawImage(renderer.domElement, 0, 0);
  return true;
}

window.FIG3D = {draw, MUSCLES, failed: false, ready: () => !window.FIG3D.failed};
