// The lab's own interface (packages/lab-ui), served to the browser.
//
// Normal use: a production build (one script + one stylesheet) served as static files. Built on demand: when the
// sources changed since the last build (a fresh clone, `git pull`), the lab builds it once at start (a few seconds).
// A built UI also can't reload under the user: the dev server's watcher would reload the whole lab page — every
// frame with it — whenever a lab-ui file changed (PLAN #118, #133).
//
// Working on the lab UI itself: `UILAB_DEV=1` serves it from source through Vite with hot reload, as before.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const PACKAGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const LAB_UI = path.join(PACKAGES, "lab-ui");
const DIST = path.join(LAB_UI, "dist");
const STAMP = ".source";
/** What the built UI is made of: its sources, its build config, and the bridge protocol it imports. */
const INPUTS = ["lab-ui/src", "lab-ui/index.html", "lab-ui/vite.config.ts", "lab-ui/package.json", "bridge/src/protocol.ts"];

/** Fingerprint of the lab UI's sources (paths, sizes, content). */
export function labUiSource(): string {
  const h = createHash("sha1");
  const add = (p: string) => {
    let st: fs.Stats;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) { for (const n of fs.readdirSync(p).sort()) add(path.join(p, n)); return; }
    h.update(path.relative(PACKAGES, p).replace(/\\/g, "/") + "\n").update(fs.readFileSync(p));
  };
  for (const i of INPUTS) add(path.join(PACKAGES, i));
  return h.digest("hex").slice(0, 16);
}

const builtFrom = () => { try { return fs.readFileSync(path.join(DIST, STAMP), "utf8").trim(); } catch { return null; } };

/** Build the lab UI unless the build on disk is from these sources. Two labs starting at once both build into their
 *  own folder and the last one to finish swaps it in, so a half-written build is never served. */
export async function ensureLabUiBuilt(log: (s: string) => void): Promise<string> {
  const src = labUiSource();
  if (builtFrom() === src && fs.existsSync(path.join(DIST, "index.html"))) return DIST;
  // Leftovers of builds that were interrupted or couldn't be swapped in (a lab still serving the old one on Windows).
  for (const n of fs.readdirSync(LAB_UI)) {
    if (!/^dist\.(tmp|old)-/.test(n)) continue;
    const p = path.join(LAB_UI, n);
    try { if (Date.now() - fs.statSync(p).mtimeMs > 3_600_000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* in use */ }
  }
  const t0 = Date.now();
  const tmp = `${DIST}.tmp-${process.pid}-${Date.now()}`;
  const { build } = await import("vite");
  // Vite's build sets NODE_ENV=production for the whole process: every child the lab starts later (npm ci for a fresh
  // clone, the project's own build) would inherit it and skip devDependencies. Put it back as it was.
  const nodeEnv = process.env.NODE_ENV;
  try { await build({ root: LAB_UI, configFile: path.join(LAB_UI, "vite.config.ts"), logLevel: "warn", build: { outDir: tmp, emptyOutDir: true, chunkSizeWarningLimit: 8000 } }); } // one bundle by design: no chunk-size advice
  finally { if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv; }
  fs.writeFileSync(path.join(tmp, STAMP), src);
  log(`lab UI built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const old = `${DIST}.old-${process.pid}-${Date.now()}`;
  try {
    if (fs.existsSync(DIST)) fs.renameSync(DIST, old);
    fs.renameSync(tmp, DIST);
  } catch {
    // Another running lab holds the old build open: serve this one from where it was built.
    return tmp;
  }
  try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* removed on a later start */ }
  return DIST;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".map": "application/json",
};

export interface LabUi {
  handle(req: http.IncomingMessage, res: http.ServerResponse): void;
  close(): Promise<void>;
}

/** The lab UI as a request handler on the lab server (`server` carries Vite's HMR socket in dev mode). */
export async function labUi(server: http.Server, log: (s: string) => void): Promise<LabUi> {
  if (process.env.UILAB_DEV === "1") {
    const { createServer } = await import("vite");
    const vite = await createServer({ root: LAB_UI, configFile: path.join(LAB_UI, "vite.config.ts"), server: { middlewareMode: true, ws: { server } }, appType: "spa", logLevel: "warn" });
    log("lab UI: from source (UILAB_DEV=1)");
    return { handle: (req, res) => vite.middlewares(req, res), close: () => vite.close() };
  }
  const dir = await ensureLabUiBuilt(log);
  return {
    handle(req, res) {
      const p = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      let file = path.join(dir, p);
      // Anything that isn't a built file is the app itself (one page).
      if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
      const hashed = p.startsWith("/assets/");
      res.writeHead(200, {
        "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
        // Built files carry their content hash in the name; the page itself is always re-checked.
        "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
      });
      fs.createReadStream(file).pipe(res);
    },
    close: async () => {},
  };
}
