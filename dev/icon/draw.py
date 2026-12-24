# /// script
# requires-python = ">=3.11"
# dependencies = ["resvg_py"]
# ///
"""Draw the extension icon: one of the app's session dots, partly used up.

Run it with `uv run dev/icon/draw.py`. Everything is drawn on a 90-unit square.

- The dot is drawn the way the pause screen draws one: a pie filled clockwise from 12 inside a
  whole ring (GATE_DOT_STYLE in src/content.ts). A third is used, so the cut slants like a clock hand.
- The blue is one flat color, about as light as the tops of the charts' bars.
- "-open" is the same dot, lighter, for while the dropdown is open: the browser highlights the
  button then, and this blue keeps 3:1 against that gray (#606060 in the owner's theme).
- The dot touches all four edges, and the used part and the corners are see-through.
- Up to 32 px the ring is thicker, or it fades out.
"""
import math, pathlib, re
import resvg_py

SIDE = 90
_named = (pathlib.Path(__file__).resolve().parents[2] / "src/shared/colors.ts").read_text()
DARK_BLUE, LIGHT_BLUE = (re.search(rf"export const {n} = '(#[0-9a-f]{{6}})'", _named)[1] for n in ("DARK_BLUE", "LIGHT_BLUE"))
RADIUS, LEFT = SIDE / 2, 2 / 3
SIZES = (16, 32, 48, 96, 128)
OPEN_SIZES = (16, 32, 48)          # what a toolbar draws
SMALL_UP_TO = 32


def icon(ring, blue):
    c, a = SIDE / 2, 2 * math.pi * LEFT
    x, y = c + RADIUS * math.sin(a), c - RADIUS * math.cos(a)
    return (f'<path d="M{c} {c}V{c - RADIUS}A{RADIUS} {RADIUS} 0 1 1 {x:.2f} {y:.2f}Z" fill="{blue}"/>'
            f'<circle cx="{c}" cy="{c}" r="{RADIUS - ring / 2}" fill="none" stroke="{blue}" stroke-width="{ring}"/>')


out = pathlib.Path(__file__).resolve().parents[2] / "extension/images"
def draw(px, blue, name):
    text = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIDE} {SIDE}">{icon(4.5 if px > SMALL_UP_TO else 7, blue)}</svg>'
    (out / name).write_bytes(bytes(resvg_py.svg_to_bytes(svg_string=text, width=px, height=px)))


for px in SIZES:
    draw(px, DARK_BLUE, f"icon{px}.png")
for px in OPEN_SIZES:
    draw(px, LIGHT_BLUE, f"icon{px}-open.png")
print(f"wrote {len(SIZES) + len(OPEN_SIZES)} icons to extension/images/")
