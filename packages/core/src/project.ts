import fs from "node:fs";
import path from "node:path";
import type { ProjectInfo } from "./adapter.ts";

const GITIGNORE = `# UI Lab: frames/, pages.json and flows.json are meant to be committed.
queue.json
snapshots/
`;

/** Resolve the project and make sure its .uilab/ exists. The ONLY place we write in the target. */
export function openProject(root: string, app = ""): ProjectInfo {
  const abs = path.resolve(root);
  if (!fs.existsSync(abs)) throw new Error(`No such folder: ${abs}`);
  const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(abs, "package.json"), "utf8")); } catch { return {}; } })();
  const uilabDir = path.join(abs, ".uilab");
  fs.mkdirSync(path.join(uilabDir, "frames"), { recursive: true });
  const gi = path.join(uilabDir, ".gitignore");
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, GITIGNORE);
  const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(uilabDir, "project.json"), "utf8")); } catch { return {}; } })();
  return { root: abs, name: cfg.name ?? pkg.name ?? path.basename(abs), uilabDir, app };
}

export interface Flow { from: string; src: string; label?: string; to: string; learnedAt: number }

export function readFlows(p: ProjectInfo): Flow[] {
  try { return JSON.parse(fs.readFileSync(path.join(p.uilabDir, "flows.json"), "utf8")).flows ?? []; } catch { return []; }
}

export function addFlow(p: ProjectInfo, f: Omit<Flow, "learnedAt">): Flow[] {
  const flows = readFlows(p);
  if (!flows.some((x) => x.from === f.from && x.src === f.src && x.to === f.to)) {
    flows.push({ ...f, learnedAt: Date.now() });
    fs.writeFileSync(path.join(p.uilabDir, "flows.json"), JSON.stringify({ flows }, null, 2) + "\n");
  }
  return flows;
}
