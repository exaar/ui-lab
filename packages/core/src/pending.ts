// A rich-adapter app whose dependencies aren't installed yet (a fresh clone): the lab still opens, says so in its top
// bar, and installs only when the user presses Install (PLAN #134; installs stay the user's click, M7.5). After the
// install the lab restarts onto the real dev server.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import type { AppState, RunningProject } from "./adapter.ts";
import { spawnTree } from "./platform.ts";

/** The app's install command, from its lockfile. */
export function installCommand(dir: string): string {
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  if (has("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile";
  if (has("yarn.lock")) return "yarn install --frozen-lockfile";
  if (has("bun.lockb") || has("bun.lock")) return "bun install";
  return has("package-lock.json") ? "npm ci" : "npm install";
}

/** Not installed: the app's framework package (`vite`, `next`) doesn't resolve from its folder (node_modules here or in
 *  any folder above, as Node looks it up: a workspace hoists them to the repo root). */
export function needsInstall(dir: string, pkg: string): boolean {
  if (!fs.existsSync(path.join(dir, "package.json"))) return false;
  try { createRequire(path.join(dir, "package.json")).resolve(`${pkg}/package.json`); return false; } catch { return true; }
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;background:#111;color:#bbb;font:14px system-ui">
<div style="max-width:260px;text-align:center;line-height:1.5">Dependencies aren't installed yet.<br>Press <b>Install</b> in the lab's top bar.</div>`;

export async function pendingInstall(o: { dir: string; rel: string; port: number; host?: string; log: (s: string) => void; onApp?: () => void; restart: () => void }): Promise<RunningProject> {
  const cmd = installCommand(o.dir);
  let app: AppState = { state: "unconfigured", message: `Dependencies of ${o.rel || "the app"} aren't installed. Install runs: ${cmd}`, install: cmd };
  const set = (a: Partial<AppState>) => { app = { ...app, ...a }; o.onApp?.(); };
  const server = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(PAGE); });
  await new Promise<void>((resolve) => server.listen(o.port, o.host ?? "localhost", resolve));
  let log = "";
  return {
    url: `http://${o.host ?? "localhost"}:${o.port}`,
    frameUrl: () => "/",
    stop: () => new Promise((resolve) => server.close(() => resolve())),
    app: () => ({ ...app, log: log.slice(-4000) }),
    install: () => new Promise<void>((resolve, reject) => {
      set({ state: "installing", message: `Installing: ${cmd}` });
      o.log(`install: ${cmd} (in ${o.rel || "."})`);
      // The project's own install, devDependencies included (Vite is one), whatever the lab's own environment says.
      const env = { ...process.env };
      delete env.NODE_ENV;
      const p = spawnTree(cmd, [], { cwd: o.dir, shell: true, env, stdio: ["ignore", "pipe", "pipe"] });
      const add = (b: Buffer) => { log += b.toString(); if (log.length > 20_000) log = log.slice(-20_000); o.onApp?.(); };
      p.stdout?.on("data", add);
      p.stderr?.on("data", add);
      p.on("error", (e) => { set({ state: "failed", message: `${cmd}: ${e.message}` }); reject(e); });
      p.on("close", (code) => {
        if (code) { set({ state: "failed", message: `${cmd} exited with ${code}` }); return reject(new Error(`${cmd} exited with ${code}`)); }
        set({ state: "starting", message: "Installed. Starting the dev server…" });
        resolve();
        o.restart();
      });
    }),
  };
}
