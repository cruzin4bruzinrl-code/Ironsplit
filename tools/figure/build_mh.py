"""Bygger IronSplits träningsfigurer med MakeHuman (MPFB 2) i Blender.

Kör:  blender -b -P tools/figure/build_mh.py -- <utmapp> [<asset-pack.zip>] [render]
Kräver tillägget MPFB 2 och MakeHumans CC0-paket (makehuman_system_assets_cc0.zip).
Skelettet är MPFB:s Mixamo-rigg, så Mixamo känner igen det och animationerna passar direkt.
"""
import bpy, bmesh, sys, os, math, zipfile
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.locationservice import LocationService
from bl_ext.user_default.mpfb.services.assetservice import AssetService

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'figur_ut')
PACK = next((a for a in argv if a.endswith('.zip')), None)
RENDER = 'render' in argv

DATA = LocationService.get_user_data()
if PACK and not os.path.exists(os.path.join(DATA, 'clothes', 'shoes06')):
    with zipfile.ZipFile(PACK) as z:
        z.extractall(DATA)
    AssetService.update_all_asset_lists()


def asset(kind, name, ext='.mhclo'):
    d = os.path.join(DATA, kind, name)
    return os.path.join(d, next(f for f in os.listdir(d) if f.endswith(ext)))


FIG = {
    'man': dict(macro={'gender': 1.0, 'age': 0.45, 'muscle': 0.72, 'weight': 0.5, 'proportions': 1.0, 'height': 0.55,
                       'cupsize': 0.5, 'firmness': 0.5, 'race': {'caucasian': 1.0, 'asian': 0.0, 'african': 0.0}},
                hair='short02', eyebrows='eyebrow001', hair_rgb=(0.30, 0.18, 0.09), skin='young_caucasian_male', suit='male_casualsuit06'),
    'kvinna': dict(macro={'gender': 0.0, 'age': 0.45, 'muscle': 0.62, 'weight': 0.45, 'proportions': 1.0, 'height': 0.5,
                          'cupsize': 0.5, 'firmness': 0.6, 'race': {'caucasian': 1.0, 'asian': 0.0, 'african': 0.0}},
                   hair='ponytail01', eyebrows='eyebrow010', hair_rgb=(0.42, 0.25, 0.12), skin='young_caucasian_female', suit='female_casualsuit02'),
}


def build(key):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    c = FIG[key]
    body = HumanService.create_human(macro_detail_dict=c['macro'])
    body.name = key
    # tecknad stil: lite större huvud och ögon, ett litet leende
    tdir = LocationService.get_mpfb_data('targets')
    for cat, name, w in (('head', 'head-scale-vert-incr', .6), ('head', 'head-scale-horiz-incr', .55),
                         ('head', 'head-scale-depth-incr', .45), ('eyes', 'l-eye-scale-incr', 1.0),
                         ('eyes', 'r-eye-scale-incr', 1.0), ('mouth', 'mouth-angles-up', .7)):
        TargetService.load_target(body, os.path.join(tdir, cat, name + '.target.gz'), weight=w)
    HumanService.add_builtin_rig(body, 'mixamo')
    HumanService.set_character_skin(asset('skins', c['skin'], '.mhmat'), body, skin_type='MAKESKIN')
    for kind, name in (('eyes', 'high-poly'), ('eyebrows', c['eyebrows'])) + ((('eyelashes', 'eyelashes01'),) if key == 'kvinna' else ()) + (
                       ('hair', c['hair']), ('clothes', c['suit']), ('clothes', 'shoes06')):
        try:
            HumanService.add_mhclo_asset(asset(kind, name), body, asset_type=kind.capitalize(), subdiv_levels=0)
        except Exception as e:
            print('MISSLYCKADES', kind, name, e)
    finish(body, c['suit'], c['hair_rgb'])
    muscles(body)
    return body


COL = {'skin': (0.93, 0.66, 0.5), 'lips': (0.8, 0.45, 0.4), 'tank': (0.1, 0.42, 0.95), 'shorts': (0.04, 0.07, 0.24),
       'sock': (0.96, 0.96, 0.96), 'shoe': (0.08, 0.32, 0.85)}


def flat(name):
    m = bpy.data.materials.get('ir_' + name) or bpy.data.materials.new('ir_' + name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*COL[name], 1)
    b.inputs['Roughness'].default_value = 0.7
    return m


