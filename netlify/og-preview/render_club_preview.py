#!/usr/bin/env python3
"""Build-time FRFC link-preview renderer (1200x630).

Faithful port of Jessica's Pillow reference, with the club-name y shift
(132 − size) / 2 applied. Fonts and the wordmark are read from the repo;
nothing is downloaded at build time.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
W, H = 1200, 630
FONT_DIR = os.path.join(HERE, "fonts")
ANTON = os.path.join(FONT_DIR, "Anton-Regular.ttf")
INTER_BOLD = os.path.join(FONT_DIR, "Inter-Bold.ttf")
INTER_SEMIBOLD = os.path.join(FONT_DIR, "Inter-SemiBold.ttf")
WORDMARK = os.path.join(ROOT, "img", "logo-wide.be03ad74c9ba.png")

WHITE = "#FFFFFF"
FRFC_NAVY = "#061A5D"
FRFC_YELLOW = "#F6BE06"

MIN_WHITE_CONTRAST = 4.4
MIN_ACCENT_CONTRAST = 1.6


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def rgb2hex(c):
    return "#%02X%02X%02X" % tuple(int(round(v)) for v in c)


def luminance(h):
    c = [v / 255 for v in hex2rgb(h)]
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def contrast(a, b):
    la, lb = sorted([luminance(a), luminance(b)], reverse=True)
    return (la + 0.05) / (lb + 0.05)


def scale(h, f):
    return rgb2hex([v * f for v in hex2rgb(h)])


def mix(a, b, t):
    ca, cb = hex2rgb(a), hex2rgb(b)
    return rgb2hex([ca[i] * (1 - t) + cb[i] * t for i in range(3)])


def resolve_colours(primary, secondary):
    if contrast(primary, WHITE) >= MIN_WHITE_CONTRAST:
        bg, accent, rule = primary, secondary, "A"
    elif contrast(secondary, WHITE) >= MIN_WHITE_CONTRAST:
        bg, accent, rule = secondary, primary, "B"
    else:
        f = 1.0
        bg = primary
        while contrast(bg, WHITE) < MIN_WHITE_CONTRAST and f > 0:
            f -= 0.01
            bg = scale(primary, f)
        accent, rule = secondary, "C"
        rule = "C:%.2f" % f
    if contrast(accent, bg) < MIN_ACCENT_CONTRAST:
        accent = FRFC_YELLOW if contrast(FRFC_YELLOW, bg) >= MIN_ACCENT_CONTRAST else WHITE
        rule += ";accent-replaced"
    return {
        "bg": bg,
        "bg_top": mix(bg, WHITE, 0.06),
        "bg_bottom": mix(bg, "#000000", 0.30),
        "accent": accent,
        "rule": rule,
    }


def vertical_gradient(top, bottom):
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    ct, cb = hex2rgb(top), hex2rgb(bottom)
    for y in range(H):
        t = y / (H - 1)
        d.line(
            [(0, y), (W, y)],
            fill=tuple(int(round(ct[i] * (1 - t) + cb[i] * t)) for i in range(3)),
        )
    return img


def font(path, size):
    return ImageFont.truetype(path, size)


def text_width(draw, s, f, tracking=0.0):
    w = draw.textlength(s, font=f)
    if tracking and len(s) > 1:
        w += tracking * (len(s) - 1)
    return w


def draw_text(draw, xy, s, f, fill, anchor, tracking=0.0):
    if not tracking:
        draw.text(xy, s, font=f, fill=fill, anchor=anchor)
        return
    total = text_width(draw, s, f, tracking)
    x, y = xy
    if anchor[0] == "m":
        x -= total / 2
    elif anchor[0] == "r":
        x -= total
    for ch in s:
        draw.text((x, y), ch, font=f, fill=fill, anchor="l" + anchor[1])
        x += draw.textlength(ch, font=f) + tracking


def club_size(draw, name):
    size = 132
    while size > 64 and text_width(draw, name, font(ANTON, size)) > 960:
        size -= 2
    return size


def base(cols):
    img = vertical_gradient(cols["bg_top"], cols["bg_bottom"]).convert("RGBA")
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    acc = hex2rgb(cols["accent"])
    d.polygon([(1216, 0), (1276, 0), (1136, 630), (1076, 630)], fill=acc + (255,))
    d.polygon([(1306, 0), (1328, 0), (1188, 630), (1166, 630)], fill=acc + (255,))
    d.rectangle([0, 0, 23, 629], fill=acc + (255,))
    img.alpha_composite(ov)
    return img


def footer(img, draw):
    wm = Image.open(WORDMARK).convert("RGBA")
    wm_h = 76
    wm_w = int(round(wm.width * wm_h / wm.height))
    wm = wm.resize((wm_w, wm_h), Image.LANCZOS)
    img.alpha_composite(wm, (100, 490))
    f = font(INTER_SEMIBOLD, 30)
    draw_text(draw, (1100, 528), "fanreactionsfc.com", f, WHITE, "rm", tracking=0.5)


def render_club(club, count, primary, secondary, out):
    cols = resolve_colours(primary, secondary)
    img = base(cols)
    d = ImageDraw.Draw(img)
    fe = font(INTER_BOLD, 30)
    eyebrow_fill = cols["accent"] if contrast(cols["accent"], cols["bg"]) >= 2.5 else WHITE
    draw_text(
        d,
        (600, 104),
        "FAN REACTIONS FC  ·  CLUB RANKINGS",
        fe,
        eyebrow_fill,
        "ma",
        tracking=4,
    )
    f1 = font(ANTON, 64)
    draw_text(d, (600, 150), "TOP %s" % count, f1, WHITE, "ma", tracking=2)
    size = club_size(d, club)
    name_top = 222 + (132 - size) / 2
    draw_text(d, (600, name_top), club, font(ANTON, size), WHITE, "ma")
    draw_text(d, (600, 372), "FAN YOUTUBERS – RANKED", f1, WHITE, "ma", tracking=2)
    footer(img, d)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    img.convert("RGB").save(out, optimize=True)
    return {"club": club, "count": count, "club_font_px": size, **cols, "out": out}


def render_rankings(count, out, league=None):
    cols = resolve_colours(FRFC_NAVY, FRFC_YELLOW)
    img = base(cols)
    d = ImageDraw.Draw(img)
    fe = font(INTER_BOLD, 30)
    draw_text(
        d,
        (600, 104),
        "FAN REACTIONS FC  ·  DAILY RANKINGS",
        fe,
        FRFC_YELLOW,
        "ma",
        tracking=4,
    )
    f1 = font(ANTON, 64)
    if league:
        draw_text(d, (600, 150), "TOP %s" % count, f1, WHITE, "ma", tracking=2)
        size = club_size(d, league)
        name_top = 222 + (132 - size) / 2
        draw_text(d, (600, name_top), league, font(ANTON, size), FRFC_YELLOW, "ma")
        draw_text(d, (600, 372), "FAN YOUTUBERS – RANKED", f1, WHITE, "ma", tracking=2)
    else:
        ft = font(ANTON, 104)
        draw_text(d, (600, 170), "THE ULTIMATE", ft, WHITE, "ma", tracking=2)
        draw_text(d, (600, 282), "FOOTBALL YOUTUBER", ft, FRFC_YELLOW, "ma", tracking=2)
        draw_text(d, (600, 394), "RANKINGS", ft, WHITE, "ma", tracking=2)
        size = None
    footer(img, d)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    img.convert("RGB").save(out, optimize=True)
    result = {"league": league, "count": count, **cols, "out": out}
    if size is not None:
        result["club_font_px"] = size
    return result


def ink_box(path, box):
    """Return the bounding box of non-background ink inside box=(x0,y0,x1,y1)."""
    img = Image.open(path).convert("RGB")
    x0, y0, x1, y1 = box
    crop = img.crop((x0, y0, x1, y1))
    px = crop.load()
    w, h = crop.size
    # Treat near-background as empty by sampling the crop corners' median-ish:
    # use a high threshold against the local background at the crop edge.
    bg = px[0, 0]
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            p = px[x, y]
            if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > 40:
                if x < minx:
                    minx = x
                if y < miny:
                    miny = y
                if x > maxx:
                    maxx = x
                if y > maxy:
                    maxy = y
    if maxx < 0:
        return None
    return [minx + x0, miny + y0, maxx + x0, maxy + y0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["club", "rankings", "colours", "size", "batch"])
    ap.add_argument("--club")
    ap.add_argument("--count", type=int, default=0)
    ap.add_argument("--league")
    ap.add_argument("--primary")
    ap.add_argument("--secondary")
    ap.add_argument("--name")
    ap.add_argument("--out")
    ap.add_argument("--jobs")
    a = ap.parse_args()
    if a.mode == "club":
        print(json.dumps(render_club(a.club, a.count, a.primary, a.secondary, a.out)))
    elif a.mode == "rankings":
        print(json.dumps(render_rankings(a.count, a.out, a.league)))
    elif a.mode == "colours":
        print(json.dumps(resolve_colours(a.primary, a.secondary)))
    elif a.mode == "size":
        img = Image.new("RGB", (W, H))
        d = ImageDraw.Draw(img)
        print(json.dumps({"name": a.name, "size": club_size(d, a.name)}))
    elif a.mode == "batch":
        jobs = json.loads(sys.stdin.read() if not a.jobs else open(a.jobs, encoding="utf-8").read())
        results = []
        for job in jobs:
            kind = job.get("kind")
            if kind == "club":
                results.append(
                    render_club(
                        job["name"],
                        job["count"],
                        job["primary"],
                        job["secondary"],
                        job["out"],
                    )
                )
            elif kind == "rankings":
                results.append(render_rankings(job["count"], job["out"], job.get("league")))
            else:
                raise SystemExit("unknown job kind: %s" % kind)
        print(json.dumps(results))


if __name__ == "__main__":
    main()
