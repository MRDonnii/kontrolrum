"""Kontrolrums ikon: et hus med en puls på en grøn-blå flise (samme tegning som skrivebordsappen, tools/make_icon.py dér).
draw(size, rounded=True): afrundet flise med luft omkring (browser, Android "any").
draw(size, rounded=False): fylder hele firkanten (iOS og apple-touch-icon runder selv hjørnerne).
glyph=0.72 er husets andel af flisen; en "maskable" ikon skal have huset inden for den sikre cirkel (glyph=0.56)."""
from PIL import Image, ImageDraw

A, B = (47, 212, 168), (26, 127, 209)   # #2fd4a8 -> #1a7fd1
HOUSE = [(3, 11), (12, 4), (21, 11), (21, 19.5), (3, 19.5), (3, 11), (12, 4)]
PULSE = [(7, 15), (10, 15), (11.5, 12), (14, 17), (15.5, 15), (18, 15)]

def gradient(s):
    g = Image.new("RGB", (s, s)); px = g.load()
    for y in range(s):
        for x in range(s):
            t = (x + y) / (2 * (s - 1))
            px[x, y] = tuple(int(A[i] + (B[i] - A[i]) * t) for i in range(3))
    return g

def glyph_on(im, s, scale, color=(255, 255, 255, 255)):
    d = ImageDraw.Draw(im)
    unit = scale * s / 24
    ox = (1 - scale) / 2 * s
    oy = ox - 0.02 * s * scale / 0.72
    P = lambda gx, gy: (ox + gx * unit, oy + gy * unit)
    w = int(2.0 * unit)
    d.line([P(*p) for p in HOUSE], fill=color, width=w, joint="curve")
    pulse = [P(*p) for p in PULSE]
    d.line(pulse, fill=color, width=int(w * 0.9), joint="curve")
    for pt in (pulse[0], pulse[-1]):
        r = w * 0.45
        d.ellipse([pt[0] - r, pt[1] - r, pt[0] + r, pt[1] + r], fill=color)

def draw(size, rounded=True, glyph=0.72, background=None):
    s = 1024
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    tile = gradient(s).convert("RGBA") if background is None else Image.new("RGBA", (s, s), background)
    if rounded:
        mask = Image.new("L", (s, s), 0)
        ImageDraw.Draw(mask).rounded_rectangle([56, 56, s - 56, s - 56], radius=220, fill=255)
        im.paste(tile, (0, 0), mask)
    else:
        im = tile
    glyph_on(im, s, glyph)
    return im.resize((size, size), Image.LANCZOS)

def svg():
    """Favicon som vektor (samme mål som draw(rounded=True))."""
    s, scale = 1024, 0.72
    unit = scale * s / 24; ox = (1 - scale) / 2 * s; oy = ox - 0.02 * s
    pts = lambda ps: " ".join(f"{ox + x * unit:.1f},{oy + y * unit:.1f}" for x, y in ps)
    w = 2.0 * unit
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
            '<stop offset="0" stop-color="#2fd4a8"/><stop offset="1" stop-color="#1a7fd1"/></linearGradient></defs>'
            '<rect x="56" y="56" width="912" height="912" rx="220" fill="url(#g)"/>'
            f'<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"><polyline points="{pts(HOUSE)}" stroke-width="{w:.1f}"/>'
            f'<polyline points="{pts(PULSE)}" stroke-width="{w * 0.9:.1f}"/></g></svg>\n')
