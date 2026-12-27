"""Draws accountability.json as an overview of the editing tool's landing page ("All files"), in two forms.

  accountability_map.svg   the landing page's "All files" map as a picture: area is lines of code, top-level
                        folders show their folders and files, and nothing deeper. What has only one origin
                        gets its colour, the rest stays light with its labels; a legend below explains them
  accountability_map.html  the interactive page (shared.page), unchanged

Big projects: a chain of folders with nothing else in them is shown as one ("src/app"), and past 40 things in
one folder the smallest are grouped into one "+N more", as on the landing page.

Usage: python3 accountability/map.py [folder]
The folder is the project to draw, by default the one that contains the accountability folder; the results are
written there.
"""

import sys
from html import escape
from itertools import combinations

from shared import COLORS, NAMES, TAGS, load, page, work_in

ORDER = {"dir": 0, "file": 1, "more": 2}  # what comes first in the map; the end is the bottom right
WIDE = 1.7  # the best shape for a tile is a bit wider than high, as names are; higher than wide counts double
MAX_ITEMS = 40  # more than this in one folder and the smallest are grouped, as on the landing page
WHITE, LOT, SECTION, STAGE = "#FFFFFF", "#F8F9FB", "#E7EAEF", "#F3F3F6"  # landing page fills
INK, MUTED = "#1F2229", "#5C6270"


# ---- the folder tree, as the landing page builds it


def build_tree(log):
    """Folders as {"name", "dirs", "files", "fns", "lines", "count"}; a chain of folders with nothing else
    in them becomes one ("src/app")."""
    root = {"name": "", "dirs": {}, "files": []}
    for path in log:
        node = root
        for part in path.split("/")[:-1]:
            node = node["dirs"].setdefault(part, {"name": part, "dirs": {}, "files": []})
        node["files"].append(path)

    def prep(node):
        for key, child in list(node["dirs"].items()):
            while not child["files"] and len(child["dirs"]) == 1:
                only = next(iter(child["dirs"].values()))
                only["name"] = child["name"] + "/" + only["name"]
                child = only
            del node["dirs"][key]
            node["dirs"][child["name"]] = child
            prep(child)
        node["fns"] = [e for p in node["files"] for e in log[p]] + [e for d in node["dirs"].values() for e in d["fns"]]
        node["lines"] = sum(e["lines"] for e in node["fns"])
        node["count"] = len(node["files"]) + sum(d["count"] for d in node["dirs"].values())

    prep(root)
    return root


def items(node, log, most=MAX_ITEMS):
    """What a folder shows: its folders, then its files; past `most` the smallest become "+N more"."""
    out = [
        {"kind": "dir", "name": d["name"] + "/", "fns": d["fns"], "v": d["lines"], "count": d["count"], "node": d}
        for d in node["dirs"].values()
    ]
    out += [
        {"kind": "file", "name": p.rsplit("/", 1)[-1], "fns": log[p], "v": sum(e["lines"] for e in log[p]), "count": 1}
        for p in node["files"]
    ]
    return grouped(out, most)


def grouped(things, most):
    """At most `most` of these: if there are more, the smallest become "+N more"."""
    if len(things) <= most:
        return things
    things = sorted(things, key=lambda i: -i["v"])
    rest = things[most - 1 :]
    return things[: most - 1] + [
        {
            "kind": "more",
            "name": f"+{len(rest)} more",
            "fns": [e for i in rest for e in i["fns"]],
            "v": sum(i["v"] for i in rest),
            "count": sum(i.get("count", 0) for i in rest),
        }
    ]


def origins(fns):
    """The origins in these functions, in the usual order (H, AIH, AI, U)."""
    present = {e["origin"].lower() for e in fns}
    return [o for o in TAGS if o in present]


def files_word(n):
    return f"{n} file" if n == 1 else f"{n} files"


# ---- SVG, laid out like the landing page


