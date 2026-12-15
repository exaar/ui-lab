// Next.js (app or pages router, webpack dev) adapter. Runs the project's OWN `next dev` as a child process
// with a preload that adds the stamping loader to its webpack config, and puts a small proxy in front of it
// (frame data → dev server, bridge injected into HTML, optional dev session cookie). The project is never
// modified except inside .uilab/. Docs: docs/adapters.md → "Next.js".
import fs from "node:fs";
import path from "node:path";
import { execSync, type ChildProcess } from "node:child_process";
import { killTree, portFree, spawnTree } from "../../core/src/platform.ts";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { appDir, type AppState, type AuthoredFrameDef, type FrameworkAdapter, type PageDef, type ProjectInfo, type RunningProject } from "../../core/src/adapter.ts";
import { uilabBridge } from "../../bridge/src/bridge.ts";
import { startProxy } from "../../core/src/proxy.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIGS = ["next.config.ts", "next.config.mjs", "next.config.js", "next.config.cjs"];
const DESKTOP = { w: 1440, h: 900 };

type DevConfig = { cookie?: { name: string; command: string }; env?: Record<string, string>; upstreamPort?: number; blank?: string[] };
const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };

export const nextjs: FrameworkAdapter = {
  id: "next",

  async detect(root) {
    const pkg = readJson(path.join(root, "package.json"));
    const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
    return !!pkg && "next" in deps && (CONFIGS.some((c) => fs.existsSync(path.join(root, c))) || ["app", "src/app", "pages", "src/pages"].some((d) => fs.existsSync(path.join(root, d))));
  },

  async start(project, opts): Promise<RunningProject> {
    const log = opts.log ?? (() => {});
    const dev: DevConfig = readJson(path.join(project.uilabDir, "project.json"))?.dev ?? {};
    const port = opts.port ?? 5180;
    const upstreamPort = dev.upstreamPort ?? port + 1;

    // Dev session: a project command prints a cookie value (e.g. a signed local login). The proxy adds it to
    // every request; .uilab/.session holds "name=value" for data.live.auth (gitignored).
    let cookie: string | undefined;
    if (dev.cookie?.command) {
      const value = execSync(dev.cookie.command, { cwd: project.root, encoding: "utf8", windowsHide: true }).trim();
      cookie = `${dev.cookie.name}=${value}`;
      fs.writeFileSync(path.join(project.uilabDir, ".session"), cookie + "\n");
    }
    // Lab-written files never belong in the project's history (a Set up committed next-dev.log, and the next task
    // was blocked by it as an uncommitted change).
    ensureIgnored(project.uilabDir, [".session", "next-dev.log"]);

    const req = createRequire(path.join(appDir(project), "package.json"));
    const nextBin = req.resolve("next/dist/bin/next");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...dev.env,
      // NODE_OPTIONS treats backslashes as escapes: forward slashes only.
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require "${path.join(HERE, "preload.cjs").replace(/\\/g, "/")}"`.trim(),
      UILAB_ROOT: project.root,
      UILAB_LOADER: path.join(HERE, "loader.cjs"),
      NEXT_TELEMETRY_DISABLED: "1",
    };
    delete env.TURBOPACK;
    delete env.NODE_ENV;

    // The app's state for the lab's top bar: a `next dev` that died (a crash, a port still taken) shows as failed with
    // a Restart, instead of frames silently failing with ECONNREFUSED.
    const startCmd = `next dev -p ${upstreamPort}`;
    let app: AppState = { state: "starting", start: startCmd };
    let tail = "";
    const set = (a: Partial<AppState>) => { app = { ...app, ...a }; opts.onApp?.(); };
    let child: ChildProcess | undefined;
    let stopping = false;

    const boot = async () => {
      set({ state: "starting", message: "Starting the project's next dev…" });
      // A next dev we (or a lab before us) just stopped may still hold the port: starting now would hit EADDRINUSE while
      // the old one still answers the readiness check, and then die (a lab restart left no dev server at all).
      if (!(await portFree(upstreamPort))) {
        const msg = `Port ${upstreamPort} is still taken by another process: stop it, then Restart.`;
        set({ state: "failed", message: msg });
        throw new Error(msg);
      }
      const logFile = fs.createWriteStream(path.join(project.uilabDir, "next-dev.log"));
      const c = spawnTree(process.execPath, [nextBin, "dev", "-p", String(upstreamPort), "-H", "127.0.0.1"], { cwd: appDir(project), env, stdio: ["ignore", "pipe", "pipe"] });
      child = c;
      let exited: number | null = null;
      c.on("exit", (code) => {
        exited = code ?? 0;
        logFile.end();
        log(`next dev exited (${exited}); log: .uilab/next-dev.log`);
        if (child === c && !stopping) set({ state: "failed", message: `The project's next dev stopped (exit ${exited}). Restart it; the log is in .uilab/next-dev.log.` });
      });
      const onOut = (b: Buffer) => {
        logFile.write(b);
        tail = (tail + b.toString()).slice(-6000);
        for (const line of b.toString().split(/\r?\n/)) if (/ready|error|failed|⨯/i.test(line)) log(`next: ${line.trim()}`);
      };
      c.stdout?.on("data", onOut);
      c.stderr?.on("data", onOut);
      try { await waitFor(`http://127.0.0.1:${upstreamPort}/__nextjs_original-stack-frame`, () => exited !== null, 180_000); }
      catch (e) { set({ state: "failed", message: (e as Error).message }); throw e; }
      set({ state: "running", message: "The project's own next dev, run by the lab; it hot-reloads by itself. Restart it if the frames stop loading." });
    };
    const stopChild = async () => {
      const c = child;
      child = undefined;
      if (c?.pid && c.exitCode === null) await killTree(c.pid);
    };

    await boot();

    const proxy = await startProxy({ port, host: opts.host ?? "localhost", upstream: () => ({ port: upstreamPort }), cookie, blank: dev.blank, bridgeCode: uilabBridge.toString(),
      middleware: opts.middleware, root: project.root, log, inject: "async", name: "next adapter" });
    let job: Promise<void> | null = null;
    return {
      url: proxy.url,
      // Authored .frame.tsx sheets need a route host inside the project; not supported on Next yet (docs).
      frameUrl: () => "/__uilab/frames-unsupported",
      app: () => ({ ...app, log: tail }),
      restart: () => (job ??= (async () => {
        try { await stopChild(); await boot(); opts.onReload?.("boot"); }
        catch (e) { log(`next dev restart: ${(e as Error).message}`); }
        finally { job = null; }
      })()),
      stop: async () => {
        stopping = true;
        await proxy.close();
        await stopChild();
      },
    };
  },

  async discoverPages(project) {
    const authored = readJson(path.join(project.uilabDir, "pages.json"));
    if (Array.isArray(authored?.pages) && authored.pages.length) return authored.pages as PageDef[];
    const pages = scanAppRouter(appDir(project)).map((p) => (project.app && p.file ? { ...p, file: `${project.app}/${p.file}` } : p));
    return pages.length ? pages : [{ id: "index", name: "Index", route: "/", viewport: DESKTOP }];
  },

  async discoverFrames(_project: ProjectInfo): Promise<AuthoredFrameDef[]> {
    return [];
  },

  routeTemplates(project) {
    return scanAppRouter(appDir(project), true).map((p) => p.route);
  },
};

