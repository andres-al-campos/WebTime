# /// script
# requires-python = ">=3.11"
# ///
"""Draw the settings gear into extension/popup/popup.html.

Run it with `uv run dev/icon/gear.py`. A squiggly 6-tooth gear on a 24-unit square: the edge is a
wave around the center, so it mirrors left to right and top to bottom however it's tuned.
"""
import math, pathlib, re

TEETH = 6
SOFTNESS = 92          # 0 is square-cut teeth, 100 a smooth wave
DEPTH = 2.9            # from the top of a tooth to the bottom of a gap
WIDTH = 0.1            # over 0 widens the teeth, under 0 the gaps
HOLE = 3.2             # radius of the center hole
OUTER = 10.4


def gear():
    k = 0.3 + (100 - SOFTNESS) * 0.045
    low, high = math.tanh(k * (WIDTH - 1)), math.tanh(k * (WIDTH + 1))
    points = []
    for degrees in range(0, 360, 2):
        a = math.radians(degrees)
        r = OUTER - DEPTH + DEPTH * (math.tanh(k * (math.cos(TEETH * a) + WIDTH)) - low) / (high - low)
        points.append(f"{12 + r * math.sin(a):.2f} {12 - r * math.cos(a):.2f}")
    hole = f"M12 {12 - HOLE:g}a{HOLE} {HOLE} 0 1 0 0 {2 * HOLE}a{HOLE} {HOLE} 0 1 0 0-{2 * HOLE}z"
    return "M" + "L".join(points) + "z" + hole


page = pathlib.Path(__file__).resolve().parents[2] / "extension/popup/popup.html"
text, found = re.subn(r'(class="gear-icon"[^>]*>\s*<path d=")[^"]+', lambda m: m[1] + gear(), page.read_text())
assert found == 1, "popup.html has no <svg class=\"gear-icon\"> with a <path d>: put it back, then run this again."
page.write_text(text)
print("wrote the gear into extension/popup/popup.html")
