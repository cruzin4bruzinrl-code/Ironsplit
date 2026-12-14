"""Gör en 3D-tvilling (GLB från bild-till-3D, en enda texturerad mesh) rörlig i appen.

Skelettet lånas från MakeHuman-figuren (samma Mixamo-namn som appen styr), och varje led flyttas in i tvillingens kropp
efter mätningar av tvillingens form: snitt på olika höjder visar ben, armar, armhålor, axlar, nacke och skor.
Huden vägs mot benen automatiskt (via en sluten kopia, så att vägningen alltid lyckas) och musklerna märks som förut.

Kör: blender -b -P tools/figure/rig_twin.py -- <tvilling.glb> <man_mh.blend> <ut.glb> [m|f]
"""
import bpy, bmesh, sys, os, math
import numpy as np
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_mh as mh  # noqa: E402  (muskelmärkningen)

a = sys.argv[sys.argv.index('--') + 1:]
SRC, RIGBLEND, OUT = a[0], a[1], a[2]
HEIGHT = 1.72 if (a[3] if len(a) > 3 else 'm') == 'm' else 1.64
P = 'mixamorig:'

bpy.ops.wm.open_mainfile(filepath=RIGBLEND)
rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
for o in [o for o in bpy.data.objects if o.type == 'MESH']:
    bpy.data.objects.remove(o)
old = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=SRC)
tw = next(o for o in bpy.data.objects if o not in old and o.type == 'MESH')
for o in [o for o in bpy.data.objects if o not in old and o is not tw]:
    bpy.data.objects.remove(o)
# lägg tvillingen med fötterna på golvet, mitt på, i rätt höjd, och bränn in transformen
mw = tw.matrix_world.copy()
tw.parent = None
tw.matrix_world = mw
bpy.context.view_layer.objects.active = tw
tw.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
V = np.array([v.co[:] for v in tw.data.vertices])
lo, hi = V.min(0), V.max(0)
s = HEIGHT / (hi[2] - lo[2])
off = Vector((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))
for v in tw.data.vertices:
    v.co = (v.co + off) * s
tw.data.update()
tw.name = 'tvilling'

# ---------- mätningar: täta ytpunkter, snitt i höjdled ----------
me = tw.data
me.calc_loop_triangles()
tri = np.array([[me.vertices[i].co[:] for i in t.vertices] for t in me.loop_triangles])
area = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1) / 2
rng = np.random.default_rng(1)
k = rng.choice(len(tri), 600000, p=area / area.sum())
u, w = rng.random(len(k)), rng.random(len(k))
f = u + w > 1
u[f], w[f] = 1 - u[f], 1 - w[f]
PT = tri[k, 0] + (tri[k, 1] - tri[k, 0]) * u[:, None] + (tri[k, 2] - tri[k, 0]) * w[:, None]
BIN = 0.004


def comps(z, band=0.006):
    """Sammanhängande delar i x på höjden z: [(x0, x1, y0, y1)] från vänster (−x) till höger."""
    q = PT[np.abs(PT[:, 2] - z) < band]
    if not len(q):
        return []
    b = np.floor(q[:, 0] / BIN).astype(int)
    occ = sorted(set(b))
    runs, cur = [], [occ[0]]
    for x in occ[1:]:
        if x - cur[-1] > 3:  # glipa större än ~1,2 cm
            runs.append(cur)
            cur = [x]
        else:
            cur.append(x)
    runs.append(cur)
    out = []
    for r in runs:
        m = (b >= r[0]) & (b <= r[-1])
        out.append((q[m, 0].min(), q[m, 0].max(), q[m, 1].min(), q[m, 1].max()))
    return out


Z = np.arange(0.005, HEIGHT - 0.005, 0.005)
C = [comps(z) for z in Z]
n = np.array([len(c) for c in C])
mid = lambda c: ((c[0] + c[1]) / 2, (c[2] + c[3]) / 2)
# grenen: högsta höjd under midjan där benen är två egna delar mellan armarna
legs2 = [i for i, c in enumerate(C) if Z[i] < HEIGHT * .55 and len([d for d in c if abs(mid(d)[0]) < .2 * HEIGHT and abs(mid(d)[0]) > .01]) >= 2
         and not any(d[0] < 0 < d[1] for d in c)]