def textured(old):
    """Byter MPFB:s nodträd mot en enkel Principled med samma bild, så att glTF-exporten förstår den."""
    img = next((n.image for n in old.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and 'diffuse' in n.image.name.lower()), None) \
        or next((n.image for n in old.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image), None)
    m = bpy.data.materials.new(old.name + '_ir')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.8
    if img:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img
        nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
        nt.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    return m


def cut_level(bm, field, keep=lambda v: False):
    """Tar bort allt där field(co) > 0 med en ren kant: kanter som korsar nollnivån delas exakt där."""
    val = {v: field(v.co) for v in bm.verts if not keep(v)}
    edges = [e for e in bm.edges if all(v in val for v in e.verts) and (val[e.verts[0]] > 0) != (val[e.verts[1]] > 0)]
    new = set()
    for e in edges:
        a, b = e.verts
        t = val[a] / (val[a] - val[b])
        ne, nv = bmesh.utils.edge_split(e, a, t)
        val[nv] = 0.0
        new.add(nv)
    for f in list({f for v in new for f in v.link_faces}):
        vs = [v for v in f.verts if v in new]
        if len(vs) == 2 and not any(e for e in vs[0].link_edges if e.other_vert(vs[0]) is vs[1]):
            bmesh.ops.connect_verts(bm, verts=vs)
    bmesh.ops.delete(bm, geom=[v for v, x in val.items() if x > 1e-6 and v.is_valid], context='VERTS')


def _px(img):
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def _new(name, a):
    im = bpy.data.images.new(name, a.shape[1], a.shape[0], alpha=True)
    im.pixels.foreach_set(a.ravel())
    im.pack()
    return im


def flat_color(img, rgb):
    """Tecknat hår: en enda färg, bildens alfa behåller formen på hårslingorna."""
    a = _px(img).copy()
    a[..., :3] = rgb
    return _new(img.name + '_toon', a)


def white_socks(img):
    """Strumporna i skotexturen är gråa: gör ljusa, ofärgade pixlar helt vita."""
    a = _px(img).copy()
    rgb = a[..., :3]
    grey = (rgb.max(-1) - rgb.min(-1) < 0.14) & (rgb.mean(-1) > 0.3)
    rgb[grey] = 0.97
    return _new(img.name + '_vit', a)


def cartoon_eye(img):
    """Tecknade ögon i samma layout som MakeHumans ögontextur (två ögon i bilden)."""
    a = _px(img).copy()
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w]).reshape(2, 1, 1)
    a[..., :3] = 0.97
    for cx, cy in ((0.285, 0.297), (0.707, 0.719)):  # irisarnas mitt (u, v), v räknas nedifrån
        r = np.hypot(x - cx, y - cy)
        a[r < 0.135, :3] = (0.24, 0.13, 0.06)
        a[r < 0.06, :3] = 0.02
        hl = np.hypot(x - cx + 0.04, y - cy - 0.045)
        a[hl < 0.03, :3] = 1.0
    return _new(img.name + '_toon', a)


def bone_w(o, v, names):
    return sum(g.weight for g in v.groups if o.vertex_groups[g.group].name in names)


ARM = {f'mixamorig:{s}{p}' for s in ('Left', 'Right') for p in ('Arm', 'ForeArm', 'Hand')}


