# /// script
# requires-python = ">=3.11"
# dependencies = ["resvg_py"]
# ///
"""Draw the extension icon: a stopwatch with a session, partly used, on its face.

Run it with `uv run dev/icon/draw.py`. Everything is drawn on a 90-unit tile with corners of 20.

- The face is a pie filled clockwise from 12, the way the pause screen fills a session dot.
  A third is used, so the cut slants like a clock hand.
- The case is white: a ring, a cap on a stem, and a square button on each shoulder.
- The background is the charts' bar blue, CHART_COLORS in src/popup/config.ts.
- Up to 32 px the ring is a little thicker, or it fades out.
"""
import math, pathlib
import resvg_py

TILE = 90
BLUE = ("#5E8EFB", "#3F6FE0")
GOLD = ("#E9BE63", "#D09C35")       # the portfolio's gold, #DAAA48, a shade either way
WHITE = ("#FFFFFF", "#EAF0FF")
CX, CY, RADIUS = 45, 49.5, 30       # the case; it sits low to leave room for the cap
PIE, LEFT = RADIUS - 9, 2 / 3
BUTTON_WIDTH, BUTTON_OUT = 10, 4.6  # how far a button stands out past the ring
CAP_WIDTH, CAP_HEIGHT = 15, 5
STEM_WIDTH, STEM_OUT = 8, 3
SIZES = (16, 32, 48, 96, 128)
SMALL_UP_TO = 32


def gradient(name, top, bottom, colors):
    return (f'<linearGradient id="{name}" gradientUnits="userSpaceOnUse" x1="0" y1="{top}" x2="0" y2="{bottom}">'
            f'<stop stop-color="{colors[0]}"/><stop offset="1" stop-color="{colors[1]}"/></linearGradient>')


def box(y, width, height, corner, turn=0):
    """A white box centered on the watch, its top at y, turned around the middle of the face."""
    return (f'<rect x="{CX - width / 2}" y="{y:.2f}" width="{width}" height="{height}" rx="{corner}" '
            f'fill="url(#white)" transform="rotate({turn} {CX} {CY})"/>')


def icon(ring):
    edge = CY - RADIUS - ring / 2
    a = 2 * math.pi * LEFT
    x, y = CX + PIE * math.sin(a), CY - PIE * math.cos(a)
    # The buttons and the stem run under the ring, so no seam shows where they meet it.
    return (f'<defs>{gradient("tile", 0, TILE, BLUE)}{gradient("gold", 14, 76, GOLD)}{gradient("white", 14, 76, WHITE)}</defs>'
            f'<rect width="{TILE}" height="{TILE}" rx="20" fill="url(#tile)"/>'
            + "".join(box(edge - BUTTON_OUT, BUTTON_WIDTH, BUTTON_OUT + 4, 1.8, turn) for turn in (-45, 45))
            + box(edge - STEM_OUT - 1, STEM_WIDTH, STEM_OUT + 4, 0)
            + box(edge - STEM_OUT - CAP_HEIGHT, CAP_WIDTH, CAP_HEIGHT, 2.5)
            + f'<circle cx="{CX}" cy="{CY}" r="{RADIUS}" fill="none" stroke="url(#white)" stroke-width="{ring}"/>'
            f'<path d="M{CX} {CY}V{CY - PIE}A{PIE} {PIE} 0 1 1 {x:.2f} {y:.2f}Z" fill="url(#gold)"/>')


out = pathlib.Path(__file__).resolve().parents[2] / "extension/images"
for px in SIZES:
    text = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {TILE} {TILE}">{icon(6 if px > SMALL_UP_TO else 6.5)}</svg>'
    (out / f"icon{px}.png").write_bytes(bytes(resvg_py.svg_to_bytes(svg_string=text, width=px, height=px)))
print(f"wrote {len(SIZES)} sizes to extension/images/")
