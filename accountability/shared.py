"""What the accountability tools share: origins and colours, reading accountability.json with the code of each
function and the imports between files, and the interactive page.

Used by map.py (visualization) and editor.py (editor). The page itself is in page.html, page.css and page.js.

A function counts with its length in the source file, or as 10 lines if it is not found there. A file without
functions always counts as 10, so that big data files do not crowd out the code. Paths in the log are read
from the current folder, which work_in() sets.

Reading the log first adds files and functions that are missing from it, as unknown.
"""

import ast
import fcntl
import json
import os
import re
import subprocess
import sys
import textwrap
import uuid

TAGS = {"human": "H", "ai with human oversight": "AIH", "ai": "AI", "unknown": "U"}
NAMES = {"human": "human", "ai with human oversight": "AI with human oversight", "ai": "AI", "unknown": "unknown"}
COLORS = {"human": "#84C2EE", "ai with human oversight": "#F2D477", "ai": "#B69AE8", "unknown": "#CDD1DA"}
FALLBACK_LINES = 10
MAX_TEXT = 100_000  # characters shown of a file without functions, as all of it goes into the page
SECRET = re.compile(
    r"\.env(\..+)?|\.(npmrc|netrc|pypirc)|id_(rsa|dsa|ecdsa|ed25519)|credentials|.+\.(pem|key)", re.IGNORECASE
)
LOG = "accountability.json"
TOOLS = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(TOOLS)  # the project these tools were copied into
HOOK = os.path.join(PROJECT, ".claude/hooks/track_ai_changes.py")


def file_source(path):
    """The text of a file without functions, for the page. Files that usually hold passwords or keys are left out."""
    if SECRET.fullmatch(os.path.basename(path)):
        return {"note": "Not shown, because files like this often hold passwords or keys."}
    try:
        with open(path, encoding="utf-8") as file:
            text = file.read(MAX_TEXT + 1)
    except (OSError, ValueError):
        return None
    if len(text) > MAX_TEXT:
        return {"start": 1, "code": text[:MAX_TEXT], "note": "This file is long, so only the beginning is shown."}
    return {"start": 1, "code": text.removesuffix("\n")}


def function_sources(paths):
    """{path: {function: code and start line}}; the hook finds the functions, as it does for the log."""
    if not os.path.isfile(HOOK):
        return {}
    try:
        found = json.loads(run_hook({"hook_event_name": "FunctionLines", "paths": paths}))
    except (OSError, subprocess.CalledProcessError, ValueError):
        return {}
    sources = {}
    for path, functions in found.items():
        with open(path, encoding="utf-8") as file:
            lines = file.read().split("\n")
        sources[path] = {
            name: {"start": first, "code": textwrap.dedent("\n".join(lines[first - 1 : last]))}
            for name, (first, last) in functions.items()
        }
    return sources


def module_name(path):
    parts = [p for p in path[:-3].split("/") if p]
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def dependencies(path, modules):
    """The log files that path imports."""
    if not path.endswith(".py"):
        return []
    try:
        with open(path, encoding="utf-8") as file:
            tree = ast.parse(file.read())
    except (OSError, SyntaxError, ValueError):
        return []
    package = module_name(path).split(".")
    if not path.endswith("__init__.py"):
        package = package[:-1]
    imported = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                parts = alias.name.split(".")
                imported += [".".join(parts[:i]) for i in range(len(parts), 0, -1)]
        elif isinstance(node, ast.ImportFrom):
            base = package[: len(package) - node.level + 1] if node.level else []
            module = ".".join(base + (node.module.split(".") if node.module else []))
            for alias in node.names:
                imported += [module, f"{module}.{alias.name}".strip(".")]
    return [p for p in dict.fromkeys(modules.get(m) for m in imported) if p and p != path]


