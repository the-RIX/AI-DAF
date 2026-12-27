// Runs inside the page's own script (page.js), and extends its detail(), summary() and showCode().
// ---- editing
document.title = "Accountability editor";
const note = document.createElement("div");
note.id = "note";
note.setAttribute("role", "status");
note.hidden = true;
document.body.append(note);
const undos = [];
let saving = false;
function say(text, action, run, bad) {
  note.className = bad ? "bad" : "";
  note.hidden = false;
  note.textContent = text;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action;
    b.onclick = run;
    note.append(b);
  }
}
const agentOf = (x) => x.agent || null,
  count = (n, word) => n + " " + word + (n === 1 ? "" : "s");
D.files.forEach((f) => f.fns.forEach((x) => (x.saved = { origin: x.origin, agent: agentOf(x) }))); // what the log holds; differs from x only while saving, or after saving failed
const unsaved = () =>
  D.files.flatMap((f) =>
    f.fns.filter((x) => x.origin !== x.saved.origin || agentOf(x) !== x.saved.agent).map((x) => ({ f, x })),
  );
// changes: [{x, origin, agent}], shown at once, then saved
function change(changes, undoing) {
  changes = changes.filter((c) => c.x.origin !== c.origin || agentOf(c.x) !== c.agent);
  if (!changes.length) return;
  if (!undoing) undos.push(changes.map((c) => ({ x: c.x, origin: c.x.origin, agent: agentOf(c.x) })));
  changes.forEach((c) => {
    c.x.origin = c.origin;
    c.x.agent = c.agent;
  });
  refresh();
  const what = changes.length === 1 ? changes[0].x.name : count(changes.length, "function");
  say(
    undoing ? "Undone: " + what : what + " marked " + (NAMES[changes[0].origin] || changes[0].origin),
    undos.length ? "Undo" : null,
    undo,
  );
  save();
}
function undo() {
  const last = undos.pop();
  if (last) change(last, true);
}
async function post(path, data, failed) {
  try {
    const r = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    return await r.json();
  } catch (e) {
    return { error: failed };
  }
}
async function save(again) {
  if (saving) return;
  const sent = unsaved().map(({ f, x }) => ({ f, x, origin: x.origin, agent: agentOf(x) }));
  if (!sent.length) return;
  saving = true;
  const answer = await post(
    "/save",
    sent.map((c) => ({ path: c.f.path, function: c.x.name, origin: c.origin, agent: c.agent, was: c.x.saved })),
    "Not saved: the editor is not running. Start accountability/editor.py again, then press Try again.",
  );
  saving = false;
  if (answer.error) return say(answer.error, "Try again", () => save(true), true);
  const left = sent.filter((c, i) => answer.skipped.includes(i));
  sent.forEach((c) => {
    if (!left.includes(c)) c.x.saved = { origin: c.origin, agent: c.agent };
  });
  if (left.length) {
    left.forEach((c) => {
      c.x.origin = c.x.saved.origin;
      c.x.agent = c.x.saved.agent;
    });
    undos.length = 0;
    refresh();
    say(
      "Saved " +
        (sent.length - left.length) +
        " of " +
        count(sent.length, "change") +
        ". Changed in the log meanwhile, so not saved: " +
        left
          .slice(0, 3)
          .map((c) => c.x.name)
          .join(", ") +
        (left.length > 3 ? " and " + (left.length - 3) + " more" : "") +
        ". Reload to see them as they are now.",
      "Reload",
      () => location.reload(),
      true,
    );
  } else if (again) say("Saved " + count(sent.length, "change"), undos.length ? "Undo" : null, undo);
  save();
} // changes made while this was saving
addEventListener("beforeunload", (e) => {
  if (unsaved().length) e.preventDefault();
});
// the button next to the search: creates the page without editing and the picture, from what is saved
const exportButton = document.createElement("button");
exportButton.id = "export";
exportButton.textContent = "Export";
exportButton.title = "Create accountability_map.html and accountability_map.svg";
document.getElementById("bar").append(exportButton);
exportButton.onclick = async () => {
  exportButton.disabled = true;
  while (saving) await new Promise((r) => setTimeout(r, 50));
  if (unsaved().length)
    save(true); // saving failed before, which the files would not show
  else {
    const answer = await post(
      "/export",
      null,
      "Nothing created: the editor is not running. Start accountability/editor.py again.",
    );
    say(answer.error || "Created " + answer.files.join(" and ") + " in " + answer.folder, null, null, !!answer.error);
  }
  exportButton.disabled = false;
};
const mark = (fns, origin) =>
  change(fns.map((x) => ({ x, origin, agent: origin === "human" || origin === "unknown" ? null : agentOf(x) })));
