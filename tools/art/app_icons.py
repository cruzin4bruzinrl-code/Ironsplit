"""Appikonen och startskärmen av tvillingen och himlen (samma bilder som i appen).
Skriver icon-192/512, icon-maskable-512, apple-touch-icon, Androids mipmap-ikoner och splash.png.
Kör: python tools/art/app_icons.py"""
import glob
from PIL import Image, ImageDraw, ImageOps

SKY = Image.open('tools/art/original/scene_day.jpg').convert('RGB')
RES = 'android/app/src/main/res/'

def bust(sex='m', pose='flex'):
    t = Image.open(f'assets/twin/twin_{sex}_{pose}.webp').convert('RGBA')
    return t.crop((0, 0, t.width, int(t.height * .6)))  # huvud, armar och bröst

def art(size, pad=0.0, bg=True):
    """Kvadrat: himmel och tvillingens överkropp; pad = andel kant som lämnas tom (maskerbara ikoner)."""
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    if bg: out.paste(ImageOps.fit(SKY.crop((0, 0, 1024, 760)), (size, size)), (0, 0))
    b = bust(); inner = size * (1 - 2 * pad)
    s = min(inner * .96 / b.width, inner * .9 / b.height)
    b = b.resize((round(b.width * s), round(b.height * s)), Image.LANCZOS)
    # utan bakgrund (adaptiv förgrund) står bysten på nederkanten, annars svävar den avklippt i luften
    bottom = size if not bg else size - round(size * pad) + (round(size * .02) if not pad else 0)
    out.alpha_composite(b, ((size - b.width) // 2, bottom - b.height))
    return out

def rounded(im, r):
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, im.width - 1, im.height - 1), r, fill=255)
    im = im.copy(); im.putalpha(m); return im

def circle(im):
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).ellipse((0, 0, im.width - 1, im.height - 1), fill=255)
    im = im.copy(); im.putalpha(m); return im

if __name__ == '__main__':
    big = art(1024)
    rounded(big, 230).resize((512, 512), Image.LANCZOS).save('icon-512.png')
    rounded(big, 230).resize((192, 192), Image.LANCZOS).save('icon-192.png')
    art(1024, pad=.1).convert('RGB').resize((512, 512), Image.LANCZOS).save('icon-maskable-512.png')
    big.convert('RGB').resize((180, 180), Image.LANCZOS).save('apple-touch-icon.png')
    for p in glob.glob(RES + 'mipmap-*dpi/ic_launcher.png'):
        n = Image.open(p).width
        rounded(big, 230).resize((n, n), Image.LANCZOS).save(p)
        circle(big).resize((n, n), Image.LANCZOS).save(p.replace('ic_launcher.png', 'ic_launcher_round.png'))
    # adaptiv ikon: förgrunden ligger i mitten (säker zon 66 %), bakgrunden är himmelsfärg
    for p in glob.glob(RES + 'mipmap-*dpi/ic_launcher_foreground.png'):
        n = Image.open(p).width
        art(1024, pad=.15, bg=False).resize((n, n), Image.LANCZOS).save(p)
    # startskärm: himlen med tvillingen som vinkar i mitten
    wave = Image.open('assets/twin/twin_m_wave.webp').convert('RGBA')
    for p in glob.glob(RES + 'drawable*/splash.png'):
        w, h = Image.open(p).size
        sp = ImageOps.fit(SKY, (w, h), centering=(.5, .7)).convert('RGBA')
        s = h * .42 / wave.height
        t = wave.resize((round(wave.width * s), round(wave.height * s)), Image.LANCZOS)
        sp.alpha_composite(t, ((w - t.width) // 2, round(h * .78) - t.height))
        sp.convert('RGB').save(p)
    # liten rund ansiktsbild till logotypen i appens sidhuvud
    for sex in 'mf':
        t = Image.open(f'assets/twin/twin_{sex}_idle.webp').convert('RGBA')
        import numpy as np
        al = np.asarray(t.getchannel('A')) > 128; ys, xs = np.nonzero(al); top, H = ys.min(), ys.max() - ys.min()
        side = int(H * .27); band = al[top + int(H * .04):top + int(H * .14)]  # huvudets mitt: pixlarna i höjd med ansiktet
        cx = int(np.nonzero(band)[1].mean())
        head = t.crop((cx - side // 2, top - int(H * .02), cx + side // 2, top - int(H * .02) + side))
        bg = ImageOps.fit(SKY.crop((0, 0, 1024, 700)), head.size).convert('RGBA'); bg.alpha_composite(head)
        circle(bg).resize((128, 128), Image.LANCZOS).save(f'assets/twin/face_{sex}.webp', quality=88)
    print('klart')
