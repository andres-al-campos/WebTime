# /// script
# requires-python = ">=3.11"
# dependencies = ["resvg_py"]
# ///
"""Draw the extension icon: one of the app's session dots, partly used up.

Run it with `uv run dev/icon/draw.py`. Everything is drawn on a 90-unit square.

- The dot is drawn the way the pause screen draws one: a pie filled clockwise from 12 inside a
  whole ring (GATE_DOT_STYLE in src/content.ts). A third is used, so the cut slants like a clock hand.
- The blue is the charts' bar blue, CHART_COLORS in src/popup/config.ts.
- The dot touches all four edges, and the used part and the corners are see-through.
- Up to 32 px the ring is thicker, or it fades out.
"""
import math, pathlib
import resvg_py

SIDE = 90
BLUE = ("#5E8EFB", "#3F6FE0")
RADIUS, LEFT = SIDE / 2, 2 / 3
SIZES = (16, 32, 48, 96, 128)
SMALL_UP_TO = 32


def icon(ring):
    c, a = SIDE / 2, 2 * math.pi * LEFT
    x, y = c + RADIUS * math.sin(a), c - RADIUS * math.cos(a)
    return (f'<defs><linearGradient id="blue" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="{SIDE}">'
            f'<stop stop-color="{BLUE[0]}"/><stop offset="1" stop-color="{BLUE[1]}"/></linearGradient></defs>'
            f'<path d="M{c} {c}V{c - RADIUS}A{RADIUS} {RADIUS} 0 1 1 {x:.2f} {y:.2f}Z" fill="url(#blue)"/>'
            f'<circle cx="{c}" cy="{c}" r="{RADIUS - ring / 2}" fill="none" stroke="url(#blue)" stroke-width="{ring}"/>')


out = pathlib.Path(__file__).resolve().parents[2] / "extension/images"
for px in SIZES:
    text = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIDE} {SIDE}">{icon(4.5 if px > SMALL_UP_TO else 7)}</svg>'
    (out / f"icon{px}.png").write_bytes(bytes(resvg_py.svg_to_bytes(svg_string=text, width=px, height=px)))
print(f"wrote {len(SIZES)} sizes to extension/images/")
