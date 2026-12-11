// Which adapter runs a project, and where its app lives (PLAN #134). The project is the repo (git, .uilab, the queue);
// its web app may sit in a subfolder (`remote/ui`, `apps/web`, `frontend`). A rich adapter (source links, hot updates)
// found anywhere in the repo beats the any-web fallback at its root.
import fs from "node:fs";
import path from "node:path";
import type { FrameworkAdapter } from "./adapter.ts";

const SKIP = new Set(["node_modules", ".git", ".uilab", "dist", "build", "out", ".next", ".turbo", ".cache", "coverage", "vendor", "venv", ".venv", "__pycache__", "target", "static", "public"]);

export interface Found { adapter: FrameworkAdapter; app: string }

/** The app folders under `root` a rich adapter can run, nearest first (depth ≤ `depth`). */
export async function richApps(root: string, rich: FrameworkAdapter[], depth = 3): Promise<Found[]> {
  const out: Found[] = [];
  let level = [""];
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = [];
    for (const rel of level) {
      const abs = path.join(root, rel);
      for (const a of rich) if (await a.detect(abs)) { out.push({ adapter: a, app: rel }); break; }
      if (out.some((f) => f.app === rel)) continue; // an app's own subfolders are its code, not more apps
      let names: string[] = [];
      try { names = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)).map((e) => e.name).sort(); } catch { /* unreadable */ }
      for (const n of names) next.push(rel ? `${rel}/${n}` : n);
    }
    if (d === 0 && out.length) return out; // an app at the root is the project's app
    level = next.slice(0, 400);
  }
  return out;
}

const readCfg = (root: string) => { try { return JSON.parse(fs.readFileSync(path.join(root, ".uilab/project.json"), "utf8")); } catch { return {}; } };

/** The adapter and app folder for `root`. `.uilab/project.json` → "app" (a folder) or "adapter": "web" pins the choice;
 *  otherwise the nearest rich app; otherwise `fallback` (any web project) at the root. */
export async function findApp(root: string, rich: FrameworkAdapter[], fallback: FrameworkAdapter): Promise<Found & { others: string[] }> {
  const cfg = readCfg(root);
  if (cfg.adapter === fallback.id) return { adapter: fallback, app: "", others: [] };
  if (typeof cfg.app === "string") {
    const app = cfg.app.replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, "");
    for (const a of rich) if (await a.detect(path.join(root, app))) return { adapter: a, app, others: [] };
  }
  const found = await richApps(root, rich);
  if (found.length) return { ...found[0], others: found.slice(1).map((f) => f.app) };
  return { adapter: fallback, app: "", others: [] };
}
