# /// script
# requires-python = ">=3.11"
# dependencies = ["resvg_py"]
# ///
"""Draw the extension icon: one of the app's session dots, partly used up.

Run it with `uv run dev/icon/draw.py`. Everything is drawn on a 90-unit tile with corners of 20.

- The dot is drawn the way the pause screen draws one: a pie filled clockwise from 12 inside a
  whole ring (GATE_DOT_STYLE in src/content.ts). A third is used, so the cut slants like a clock hand.
- The background is the dots' own blue, GATE_DOT_BLUE, a shade lighter at the top and darker below.
- Up to 32 px the ring is thicker, or it fades out.
"""
import math, pathlib
import resvg_py

TILE = 90
BLUE = ("#3A64CE", "#2B51B3")
GOLD = ("#E9BE63", "#D09C35")       # the portfolio's gold, #DAAA48, a shade either way
RADIUS, LEFT = 28, 2 / 3
SIZES = (16, 32, 48, 96, 128)
SMALL_UP_TO = 32


def gradient(name, top, bottom, colors):
    return (f'<linearGradient id="{name}" gradientUnits="userSpaceOnUse" x1="0" y1="{top}" x2="0" y2="{bottom}">'
            f'<stop stop-color="{colors[0]}"/><stop offset="1" stop-color="{colors[1]}"/></linearGradient>')


def icon(ring):
    c, a = TILE / 2, 2 * math.pi * LEFT
    x, y = c + RADIUS * math.sin(a), c - RADIUS * math.cos(a)
    return (f'<defs>{gradient("tile", 0, TILE, BLUE)}{gradient("gold", 16, 74, GOLD)}</defs>'
            f'<rect width="{TILE}" height="{TILE}" rx="20" fill="url(#tile)"/>'
            f'<path d="M{c} {c}V{c - RADIUS}A{RADIUS} {RADIUS} 0 1 1 {x:.2f} {y:.2f}Z" fill="url(#gold)"/>'
            f'<circle cx="{c}" cy="{c}" r="{RADIUS}" fill="none" stroke="url(#gold)" stroke-width="{ring}"/>')


out = pathlib.Path(__file__).resolve().parents[2] / "extension/images"
for px in SIZES:
    text = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {TILE} {TILE}">{icon(2.6 if px > SMALL_UP_TO else 4.5)}</svg>'
    (out / f"icon{px}.png").write_bytes(bytes(resvg_py.svg_to_bytes(svg_string=text, width=px, height=px)))
print(f"wrote {len(SIZES)} sizes to extension/images/")