def squarify(things, x, y, w, h):
    """The landing page's treemap layout: tiles whose area is their value, folders first, then by size, and
    "+N more" at the end. With few tiles two may swap places if that gives better shapes."""
    total = sum(i["v"] for i in things)
    if not total or w <= 0 or h <= 0:
        return []
    tiles = sorted(({**i, "a": i["v"] / total * w * h} for i in things), key=lambda i: (ORDER[i["kind"]], -i["a"]))
    best, out = rows(tiles, x, y, w, h)
    if len(tiles) <= 8:
        for i, j in combinations(range(len(tiles)), 2):
            if ORDER[tiles[i]["kind"]] == ORDER[tiles[j]["kind"]]:
                swapped = tiles[:]
                swapped[i], swapped[j] = tiles[j], tiles[i]
                cost, other = rows(swapped, x, y, w, h)
                if cost < best - 1e-9:
                    best, out = cost, other
    return out


def rows(tiles, x, y, w, h):
    """Places the tiles in this order, in rows along the left or the top of what is left. Of many ways to cut the
    rows it takes the one with the best shapes. Returns (how far from the best shape, tiles)."""
    n = len(tiles)
    keep = max(3, min(16, 640 // n))
    ways = [[] for _ in range(n + 1)]  # for each number of tiles placed: (rank, cost, what is left, way before, row)
    ways[0].append((0, 0, (x, y, w, h), None, None))
    for i in range(n):
        for way in sorted(ways[i], key=lambda s: s[0])[:keep]:
            _, before, (x, y, w, h), _, _ = way
            for left in (True, False):
                side, area = h if left else w, 0
                for j in range(i, n):
                    area += tiles[j]["a"]
                    t = area / side
                    if j > i and t * (j - i + 1) > 5 * side:
                        break  # the row's tiles only get flatter from here
                    lengths = [tile["a"] / t for tile in tiles[i : j + 1]]
                    shapes = [(t / length if left else length / t) / WIDE for length in lengths]
                    cost = before + sum(max(s, 1 / s) ** 2 * (2 if s * WIDE < 1 else 1) for s in shapes)
                    rest, m = (x + t, y, w - t, h) if left else (x, y + t, w, h - t), n - 1 - j
                    shape = rest[2] / rest[3] / WIDE if m else 1
                    long = max(shape, 1 / shape) / m if m else 1
                    rank = cost + m * max(0, long - 1) ** 2
                    ways[j + 1].append((rank, cost, rest, way, (i, t, left, lengths)))
    out = []
    way = min(ways[n], key=lambda s: s[1])
    best = way[1]
    while way[3]:
        (x, y, _, _), (i, t, left, lengths) = way[3][2], way[4]
        for tile, length in zip(tiles[i:], lengths):
            out.append({**tile, "x": x, "y": y, "w": t if left else length, "h": length if left else t})
            x, y = (x, y + length) if left else (x + length, y)
        way = way[3]
    return best, out


def place(things, start, stop, area, gap, free=lambda q: False):
    """Lays tiles out so that each has room for its name and all its labels, which are the same size on all of them: if
    some do not, the small ones get bigger, then the labels get smaller, then the smallest tiles are grouped, from
    `start` tiles down to `stop`. None if even that is not enough. things(n) gives at most n tiles; tiles that are
    `free` need no check."""
    count = max(1, start)
    while count >= max(1, stop):
        if count * 420 <= area[2] * area[3]:
            tiles = things(count)
            vs = [i["v"] for i in tiles]
            mean = sum(vs) / len(vs)
            tries = [
                squarify([{**i, "v": max(i["v"], least, 1)} for i in tiles], *area)
                for least in (min(0.25 * max(vs), 0.5 * mean), 0.75 * mean, mean)
            ]
            for size in LABELS:
                for out in tries:
                    if all(free(q) or labels(q["fns"], q["w"] - gap, q["h"] - gap, size) for q in out):
                        return [{**q, "size": size} for q in out]
        count = min(count - 1, int(count * 0.85))
    return None


def fit(text, size, room, smallest):
    """Shrinks the font, then shortens the text with an ellipsis, until it fits. All names are bold, which takes
    about 0.6 of the font size per letter."""
    while len(text) * size * 0.6 > room and size > smallest:
        size -= 1
    while len(text) * size * 0.6 > room and len(text) > 1:
        text = text[:-2] + "…" if len(text) > 2 else text[:1]
    return text, size


# label sizes: the usual one, and a smaller one for when there is no room next to the name
LABELS = [
    {"h": 17, "font": 11, "char": 7, "pad": 12, "gap": 4, "edge": 7, "low": 4, "foot": 6, "side": 10}
    | {"min_w": 44, "min_h": 30, "roomy": 32, "beside": 40, "line": 18},
    {"h": 13, "font": 9, "char": 5.6, "pad": 7, "gap": 3, "edge": 4, "low": 1, "foot": 3, "side": 6}
    | {"min_w": 26, "min_h": 19, "roomy": 24, "beside": 26, "line": 12},
]


def labels(fns, w, h, s):
    """Origin labels of size s in rows at the bottom right, as on the landing page: (rows, room left for the
    name), or None if the tile is too small for both."""
    rows = []
    for o in origins(fns):
        width = len(TAGS[o]) * s["char"] + s["pad"]
        if rows and rows[-1]["width"] + s["gap"] + width <= w - 2 * s["edge"]:
            rows[-1]["all"].append((o, width))
            rows[-1]["width"] += s["gap"] + width
        else:
            rows.append({"all": [(o, width)], "width": width})
    widest = max((r["width"] for r in rows), default=0)
    if w < s["min_w"] or h < s["min_h"] or widest > w - 2 * s["edge"]:
        return None
    high, wide = len(rows) * (s["h"] + 3) + s["foot"], widest + s["side"]
    if h - high >= s["roomy"]:
        return rows, (w, h - high)
    if w - wide >= s["beside"] and h >= high:
        return rows, (w - wide, h)
    return (rows, (w, h - high)) if h - high >= s["line"] else None


def rect(out, x, y, w, h, fill, rx=8):
    if w > 0 and h > 0:
        out.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}"/>')


def text(out, x, y, content, size, fill=INK, weight=400, anchor="start", baseline="auto"):
    out.append(
        f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size:.0f}" font-weight="{weight}" fill="{fill}" '
        f'text-anchor="{anchor}" dominant-baseline="{baseline}">{escape(content)}</text>'
    )