crotch = Z[max(legs2)]
# armhålan: högsta höjd där armarna är egna delar utanför bålen
arm3 = [i for i, c in enumerate(C) if Z[i] > crotch and len(c) >= 3 and any(d[0] < 0 < d[1] for d in c)]
armpit = Z[max(arm3)]
fingertip = Z[min(arm3)]
# halsen: djupaste stället i profilen (mitt fram) mellan bröstet och hakan; håret på sidorna stör inte där
front = PT[np.abs(PT[:, 0]) < .025]
zs_ = np.arange(armpit + .03, armpit + (HEIGHT - armpit) * .6, .005)
prof = np.array([front[np.abs(front[:, 2] - z) < .006, 1].min() for z in zs_])
neck = float(zs_[int(np.argmax(prof))])
shtop = neck - .045 * HEIGHT / 1.72
head_top = HEIGHT
print('MÅTT gren', round(crotch, 3), 'armhåla', round(armpit, 3), 'fingertopp', round(fingertip, 3), 'axeltopp', round(shtop, 3), 'hals', round(neck, 3))


def at(z):
    return C[int(np.argmin(np.abs(Z - z)))]


def side_comp(z, sg, pick):
    """Delen på sidan sg (+1 vänster = +x) vald med pick: 'outer' eller 'leg'."""
    cs = [d for d in at(z) if mid(d)[0] * sg > 0 and not (d[0] < 0 < d[1])]
    if not cs:
        return None
    return max(cs, key=lambda d: abs(mid(d)[0])) if pick == 'outer' else min(cs, key=lambda d: abs(mid(d)[0]))


def torso(z):
    cs = [d for d in at(z) if d[0] < 0 < d[1]]
    return cs[0] if cs else max(at(z), key=lambda d: d[1] - d[0])


