"""Gör tvillingbilderna från Gemini genomskinliga: den vita bakgrunden (och den grå skuggan) fylls från kanterna
och blir genomskinlig, skuggan blir en mjuk mörk skugga. Beskärs, skalas till 900 px höjd och sparas som WebP.
Kör: python tools/art/cutout.py  (läser tools/art/original/twin_*.jpg, skriver assets/twin/*.webp)"""
import glob, os
from collections import deque
import numpy as np
from scipy import ndimage
from PIL import Image, ImageFilter

STEP = 2.2
POCKET = 1500  # minsta storlek (pixlar) för en innesluten bakgrundsficka
WHITE = 252   # så vitt att det bara kan vara bakgrund (skorna är skuggade och mörkare)

def cutout(path):
    im = np.asarray((Image.open(path) if isinstance(path, str) else path).convert('RGB')).astype(np.int16)
    h, w, _ = im.shape
    mx, mn = im.max(2), im.min(2)
    L = im.mean(2)
    # bakgrund/skugga: nästan grå (låg mättnad) och ljus
    bgish = ((mx - mn) < 14) & (L > 170)
    seen = np.zeros((h, w), bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if bgish[y, x]: seen[y, x] = True; q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if bgish[y, x] and not seen[y, x]: seen[y, x] = True; q.append((y, x))
    # inneslutna fickor (mellan arm och kropp) och glipor under skorna: börja också i helt vit bakgrund inne i bilden
    # (bara stora sammanhängande vita fält, så att ögonvitor och vita skor inte räknas)
    lab, n = ndimage.label((L >= WHITE) & ((mx - mn) < 6) & ~seen)
    # och bara ovanför skorna (skorna är lika vita som bakgrunden)
    sl = ndimage.find_objects(lab)
    big = np.isin(lab, [i + 1 for i, c in enumerate(ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)))
                        if c >= POCKET and sl[i][0].stop < h * .8])
    seen |= big
    for y, x in zip(*np.nonzero(big)):
        q.append((y, x))
    while q:
        y, x = q.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            # bara över jämna övergångar: bakgrund och skugga är mjuka, skornas kant är en tydlig linje
            if 0 <= ny < h and 0 <= nx < w and not seen[ny, nx] and bgish[ny, nx] and abs(L[ny, nx] - L[y, x]) < STEP:
                seen[ny, nx] = True; q.append((ny, nx))
    alpha = np.full((h, w), 255.0)
    # bakgrund: genomskinlig, utom skuggan som blir mörk och halvgenomskinlig
    sh = np.clip((248 - L) / 248 * 255 * 2.2, 0, 150)
    alpha[seen] = sh[seen]
    rgb = im.astype(np.uint8).copy()
    rgb[seen] = (30, 40, 50)
    # mjuk kant: krymp figurens kant en pixel och sudda lite
    a = Image.fromarray(alpha.astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(.7))
    out = Image.fromarray(rgb).convert('RGBA'); out.putalpha(a)
    box = Image.fromarray((np.asarray(a) > 8).astype(np.uint8) * 255).getbbox()
    out = out.crop(box)
    s = 900 / out.height if out.height > 900 else 1
    return out.resize((round(out.width * s), round(out.height * s)), Image.LANCZOS)

if __name__ == '__main__':
    os.makedirs('assets/twin', exist_ok=True)
    for p in sorted(glob.glob('tools/art/original/twin_*.jpg')):
        n = os.path.basename(p)[:-4]
        o = cutout(p); o.save(f'assets/twin/{n}.webp', quality=86, method=6)
        print(n, o.size, os.path.getsize(f'assets/twin/{n}.webp') // 1024, 'kB')