def finish(body, suit, hair_rgb):
    rig = body.parent
    TargetService.bake_targets(body)
    hip = rig.data.bones['mixamorig:LeftUpLeg'].head_local.z
    knee = rig.data.bones['mixamorig:LeftLeg'].head_local.z
    hem = knee + 0.5 * (hip - knee)
    kids = {o.name.split('.', 1)[1]: o for o in rig.children if o.type == 'MESH' and '.' in o.name}

    # T-shirt -> linne, jeans -> shorts
    cl = kids[suit]
    cl.data.materials.clear()
    cl.data.materials.append(flat('tank'))
    cl.data.materials.append(flat('shorts'))
    bm = bmesh.new()
    bm.from_mesh(cl.data)
    bm.verts.ensure_lookup_table()
    comps, seen = [], set()
    for v in bm.verts:
        if v.index in seen:
            continue
        st, comp = [v], []
        while st:
            x = st.pop()
            if x.index in seen:
                continue
            seen.add(x.index)
            comp.append(x)
            st += [e.other_vert(x) for e in x.link_edges]
        comps.append(comp)
    # delar vars mitt ligger över höften hör till tröjan, resten till byxorna
    pants = {v for c in comps if sum(v.co.z for v in c) / len(c) < hip + 0.04 for v in c}
    pf = {f for v in pants for f in v.link_faces}
    for f in bm.faces:
        f.material_index = 1 if f in pf else 0
    # ärmhål: skär längs nollnivån av ett fält kring axelleden. Ärmen bort, bålen under armhålan kvar.
    for side in ('Left', 'Right'):
        bn = rig.data.bones[f'mixamorig:{side}Arm']
        d = bn.tail_local - bn.head_local
        d.z = 0
        d.normalize()
        c = bn.head_local - d * 0.03
        field = lambda co: (co - c).dot(d) - 0.35 * max(0.0, c.z - co.z)
        cut_level(bm, field, keep=lambda v: v in pants)
    pants = {v for v in bm.verts if v.is_valid and any(f.material_index == 1 for f in v.link_faces)}
    g = list({e for v in pants for e in v.link_edges}) + list(pants) + list({f for v in pants for f in v.link_faces})
    bmesh.ops.bisect_plane(bm, geom=g, plane_co=(0, 0, hem), plane_no=(0, 0, 1), clear_inner=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for v in bm.verts:  # 3 mm ut från huden så att den inte sticker igenom
        v.co += v.normal * 0.003
    bm.to_mesh(cl.data)
    bm.free()

    # skor + strumpor: lägre delar blå sko, övre vit strumpa
    sh = kids['shoes06']  # blå sneakers med vita strumpor, behåller sin textur

    # kroppen: visa huden där plaggen klippts bort, ta sedan bort dolda delar på riktigt
    # huden döljs bara där tyget fortfarande täcker den, med marginal mot klippkanterna
    vg = body.vertex_groups
    dg = vg['Delete.' + suit]
    tree = BVHTree.FromObject(cl, bpy.context.evaluated_depsgraph_get())
    edge_pts = [v.co.copy() for v in cl.data.vertices]
    bmc = bmesh.new()
    bmc.from_mesh(cl.data)
    border = KDTree(len(bmc.verts))
    for v in bmc.verts:
        if v.is_boundary:
            border.insert(v.co, v.index)
    border.balance()
    bmc.free()
    for v in body.data.vertices:
        hit = tree.find_nearest(v.co)
        covered = hit[0] is not None and hit[3] < 0.03 and border.find(v.co)[2] > 0.02
        if not covered or bone_w(body, v, ARM) > 0.02 or v.co.z < hem + 0.03:
            dg.remove([v.index])
    hide_groups = {vg['Delete.' + suit].index, vg['Delete.shoes06'].index}
    keep = vg['body'].index
    bm = bmesh.new()
    bm.from_mesh(body.data)
    dl = bm.verts.layers.deform.active
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if keep not in v[dl] or any(v[dl].get(i, 0) > 0.5 for i in hide_groups)], context='VERTS')
    bm.to_mesh(body.data)
    bm.free()
    for m in [m for m in body.modifiers if m.type == 'MASK']:
        body.modifiers.remove(m)
    skin = flat('skin')
    lips = flat('lips')
    mats = [m.name.split('.')[-1] for m in body.data.materials]
    body.data.materials.clear()
    body.data.materials.append(skin)
    body.data.materials.append(lips)
    for p in body.data.polygons:
        p.material_index = 1 if mats[p.material_index] == 'lips' else 0
    # hår, ögon, ögonbryn och fransar behåller sina texturer
    for name, o in kids.items():
        if o is cl:
            continue
        for i, m in enumerate(o.data.materials):
            o.data.materials[i] = nm = textured(m)
            t = next((n for n in nm.node_tree.nodes if n.type == 'TEX_IMAGE'), None)
            if t and name == 'high-poly':
                t.image = cartoon_eye(t.image)
            elif t and name == 'shoes06':
                t.image = white_socks(t.image)
            elif t:
                t.image = flat_color(t.image, hair_rgb if 'eye' not in name else (0.12, 0.07, 0.04))
    for o in rig.children:
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.shade_smooth()


# Samma nycklar som appens övningslista (FIGS[..].m). Index 0 = ingen muskel.
MUSCLES = ['', 'chest', 'abs', 'back', 'traps', 'delt', 'rdelt', 'bi', 'tri', 'fore', 'quad', 'ham', 'glute', 'calf',
           # mindre muskler som hjälper till eller stabiliserar
           'chestup', 'serratus', 'obl', 'lowback', 'rhomb', 'cuff', 'sdelt', 'brach', 'forex',
           'adduct', 'abduct', 'hipflex', 'soleus', 'tibialis']


