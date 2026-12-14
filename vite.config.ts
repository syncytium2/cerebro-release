import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { toolVersion } from "./scripts/toolVersion.ts";

// The dev server keeps running while the code under it changes, so a version fixed when it started goes stale
// (spike files saved on 2026-11-13 named a commit older than the code that wrote them). It answers this address
// with the version as it is now, and the app asks it whenever it shows or writes the version.
function versionNow(): Plugin {
  return {
    name: "cerebro-version-now",
    configureServer(server) {
      server.middlewares.use("/__cerebro_version", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify(toolVersion()));
      });
    },
  };
}

// The public build (`vite build --mode public`, into dist-public/) is the same app with the lab's project tables
// left out: the imaging pairing table and the built-in copy of the priority list name the lab's slices and cells, and
// pairing is the lab's own step, not part of an outsider's work (Tony, 2026-12-05). The two modules that carry them
// are replaced by empty ones, so the app starts with no pairing table and no priority cell. A person's own
// pairing table (in the data folder's tables/, or chosen on the cells page) is read in either build. The lab's build is
// not changed. scripts/public-build-check.mjs fails if a lab name is in what was built.
const LEFT_OUT: Record<string, string> = {
  "/src/app/builtInPairing.ts": "export const BUILT_IN_TABLES = {};",
  "/src/app/priorityList.ts":
    'import { parsePriority } from "../core/library.ts"; export const BUILT_IN_PRIORITY = parsePriority("");',
};
function withoutLabTables(): Plugin {
  return {
    name: "cerebro-without-lab-tables",
    enforce: "pre",
    load(id) {
      const file = id.split("?")[0].replace(/\\/g, "/");
      const hit = Object.keys(LEFT_OUT).find((end) => file.endsWith(end));
      return hit ? LEFT_OUT[hit] : null;
    },
  };
}

// The public build's pages carry a Content Security Policy, as Tony's other sites do: the page may load only what its
// own address serves, so nothing a person opens in it can be sent anywhere. Written into the built pages only (the
// dev server's reloading needs more), and only in the public build: the lab's build is not changed.
// - script-src 'wasm-unsafe-eval': the NWB reader (h5wasm) is WebAssembly.
// - style-src 'unsafe-inline': React sets element styles. img-src data: and blob: for pictures the page makes itself.
export const PUBLIC_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'none'";
function withSecurityPolicy(): Plugin {
  return {
    name: "cerebro-security-policy",
    apply: "build",
    transformIndexHtml() {
      return [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: PUBLIC_CSP }, injectTo: "head-prepend" }];
    },
  };
}

// The licenses go with every build, at /LICENSE.txt: cerebro's own, the notice, and the Allen Institute's for the
// IPFX method, whose license requires its text with any copy (ADR d084). The dev server answers the same address.
function licenseText(): string {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").trim();
  const rule = "\n\n" + "=".repeat(100) + "\n\n";
  return [read("./LICENSE"), read("./NOTICE.md"), read("./LICENSES/Allen-Institute-Software-License.txt")].join(rule) + "\n";
}
function withLicenses(): Plugin {
  return {
    name: "cerebro-licenses",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "LICENSE.txt", source: licenseText() });
    },
    configureServer(server) {
      server.middlewares.use("/LICENSE.txt", (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(licenseText());
      });
    },
  };
}

// Everything runs in the browser; the build is a static bundle. No recording
// leaves the user's machine. A build carries the version it was built from.
export default defineConfig(({ mode }) => {
  const isPublic = mode === "public";
  return {
    plugins: [...(isPublic ? [withoutLabTables(), withSecurityPolicy()] : []), react(), versionNow(), withLicenses()],
    define: { __APP_VERSION__: JSON.stringify(toolVersion()) },
    // Three pages: the loose-patch app, the sweep viewer for intracellular recordings (docs/cc-sweeps.md), and Methods &
    // validation (ADR 37ed).
    // Vite writes a small file (every settings file in presets/) into the bundle as a data: address, and the public
    // build's policy lets the page fetch only from its own address. So the public build keeps each as a file.
    build: {
      outDir: isPublic ? "dist-public" : "dist",
      ...(isPublic ? { assetsInlineLimit: 0 } : {}),
      rollupOptions: { input: { main: "index.html", cc: "cc.html", methods: "methods.html", tour: "tour.html" } },
    },
  };
});