/** Wait until the dev server answers anything over HTTP. */
async function waitFor(url: string, dead: () => boolean, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (dead()) throw new Error("next dev exited during start; see .uilab/next-dev.log");
    try { await fetch(url, { signal: AbortSignal.timeout(3000) }); return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error("next dev did not start in time; see .uilab/next-dev.log");
}

function ensureIgnored(uilabDir: string, entries: string[]) {
  const gi = path.join(uilabDir, ".gitignore");
  const cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  const missing = entries.filter((e) => !cur.split(/\r?\n/).includes(e));
  if (missing.length) fs.writeFileSync(gi, cur.replace(/\n?$/, "\n") + missing.join("\n") + "\n");
}

/** App router: every static page.(tsx|jsx|ts|js) under app/ or src/app/ → a page frame. `templates`: the dynamic ones
 *  instead (`/project/[slug]`), which become one frame per template once an instance is seen (PLAN #79). */
function scanAppRouter(root: string, templates = false): PageDef[] {
  const base = ["src/app", "app"].map((d) => path.join(root, d)).find((d) => fs.existsSync(d));
  if (!base) return [];
  const out: PageDef[] = [];
  const walk = (dir: string, segs: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (/^[_@]/.test(e.name)) continue; // private folders, parallel routes
        if (/^\[/.test(e.name) && !templates) continue; // dynamic routes: templates only
        walk(path.join(dir, e.name), /^\(.*\)$/.test(e.name) ? segs : [...segs, e.name]);
      } else if (/^page\.[jt]sx?$/.test(e.name)) {
        const route = "/" + segs.join("/");
        if (templates !== route.includes("[")) continue;
        out.push({ id: "page" + (route === "/" ? "-index" : route.replace(/\W+/g, "-")), name: route === "/" ? "Index" : segs.join("/"), route, file: path.relative(root, path.join(dir, e.name)).replace(/\\/g, "/"), viewport: DESKTOP });
      }
    }
  };
  walk(base, []);
  return out.sort((a, b) => a.route.localeCompare(b.route));
}
