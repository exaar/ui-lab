// Groups (PLAN #74–87): a big project (one repo) split into named parts — each tool of a site, the public site — with
// their own screens and code. Declared in .uilab/project.json → "groups" by Set up / Rescan; the user renames, merges
// and moves screens in the lab. A project without groups (or with one) behaves exactly as before.
//
//   "groups": [{ "id": "billing", "name": "Billing",
//                "routes": ["/tools/billing"],            // a route and everything under it (/x, /x/…, /x?…)
//                "files": ["src/app/tools/billing/**"],
//                "notes": ["…"], "checks": [{ "name": "…", "run": "…" }] }]   // optional, on top of the project's
//
// A page belongs to: its pages.json "group" (the user's move) → the group with the longest matching route → "other".
// A file belongs to the groups whose "files" globs match it, or whose page file it is. Every other file the app uses is
// shared: the groups that use it are found by walking the import graph up to files that belong to a group.
import fs from "node:fs";
import path from "node:path";
import type { PageDef, ProjectInfo } from "./adapter.ts";

export interface Check { name: string; run: string; when?: string }
export interface GroupDef { id: string; name: string; routes: string[]; files: string[]; notes?: string[]; checks?: Check[] }
/** Screens no group claims (#82). */
export const OTHER = "other";
/** Authored frames (components) used by several groups or none (#85). */
export const SHARED = "shared";

const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return undefined; } };
const projectFile = (p: ProjectInfo) => path.join(p.uilabDir, "project.json");

export function readGroups(project: ProjectInfo): GroupDef[] {
  const g = readJson(projectFile(project))?.groups;
  if (!Array.isArray(g)) return [];
  return g.filter((x) => x && typeof x.id === "string" && x.id && x.id !== OTHER && x.id !== SHARED).map((x) => ({
    id: x.id, name: String(x.name ?? x.id), routes: (x.routes ?? []).map(String), files: (x.files ?? []).map(String),
    notes: typeof x.notes === "string" ? [x.notes] : x.notes, checks: x.checks,
  }));
}
/** Groups are only a thing with two or more (#84). */
export const hasGroups = (g: GroupDef[]) => g.length >= 2;

/** Write back project.json → groups, keeping every other key. */
export function writeGroups(project: ProjectInfo, groups: GroupDef[]) {
  const j = readJson(projectFile(project)) ?? {};
  j.groups = groups;
  fs.writeFileSync(projectFile(project), JSON.stringify(j, null, 2) + "\n");
}

// ── Routes ───────────────────────────────────────────────────────────────────────────────────────────
/** "/x/", "#/x", "http://h/x?y" → "/x" (query dropped: it's the same screen family). Hash routes keep their hash part. */
export function routePath(u: string) {
  let s = u.replace(/^https?:\/\/[^/]+/, "");
  if (s.startsWith("#")) s = "/" + s;
  const hash = s.indexOf("#");
  const [p, h] = hash >= 0 ? [s.slice(0, hash), s.slice(hash)] : [s, ""];
  s = p.replace(/\?.*$/, "") + h.replace(/\?.*$/, "");
  s = s.replace(/\/#\/?$/, "/").replace(/(.)\/+$/, "$1");
  return s || "/";
}
/** How well `route` falls under a group route pattern: the pattern's length, or -1. "/" only matches the root itself;
 *  a pattern ending in `*` is a plain prefix. */
export function routeScore(route: string, pattern: string) {
  const r = routePath(route);
  if (pattern.endsWith("*")) { const p = pattern.replace(/\*+$/, ""); return r.startsWith(p) || r === p.replace(/\/$/, "") ? p.length : -1; }
  const p = routePath(pattern);
  if (r === p) return p.length + 1;
  if (p === "/") return -1;
  return r.startsWith(p + "/") || r.startsWith(p + "#") ? p.length : -1;
}
export function groupOfRoute(groups: GroupDef[], route: string): string {
  let best = OTHER, score = -1;
  for (const g of groups) for (const pat of g.routes) { const s = routeScore(route, pat); if (s > score) { score = s; best = g.id; } }
  return best;
}
export function groupOfPage(groups: GroupDef[], p: PageDef & { group?: string }): string {
  if (p.group && (groups.some((g) => g.id === p.group) || p.group === OTHER)) return p.group;
  return groupOfRoute(groups, p.route);
}

// ── Route templates (#79): /project/[slug], /user/:id, /docs/[...path] ─────────────────────────────────
export const isTemplate = (route: string) => /\[[^\]]+\]|(^|\/):[A-Za-z_]/.test(route);
export function templateRe(route: string) {
  const p = routePath(route);
  const src = p.split("/").map((seg) =>
    /^\[\[?\.\.\.[^\]]+\]\]?$/.test(seg) ? ".+" : /^\[[^\]]+\]$/.test(seg) || /^:[A-Za-z_]\w*$/.test(seg) ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("/");
  return new RegExp("^" + src + "$");
}
export const matchesTemplate = (template: string, route: string) => !isTemplate(route) && templateRe(template).test(routePath(route));

