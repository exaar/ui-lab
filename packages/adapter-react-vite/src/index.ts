import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parse } from "@babel/parser";
import { appDir, type AppState, type AuthoredFrameDef, type FrameworkAdapter, type PageDef, type ProjectInfo, type RunningProject } from "../../core/src/adapter.ts";
import { uilabPlugins } from "./plugin.ts";
import { uilabBridge } from "../../bridge/src/bridge.ts";

const CONFIGS = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"];
const PHONE = { w: 390, h: 844 };

const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };

/** The project's Vite ESM entry: `require.resolve("vite")` gives the CJS build on Vite ≤5, whose import() has no createServer. */
export function viteEsmEntry(req: ReturnType<typeof createRequire>): string {
  const pkgFile = req.resolve("vite/package.json");
  const exp = readJson(pkgFile)?.exports?.["."];
  let imp = exp?.import ?? exp;
  while (imp && typeof imp === "object") imp = imp.default ?? imp.node;
  return typeof imp === "string" ? path.resolve(path.dirname(pkgFile), imp) : req.resolve("vite");
}

export const reactVite: FrameworkAdapter = {
  id: "react-vite",

  async detect(root) {
    const pkg = readJson(path.join(root, "package.json"));
    const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
    return !!pkg && "react" in deps && "vite" in deps && CONFIGS.some((c) => fs.existsSync(path.join(root, c)));
  },

  async start(project, opts): Promise<RunningProject> {
    // Always the project's OWN Vite (its version, its config); we only add plugins.
    // Run from the project, as `vite` would be: its tools resolve paths against the cwd (Tailwind 3 `content` globs
    // gave an empty stylesheet when the lab was started elsewhere). One lab process serves one project.
    // The app may live in a subfolder of the repo (PLAN #134): Vite runs from there; stamps stay repo-relative.
    const dir = appDir(project);
    process.chdir(dir);
    const req = createRequire(path.join(dir, "package.json"));
    const vite = await import(pathToFileURL(viteEsmEntry(req)).href);
    const configFile = CONFIGS.map((c) => path.join(dir, c)).find((p) => fs.existsSync(p));
    // The project's own `root` (e.g. `src/client`) must win: an inline root would override it and serve 404s.
    // A relative root is resolved against the project, as `vite` run from there would, not against the lab's cwd.
    const projectRoot = { name: "uilab:root", config: (c: any) => ({ root: path.resolve(dir, c.root ?? ".") }) };
    // Lab files outside the app (the repo's .uilab/frames) are served too.
    const fsAllow = project.app ? { fs: { allow: [vite.searchForWorkspaceRoot?.(dir) ?? dir, project.root] } } : {};
    const server = await vite.createServer({
      configFile,
      clearScreen: false,
      logLevel: "warn",
      plugins: [projectRoot, ...uilabPlugins({ root: project.root, bridgeCode: uilabBridge.toString(), middleware: opts.middleware })],
      server: { port: opts.port ?? 5180, strictPort: false, host: opts.host ?? "localhost", open: false, ...fsAllow },
    });
    await server.listen();
    holdFullReloads(server, () => opts.onReload?.("change"));
    const url = (server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}/`).replace(/\/$/, "");
    // Vite runs inside the lab process; Restart re-creates it (config, plugins, dependency cache) on the same port.
    let app: AppState = { state: "running", message: "The project's own Vite, run inside the lab; it hot-reloads by itself. Restart it after a config change or if the frames stop loading." };
    const set = (a: Partial<AppState>) => { app = { ...app, ...a }; opts.onApp?.(); };
    let job: Promise<void> | null = null;
    return {
      url,
      frameUrl: (f, state) => `/__uilab/frame.html?file=${encodeURIComponent(f.file)}${state ? `&state=${encodeURIComponent(state)}` : ""}`,
      app: () => app,
      restart: () => (job ??= (async () => {
        const before = app.message;
        set({ state: "starting", message: "Restarting Vite…" });
        try {
          await server.restart();
          holdFullReloads(server, () => opts.onReload?.("change"));
          set({ state: "running", message: before });
          opts.onReload?.("boot");
        } catch (e) { set({ state: "failed", message: `Vite didn't restart: ${(e as Error).message}` }); }
        finally { job = null; }
      })()),
      stop: () => server.close(),
    };
  },

  async discoverPages(project) {
    const authored = readJson(path.join(project.uilabDir, "pages.json"));
    if (Array.isArray(authored?.pages) && authored.pages.length) return authored.pages as PageDef[];
    const rr = scanReactRouter(appDir(project));
    if (rr.length) return rr;
    return [{ id: "index", name: "Index", route: "/", viewport: PHONE }];
  },

  async discoverFrames(project) {
    const dir = path.join(project.uilabDir, "frames");
    if (!fs.existsSync(dir)) return [];
    const out: AuthoredFrameDef[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => /\.frame\.[jt]sx$/.test(x)).sort()) {
      const code = fs.readFileSync(path.join(dir, f), "utf8");
      const meta = readFrameMeta(code);
      const id = "frame-" + f.replace(/\.frame\.[jt]sx$/, "");
      out.push({
        id,
        name: meta.title ?? f.replace(/\.frame\.[jt]sx$/, ""),
        kind: meta.kind === "module" ? "module" : "component",
        file: `.uilab/frames/${f}`,
        source: meta.source,
        viewport: meta.viewport,
        states: meta.states,
      });
    }
    return out;
  },
};

