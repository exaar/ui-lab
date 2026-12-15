// The lab's project comes from the lab server (`uilab open <path>`).
import type { AgentPick, AgentsState, AppState, DataState, FrameDef, GroupInfo, InitPreview, LearnedFlow, QueueState, Session, ShipState } from "./types";
import { isTemplateRoute, templateMatch } from "./routes";

export async function loadSession(): Promise<Session> {
  const r = await fetch("/api/session");
  if (!r.ok || !r.headers.get("content-type")?.includes("json")) throw new Error(`lab server answered ${r.status}`);
  return (await r.json()) as Session;
}

export async function loadFlows(): Promise<LearnedFlow[]> {
  try { const r = await fetch("/api/flows"); return r.ok ? await r.json() : []; } catch { return []; }
}

export function postFlow(f: LearnedFlow) {
  void fetch("/api/flows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f) }).catch(() => {});
}

/** Server push: frames added/changed in .uilab, flows learned elsewhere. Keeps the lab "open" for idle shutdown. */
export function subscribe(on: { frames(f: FrameDef[]): void; flows(f: LearnedFlow[]): void; data(d: DataState): void; queue(q: QueueState): void; ship(s: ShipState): void; agents(a: AgentsState): void; app(a: AppState | null): void; reload(why: "boot" | "change"): void;
  focus(g: string): void; groups(g: { groups: GroupInfo[]; focus?: string }): void }) {
  const es = new EventSource("/api/events");
  es.addEventListener("focus", (e) => on.focus(JSON.parse((e as MessageEvent).data).focus));
  es.addEventListener("groups", (e) => on.groups(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("app", (e) => on.app(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("reload", (e) => on.reload(JSON.parse((e as MessageEvent).data).why ?? "change"));
  es.addEventListener("agents", (e) => on.agents(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("ship", (e) => on.ship(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("queue", (e) => on.queue(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("data", (e) => on.data(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("frames", (e) => on.frames(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("flows", (e) => on.flows(JSON.parse((e as MessageEvent).data)));
  return () => es.close();
}

const norm = (u: string) => {
  let s = u.replace(/^https?:\/\/[^/]+/, "");
  if (s.startsWith("#")) s = "/" + s;
  s = s.replace(/\/#\/?$/, "/").replace(/(.)\/+$/, "$1");
  return s || "/";
};

/** Which frame shows the page a navigation leads to (a copy on the same data variant wins). */
export function frameForRoute(to: string, frames: FrameDef[], variant?: string): FrameDef | undefined {
  const n = norm(to);
  const hits = frames.filter((f) => f.route && norm(f.route) === n);
  // A route template (/project/[slug]) shows every instance in one frame (PLAN #79).
  const tpl = hits.length || !(to.startsWith("/") || to.startsWith("#")) || isTemplateRoute(to) ? [] : frames.filter((f) => f.route && isTemplateRoute(f.route) && templateMatch(f.route, to));
  const alias = hits.length ? hits : tpl.length ? tpl : frames.filter((f) => f.aliases?.some((a) => a === to || norm(a) === n));
  return alias.find((f) => f.variant === variant) ?? alias.find((f) => !f.copyOf) ?? alias[0];
}

// ── Frame data API (lab server)
const post = async (url: string, body: unknown, method = "POST") => {
  const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
};
/** A message to one frame's bridge (the visual editor talks to the selected frame from outside its node). */
export function postToFrame(frameId: string, m: Record<string, unknown>) {
  document.querySelector<HTMLIFrameElement>(`iframe[data-frame-id="${CSS.escape(frameId)}"]`)?.contentWindow?.postMessage({ uilab: 1, ...m }, "*");
}
export async function loadTokens(): Promise<import("./types").Tokens | null> {
  try { const r = await fetch("/api/tokens"); return r.ok ? await r.json() : null; } catch { return null; }
}
/** Queue on the lab server (M3). Every call answers with the whole queue state. */
export async function queueCall(p: string, body?: unknown, method = "POST") {
  const r = await fetch(`/api/queue${p}`, { method, headers: { "content-type": "application/json" }, body: body === undefined || method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export const api = {
  setVariant: (id: string, variant: string) => post("/api/canvas/variant", { id, variant }) as Promise<FrameDef[]>,
  copyFrame: (of: string, variant?: string) => post("/api/canvas/copy", { of, variant }) as Promise<{ id: string; frames: FrameDef[] }>,
  removeCopy: (id: string) => post(`/api/canvas/copy?id=${encodeURIComponent(id)}`, null, "DELETE") as Promise<FrameDef[]>,
  record: (seconds = 12) => post("/api/data/record", { seconds }) as Promise<DataState>,
  recordOne: (m: { path: string; method?: string; body?: string }) => post("/api/data/record-one", m) as Promise<DataState>,
  pageAlias: (frame: string, alias: string) => post("/api/pages/alias", { frame, alias }) as Promise<FrameDef[]>,
  /** Groups (PLAN #75): rename, merge into another, move a screen; the instance a template frame shows (#79). */
  renameGroup: (id: string, name: string) => post("/api/groups/rename", { id, name }) as Promise<{ groups: GroupInfo[] }>,
  mergeGroup: (from: string, into: string) => post("/api/groups/merge", { from, into }) as Promise<{ groups: GroupInfo[]; frames: FrameDef[] }>,
  moveToGroup: (frame: string, group: string) => post("/api/groups/move", { frame, group }) as Promise<FrameDef[]>,
  setInstance: (id: string, route: string) => post("/api/canvas/instance", { id, route }) as Promise<FrameDef[]>,
  ship: () => post("/api/ship", {}) as Promise<ShipState>,
  shipStatus: () => post("/api/ship/status", {}) as Promise<ShipState>,
  shipStop: () => post("/api/ship/stop", {}) as Promise<ShipState>,
  shipSetup: (pick: AgentPick) => post("/api/ship/setup", pick) as Promise<{ item: string; n: number }>,
  /** Project tasks: first set-up of a project (PLAN #63) or a rescan of its map (#57). */
  projectTask: (kind: "start" | "setup" | "rescan", pick: AgentPick) => post(`/api/project/${kind}`, pick) as Promise<{ item: string; n: number }>,
  /** The project's own app (dev server or build+server): Install runs its install command, only on the user's press;
   *  Restart stops and starts it again, without an agent. */
  appInstall: () => post("/api/app/install", {}) as Promise<AppState | null>,
  appRestart: () => post("/api/app/restart", {}) as Promise<AppState | null>,
  /** «Init git» (PLAN #68): what the first commit would hold, then the init itself. */
  gitPreview: async () => (await fetch("/api/project/git")).json() as Promise<InitPreview>,
  gitInit: () => post("/api/project/git", {}) as Promise<QueueState>,
};

/** An element without a source stamp (any web project): its id is "dom:<css selector>". */
/** Restart the whole lab (server, the project's dev server, the bridge) without an agent: the project and the queue stay
 *  as they are. Resolves when the new lab answers, then reloads this tab. */
export async function restartLab(): Promise<void> {
  const before = (await (await fetch("/api/version")).json()).pid;
  // A lab from before /api/restart existed can't restart itself: the agent's open_project does it.
  if (!(await fetch("/api/restart", { method: "POST" })).ok) throw new Error("This lab is too old to restart itself: ask your agent to open the project in UI Lab again.");
  for (let k = 0; k < 240; k++) {
    await new Promise((r) => setTimeout(r, 500));
    const v = await fetch("/api/version").then((r) => r.json()).catch(() => null);
    if (v?.pid && v.pid !== before) { location.reload(); return; }
  }
  throw new Error("the new lab didn't come up; see uilab-<port>.log in the temp folder");
}

export const isDomSrc = (id: string) => id.startsWith("dom:");

export const sameRoute = (a: string, b: string) => norm(a) === norm(b);

/** "src/x.tsx:12:5::Home" or "…#variant" → "src/x.tsx:12:5" (instance/variant suffixes are lab-internal). */
export const srcLoc = (id: string) => (isDomSrc(id) ? id.split("::")[0] : id.split("::")[0].split("#")[0]);