// ── Files ────────────────────────────────────────────────────────────────────────────────────────────
export const glob = (pat: string) => new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");

const CODE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|vue|svelte|css|scss)$/;
const SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", "out", ".uilab", ".turbo", ".vercel", "coverage", ".cache"]);
const EXTS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".css", ".scss"];

/** Import graph of the project's source: who imports whom (project-relative, forward slashes). Cached briefly. */
interface Graph { importers: Map<string, Set<string>>; files: Set<string> }
const graphCache = new Map<string, { at: number; g: Graph }>();

function tsPaths(root: string): { base: string; paths: [string, string[]][] } {
  for (const f of ["tsconfig.json", "jsconfig.json"]) {
    const raw = (() => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch { return null; } })();
    if (!raw) continue;
    // tsconfig allows comments and trailing commas.
    const j = (() => { try { return JSON.parse(raw.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s ?? "").replace(/,(\s*[}\]])/g, "$1")); } catch { return null; } })();
    const co = j?.compilerOptions ?? {};
    return { base: path.resolve(root, co.baseUrl ?? "."), paths: Object.entries((co.paths ?? {}) as Record<string, string[]>) };
  }
  return { base: root, paths: [] };
}

export function importGraph(root: string, ttlMs = 8000): Graph {
  const c = graphCache.get(root);
  if (c && Date.now() - c.at < ttlMs) return c.g;
  const files = new Set<string>();
  const walk = (dir: string, depth: number) => {
    if (depth > 12 || files.size > 8000) return;
    let es: fs.Dirent[];
    try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith(".")) walk(path.join(dir, e.name), depth + 1); }
      else if (CODE.test(e.name)) files.add(path.relative(root, path.join(dir, e.name)).replace(/\\/g, "/"));
    }
  };
  walk(root, 0);
  const { base, paths } = tsPaths(root);
  const rel = (abs: string) => path.relative(root, abs).replace(/\\/g, "/");
  const resolveFile = (abs: string) => {
    const r = rel(abs);
    if (files.has(r)) return r;
    for (const x of EXTS) if (files.has(r + x)) return r + x;
    for (const x of EXTS) if (files.has(`${r}/index${x}`)) return `${r}/index${x}`;
    // TS ESM style: import "./a.js" for a.ts
    const noExt = r.replace(/\.[cm]?jsx?$/, "");
    if (noExt !== r) for (const x of EXTS) if (files.has(noExt + x)) return noExt + x;
    return null;
  };
  const resolve = (from: string, spec: string) => {
    if (spec.startsWith(".")) return resolveFile(path.resolve(root, path.dirname(from), spec));
    for (const [key, targets] of paths) {
      const star = key.indexOf("*");
      const hit = star < 0 ? spec === key : spec.startsWith(key.slice(0, star)) && spec.endsWith(key.slice(star + 1));
      if (!hit) continue;
      const mid = star < 0 ? "" : spec.slice(star, spec.length - (key.length - star - 1));
      for (const t of targets) { const r = resolveFile(path.resolve(base, t.replace("*", mid))); if (r) return r; }
    }
    if (spec.startsWith("/")) return resolveFile(path.join(root, spec));
    return null;
  };
  const RE = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|@import\s+(?:url\()?['"]([^'"]+)['"]/g;
  const importers = new Map<string, Set<string>>();
  for (const f of files) {
    let src: string;
    try { src = fs.readFileSync(path.join(root, f), "utf8"); } catch { continue; }
    if (src.length > 600_000) continue;
    for (const m of src.matchAll(RE)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
      if (!spec) continue;
      const to = resolve(f, spec);
      if (to && to !== f) (importers.get(to) ?? importers.set(to, new Set()).get(to)!).add(f);
    }
  }
  const g = { importers, files };
  graphCache.set(root, { at: Date.now(), g });
  return g;
}

