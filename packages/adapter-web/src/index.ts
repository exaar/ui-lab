// Any web project (PLAN #64–73): a project no rich adapter detects. The lab runs what `.uilab/project.json` → "dev"
// says (written by Set up): a folder of HTML it serves itself, rebuilt by the project's own build command, or the
// project's own server. A proxy in front injects the frame bridge into every HTML page (CSP relaxed inside the lab only)
// and puts core's frame data first. No source stamps: the bridge anchors clicks on the DOM (#69). No HMR: after every
// change the lab rebuilds or restarts and reloads the frames (#70). Docs: docs/adapters.md → "Any web project".
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { ChildProcess } from "node:child_process";
import type { AppState, FrameworkAdapter, PageDef } from "../../core/src/adapter.ts";
import { startProxy } from "../../core/src/proxy.ts";
import { killTree, spawnShell } from "../../core/src/platform.ts";
import { uilabBridge } from "../../bridge/src/bridge.ts";

export interface WebDev {
  /** The project's own server, e.g. "python app.py --port {port}". {port} (also env PORT) = the port the lab picked. */
  start?: string;
  /** Fixed port, when the server can't take {port}. */
  port?: number;
  /** Path that answers once the server is up (default "/"). */
  ready?: string;
  /** Or: serve the files of this folder (relative to the project). May contain {variant}. */
  static?: string;
  /** Build command, run before start/serve and after every change. {variant} → once per data variant (env from its
   *  _variant.json "env", plus UILAB_VARIANT); {out} → .uilab/build/<variant>, a gitignored folder for the output. */
  build?: string;
  /** Globs of the files whose change triggers a rebuild / restart / reload (default: the whole project). */
  watch?: string[];
  /** A change restarts the server (servers that don't reload by themselves). */
  restartOnChange?: boolean;
  /** Installs the project's dependencies. Runs only when the user presses Install in the lab. */
  install?: string;
  env?: Record<string, string>;
  blank?: string[];
}

const DESKTOP = { w: 1280, h: 800 };
const IGNORE = /(^|\/)(\.git|node_modules|\.uilab|__pycache__|\.venv|venv|\.mypy_cache|\.pytest_cache|\.next|\.DS_Store)(\/|$)/;
const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const glob = (pat: string) => new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
const fwd = (p: string) => p.replace(/\\/g, "/");

