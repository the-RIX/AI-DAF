{
  const D = __DATA__,
    view = document.getElementById("view"),
    side = document.getElementById("side"),
    crumbs = document.getElementById("crumbs");
  const MAX_ITEMS = 40,
    MAX_FUNCTIONS = 16, // in a file that is not opened; fewer if its tile is small, as each function gets about FUNCTION_AREA
    FUNCTION_AREA = 2000;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";"),
    col = (o) => D.colors[o] || "#dddddd",
    pill = (o, title = "") =>
      `<span class="pill" style="background:${col(o)}" title="${title}">${esc(D.tags[o] || o)}</span>`;
  const NS = "http://www.w3.org/2000/svg",
    mk = (t, a) => {
      const e = document.createElementNS(NS, t);
      for (const k in a) e.setAttribute(k, a[k]);
      return e;
    };
  const byPath = {};
  D.files.forEach((f) => (byPath[f.path] = f));
  const tagsOf = (fns) => Object.keys(D.tags).filter((o) => fns.some((x) => x.origin === o)),
    tags = (f) => tagsOf(f.fns);
  let pinned = null,
    kept = null,
    shown,
    shownFile = null,
    map = new Map(),
    dirLots = new Map(); // kept: the file pinned with the pin; pinned: the file that stays shown, which is kept, else the open one
  const more = new Map(); // folder -> its "+N more" group, kept so it stays the same object

  // ---- folder tree: chains of single folders are merged ("src/app/core"), sizes and functions are summed up
  const node = (name, path, parent) => ({ name, path, parent, dirs: new Map(), files: [] });
  const root = node("", "", null);
  D.files.forEach((f) => {
    let n = root;
    const parts = f.path.split("/");
    parts.slice(0, -1).forEach((p, i) => {
      if (!n.dirs.has(p)) n.dirs.set(p, node(p, parts.slice(0, i + 1).join("/"), n));
      n = n.dirs.get(p);
    });
    n.files.push(f);
  });
  (function prep(n) {
    for (const [k, d] of [...n.dirs]) {
      let c = d;
      while (!c.files.length && c.dirs.size === 1) {
        const only = [...c.dirs.values()][0];
        only.name = c.name + "/" + only.name;
        c = only;
      }
      c.parent = n;
      n.dirs.delete(k);
      n.dirs.set(c.name, c);
      prep(c);
    }
    n.files.forEach((f) => (f.node = n));
    n.fns = [...n.files.flatMap((f) => f.fns), ...[...n.dirs.values()].flatMap((d) => d.fns)];
    n.lines = n.fns.reduce((s, x) => s + x.lines, 0);
    n.count = n.files.length + [...n.dirs.values()].reduce((s, d) => s + d.count, 0);
  })(root);
  const inside = new Map(),
    filesIn = (n) => {
      if (!inside.has(n))
        inside.set(
          n,
          n.group
            ? n.group.flatMap((i) => (i.f ? [i.f] : filesIn(i.d)))
            : [...n.files, ...[...n.dirs.values()].flatMap(filesIn)],
        );
      return inside.get(n);
    };

  // what a folder shows: its folders and files; past MAX_ITEMS the smallest are grouped into one "+N more" lot
  function items(n, most = MAX_ITEMS) {
    let it = n.group || [
      ...[...n.dirs.values()].map((d) => ({ d, v: d.lines, fns: d.fns })),
      ...n.files.map((f) => ({ f, v: f.lines, fns: f.fns })),
    ];
    if (!n.group && it.length > most) {
      const key = most === MAX_ITEMS ? n : n.path + "|" + most;
      it = [...it].sort((a, b) => b.v - a.v);
      const rest = it.slice(most - 1);
      it = it.slice(0, most - 1);
      if (!more.has(key)) {
        const g = {
          name: "+" + rest.length + " more",
          path: n.path,
          parent: n,
          group: rest,
          dirs: new Map(),
          files: [],
        };
        g.fns = rest.flatMap((i) => i.fns);
        g.lines = rest.reduce((s, i) => s + i.v, 0);
        g.count = rest.reduce((s, i) => s + (i.f ? 1 : i.d.count), 0);
        more.set(key, g);
      }
      const g = more.get(key);
      it.push({ g, v: g.lines, fns: g.fns });
    }
    return it;
  }
  // the functions of a file, in the same way. They need no room for labels (fns), as their colour says it; "+N more" and a file without functions do
  const functions = (f) => (most) => {
    const all = f.fns.map((x) => ({ x0: x, v: x.lines, fns: whole(f) ? [x] : [] }));
    if (all.length <= most) return all;
    const rest = all.sort((a, b) => b.v - a.v).splice(most - 1);
    return [...all, { rest, v: rest.reduce((s, i) => s + i.v, 0), fns: rest.map((i) => i.x0) }];
  };
  // lays tiles out so that each has room for its name and all its labels, which are the same size on all of them: if some do not,
  // the small ones get bigger, then the labels get smaller, then the smallest tiles are grouped, from `from` tiles down to `to`.
  // Null if even that is not enough. free: tiles that need no check
  function place(list, from, to, x, y, w, h, gap, free = () => false) {
    for (let k = Math.max(1, from); k >= Math.max(1, to); k = Math.min(k - 1, Math.floor(k * 0.85))) {
      if (k * 420 > w * h) continue;
      const it = list(k),
        vs = it.map((i) => i.v),
        mean = vs.reduce((a, b) => a + b, 0) / vs.length;
      const tries = [Math.min(0.25 * Math.max(...vs), 0.5 * mean), 0.75 * mean, mean].map((least) =>
        squarify(
          it.map((i) => ({ ...i, v: Math.max(i.v, least, 1) })),
          x,
          y,
          w,
          h,
        ),
      );
      for (const s of LABELS) {
        const out = tries.find((all) => all.every((q) => free(q) || labels(q.fns, q.w - gap, q.h - gap, s).ok));
        if (out) return out.map((q) => ({ ...q, s }));
      }
    }
    return null;
  }

  // the treemap: tiles whose area is their value, folders first, then by size, and "+N more" at the end, which is the bottom right.
  // With few tiles two may swap places if that gives better shapes. Best is a bit wider than high, as names are, and higher than wide counts double
  const WIDE = 1.7,
    rank = (i) => (i.g || i.rest ? 2 : i.d ? 0 : 1);
  function squarify(items, x, y, w, h) {
    const sum = items.reduce((s, i) => s + i.v, 0),
      n = items.length;
    if (!sum || w <= 0 || h <= 0) return [];
    const all = items.map((i) => ({ ...i, a: (i.v / sum) * w * h })).sort((a, b) => rank(a) - rank(b) || b.a - a.a);
    let best = rows(all, x, y, w, h);
    if (n <= 8)
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
          if (rank(all[i]) === rank(all[j])) {
            const swapped = [...all];
            swapped[i] = all[j];
            swapped[j] = all[i];
            const r = rows(swapped, x, y, w, h);
            if (r.cost < best.cost - 1e-9) best = r;
          }
    return best.out;
  }
  // tiles in this order, placed in rows along the left or the top of what is left.
  // It tries many ways to cut the rows, keeps the most promising ones for each number of tiles placed, and takes the one with the best shapes
  function rows(all, x, y, w, h) {
    const n = all.length,
      keep = Math.max(3, Math.min(16, Math.floor(640 / n))),
      ways = Array.from({ length: n + 1 }, () => []);
    ways[0].push({ x, y, w, h, cost: 0 });
    for (let i = 0; i < n; i++)
      for (const s of ways[i].sort((a, b) => a.rank - b.rank).slice(0, keep))
        for (const left of [true, false]) {
          const side = left ? s.h : s.w;
          let area = 0;
          for (let j = i; j < n; j++) {
            area += all[j].a;
            const t = area / side;
            if (j > i && t * (j - i + 1) > 5 * side) break; // the row's tiles only get flatter from here
            let cost = s.cost;
            for (let k = i; k <= j; k++) {
              const l = all[k].a / t,
                shape = (left ? t / l : l / t) / WIDE;
              cost += Math.max(shape, 1 / shape) ** 2 * (shape * WIDE < 1 ? 2 : 1);
            }
            const r = left ? { x: s.x + t, y: s.y, w: s.w - t, h: s.h } : { x: s.x, y: s.y + t, w: s.w, h: s.h - t },
              m = n - 1 - j,
              rest = r.w / r.h / WIDE,
              long = m ? Math.max(rest, 1 / rest) / m : 1;
            ways[j + 1].push({ ...r, cost, rank: cost + m * Math.max(0, long - 1) ** 2, from: s, i, j, t, left });
          }
        }
    const out = [],
      last = ways[n].reduce((a, b) => (b.cost < a.cost ? b : a));
    for (let s = last; s.from; s = s.from) {
      let o = 0;
      for (let k = s.i; k <= s.j; k++) {
        const l = all[k].a / s.t;
        out.push(
          s.left
            ? { ...all[k], x: s.from.x, y: s.from.y + o, w: s.t, h: l }
            : { ...all[k], x: s.from.x + o, y: s.from.y, w: l, h: s.t },
        );
        o += l;
      }
    }
    return { out, cost: last.cost };
  }
  function fit(t, s, max, min = 11) {
    t.textContent = s;
    let fs = parseFloat(getComputedStyle(t).fontSize) || 14;
    try {
      while (t.getBBox().width > max && fs > min) {
        fs--;
        t.style.fontSize = fs + "px";
      }
      t.style.fontSize = fs + "px";
      while (t.getBBox().width > max && s.length > 1) {
        s = s.slice(0, -1);
        t.textContent = s + "…";
      }
    } catch (e) {}
  }

  // ---- drawing one folder level: subfolders as sections with their contents, deeper folders as folder lots
  let cur = root,
    svg,
    zoomed = null;
  const tiles = new Map(); // zoomed: the file that fills the map; tiles: file or folder -> where it is drawn
  // the origin labels, in a row at the bottom right, or more rows if the tile is narrow; smaller ones if there is no room next to the name
  const LABELS = [
    {
      h: 17,
      font: 11,
      char: 7,
      pad: 12,
      gap: 4,
      edge: 7,
      low: 4,
      foot: 6,
      side: 10,
      minW: 44,
      minH: 30,
      roomy: 32,
      beside: 40,
      line: 18,
    },
    {
      h: 13,
      font: 9,
      char: 5.6,
      pad: 7,
      gap: 3,
      edge: 4,
      low: 1,
      foot: 3,
      side: 6,
      minW: 26,
      minH: 19,
      roomy: 24,
      beside: 26,
      line: 12,
    },
  ];
  function labels(fns, w, h, s) {
    const has = tagsOf(fns),
      none = { rows: [], high: 0, wide: 0, spots: [{ w, h }] };
    if (!has.length) return { ...none, ok: w >= 30 && h >= 14 }; // only a name
    const rows = [];
    has.forEach((o) => {
      const width = D.tags[o].length * s.char + s.pad,
        last = rows[rows.length - 1];
      if (last && last.width + s.gap + width <= w - 2 * s.edge) {
        last.all.push({ o, width });
        last.width += s.gap + width;
      } else rows.push({ all: [{ o, width }], width });
    });
    const widest = Math.max(...rows.map((r) => r.width)),
      high = rows.length * (s.h + 3) + s.foot,
      wide = widest + s.side,
      above = { w, h: h - high },
      beside = { w: w - wide, h };
    const spots =
      w >= s.minW && h >= s.minH && widest <= w - 2 * s.edge
        ? [above.h >= s.roomy && above, beside.w >= s.beside && h >= high && beside, above.h >= s.line && above].filter(
            Boolean,
          ) // where the name can go, best first
        : [];
    return spots.length ? { rows, high, wide, spots, ok: true } : { ...none, ok: false };
  }
  function badges(g, fns, w, h, s, cls = "pb") {
    const { rows } = labels(fns, w, h, s);
    rows.forEach((row, i) => {
      let x = w - s.edge - row.width;
      const y = h - s.low - (rows.length - i) * (s.h + 3);
      row.all.forEach(({ o, width }) => {
        const label = { fns: fns.filter((n) => n.origin === o), origin: o }; // label: for the editor
        const r = mk("rect", { class: cls, x, y, width, height: s.h, rx: s.h / 2, fill: col(o) }),
          t = mk("text", {
            class: cls,
            x: x + width / 2,
            y: y + s.h / 2,
            "text-anchor": "middle",
            "dominant-baseline": "central",
            "font-size": s.font,
            "font-weight": 700,
            fill: "#1b1d22",
          });
        t.textContent = D.tags[o];
        r.label = t.label = label;
        g.append(r, t);
        x += width + s.gap;
      });
    });
  }
  function lot(parent, q, name, cls, caption) {
    const w = Math.max(0, q.w - 4),
      h = Math.max(0, q.h - 4),
      g = mk("g", { transform: `translate(${q.x + 2},${q.y + 2})`, class: cls });
    g.labelSize = q.s;
    g.append(
      mk("rect", {
        class: "treemapLeaf" + (cls === "hit" ? "" : " folderLot"),
        width: w,
        height: h,
        rx: 8,
      }),
    );
    parent.append(g);
    const { w: wide, h: room } = labels(q.fns, w, h, q.s).spots[0],
      mid = room / 2,
      max = wide - (wide < 60 ? 6 : 12); // keep the name clear of the labels
    const t = mk("text", {
      class: "nm",
      x: wide / 2,
      y: mid - (caption && room > 60 ? 7 : 0),
      "text-anchor": "middle",
      "dominant-baseline": "middle",
    });
    t.style.fontSize = Math.max(wide < 60 || room < 16 ? 9 : 11, Math.min(18, wide / 5, room / 3)) + "px";
    g.append(t);
    fit(t, name, max, 9);
    if (caption && room > 60) {
      const c = mk("text", {
        class: "cap",
        x: wide / 2,
        y: mid + 12,
        "text-anchor": "middle",
        "dominant-baseline": "middle",
      });
      g.append(c);
      fit(c, caption, max, 10);
    }
    badges(g, q.fns, w, h, q.s);
    return g;
  }
  const opens = (q) => q.d && q.w > 130 && q.h > 90; // a folder big enough to show what is in it
  const level = (n, x, y, w, h, depth) => {
    const count = items(n).length;
    return place(
      (k) => items(n, k),
      count,
      depth ? 1 : count,
      x,
      y,
      w,
      h,
      4,
      (q) => !depth && opens(q),
    );
  };
  function draw(parent, all, depth) {
    all.forEach((q) => {
      const inner = !depth && opens(q) && level(q.d, 4, 22, q.w - 12, q.h - 30, 1);
      if (q.f) {
        const g = lot(parent, q, base(q.f), "hit");
        map.set(g, q.f);
        tiles.set(q.f, g);
      } else if (inner) {
        const s = mk("g", { transform: `translate(${q.x + 2},${q.y + 2})` });
        parent.append(s);
        tiles.set(q.d, s);
        s.append(mk("rect", { class: "sec", width: q.w - 4, height: q.h - 4, rx: 14 }));
        const t = mk("text", { class: "secl", x: 9, y: 16 });
        s.append(t);
        fit(t, q.d.name + "/", q.w - 24, 10);
        s.firstChild.onclick = t.onclick = (e) => {
          e.stopPropagation();
          go(q.d);
        };
        draw(s, inner, 1);
      } else {
        const d = q.d || q.g,
          g = lot(parent, q, q.d ? d.name + "/" : d.name, "go", d.count + (d.count === 1 ? " file" : " files"));
        dirLots.set(g, d);
        tiles.set(d, g);
      }
    });
  }

  // ---- a file filling the map: a tile for each function
  function drawFile(f, all) {
    all.forEach((q) => {
      const x = q.x0,
        w = Math.max(0, q.w - 6),
        h = Math.max(0, q.h - 6),
        g = mk("g", { transform: `translate(${q.x + 3},${q.y + 3})` });
      svg.append(g);
      g.append(fnRect(f, x, w, h, 8));
      const labelled = (w >= 90 && h >= 48) || whole(f),
        l = labelled ? { ...q, fns: [x], s: whole(f) ? q.s : LABELS[0] } : q; // the bigger ones also have their label, to press in the editor
      const size = Math.max(w < 60 || h < 34 ? 9 : 11, Math.min(22, w / 9, h / 3)),
        pad = fnName(g, x.name, l, w, h, size);
      if (h > size + 34 && w > 60) {
        const c = mk("text", { class: "fncap", x: pad, y: size + pad + 18 });
        g.append(c);
        const n = whole(f) ? (x.code == null || x.note ? 0 : x.code.split("\n").length) : x.lines;
        fit(c, n ? n + (n === 1 ? " line" : " lines") : "Show text", w - 2 * pad - (labelled ? 45 : 0), 10);
      }
      badges(g, l.fns, w, h, l.s, "pb onfn");
    });
  }
  // a function's tile, which shows its code when clicked
  function fnRect(f, x, width, height, rx) {
    const r = mk("rect", { class: "fn fnhit", width, height, rx, fill: col(x.origin) });
    r.fnRef = x;
    r.addEventListener("click", (e) => {
      e.stopPropagation();
      showCode(f, x);
    });
    return r;
  }
  // a function's name at the top left of its tile, clear of its label; returns its distance from the edge
  function fnName(g, name, q, w, h, size) {
    const room = labels(q.fns, w, h, q.s).spots[0],
      pad = w < 60 ? 4 : w < 120 ? 7 : 10,
      t = mk("text", { class: "fnname", x: pad, y: Math.min(room.h / 2 + size * 0.35, size + pad - 1) });
    t.style.fontSize = size + "px";
    g.append(t);
    fit(t, name, room.w - 2 * pad + 2, 9);
    if (q.rest && t.textContent !== name) t.textContent = name.split(" ")[0]; // "+5" rather than "+5 mo…"
    return pad;
  }

  // ---- zooming: the clicked tile grows until it fills the map, and shrinks back on the way out
  const outer = (t) => (t.node ? folderOf(t) : t.parent); // the folder around a file or folder
  function zoom(inner, inward, change) {
    const before = svg,
      place = () => {
        for (let t = inner; t; t = outer(t)) {
          const g = tiles.get(t);
          if (!g) continue;
          const a = g.querySelector("rect.treemapLeaf,rect.sec").getBoundingClientRect(),
            b = svg.getBoundingClientRect();
          return { x: a.x - b.x, y: a.y - b.y, w: a.width, h: a.height, W: b.width, H: b.height };
        }
      };
    const from = inward && place();
    change();
    const r = inward ? from : place();
    if (!r || !r.w || !r.h || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    const small = `translate(${r.x}px,${r.y}px) scale(${r.w / r.W},${r.h / r.H})`,
      large = `scale(${r.W / r.w},${r.H / r.h}) translate(${-r.x}px,${-r.y}px)`,
      full = "none",
      now = svg,
      timing = { duration: 380, easing: "cubic-bezier(.4,0,.2,1)", fill: "both" };
    before.classList.add("ghost");
    view.append(before);
    view.classList.add("zooming");
    [before, now].forEach((s) => (s.style.transformOrigin = "0 0"));
    before.animate(
      [
        { transform: full, opacity: 1 },
        { transform: inward ? large : small, opacity: 0 },
      ],
      timing,
    );
    const a = now.animate(
      [
        { transform: inward ? small : large, opacity: 0 },
        { transform: full, opacity: 1 },
      ],
      timing,
    );
    setTimeout(() => {
      a.cancel();
      before.remove();
      now.style.animation = "none";
      if (svg === now) view.classList.remove("zooming");
    }, 400);
  }
  function around(t) {
    const all = [];
    for (; t; t = outer(t)) all.push(t);
    return all;
  }
  function setFolder(n) {
    cur = n;
    const at = zoomed ? zoomed.path : n.group ? null : n.path;
    if (at !== null) history.replaceState(null, "", "#" + encodeURIComponent(at));
  }
  function go(n) {
    const at = zoomed || cur,
      inward = !zoomed && around(n).includes(cur),
      outward = around(at).includes(n);
    zoom(inward ? n : outward ? at : null, inward, () => {
      if (zoomed) {
        zoomed = null;
        pinned = kept;
        if (openFn) showCode(null);
      }
      setFolder(n);
      render();
    });
  }
  function openFile(f, folder) {
    if (openFn && !f.fns.includes(openFn)) showCode(null);
    zoomed = f;
    pinned = kept || f;
    setFolder(folder);
    render();
  }

  // the arrow at the top left: from a file to its folder, from a folder to the one around it
  const back = document.getElementById("back"),
    up = () => (zoomed ? cur : cur.parent);
  back.onclick = () => {
    if (up()) go(up());
  };

  function render() {
    const W = Math.max(300, view.clientWidth),
      n = zoomed ? zoomed.fns.length : 0;
    let H = Math.round(Math.max(360, Math.min(640, W * 0.56), (n * 1300) / W)),
      all;
    map = new Map();
    dirLots = new Map();
    tiles.clear();
    while (!(all = zoomed ? place(functions(zoomed), n, n, 0, 0, W, H, 6) : level(cur, 0, 0, W, H, 0)) && H < 50000)
      H = Math.round(H * 1.25); // a higher map if there are too many tiles
    svg = mk("svg", { id: "fp", viewBox: `0 0 ${W} ${H}`, width: W, height: H });
    view.replaceChildren(svg);
    if (zoomed) drawFile(zoomed, all || []);
    else draw(svg, all || [], 0);
    back.disabled = !up();
    crumbBar();
    shown = undefined;
    show(pinned);
  }
  let crumbNodes = [];
  function crumbBar() {
    const path = [];
    crumbNodes = path;
    for (let n = cur; n; n = n.parent) path.unshift(n);
    const steps = path.map((n) => ({ n, name: n === root ? "All files" : n.name + (n.group ? "" : "/") }));
    if (zoomed) steps.push({ name: base(zoomed) });
    crumbs.replaceChildren(
      ...steps.flatMap(({ n, name }, i) => {
        const b = document.createElement("button"),
          s = document.createElement("span");
        b.textContent = name;
        s.textContent = "›";
        if (i === steps.length - 1) b.setAttribute("aria-current", "page");
        else b.onclick = () => go(n);
        return i ? [s, b] : [b];
      }),
    );
  }
  function folderOf(f) {
    const n = f.node,
      g = items(n) && more.get(n);
    return g && g.group.some((i) => i.f === f) ? g : n;
  } // a file grouped into "+N more" lives in that group
  function goTo(f, x) {
    openFile(f, [...map.values()].includes(f) ? cur : folderOf(f));
    if (x && openFn !== x) showCode(f, x);
  }

  // ---- side panel, dependencies, function code
  const code = document.getElementById("code");
  let openFn = null;
  const textLabel = () => {
    const b = side.querySelector(".filetext");
    if (b) b.textContent = openFn && openFn === shownFile?.fns[0] ? "Hide text" : "Show text";
  };
  function showCode(f, x) {
    if (!x || openFn === x) {
      openFn = null;
      textLabel();
      code.hidden = true;
      code.replaceChildren();
      side.querySelectorAll("li.open").forEach((l) => l.classList.remove("open"));
      return;
    }
    openFn = x;
    textLabel();
    code.hidden = false;
    code.style.animation = "none";
    code.offsetWidth;
    code.style.animation = "";
    code.innerHTML = `<header><span class="m">${esc(f.path)}</span><b>${esc(x.name)}</b>${pill(x.origin)}<button aria-label="Close code">×</button></header>`;
    code.querySelector("button").onclick = () => showCode(f, x);
    if (x.note || x.code == null) {
      const p = document.createElement("p");
      p.className = "m";
      p.textContent = x.note || "The code was not found in the file.";
      code.append(p);
    }
    if (x.code != null) {
      const pre = document.createElement("pre");
      pre.style.setProperty("--start", x.start - 1);
      x.code.split("\n").forEach((l) => {
        const s = document.createElement("span");
        s.textContent = l;
        pre.append(s);
      });
      code.append(pre);
    }
    side.querySelectorAll("li[data-i]").forEach((l) => l.classList.toggle("open", f.fns[+l.dataset.i] === x));
    code.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  side.addEventListener("click", (e) => {
    if (e.target.closest(".filetext")) return showCode(shownFile, shownFile.fns[0]);
    if (e.target.closest(".pinopen")) return setPin(kept === zoomed ? null : zoomed);
    const l = e.target.closest("li[data-i]"),
      p = e.target.closest("li[data-p]");
    if (l && shownFile) showCode(shownFile, shownFile.fns[+l.dataset.i]);
    else if (p) goTo(byPath[p.dataset.p]);
  });
  function summary(n = cur) {
    const all = n.fns,
      t = all.reduce((s, f) => s + f.lines, 0) || 1;
    side.innerHTML = `<div class="m">${n === root ? "Whole codebase" : esc(n.group ? n.path + " · " + n.name : n.path + "/")}</div><h1>${all.length} functions</h1><div class="m">${n.count} files, ${t} lines</div>${Object.keys(
      D.tags,
    )
      .map((o) => {
        const v = all.filter((f) => f.origin === o).reduce((s, f) => s + f.lines, 0);
        return v ? `<div style="margin-top:6px">${pill(o)}${Math.round((v / t) * 100)}%</div>` : "";
      })
      .join("")}`;
  }
  function reach(f) {
    const out = new Map(),
      seen = new Set([f.path]);
    let level = [{ f, chain: [] }],
      depth = 1;
    while (level.length) {
      const next = new Map();
      level.forEach((g) =>
        g.f.uses.forEach((p) => {
          if (seen.has(p) || !byPath[p]) return;
          if (!next.has(p)) next.set(p, { f: byPath[p], depth, chain: depth > 1 ? [...g.chain, g.f] : [] });
        }),
      );
      next.forEach((r, p) => {
        seen.add(p);
        out.set(p, r);
      });
      level = [...next.values()];
      depth++;
    }
    return out;
  }
  const base = (f) => f.path.split("/").pop();
  const whole = (f) => f.fns.length === 1 && f.fns[0].name === base(f); // a file without functions: the hook logs it as one entry with the file's name
  function deps(f) {
    const all = [...reach(f).values()],
      near = all.filter((r) => r.depth === 1),
      far = all.filter((r) => r.depth > 1);
    if (!all.length) return '<p class="m">Does not depend on other files in the log.</p>';
    const li = (r) =>
      `<li data-p="${esc(r.f.path)}" title="${esc(r.f.path)}"><span><b>${esc(base(r.f))}</b>${r.chain.length ? `<small>via ${esc(base(r.chain[0]))}</small>` : ""}</span><span class="tags">${tags(
        r.f,
      )
        .map((o) => pill(o, "Contains functions by: " + D.tags[o]))
        .join("")}</span></li>`; // via: the file it imports itself that leads there
    return (
      `<h2>Depends on</h2><ul>${near.map(li).join("")}</ul>` +
      (far.length ? `<h2>Might also depend on</h2><ul>${far.map(li).join("")}</ul>` : "")
    );
  }
  function detail(f) {
    if (shownFile !== f) side.scrollTop = 0;
    shownFile = f;
    side.innerHTML = `<div class="m">${esc(f.path)}</div><h1>${esc(base(f))}</h1>${tags(f)
      .map((o) => pill(o))
      .join(
        "",
      )}${zoomed ? `<div><button class="pinopen">${kept === zoomed ? "Unpin" : kept ? "Pin " + esc(base(zoomed)) + " instead" : "Pin this file"}</button></div>` : ""}
  ${deps(f)}<h2>Functions</h2>${whole(f) ? `<p class="m">None, so the file has one label${f.fns[0].agent ? " (" + esc(f.fns[0].agent) + ")" : ""}.</p><button class="filetext">${openFn === f.fns[0] ? "Hide text" : "Show text"}</button>` : `<ul>${f.fns.map((x, i) => `<li data-i="${i}" class="${openFn === x ? "open" : ""}" title="Show code"><i style="background:${col(x.origin)}"></i><span>${esc(x.name).replace(/[._]/g, "$&<wbr>")}${x.agent ? ` <span class="m">${esc(x.agent)}</span>` : ""}</span></li>`).join("")}</ul>`}`;
  }
  function clearOverlays() {
    view.querySelectorAll("g.ov").forEach((o) => {
      o.classList.remove("in");
      setTimeout(() => o.remove(), 200);
    });
    view.querySelectorAll(".ovon").forEach((o) => o.classList.remove("ovon"));
    view.querySelectorAll(".tinted").forEach((g) => {
      g.classList.remove("tinted");
      g.querySelector("rect.treemapLeaf").style.fill = "";
    });
  }
  function fadeIn(ov) {
    ov.getBoundingClientRect(); // so that it starts invisible
    ov.classList.add("in");
  }
  function overlay(g, f) {
    const box = g.querySelector("rect.treemapLeaf"),
      w = +box.getAttribute("width"),
      h = +box.getAttribute("height"),
      ov = mk("g", { class: "ov", "pointer-events": "none" }),
      n = f.fns.length;
    const room = labels(f.fns, w, h, g.labelSize).spots.reduce((a, b) => (b.w * b.h > 1.3 * a.w * a.h ? b : a)),
      low = room.h < h ? 2 : 4,
      big = room.h > 90 && room.w > 90,
      top = big ? 24 : 18; // the labels stay in view
    const wide = room.w - (room.w < w ? 4 : 8),
      high = room.h - top - low,
      most = Math.max(3, Math.min(MAX_FUNCTIONS, Math.floor((wide * high) / FUNCTION_AREA)));
    const all =
      !whole(f) &&
      room.w >= 50 &&
      room.h > top + low &&
      place(functions(f), Math.min(n, most), Math.min(n, 3), 4, top, wide, high, 3);
    if (!all) {
      g.classList.add("tinted");
      const has = tags(f); // no functions, or no room for their names: the tile keeps its name and gets their colours
      if (has.length === 1) {
        box.style.fill = col(has[0]);
        return;
      }
      let x = 3;
      has.forEach((o) => {
        const width = ((w - 6) * f.fns.reduce((s, n) => s + (n.origin === o ? n.lines : 0), 0)) / f.lines;
        ov.append(mk("rect", { x, y: 3, width, height: h - 6, rx: 4, fill: col(o) }));
        x += width;
      });
      box.after(ov);
      return fadeIn(ov);
    }
    g.classList.add("ovon");
    g.append(ov);
    const t = mk("text", { x: big ? 8 : 6, y: big ? 18 : 13, "font-weight": 600, fill: "#1b1d22" });
    t.style.fontSize = (big ? 12 : 10) + "px";
    ov.append(t);
    fit(t, base(f), room.w - (big ? 16 : 12), 9);
    all.forEach((q) => {
      const tw = q.w - 3,
        th = q.h - 3,
        s = mk("g", { transform: `translate(${q.x + 1.5},${q.y + 1.5})` });
      // a click on "+N more" opens the file
      s.append(q.rest ? mk("rect", { width: tw, height: th, rx: 5, fill: "#E7EAEF" }) : fnRect(f, q.x0, tw, th, 5));
      ov.append(s);
      fnName(s, q.rest ? "+" + q.rest.length + " more" : q.x0.name, q, tw, th, tw < 60 || th < 34 ? 9 : 11);
      badges(s, q.fns, tw, th, q.s, q.rest ? "grp" : "onfn");
    });
    fadeIn(ov);
  }
  function show(f) {
    if (f === shown) return;
    shown = f;
    const to = f ? reach(f) : new Map();
    clearOverlays();
    map.forEach((v, g) => {
      const r = to.get(v.path);
      g.classList.toggle("uses", !!r);
      g.classList.toggle("far", !!r && r.depth > 1);
      g.classList.toggle("dim", !!f && v !== f && !r);
      g.querySelectorAll(".via").forEach((t) => t.remove());
      if (f && v === f) overlay(g, v);
      else if (r) {
        const b = g.querySelector("rect.treemapLeaf"),
          w = +b.getAttribute("width"),
          h = +b.getAttribute("height");
        if (r.depth > 1 && h >= 76 && w >= 60) {
          const s = labels(v.fns, w, h, g.labelSize),
            t = mk("text", { class: "via", x: 8, y: 17 });
          g.append(t);
          fit(t, "via " + r.chain.map(base).join(" → "), (s.high > h - 24 ? w - s.wide : w) - 14, 10);
        }
      }
    });
    dirLots.forEach((d, g) => {
      const inside = f ? filesIn(d) : [],
        rs = inside.map((x) => to.get(x.path)).filter(Boolean),
        near = rs.some((r) => r.depth === 1); // dependencies hidden in a folder light up the folder
      g.classList.toggle("uses", !!rs.length);
      g.classList.toggle("far", !!rs.length && !near);
      g.classList.toggle("self", !!f && inside.includes(f));
      g.classList.toggle("dim", !!f && !rs.length && !inside.includes(f));
    });
    // dependencies outside this folder: a count on the nearest folder in the breadcrumb that holds them
    const here = new Set(zoomed ? [zoomed] : filesIn(cur)),
      marks = new Map();
    to.forEach((r) => {
      if (here.has(r.f)) return;
      const n = [...crumbNodes].reverse().find((n) => filesIn(n).includes(r.f));
      if (n) {
        const m = marks.get(n) || { n: 0, near: false };
        m.n++;
        m.near = m.near || r.depth === 1;
        marks.set(n, m);
      }
    });
    [...crumbs.querySelectorAll("button")].forEach((b, i) => {
      b.querySelector(".dep")?.remove();
      const m = marks.get(crumbNodes[i]);
      if (m) {
        const d = document.createElement("span");
        d.className = "dep" + (m.near ? "" : " far");
        d.textContent = m.n;
        d.title = m.n + (m.n === 1 ? " dependency" : " dependencies") + " in here, outside this folder";
        b.append(d);
      }
    });
    f ? detail(f) : summary();
    pinState();
  }

  // ---- events
  const pick = (e) => map.get(e.target.closest(".hit")) || null,
    pickDir = (e) => dirLots.get(e.target.closest(".go")) || null;
  const right = document.getElementById("right");
  let hovered = false; // the side panel shows what the mouse is on, or was on before it moved over to the panel
  function toPanel(e) {
    const v = view.getBoundingClientRect(),
      r = right.getBoundingClientRect(),
      x = e.clientX,
      y = e.clientY; // in the panel, or in the gap between it and the map
    return r.left >= v.right
      ? x >= v.right && x <= r.right && y >= r.top && y <= r.bottom
      : y >= v.bottom && y <= r.bottom && x >= r.left && x <= r.right;
  }
  function unhover() {
    if (!hovered) return;
    hovered = false;
    if (!pinned) {
      shown = undefined;
      show(null);
    }
  }
  document.addEventListener("pointermove", (e) => {
    if (!view.contains(e.target) && !toPanel(e)) unhover();
  });
  document.documentElement.addEventListener("pointerleave", unhover);
  view.addEventListener("pointerover", (e) => {
    if (pinned) return;
    hovered = true;
    const f = pick(e),
      d = pickDir(e);
    if (f) show(f);
    else if (d) {
      show(null);
      summary(d);
    }
  });
  const tip = document.getElementById("tip");
  let tipFn = null;
  view.addEventListener("pointermove", (e) => {
    const x = e.target.fnRef;
    side
      .querySelectorAll("li[data-i]")
      .forEach((l) => l.classList.toggle("hov", !!x && shownFile?.fns[+l.dataset.i] === x));
    if (!x) {
      tip.classList.remove("on");
      tipFn = null;
      return;
    }
    if (x !== tipFn) {
      tipFn = x;
      tip.innerHTML = `<span>${esc(x.name)}</span>${pill(x.origin)}<span class="m">${x.lines} lines</span>`;
    }
    const w = tip.offsetWidth,
      left = Math.min(e.clientX + 14, innerWidth - w - 8),
      top = e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    tip.classList.add("on");
  });
  view.addEventListener("pointerleave", () => {
    tip.classList.remove("on");
    tipFn = null;
    side.querySelectorAll("li.hov").forEach((l) => l.classList.remove("hov"));
  });
  view.addEventListener("click", (e) => {
    if (zoomed) return;
    const d = pickDir(e),
      f = pick(e);
    if (d) go(d);
    else if (f) zoom(f, true, () => openFile(f, folderOf(f)));
  });
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || document.activeElement === input) return;
    if (up()) go(up());
  });

  // the pin and help icons in the corner of the side panel
  const pin = document.getElementById("pin");
  function pinState() {
    const on = !!shown && shown === kept;
    pin.disabled = !shown;
    pin.setAttribute("aria-pressed", on);
    pin.title = on ? "Unpin " + base(kept) : shown ? "Pin this file" : "Hover over or open a file to pin it";
  }
  const PIN = "accountability-map-pin " + location.pathname; // remembered, so a pinned file stays pinned when the page is reloaded
  function setPin(f) {
    kept = f;
    pinned = kept || zoomed;
    try {
      kept ? localStorage.setItem(PIN, kept.path) : localStorage.removeItem(PIN);
    } catch (e) {}
    if (openFn && !pinned?.fns.includes(openFn) && !zoomed?.fns.includes(openFn)) showCode(null);
    shown = undefined;
    show(pinned);
  }
  pin.onclick = () => {
    if (shown) setPin(kept ? null : shown);
  };
  try {
    kept = pinned = byPath[localStorage.getItem(PIN)] || null;
  } catch (e) {}

  const help = document.getElementById("help"),
    helpText = document.getElementById("helpText"),
    setHelp = (open) => {
      helpText.hidden = !open;
      help.setAttribute("aria-expanded", open);
    };
  help.onclick = () => setHelp(helpText.hidden);
  const MEANING = {
    human: "Human: written by a human",
    "ai with human oversight": "AI with human oversight: written by AI and verified by a human",
    ai: "AI: written by AI, not verified by a human",
    unknown: "Unknown: nobody has said yet who wrote it",
  };
  helpText.insertAdjacentHTML(
    "beforeend",
    `<dl>${Object.keys(D.tags)
      .map((o) => `<dt>${pill(o)}</dt><dd>${MEANING[o]}</dd>`)
      .join("")}</dl>`,
  );
  addEventListener(
    "pointerdown",
    (e) => {
      if (!help.contains(e.target) && !helpText.contains(e.target)) setHelp(false);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && !helpText.hidden) {
        e.stopPropagation();
        setHelp(false);
      }
    },
    true,
  ); // before Esc zooms out

  // ---- search: files by path, functions by name
  const input = document.querySelector("#find input"),
    hits = document.getElementById("hits");
  let found = [],
    sel = 0;
  function list() {
    hits.hidden = !found.length;
    sel = Math.min(sel, found.length - 1);
    hits.innerHTML = found
      .map(
        (h, i) =>
          `<li class="${i === sel ? "sel" : ""}" data-i="${i}">${esc(h.x ? h.x.name + "()" : base(h.f))}<small>${esc(h.f.path)}</small></li>`,
      )
      .join("");
  }
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    sel = 0;
    found = !q
      ? []
      : [
          ...D.files
            .filter((f) => f.path.toLowerCase().includes(q))
            .slice(0, 8)
            .map((f) => ({ f })),
          ...D.files
            .flatMap((f) => f.fns.filter((x) => x.name.toLowerCase().includes(q)).map((x) => ({ f, x })))
            .slice(0, 8),
        ];
    list();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length;
      list();
      e.preventDefault();
    } else if (e.key === "Enter" && found[sel]) choose(found[sel]);
    else if (e.key === "Escape") {
      input.value = "";
      found = [];
      list();
    }
  });
  hits.addEventListener("pointerdown", (e) => {
    const l = e.target.closest("li");
    if (l) {
      e.preventDefault();
      choose(found[+l.dataset.i]);
    }
  });
  input.addEventListener("blur", () => setTimeout(() => (hits.hidden = true), 100));
  input.addEventListener("focus", () => {
    if (found.length) hits.hidden = false;
  });
  function choose(h) {
    hits.hidden = true;
    input.blur();
    goTo(h.f, h.x);
  }

  __EDIT_JS__; // ---- start, in the folder or file named by the address if there is one
  const want = decodeURIComponent(location.hash.slice(1));
  (function find(n) {
    if (n.path === want) cur = n;
    n.dirs.forEach(find);
  })(root);
  if (byPath[want]) {
    zoomed = byPath[want];
    cur = folderOf(zoomed);
    pinned = kept || zoomed;
  }
  let wait,
    width = view.clientWidth;
  new ResizeObserver(() => {
    if (view.clientWidth === width) return;
    width = view.clientWidth;
    clearTimeout(wait);
    wait = setTimeout(render, 120);
  }).observe(view);
  render();
}
