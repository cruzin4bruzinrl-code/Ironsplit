"""Renderar en GLB framifrån, från sidan och bakifrån i ett ark, för granskning.
Kör: blender -b -P tools/figure/look.py -- <fil.glb> <ut.png>"""
import bpy, sys, math
from mathutils import Vector

a = sys.argv[sys.argv.index('--') + 1:]
src, out = a[0], a[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
objs = [o for o in bpy.data.objects if o.type == 'MESH']
pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
mid, h = (lo + hi) / 2, max(hi - lo)
print('BBOX', tuple(round(x, 3) for x in lo), tuple(round(x, 3) for x in hi))
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'
sc.render.resolution_x, sc.render.resolution_y = 1500, 700
sc.view_settings.view_transform = 'Standard'
w = bpy.data.worlds.new('w')
sc.world = w
w.use_nodes = True
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.9, 0.91, 0.93, 1)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
cam.data.type = 'ORTHO'
sc.camera = cam
# tre vyer: fram, sida, bak (kameran går runt figuren), renderade var för sig och sedan ihopsatta
sc.render.resolution_x = 500
cam.data.sensor_fit = 'VERTICAL'
cam.data.ortho_scale = h * 1.08
import numpy as np
tiles = []
for i, ang in enumerate((0, 90, 180)):
    r = math.radians(ang)
    cam.location = mid + Vector((10 * math.sin(r), -10 * math.cos(r), 0))
    cam.rotation_euler = (math.radians(90), 0, r)
    sc.render.filepath = out + f'.{i}.png'
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(sc.render.filepath)
    tiles.append(np.array(im.pixels[:]).reshape(im.size[1], im.size[0], 4))
big = np.concatenate(tiles, 1)
im = bpy.data.images.new('ark', big.shape[1], big.shape[0])
im.pixels[:] = big.ravel()
im.filepath_raw = out
im.file_format = 'PNG'
im.save()
