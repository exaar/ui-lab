// Design tokens for the visual editor (PLAN #50): the project's own scale first, arbitrary values as the escape hatch.
// Tailwind 4 keeps its theme in CSS: tailwindcss/theme.css (the defaults) + the project's `@theme` blocks, read in order
// so `--color-*: initial` resets work. Projects without Tailwind get their CSS custom properties from the frame at runtime
// (the bridge), not from here.
import fs from "node:fs";
import path from "node:path";

export interface Token { name: string; value: string }
export interface Tokens {
  /** Major Tailwind version the project uses, or false. */
  tailwind: false | number;
  /** Tailwind 4 `--spacing`: p-4 = 4 × this. */
  spacing?: string;
  colors: Token[]; text: Token[]; weight: Token[]; radius: Token[]; shadow: Token[]; leading: Token[]; tracking: Token[];
}
const NS: [keyof Omit<Tokens, "tailwind" | "spacing">, RegExp][] = [
  ["colors", /^--color-(.+)$/], ["text", /^--text-(?!shadow-)([^-].*?)$/], ["weight", /^--font-weight-(.+)$/], ["radius", /^--radius-(.+)$/],
  ["shadow", /^--shadow-(.+)$/], ["leading", /^--leading-(.+)$/], ["tracking", /^--tracking-(.+)$/],
];
const SKIP_DIRS = new Set(["node_modules", ".git", ".uilab", "dist", "build", ".next", "out", "coverage", ".turbo", ".vite"]);

const major = (v?: string) => { const m = v?.match(/(\d+)/); return m ? Number(m[1]) : undefined; };
/** The project's Tailwind major: the installed package, else its package.json range. */
function tailwindOf(root: string): number | false {
  for (let d = root, k = 0; k < 8 && d !== path.dirname(d); d = path.dirname(d), k++) {
    try { const v = major(JSON.parse(fs.readFileSync(path.join(d, "node_modules/tailwindcss/package.json"), "utf8")).version); if (v) return v; } catch { /* up */ }
  }
  try {
    const p = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const range = p.dependencies?.tailwindcss ?? p.devDependencies?.tailwindcss;
    return range ? major(range) ?? 4 : false;
  } catch { return false; }
}

/** Declarations at the top level of every `@theme … { }` block, in order (nested @keyframes skipped). */
function themeDecls(css: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /@theme\b[^{]*\{/g;
  for (let m; (m = re.exec(css));) {
    let depth = 1, i = re.lastIndex, top = "";
    for (; i < css.length && depth; i++) {
      const ch = css[i];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (depth === 1) top += ch;
    }
    re.lastIndex = i;
    for (const d of top.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
      const k = d.indexOf(":");
      if (k > 0 && d.trim().startsWith("--")) out.push([d.slice(0, k).trim(), d.slice(k + 1).trim()]);
    }
  }
  return out;
}

function cssFiles(root: string, max = 300): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= max || depth > 6) return;
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) walk(path.join(dir, e.name), depth + 1); }
      else if (/\.(css|pcss|postcss)$/.test(e.name)) out.push(path.join(dir, e.name));
    }
  };
  walk(root, 0);
  return out;
}

export function readTokens(root: string): Tokens {
  const t: Tokens = { tailwind: tailwindOf(root), colors: [], text: [], weight: [], radius: [], shadow: [], leading: [], tracking: [] };
  if (t.tailwind !== 4 && t.tailwind !== false && t.tailwind < 4) { t.spacing = "0.25rem"; return t; } // v3: config in JS, default scale only
  if (!t.tailwind) return t;
  const decls: [string, string][] = [];
  for (let d = root, k = 0; k < 8 && d !== path.dirname(d); d = path.dirname(d), k++) {
    const f = path.join(d, "node_modules/tailwindcss/theme.css");
    if (fs.existsSync(f)) { decls.push(...themeDecls(fs.readFileSync(f, "utf8"))); break; }
  }
  for (const f of cssFiles(root)) {
    try { const css = fs.readFileSync(f, "utf8"); if (css.includes("@theme")) decls.push(...themeDecls(css)); } catch { /* skip */ }
  }
  const maps = Object.fromEntries(NS.map(([k]) => [k, new Map<string, string>()])) as Record<string, Map<string, string>>;
  for (const [name, value] of decls) {
    if (name === "--spacing") { t.spacing = value; continue; }
    if (name === "--*" && value === "initial") { for (const m of Object.values(maps)) m.clear(); continue; }
    for (const [k, re] of NS) {
      const reset = name.match(/^(--[\w-]+)-\*$/);
      if (reset && value === "initial" && re.test(reset[1] + "-x")) { maps[k].clear(); break; }
      const m = name.match(re);
      if (!m || m[1].includes("--")) continue; // --text-xs--line-height: a companion, not a size
      if (value === "initial") maps[k].delete(m[1]); else maps[k].set(m[1], value);
      break;
    }
  }
  for (const [k] of NS) (t as any)[k] = [...maps[k]].map(([name, value]) => ({ name, value }));
  t.spacing ??= "0.25rem";
  return t;
}