export const web: FrameworkAdapter = {
  id: "web",

  // The fallback: anything no rich adapter took. Set up tells whether it has a web UI at all.
  async detect() { return true; },

  async start(project, opts) {
    const log = opts.log ?? (() => {});
    const pjFile = path.join(project.uilabDir, "project.json");
    const fixtures = path.join(project.uilabDir, "fixtures");
    const logFile = path.join(project.uilabDir, "app.log");
    ensureIgnored(project.uilabDir, ["build/", "app.log"]);

    const dev = (): WebDev | null => readJson(pjFile)?.dev ?? null;
    const configured = (d: WebDev | null): d is WebDev => !!d && !!(d.start || d.static);
    const port = opts.port ?? 5180;
    const upstreamPort = () => dev()?.port ?? port + 1;
    const variants = (): { id: string; env: Record<string, string> }[] => {
      if (!fs.existsSync(fixtures)) return [];
      return fs.readdirSync(fixtures, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.endsWith(".new"))
        .map((e) => ({ id: e.name, env: readJson(path.join(fixtures, e.name, "_variant.json"))?.env ?? {} }));
    };
    const defaultVariant = () => readJson(pjFile)?.data?.default ?? variants()[0]?.id ?? "default";
    const outFor = (v: string) => fwd(path.join(project.uilabDir, "build", v));
    const fill = (s: string, v: string, p = upstreamPort()) => s.replace(/\{variant\}/g, v).replace(/\{out\}/g, outFor(v)).replace(/\{port\}/g, String(p));

    let app: AppState = { state: "unconfigured" };
    let logTail = "";
    const say = (s: string) => {
      logTail = (logTail + s).slice(-12000);
      try { fs.appendFileSync(logFile, s); } catch { /* .uilab gone */ }
    };
    const set = (a: Partial<AppState>) => {
      const d = dev();
      app = { ...app, ...a, log: logTail.slice(-4000), install: d?.install, build: d?.build, start: d?.start };
      opts.onApp?.();
    };

    // ── Child processes
    let server: ChildProcess | null = null;
    let serverExit: number | null = null;
    const env = (extra: Record<string, string> = {}) => ({ ...process.env, ...dev()?.env, ...extra, PORT: String(upstreamPort()), PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" });
    const runLogged = (cmd: string, e: NodeJS.ProcessEnv, timeoutMin = 10) => new Promise<{ code: number; out: string }>((resolve) => {
      say(`\n$ ${cmd}\n`);
      let out = "";
      const p = spawnShell(cmd, { cwd: project.root, env: e, stdio: ["ignore", "pipe", "pipe"] });
      const on = (b: Buffer) => { const s = b.toString(); out = (out + s).slice(-20000); say(s); };
      p.stdout!.on("data", on); p.stderr!.on("data", on);
      const t = setTimeout(() => { say(`\n✗ over ${timeoutMin} min — stopped\n`); killTree(p.pid); }, timeoutMin * 60_000);
      p.on("error", (err) => { clearTimeout(t); resolve({ code: 127, out: out + err.message }); });
      p.on("close", (code) => { clearTimeout(t); resolve({ code: code ?? 1, out }); });
    });
    const stopServer = async () => {
      const s = server;
      server = null;
      if (s?.pid && s.exitCode === null) {
        killTree(s.pid);
        await new Promise<void>((r) => { const t = setTimeout(r, 4000); s.once("exit", () => { clearTimeout(t); r(); }); });
      }
    };

    // ── One job at a time (build, start, install); settle() waits for all of them and for pending changes.
    let chain: Promise<unknown> = Promise.resolve();
    let pendingChange: NodeJS.Timeout | undefined;
    let lastBuild: { ok: boolean; out: string } | null = null;
    const job = <T,>(fn: () => Promise<T>) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

    const build = async (): Promise<boolean> => {
      const d = dev();
      if (!d?.build) { lastBuild = null; return true; }
      set({ state: "building", message: "Building…" });
      const perVariant = d.build.includes("{variant}");
      const list = perVariant ? (variants().length ? variants() : [{ id: "default", env: {} }]) : [{ id: defaultVariant(), env: {} }];
      const outs: string[] = [];
      for (const v of list) {
        if (d.build.includes("{out}") || perVariant) fs.mkdirSync(outFor(v.id), { recursive: true });
        const r = await runLogged(fill(d.build, v.id), env({ ...v.env, UILAB_VARIANT: v.id }));
        outs.push(`${perVariant ? `[${v.id}] ` : ""}exit ${r.code}\n${r.out.slice(-3000)}`);
        if (r.code !== 0) {
          lastBuild = { ok: false, out: outs.join("\n\n") };
          set({ state: "failed", message: `Build failed${perVariant ? ` for variant "${v.id}"` : ""} (exit ${r.code}): ${lastLine(r.out)}` });
          return false;
        }
      }
      lastBuild = { ok: true, out: outs.join("\n\n") };
      return true;
    };

    const startServer = async (): Promise<boolean> => {
      const d = dev()!;
      await stopServer();
      const p = upstreamPort();
      set({ state: "starting", message: `Starting the project's server on :${p}…` });
      say(`\n$ ${fill(d.start!, defaultVariant(), p)}\n`);
      serverExit = null;
      const s = spawnShell(fill(d.start!, defaultVariant(), p), { cwd: project.root, env: env(), stdio: ["ignore", "pipe", "pipe"] });
      server = s;
      s.stdout!.on("data", (b) => say(b.toString()));
      s.stderr!.on("data", (b) => say(b.toString()));
      s.on("exit", (code) => {
        serverExit = code ?? 1;
        say(`\n(server exited: ${serverExit})\n`);
        if (server === s) { server = null; set({ state: "failed", message: `The project's server stopped (exit ${serverExit}). See the log; Restart starts it again.` }); }
      });
      const until = Date.now() + 120_000;
      while (Date.now() < until) {
        if (server !== s) return false;
        if (await answers(p, d.ready ?? "/")) return true;
        await new Promise((r) => setTimeout(r, 600));
      }
      set({ state: "failed", message: `The project's server didn't answer on :${p}${d.ready ?? "/"} within 2 min.` });
      return false;
    };

    const boot = async () => {
      const d = dev();
      if (!configured(d)) {
        await stopServer();
        set({ state: "unconfigured", message: "Not set up yet: Set up finds how this project's web UI runs (.uilab/project.json → dev)." });
        return;
      }
      if (!(await build())) return;
      if (d.start && !(await startServer())) return;
      if (!d.start) await stopServer();
      set({ state: "running", message: undefined });
      opts.onReload?.("boot");
    };

    /** Files changed: rebuild / restart / reload, after a short quiet period. Gitignored files never count (build
     *  output, caches, logs), so a build that writes into the project doesn't trigger itself. */
    const pendingPaths = new Set<string>();
    let lastBuildEnd = 0, rapid = 0;
    const changed = (p?: string) => {
      if (p) pendingPaths.add(p);
      clearTimeout(pendingChange);
      pendingChange = setTimeout(() => {
        pendingChange = undefined;
        const paths = [...pendingPaths];
        pendingPaths.clear();
        void job(async () => {
          const d = dev();
          if (!configured(d)) return;
          if (paths.length && !(await notIgnored(project.root, paths)).length) return;
          // Loop guard: a build that keeps changing tracked files would rebuild forever.
          rapid = Date.now() - lastBuildEnd < 1500 ? rapid + 1 : 0;
          if (rapid > 4) return set({ state: "failed", message: "Rebuilds keep triggering each other: the build writes into watched files. Point its output at {out} or set dev.watch." });
          if (app.state === "failed" && !d.build && !server) return void (await boot()); // a crashed server gets a new start
          if (d.build && !(await build())) { lastBuildEnd = Date.now(); return; }
          lastBuildEnd = Date.now();
          if (d.start && (d.restartOnChange || !server)) { if (!(await startServer())) return; }
          set({ state: "running", message: undefined });
          opts.onReload?.("change");
        });
      }, 400);
    };

    // ── Watchers: the project's files, and its .uilab/project.json (Set up writes "dev").
    let devKey = JSON.stringify(dev());
    const watchers: fs.FSWatcher[] = [];
    try {
      watchers.push(fs.watch(project.root, { recursive: true }, (_e, f) => {
        const p = fwd(String(f ?? ""));
        const d = dev();
        // .uilab is the lab's, except a helper script the build or start command runs (.uilab/build.py).
        const helper = p.startsWith(".uilab/") && !!(d?.build?.includes(p) || d?.start?.includes(p));
        if (!p || (IGNORE.test(p) && !helper)) return;
        const out = d?.static && !d.static.includes("{variant}") ? fwd(path.normalize(d.static)).replace(/^\.\//, "") : null;
        if (out && (p === out || p.startsWith(out + "/"))) return;
        if (d?.watch?.length && !d.watch.some((g) => glob(g).test(p))) return;
        changed(p);
      }));
    } catch (e) { log(`web adapter: can't watch the project (${(e as Error).message}); rebuilds only on Restart`); }
    try {
      watchers.push(fs.watch(project.uilabDir, { recursive: true }, (_e, f) => {
        const p = fwd(String(f ?? ""));
        if (p === "project.json") {
          const k = JSON.stringify(dev());
          if (k !== devKey) { devKey = k; log("web adapter: dev config changed → start again"); void job(boot); }
        } else if (/^fixtures\/[^/]+\/_variant\.json$/.test(p) && dev()?.build?.includes("{variant}")) changed();
      }));
    } catch { /* no .uilab watch: config changes need a Restart */ }

    // ── Front door
    const variantOf = (req: http.IncomingMessage) => {
      const u = new URL(req.url ?? "/", "http://x");
      const fromRef = (() => { try { return new URL(String(req.headers.referer)).searchParams.get("uilab-variant"); } catch { return null; } })();
      const v = String(req.headers["x-uilab-variant"] ?? u.searchParams.get("uilab-variant") ?? fromRef ?? defaultVariant());
      return v === "live" ? defaultVariant() : v.replace(/[^\w.-]/g, "_");
    };
    const proxy = await startProxy({
      port, host: opts.host ?? "localhost", root: project.root, log, name: "web adapter", inject: "inline", stripCsp: true,
      bridgeCode: uilabBridge.toString(), bridgeArgs: "undefined, { sites: true }", middleware: opts.middleware, blank: dev()?.blank,
      upstream: (req) => {
        const d = dev();
        if (app.state !== "running" || !configured(d)) return { placeholder: app.message ?? "The project isn't running yet." };
        if (d.start) return { port: upstreamPort() };
        return { static: path.resolve(project.root, d.static!.replace(/\{variant\}/g, variantOf(req)).replace(/\{out\}/g, outFor(variantOf(req)))) };
      },
    });

    set({ state: "unconfigured" });
    void job(boot);
    return {
      url: proxy.url,
      // No authored .frame.tsx host here: states are pages.json entries with steps.
      frameUrl: () => "/__uilab/frames-unsupported",
      settle: async () => {
        for (let k = 0; k < 600 && pendingChange; k++) await new Promise((r) => setTimeout(r, 100));
        await chain;
        return lastBuild;
      },
      app: () => app,
      install: () => job(async () => {
        const d = dev();
        if (!d?.install) throw new Error("No install command in .uilab/project.json → dev.install");
        await stopServer();
        set({ state: "installing", message: `Installing: ${d.install}` });
        const r = await runLogged(d.install, env(), 20);
        if (r.code !== 0) return set({ state: "failed", message: `Install failed (exit ${r.code}): ${lastLine(r.out)}` });
        await boot();
      }),
      restart: () => job(boot),
      stop: async () => { for (const w of watchers) w.close(); clearTimeout(pendingChange); await proxy.close(); await stopServer(); },
    };
  },

  async discoverPages(project) {
    const authored = readJson(path.join(project.uilabDir, "pages.json"));
    if (Array.isArray(authored?.pages) && authored.pages.length) return authored.pages as PageDef[];
    return [{ id: "index", name: "Index", route: "/", viewport: DESKTOP }];
  },

  async discoverFrames() { return []; },
  stateFrames: "steps",

  agentNotes: [
    "This project runs through UI Lab's universal web adapter (docs/adapters.md → \"Any web project\"): no .frame.tsx files. A dialog, sheet or other state worth its own frame is an entry in .uilab/pages.json with \"steps\" (CSS selectors the lab clicks after the page loads).",
    "Elements may have no source link: the task then gives a CSS selector, the element's HTML and, when known, the script line that inserted it. Find the code by searching the project for that markup, class or text.",
    "The lab rebuilds or restarts the app by itself after your edits (.uilab/project.json → dev) and reloads the frames: never run the build or the server yourself. The check call waits for the rebuild; GET <lab>/api/app shows its state and log.",
  ],
  setupNotes: `0. Run it. The lab has no rich adapter for this stack (it isn't React+Vite or Next), so it runs whatever .uilab/project.json → "dev"
   says (contract: docs/adapters.md → "Any web project"). Find how the project's web UI is served and write "dev":
   either "static" (a folder of HTML the lab serves) with an optional "build" that writes it — {out} is .uilab/build/<variant>,
   {variant} runs it once per data variant with that variant's _variant.json "env" — or "start" (the project's own server,
   {port}); plus "install" (its dependencies) and "watch" (source globs). Use demo or test data only, never the user's real
   database, files or accounts: a build on test fixtures/helpers, an empty or seeded copy. A helper script for that goes in
   .uilab/ (e.g. .uilab/build.py). The lab starts it as soon as project.json changes: follow GET <lab>/api/app until
   "running" (or "failed" with the log) and fix the config. If it needs dependencies the machine lacks, write "install" and
   finish with status "question" asking the user to press Install in the lab (never install anything yourself).
   If the project has no web UI at all (a desktop app: Qt, Tk, WinForms, Electron-less native…), write nothing and finish
   with status "failed", summary: it isn't a web UI, the lab can't show it.
   Data variants here can be builds: a variant folder .uilab/fixtures/<id>/_variant.json { "name", "description", "env" }.
   API calls the page makes still go through the frame data layer: set "data" (prefix etc.) so writes stay stubbed.`,
};

/** Paths (project-relative) git doesn't ignore; all of them when the project isn't a git repo (yet). */
async function notIgnored(root: string, paths: string[]) {
  const ignored = await new Promise<Set<string>>((resolve) => {
    const p = spawnShell("git check-ignore --stdin", { cwd: root, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout!.on("data", (b) => (out += b));
    p.on("error", () => resolve(new Set()));
    p.on("close", () => resolve(new Set(out.split(/\r?\n/).filter(Boolean).map((x) => x.replace(/\\/g, "/")))));
    p.stdin!.end(paths.join("\n") + "\n");
  });
  return paths.filter((x) => !ignored.has(x));
}

/** The server answers anything over HTTP on that path (any status: it's up). */
function answers(port: number, p: string) {
  return new Promise<boolean>((resolve) => {
    const r = http.get({ host: "127.0.0.1", port, path: p, timeout: 2000 }, (res) => { res.resume(); resolve(true); });
    r.on("error", () => resolve(false));
    r.on("timeout", () => { r.destroy(); resolve(false); });
  });
}

const lastLine = (s: string) => s.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]?.slice(0, 200) ?? "";

function ensureIgnored(uilabDir: string, entries: string[]) {
  const gi = path.join(uilabDir, ".gitignore");
  const cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  const missing = entries.filter((e) => !cur.split(/\r?\n/).includes(e));
  if (missing.length) fs.writeFileSync(gi, cur.replace(/\n?$/, "\n") + missing.join("\n") + "\n");
}
