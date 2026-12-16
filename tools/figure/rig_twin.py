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
# generatorer levererar meshen isärdelad vid texturens sömmar; svetsa så att bara riktiga lösa bitar blir kvar
bm0 = bmesh.new()
bm0.from_mesh(tw.data)
bmesh.ops.remove_doubles(bm0, verts=bm0.verts, dist=1e-6)
bm0.to_mesh(tw.data)
bm0.free()
tw.data.update()
tw.name = 'tvilling'
# CLEAN=1: modellen har redan fria armar (t.ex. TRELLIS.2), så reparationerna för hopvuxna händer hoppas över
CLEAN = bool(os.environ.get('CLEAN'))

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
for vox in (0.008, 0.011, 0.006, 0.014):  # värmevägningen hittar ibland ingen lösning; prova en annan voxelstorlek
    px = tw.copy()
    px.data = tw.data.copy()
    bpy.context.collection.objects.link(px)
    rm = px.modifiers.new('rm', 'REMESH')
    rm.mode, rm.voxel_size = 'VOXEL', vox
    bpy.context.view_layer.objects.active = px
    for o in bpy.context.selected_objects:
        o.select_set(False)
    px.select_set(True)
    bpy.ops.object.modifier_apply(modifier='rm')
    px.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    nw = sum(1 for v in px.data.vertices if v.groups)
    print('VIKTER kopia', vox, len(px.vertex_groups), nw, 'av', len(px.data.vertices))
    if nw > .95 * len(px.data.vertices) or vox == 0.014:
        break
    bpy.data.objects.remove(px)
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

# ---------- kroppsdelar: varje hörn hör till en del (huvud, bål, arm, ben) och följer bara den delens ben ----------
# Bild-till-3D smälter ihop det som rör vid varandra (händerna mot låren, armarna mot bålen, låren mot varandra).
# Delen avgörs av avståndet till närmaste ben i förhållande till delens tjocklek, så handflatan skiljs från låret.
def hairy(obj):
    """Hörn vars texturfärg är hår (mörk, ofärgad, inte blå)."""
    mat = obj.data.materials[0]
    img = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image)
    W_, H_ = img.size
    px_ = np.empty(W_ * H_ * 4, np.float32)
    img.pixels.foreach_get(px_)
    px_ = px_.reshape(H_, W_, 4)
    uv = obj.data.uv_layers.active.data
    col = np.zeros((len(obj.data.vertices), 3), np.float32)
    for poly in obj.data.polygons:
        for li in poly.loop_indices:
            u_, v_ = uv[li].uv
            col[obj.data.loops[li].vertex_index] = px_[min(H_ - 1, int(v_ * H_)), min(W_ - 1, int(u_ * W_)), :3]
    obj['_col'] = col.tolist()  # sparas för huddelningen nedan
    lum = col.mean(1)
    return (lum < .3) & (col.max(1) - col.min(1) < .2) & ~(col[:, 2] > col[:, 0] * 1.2)



HAND = lambda S: {S + 'Hand'}
ARMB = lambda S: {S + 'Arm', S + 'ForeArm', S + 'Hand', S + 'Shoulder'}
LEGB = lambda S: {S + 'UpLeg', S + 'Leg', S + 'Foot', S + 'ToeBase'}
SPINE = {'Hips', 'Spine', 'Spine1', 'Spine2'}
half_lo = max(abs(torso(armpit - .03)[0]), abs(torso(armpit - .03)[1]))