/** Vite's own full reloads (index.html or an env file changed, a dependency it re-optimised, a module Fast Refresh
 *  can't swap) would reload every frame under the user (PLAN #118). They're held back here and reported instead: the
 *  lab marks the frames out of date, and a frame that hasn't loaded or is broken reloads at once. Hot updates pass. */
function holdFullReloads(server: any, held: () => void) {
  let t: ReturnType<typeof setTimeout> | undefined;
  const wrap = (ch: any) => {
    if (!ch || typeof ch.send !== "function" || ch.__uilabHeld) return;
    const send = ch.send.bind(ch);
    ch.__uilabHeld = true;
    ch.send = (p: any, ...rest: any[]) => {
      if (p && typeof p === "object" && p.type === "full-reload") { clearTimeout(t); t = setTimeout(held, 100); return; }
      return send(p, ...rest);
    };
  };
  wrap(server.ws);
  wrap(server.hot);
  for (const e of Object.values(server.environments ?? {})) wrap((e as any)?.hot);
}

/** Static meta of a frame file: `export default { title, kind, source, viewport }` + named exports. */
function readFrameMeta(code: string): { title?: string; kind?: string; source?: string; viewport?: { w: number; h: number }; states: string[] } {
  const ast: any = parse(code, { sourceType: "module", plugins: ["jsx", "typescript"], errorRecovery: true });
  const lit = (n: any): any => {
    if (!n) return undefined;
    if (n.type === "StringLiteral" || n.type === "NumericLiteral" || n.type === "BooleanLiteral") return n.value;
    if (n.type === "ObjectExpression") {
      const o: any = {};
      for (const p of n.properties) if (p.type === "ObjectProperty" && (p.key.type === "Identifier" || p.key.type === "StringLiteral")) o[p.key.name ?? p.key.value] = lit(p.value);
      return o;
    }
    if (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression") return lit(n.expression);
    return undefined;
  };
  let meta: any = {};
  const states: string[] = [];
  for (const st of ast.program.body) {
    if (st.type === "ExportDefaultDeclaration") meta = lit(st.declaration) ?? {};
    if (st.type === "ExportNamedDeclaration" && st.declaration) {
      const d = st.declaration;
      if (d.type === "FunctionDeclaration" && d.id) states.push(d.id.name);
      if (d.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier") states.push(v.id.name);
    }
  }
  return { ...meta, states };
}

/** Best-effort static scan for react-router routes (`path: "/x"` objects or <Route path="/x">). */
function scanReactRouter(root: string): PageDef[] {
  const src = path.join(root, "src");
  if (!fs.existsSync(src)) return [];
  const pkg = readJson(path.join(root, "package.json"));
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (!("react-router" in deps || "react-router-dom" in deps)) return [];
  const routes = new Set<string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.[jt]sx?$/.test(e.name)) {
        const c = fs.readFileSync(p, "utf8");
        for (const m of c.matchAll(/(?:<Route[^>]*\spath=|\bpath:\s*)["'`](\/[^"'`:*]*)["'`]/g)) routes.add(m[1]);
      }
    }
  };
  walk(src);
  return [...routes].sort().map((r) => ({ id: "page" + (r === "/" ? "-index" : r.replace(/\W+/g, "-")), name: r === "/" ? "Index" : r.slice(1), route: r, viewport: PHONE }));
}

export type { ProjectInfo };