def _axis(rig, name):
    b = rig.data.bones['mixamorig:' + name]
    return b.head_local, b.tail_local


TORSO = {'Spine', 'Spine1', 'Spine2', 'Hips', 'Shoulder', 'Neck'}
LIMB = {'delt', 'rdelt', 'bi', 'tri', 'fore', 'quad', 'ham', 'calf'}
FIBER_GAP = 0.013  # avstånd mellan fiberlinjerna (m)


def _soft(d, edge=0.025):
    """Avstånd innanför kanten -> 0..1 med mjuk övergång."""
    return min(1.0, max(0.0, d / edge))


def _region(edge, *d):
    """Muskelns form: produkten av mjuka kanter ger rundade hörn i stället för rektanglar."""
    w = 1.0
    for x in d:
        w *= _soft(x, edge)
    return w ** 0.7


def _fan(co, ox, oz, sx, r=0.12):
    """Fiberkoordinat för solfjäderformade muskler: vinkeln runt muskelns fäste."""
    return math.atan2(co.z - oz, (ox - co.x) * sx) * r / FIBER_GAP * 2 * math.pi


def _lerp(a, b, t):
    return a + (b - a) * min(1.0, max(0.0, t))


def _torso(rig, co, nrm):
    """Bålens muskler med anatomisk form kring skelettets landmärken. Ger (muskel, styrka, fiberkoordinat)."""
    arm = _axis(rig, 'LeftArm')[0]
    hz, nz, az = _axis(rig, 'Hips')[0].z, _axis(rig, 'Neck')[0].z, arm.z
    sc = arm.x / 0.208                      # smalare axlar på kvinnan
    sx = 1 if co.x > 0 else -1
    X, z = abs(co.x) / sc, co.z
    side = abs(nrm.x) > 0.6
    front = nrm.y < 0
    lines = lambda u: u / FIBER_GAP * 2 * math.pi
    out = []
    if side or front:
        # sneda bukmusklerna: bålens sidor mellan revben och höft, fibrer snett
        zt = az - 0.2
        out.append(('obl', _region(0.035, X - 0.075, zt - z, z - (hz + 0.0)) * (1.0 if side or X > 0.09 else 0.0),
                    lines(X * 0.7 + z * 0.7)))
        # serratus: "fingrar" på revbenen under armhålan
        out.append(('serratus', 1.15 * _region(0.03, X - 0.12, az - 0.09 - z, z - (az - 0.23)), _fan(co, sx * 0.15 * sc, az - 0.05, sx)))
    if front and not side:
        # stora bröstmuskeln: solfjäder från bröstbenet ut mot armhålan, nedre kanten stiger utåt. Övre delen egen.
        low = az - 0.2 + 0.5 * (X - 0.01)
        w = _region(0.035, X - 0.012, 0.185 - X, az + 0.02 - z, z - low)
        fan = _fan(co, sx * 0.175 * sc, az - 0.04, sx)
        out.append(('chestup' if z > az - 0.035 else 'chest', w, fan))
        # raka bukmuskeln: sex rutor med linea alba i mitten och tre tvärgående senor
        top, bot = az - 0.175, hz + 0.02
        w = _region(0.03, 0.075 - X, z - bot, top - z)
        w *= _soft(X - 0.004, 0.008)
        for f in (0.26, 0.5, 0.74):
            w *= _soft(abs(z - (top - (top - bot) * f)) - 0.003, 0.008)
        out.append(('abs', w, 0.0))
    if not front:
        # trapezius: drake från nacken ut mot axlarna och ner mellan skulderbladen
        ztop, zmid, zbot = nz + 0.06, az + 0.01, az - 0.21
        width = _lerp(0.17, 0.035, (z - zmid) / (ztop - zmid)) if z > zmid else _lerp(0.17, 0.0, (zmid - z) / (zmid - zbot))
        out.append(('traps', _region(0.035, width - X, z - zbot, ztop - z), _fan(co, sx * 0.17 * sc, az + 0.01, sx)))
        # rhomboideus: mellan skulderbladen
        out.append(('rhomb', 1.2 * _region(0.03, X - 0.015, 0.08 - X, az - 0.06 - z, z - (az - 0.17)), _fan(co, sx * 0.1 * sc, az - 0.02, sx)))
        # rotatorkuffen (infraspinatus, teres): på skulderbladet
        out.append(('cuff', 1.2 * _region(0.03, X - 0.09, 0.165 - X, az - 0.035 - z, z - (az - 0.13)), _fan(co, sx * 0.18 * sc, az - 0.03, sx)))
        # latissimus: V från armhålan ner mot ländryggen
        zt, zb = az - 0.06, hz + 0.08
        t = (zt - z) / (zt - zb)
        inner, outer = _lerp(0.08, 0.05, t), _lerp(0.17, 0.09, t)
        out.append(('back', _region(0.035, X - inner, outer - X, zt - z, z - zb), _fan(co, sx * 0.15 * sc, az - 0.05, sx, 0.2)))
        # ländryggen (erector spinae): två strängar längs ryggraden
        out.append(('lowback', 1.1 * _region(0.025, X - 0.008, 0.055 - X, az - 0.2 - z, z - (hz - 0.01)), lines(X)))
        # gluteus medius (abduktor): övre, yttre delen av höften
        out.append(('abduct', 1.15 * _region(0.03, X - 0.09, 0.16 - X, hz + 0.07 - z, z - (hz - 0.03)), _fan(co, sx * 0.16 * sc, hz - 0.1, sx)))
        # stora sätesmuskeln
        e = 1 - ((X - 0.085) / 0.1) ** 2 - ((z - (hz - 0.09)) / 0.1) ** 2
        out.append(('glute', min(1.0, max(0.0, e) * 1.6) ** 0.5, _fan(co, sx * 0.16 * sc, hz - 0.14, sx)))
    if not out:
        return 0, 0.0, 0.0
    m, w, fs = max(out, key=lambda x: x[1])
    return (MUSCLES.index(m), min(w, 1.0), fs) if w > 0 else (0, 0.0, 0.0)