def badge(out, x, y, origin, width, size, fill=None):
    rect(out, x, y, width, size["h"], fill or COLORS[origin], rx=size["h"] / 2)
    text(out, x + width / 2, y + size["h"] / 2, TAGS[origin], size["font"], "#1b1d22", 700, "middle", "central")


def badges(out, fns, x, y, w, h, size, fill=None):
    """Origin labels at the bottom right, as on the landing page. Returns the room left for the name."""
    rows, room = labels(fns, w, h, size) or ([], (w, h))
    for n, row in enumerate(rows):
        bx = x + w - size["edge"] - row["width"]
        by = y + h - size["low"] - (len(rows) - n) * (size["h"] + 3)
        for o, width in row["all"]:
            badge(out, bx, by, o, width, size, fill)
            bx += width + size["gap"]
    return room


def svg_tile(out, item, q, fill):
    """A folder, a file or "+N more": its name, file count and origin labels. With only one origin it has that colour,
    otherwise `fill`."""
    only = origins(item["fns"])
    fill, label_fill = (COLORS[only[0]], "#FFFFFFBF") if len(only) == 1 else (fill, None)
    w, h = max(0, q["w"] - 4), max(0, q["h"] - 4)
    x, y = q["x"] + 2, q["y"] + 2
    rect(out, x, y, w, h, fill)
    wide, room = badges(out, item["fns"], x, y, w, h, q["size"], label_fill)
    caption = files_word(item["count"]) if item["kind"] != "file" and room > 60 else ""
    size = max(9 if wide < 60 or room < 16 else 11, min(18, wide / 5, room / 3))
    name, size = fit(item["name"], size, wide - (6 if wide < 60 else 12), 9)
    text(out, x + wide / 2, y + room / 2 - (7 if caption else 0), name, size, INK, 600, "middle", "middle")
    if caption:
        text(out, x + wide / 2, y + room / 2 + 12, caption, 11, MUTED, 400, "middle", "middle")


