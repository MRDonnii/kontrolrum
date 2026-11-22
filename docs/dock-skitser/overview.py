# One overview image per option: every device (columns) in browser + app mode, dark (top) and light (bottom), all shots
# scaled to one height. python3 overview.py <dir> <opt> <out.png> [title]
import sys, glob, os
from PIL import Image, ImageDraw, ImageFont
d, opt, out = sys.argv[1:4]
title = sys.argv[4] if len(sys.argv) > 4 else opt
DEV = [('se', 'iPhone SE'), ('15', 'iPhone 15'), ('promax', 'iPhone 15 Pro Max'), ('ipadmini', 'iPad mini'), ('ipadair', 'iPad Air'), ('15-liggende', 'iPhone 15 liggende')]
H = 760
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
f1, f2 = ImageFont.truetype(F, 34), ImageFont.truetype(F, 19)
rows = []
for theme in ('dark', 'light'):
    tiles = []
    for key, lab in DEV:
        for mode in ('browser', 'app'):
            p = f'{d}/dock-{opt}-{key}-{mode}-{theme}.png'
            if not os.path.exists(p): continue
            im = Image.open(p).convert('RGB')
            h = H if key != '15-liggende' else H // 2
            im = im.resize((round(im.width * h / im.height), h), Image.LANCZOS)
            tiles.append((f'{lab} · {"Safari" if mode == "browser" else "app"}', im))
    rows.append((theme, tiles))
pad, lab_h = 18, 30
W = max(sum(t[1].width + pad for t in r[1]) + pad for r in rows)
Ht = 70 + sum(H + lab_h + pad for _ in rows)
can = Image.new('RGB', (W, Ht), (24, 24, 30))
dr = ImageDraw.Draw(can)
dr.text((pad, 18), title, font=f1, fill=(255, 255, 255))
y = 70
for theme, tiles in rows:
    x = pad
    for lab, im in tiles:
        dr.text((x, y), lab, font=f2, fill=(200, 200, 210))
        can.paste(im, (x, y + lab_h + (H - im.height if im.height < H else 0)))
        x += im.width + pad
    y += H + lab_h + pad
can.save(out, optimize=True)
print(out, can.size)
