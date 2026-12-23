"""Appikonen: kroppens överkropp ur assets/body.js i appens färger.
Skriver icon-192/512, icon-maskable-512, apple-touch-icon och Androids mipmap-ikoner.
Startskärmen är ikonen på mörk botten (styles.xml), den behöver inga egna bilder.
Kör: python tools/art/app_icons.py  (ritar med Chrome)"""
import glob, json, os, subprocess, tempfile
from PIL import Image, ImageDraw

CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
RES = 'android/app/src/main/res/'
BG = '#090707'
SRC = open('assets/body.js', encoding='utf8').read()
FRONT = json.loads(SRC[SRC.index('window.BODY=') + 12:].strip().rstrip(';'))['m']['f']
# starkast på bröstet och axlarna, svagare ut mot armarna; samma färger som i appen
FILL = {'chest': '#FF5A36', 'deltoids': '#FF5A36', 'abs': '#FF5A36', 'obliques': '#B53A20', 'biceps': '#B53A20',
        'trapezius': '#B53A20', 'neck': '#5A4640', 'triceps': '#5A4640', 'forearm': '#5A4640', 'head': '#5A4640', 'hair': '#5A4640'}

def torso(side, size=1024):
    """Kvadrat runt bröst och mage; side = utsnittets bredd i kroppens koordinater."""
    cx, cy, s, stroke = 362, 476, side, 6
    paths = ''.join(f'<path d="{d}" fill="{FILL[k]}"/>' for k, d in FRONT.items() if k in FILL)
    rect = f'<rect x="{cx-s/2}" y="{cy-s/2}" width="{s}" height="{s}" fill='
    glow = f'{rect}"{BG}"/>{rect}"url(#g)"/>'
    svg = (f'<style>*{{margin:0}}svg{{display:block}}</style><svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="{cx-s/2} {cy-s/2} {s} {s}">'
           f'<defs><radialGradient id="g" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="#4A1A10"/><stop offset="1" stop-color="{BG}"/></radialGradient></defs>'
           f'{glow}<g stroke="{BG}" stroke-width="{stroke}">{paths}</g></svg>')
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as t:
        h, o = os.path.join(t, 'i.html'), os.path.join(t, 'o.png'); open(h, 'w', encoding='utf8').write(svg)
        subprocess.run([CHROME, '--headless=new', f'--user-data-dir={t}/p', '--hide-scrollbars', '--force-device-scale-factor=1',
                        f'--window-size={size},{size}', f'--screenshot={o}', 'file:///' + h.replace('\\', '/')],
                       check=True, capture_output=True)
        return Image.open(o).convert('RGBA').copy()

def masked(im, shape):
    m = Image.new('L', im.size, 0); d = ImageDraw.Draw(m); b = (0, 0, im.width - 1, im.height - 1)
    d.ellipse(b, fill=255) if shape == 'circle' else d.rounded_rectangle(b, im.width * .225, fill=255)
    im = im.copy(); im.putalpha(m); return im

if __name__ == '__main__':
    def save(im, n, p): im.resize((n, n), Image.LANCZOS).save(p, optimize=True)
    big, web, fg = torso(460), torso(575), torso(690)  # maskerbar: säker zon 80 %; adaptiv: telefonen visar mittersta 2/3
    save(masked(big, 'rounded'), 512, 'icon-512.png')
    save(masked(big, 'rounded'), 192, 'icon-192.png')
    save(web.convert('RGB'), 512, 'icon-maskable-512.png')
    save(big.convert('RGB'), 180, 'apple-touch-icon.png')
    for p in glob.glob(RES + 'mipmap-*dpi/ic_launcher.png'):
        n = Image.open(p).width
        save(masked(big, 'rounded'), n, p)
        save(masked(big, 'circle'), n, p.replace('ic_launcher.png', 'ic_launcher_round.png'))
    for p in glob.glob(RES + 'mipmap-*dpi/ic_launcher_foreground.png'):
        save(fg.convert('RGB'), Image.open(p).width, p)
    print('klart')
