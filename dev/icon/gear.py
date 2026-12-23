# /// script
# requires-python = ">=3.11"
# ///
"""Draw the settings gear into extension/popup/popup.html.

Run it with `uv run dev/icon/gear.py`. A 6-tooth gear on a 24-unit square, its first tooth
straight up and the rest every 60 degrees, so it mirrors left to right and top to bottom however
it's tuned.
"""
import math, pathlib, re

TEETH = 6
LENGTH = 3             # from the tip of a tooth to the body
WIDTH = 3.7            # across a tooth's tip
TAPER = 1              # how much wider each side of a tooth is where it meets the body
HOLE = 3               # radius of the center hole
OUTER = 10.4


def gear():
    body, half, step = OUTER - LENGTH, WIDTH / 2, 360 / TEETH
    tip = math.degrees(math.asin(half / OUTER))
    root = min(step / 2 - 0.5, math.degrees(math.asin(min(0.99, (half + TAPER) / body))))

    def at(degrees, r):
        a = math.radians(degrees)
        return f"{12 + r * math.sin(a):.2f} {12 - r * math.cos(a):.2f}"

    path = "M" + at(-root, body)
    for i in range(TEETH):
        a = step * i
        path += f"L{at(a - tip, OUTER)}A{OUTER} {OUTER} 0 0 1 {at(a + tip, OUTER)}"
        path += f"L{at(a + root, body)}A{body:g} {body:g} 0 0 1 {at(a + step - root, body)}"
    hole = f"M12 {12 - HOLE:g}a{HOLE} {HOLE} 0 1 0 0 {2 * HOLE}a{HOLE} {HOLE} 0 1 0 0-{2 * HOLE}z"
    return path + "z" + hole


page = pathlib.Path(__file__).resolve().parents[2] / "extension/popup/popup.html"
text, found = re.subn(r'(class="gear-icon"[^>]*>\s*<path d=")[^"]+', lambda m: m[1] + gear(), page.read_text())
assert found == 1, "popup.html has no <svg class=\"gear-icon\"> with a <path d>: put it back, then run this again."
page.write_text(text)
print("wrote the gear into extension/popup/popup.html")