def opens(q):
    """Whether a folder is big enough to show what is in it."""
    return q["kind"] == "dir" and q["w"] > 130 and q["h"] > 90


def level(node, log, x, y, w, h, depth):
    """The tiles of a folder; None if they do not fit. A folder inside another one groups its smallest."""
    count = len(items(node, log))
    if not count:
        return []
    return place(
        lambda n: items(node, log, n), count, 1 if depth else count, (x, y, w, h), 4, lambda q: not depth and opens(q)
    )


def svg_map(out, tiles, log, depth):
    """One level deep, as on the landing page: top-level folders open up into their folders and files, where there is
    room. Everything else is a single lot."""
    for q in tiles:
        sx, sy, sw, sh = q["x"] + 2, q["y"] + 2, q["w"] - 4, q["h"] - 4
        inner = not depth and opens(q) and level(q["node"], log, sx + 3, sy + 20, sw - 6, sh - 23, 1)
        if inner:
            rect(out, sx, sy, sw, sh, SECTION, rx=12)
            title, size = fit(f"{q['name']} · {files_word(q['count'])}", 11, sw - 18, 9)
            text(out, sx + 8, sy + 15, title, size, "#4A4F5A", 700)
            svg_map(out, inner, log, 1)
        else:
            svg_tile(out, q, q, WHITE if q["kind"] == "file" else (LOT if depth else SECTION))


def legend(out, fns, x, y):
    """What the colours mean, in one row: each origin's badge, name and share of the lines."""
    total = sum(e["lines"] for e in fns) or 1
    for o, tag in TAGS.items():
        width = len(tag) * LABELS[0]["char"] + LABELS[0]["pad"]
        badge(out, x, y, o, width, LABELS[0])
        share = round(100 * sum(e["lines"] for e in fns if e["origin"].lower() == o) / total)
        label = f"{NAMES[o][0].upper()}{NAMES[o][1:]} · {share}%"
        text(out, x + width + 7, y + 8.5, label, 12, MUTED, 400, baseline="central")
        x += width + 7 + len(label) * 12 * 0.55 + 22


def svg(root, log, width=940):
    """The landing page's "All files" map as a picture.
    The default size is the map's on the landing page at full width (1240 px page, 280 px side column), so
    the layout comes out the same; the map is 0.56 times as high as it is wide, between 360 and 640."""
    pad, bar, foot = 16, 46, 30
    map_w = width - 2 * pad
    map_h = round(max(360, min(640, map_w * 0.56)))
    while (tiles := level(root, log, pad, pad + bar, map_w, map_h, 0)) is None:  # too many tiles: a higher map
        map_h = round(map_h * 1.25)
    height = pad + bar + map_h + foot + pad
    out = [
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" '
            'font-family="system-ui, -apple-system, Segoe UI, Helvetica, Arial, sans-serif">'
        ),
        f'<rect x="0" y="0" width="{width}" height="{height}" rx="18" fill="{STAGE}"/>',
    ]
    text(out, pad + 4, pad + 22, "All files", 15, "#15171C", 700)
    total = sum(e["lines"] for e in root["fns"])
    summary = f"{len(root['fns'])} functions · {files_word(root['count'])} · {total:,} lines"
    text(out, width - pad - 4, pad + 22, summary, 13, MUTED, 400, "end")
    svg_map(out, tiles, log, 0)
    legend(out, root["fns"], pad + 4, pad + bar + map_h + 14)
    out.append("</svg>")
    return "\n".join(out) + "\n"


def write():
    """Creates both files in the current folder. Returns their names."""
    log, uses = load()
    files = {"accountability_map.svg": svg(build_tree(log), log), "accountability_map.html": page(log, uses)}
    for name, content in files.items():
        with open(name, "w", encoding="utf-8") as file:
            file.write(content)
    return list(files)


if __name__ == "__main__":
    work_in(sys.argv[1] if len(sys.argv) > 1 else None)
    print("Wrote " + " and ".join(write()))
