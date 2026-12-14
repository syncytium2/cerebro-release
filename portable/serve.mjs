// Serve the cerebro app from this folder on this computer only, and open it in the browser. The same as serve.py,
// for a computer with Node and no Python.
//
//   node serve.mjs [PORT]
//
// Answers only this computer (127.0.0.1). The port stays the same from run to run (8765 unless given), because the
// browser remembers the data folder per address; if it is taken, the next free one is used and that is said.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { exec } from "node:child_process";

const APP = join(dirname(fileURLToPath(import.meta.url)), "app");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".png": "image/png", ".ico": "image/x-icon" };
const want = Number(process.argv[2] ?? 8765);

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)).replace(/^[\\/]+/, "");
  let file = join(APP, path || "index.html");
  if (!file.startsWith(APP + sep) && file !== APP) {
    res.writeHead(403).end();
    return;
  }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});

function listen(port) {
  server.once("error", (e) => {
    if (e.code === "EADDRINUSE" && port < want + 19) listen(port + 1);
    else throw e;
  });
  server.listen(port, "127.0.0.1", () => {
    const url = `http://localhost:${port}/`;
    if (port !== want) console.log(`Port ${want} is taken, so ${port} is used. The browser will ask for the data folder again at this address.`);
    console.log(`cerebro is at ${url}  (Chrome or Edge: other browsers cannot open the data folder)`);
    console.log("Leave this window open while you work; close it to stop.");
    const open = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
    if (!process.env.CEREBRO_NO_BROWSER) exec(open); // set by the checks, which bring their own browser
  });
}
listen(want);
