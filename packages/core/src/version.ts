// Which lab code a process runs. The lab server, the adapters, the bridge they inject into frames and the built lab UI
// are all loaded once: after an update (`git pull`, a new milestone) a lab started earlier keeps running the old code,
// and new features silently do nothing. The fingerprint of the server-side
// sources at start vs now tells it (session.stale), and `open_project` on the same project restarts such a lab.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const PACKAGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The lab UI is built once at start (labui.ts), so it counts too: a lab-ui change needs a restart to show.
const SERVER_SIDE = ["core/src", "bridge/src", "adapter-react-vite/src", "adapter-next/src", "adapter-web/src", "lab-ui/src"];

/** Fingerprint of the server-side sources (paths, sizes, mtimes). */
export function codeVersion(): string {
  const h = createHash("sha1");
  const walk = (dir: string) => {
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { const st = fs.statSync(p); h.update(`${path.relative(PACKAGES, p)}:${st.size}:${Math.round(st.mtimeMs)}\n`); }
    }
  };
  for (const d of SERVER_SIDE) walk(path.join(PACKAGES, d));
  return h.digest("hex").slice(0, 12);
}