# Muskler på armar och ben: (ben, k från, k till, vinkel från, vinkel till). Vinkeln räknas runt benaxeln:
# 0 = framsida, +90 = utsida, -90 = insida, ±180 = baksida. Första träffen gäller.
LIMBS = [
    ('Arm', -.25, .3, -60, 55, 'delt'), ('Arm', -.25, .3, 55, 125, 'sdelt'), ('Arm', -.25, .3, 125, 225, 'rdelt'),
    ('Arm', .55, .98, 35, 115, 'brach'), ('Arm', .3, 1.0, -95, 95, 'bi'), ('Arm', .3, 1.0, 95, 265, 'tri'),
    ('ForeArm', 0, .45, 10, 100, 'forex'), ('ForeArm', 0, .8, -160, 10, 'fore'), ('ForeArm', 0, .8, 10, 200, 'forex'),
    ('UpLeg', .02, .2, -70, 0, 'hipflex'), ('UpLeg', .05, .75, -135, -55, 'adduct'), ('UpLeg', .3, 1.0, 120, 240, 'ham'),
    ('UpLeg', .05, 1.0, -55, 120, 'quad'),
    ('Leg', .05, .6, 120, 240, 'calf'), ('Leg', .35, .8, 60, 120, 'soleus'), ('Leg', .35, .8, -120, -60, 'soleus'),
    ('Leg', .05, .75, -5, 75, 'tibialis'),
]