# ---------- leder ----------
J = {}
for sg, S in ((1, 'Left'), (-1, 'Right')):
    # armen: mittlinjen från armhålan ner till fingertopparna
    zs = np.arange(armpit - .01, fingertip, -.005)
    line = [(z, side_comp(z, sg, 'outer')) for z in zs]
    line = [(z, d) for z, d in line if d]
    cx = np.array([mid(d)[0] for _, d in line])
    cy = np.array([mid(d)[1] for _, d in line])
    cz = np.array([z for z, _ in line])
    dep = np.array([d[3] - d[2] for _, d in line])
    # handleden: smalaste stället (framifrån-bakåt) i nedre delen av armen
    lowr = np.where(cz < armpit - (armpit - fingertip) * .55)[0]
    lowr = lowr[cz[lowr] > fingertip + (armpit - fingertip) * .12]
    wi = lowr[np.argmin(dep[lowr])]
    W = Vector((cx[wi], cy[wi], cz[wi]))
    # axelleden: armens mittlinje förlängd upp till en bit under axeltoppen
    top = slice(0, max(3, len(cz) // 6))
    kx = np.polyfit(cz[top], cx[top], 1)
    sz = armpit + (shtop - armpit) * .55
    Sh = Vector((np.polyval(kx, sz), cy[0], sz))
    # armbågen: samma proportion som MakeHuman-armen
    E = Sh.lerp(W, .52)
    ei = int(np.argmin(np.abs(cz - E.z)))
    E = Vector((cx[ei], cy[ei] + .012, E.z))   # armbågen lite bakom armens mitt
    tip = Vector((cx[-1], cy[-1], fingertip + .01))
    J[S] = dict(Arm=Sh, ForeArm=E, Hand=W, tip=tip)
    # benet: höftled, knä, fotled, tår
    leg = lambda z: side_comp(z, sg, 'leg')
    hz = crotch + .05
    d = leg(crotch - .02)
    hip = Vector((mid(d)[0] * .95, 0, hz))
    # skon: där benet blir långt framåt-bakåt
    lz = np.arange(.005, crotch - .05, .005)
    ld = [(z, leg(z)) for z in lz]
    ld = [(z, d) for z, d in ld if d]
    L0 = max(d[3] - d[2] for z, d in ld[:6])
    ank_z = next(z for z, d in ld if d[3] - d[2] < L0 * .62)
    da = leg(ank_z)
    ank = Vector((mid(da)[0], mid(da)[1] + .01, ank_z * .75))
    shoe = ld[0][1]
    toe = Vector((ank.x, shoe[2] + (shoe[3] - shoe[2]) * .22, .03))
    toe_end = Vector((ank.x, shoe[2] + .01, .02))
    knee_z = ank.z + (hip.z - ank.z) * .53
    dk = leg(knee_z)
    knee = Vector((mid(dk)[0], mid(dk)[1] - .01, knee_z))
    hip.y = (mid(d)[1] + knee.y) / 2 + .01
    J[S].update(UpLeg=hip, Leg=knee, Foot=ank, ToeBase=toe, toe_end=toe_end)

tz = lambda z: mid(torso(z))
hips = Vector((0, tz(crotch + .08)[1] + .01, crotch + .07))
n_y = tz(neck)[1]
J['Hips'] = hips
J['Neck'] = Vector((0, (tz(shtop - .02)[1] + n_y) / 2 + .01, shtop - .02))
J['Head'] = Vector((0, n_y + .005, neck + .01))
J['HeadEnd'] = Vector((0, n_y, head_top))
sp = [J['Hips'].lerp(J['Neck'], f) for f in (.17, .38, .68)]
for nm, p in zip(('Spine', 'Spine1', 'Spine2'), sp):
    p.y = tz(p.z)[1] + .015
    J[nm] = p
for nm in ('Neck',):
    pass

# ---------- flytta benen i skelettet ----------
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
eb = rig.data.edit_bones
B = lambda nm: eb[P + nm]
old_hand = {}
for S in ('Left', 'Right'):
    h = B(S + 'Hand')
    base = h.head.copy()
    mid1 = B(S + 'HandMiddle1').head.copy()
    idx, pky = B(S + 'HandIndex1').head.copy(), B(S + 'HandPinky1').head.copy()
    tipm = B(S + 'HandMiddle3').tail.copy()
    old_hand[S] = (base, mid1, idx, pky, tipm,
                   {b.name: (b.head.copy(), b.tail.copy()) for b in eb if b.name.startswith(P + S + 'Hand')})


def frame(d, side):
    d = d.normalized()
    side = (side - d * side.dot(d)).normalized()
    return Matrix((d, side, d.cross(side))).transposed()


for sg, S in ((1, 'Left'), (-1, 'Right')):
    j = J[S]
    B(S + 'Shoulder').head = Vector((sg * .03, J['Spine2'].y, J['Neck'].z - .03))
    B(S + 'Shoulder').tail = j['Arm']
    B(S + 'Arm').head, B(S + 'Arm').tail = j['Arm'], j['ForeArm']
    B(S + 'ForeArm').head, B(S + 'ForeArm').tail = j['ForeArm'], j['Hand']
    # handen med fingrarna: MakeHuman-handen vriden och skalad så att den hänger längs tvillingens hand,
    # tummen framåt (−y) och handflatan in mot låret
    base, mid1, idx, pky, tipm, bones = old_hand[S]
    R0 = frame(tipm - base, pky - idx)
    R1 = frame(j['tip'] - j['Hand'], Vector((0, 1, 0)))
    sc = (j['tip'] - j['Hand']).length / (tipm - base).length
    M = R1 @ R0.inverted()
    for nm, (hd, tl) in bones.items():
        eb[nm].head = j['Hand'] + M @ (hd - base) * sc
        eb[nm].tail = j['Hand'] + M @ (tl - base) * sc
    B(S + 'UpLeg').head, B(S + 'UpLeg').tail = j['UpLeg'], j['Leg']
    B(S + 'Leg').head, B(S + 'Leg').tail = j['Leg'], j['Foot']
    B(S + 'Foot').head, B(S + 'Foot').tail = j['Foot'], j['ToeBase']
    B(S + 'ToeBase').head, B(S + 'ToeBase').tail = j['ToeBase'], j['toe_end']
chain = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadEnd']
for a_, b_ in zip(chain, chain[1:]):
    B(a_).head, B(a_).tail = J[a_], J[b_]
for b in eb:  # rullning: gör om efter flytten så att benens lokala axlar blir rimliga
    b.roll = 0
bpy.ops.armature.select_all(action='SELECT')
bpy.ops.armature.calculate_roll(type='GLOBAL_POS_Y')
bpy.ops.object.mode_set(mode='OBJECT')

# ---------- vägning: automatisk på en sluten kopia, sedan överförd ----------
px = tw.copy()
px.data = tw.data.copy()
bpy.context.collection.objects.link(px)
rm = px.modifiers.new('rm', 'REMESH')
rm.mode, rm.voxel_size = 'VOXEL', 0.008
bpy.context.view_layer.objects.active = px
for o in bpy.context.selected_objects:
    o.select_set(False)
px.select_set(True)
bpy.ops.object.modifier_apply(modifier='rm')
px.select_set(True)
rig.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
print('VIKTER kopia', len(px.vertex_groups), sum(1 for v in px.data.vertices if v.groups))
for vg in px.vertex_groups:
    tw.vertex_groups.new(name=vg.name)
dt = tw.modifiers.new('dt', 'DATA_TRANSFER')
dt.object = px
dt.use_vert_data = True
dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'
dt.layers_vgroup_select_src = 'ALL'
dt.layers_vgroup_select_dst = 'NAME'
bpy.context.view_layer.objects.active = tw
for o in bpy.context.selected_objects:
    o.select_set(False)
tw.select_set(True)
bpy.ops.object.modifier_apply(modifier='dt')
bpy.data.objects.remove(px)
tw.parent = rig
am = tw.modifiers.new('Armature', 'ARMATURE')
am.object = rig
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
print('VIKTER tvilling', sum(1 for v in tw.data.vertices if not v.groups), 'hörn utan vikt av', len(tw.data.vertices))

# ---------- ljus: bild-till-3D bakar in skuggan, så baksidan blir mörk. Ljusa upp efter ytans riktning bakåt,
# så mycket att linnet (blått) får samma ljushet bak som fram. ----------
def delight(obj):
    mat = obj.data.materials[0]
    img = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image)
    W_, H_ = img.size
    px_ = np.empty(W_ * H_ * 4, np.float32)
    img.pixels.foreach_get(px_)
    px_ = px_.reshape(H_, W_, 4)
    ny = np.full((H_, W_), np.nan, np.float32)
    pos = np.zeros((H_, W_, 3), np.float32)
    me_ = obj.data
    me_.calc_loop_triangles()
    uv = me_.uv_layers.active.data
    for t in me_.loop_triangles:
        q = np.array([uv[l].uv[:] for l in t.loops]) * (W_, H_)
        x0, y0 = np.floor(q.min(0)).astype(int)
        x1, y1 = np.ceil(q.max(0)).astype(int)
        if x1 - x0 > 1500 or y1 - y0 > 1500:
            continue
        gx, gy = np.meshgrid(np.arange(max(x0, 0), min(x1 + 1, W_)), np.arange(max(y0, 0), min(y1 + 1, H_)))
        a_, b_, c_ = q
        d = (b_[1] - c_[1]) * (a_[0] - c_[0]) + (c_[0] - b_[0]) * (a_[1] - c_[1])
        if abs(d) < 1e-9:
            continue
        l1 = ((b_[1] - c_[1]) * (gx + .5 - c_[0]) + (c_[0] - b_[0]) * (gy + .5 - c_[1])) / d
        l2 = ((c_[1] - a_[1]) * (gx + .5 - c_[0]) + (a_[0] - c_[0]) * (gy + .5 - c_[1])) / d
        inside = (l1 >= -.02) & (l2 >= -.02) & (1 - l1 - l2 >= -.02)
        ny[gy[inside], gx[inside]] = t.normal.y
        P3 = np.array([me_.vertices[i].co[:] for i in t.vertices])
        L = np.stack([l1[inside], l2[inside], 1 - l1[inside] - l2[inside]], -1)
        pos[gy[inside], gx[inside]] = L @ P3
    rgb = px_[..., :3]
    ok = ~np.isnan(ny)
    lum = rgb.mean(-1) + 1e-4
    fr, bk = ok & (ny < -.4), ok & (ny > .2)
    # linnet: blått, ovanför shortsen, på bålen. Framsidans ljusa blå visar var linnet slutar.
    blue = (rgb[..., 2] > rgb[..., 0] * 1.3) & (rgb[..., 2] >= rgb[..., 1])
    tank_f = fr & blue & (lum > .3) & (np.abs(pos[..., 0]) < .2)
    waist = np.percentile(pos[..., 2][tank_f & (np.abs(pos[..., 0]) < .08) & (lum > .35)], 5)  # linnets nederkant mitt fram
    zz = np.clip(((pos[..., 2] - Z[0]) / .005).round().astype(int), 0, len(Z) - 1)
    # bålens halva bredd; ovanför armhålan räknas armarna in i snittet, så där gäller bredden strax under armhålan
    half = np.array([max(abs(torso(min(z, armpit - .03))[0]), abs(torso(min(z, armpit - .03))[1])) for z in Z])
    tank = ok & blue & (pos[..., 2] > waist) & (pos[..., 2] < neck + .03) & (np.abs(pos[..., 0]) < np.where(pos[..., 2] < armpit, half[zz] + .005, .25))
    col = np.median(rgb[tank_f], 0)
    def recolor(mask, col, keep):
        """Färgen col med texturens egna ljusskiftningar (sömmar, veck); framsidan behåller andelen keep av sin färg."""
        for side, kp in ((mask & fr, keep), (mask & ~fr, 0.0)):
            if side.any():
                k_ = np.clip(lum[side] / np.median(lum[side]), .8, 1.15)[:, None]
                rgb[side] = rgb[side] * kp + col * k_ * (1 - kp)
    recolor(tank, col, .5)
    # blåa fläckar i håret (verktyget gissar ibland fel bakom huvudet) får hårets färg
    head_ = ok & (pos[..., 2] > neck - .04) & ~tank
    hairish = head_ & ~blue & (lum < .35) & (rgb.max(-1) - rgb.min(-1) < .25)
    if hairish.any():
        recolor(head_ & blue & (rgb[..., 2] - rgb[..., 0] > .08), np.median(rgb[hairish], 0), 0.0)
    # huden: varm ton; baksidan får framsidans hudton
    skin = ok & (rgb[..., 0] > rgb[..., 1]) & (rgb[..., 1] > rgb[..., 2]) & (rgb[..., 0] - rgb[..., 2] > .08) & ~tank
    # armarna utanför bålen är hud, vilken färg verktyget än har gissat där
    skin |= ok & ~tank & (np.abs(pos[..., 0]) > half[zz] + .01) & (pos[..., 2] > fingertip) & (pos[..., 2] < shtop)
    scol = np.median(rgb[skin & fr & (lum > np.median(lum[skin & fr]) * .8)], 0)
    recolor(skin & (pos[..., 2] < HEIGHT * .72), scol, 1.0)   # ansiktet (högre upp) lämnas orört
    px_[..., :3] = np.clip(rgb, 0, 1)
    print('LJUS linne', np.round(col, 3), 'midja', round(float(waist), 3), 'hud', np.round(scol, 3))
    img.pixels.foreach_set(px_.ravel())
    img.pack()


delight(tw)

# ---------- proportioner: tecknade armar är för korta för att nå över det stora huvudet ----------
ARM_K, HEAD_K = 1.22, 0.9
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='POSE')
pb = rig.pose.bones
for S in ('Left', 'Right'):
    pb[P + S + 'Arm'].scale = (1, ARM_K, 1)
    pb[P + S + 'ForeArm'].scale = (1, ARM_K, 1)
    rig.data.bones[P + S + 'ForeArm'].inherit_scale = 'NONE'
    rig.data.bones[P + S + 'Hand'].inherit_scale = 'NONE'