function refresh() {
  const at = document.activeElement?.closest?.("#side li[data-i]")?.dataset.i;
  render();
  markCode();
  if (at != null) side.querySelector(`li[data-i="${at}"] select`)?.focus({ preventScroll: true });
}
function buttons(label, now, run) {
  const d = document.createElement("div");
  d.className = "marks";
  d.setAttribute("role", "group");
  d.setAttribute("aria-label", label);
  Object.keys(D.tags).forEach((o) => {
    const b = document.createElement("button");
    b.textContent = D.tags[o];
    b.title = label + " " + NAMES[o];
    b.style.backgroundColor = col(o);
    b.setAttribute("aria-pressed", now === o);
    b.onclick = () => run(o);
    d.append(b);
  });
  return d;
}

const fullName = (o) => {
  const s = NAMES[o] || o;
  return s[0].toUpperCase() + s.slice(1);
};

// pressing a label (AI, H, ...) on a tile or in the side panel: a menu to change the functions it stands for
const menu = document.createElement("div");
menu.id = "menu";
menu.hidden = true;
menu.setAttribute("role", "group");
menu.setAttribute("aria-label", "Change label");
document.body.append(menu);
function openMenu(label, at) {
  const n = label.fns.length,
    p = document.createElement("p");
  p.textContent =
    "Change " +
    (n === 1 ? label.fns[0].name : "all " + n + " " + (D.tags[label.origin] || label.origin) + " functions here") +
    " to";
  menu.replaceChildren(
    p,
    ...Object.keys(D.tags)
      .filter((o) => o !== label.origin)
      .map((o) => {
        const b = document.createElement("button");
        b.textContent = fullName(o);
        b.style.backgroundColor = col(o);
        b.onclick = () => {
          menu.hidden = true;
          mark(label.fns, o);
        };
        return b;
      }),
  );
  menu.hidden = false;
  const r = at.getBoundingClientRect(),
    w = menu.offsetWidth,
    h = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  menu.style.top = (r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
  menu.querySelector("button").focus({ preventScroll: true });
}
[view, side].forEach((e) =>
  e.addEventListener(
    "click",
    (e) => {
      if (e.target.label) {
        e.stopPropagation();
        openMenu(e.target.label, e.target);
      }
    },
    true,
  ),
); // before the tile's own click
addEventListener(
  "pointerdown",
  (e) => {
    if (!menu.contains(e.target)) menu.hidden = true;
  },
  true,
);
addEventListener("scroll", () => (menu.hidden = true), true);
menu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    menu.hidden = true;
  }
});

const plainDetail = detail,
  plainShowCode = showCode;
detail = (f) => {
  plainDetail(f);
  if (pinned !== f) return;
  const whole = document.createElement("div"),
    b = document.createElement("b"),
    same = f.fns.every((x) => x.origin === f.fns[0].origin);
  whole.className = "whole";
  b.textContent = "Whole file made by";
  const all = buttons("Mark the whole file as", same ? f.fns[0].origin : "mixed", (o) => mark(f.fns, o));
  [...all.children].forEach((e, i) => (e.textContent = fullName(Object.keys(D.tags)[i])));
  whole.append(b, all);
  side.querySelector("h1~h2,h1~p").before(whole);
  [...side.querySelectorAll(":scope>.pill")].forEach((e, i) => {
    const o = tags(f)[i];
    e.label = { fns: f.fns.filter((x) => x.origin === o), origin: o };
    e.title = "Change";
  });
  side.querySelectorAll("li[data-i]").forEach((li) => {
    const x = f.fns[+li.dataset.i],
      s = document.createElement("select");
    s.setAttribute("aria-label", "Origin of " + x.name);
    s.title = NAMES[x.origin] || x.origin;
    s.style.backgroundColor = col(x.origin);
    if (!D.tags[x.origin]) s.add(new Option(x.origin, x.origin));
    Object.keys(D.tags).forEach((o) => s.add(new Option(D.tags[o], o)));
    s.value = x.origin;
    s.onclick = (e) => e.stopPropagation();
    s.onchange = () => mark([x], s.value);
    li.append(s);
  });
};
helpText.insertAdjacentHTML(
  "beforeend",
  "<p><b>Press a label</b> such as AI to change it. For a whole file or a single function, click the file and choose in this column.</p><p><b>Changes are saved</b> right away. Undo appears at the bottom after each one.</p><p><b>Export</b> creates this map as a web page without editing, and as a picture (SVG), in the project folder.</p>",
);
function markCode() {
  if (!openFn) return;
  const x = openFn;
  code
    .querySelector("header .pill,header .marks")
    .replaceWith(buttons("Mark " + x.name + " as", x.origin, (o) => mark([x], o)));
}
showCode = (f, x) => {
  plainShowCode(f, x);
  markCode();
};
