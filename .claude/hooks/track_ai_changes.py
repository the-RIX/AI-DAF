# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["tree-sitter-language-pack==0.9.0", "pathspec==0.12.1"]
# ///
"""Logs every function the AI adds or changes to accountability.json.

PreToolUse snapshots the functions. PostToolUse, or PostToolUseFailure if the tool
failed, compares and logs the differences. It also removes functions that no longer
exist and adds unlogged ones with origin "unknown".
"""

import fcntl
import functools
import json
import os
import sys
import tempfile
from pathlib import Path

from pathspec import GitIgnoreSpec
from tree_sitter_language_pack import get_parser

ROOT = Path(os.environ["CLAUDE_PROJECT_DIR"]).resolve()
LOG = ROOT / "accountability.json"
SKIP_DIRS = {"node_modules", "venv", "dist", "build", "target", "vendor", "__pycache__"}
IGNORE = {
    "accountability_map.html",
    "accountability_map.svg",  # generated, not written by anyone
    "accountability.json",  # logs in subfolders, e.g. of a copied test project
    "settings.local.json",  # personal Claude Code settings
}


def walk():
    """os.walk without generated and hidden folders, except .claude, whose worktrees are copies of the project."""
    for folder, dirs, names in os.walk(ROOT):
        in_claude = Path(folder).name == ".claude"
        dirs[:] = [
            d
            for d in dirs
            if d not in SKIP_DIRS and (d == ".claude" or not d.startswith(".")) and not (in_claude and d == "worktrees")
        ]
        yield folder, dirs, names


@functools.cache
def gitignores():
    """(folder, rules) for every .gitignore in the project."""
    specs = []
    for folder, _, names in walk():
        if ".gitignore" in names:
            lines = Path(folder, ".gitignore").read_text().splitlines()
            specs.append((Path(folder), GitIgnoreSpec.from_lines(lines)))
    return specs


def ignored(path):
    path = ROOT / path  # stays absolute if it already is
    return path.name in IGNORE or any(
        path.is_relative_to(folder) and spec.match_file(path.relative_to(folder).as_posix())
        for folder, spec in gitignores()
    )


LANGUAGES = {
    ".py": "python",
    ".js": "javascript",
    ".jsx": "javascript",
    ".ts": "typescript",
    ".tsx": "tsx",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".kt": "kotlin",
    ".swift": "swift",
    ".cs": "csharp",
    ".c": "c",
    ".h": "cpp",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".rb": "ruby",
    ".php": "php",
    ".sh": "bash",
}
FUNCTIONS = {
    "function_definition",
    "function_declaration",
    "generator_function_declaration",
    "function_item",
    "method_definition",
    "method_declaration",
    "constructor_declaration",
    "method",
    "singleton_method",
}


def get_name(node):
    while node:
        name = node.child_by_field_name("name") or node.child_by_field_name("property")
        name = name or next((c for c in node.children if c.type.endswith("identifier")), None)
        if name:
            return name.text.decode()
        node = node.child_by_field_name("declarator")  # C and C++ nest the name


def find_functions(node, prefix=""):
    """Yields (name, node) for every function, e.g. ("Auth.login", ...)."""
    value = node.child_by_field_name("value")
    is_function = node.type in FUNCTIONS or (value and value.type in ("arrow_function", "function_expression"))
    if is_function and (name := get_name(node)):
        yield prefix + name, node
        prefix += name + "."
    elif node.type.startswith(("class_", "impl_")) or node.type == "class":
        owner = node.child_by_field_name("name") or node.child_by_field_name("type")
        prefix += owner.text.decode() + "." if owner else ""
    for child in node.children:
        yield from find_functions(child, prefix)


def project_files():
    return [Path(folder, name) for folder, _, names in walk() for name in names]


def source_files(event):
    if event["tool_name"] != "Bash":
        return [Path(event["tool_input"]["file_path"]).resolve()]
    return project_files()  # Bash can change any file


def parse_files(paths):
    """Yields (relative path, {function: source}, has syntax errors) for every text file.

    A file without functions, such as a JSON file, counts as one function named after the file.
    """
    for path in paths:
        if not path.is_file() or not path.is_relative_to(ROOT) or path == LOG or ignored(path):
            continue
        try:
            text = path.read_text()
        except UnicodeDecodeError:  # skip binary files
            continue
        functions, broken = {}, False
        if path.suffix in LANGUAGES:
            root = get_parser(LANGUAGES[path.suffix]).parse(text.encode()).root_node
            for name, node in find_functions(root):
                functions[name] = functions.get(name, "") + node.text.decode(errors="replace")  # overloads together
            broken = root.has_error
        yield str(path.relative_to(ROOT)), functions or {path.name: text}, broken


def function_lines(paths):
    """{path: {function: [first line, last line]}}, which the map and the editor ask for to show the code."""
    found = {}
    for path in paths:
        try:
            text = (ROOT / path).read_text()
            root = get_parser(LANGUAGES[Path(path).suffix]).parse(text.encode()).root_node
        except (OSError, UnicodeDecodeError, KeyError):
            continue
        found[path] = {}
        for name, node in find_functions(root):
            if node.parent.type == "decorated_definition":  # Python: include the decorators
                node = node.parent
            found[path].setdefault(name, [node.start_point[0] + 1, node.end_point[0] + 1])
    return found


def snapshot(event):
    return {path: functions for path, functions, _ in parse_files(source_files(event))}


def get_agent(event):
    """The model that made the change, plus the subagent type if there is one."""
    transcript = Path(event["transcript_path"])
    if event.get("agent_id"):
        transcript = transcript.with_suffix("") / "subagents" / f"agent-{event['agent_id']}.jsonl"
    model = "unknown"
    if transcript.exists():
        for line in transcript.read_text().splitlines():
            entry = json.loads(line)
            if entry.get("type") == "assistant":
                model = entry["message"]["model"]
    return f"{model} ({event['agent_type']})" if event.get("agent_type") else model


def sync(log):
    """Removes what no longer exists and adds functions missing from the log as "unknown"."""
    for path in list(log):
        if not (ROOT / path).is_file() or ignored(path):
            del log[path]
    paths = dict.fromkeys(project_files() + [ROOT / path for path in log])
    for path, functions, broken in parse_files(paths):
        entries = log.get(path, [])
        logged = {e["function"] for e in entries}
        if not broken:  # a syntax error can hide functions that still exist
            entries = [e for e in entries if e["function"] in functions]
        log[path] = entries + [
            {"function": name, "origin": "unknown", "agent": None} for name in functions if name not in logged
        ]


def log_changes(before, after, agent):
    with open(LOG, "a+") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        file.seek(0)
        log = json.loads(file.read() or "{}")
        for path, functions in after.items():
            old = before.get(path, {})
            changed = [name for name in functions if functions[name] != old.get(name)]
            kept = [e for e in log.get(path, []) if e["function"] not in changed]
            log[path] = kept + [{"function": name, "origin": "AI", "agent": agent} for name in changed]
        sync(log)
        file.truncate(0)
        json.dump({path: entries for path, entries in log.items() if entries}, file, indent=2)


event = json.load(sys.stdin)
if event["hook_event_name"] == "FunctionLines":  # from accountability/shared.py, not from Claude Code
    print(json.dumps(function_lines(event["paths"])))
    sys.exit()
saved = Path(tempfile.gettempdir(), f"track-ai-changes-{event['tool_use_id']}.json")
if event["hook_event_name"] == "PreToolUse":
    saved.write_text(json.dumps(snapshot(event)))
elif saved.exists():
    log_changes(json.loads(saved.read_text()), snapshot(event), get_agent(event))
    saved.unlink()