/** Group membership of files, with the import graph for shared ones. */
export function fileOwnership(project: ProjectInfo, groups: GroupDef[], pages: (PageDef & { group?: string })[]) {
  const res = groups.map((g) => ({ id: g.id, res: g.files.map(glob) }));
  // A page file belongs to every group with a screen on it (one App.tsx can render several groups' screens).
  const pageOwner = new Map<string, Set<string>>();
  for (const p of pages) if (p.file) {
    const g = groupOfPage(groups, p);
    const f = p.file.replace(/\\/g, "/");
    if (g !== OTHER) (pageOwner.get(f) ?? pageOwner.set(f, new Set()).get(f)!).add(g);
  }
  /** Groups a file's globs or page entries give it to (what Set up declared). */
  const declared = (file: string) => {
    const f = file.replace(/\\/g, "/");
    const out = new Set(res.filter((g) => g.res.some((r) => r.test(f))).map((g) => g.id));
    for (const g of pageOwner.get(f) ?? []) out.add(g);
    return [...out];
  };
  /** Groups reached by walking importers up from a file, stopping at files a group declares. */
  const importedBy = (file: string) => {
    const g = importGraph(project.root);
    const seen = new Set<string>([file]);
    const out = new Set<string>();
    let wave = [file];
    for (let depth = 0; wave.length && depth < 30; depth++) {
      const next: string[] = [];
      for (const f of wave) for (const imp of g.importers.get(f) ?? []) {
        if (seen.has(imp)) continue;
        seen.add(imp);
        const o = declared(imp);
        if (o.length) o.forEach((x) => out.add(x)); else next.push(imp);
      }
      wave = next;
    }
    return out;
  };
  const cache = new Map<string, string[]>();
  /** Groups that own this file outright. A file declared for one group that other groups' code imports is shared in
   *  fact (Set up's globs were too wide, or the code moved on since): it has no owner, so no group's comment is
   *  reverted for touching it, and an edit shows the other groups it changes. */
  const owners = (file: string) => {
    const f = file.replace(/\\/g, "/");
    const hit = cache.get(f);
    if (hit) return hit;
    const own = declared(f);
    const others = own.length ? [...importedBy(f)].filter((g) => !own.includes(g)) : [];
    const out = others.length ? [] : own;
    cache.set(f, out);
    return out;
  };
  /** Groups whose screens use this file: its owners, else every group reached by walking importers up (plus the groups
   *  it was declared for). */
  const usedBy = (file: string) => {
    const own = owners(file);
    if (own.length) return own;
    return [...new Set([...declared(file), ...importedBy(file)])];
  };
  /** Every file that (transitively) imports `file`, and the file itself. */
  const reachers = (file: string) => {
    const g = importGraph(project.root);
    const seen = new Set<string>([file]);
    let wave = [file];
    for (let depth = 0; wave.length && depth < 30; depth++) {
      const next: string[] = [];
      for (const f of wave) for (const imp of g.importers.get(f) ?? []) if (!seen.has(imp)) { seen.add(imp); next.push(imp); }
      wave = next;
    }
    return seen;
  };
  return { owners, usedBy, reachers };
}

// ── User edits from the sidebar (#75) ─────────────────────────────────────────────────────────────────
const pagesFile = (p: ProjectInfo) => path.join(p.uilabDir, "pages.json");

export function renameGroup(project: ProjectInfo, id: string, name: string) {
  const gs = readGroups(project);
  const g = gs.find((x) => x.id === id);
  if (!g) throw new Error(`no group ${id}`);
  if (!name.trim()) throw new Error("name required");
  g.name = name.trim().slice(0, 60);
  writeGroups(project, gs);
}
/** Merge `from` into `into`: its routes, files, notes and checks move over; pages.json screens that named it follow (the
 *  lab moves the user's own screen moves in canvas.json itself). */
export function mergeGroups(project: ProjectInfo, from: string, into: string) {
  const gs = readGroups(project);
  const a = gs.find((x) => x.id === from), b = gs.find((x) => x.id === into);
  if (!a || !b || a === b) throw new Error("two different groups required");
  b.routes = [...new Set([...b.routes, ...a.routes])];
  b.files = [...new Set([...b.files, ...a.files])];
  if (a.notes?.length) b.notes = [...(b.notes ?? []), ...a.notes];
  if (a.checks?.length) b.checks = [...(b.checks ?? []), ...a.checks];
  writeGroups(project, gs.filter((x) => x !== a));
  const pj = readJson(pagesFile(project));
  if (Array.isArray(pj?.pages) && pj.pages.some((p: any) => p.group === from)) {
    for (const p of pj.pages) if (p.group === from) p.group = into;
    fs.writeFileSync(pagesFile(project), JSON.stringify(pj, null, 2) + "\n");
  }
}
