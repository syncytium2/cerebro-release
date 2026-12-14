"""Serve the cerebro app from this folder on this computer only, and open it in the browser.

    python serve.py [PORT]

The app runs in the browser and reads recordings from the data folder you choose; nothing is uploaded, and this
server answers only this computer (127.0.0.1). A browser will not run the app from a file opened directly, so a
local server is needed. Uses only Python's standard library.

The port stays the same from run to run (8765 unless given), because the browser remembers the data folder and the
reviewer's name per address. If it is taken, the next free one is used and that is said.
"""
import functools
import http.server
import os
import socket
import sys
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "app")


class Handler(http.server.SimpleHTTPRequestHandler):
    # Windows can map .js to text/plain in the registry, and a browser refuses a module served so
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
                      ".html": "text/html", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".ibt": "application/octet-stream"}

    def log_message(self, *args):
        pass


def free_port(start):
    for port in range(start, start + 20):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    sys.exit(f"no free port from {start} to {start + 19}")


def main():
    want = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    port = free_port(want)
    if not os.path.isfile(os.path.join(APP, "index.html")):
        sys.exit(f"the app is not in {APP}")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=APP))
    url = f"http://localhost:{port}/"
    if port != want:
        print(f"Port {want} is taken, so {port} is used. The browser will ask for the data folder again at this address.")
    print(f"cerebro is at {url}  (Chrome or Edge: other browsers cannot open the data folder)")
    print("Leave this window open while you work; close it to stop.")
    if not os.environ.get("CEREBRO_NO_BROWSER"):  # set by the checks, which bring their own browser
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
