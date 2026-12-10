/* Formkontroll för 3D-figuren: mäter varje övning i fem bildrutor mot tekniska regler
   (fötterna står still, knäna över tårna, stången över mitten av foten, djup, raka linjer m.m.).
   Körs i appen i webbläsaren: ladda filen och kör await formCheck('m') eller formCheck('f').
   Tom lista = inga fel. */
(() => {
  const sub = (a, b) => a.map((v, i) => v - b[i]), len = v => Math.hypot(...v);
  const mid = (...p) => p[0].map((_, i) => p.reduce((s, q) => s + q[i], 0) / p.length);
  const deg = r => r * 180 / Math.PI;
  const fromVert = v => deg(Math.acos(Math.abs(v[1]) / len(v)));
  const joint = (a, b, c) => { const u = sub(a, b), w = sub(c, b); return deg(Math.acos((u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / len(u) / len(w))); };
  const offLine = (p, a, b) => { const ab = sub(b, a), ap = sub(p, a), t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2); return len(sub(ap, ab.map(v => v * t))); };
  const cm = v => Math.round(v * 100);
  const OWN_FEET = ['Dumbbell Lunge', 'Dumbbell Step-Up', 'Bulgarian Split Squat', 'Cable Glute Kickback'];
  const SQUAT = ['Barbell Squat', 'Goblet Squat', 'Smith Machine Squat', 'Hack Squat Machine'];

  function rules(n, F) {
    const E = FIG3D.EX[n], bad = [], ts = Object.keys(F), A = F[0], B = F[1];
    const need = (ok, msg) => { if (!ok) bad.push(msg); };
    if (E.at === 'stand' && !OWN_FEET.includes(n)) {
      for (const s of ['Left', 'Right']) { const mv = Math.max(...ts.map(t => len(sub(F[t][s + 'Foot'], A[s + 'Foot'])))); need(mv < .02, `foten flyttar sig ${cm(mv)} cm`); }
      for (const t of ts) for (const s of ['Left', 'Right']) {
        // knät ska ligga i linje med tårna sett uppifrån, inte innanför
        const k = F[t][s + 'Leg'], h = F[t][s + 'UpLeg'], f = F[t][s + 'Foot'], toe = F[t][s + 'ToeBase'];
        if (len(sub(k, h)) > 0 && joint(h, k, f) < 150) { const dx = Math.abs(k[0]) - (Math.abs(f[0]) + (Math.abs(toe[0]) - Math.abs(f[0])) * Math.max(0, (k[2] - f[2]) / Math.max(.01, toe[2] - f[2]))); need(dx > -.03, `knät faller inåt ${cm(-dx)} cm (t=${t})`); }
      }
    }
    if (E.bal) for (const t of ts) { const L = F[t], mf = (L.LeftFoot[2] + L.RightFoot[2] + L.LeftToeBase[2] + L.RightToeBase[2]) / 4; need(Math.abs(L.com[2] - mf) < .03, `tyngdpunkten ${cm(L.com[2] - mf)} cm från mitten av foten (t=${t})`); }
    if (SQUAT.includes(n)) { const hip = mid(B.LeftUpLeg, B.RightUpLeg)[1], kn = mid(B.LeftLeg, B.RightLeg)[1]; need(hip < kn + .06, `för grunt: höften ${cm(hip - kn)} cm över knät`); }
    if (['Push-Up', 'Plank'].includes(n)) for (const t of ts) { const L = F[t], d = offLine(L.Hips, mid(L.LeftArm, L.RightArm), mid(L.LeftFoot, L.RightFoot)); need(d < .05, `höften ur linjen ${cm(d)} cm (t=${t})`); }
    if (['Pull-Up', 'Assisted Pull-Up'].includes(n)) need(B.Head[1] > B.load[1] - .02, 'hakan når inte upp till stången');
    if (['Hip Thrust Machine', 'Barbell Hip Thrust'].includes(n)) {
      need(90 - fromVert(sub(B.Spine2, B.Hips)) < 12, `bålen inte vågrät i toppen (${(90 - fromVert(sub(B.Spine2, B.Hips))).toFixed(0)}°)`);
      need(fromVert(sub(B.LeftFoot, B.LeftLeg)) < 15, `smalbenet inte lodrätt i toppen (${fromVert(sub(B.LeftFoot, B.LeftLeg)).toFixed(0)}°)`);
    }
    if (['Barbell Bench Press', 'Dumbbell Bench Press'].includes(n)) {
      need(fromVert(sub(A.LeftHand, A.LeftForeArm)) < 15, `underarmen inte lodrät i botten (${fromVert(sub(A.LeftHand, A.LeftForeArm)).toFixed(0)}°)`);
      const sh = mid(A.LeftArm, A.RightArm)[2], z = A.load[2], dz = Math.abs(z - sh); need((z - sh) * (z - A.Hips[2]) < 0 && dz > .1 && dz < .22, `stången inte över nedre bröstet i botten (${cm(dz)} cm från axlarna, ska vara 10–22)`);
      need(Math.abs(B.load[2] - mid(B.LeftArm, B.RightArm)[2]) < .06, 'stången inte över axlarna i toppen');
    }
    if (['Dumbbell Romanian Deadlift', 'Barbell Romanian Deadlift'].includes(n)) { const k = joint(B.LeftUpLeg, B.LeftLeg, B.LeftFoot); need(k > 148 && k < 172, `knävinkel ${k.toFixed(0)}° (lätt böjt = 150–170)`); }
    if (['Dumbbell Lunge', 'Bulgarian Split Squat'].includes(n)) { need(B.LeftLeg[1] < .16, `bakre knät ${cm(B.LeftLeg[1])} cm över golvet`); need(fromVert(sub(B.RightFoot, B.RightLeg)) < 30, `främre smalbenet lutar ${fromVert(sub(B.RightFoot, B.RightLeg)).toFixed(0)}°`); }
    if (['Dumbbell Biceps Curl', 'Hammer Curl', 'EZ-Bar Curl', 'Cable Biceps Curl'].includes(n)) for (const t of ts) { const a = fromVert(sub(F[t].RightForeArm, F[t].RightArm)); need(a < 22, `armbågen åker fram ${a.toFixed(0)}° (t=${t})`); }
    if (['Dumbbell Lateral Raise', 'Cable Lateral Raise', 'Machine Lateral Raise'].includes(n)) { const a = fromVert(sub(B.RightForeArm, B.RightArm)); need(a > 72 && a < 100, `överarmen ${a.toFixed(0)}° från lodrätt i toppen (ska vara ~90)`); }
    if (['Dumbbell Shoulder Press', 'Machine Shoulder Press'].includes(n)) need(Math.abs(B.RightHand[2] - B.RightArm[2]) < .08, 'händerna inte över axlarna i toppen');
    if (n === 'One-Arm Dumbbell Row') { const dy = B.load[1] - B.Hips[1]; need(dy > -.12 && dy < .06, `hanteln ska nå upp till höften (${cm(dy)} cm)`); }
    if (['Barbell Row', 'Seated Cable Row'].includes(n)) { const yz = v => [0, v[1], v[2]], d = offLine(yz(B.load), yz(B.Hips), yz(B.Spine2)); need(d < .3,   // mätt från ryggradens linje; bålen är 20–25 cm djup
      `vikten når inte kroppen i toppen (${cm(d)} cm)`); }
    return bad;
  }
  window.formCheck = async sex => {
    const key = sex === 'f' ? 'kvinna' : 'man';
    if (!FIG3D.models[key]) { const h = document.createElement('div'); h.innerHTML = '<svg class="fig" data-ex="Plank"></svg>'; document.body.appendChild(h);
      for (let k = 0; k < 80 && !FIG3D.draw(h.firstChild, FIGS.Plank, {t: 0, e: 0}, null, {sex}); k++) await new Promise(r => setTimeout(r, 250)); h.remove(); }
    const out = {};
    for (const n of Object.keys(FIGS)) { const F = {}; for (const t of [0, .25, .5, .75, 1]) F[t] = FIG3D.probe(key, n, t); const r = rules(n, F); if (r.length) out[n] = [...new Set(r.map(x => x.replace(/ \(t=[^)]*\)/, '')))]; }
    return out;
  };
})();
