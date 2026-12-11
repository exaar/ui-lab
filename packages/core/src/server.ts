// Lab server: serves the lab UI and the local agent/lab API for ONE opened project.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { AuthoredFrameDef, FrameworkAdapter, PageDef, ProjectInfo, RunningProject } from "./adapter.ts";
import { addFlow, readFlows } from "./project.ts";
import { readDataConfig, withVariant, type createData } from "./data.ts";
import { type DrawingIn, checkpointsOf, createQueue, type AgentPick, type Item } from "./queue.ts";
import { createAgents, type Agents } from "./agents.ts";
import { createShip } from "./ship.ts";
import { closeShots } from "./shots.ts";
import { readTokens, type Tokens } from "./tokens.ts";
import { codeVersion } from "./version.ts";
import { labUi, type LabUi } from "./labui.ts";
import { previewInit } from "./git.ts";
import { OTHER, SHARED, fileOwnership, groupOfPage, groupOfRoute, hasGroups, isTemplate, matchesTemplate, mergeGroups, readGroups, renameGroup, routePath, type GroupDef } from "./groups.ts";

type Data = ReturnType<typeof createData>;
/** .uilab/canvas.json: which data variant each frame shows + extra copies of pages (PLAN #25). */
interface Canvas {
  /** Pages found at runtime: nav targets (tabs, links) that no page frame showed yet. */
  found?: PageDef[];
  /** Names a declared page answers to at runtime (its tab key after an app-side rename), by page id. */
  aliases?: Record<string, string[]>;
  frames: Record<string, { variant?: string; /** Route template: the instance shown (#79). */ instance?: string }>;
  copies: { id: string; of: string; variant?: string; instance?: string }[];
  /** Concrete routes seen at runtime for a route template page, by page id (#79). */
  instances?: Record<string, string[]>;
  /** Screens the user moved to another group in the sidebar, by page id (#75). */
  groupOf?: Record<string, string>;
  /** Group in focus: the last one used, or "all" (#77, #86). */
  focus?: string;
}

const PHONE = { w: 390, h: 844 };
const GAP = 170;

export interface LabFrame {
  id: string;
  kind: "page" | "module" | "component";
  name: string;
  route?: string;
  aliases?: string[];
  url: string;
  file: string;
  viewport: { w: number; h: number };
  position: { x: number; y: number };
  origin: "discovered" | "authored";
  dataMode: "fixtures" | "live" | "none";
  states?: string[];
  /** Data variant the frame runs on (fixtures/<variant>). */
  variant?: string;
  /** Set on extra copies of a page: the frame id it copies. */
  copyOf?: string;
  /** Clicks (CSS selectors) that bring the page into its state after load (pages.json "steps"). */
  steps?: string[];
  /** Group the frame belongs to (PLAN #74–87); unset when the project has no groups. "shared" = a component several
   *  groups use, with the groups in usedBy. */
  group?: string;
  usedBy?: string[];
  /** Route template page (#79): its known instances and the one shown (url). No instance yet → url "". */
  instances?: string[];
  instance?: string;
}

export interface GroupInfo { id: string; name: string; routes: string[]; files: string[]; virtual?: boolean }

/** Frames per group, each group its own block from (0,0): pages in a row, authored frames under them. The lab stacks the
 *  blocks for the «All» view itself. */
function layout(pages: PageDef[], authored: AuthoredFrameDef[], run: RunningProject, canvas: Canvas, dataDefault: string | null,
  pageGroup: (p: PageDef) => string | undefined, frameGroup: (f: AuthoredFrameDef) => { group?: string; usedBy?: string[] }): LabFrame[] {
  const out: LabFrame[] = [];
  const dataMode = dataDefault ? "fixtures" : "none";
  const xs = new Map<string, number>(), rowH = new Map<string, number>();
  const key = (g?: string) => g ?? "";
  for (const p of pages) {
    const vp = p.viewport ?? PHONE;
    const id = "page-" + p.id;
    const group = pageGroup(p);
    const tpl = isTemplate(p.route);
    const instances = tpl ? [...new Set([...(p.instances ?? []), ...(canvas.instances?.[p.id] ?? [])])] : undefined;
    // The page itself, then its copies (same route, other data variants) right after it.
    for (const c of [{ id, of: undefined as string | undefined, variant: canvas.frames[id]?.variant, instance: canvas.frames[id]?.instance }, ...canvas.copies.filter((c) => c.of === id)]) {
      const variant = dataDefault ? c.variant ?? dataDefault : undefined;
      const instance = tpl ? (instances!.includes(c.instance ?? "") ? c.instance : instances![0]) : undefined;
      const x = xs.get(key(group)) ?? 0;
      out.push({ id: c.id, kind: "page", name: p.name, route: p.route, aliases: p.aliases, url: tpl ? (instance ? withVariant(instance, variant) : "") : withVariant(p.route, variant), file: p.file ?? "",
        viewport: vp, position: { x, y: 0 }, origin: "discovered", dataMode, variant, copyOf: c.of, steps: p.steps?.length ? p.steps : undefined,
        group, instances, instance });
      xs.set(key(group), x + vp.w + GAP); rowH.set(key(group), Math.max(rowH.get(key(group)) ?? 0, vp.h));
    }
  }
  // Authored frames: one row under their group's pages, modules first.
  const ax = new Map<string, number>();
  for (const kind of ["module", "component"] as const) {
    for (const f of authored.filter((a) => a.kind === kind)) {
      const vp = f.viewport ?? { w: 390, h: 320 };
      const { group, usedBy } = frameGroup(f);
      const x = ax.get(key(group)) ?? 0;
      const y = rowH.has(key(group)) ? rowH.get(key(group))! + 200 : 0;
      out.push({ id: f.id, kind, name: f.name, url: run.frameUrl(f), file: f.source ?? f.file, viewport: vp, position: { x, y },
        origin: "authored", dataMode, variant: dataDefault ?? undefined, states: f.states, group, usedBy });
      ax.set(key(group), x + vp.w + GAP);
    }
  }
  return out;
}

