"""Ikonerna och scenerna från Gemini (tools/art/original) till appen.
Ikonarken är rutnät på vit bakgrund: varje ruta klipps ut som i cutout.py och sparas som assets/icon/ic_*.webp (256 px).
Scenerna skalas till 720 px och sparas som assets/scene/scene_*.webp.
Kör: python tools/art/icons_scenes.py"""
import os
from PIL import Image
from cutout import cutout

SHEETS = {'icons_1.jpg': (3, ['breakfast', 'lunch', 'snack', 'dinner', 'weigh', 'train', 'cardio', 'heart', 'charge']),
          'icons_2.jpg': (2, ['water', 'stretch', 'moon', 'trophy'])}
O = 'tools/art/original/'

if __name__ == '__main__':
    os.makedirs('assets/icon', exist_ok=True); os.makedirs('assets/scene', exist_ok=True)
    for f, (n, names) in SHEETS.items():
        im = Image.open(O + f).convert('RGB'); c = im.width // n
        for i, name in enumerate(names):
            x, y = i % n * c, i // n * c
            ic = cutout(im.crop((x + 6, y + 6, x + c - 6, y + c - 6)))
            ic.thumbnail((256, 256), Image.LANCZOS)
            ic.save(f'assets/icon/ic_{name}.webp', quality=88, method=6)
            print(name, ic.size)
    for p in ('dawn', 'day', 'dusk', 'night'):
        Image.open(f'{O}scene_{p}.jpg').convert('RGB').resize((720, 720), Image.LANCZOS).save(f'assets/scene/scene_{p}.webp', quality=82, method=6)
    print('scener klara')