pb[P + 'Head'].scale = (HEAD_K,) * 3
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.update()
bpy.context.view_layer.objects.active = tw
bpy.ops.object.modifier_apply(modifier='Armature')
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='POSE')
bpy.ops.pose.armature_apply(selected=False)
bpy.ops.object.mode_set(mode='OBJECT')
for b in rig.data.bones:
    b.inherit_scale = 'FULL'
am = tw.modifiers.new('Armature', 'ARMATURE')
am.object = rig
bpy.context.view_layer.objects.active = tw

# ---------- muskler ----------
ids, mwt, fs = mh._muscle_attrs(tw, rig)
at_ = tw.data.attributes
at_.new('_muscle', 'FLOAT', 'POINT').data.foreach_set('value', [float(i) for i in ids])
at_.new('_mw', 'FLOAT', 'POINT').data.foreach_set('value', mwt)
at_.new('_fs', 'FLOAT', 'POINT').data.foreach_set('value', fs)
print('MUSKLER', {m: ids.count(i) for i, m in enumerate(mh.MUSCLES) if i})
tw.data.materials[0].name = 'ir_twin'
bpy.ops.object.shade_smooth()

bpy.ops.wm.save_as_mainfile(filepath=OUT.replace('.glb', '.blend'))
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_skins=True, export_animations=False, export_morph=False,
                          export_attributes=True)
print('KLART', OUT)
