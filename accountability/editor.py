"""Edits accountability.json in the browser: mark functions as human (H) or any other origin.

Shows the same map as accountability_map.html, served from this computer only. Press a label (such as AI) on
a tile to change the functions it stands for, or click a file to set the origin of the whole file or of
each function in the side panel. Every change is written to accountability.json right away, and can be undone.
Export creates accountability_map.html, the map without editing, and accountability_map.svg in the project folder.

Human and unknown functions have no agent, so marking one so clears it; undo brings it back. If a
function's entry changed after the page was loaded (for example because the AI edited it), your
change to that function is not saved; the others are, and the page says which ones were left out.

Usage: python3 accountability/editor.py [folder] [--port 8765] [--no-browser]
       python3 accountability/editor.py [folder] --html
The folder is the project to edit, by default the one that contains the accountability folder. With --html nothing is edited: the map
is written to accountability_map.html in that folder, one file that works on its own, for example on a website.
"""

import argparse
import fcntl
import json
import os
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import map as accountability_map
from shared import LOG, NAMES, asset, load, page, work_in


def state(entry):
    return entry["origin"].lower(), entry.get("agent") or None


def save(changes):
    """Applies [{path, function, origin, agent, was: {origin, agent}}] to the log. Returns the positions of the
    changes left out because the function's entry is gone or no longer what it was."""
    skipped = []
    with open(LOG, "r+", encoding="utf-8") as file:
        fcntl.flock(file, fcntl.LOCK_EX)  # same lock as the accountability hook, held from reading to writing
        log = json.load(file)
        for i, change in enumerate(changes):
            entry = next((e for e in log.get(change["path"], []) if e["function"] == change["function"]), None)
            if entry is None or state(entry) != state(change["was"]):
                skipped.append(i)
                continue
            if change["origin"] not in NAMES:
                raise ValueError(f"unknown origin {change['origin']}")
            entry["origin"] = NAMES[change["origin"]]
            entry["agent"] = change["agent"]
        text = json.dumps(log, indent=2)  # as the hook writes it; made first, so an error leaves the file alone
        file.seek(0)
        file.write(text)
        file.truncate()
    return skipped


class Handler(BaseHTTPRequestHandler):
    def answer(self, status, text, kind):
        body = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        """Only this computer's own address, so that other websites open in the browser can't read or edit the log."""
        port = self.server.server_address[1]
        if self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return True
        self.answer(403, "Forbidden", "text/plain")
        return False

    def do_GET(self):
        if not self.allowed():
            return
        if self.path != "/":
            return self.answer(404, "Not found", "text/plain")
        self.answer(
            200,
            page(*load(), asset("editor.css"), f"const NAMES={json.dumps(NAMES)};\n{asset('editor.js')}"),
            "text/html",
        )

    def do_POST(self):
        if not self.allowed():
            return
        if self.path not in ("/save", "/export") or self.headers.get("Content-Type") != "application/json":
            return self.answer(404, "Not found", "text/plain")
        try:
            if self.path == "/export":
                status, result = 200, {"files": accountability_map.write(), "folder": os.getcwd()}
            else:
                changes = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                status, result = 200, {"skipped": save(changes)}
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            what = "Not saved" if self.path == "/save" else "Nothing created"
            status, result = 400, {"error": f"{what}: {type(error).__name__}: {error}"}
        self.answer(status, json.dumps(result), "application/json")

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Edit accountability.json in the browser.")
    parser.add_argument(
        "folder", nargs="?", help="the project to edit, by default the one that contains the accountability folder"
    )
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true", help="only print the address")
    parser.add_argument(
        "--html", action="store_true", help="only write the map, without editing, to accountability_map.html"
    )
    options = parser.parse_args()
    work_in(options.folder)
    log, uses = load()  # a broken log stops here, not in the browser
    if options.html:
        with open("accountability_map.html", "w", encoding="utf-8") as file:
            file.write(page(log, uses))
        print("Wrote accountability_map.html, which can be viewed but not edited. It contains the code of your files.")
        raise SystemExit

    server = ThreadingHTTPServer(("127.0.0.1", options.port), Handler)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"Editing {LOG} at {url} (Ctrl+C to stop)", flush=True)
    if not options.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