def chain_d(p, pts, r0, r1):
    """Minsta avstånd till kedjan pts, delat med tjockleken (r0 vid början, r1 vid slutet)."""
    tot = sum((b - a).length for a, b in zip(pts, pts[1:]))
    best, run = 1e9, 0.0
    for a, b in zip(pts, pts[1:]):
        ab = b - a
        t = max(0, min(1, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
        r = r0 + (r1 - r0) * (run + t * ab.length) / tot
        best = min(best, (a + ab * t - p).length / r)
        run += ab.length
    return best


def part_of(co, hr):
    x, y, z = co
    S = 'Left' if x > 0 else 'Right'
    if (hr and z > armpit - .05) or z > neck + .03:
        return 'head'
    if z >= armpit - .01:
        return 'upper'
    j = J[S]
    cand = {}
    if z > fingertip - .08:  # fingrarna mot låret syns inte i snitten; de går längre ner än den mätta fingertoppen
        cand['arm' + S] = chain_d(co, [j['Arm'], j['ForeArm'], j['Hand'], j['tip'], j['tip'] + (j['tip'] - j['Hand']).normalized() * .06], .055, .05)
    if z < crotch + .06:
        cand['leg' + S] = chain_d(co, [j['UpLeg'], j['Leg'], j['Foot']], .095, .055)
    if z > crotch - .04:
        d = torso(z)
        cand['torso'] = math.hypot(x / max((d[1] - d[0]) / 2, .05), (y - (d[2] + d[3]) / 2) / max((d[3] - d[2]) / 2, .05))
    if 'torso' in cand and abs(x) > half_lo + .04 and cand.get('arm' + S, 9) < 1.6:  # handflatan mot höften
        return 'arm' + S
    if cand.get('arm' + S, 9) < .8:  # nära handens/underarmens mittlinje: alltid arm
        return 'arm' + S
    if 'arm' + S in cand and z < j['Hand'].z + .03:
        # handen mot låret/höften: lårets insida rör aldrig handen och visar hur brett låret är;
        # det som sticker ut längre åt sidan än lårets spegelbild är hand
        ax = leg_x(z, S) if z < crotch else 0.0
        run = next((d for d in at(z) if d[0] <= ax <= d[1]), None)
        if run is not None:
            inner = min(run[0], run[1], key=lambda e: abs(e)) if z < crotch else -run[0] if S == 'Left' else run[1]
            half = abs(ax - inner)
            if abs(x) > abs(ax) + half * 1.05:
                return 'arm' + S
    return min(cand, key=cand.get)


def leg_x(z, S):
    """Benets mittlinje i sidled på höjden z (mellan höft och knä)."""
    a, b = J[S]['UpLeg'], J[S]['Leg']
    t = max(0, min(1, (a.z - z) / max(a.z - b.z, 1e-6)))
    return a.x + (b.x - a.x) * t


def labels():
    hr = hairy(tw)
    pt = [part_of(v.co, hr[i]) for i, v in enumerate(tw.data.vertices)]
    if os.environ.get('CUT'):
        # bara armar, tyg på benen: under armbågen är bara hudfärgade hörn arm, resten tar närmaste kropps-/benhörns del
        from mathutils.kdtree import KDTree as _KD
        col = np.array(tw['_col'])
        skin = (col[:, 0] > col[:, 1]) & (col[:, 1] > col[:, 2]) & (col[:, 0] - col[:, 2] > .12) & (col.mean(1) > .3)
        Vs = tw.data.vertices
        rest = [i for i in range(len(Vs)) if not pt[i].startswith('arm')]
        kd_ = _KD(len(rest))
        for k_, i in enumerate(rest):
            kd_.insert(Vs[i].co, k_)
        kd_.balance()
        n_ = 0
        for i, v in enumerate(Vs):
            if pt[i].startswith('arm') and v.co.z < min(J['Left']['ForeArm'].z, J['Right']['ForeArm'].z) and not skin[i]:
                pt[i] = pt[rest[kd_.find(v.co)[1]]]
                n_ += 1
        print('TYG från armen till kroppen', n_)
    return hr, pt


hair, part = labels()
# skär bort ytor som binder ihop delar som ska kunna röra sig var för sig, och slut hålen
elbow = min(J['Left']['ForeArm'].z, J['Right']['ForeArm'].z)
low = lambda v: v.co.z < elbow
bad_pair = lambda a_, b_: {a_[:3], b_[:3]} in ({'arm', 'leg'}, {'arm', 'tor'})  # handen/underarmen mot höft eller lår
orig = tw.copy()  # för att föra tillbaka bildverktygets ytnormaler efter snittet
orig.data = tw.data.copy()
bpy.context.collection.objects.link(orig)
bm = bmesh.new()
bm.from_mesh(tw.data)
bm.verts.ensure_lookup_table()
cut = [f for f in bm.faces if all(low(v) for v in f.verts)
       and any(bad_pair(part[a_.index], part[b_.index]) for a_ in f.verts for b_ in f.verts)] if not CLEAN or os.environ.get('CUT') else []
cutl = bm.verts.layers.int.new('cut')
PARTS = sorted(set(part))
partl = bm.verts.layers.int.new('part')
for v in bm.verts:
    v[partl] = PARTS.index(part[v.index])
for f in cut:
    for v in f.verts:
        v[cutl] = 1
bmesh.ops.delete(bm, geom=cut, context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
uvl = bm.loops.layers.uv.active
bnd = [e for e in bm.edges if e.is_boundary and all(v[cutl] for v in e.verts)]  # bara snittets egna hål
# hålen = sammanhängande kantringar; varje ring fylls med trianglar mot ringens mittpunkt
comp, seen = [], set()
for e in bnd:
    if e in seen:
        continue
    stack, ring = [e], []
    seen.add(e)
    while stack:
        x = stack.pop()
        ring.append(x)
        for v in x.verts:
            for y in v.link_edges:
                if y not in seen and y.is_boundary and all(w[cutl] for w in y.verts):
                    seen.add(y)
                    stack.append(y)
    comp.append(ring)
filled = []
cpart = {}
for ring in comp:
    # en solfjäder per kroppsdel, så att lagningen aldrig binder ihop två delar
    byp = {}
    for e in ring:
        if e.verts[0][partl] == e.verts[1][partl]:
            byp.setdefault(e.verts[0][partl], []).append(e)
    for pi_, es in byp.items():
      vs = {v for e in es for v in e.verts}
      if len(vs) < 3:
          continue
      c = bm.verts.new(sum((v.co for v in vs), Vector()) / len(vs))
      cpart[c] = PARTS[pi_]
      for e in es:
          lp = e.link_loops[0]  # befintliga ytans varv; den nya triangeln går åt andra hållet
          a_, b_ = lp.vert, lp.link_loop_next.vert
          try:
              f = bm.faces.new((b_, a_, c))
          except ValueError:
              continue
          for l2 in f.loops:  # en enda punkt i texturen: grannytans färg vid a_
              l2[uvl].uv = lp[uvl].uv
          filled.append(f)
bm.verts.index_update()
centers = {c.index: p_ for c, p_ in cpart.items()}  # mittpunkt -> dess kroppsdel
bm.to_mesh(tw.data)
bm.free()
tw.data.update()
nt = tw.modifiers.new('nt', 'DATA_TRANSFER')
nt.object = orig
nt.use_loop_data = True
nt.data_types_loops = {'CUSTOM_NORMAL'}
nt.loop_mapping = 'POLYINTERP_NEAREST'
bpy.context.view_layer.objects.active = tw
for o in bpy.context.selected_objects:
    o.select_set(False)
tw.select_set(True)
bpy.ops.object.modifier_move_to_index(modifier='nt', index=0)
bpy.ops.object.modifier_apply(modifier='nt')
bpy.data.objects.remove(orig)
tw.data.update()
print('SKURNA ytor', len(cut), 'lagade hål', len(comp), 'trianglar', len(filled))
hair, part = labels()
for c_, p_ in centers.items():
    part[c_] = p_
if CLEAN:
    # fria armar: under armbågen hänger underarm+hand ihop för sig; varje sådan bit får en enda del,
    # så att låret som handen vilar mot aldrig blir arm och handen aldrig blir lår
    from mathutils.kdtree import KDTree as _KD
    Vc = tw.data.vertices
    below = [v.co.z < elbow for v in Vc]
    cp = list(range(len(Vc)))

    def _r(i):
        while cp[i] != i:
            cp[i] = cp[cp[i]]
            i = cp[i]
        return i
    for e in tw.data.edges:
        a_, b_ = e.vertices
        if below[a_] and below[b_]:
            cp[_r(a_)] = _r(b_)
    cg = {}
    for i in range(len(Vc)):
        if below[i]:
            cg.setdefault(_r(i), []).append(i)
    fixed = 0
    for g in cg.values():
        arms = [part[i] for i in g if part[i].startswith('arm')]
        if len(arms) * 2 > len(g):  # armbit: allt blir den armen
            side = max(set(arms), key=arms.count)
            for i in g:
                if part[i] != side:
                    part[i], fixed = side, fixed + 1
    rest = [i for i in range(len(Vc)) if not part[i].startswith('arm')]
    kdc = _KD(len(rest))
    for k_, i in enumerate(rest):
        kdc.insert(Vc[i].co, k_)
    kdc.balance()
    for g in cg.values():
        arms = [i for i in g if part[i].startswith('arm')]
        if arms and len(arms) * 2 <= len(g):  # kropps-/benbit: armmärkta hörn tar närmaste icke-arm-del
            for i in arms:
                best_ = None
                for _, k_, _ in kdc.find_n(Vc[i].co, 6):
                    if rest[k_] in set(g):
                        best_ = part[rest[k_]]
                        break
                part[i] = best_ or part[rest[kdc.find(Vc[i].co)[1]]]
                fixed += 1
    print('FRIA ARMAR omdelade hörn', fixed)
# små lösa bitar efter snittet (fingertoppar som låg mot höften) följer handen om de ligger nära den
par = list(range(len(tw.data.vertices)))


def root(i):
    while par[i] != i:
        par[i] = par[par[i]]
        i = par[i]
    return i


for poly in tw.data.polygons:
    vs_ = list(poly.vertices)
    for w in vs_[1:]:
        par[root(w)] = root(vs_[0])
groups = {}
for i in range(len(par)):
    groups.setdefault(root(i), []).append(i)
from mathutils.kdtree import KDTree
small = [g for g in groups.values() if len(g) < 150]
smallset = {i for g in small for i in g}
kd = KDTree(len(par) - len(smallset))
for i, v in enumerate(tw.data.vertices):
    if i not in smallset:
        kd.insert(v.co, i)
kd.balance()
moved = 0
for g in small:  # hela biten följer den del vars yta ligger närmast (fingertopp -> hand, skräp inne i höften -> höften)
    votes = {}
    for i in g:
        _, k_, _ = kd.find(tw.data.vertices[i].co)
        votes[part[k_]] = votes.get(part[k_], 0) + 1
    best = max(votes, key=votes.get)
    cen = sum((tw.data.vertices[i].co for i in g), Vector()) / len(g)
    if not CLEAN and not best.startswith('arm') and fingertip - .1 < cen.z < elbow and abs(cen.x) > half_lo:
        # skräpbit mellan hand och höft som inte hör till handen: krymps till en punkt (osynlig)
        for i in g:
            tw.data.vertices[i].co = cen
        hidden_bits = globals().get('hidden_bits', 0) + 1
    for i in g:
        if part[i] != best:
            part[i] = best
            moved += 1
print('LÖSA bitar', sum(1 for g in groups.values() if len(g) < 150), 'flyttade hörn', moved, 'dolda', globals().get('hidden_bits', 0))
# ---------- handens färg som bildverktyget målat på höften/låret: ytorna får färgen från närmaste tygyta ----------
mat_ = tw.data.materials[0]
img_ = next(n.image for n in mat_.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image)
IW, IH = img_.size
pix_ = np.empty(IW * IH * 4, np.float32)
img_.pixels.foreach_get(pix_)
pix_ = pix_.reshape(IH, IW, 4)
uvd = tw.data.uv_layers.active.data


def face_col(poly):
    u_ = sum(uvd[li].uv[0] for li in poly.loop_indices) / poly.loop_total
    v_ = sum(uvd[li].uv[1] for li in poly.loop_indices) / poly.loop_total
    return pix_[min(IH - 1, max(0, int(v_ * IH))), min(IW - 1, max(0, int(u_ * IW))), :3]


skinlike = lambda c: c[0] > c[1] > c[2] and c[0] - c[2] > .12 and c.mean() > .3
zone = lambda co: fingertip - .1 < co.z < elbow and abs(co.x) > half_lo - .03
good, bad = [], []
for poly in tw.data.polygons:
    if CLEAN or any(part[vi][:3] not in ('leg', 'tor') for vi in poly.vertices):
        continue
    c = poly.center
    if fingertip - .15 < c.z < elbow + .05:
        (bad if zone(c) and skinlike(face_col(poly)) else good).append(poly)
kd2 = KDTree(len(good))
for k_, poly in enumerate(good):
    kd2.insert(poly.center, k_)
kd2.balance()
for poly in bad:
    _, k_, _ = kd2.find(poly.center)
    ref = good[k_]
    for li in poly.loop_indices:
        uvd[li].uv = uvd[ref.loop_indices[0]].uv
print('HANDFÄRG på höften omfärgad', len(bad), 'ytor')
ALLB = {b.name for b in rig.data.bones if b.use_deform}
ARMS = {b for b in ALLB if any(k in b for k in ('LeftArm', 'RightArm', 'ForeArm', 'Hand'))}  # med fingrarna
allowed = []
for i, v in enumerate(tw.data.vertices):
    pt = part[i]
    if CLEAN and (pt.startswith('leg') or (pt == 'torso' and v.co.z < armpit)):
        allowed.append(ALLB - ARMS)  # händerna hänger nära höften; höft och ben får aldrig följa armen
    elif v.co.z >= elbow or pt[:3] not in ('arm', 'leg', 'tor'):
        allowed.append(ALLB)
    elif pt.startswith('arm'):
        allowed.append({b for b in ARMS if pt[3:] in b})
    else:
        allowed.append(ALLB - ARMS)
print('DELAR', {k: part.count(k) for k in sorted(set(part))})
if os.environ.get('RIGDBG'):
    for S in ('Left', 'Right'):
        j = J[S]
        print('DBG', S, 'arm', tuple(round(c, 3) for c in j['Arm']), 'fore', tuple(round(c, 3) for c in j['ForeArm']), 'hand', tuple(round(c, 3) for c in j['Hand']), 'tip', tuple(round(c, 3) for c in j['tip']), 'fingertip', round(fingertip, 3), 'crotch', round(crotch, 3), 'half_lo', round(half_lo, 3))
    import collections
    sus = [(i, v.co) for i, v in enumerate(tw.data.vertices) if part[i] in ('torso', 'legLeft', 'legRight') and abs(v.co.x) > half_lo and fingertip - .06 < v.co.z < J['Left']['Hand'].z + .03]
    h = collections.Counter((part[i], round(co.z, 2), round(abs(co.x), 2)) for i, co in sus)
    print('DBG misstänkta', len(sus), sorted(h.items())[:60])

# ---------- bara kroppsdelens egna ben får dra i hörnet; hörn som blev utan vikt tas av närmaste tillåtna ben ----------
bonepos = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in rig.data.bones}
for nm in sorted({b for a_ in allowed for b in a_}) :
    if nm not in tw.vertex_groups:
        tw.vertex_groups.new(name=nm)
gname = {g.index: g.name for g in tw.vertex_groups}
gidx = {v_: k_ for k_, v_ in gname.items()}


def seg_d(p, a, b):
    ab = b - a
    t = max(0, min(1, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (a + ab * t - p).length


def restrict():
    n_ = 0
    for i, v in enumerate(tw.data.vertices):
        ok_ = allowed[i]
        keep = [g for g in v.groups if gname[g.group] in ok_ and g.weight > 1e-3]
        for g in [g for g in v.groups if gname[g.group] not in ok_]:
            tw.vertex_groups[g.group].remove([i])
        if not keep:
            b = min(ok_, key=lambda nm: seg_d(v.co, *bonepos[nm]))
            tw.vertex_groups[gidx[b]].add([i], 1.0, 'REPLACE')
            n_ += 1
    return n_


fixed = restrict()
bpy.context.view_layer.objects.active = tw
bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=.5, repeat=3, expand=0)
bpy.ops.object.mode_set(mode='OBJECT')
fixed += restrict()
print('OMVÄGDA', fixed)
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
print('VIKTER tvilling', sum(1 for v in tw.data.vertices if not v.groups), 'hörn utan vikt av', len(tw.data.vertices))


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
