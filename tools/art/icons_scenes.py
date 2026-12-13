"""Ikonerna och scenerna från Gemini (tools/art/original) till appen.
Ikonarken är rutnät på vit bakgrund: varje ruta klipps ut som i cutout.py och sparas som assets/icon/ic_*.webp (256 px).
Scenerna skalas till 720 px och sparas som assets/scene/scene_*.webp.
Kör: python tools/art/icons_scenes.py"""
import os
import numpy as np
from scipy import ndimage
from PIL import Image, ImageFilter
from cutout import cutout

SHEETS = {'icons_1.jpg': (3, ['breakfast', 'lunch', 'snack', 'dinner', 'weigh', 'train', 'cardio', 'heart', 'charge']),
          'icons_2.jpg': (2, ['water', 'stretch', 'moon', 'trophy'])}
O = 'tools/art/original/'
GLOW = {'charge'}

def solid(cell):
    a = np.asarray(cell).astype(np.int16); sat = a.max(2) - a.min(2)
    m = ndimage.binary_fill_holes(ndimage.binary_opening((sat > 70) | (a.mean(2) < 170), iterations=2))
    lab, n = ndimage.label(m); m = lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1)
    al = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))
    out = cell.convert('RGBA'); out.putalpha(al)
    return out.crop(al.getbbox())

if __name__ == '__main__':
    os.makedirs('assets/icon', exist_ok=True); os.makedirs('assets/scene', exist_ok=True)
    for f, (n, names) in SHEETS.items():
        im = Image.open(O + f).convert('RGB'); c = im.width // n
        for i, name in enumerate(names):
            x, y = i % n * c, i // n * c
            ic = cutout(im.crop((x + 6, y + 6, x + c - 6, y + c - 6)))
            if name in GLOW:  # blixtens bleka sken räknas annars som blixt: behåll bara starka färger
                ic = solid(im.crop((x + 6, y + 6, x + c - 6, y + c - 6)))
            ic.thumbnail((256, 256), Image.LANCZOS)
            ic.save(f'assets/icon/ic_{name}.webp', quality=88, method=6)
            print(name, ic.size)
    for p in ('dawn', 'day', 'dusk', 'night'):
        Image.open(f'{O}scene_{p}.jpg').convert('RGB').resize((720, 720), Image.LANCZOS).save(f'assets/scene/scene_{p}.webp', quality=82, method=6)
    print('scener klara')