def _classify(rig, co, w, nrm):
    """Ger (muskel, styrka 0..1, fiberkoordinat). Bålen: anatomiska former. Armar och ben: läge längs benet och
    vinkel runt det, med en bukform som är starkast mitt på muskeln och svagast mot senorna, och fibrer längs benet."""
    bone = max(w, key=w.get).replace('mixamorig:', '') if w else ''
    base = bone.replace('Left', '').replace('Right', '')
    hz = _axis(rig, 'Hips')[0].z
    if base in TORSO or (base == 'UpLeg' and nrm.y > 0 and co.z > hz - 0.2):
        r = _torso(rig, co, nrm)
        if r[0] or base in TORSO:
            return r
    if base not in ('Arm', 'ForeArm', 'UpLeg', 'Leg'):
        return 0, 0.0, 0.0
    sx = 1 if co.x > 0 else -1
    h, t = _axis(rig, bone)
    a = (t - h).normalized()
    L = (t - h).length
    p = co - h
    k = p.dot(a) / L
    c = Vector((0, -1, 0))
    c = (c - a * c.dot(a)).normalized()
    lat = Vector((sx, 0, 0))
    lat = (lat - a * lat.dot(a) - c * lat.dot(c)).normalized()
    radial = p - a * p.dot(a)
    ang = math.degrees(math.atan2(radial.dot(lat), radial.dot(c)))
    for b, k0, k1, a0, a1, m in LIMBS:
        if b != base or not (k0 <= k < k1):
            continue
        aa = ang + 360 if a1 > 180 and ang < a0 else ang
        if a0 <= aa < a1:
            # bukform längs benet och mjuk kant runt det
            belly = math.sin(math.pi * (k - k0) / (k1 - k0)) ** 0.6
            edge = min(1.0, min(aa - a0, a1 - aa) / 20)
            mid = math.radians((a0 + a1) / 2)
            return MUSCLES.index(m), belly * edge, math.radians(aa - (a0 + a1) / 2) * 0.05 / FIBER_GAP * 2 * math.pi
    return 0, 0.0, 0.0


def _muscle_attrs(o, rig):
    me = o.data
    names = {g.index: g.name for g in o.vertex_groups if g.name.startswith('mixamorig:')}
    ids, mw, fs = [], [], []
    for v in me.vertices:
        w = {names[g.group]: g.weight for g in v.groups if g.group in names}
        i, b, f = _classify(rig, v.co, w, v.normal)
        ids.append(i)
        mw.append(b)
        fs.append(f)
    # mjuka kanter mellan muskler: andel grannar (i några steg) som tillhör samma muskel
    nb = [[] for _ in me.vertices]
    for e in me.edges:
        a, b = e.vertices
        nb[a].append(b)
        nb[b].append(a)
    soft = [1.0 if i else 0.0 for i in ids]
    for _ in range(3):
        soft = [(soft[v] + sum(soft[u] if ids[u] == ids[v] else 0 for u in nb[v])) / (1 + len(nb[v])) if ids[v] else 0 for v in range(len(ids))]
    return ids, [a * b for a, b in zip(soft, mw)], fs


def muscles(body):
    """Skriver _muscle (index i MUSCLES), _mw (styrka 0..1) och _fs (fiberkoordinat) på kropp och kläder."""
    rig = body.parent
    for o in [c for c in rig.children if c.type == 'MESH']:
        n = len(o.data.vertices)
        if o is body or 'casualsuit' in o.name:
            ids, mw, fs = _muscle_attrs(o, rig)
        else:
            ids, mw, fs = [0] * n, [0.0] * n, [0.0] * n
        a = o.data.attributes
        for nm in ('_muscle', '_mw', '_fiber', '_fs'):
            if nm in a:
                a.remove(a[nm])
        a.new('_muscle', 'FLOAT', 'POINT').data.foreach_set('value', [float(i) for i in ids])
        a.new('_mw', 'FLOAT', 'POINT').data.foreach_set('value', mw)
        a.new('_fs', 'FLOAT', 'POINT').data.foreach_set('value', fs)
        print('MUSKLER', o.name, {m: ids.count(i) for i, m in enumerate(MUSCLES) if i})


def render(path, tag):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 900, 1200
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.color = (0.9, 0.91, 0.93)
    sc.view_settings.view_transform = 'Standard'
    for name, loc, en in (('key', (2, -3, 3.5), 260), ('fill', (-3, -2, 2), 110), ('rim', (0, 3, 3), 180)):
        L = bpy.data.lights.new(name, 'AREA')
        L.energy, L.size = en, 2.5
        lo = bpy.data.objects.new(name, L)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(lo)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    cam.data.lens = 50
    cam.location = (1.4, -3.6, 1.0)
    cam.rotation_euler = (math.radians(88), 0, math.radians(21))
    sc.camera = cam
    sc.render.filepath = os.path.join(path, f'mh_{tag}.png')
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for key in FIG:
        b = build(key)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, key + '_mh.blend'))
        bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, key + '.glb'), export_format='GLB', export_skins=True,
                                  export_animations=False, export_morph=False, export_attributes=True)
        bpy.ops.export_scene.fbx(filepath=os.path.join(OUT, key + '.fbx'), add_leaf_bones=False, path_mode='COPY', embed_textures=True)
        if RENDER:
            render(OUT, key)
    print('KLART')