export async function startLabServer(o: {
  project: ProjectInfo; adapter: FrameworkAdapter; run: RunningProject; data: Data; port: number; idleMinutes: number; onIdle: () => void; log: (s: string) => void;
  /** POST /api/shutdown (the MCP server switching projects). */
  onShutdown?: () => void;
  /** Start a fresh lab on the same project and ports with the code now on disk, then stop this one. */
  onRestart?: () => void;
  agents?: Agents;
  /** Open with this group in focus (`uilab open --group`, MCP open_project). */
  focus?: string;
}) {
  const { project, adapter, run, data } = o;
  const canvasFile = path.join(project.uilabDir, "canvas.json");
  const readCanvas = (): Canvas => {
    try { const c = JSON.parse(fs.readFileSync(canvasFile, "utf8")); return { ...c, frames: c.frames ?? {}, copies: c.copies ?? [], found: c.found ?? [], aliases: c.aliases ?? {} }; } catch { return { frames: {}, copies: [], found: [], aliases: {} }; }
  };
  const writeCanvas = (c: Canvas) => fs.writeFileSync(canvasFile, JSON.stringify(c, null, 2) + "\n");
  let frames: LabFrame[] = [];
  let pages: PageDef[] = [];
  let declared: PageDef[] = [];
  let groups: GroupDef[] = [];
  let templates: string[] = [];
  let ownership: ReturnType<typeof fileOwnership> | null = null;
  /** Files → groups, built on first use after each refresh (it reads the import graph). */
  const own = () => (ownership ??= fileOwnership(project, groups, pages.map((p) => ({ ...p, group: readCanvas().groupOf?.[p.id] ?? p.group }))));
  const pageGroupOf = (p: PageDef, canvas: Canvas) => (hasGroups(groups) ? groupOfPage(groups, { ...p, group: canvas.groupOf?.[p.id] ?? p.group }) : undefined);
  /** A link to a route the app doesn't have (docs links copied into content → 404) or to a file (an RSS feed) is no
   *  page. Hash routes are left to the app; an unreachable dev server counts as a page (no guessing). */
  const isPage = async (route: string, ms = 8000) => {
    // An element-id hash (`/docs/x#section`) asks the server about its path; hash routes (`#/x`, `#t=x`) are the app's.
    const h = route.indexOf("#");
    if (h >= 0 && !/^#[A-Za-z][\w:.-]*$/.test(route.slice(h))) return true;
    const path = h >= 0 ? route.slice(0, h) || "/" : route;
    if (!path.startsWith("/")) return true;
    const r = await fetch(run.url + path, { redirect: "manual", signal: AbortSignal.timeout(ms) }).catch(() => null);
    if (!r) return true;
    void r.body?.cancel();
    return r.status !== 404 && r.status !== 410 && (r.status >= 300 || /html/i.test(r.headers.get("content-type") ?? "html"));
  };
  const refresh = async () => {
    const [listed, authored] = await Promise.all([adapter.discoverPages(project), adapter.discoverFrames(project)]);
    const canvas = readCanvas();
    groups = readGroups(project);
    ownership = null;
    try { templates = adapter.routeTemplates?.(project) ?? []; } catch { templates = []; }
    declared = listed.map((p) => (canvas.aliases?.[p.id] ? { ...p, aliases: [...(p.aliases ?? []), ...canvas.aliases[p.id]] } : p));
    pages = [...declared, ...(canvas.found ?? []).filter((f) => !pageFor(declared, f.route) && !anchorOf(declared, f.route))];
    const ds = data.state();
    frames = layout(pages, authored, run, canvas, ds.enabled ? ds.default : null, (p) => pageGroupOf(p, canvas), (f) => {
      if (!hasGroups(groups)) return {};
      const used = own().usedBy((f.source ?? f.file).replace(/\\/g, "/"));
      return used.length === 1 ? { group: used[0] } : { group: SHARED, usedBy: used };
    });
  };
  await refresh();
  if (o.focus) { const c = readCanvas(); c.focus = o.focus; writeCanvas(c); }
  /** Groups as the lab shows them: the declared ones, then Other / Shared when something lands there. */
  const groupInfo = (): GroupInfo[] => {
    if (!hasGroups(groups)) return [];
    const out: GroupInfo[] = groups.map((g) => ({ id: g.id, name: g.name, routes: g.routes, files: g.files }));
    if (frames.some((f) => f.group === OTHER)) out.push({ id: OTHER, name: "Other", routes: [], files: [], virtual: true });
    if (frames.some((f) => f.group === SHARED)) out.push({ id: SHARED, name: "Shared", routes: [], files: [], virtual: true });
    return out;
  };
  const focusNow = () => {
    const ids = groupInfo().map((g) => g.id);
    if (!ids.length) return undefined;
    const f = readCanvas().focus;
    return f === "all" || (f && ids.includes(f)) ? f : ids[0];
  };

  // SSE clients double as the "someone has the lab open" signal for the idle shutdown.
  const clients = new Set<http.ServerResponse>();
  const broadcast = (event: string, data: unknown) => { for (const c of clients) c.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  let idleSince = Date.now();
  setInterval(() => {
    if (clients.size) idleSince = Date.now();
    else if (Date.now() - idleSince > o.idleMinutes * 60_000) o.onIdle();
  }, 15_000).unref();

  let debounce: NodeJS.Timeout | undefined;
  let dataDebounce: NodeJS.Timeout | undefined;
  const dataChanged = new Set<string>();
  /** Content of each fixture file as last seen (null: absent or a folder); first sight counts as known. */
  const fixtureSeen = new Map<string, string | null>();
  const fixtureHash = (f: string) => { try { return fs.statSync(f).isFile() ? createHash("sha1").update(fs.readFileSync(f)).digest("hex") : null; } catch { return null; } };
  const fixtureChanged = (f: string) => {
    const now = fixtureHash(f);
    if (now === null && fs.existsSync(f)) return false; // a folder event: its files report themselves
    const was = fixtureSeen.has(f) ? fixtureSeen.get(f) : undefined;
    fixtureSeen.set(f, now);
    return was === undefined ? true : was !== now;
  };
  // Known contents up front, so the first rewrite of an unchanged file is recognised too.
  const seed = (d: string) => { let es: fs.Dirent[] = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) seed(p); else fixtureSeen.set(p, fixtureHash(p)); } };
  seed(path.join(project.uilabDir, "fixtures"));
  fs.watch(project.uilabDir, { recursive: true }, (_e, f) => {
    const p = String(f ?? "").replace(/\\/g, "/");
    if (!p || /queue\.json|snapshots|flows\.json/.test(p)) return;
    if (p.startsWith("fixtures")) {
      // Fixture edits (agent writing a variant): tell the lab which variant changed → it reloads those frames.
      const v = p.split("/")[1];
      if (!v || v.startsWith("_") || v.endsWith(".new") || data.state().recording) return;
      // A rewrite with the same bytes (a tool re-saving every fixture) changes nothing: frames keep their state.
      if (!fixtureChanged(path.join(project.uilabDir, p))) return;
      dataChanged.add(v);
      clearTimeout(dataDebounce);
      dataDebounce = setTimeout(() => { broadcast("data", { ...data.state(), changed: [...dataChanged] }); dataChanged.clear(); }, 250);
      return;
    }
    clearTimeout(debounce);
    debounce = setTimeout(async () => { await refresh(); broadcast("frames", frames); broadcast("groups", { groups: groupInfo(), focus: focusNow() }); }, 150);
  });
  // ── Queue + agent (M3), any agent found on this machine (M7)
  const agents = o.agents ?? createAgents();
  void agents.ready.then((all) => {
    o.log(`agents: ${all.map((a) => `${a.name} ${a.ok ? a.version ?? "ok" : "✗"}`).join(" · ")}`);
    broadcast("agents", agentState());
    // Start on a first open (PLAN #134), with the agent that opened the lab.
    // Not before the app's dependencies are installed (a fresh clone): the lab restarts after Install and starts then.
    if (adapter.id !== "web" && run.app?.().state === "unconfigured") return;
    void queue.autoStart().catch((e) => o.log(`start: ${(e as Error).message}`));
  });
  const agentState = () => ({ list: agents.list(), preferred: agents.preferred() });
  const pick = (b: any): AgentPick => ({ agent: typeof b.agent === "string" ? b.agent : undefined, model: typeof b.model === "string" ? b.model : undefined });
  /** A drawing sent with a comment (PLAN #98): the marks' SVG over the frame + what each mark is. */
  const drawingOf = (b: any): DrawingIn | undefined => {
    const d = b?.drawing;
    if (!d || typeof d.svg !== "string" || !Array.isArray(d.marks) || typeof d.frameId !== "string") return undefined;
    return { frameId: d.frameId, w: Number(d.w) || 0, h: Number(d.h) || 0, svg: d.svg, marks: d.marks.filter((m: any) => m && typeof m.kind === "string") };
  };
  let queueT: NodeJS.Timeout | undefined;
  const queue = createQueue({ agents,
    project, devUrl: run.url, log: o.log,
    labUrl: () => `http://localhost:${o.port}`,
    frame: (id) => frames.find((f) => f.id === id),
    groups: () => {
      if (!hasGroups(groups)) return null;
      const o2 = own();
      return { list: groups, owners: o2.owners, usedBy: o2.usedBy, reachers: o2.reachers,
        frameGroup: (id: string) => frames.find((f) => f.id === id)?.group,
        pagesOf: (g: string) => frames.filter((f) => f.kind === "page" && f.group === g && !f.copyOf && f.url).map((f) => ({ id: f.id, name: f.name, file: f.file })) };
    },
    liveUrl: () => readDataConfig(project)?.live?.url,
    onChange: () => { clearTimeout(queueT); queueT = setTimeout(() => { broadcast("queue", queue.state()); queueSettled(); }, 120); },
    settle: run.settle?.bind(run), agentNotes: adapter.agentNotes, setupNotes: adapter.setupNotes, stateFrames: adapter.stateFrames,
    textSizes: () => tokens().text.map((t) => t.name),
  });
  // Design tokens for the editor (PLAN #50), re-read at most every few seconds (the theme may change under us).
  let tokCache: { at: number; t: Tokens } | null = null;
  const tokens = () => { if (!tokCache || Date.now() - tokCache.at > 5000) tokCache = { at: Date.now(), t: readTokens(project.root) }; return tokCache.t; };
  const framesChanged = async () => { await refresh(); broadcast("frames", frames); return frames; };
  // ── Ship to live: the project's own ship command, watched (docs/ship.md)
  const ship = createShip({ project, log: o.log, items: () => queue.state().items.map((i: Item) => ({ ...i, checkpoint: checkpointsOf(i)[0] })), onChange: () => broadcast("ship", ship.state()),
    // Which groups a ship touches (#80): the groups using each file it puts on live.
    groupsOf: (files) => {
      if (!hasGroups(groups)) return [];
      const ids = new Set<string>();
      for (const f of files) for (const g of own().usedBy(f)) ids.add(g);
      return groups.filter((g) => ids.has(g.id)).map((g) => g.name);
    } });
  void ship.status();
  // Accepting/reverting changes what is unshipped: re-check a little after queue activity settles.
  let shipT: NodeJS.Timeout | undefined;
  const queueSettled = () => { clearTimeout(shipT); shipT = setTimeout(() => void ship.status(), 1500); };

  // The server-side code this process runs; the lab UI is served live from disk and may be newer (version.ts).
  const code = codeVersion();
  const session = () => ({
    code, stale: codeVersion() !== code,
    project: { name: project.name, root: project.root.replace(/\\/g, "/"), adapter: adapter.id, app: project.app || undefined },
    pid: process.pid,
    devUrl: run.url,
    frames,
    groups: groupInfo(),
    focus: focusNow(),
    data: data.state(),
    queue: queue.state(),
    ship: ship.state(),
    agents: agentState(),
    app: run.app?.() ?? null,
  });


  const body = (req: http.IncomingMessage) => new Promise<any>((res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { res(JSON.parse(b || "{}")); } catch { res({}); } }); });
  const json = (res: http.ServerResponse, code: number, data: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };

  // eslint-disable-next-line prefer-const
  let ui: LabUi;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname.startsWith("/api/")) {
      try {
        if (url.pathname === "/api/health") return json(res, 200, { ok: true, clients: clients.size });
        if (url.pathname === "/api/session") { void queue.refreshMap(); return json(res, 200, session()); }
        if (url.pathname === "/api/frames") return json(res, 200, frames);
        if (url.pathname === "/api/tokens") return json(res, 200, tokens());
        if (url.pathname === "/api/version") return json(res, 200, { code, stale: codeVersion() !== code, pid: process.pid });
        if (url.pathname === "/api/restart" && req.method === "POST") {
          if (!o.onRestart) return json(res, 409, { error: "this lab can't restart itself" });
          json(res, 200, { ok: true }); setTimeout(() => o.onRestart!(), 100); return;
        }
        if (url.pathname === "/api/agents") return json(res, 200, agentState());
        if (url.pathname === "/api/shutdown" && req.method === "POST") { json(res, 200, { ok: true }); setTimeout(() => (o.onShutdown ?? o.onIdle)(), 100); return; }
        if (url.pathname === "/api/flows" && req.method === "GET") return json(res, 200, readFlows(project));
        if (url.pathname === "/api/flows" && req.method === "POST") {
          const b = await body(req);
          if (!b.from || !b.src || !b.to) return json(res, 400, { error: "from, src, to required" });
          const flows = addFlow(project, { from: b.from, src: b.src, label: b.label, to: b.to });
          broadcast("flows", flows);
          return json(res, 200, flows);
        }
        // ── Frame data (#22–25)
        if (url.pathname === "/api/data" && req.method === "GET") return json(res, 200, data.state());
        if (url.pathname === "/api/data/record" && req.method === "POST") {
          const b = await body(req);
          try { return json(res, 200, await data.record(Number(b.seconds ?? 12))); } catch (e) { return json(res, 409, { error: String((e as Error).message ?? e) }); }
        }
        if (url.pathname === "/api/data/record/stop" && req.method === "POST") { data.finish(); return json(res, 200, data.state()); }
        if (url.pathname === "/api/data/record-one" && req.method === "POST") {
          const b = await body(req);
          try { return json(res, 200, await data.recordOne(String(b.path ?? ""), b.method, b.body)); } catch (e) { return json(res, 409, { error: String((e as Error).message ?? e) }); }
        }
        // ── Canvas: variant per frame, page copies
        if (url.pathname === "/api/canvas" && req.method === "GET") return json(res, 200, readCanvas());
        // A frame reported a nav target (tab, link) that no page frame shows: add it as a page (PLAN #9, #34). With groups
        // it only joins the reporting frame's own group (#78); an instance of a route template joins that template (#79).
        if (url.pathname === "/api/pages/found" && req.method === "POST") {
          const b = await body(req);
          const to = String(b.to ?? "").trim();
          if (!to || to.length > 200 || /^https?:/.test(to)) return json(res, 400, { error: "to: a route or nav name" });
          if (anchorOf(pages, to)) return json(res, 200, frames);
          const known = pageFor(pages, to) ?? pageFor(pages, routeFor(pages, to));
          if (known) {
            // A template page: remember the concrete route for its instance switcher.
            const r = routeFor(pages, to);
            if (isTemplate(known.route) && !isTemplate(r) && !(known.instances ?? []).includes(r)) {
              const c = readCanvas();
              const list = c.instances?.[known.id] ?? [];
              if (!list.includes(r) && list.length < 200) { c.instances = { ...c.instances, [known.id]: [...list, r] }; writeCanvas(c); return json(res, 200, await framesChanged()); }
            }
            return json(res, 200, frames);
          }
          const route = routeFor(pages, to);
          if (!(await isPage(route))) return json(res, 200, frames);
          const from = frames.find((f) => f.id === b.from);
          if (hasGroups(groups) && from?.group && from.group !== SHARED && groupOfRoute(groups, route) !== from.group) return json(res, 200, frames);
          const c = readCanvas();
          const tpl = templates.find((t) => matchesTemplate(t, route));
          if (tpl) {
            const id = "found-" + (tpl.replace(/^[/#]+/, "").replace(/\W+/g, "-").replace(/^-|-$/g, "") || "index");
            const prev = c.found?.find((p) => p.id === id);
            const instances = [...new Set([...(prev?.instances ?? []), route])].slice(0, 200);
            const name = tpl.replace(/^\/+/, "").replace(/\[\.*([^\]]+)\]/g, ":$1") || "/";
            c.found = [...(c.found ?? []).filter((p) => p.id !== id), { id, name, route: tpl, instances, viewport: pages[0]?.viewport ?? PHONE }];
            writeCanvas(c);
            o.log(`page found at runtime: ${route} → template ${tpl}`);
            return json(res, 200, await framesChanged());
          }
          const id = "found-" + (to.replace(/^[/#]+/, "").replace(/\W+/g, "-").replace(/^-|-$/g, "") || "index");
          const name = String(b.name ?? "").trim().slice(0, 40) || to.replace(/^[/#]+/, "") || "/";
          c.found = [...(c.found ?? []).filter((p) => p.id !== id), { id, name, route, aliases: route === to ? undefined : [to], viewport: pages[0]?.viewport ?? PHONE }];
          writeCanvas(c);
          o.log(`page found at runtime: ${name} ${route}`);
          return json(res, 200, await framesChanged());
        }
        // ── Groups (PLAN #74–87): focus, rename, merge, move a screen.
        if (url.pathname === "/api/focus" && req.method === "POST") {
          const b = await body(req);
          const g = String(b.group ?? "");
          if (g !== "all" && !groupInfo().some((x) => x.id === g)) return json(res, 400, { error: `no group ${g}; groups: ${groupInfo().map((x) => x.id).join(", ") || "none"}` });
          const c = readCanvas(); c.focus = g; writeCanvas(c);
          broadcast("focus", { focus: g });
          return json(res, 200, { focus: g });
        }
        if (url.pathname === "/api/groups/rename" && req.method === "POST") {
          const b = await body(req);
          try { renameGroup(project, String(b.id), String(b.name ?? "")); } catch (e) { return json(res, 400, { error: String((e as Error).message) }); }
          await framesChanged(); broadcast("groups", { groups: groupInfo(), focus: focusNow() });
          return json(res, 200, { groups: groupInfo() });
        }
        if (url.pathname === "/api/groups/merge" && req.method === "POST") {
          const b = await body(req);
          try { mergeGroups(project, String(b.from), String(b.into)); } catch (e) { return json(res, 400, { error: String((e as Error).message) }); }
          const c = readCanvas();
          if (c.groupOf) for (const k of Object.keys(c.groupOf)) if (c.groupOf[k] === b.from) c.groupOf[k] = String(b.into);
          if (c.focus === b.from) c.focus = String(b.into);
          writeCanvas(c);
          await framesChanged(); broadcast("groups", { groups: groupInfo(), focus: focusNow() });
          return json(res, 200, { groups: groupInfo(), frames });
        }
        if (url.pathname === "/api/groups/move" && req.method === "POST") {
          const b = await body(req);
          const f = frames.find((x) => x.id === b.frame && x.kind === "page");
          const page = f?.route ? pages.find((p) => "page-" + p.id === (f.copyOf ?? f.id)) : undefined;
          const g = String(b.group ?? "");
          if (!page || (g !== OTHER && !groups.some((x) => x.id === g))) return json(res, 400, { error: "frame: a page frame, group: a group id" });
          const c = readCanvas();
          c.groupOf = { ...c.groupOf, [page.id]: g };
          writeCanvas(c);
          await framesChanged(); broadcast("groups", { groups: groupInfo(), focus: focusNow() });
          return json(res, 200, frames);
        }
        // Route template frame: which instance it shows (#79).
        if (url.pathname === "/api/canvas/instance" && req.method === "POST") {
          const b = await body(req);
          const f = frames.find((x) => x.id === b.id && x.kind === "page");
          if (!f?.instances?.includes(String(b.route))) return json(res, 400, { error: "id: a template page frame, route: one of its instances" });
          const c = readCanvas();
          const copy = c.copies.find((x) => x.id === b.id);
          if (copy) copy.instance = String(b.route); else c.frames[f.id] = { ...c.frames[f.id], instance: String(b.route) };
          writeCanvas(c);
          return json(res, 200, await framesChanged());
        }
        // A page frame booted with another tab selected than its route says (the app renamed the route): that tab key
        // is this page, not a new one. Never takes a name another declared page already answers to.
        if (url.pathname === "/api/pages/alias" && req.method === "POST") {
          const b = await body(req);
          const key = String(b.alias ?? "").trim();
          const f = frames.find((x) => x.id === b.frame && x.kind === "page");
          const page = f?.route ? pageFor(declared, f.route) : undefined;
          if (!page || !key || key.length > 200 || /^https?:/.test(key)) return json(res, 400, { error: "frame: a page frame, alias: a tab key" });
          if (pageFor(declared, key)) return json(res, 200, frames);
          const c = readCanvas();
          const route = routeFor(declared, key);
          c.aliases = { ...c.aliases, [page.id]: [...new Set([...(c.aliases?.[page.id] ?? []), key, route])] };
          c.found = (c.found ?? []).filter((p) => normRoute(p.route) !== normRoute(route) && !p.aliases?.includes(key));
          writeCanvas(c);
          o.log(`page ${page.name} also answers to ${key}`);
          return json(res, 200, await framesChanged());
        }
        if (url.pathname === "/api/canvas/variant" && req.method === "POST") {
          const b = await body(req);
          const c = readCanvas();
          const copy = c.copies.find((x) => x.id === b.id);
          if (copy) copy.variant = b.variant; else if (frames.some((f) => f.id === b.id && f.kind === "page")) c.frames[b.id] = { ...c.frames[b.id], variant: b.variant };
          else return json(res, 404, { error: "no such page frame" });
          writeCanvas(c);
          return json(res, 200, await framesChanged());
        }
        if (url.pathname === "/api/canvas/copy" && req.method === "POST") {
          const b = await body(req);
          const orig = frames.find((f) => f.id === b.of && f.kind === "page");
          if (!orig) return json(res, 404, { error: "no such page frame" });
          const base = orig.copyOf ?? orig.id;
          const c = readCanvas();
          let n = 2;
          while (c.copies.some((x) => x.id === `${base}~${n}`)) n++;
          const id = `${base}~${n}`;
          c.copies.push({ id, of: base, variant: b.variant ?? orig.variant });
          writeCanvas(c);
          return json(res, 200, { id, frames: await framesChanged() });
        }
        if (url.pathname === "/api/canvas/copy" && req.method === "DELETE") {
          const c = readCanvas();
          c.copies = c.copies.filter((x) => x.id !== url.searchParams.get("id"));
          writeCanvas(c);
          return json(res, 200, await framesChanged());
        }
        // ── Queue
        const qm = url.pathname.match(/^\/api\/queue(?:\/([^/]+))?(?:\/([a-z]+))?$/);
        if (qm) {
          const [, id, action] = qm;
          const b = req.method === "GET" || req.method === "DELETE" ? {} : await body(req);
          const ok = () => json(res, 200, queue.state());
          try {
            if (!id && req.method === "GET") return ok();
            if (!id && req.method === "POST") {
              // No anchor = a general comment about the whole project (PLAN #47).
              if ((b.anchor && (!b.anchor.frameId || !b.anchor.src)) || !String(b.text ?? "").trim()) return json(res, 400, { error: "text required; anchor {frameId, src, …} optional" });
              // A general comment is about the focused group unless the user said «Whole project» (#83).
              const g = !b.anchor && typeof b.group === "string" && groupInfo().some((x) => x.id === b.group && !x.virtual) ? b.group : undefined;
              return json(res, 200, queue.add(b.anchor, b.text, !!b.send, pick(b), g, drawingOf(b)));
            }
            if (id === "send") { queue.sendItems(b.ids ?? [], pick(b)); return ok(); }
            if (id === "edits" && req.method === "POST") {
              if (!Array.isArray(b.edits) || !b.edits.length || b.edits.some((e: any) => !e?.anchor?.frameId || !e.anchor.src)) return json(res, 400, { error: "edits [{anchor, scope, changes, …}] required" });
              return json(res, 200, queue.addEdits(b.edits, pick(b), { text: typeof b.text === "string" ? b.text : undefined, send: b.send !== false, drawing: drawingOf(b) }));
            }
            // «Ask agent» for Options on one element (PLAN #97).
            if (id === "options" && req.method === "POST") {
              if (!b.anchor?.frameId || !b.anchor.src || !String(b.text ?? "").trim()) return json(res, 400, { error: "anchor {frameId, src, …} and text required" });
              const e = b.element && typeof b.element === "object" ? { className: typeof b.element.className === "string" ? b.element.className.slice(0, 2000) : undefined, styles: b.element.styles, text: typeof b.element.text === "string" ? b.element.text.slice(0, 200) : undefined } : undefined;
              return json(res, 200, queue.addOptions(b.anchor, String(b.text).slice(0, 500), e, pick(b)));
            }
            if (id === "clear") { queue.clear(); return ok(); }
            if (id === "retry") { queue.retry(); return ok(); }
            if (id && !action && req.method === "PATCH") { queue.edit(id, String(b.text ?? "")); return ok(); }
            if (id && !action && req.method === "DELETE") { queue.remove(id); return ok(); }
            if (id && action === "diff") { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); return res.end(await queue.diff(id, url.searchParams.get("c") ?? undefined)); }
            if (id && req.method === "POST") {
              if (action === "unsend") queue.unsend(id);
              else if (action === "accept") queue.accept(id);
              else if (action === "reopen") queue.reopen(id, b.note);
              else if (action === "answer") queue.answer(id, String(b.answer ?? ""));
              else if (action === "revert") await queue.revert(id);
              else if (action === "stop") queue.stop(id);
              else return json(res, 404, { error: "no such action" });
              return ok();
            }
          } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
          return json(res, 404, { error: "no such endpoint" });
        }
        // ── The project's own process, for projects the lab runs itself (adapter-web): state, Install (on click), Restart.
        if (url.pathname === "/api/app" && req.method === "GET") return json(res, 200, run.app?.() ?? null);
        if (url.pathname === "/api/app/install" && req.method === "POST") {
          if (!run.install) return json(res, 409, { error: "this project's adapter doesn't install anything" });
          void run.install().catch((e) => o.log(`install: ${(e as Error).message}`));
          return json(res, 200, run.app?.() ?? null);
        }
        if (url.pathname === "/api/app/restart" && req.method === "POST") {
          if (!run.restart) return json(res, 409, { error: "this project's dev server restarts by itself" });
          void run.restart().catch((e) => o.log(`restart: ${(e as Error).message}`));
          return json(res, 200, run.app?.() ?? null);
        }
        // ── «Init git» (PLAN #68): preview of the first commit, then the init itself — only on the user's press.
        if (url.pathname === "/api/project/git" && req.method === "GET") return json(res, 200, await previewInit(project.root));
        if (url.pathname === "/api/project/git" && req.method === "POST") {
          try { await queue.initGit(); o.log("git: initialised the project with a first commit"); return json(res, 200, queue.state()); }
          catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
        }
        if (url.pathname === "/api/ship" && req.method === "GET") return json(res, 200, ship.state());
        if (url.pathname === "/api/ship/status" && req.method === "POST") { await ship.status(); return json(res, 200, ship.state()); }
        if (url.pathname === "/api/ship" && req.method === "POST") {
          try { ship.start(); return json(res, 200, ship.state()); } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
        }
        if (url.pathname === "/api/ship/setup" && req.method === "POST") {
          const b = await body(req);
          try { const i = queue.projectTask("ship-setup", pick(b)); return json(res, 200, { item: i.id, n: i.n }); } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
        }
        // Set up / Rescan: re-read pages/frames now, and hand the agent the job of mapping what discovery can't see.
        const pm = url.pathname.match(/^\/api\/project\/(setup|rescan)$/);
        if (pm && req.method === "POST") {
          const b = await body(req);
          await framesChanged();
          try { const i = queue.projectTask(pm[1] as "start" | "setup" | "rescan", pick(b)); return json(res, 200, { item: i.id, n: i.n }); } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
        }
        if (url.pathname === "/api/ship/stop" && req.method === "POST") { ship.stop(); return json(res, 200, ship.state()); }
        // Agent self-check: headless after-screenshot + console errors of the task's frame.
        if (url.pathname === "/api/agent/check" && req.method === "POST") {
          const b = await body(req);
          try { return json(res, 200, await queue.check(String(b.id), b.src, b.frame)); } catch (e) { return json(res, 409, { error: String((e as Error)?.message ?? e) }); }
        }
        const sm = url.pathname.match(/^\/api\/shots\/([\w-]+)\/(?:(r\d+)\/)?([\w.-]+\.png)$/);
        if (sm) {
          const p = path.join(queue.shotsDir, sm[1], sm[2] ?? "", sm[3]);
          if (!fs.existsSync(p)) return json(res, 404, { error: "no such shot" });
          res.writeHead(200, { "content-type": "image/png", "cache-control": "no-cache" });
          return fs.createReadStream(p).pipe(res);
        }
        if (url.pathname === "/api/events") {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          res.write(`event: hello\ndata: {}\n\n`);
          clients.add(res);
          const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
          req.on("close", () => { clearInterval(ping); clients.delete(res); idleSince = Date.now(); });
          return;
        }
        return json(res, 404, { error: "no such endpoint" });
      } catch (e) {
        return json(res, 500, { error: String(e) });
      }
    }
    ui.handle(req, res);
  });
  // The lab UI: a built bundle (rebuilt at start when its sources changed), or from source with UILAB_DEV=1 (labui.ts).
  ui = await labUi(server, o.log);
  await new Promise<void>((r, j) => { server.once("error", j); server.listen(o.port, "localhost", () => r()); });
  // Pages found by older labs that aren't pages (404 docs links, a feed file) leave the canvas once, in the background.
  void (async () => {
    const found = readCanvas().found ?? [];
    const gone: string[] = [];
    for (const f of found) if (!f.instances && !(await isPage(f.route, 30_000))) gone.push(f.id);
    if (!gone.length) return;
    const c = readCanvas(); c.found = (c.found ?? []).filter((f) => !gone.includes(f.id)); writeCanvas(c);
    o.log(`not pages, dropped: ${gone.join(", ")}`);
    await framesChanged();
  })();
  return {
    url: `http://localhost:${o.port}`,
    /** Data state changed (recording started/finished): frames must reload. */
    dataEvent: (reload: boolean) => broadcast("data", { ...data.state(), reload }),
    /** The project rebuilt (no HMR, PLAN #70): after a change the frames are out of date (#118); after a (re)start
     *  they load at once, keeping their state (#73). */
    reloadEvent: (why: "boot" | "change" = "change") => broadcast("reload", { at: Date.now(), why }),
    appEvent: () => broadcast("app", run.app?.() ?? null),
    async close() { for (const c of clients) c.end(); server.close(); await Promise.allSettled([ui.close(), closeShots()]); },
  };
}

const normRoute = (u: string) => {
  let s = u.replace(/^https?:\/\/[^/]+/, "");
  if (s.startsWith("#")) s = "/" + s;
  s = s.replace(/\/#\/?$/, "/").replace(/(.)\/+$/, "$1");
  return s || "/";
};
/** `/posts/x#lists` where `/posts/x` is a known page and `#lists` looks like an element id: an anchor inside that
 *  page, not a page of its own — unless the project routes by such hashes itself (a declared route like `/#about`). */
function anchorOf(pages: PageDef[], to: string) {
  const i = to.indexOf("#");
  if (i < 0 || !/^#[A-Za-z][\w:.-]*$/.test(to.slice(i))) return undefined;
  if (pages.some((p) => /#[A-Za-z]/.test(p.route))) return undefined;
  return pageFor(pages, to.slice(0, i) || "/");
}
/** The page a route or nav name (e.g. env.go('home') → "home") belongs to. */
function pageFor(pages: PageDef[], to: string) {
  const n = normRoute(to);
  return pages.find((p) => normRoute(p.route) === n || p.aliases?.some((a) => a === to || normRoute(a) === n))
    ?? (to.startsWith("/") || to.startsWith("#") ? pages.find((p) => isTemplate(p.route) && matchesTemplate(p.route, to)) : undefined);
}
/** Route for a bare nav name, shaped like the known pages' routes ("remote" ↔ "/#/remote" ⇒ "home" → "/#/home"). */
function routeFor(pages: PageDef[], to: string) {
  if (to.startsWith("/") || to.startsWith("#")) return normRoute(to);
  for (const p of pages) {
    const name = p.aliases?.find((a) => /^[\w-]+$/.test(a) && p.route.includes(a));
    if (name) return p.route.replace(name, to);
  }
  return "/" + to;
}
