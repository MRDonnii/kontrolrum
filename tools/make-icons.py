#!/usr/bin/env python3
"""Kontrolrums ikoner til siden (hus med puls, samme tegning som skrivebordsappen og iPhone-appen). Kræver Pillow.
Brug: python3 tools/make-icons.py   – skriver public/favicon.svg, icon*.png og apple-touch-icon.png.
Husk bagefter at hæve ?v=N på alle henvisninger til ikonerne (se README) – ellers beholder installerede apps det gamle."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kr_icon as k

PUB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public")
open(os.path.join(PUB, "favicon.svg"), "w").write(k.svg())
k.draw(256).save(os.path.join(PUB, "icon.png"), optimize=True)
k.draw(192).save(os.path.join(PUB, "icon-192.png"), optimize=True)
k.draw(512).save(os.path.join(PUB, "icon-512.png"), optimize=True)
# Android beskærer selv ("maskable"): hele firkanten fyldt, huset inden for den sikre cirkel
k.draw(512, rounded=False, glyph=0.56).convert("RGB").save(os.path.join(PUB, "icon-maskable-512.png"), optimize=True)
# iPhone/iPad runder selv hjørnerne; gennemsigtige hjørner ville blive sorte
k.draw(180, rounded=False).convert("RGB").save(os.path.join(PUB, "apple-touch-icon.png"), optimize=True)
print("ok")