def work_in(path=None):
    """Makes a project folder the current one, by default the one these tools were copied into."""
    folder = os.path.abspath(path or PROJECT)
    if not os.path.isdir(folder):
        sys.exit(f"There is no folder {folder}")
    os.chdir(folder)
    print(f"Working in {folder}")
    if not os.path.exists(LOG):
        print(f"It has no {LOG} yet, so one is made with everything unknown.")
        while folder != (folder := os.path.dirname(folder)):
            if os.path.exists(os.path.join(folder, LOG)):
                print(f"Labels in {os.path.join(folder, LOG)} are separate and not shown here.")
                break


def run_hook(event):
    """Runs the accountability hook on the current folder and returns what it prints."""
    return subprocess.run(
        ["uv", "run", "--script", HOOK],
        input=json.dumps(event),
        env={**os.environ, "CLAUDE_PROJECT_DIR": os.getcwd()},
        capture_output=True,
        text=True,
        check=True,
    ).stdout


def update():
    """Brings the log up to date with the files on disk: adds functions missing from it as "unknown", and drops
    those that no longer exist. The accountability hook does this after every AI edit, so it is run here as if an
    edit that changed nothing had happened; that way names are found by the same rules, in every language."""
    if not os.path.isfile(HOOK):
        return
    event = {
        "tool_name": "Edit",
        "tool_input": {"file_path": os.path.realpath(LOG)},  # the hook never logs changes to the log itself
        "tool_use_id": uuid.uuid4().hex,
        "transcript_path": os.devnull,
    }
    try:
        for name in ("PreToolUse", "PostToolUse"):
            run_hook({**event, "hook_event_name": name})
    except (OSError, subprocess.CalledProcessError) as error:
        reason = (getattr(error, "stderr", "") or str(error)).strip().splitlines()[-1]
        if not os.path.exists(LOG):
            sys.exit(f"Could not make {LOG}: {reason}")
        print(f"Could not add functions missing from {LOG}, showing it as it is: {reason}", file=sys.stderr)


def load():
    """Updates the log, then reads it. Gives each entry its "source" (code and start line, or None) and "lines",
    and returns the log with the imports between its files: {file: [imported files]}."""
    update()
    with open(LOG, encoding="utf-8") as file:
        fcntl.flock(file, fcntl.LOCK_SH)  # the hook and the editor write under an exclusive lock
        log = json.load(file)
    whole = {p for p, entries in log.items() if [e["function"] for e in entries] == [os.path.basename(p)]}
    sources = function_sources([p for p in log if p not in whole])
    for path, entries in log.items():
        for e in entries:
            e["source"] = file_source(path) if path in whole else sources.get(path, {}).get(e["function"])
            e["lines"] = e["source"]["code"].count("\n") + 1 if e["source"] and path not in whole else FALLBACK_LINES

    modules = {module_name(p): p for p in log if p.endswith(".py")}
    suffixes = {}  # "core.db" also finds src/core/db.py, as code inside src/ imports it, if only one file matches
    for name, path in modules.items():
        parts = name.split(".")
        for i in range(1, len(parts)):
            suffixes.setdefault(".".join(parts[i:]), set()).add(path)
    modules = {**{s: paths.pop() for s, paths in suffixes.items() if len(paths) == 1}, **modules}
    return log, {p: dependencies(p, modules) for p in log}


def asset(name):
    """The text of a file next to this one, such as page.css."""
    with open(os.path.join(TOOLS, name), encoding="utf-8") as file:
        return file.read()


def page(log, uses, css="", js=""):
    """The interactive page; the editor adds its own css and js."""
    files = [
        {
            "path": p,
            "uses": uses[p],
            "lines": sum(e["lines"] for e in log[p]),
            "fns": [
                {
                    "name": e["function"],
                    "origin": e["origin"].lower(),
                    "agent": e.get("agent", ""),
                    "lines": e["lines"],
                    **(e["source"] or {}),
                }
                for e in log[p]
            ],
        }
        for p in log
    ]
    data = json.dumps({"files": files, "tags": TAGS, "colors": COLORS}).replace("<", "\\u003c")  # safe inside <script>
    html = asset("page.html").replace("__CSS__", asset("page.css") + css).replace("__JS__", asset("page.js"))
    return html.replace("__EDIT_JS__", js).replace("__DATA__", data)  # data last: it holds code
