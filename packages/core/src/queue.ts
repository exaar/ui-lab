// Comment queue + agent loop (PLAN #11, #12, #26–31).
//
// Send → a standalone session of the picked agent (a Runner, agents.ts), one per Send. Its tasks run strictly one at a
// time through resume. Per task: snapshot the working tree → agent edits → scope check → lab checks (typecheck/tests)
// → after-screenshot → one git commit `uilab #N: …` (never pushed).
import fs from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ProjectInfo } from "./adapter.ts";
import { createGit, initRepo, type Snapshot } from "./git.ts";
import { shoot, type ShotTarget } from "./shots.ts";
import { killTree, runShell } from "./platform.ts";
import type { Agents } from "./agents.ts";
import { applyDirect, describeEdits, type EditSpec } from "./edit.ts";
import { OTHER, SHARED, glob, type GroupDef } from "./groups.ts";

export type Status = "draft" | "sent" | "in_progress" | "needs_answer" | "done" | "accepted" | "reopened" | "failed";
export interface Anchor {
  frameId: string; src: string; label: string; tag: string; domPath: string; text?: string;
  host?: string; chain?: { src: string; label: string; tag: string; host?: string }[]; level?: number;
  /** Elements without a source stamp (PLAN #69): src is "dom:<css selector>"; their HTML and, when the bridge saw it,
   *  the script line that inserted them ("<url>:<line>:<col>"). */
  html?: string; site?: string;
}
export interface Item {
  id: string; n: number; anchor: Anchor; text: string; status: Status;
  createdAt: number; sentAt?: number; startedAt?: number; finishedAt?: number;
  batch?: string; checkpoint?: string; revertedBy?: string; diff?: { path: string; add: number; del: number }[];
  log: string[]; agentSummary?: string; note?: string; question?: string; answer?: string; error?: string;
  /** A question's answers to pick from (PLAN #136): the agent's pick first; free text stays possible. */
  choices?: Choice[];
  /** What the agent would do next (PLAN #135): cards under a finished task; a click queues one. */
  next?: NextTask[];
  shots?: { before?: string; beforeFrame?: string; after?: string; afterFrame?: string };
  checks?: { name: string; ok: boolean; out: string }[];
  /** Where the element is after the edit (agent-reported), for the after-screenshot. */
  newHost?: string;
  /** What the current round was asked to do: the comment, a reopen note or an answer. */
  request?: string; requestKind?: RoundKind; agent?: string; model?: string;
  /** How the current round ended (status moves on afterwards: answered, reopened, accepted). */
  outcome?: Status;
  /** Finished earlier rounds, oldest first. Nothing of a round is ever overwritten by the next one. */
  rounds?: Round[];
  /** Project-level task, not anchored to an element; or "options" (an element's looks, no edits). */
  kind?: ItemKind;
  /** Manual edits from the visual editor (PLAN #48–53): a batch applied as one item. */
  edits?: EditSpec[];
  /** This round: what the editor wrote directly / what's left for the agent. */
  direct?: string[]; editRest?: EditSpec[];
  /** Group the comment belongs to (PLAN #76, #83): its files plus shared ones are the agent's scope. Unset: whole project. */
  group?: string;
  /** Other groups this round's edit of shared files changes, with their screens after it (#76). */
  affects?: Affect[];
  /** The user's own words that came with editor edits (PLAN #103); the edits' description is in `text` too. */
  comment?: string;
  /** A drawing on the screen (PLAN #98): what each mark is / points at, and the screenshot with the marks drawn on. */
  drawing?: { marks: DrawingMark[]; shot?: string };
  /** «Ask agent» for Options (PLAN #97): the element as the user saw it, and the looks the agent proposed. */
  element?: { className?: string; styles?: Record<string, string>; text?: string };
  options?: AgentOption[];
}
export interface DrawingMark { kind: "pen" | "arrow" | "box" | "text"; text?: string; from?: string; to?: string }
export interface DrawingIn { frameId: string; w: number; h: number; svg: string; marks: DrawingMark[] }
export interface AgentOption { name: string; why?: string; changes: { label: string; css: Record<string, string>; tw?: string }[] }
export interface Affect { group: string; name: string; files: string[]; shots: { frameId: string; name: string; url?: string }[] }
export type RoundKind = "comment" | "reopen" | "answer";
export interface Choice { label: string; description?: string }
export interface NextTask { title: string; line?: string; frame?: string; src?: string; task?: "setup" | "rescan"; pic?: string }
/** The agent's choices / next tasks, kept to what the lab shows. */
export function cleanChoices(raw: unknown): Choice[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.slice(0, 4).map((c: any) => (typeof c === "string" ? { label: c } : c)).filter((c: any) => c && typeof c.label === "string" && c.label.trim())
    .map((c: any) => ({ label: c.label.trim().slice(0, 80), description: typeof c.description === "string" ? c.description.trim().slice(0, 300) || undefined : undefined }));
  return out.length ? out : undefined;
}
export function cleanNext(raw: unknown): NextTask[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const s = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
  const out = raw.slice(0, 3).filter((t: any) => t && s(t.title, 60)).map((t: any): NextTask => ({
    title: s(t.title, 60)!, line: s(t.line, 200), frame: s(t.frame, 120), src: s(t.src, 300),
    task: t.task === "setup" || t.task === "rescan" ? t.task : undefined,
  }));
  return out.length ? out : undefined;
}
/** "start": get a project the lab never saw running and looking real, fast (PLAN #134). "setup": the full map of its
 *  screens, dialogs, data, checks and ship (PLAN #63; offered as a next task now). "rescan": bring .uilab (pages, frames, data) in line
 *  with the code. "ship-setup": write the project's ship command. */
export type ProjectTask = "start" | "setup" | "rescan" | "ship-setup";
/** Item kinds: project tasks, plus «Ask agent» for Options on an element (PLAN #97: proposes looks, edits nothing). */
export type ItemKind = ProjectTask | "options";
const PROJECT_TASKS: Record<ProjectTask, { label: string; text: string }> = {
  start: { label: "Project · Start", text: "Get this project running in UI Lab, looking like the real thing." },
  setup: { label: "Project · Set up", text: "Set up this project in UI Lab: map its screens, dialogs and data, its checks and rules, and how it ships." },
  rescan: { label: "Project · Rescan", text: "Rescan the project: bring the lab's map (pages, frames, data) in line with the code as it is now." },
  "ship-setup": { label: "Project · Ship to live", text: "Set up «Ship to live» for this project: write its ship command so the lab's Ship button can put accepted changes on live." },
};
/** Anchor of a general comment (PLAN #47) and of project tasks: the whole project, no element. */
export const PROJECT_ANCHOR: Anchor = { frameId: "project", src: "project", label: "Whole project", tag: "project", domPath: "" };
const isProject = (a: Anchor) => a.frameId === PROJECT_ANCHOR.frameId;
/** Which agent and model a Send uses (PLAN #59); empty = the preferred agent / the agent's own default model. */
export interface AgentPick { agent?: string; model?: string }
/** One pass of the agent over an item, archived when the next pass starts (history never loses anything). */
export interface Round {
  k: number; kind: RoundKind; request: string; agent?: string; model?: string; outcome: Status;
  startedAt?: number; finishedAt?: number; log: string[]; summary?: string; error?: string; question?: string;
  checkpoint?: string; revertedBy?: string; diff?: Item["diff"]; checks?: Item["checks"];
  /** Screenshot URLs of this round (files live in snapshots/<item>/r<k>/). */
  shots?: Item["shots"];
  affects?: Affect[];
}
/** Every checkpoint an item ever made that is still in effect, newest first. */
export const checkpointsOf = (i: Item) =>
  [i.revertedBy ? undefined : i.checkpoint, ...[...(i.rounds ?? [])].reverse().filter((r) => !r.revertedBy).map((r) => r.checkpoint)].filter((c): c is string => !!c);
/** The agent's options, kept to what the lab can preview (CSS) and write (one class per change). */
export function cleanOptions(raw: unknown[]): AgentOption[] {
  const out: AgentOption[] = [];
  for (const r of raw.slice(0, 4) as any[]) {
    if (!r || typeof r.name !== "string" || !Array.isArray(r.changes)) continue;
    const changes = (r.changes as any[]).slice(0, 8).filter((c) => c && c.css && typeof c.css === "object").map((c) => ({
      label: String(c.label ?? "Change").slice(0, 40),
      css: Object.fromEntries(Object.entries(c.css as Record<string, unknown>).filter(([k, v]) => /^[a-z-]+$/.test(k) && typeof v === "string").slice(0, 8)) as Record<string, string>,
      tw: typeof c.tw === "string" && /^[\w:/.[\]#%-]+$/.test(c.tw.trim()) ? c.tw.trim() : undefined,
    })).filter((c) => Object.keys(c.css).length);
    if (changes.length) out.push({ name: r.name.slice(0, 40), why: typeof r.why === "string" ? r.why.slice(0, 160) : undefined, changes });
  }
  return out;
}
/** One Send: its agent session is resumed by every task of the batch. (Batches from before M7 have no agent: Hermes.) */
interface Batch { id: string; agent?: string; model?: string; sessionId?: string; createdAt: number }
interface QueueFile { items: Item[]; nextN: number; batches: Batch[]; /** HEAD when the last rescan finished. */ mappedAt?: string }
export interface RunnerState { state: "idle" | "working" | "blocked"; itemId?: string; reason?: string; agent?: string; model?: string }

export interface GroupScope {
  list: GroupDef[];
  /** Groups that own a file outright / whose screens use it (import graph) / every file that imports it. */
  owners(file: string): string[]; usedBy(file: string): string[]; reachers(file: string): Set<string>;
  frameGroup(frameId: string): string | undefined;
  pagesOf(group: string): { id: string; name: string; file: string }[];
}
export interface AgentConfig {
  allow: string[];
  checks: { name: string; run: string; when?: string }[];
  notes: string[];
}
const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docs").replace(/\\/g, "/");
const SHIP_DOC = `${DOCS}/ship.md`;
const LAB_OWNED = [/^\.uilab\/(canvas|flows|queue)\.json$/, /^\.uilab\/[^/]+\.log$/, /^\.uilab\/\.session$/, /^\.uilab\/snapshots\//, /^\.uilab\/fixtures\/(recorded|_assets)\//, /^\.uilab\/fixtures\/[^/]+\.new\//];
/** Dependency trees and tool caches a check run leaves behind (vitest writes node_modules/.vite, pytest .pytest_cache…)
 *  even when the project doesn't gitignore them: never the agent's edit, so never out of scope, restored or committed. */
const TOOL_CACHE = [/(^|\/)node_modules\//, /(^|\/)__pycache__\//, /(^|\/)\.pytest_cache\//, /(^|\/)\.(mypy|ruff)_cache\//, /\.py[co]$/, /\.tsbuildinfo$/];
const ignored = (p: string) => LAB_OWNED.some((r) => r.test(p)) || TOOL_CACHE.some((r) => r.test(p));


/** Until Set up writes the project's own checks: its typecheck script, else tsc when it has a tsconfig, else none. */
function defaultChecks(root: string): AgentConfig["checks"] {
  try { if (JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts?.typecheck) return [{ name: "typecheck", run: "npm run typecheck" }]; } catch { /* no package.json */ }
  return fs.existsSync(path.join(root, "tsconfig.json")) ? [{ name: "typecheck", run: "npx tsc --noEmit" }] : [];
}

export function readAgentConfig(project: ProjectInfo): AgentConfig {
  let a: any = {};
  try { a = JSON.parse(fs.readFileSync(path.join(project.uilabDir, "project.json"), "utf8")).agent ?? {}; } catch { /* defaults */ }
  return {
    allow: a.allow ?? [project.app ? `${project.app}/src/**` : "src/**", ".uilab/**"],
    checks: a.checks ?? defaultChecks(project.root),
    notes: typeof a.notes === "string" ? [a.notes] : a.notes ?? [],
  };
}

export function createQueue(o: {
  project: ProjectInfo; labUrl: () => string; devUrl: string; log: (s: string) => void;
  frame: (id: string) => { name: string; route?: string; url: string; viewport: { w: number; h: number }; variant?: string; steps?: string[] } | undefined;
  liveUrl?: () => string | undefined;
  onChange: () => void;
  agents: Agents;
  /** Projects the lab rebuilds itself (adapter-web): wait for the rebuild after edits; its outcome counts as a check. */
  settle?: () => Promise<{ ok: boolean; out: string } | null>;
  /** From the adapter: extra rules for the agent, an extra Set up step, and how states get frames. */
  agentNotes?: string[]; setupNotes?: string; stateFrames?: "tsx" | "steps";
  /** The project's font-size names (Tailwind theme): tells `text-<size>` from `text-<colour>` in direct edits. */
  textSizes?: () => string[];
  /** The project's groups (PLAN #74–87), null without them. */
  groups?: () => GroupScope | null;
}) {
  const { project } = o;
  const file = path.join(project.uilabDir, "queue.json");
  const snapDir = path.join(project.uilabDir, "snapshots");
  const git = createGit(project.root);
  let isRepo = false;
  const openGit = () => git.init().then((r) => { isRepo = true; return r; }, (e) => { o.log(`queue: ${e.message} — checkpoints disabled until «Init git»`); return null; });
  let gitReady = openGit();

  let q: QueueFile = { items: [], nextN: 1, batches: [] };
  try { q = { ...q, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* fresh */ }
  // A crash mid-task leaves it in_progress: put it back so it can be sent again.
  for (const i of q.items) if (i.status === "in_progress") { i.status = "reopened"; i.note = "The lab stopped while this was in progress; check the working tree."; }

  let runner: RunnerState = { state: "idle" };
  let child: ChildProcess | null = null;
  let stopping = false;
  let saveT: NodeJS.Timeout | undefined;
  const save = (now = false) => {
    clearTimeout(saveT);
    const w = () => { fs.writeFileSync(file, JSON.stringify(q, null, 2)); o.onChange(); };
    if (now) w(); else saveT = setTimeout(w, 250);
  };
  const get = (id: string) => { const i = q.items.find((x) => x.id === id); if (!i) throw new Error("no such item"); return i; };
  const patch = (i: Item, p: Partial<Item>) => { Object.assign(i, p); save(); return i; };
  const say = (i: Item, line: string) => { i.log.push(line.slice(0, 500)); if (i.log.length > 300) i.log.splice(0, i.log.length - 300); save(); };

  const target = (i: Item, host?: string): ShotTarget | null => {
    const f = o.frame(i.anchor.frameId);
    if (!f) return null;
    // Agent-reported location first (lines shift after edits), then the original stamp, then the DOM path.
    const key = i.anchor.host?.split("::")[1];
    const hosts = [host && !host.includes("::") && key ? `${host}::${key}` : host, i.anchor.host, i.anchor.src.startsWith("dom:") ? i.anchor.src : undefined].filter((h): h is string => !!h);
    return { url: o.devUrl + f.url, viewport: f.viewport, hosts, domPath: i.anchor.domPath, text: i.anchor.text, steps: f.steps };
  };
  const shotsFor = (i: Item) => path.join(snapDir, i.id);
  const shotUrl = (i: Item, p?: string) => (p ? `/api/shots/${i.id}/${path.basename(p)}?t=${Date.now()}` : undefined);

  const before = async (i: Item) => {
    const t = target(i);
    if (!t) return;
    const r = await shoot(t, shotsFor(i), "before");
    patch(i, { shots: { ...i.shots, before: r.element && shotUrl(i, r.element), beforeFrame: r.frame && shotUrl(i, r.frame) } });
  };

  // ── Public queue API ───────────────────────────────────────────────────────────────────────────
  /** A comment on an element, or a general one about the whole project (no anchor). */
  /** The group an element's frame belongs to; a general comment names its group itself (#83). */
  const groupFor = (a: Anchor | undefined, general?: string) => {
    const gs = o.groups?.();
    if (!gs) return undefined;
    const g = a ? gs.frameGroup(a.frameId) : general;
    return g && gs.list.some((x) => x.id === g) ? g : undefined;
  };
  /** A drawing (PLAN #98): its marks go on the item; the screen with the marks drawn over it is shot before the item can
   *  run, so the agent always gets the picture. */
  const withDrawing = async (i: Item, d: DrawingIn | undefined) => {
    if (!d?.marks?.length || typeof d.svg !== "string") return;
    i.drawing = { marks: d.marks.slice(0, 40).map((m) => ({ kind: m.kind, text: m.text?.slice(0, 200), from: m.from?.slice(0, 200), to: m.to?.slice(0, 200) })) };
    fs.mkdirSync(shotsFor(i), { recursive: true });
    fs.writeFileSync(path.join(shotsFor(i), "drawing.svg"), d.svg.slice(0, 400_000));
    const f = o.frame(d.frameId);
    if (!f) return;
    const r = await shoot({ url: o.devUrl + f.url, viewport: f.viewport, hosts: [], steps: f.steps, overlay: d.svg.slice(0, 400_000) }, shotsFor(i), "drawing").catch(() => null);
    if (r?.frame) i.drawing.shot = shotUrl(i, r.frame);
    save();
  };
  const add = (anchor: Anchor | undefined, text: string, send?: boolean, pick?: AgentPick, group?: string, drawing?: DrawingIn) => {
    const n = q.nextN++;
    const i: Item = { id: `q${n}-${Date.now().toString(36)}`, n, anchor: anchor ?? PROJECT_ANCHOR, text: text.trim(), status: "draft", createdAt: Date.now(), log: [],
      group: groupFor(anchor, group) };
    q.items.push(i);
    save(true);
    void before(i);
    const go = withDrawing(i, drawing);
    if (send) void go.finally(() => sendItems([i.id], pick));
    return i;
  };
  /** «Apply» in the visual editor (PLAN #53): the batch becomes one item, sent at once. Literal edits are written by the
   *  lab itself when it runs; the rest goes to the picked agent as an exact spec. */
  /** With a comment (and/or a drawing) the edits ride along on one item that waits for Send like a comment (PLAN #103);
   *  edits alone run at once. */
  const addEdits = (edits: EditSpec[], pick?: AgentPick, o2: { text?: string; send?: boolean; drawing?: DrawingIn } = {}) => {
    if (!edits.length) throw new Error("no edits");
    const n = q.nextN++;
    const comment = o2.text?.trim() || undefined;
    const i: Item = { id: `q${n}-${Date.now().toString(36)}`, n, anchor: edits[0].anchor, text: comment ? `${comment}\n\n${describeEdits(edits)}` : describeEdits(edits), edits, comment,
      status: "draft", createdAt: Date.now(), log: [], group: groupFor(edits[0].anchor) };
    q.items.push(i);
    save(true);
    const go = withDrawing(i, o2.drawing);
    if (!comment || o2.send) void go.finally(() => sendItems([i.id], pick));
    return i;
  };
  /** «Ask agent» for Options (PLAN #97): the agent proposes looks for one element and edits nothing. Sent at once. */
  const addOptions = (anchor: Anchor, text: string, element: Item["element"], pick?: AgentPick) => {
    const n = q.nextN++;
    const i: Item = { id: `q${n}-${Date.now().toString(36)}`, n, kind: "options", anchor, text: `Options · ${text.trim()}`, comment: text.trim(), element,
      status: "draft", createdAt: Date.now(), log: [], group: groupFor(anchor) };
    q.items.push(i);
    save(true);
    sendItems([i.id], pick);
    return i;
  };
  /** Project task (no element): an open one of the same kind is sent again instead of a duplicate. */
  const projectTask = (kind: ProjectTask, pick?: AgentPick) => {
    const open = q.items.find((x) => x.kind === kind && x.status !== "accepted" && x.status !== "done");
    if (open) { if (["draft", "reopened", "failed"].includes(open.status)) sendItems([open.id], pick); return open; }
    const n = q.nextN++;
    const i: Item = { id: `q${n}-${Date.now().toString(36)}`, n, kind, status: "draft", createdAt: Date.now(), log: [],
      anchor: { ...PROJECT_ANCHOR, label: PROJECT_TASKS[kind].label }, text: PROJECT_TASKS[kind].text };
    q.items.push(i);
    save(true);
    sendItems([i.id], pick);
    if (kind === "setup") void refreshMap();
    return i;
  };
  const sendItems = (ids: string[], pick?: AgentPick) => {
    const b: Batch = { id: `b${Date.now().toString(36)}`, agent: o.agents.get(pick?.agent).id, model: pick?.model?.trim() || undefined, createdAt: Date.now() };
    let k = 0;
    for (const id of ids) {
      const i = q.items.find((x) => x.id === id);
      if (i && (i.status === "draft" || i.status === "reopened" || i.status === "failed")) Object.assign(i, { status: "sent", sentAt: Date.now() + k++, batch: b.id, error: undefined, question: undefined, answer: undefined, choices: undefined });
    }
    if (k) q.batches.push(b);
    save(true);
    void tick();
  };
  const edit = (id: string, text: string) => patch(get(id), { text });
  const remove = (id: string) => {
    const i = get(id);
    if (i.status === "in_progress") throw new Error("stop it first");
    q.items = q.items.filter((x) => x.id !== id);
    fs.rmSync(shotsFor(i), { recursive: true, force: true });
    save(true);
  };
  const unsend = (id: string) => { const i = get(id); if (i.status === "sent") patch(i, { status: "draft", sentAt: undefined, batch: undefined }); };
  const accept = (id: string) => patch(get(id), { status: "accepted" });
  const reopen = (id: string, note?: string) => patch(get(id), { status: "reopened", note: note?.trim() || "Reopened — changes kept, needs another pass.", question: undefined, answer: undefined });
  const answer = (id: string, text: string) => {
    const i = get(id);
    if (i.status !== "needs_answer") throw new Error("not waiting for an answer");
    patch(i, { answer: text.trim(), status: "sent", sentAt: Date.now() });
    void tick();
  };
  const revert = async (id: string) => {
    const i = get(id);
    const all = checkpointsOf(i);
    if (!all.length) throw new Error("nothing to revert");
    if (runner.state === "working") throw new Error("the agent is working — revert after it finishes");
    // Every round's checkpoint, newest first; each round keeps its commit + the revert that undid it.
    const done: string[] = [];
    for (const c of all) {
      const by = await git.revert(c);
      done.push(`${c.slice(0, 7)} → ${by.slice(0, 7)}`);
      if (c === i.checkpoint) i.revertedBy = by;
      for (const r of i.rounds ?? []) if (r.checkpoint === c) r.revertedBy = by;
    }
    i.log.push(`↺ reverted ${done.join(", ")}`);
    patch(i, { status: "reopened", note: `Reverted ${done.length > 1 ? "checkpoints" : "checkpoint"} ${done.join(", ")}.` });
  };
  const stop = (id: string) => {
    const i = get(id);
    if (i.status !== "in_progress" || !child) throw new Error("not running");
    stopping = true;
    killTree(child.pid);
  };
  const clear = () => { q.items = q.items.filter((i) => i.status === "in_progress"); save(true); };

  /** Agent self-check (called by the agent through HTTP): after-screenshot + console errors. `frame`: check another
   *  frame than the item's (project tasks have none). */
  const check = async (id: string, src?: string, frame?: string) => {
    const i = get(id);
    if (src) i.newHost = src;
    const t = frame ? target({ ...i, anchor: { ...i.anchor, frameId: frame, host: undefined } }) : target(i, i.newHost ?? i.anchor.host);
    if (!t) throw new Error("frame not on the canvas");
    // A project the lab rebuilds: look at the new build, not the one before the edit.
    const built = await o.settle?.();
    if (built && !built.ok) return { buildFailed: true, build: built.out.slice(-4000), consoleErrors: [] };
    // Another frame's check is the agent's own look: its own file, and not the item's "after".
    const r = await shoot(t, shotsFor(i), frame ? `check-${frame.replace(/[^\w-]/g, "_")}` : "after");
    if (!frame) patch(i, { shots: { ...i.shots, after: r.element && shotUrl(i, r.element), afterFrame: r.frame && shotUrl(i, r.frame) } });
    return { consoleErrors: r.consoleErrors, element: r.element, frame: r.frame, found: r.found, error: r.error,
      before: i.shots?.before ? path.join(shotsFor(i), "before.png") : undefined, beforeFrame: path.join(shotsFor(i), "before-frame.png") };
  };

  // ── Runner ─────────────────────────────────────────────────────────────────────────────────────
  const setRunner = (r: RunnerState) => { runner = r; o.onChange(); };
  const tick = async (): Promise<void> => {
    if (runner.state === "working") return;
    const next = q.items.filter((i) => i.status === "sent").sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0))[0];
    if (!next) { if (runner.state !== "idle") setRunner({ state: "idle" }); return; }
    if (!(await gitReady)) { setRunner({ state: "blocked", reason: "The project is not a git repository: checkpoints are required. Init git in the banner, then Retry." }); return; }
    const cfg = readAgentConfig(project);
    // The user's uncommitted changes inside the agent's scope would end up in the agent's commit.
    const mine = (await git.trackedDirty()).map(git.toProject).filter((p) => cfg.allow.some((a) => glob(a).test(p)) && !LAB_OWNED.some((r) => r.test(p)));
    if (mine.length) { setRunner({ state: "blocked", reason: `Uncommitted changes in the agent's scope: ${mine.slice(0, 4).join(", ")}${mine.length > 4 ? "…" : ""}. Commit or stash them, then Retry.` }); return; }
    const batch = q.batches.find((b) => b.id === next.batch) ?? { id: "adhoc", agent: o.agents.get().id, createdAt: Date.now() };
    batch.agent ??= "hermes";
    setRunner({ state: "working", itemId: next.id, agent: batch.agent, model: batch.model });
    // A group's own checks run on top of the project's (#81).
    const g = groupOf(next);
    const itemCfg = g?.checks?.length ? { ...cfg, checks: [...cfg.checks, ...g.checks] } : cfg;
    try { await runTask(next, batch, itemCfg); }
    catch (e) { patch(next, { status: "failed", error: String((e as Error)?.message ?? e), finishedAt: Date.now() }); }
    next.outcome = next.status;
    if ((next.kind === "rescan" || next.kind === "setup") && next.status === "done") q.mappedAt = await git.head();
    void refreshMap();
    setRunner({ state: "idle" });
    save(true);
    return tick();
  };
  const groupOf = (i: Item) => (i.group ? o.groups?.()?.list.find((g) => g.id === i.group) : undefined);
  const retry = () => { if (runner.state === "blocked") setRunner({ state: "idle" }); void tick(); };

  /** Move the finished round into i.rounds (its screenshots into snapshots/<id>/r<k>/) before a new one starts. */
  const archiveRound = (i: Item) => {
    if (!i.finishedAt && !i.log.length) return;
    const rounds = (i.rounds ??= []);
    const k = rounds.length + 1;
    const dir = path.join(shotsFor(i), `r${k}`);
    const shots: Round["shots"] = {};
    for (const [key, name] of [["before", "before.png"], ["beforeFrame", "before-frame.png"], ["after", "after.png"], ["afterFrame", "after-frame.png"]] as const) {
      const from = path.join(shotsFor(i), name);
      if (!i.shots?.[key] || !fs.existsSync(from)) continue;
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(from, path.join(dir, name));
      shots[key] = `/api/shots/${i.id}/r${k}/${name}`;
    }
    // Screens of other groups the round changed (#76): their shots move with the round too.
    const affects = i.affects?.map((a) => ({ ...a, shots: a.shots.map((sh) => {
      const name = sh.url?.match(/\/([\w.-]+\.png)/)?.[1];
      const from = name && path.join(shotsFor(i), name);
      if (!name || !from || !fs.existsSync(from)) return { ...sh, url: undefined };
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(from, path.join(dir, name));
      return { ...sh, url: `/api/shots/${i.id}/r${k}/${name}` };
    }) }));
    rounds.push({
      k, kind: i.requestKind ?? (k === 1 ? "comment" : "reopen"), request: i.request ?? i.text, agent: i.agent, model: i.model, affects,
      outcome: i.outcome ?? (i.status === "in_progress" ? "failed" : i.status), startedAt: i.startedAt, finishedAt: i.finishedAt,
      log: i.log, summary: i.agentSummary, error: i.error, question: i.question,
      checkpoint: i.checkpoint, revertedBy: i.revertedBy, diff: i.diff, checks: i.checks, shots,
    });
    Object.assign(i, { outcome: undefined, log: [], shots: {}, checkpoint: undefined, revertedBy: undefined, diff: undefined, checks: undefined, agentSummary: undefined, error: undefined, newHost: undefined, affects: undefined, next: undefined });
  };

  const runTask = async (i: Item, batch: Batch, cfg: AgentConfig) => {
    // What this round is asked to do (kept with the round forever).
    const kind: RoundKind = i.answer && i.question ? "answer" : i.finishedAt ? "reopen" : "comment";
    const request = kind === "answer" ? `${i.question}\n→ ${i.answer}` : kind === "reopen" ? i.note ?? "" : i.text;
    archiveRound(i);
    patch(i, { status: "in_progress", startedAt: Date.now(), finishedAt: undefined, log: [], error: undefined, checks: undefined, diff: undefined, request, requestKind: kind, agent: batch.agent, model: batch.model, direct: undefined, editRest: undefined });
    if (!i.shots?.beforeFrame) await before(i).catch(() => {});
    const snap = await git.snapshot();
    let res: Awaited<ReturnType<typeof turn>>;
    if (i.edits && kind === "comment") {
      // Visual editor: write the literal parts ourselves, the agent only gets what's left (PLAN #49) — and the user's
      // comment or drawing when they came with the edits (#103).
      const d = applyDirect(project.root, i.edits, o.textSizes?.() ?? []);
      for (const line of d.done) say(i, `✎ ${line}`);
      patch(i, { direct: d.done, editRest: d.rest.length ? d.rest : undefined });
      if (d.rest.length || i.comment || i.drawing) {
        say(i, d.rest.length ? `→ ${d.rest.length === i.edits.length && !d.done.length ? "all" : "the rest"} to the agent` : "→ the comment to the agent");
        res = await turn(i, batch, await prompt(i, cfg, !batch.sessionId), cfg);
        if (res.status === "done" && d.done.length) res.summary = `Written directly: ${d.done.join("; ")}. ${res.summary ?? ""}`.trim();
      } else {
        patch(i, { agent: "editor", model: undefined });
        res = { status: "done", summary: `Written directly: ${d.done.join("; ")}.` };
      }
    } else res = await turn(i, batch, await prompt(i, cfg, !batch.sessionId), cfg);
    if (stopping) return abort(i, snap, "Stopped.");

    let changed = await scoped(i, snap, cfg);
    if (changed === null) return; // out of scope: already restored + failed

    // Options (PLAN #97): looks to preview, nothing to commit; the item is done with itself once they're in.
    if (i.kind === "options") {
      const opts = Array.isArray((res as { options?: unknown }).options) ? cleanOptions((res as { options: unknown[] }).options) : [];
      if (res.status !== "done" || !opts.length) return patch(i, { status: "failed", agentSummary: res.summary, error: res.error ?? "The agent proposed no options.", finishedAt: Date.now() });
      return patch(i, { status: "accepted", options: opts, agentSummary: res.summary, finishedAt: Date.now() });
    }

    if (res.status === "question") {
      if (changed.length) { await git.restore(snap, changed.map(git.toRoot)); say(i, `↺ reverted ${changed.length} file(s): questions come before edits`); }
      return patch(i, { status: "needs_answer", question: res.question || res.summary || "?", choices: cleanChoices(res.choices), agentSummary: res.summary, finishedAt: Date.now() });
    }
    if (res.status !== "done") {
      if (changed.length) await git.restore(snap, changed.map(git.toRoot));
      return patch(i, { status: "failed", agentSummary: res.summary, error: res.error ?? "The agent could not complete the task.", finishedAt: Date.now() });
    }

    // Lab checks are authoritative; one fix round if they fail.
    for (let round = 0; changed.length && round < 2; round++) {
      const checks = await runChecks(i, cfg, changed);
      patch(i, { checks });
      const bad = checks.filter((c) => !c.ok);
      if (!bad.length) break;
      if (round === 1) {
        await git.restore(snap, changed.map(git.toRoot));
        return patch(i, { status: "failed", error: `Checks failed: ${bad.map((c) => c.name).join(", ")}. Changes reverted.`, finishedAt: Date.now() });
      }
      say(i, `✗ ${bad.map((c) => c.name).join(", ")} failed — asking the agent to fix`);
      res = await turn(i, batch, `The lab's checks failed after your change:\n\n${bad.map((c) => `## ${c.name}\n${c.out.slice(-3000)}`).join("\n\n")}\n\nFix it (same rules), re-check, and finish with the UILAB_RESULT line again.`, cfg);
      if (stopping) return abort(i, snap, "Stopped.");
      const again = await scoped(i, snap, cfg);
      if (again === null) return;
      changed = again;
      if (res.status !== "done") { await git.restore(snap, changed.map(git.toRoot)); return patch(i, { status: "failed", agentSummary: res.summary, error: "The agent gave up after failed checks.", finishedAt: Date.now() }); }
    }

    if (res.anchor) i.newHost = res.anchor;
    const t = target(i, i.newHost ?? i.anchor.host);
    if (t && changed.length) {
      const r = await shoot(t, shotsFor(i), "after");
      i.shots = { ...i.shots, after: r.element && shotUrl(i, r.element), afterFrame: r.frame && shotUrl(i, r.frame) };
    }
    const next = cleanNext(res.next);
    if (next) void nextPictures(i, next);
    if (!changed.length) return patch(i, { status: "done", agentSummary: res.summary || "No code changes were needed.", next, finishedAt: Date.now() });
    await affected(i, changed).catch((e) => say(i, `⚠ other groups' screens: ${(e as Error).message}`));
    const msg = `uilab #${i.n}: ${i.text.split("\n")[0].slice(0, 64)}\n\n${res.summary ?? ""}\n\nUI Lab item ${i.id} · ${i.anchor.src}`.trim();
    const sha = await git.commit(changed.map(git.toRoot), msg);
    say(i, `✓ checkpoint ${sha.slice(0, 7)} (${changed.length} file${changed.length > 1 ? "s" : ""})`);
    patch(i, { status: "done", checkpoint: sha, diff: await git.numstat(sha), agentSummary: res.summary, next, finishedAt: Date.now(), answer: undefined, note: undefined });
  };

  /** A next-task card that points at an element gets its picture: a clip of that element as the frame shows it now. */
  const nextPictures = async (i: Item, next: NextTask[]) => {
    for (const [k, t] of next.entries()) {
      const f = t.frame ? o.frame(t.frame) : undefined;
      if (!f || !t.src) continue;
      const r = await shoot({ url: o.devUrl + f.url, viewport: f.viewport, hosts: [t.src], steps: f.steps }, shotsFor(i), `next-${k}`).catch(() => null);
      if (r?.element) { t.pic = shotUrl(i, r.element); save(); }
    }
  };

  const abort = async (i: Item, snap: Snapshot, why: string) => {
    stopping = false;
    const ch = await git.changedSince(snap);
    const ours = ch.filter((p) => !ignored(git.toProject(p)));
    if (ours.length) await git.restore(snap, ours);
    patch(i, { status: "reopened", note: `${why}${ours.length ? ` Reverted ${ours.length} file(s).` : ""}`, finishedAt: Date.now() });
  };

  /** Changed files (project-relative); out-of-scope edits are restored and fail the task (PLAN #29). */
  const scoped = async (i: Item, snap: Snapshot, cfg: AgentConfig): Promise<string[] | null> => {
    const all = (await git.changedSince(snap)).map(git.toProject).filter((p) => !ignored(p));
    // Set up and rescan map the project; they never edit it.
    const allow = i.kind === "rescan" || i.kind === "setup" || i.kind === "start" ? [".uilab/**"] : i.kind === "options" ? [] : cfg.allow;
    const outside = all.filter((p) => p.startsWith("..") || !allow.some((a) => glob(a).test(p)));
    if (outside.length) {
      await git.restore(snap, all.map(git.toRoot));
      patch(i, { status: "failed", error: `Touched files outside the allowed paths (${outside.slice(0, 5).join(", ")}). All changes of this task were reverted.`, finishedAt: Date.now() });
      return null;
    }
    // A group's comment may change its own files and shared ones, never another group's own files (#76).
    const gs = i.group && !i.kind ? o.groups?.() : null;
    if (gs) {
      const foreign = all.filter((p) => !p.startsWith(".uilab/")).map((p) => ({ p, own: gs.owners(p) })).filter((x) => x.own.length && !x.own.includes(i.group!));
      if (foreign.length) {
        await git.restore(snap, all.map(git.toRoot));
        const name = (id: string) => gs.list.find((g) => g.id === id)?.name ?? id;
        patch(i, { status: "failed", error: `Touched files of another group (${foreign.slice(0, 4).map((x) => `${x.p} → ${x.own.map(name).join(", ")}`).join("; ")}). All changes of this task were reverted.`, finishedAt: Date.now() });
        return null;
      }
    }
    return all;
  };

  /** Shared files this round changed → the other groups using them, with an after-shot of their screens that use those
   *  files (or the group's first screen), so the user sees the side effects before Accept (#76). */
  const affected = async (i: Item, changed: string[]) => {
    const gs = o.groups?.();
    if (!gs) return;
    const per = new Map<string, Set<string>>();
    for (const p of changed) {
      if (p.startsWith(".uilab/")) continue;
      const own = gs.owners(p);
      if (own.length === 1 && own[0] === i.group) continue;
      for (const g of gs.usedBy(p)) if (g !== i.group && g !== OTHER && g !== SHARED) (per.get(g) ?? per.set(g, new Set()).get(g)!).add(p);
    }
    if (!per.size) return;
    const out: Affect[] = [];
    let budget = 6;
    for (const [g, files] of per) {
      const reach = new Set<string>();
      for (const f of files) for (const r of gs.reachers(f)) reach.add(r);
      const pages = gs.pagesOf(g);
      const hits = pages.filter((p) => p.file && reach.has(p.file));
      const pick = (hits.length ? hits : pages).slice(0, 2);
      const shots: Affect["shots"] = [];
      for (const p of pick) {
        if (budget-- <= 0) { shots.push({ frameId: p.id, name: p.name }); continue; }
        const f = o.frame(p.id);
        if (!f) continue;
        const r = await shoot({ url: o.devUrl + f.url, viewport: f.viewport, hosts: [], steps: f.steps }, shotsFor(i), `also-${p.id.replace(/[^\w-]/g, "_")}`).catch(() => null);
        shots.push({ frameId: p.id, name: p.name, url: r?.frame ? shotUrl(i, r.frame) : undefined });
      }
      out.push({ group: g, name: gs.list.find((x) => x.id === g)?.name ?? g, files: [...files], shots });
    }
    say(i, `◐ also changes ${out.map((a) => a.name).join(", ")} (shared ${out.flatMap((a) => a.files).filter((v, k, arr) => arr.indexOf(v) === k).slice(0, 3).join(", ")})`);
    patch(i, { affects: out });
  };

  const runChecks = async (i: Item, cfg: AgentConfig, changed: string[]) => {
    const out: { name: string; ok: boolean; out: string }[] = [];
    if (o.settle) {
      say(i, "▸ rebuild");
      const b = await o.settle();
      if (b) { out.push({ name: "build", ok: b.ok, out: b.out.slice(-6000) }); say(i, `${b.ok ? "✓" : "✗"} build`); }
    }
    for (const c of cfg.checks) {
      const files = changed.filter((f) => !c.when || f.startsWith(c.when)).filter((f) => /\.[cm]?[jt]sx?$/.test(f));
      if (c.run.includes("{files}") && !files.length) continue;
      say(i, `▸ check: ${c.name}`);
      const cmd = c.run.replace("{files}", files.map((f) => JSON.stringify(f)).join(" "));
      const r = await runShell(cmd, project.root);
      out.push({ name: c.name, ok: r.code === 0, out: r.out.slice(-6000) });
      say(i, `${r.code === 0 ? "✓" : "✗"} ${c.name}`);
    }
    return out;
  };

  // One agent turn: start the batch's agent, stream its events into the item log, parse the result line.
  const turn = (i: Item, batch: Batch, text: string, cfg: AgentConfig) => new Promise<{ status: string; summary?: string; question?: string; anchor?: string; error?: string; options?: unknown[]; choices?: unknown; next?: unknown }>((resolve) => {
    fs.mkdirSync(shotsFor(i), { recursive: true });
    const qf = path.join(shotsFor(i), `prompt-${Date.now()}.md`);
    fs.writeFileSync(qf, text);
    const runner = o.agents.get(batch.agent);
    say(i, `● ${runner.name} · ${batch.model || "default model"}${batch.sessionId ? " · same session" : " · new session"}`);
    let p: ChildProcess;
    try { p = runner.start({ promptFile: qf, model: batch.model, sessionId: batch.sessionId, cwd: project.root, checks: cfg.checks.map((c) => c.run) }); }
    catch (e) { return resolve({ status: "failed", error: `${runner.name} could not start: ${(e as Error).message}` }); }
    child = p;
    // Wall-clock cap per turn. Project tasks map or set up the whole project: a first rescan of a big app took ~30 min.
    const capMin = i.kind ? 60 : 25;
    const cap = setTimeout(() => { say(i, `✗ turn took over ${capMin} min — stopping`); killTree(p.pid); }, capMin * 60_000);
    let buf = "", final = "", err = "", textRun: string | null = null, spawnErr = "";
    // Text may arrive as streamed chunks: grow one log line per message instead of a line per chunk.
    const sayText = (chunk: string) => {
      textRun = (textRun ?? "") + chunk;
      const shown = textRun.replace(/UILAB_RESULT[\s\S]*$/, "").trim().replace(/\s+/g, " ").slice(0, 600);
      if (!shown) return;
      if (i.log.length && i.log[i.log.length - 1].startsWith("💬 ") && textRun.length > chunk.length) i.log[i.log.length - 1] = "💬 " + shown;
      else i.log.push("💬 " + shown);
      save();
    };
    p.stdout!.setEncoding("utf8");
    p.stdout!.on("data", (d: string) => {
      buf += d;
      let k;
      while ((k = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
        for (const ev of runner.parse(line)) {
          if (ev.type === "text") { sayText(ev.text); continue; }
          textRun = null;
          if (ev.type === "tool") say(i, `▸ ${ev.name}: ${describe(ev.input)}`);
          else if (ev.type === "tool_error") say(i, `  ✗ ${ev.text.slice(0, 200)}`);
          else if (ev.type === "note") say(i, `⚠ ${ev.text}`);
          else if (ev.type === "result") { final = ev.text; if (ev.sessionId) batch.sessionId = ev.sessionId; }
        }
      }
    });
    p.stderr!.on("data", (d) => { err += String(d); if (err.length > 8000) err = err.slice(-8000); });
    p.on("error", (e) => { spawnErr = e.message; });
    p.on("close", (code) => {
      clearTimeout(cap);
      child = null;
      save(true);
      const m = final.match(/UILAB_RESULT\s*(\{[\s\S]*\})\s*$/);
      if (m) { try { return resolve(JSON.parse(m[1])); } catch { /* fallthrough */ } }
      const why = spawnErr ? `${runner.name} could not start: ${spawnErr}` : code ? `${runner.name} exited with ${code}: ${err.trim().split(/\r?\n/).slice(-3).join(" ")}` : "No UILAB_RESULT line in the agent's answer.";
      resolve({ status: "failed", summary: final.slice(0, 1500) || undefined, error: why });
    });
  });

  /** What a group's comment may touch and must know (#76, #81, #83): goes with every task, the rules are once per session. */
  const groupBrief = (i: Item) => {
    const gs = i.kind ? null : o.groups?.();
    if (!gs) return "";
    const g = gs.list.find((x) => x.id === i.group);
    if (!g) return isProject(i.anchor) ? `\nScope: the whole project, every group (${gs.list.map((x) => x.name).join(", ")}).\n` : "";
    const others = gs.list.filter((x) => x !== g && x.files.length);
    return `
Group: «${g.name}» (screens ${g.routes.join(", ") || "—"}).${isProject(i.anchor) ? " This general comment is about THIS group only, not the rest of the project." : ""}
- Its own files: ${g.files.join(", ") || "(none declared)"}.
- Files of other groups — never edit them (the task gets reverted): ${others.map((x) => `${x.name}: ${x.files.join(", ")}`).join("; ") || "none"}.
- Shared files (used by several groups, e.g. design-system components) may change when the change really belongs there:
  the lab shows the user every other group it changes, with screenshots. Prefer a change inside this group when it does the job,
  and say in the summary if you changed something shared.
${g.notes?.length ? g.notes.map((n) => `- ${n}`).join("\n") + "\n" : ""}`;
  };
  const reopened = (i: Item) => `${i.note ? `\nThis was reopened. Note: ${i.note}${i.rounds?.at(-1)?.summary ? `\nYour previous summary: ${i.rounds.at(-1)!.summary}` : ""}\n` : ""}${i.answer ? `\nYou asked: ${i.question}\nThe user answered: «${i.answer}». Continue with the task.\n` : ""}`;
  /** The lines around a script location the bridge reported (the page as the frame got it, so the numbers match). */
  const excerpt = async (site: string) => {
    const m = site.match(/^(https?:\/\/[^/]+)(\/[^]*?):(\d+):(\d+)$/);
    if (!m) return "";
    try {
      const r = await fetch(o.devUrl + m[2], { signal: AbortSignal.timeout(5000) });
      const lines = (await r.text()).split(/\r?\n/);
      const n = Number(m[3]);
      const from = Math.max(1, n - 3), to = Math.min(lines.length, n + 3);
      return ` (that file as served; search the project for these lines):\n${lines.slice(from - 1, to).map((l, k) => `${from + k === n ? "→" : " "} ${l.slice(0, 220)}`).join("\n")}`;
    } catch { return ""; }
  };
  const checkCall = (body: string) => `curl -s -X POST ${o.labUrl()}/api/agent/check -H "content-type: application/json" -d "${body.replace(/"/g, '\\"')}"`;

  const steps = o.stateFrames === "steps";
  const prompt = async (i: Item, cfg: AgentConfig, first: boolean) => {
    const live = o.liveUrl?.();
    const rules = `You are the UI Lab agent for the project "${project.name}" (your cwd: ${project.root}).
The user leaves comments on elements of the running UI in UI Lab (or on the whole project); you get them one at a time and change the code.

Rules
- Edit only files matching: ${cfg.allow.join(", ")} (relative to the cwd). Anything else gets the whole task reverted.
- Never install dependencies, build, deploy, start/stop servers, or run git commands that change state (commit, checkout, reset, stash, revert, add). The lab makes one commit per task for you.
- The lab runs the project's app. If it is down (frames show ECONNREFUSED, or GET ${o.labUrl()}/api/app says "failed"), POST ${o.labUrl()}/api/app/restart and poll GET ${o.labUrl()}/api/app until "running", then go on; never start it yourself.
- The frames run on fixture data (.uilab/fixtures, see ${DOCS}/data.md). Never call the real backend${live ? ` (${live})` : ""}: it may control real things.
- Ask only when the answer changes what you build and neither the code nor the screen can tell you (a decision only the
  user can make): then ask BEFORE editing, finish with status "question" and no changes. Otherwise do the obvious thing
  and say in the summary what you assumed. Never ask permission for work that is plainly part of the task.
- Keep the lab's map in sync (allowed even if not asked): a new page/tab/route → add it to .uilab/pages.json if that file exists; ${steps
  ? `a new dialog, sheet, popup or menu → a pages.json entry with "steps" (CSS selectors the lab clicks after load to open it) so the user can see and comment on it.`
  : `a new dialog, sheet, popup, menu or reusable component → add or extend a frame in .uilab/frames/ (*.frame.tsx, one named export per state, e.g. the popup open) so the user can see and comment on it. Follow the existing frames there.`}
- Minimal, focused changes in the project's own style; follow its AGENTS.md / CLAUDE.md / design notes if present. UI copy stays in the project's language.
${[...(o.agentNotes ?? []), ...cfg.notes].map((n) => `- ${n.replace(/<lab>/g, o.labUrl())}`).join("\n")}

Self-check before finishing
1. Run ${cfg.checks.length ? cfg.checks.map((c) => `\`${c.run.replace("{files}", "<changed files>")}\``).join(" and ") : "the project's typecheck if it has one"}.
2. See the result rendered: ${checkCall('{"id":"<task id>"}')}
   It reloads the frame headless and returns JSON: consoleErrors, element (after.png), frame (after-frame.png), before/beforeFrame paths.
   Another frame: add "frame":"<frame id>" (frames: GET ${o.labUrl()}/api/frames). If the element's JSX moved, add "src":"file:line:col".
   Open the PNG files and look at them (compare with "before").
3. Fix and repeat until it's right.

Questions: one at a time. When there are real alternatives, give them as "choices" (2–4), your pick first, each
{"label":"<a few words>","description":"<what happens / what the user will see>"}; the user can still answer in words.
Next tasks: you know design and you just looked closely at these screens, so your read is worth offering. When you
finish a task (status "done"), add "next": 2–3 changes to the UI you would recommend, from what you saw, each
{"title":"<about four words, as the user would ask for it>","line":"<what changes and where, one line>",
"frame":"<frame id it's about, optional>","src":"<file:line:col of the element it starts from, optional>"}. Not a pitch:
concrete, worth doing, in the user's language. Never offer lab chores as next tasks (sample data, fixtures, data
variants, frames for a state): if a screen needs them to look real, that is part of the task you are doing — do it now.

Finish with a short summary for the user in the language of their comment (plain words, what changed and why), then as the very last line:
UILAB_RESULT {"status":"done" | "question" | "failed", "summary":"<the same summary, one paragraph>", "question":"<only for question>", "choices":[…only for a question, optional], "next":[…], "anchor":"<file:line:col of the element now, optional>"}
`;
    const next = "Next task (same rules as before; finish with the UILAB_RESULT line).\n\n";
    const task = i.kind === "rescan" ? rescanTask(i) : i.kind === "start" ? startTask(i) : i.kind === "setup" ? setupTask(i, cfg) : i.kind === "ship-setup" ? shipSetupTask(i, cfg) : i.kind === "options" ? await optionsTask(i)
      : i.edits ? await editTask(i) : isProject(i.anchor) ? generalTask(i) : await elementTask(i);
    return (first ? rules + "\n" : next) + task;
  };

  /** A drawing that came with the item (PLAN #98). */
  const drawingBrief = (i: Item) => {
    if (!i.drawing?.marks.length) return "";
    const pic = path.join(shotsFor(i), "drawing-frame.png");
    const say1 = (m: DrawingMark) => m.kind === "arrow" ? `- Arrow from ${m.from ?? "an empty spot"} to ${m.to ?? "an empty spot"}`
      : m.kind === "text" ? `- Note written on the screen: «${m.text}»` : m.kind === "box" ? "- A box drawn around something" : "- A freehand stroke";
    return `\nThe user drew on the screen to show what they mean (red marks, yellow notes)${fs.existsSync(pic) ? `: ${pic} — open it and look` : ""}.
${i.drawing.marks.map(say1).join("\n")}
An arrow usually means «move this there»; a box or circle points at what the comment is about.\n`;
  };
  /** Where an anchored element is in the code, as far as the lab knows. */
  const whereIs = async (a: Anchor) => {
    if (a.src === "frame") return "No element selected: the comment and the drawing are about this screen as a whole.";
    const chain = (a.chain ?? []).slice(0, 6).map((c, k) => `${k === (a.level ?? 0) ? "→ " : "  "}${c.label} — ${c.src.split("::")[0]}`).join("\n");
    return a.src.startsWith("dom:")
      ? `Element: ${a.label} <${a.tag}>${a.text ? ` — text "${a.text}"` : ""}
Not linked to code (this stack has no source stamps). Find it in the project's source by its markup, classes or text.
CSS selector: ${a.src.slice(4).split("::")[0]}
${a.html ? `Its HTML (as rendered):\n${a.html}\n` : ""}${a.site ? `Inserted into the page by the script at ${a.site}${await excerpt(a.site)}\n` : ""}Levels under the click (→ = what the user selected):
${chain || "  " + a.src}`
      : `Element: ${a.label} <${a.tag}> at ${a.src.split("::")[0]}${a.text ? ` — text "${a.text}"` : ""}
JSX levels under the click (→ = what the user selected):
${chain || "  " + a.src}`;
  };

  // Visual editor (PLAN #49): the edits the lab couldn't write as literals, as an exact spec.
  const editTask = async (i: Item) => {
    const specs = i.editRest ?? i.edits!;
    const blocks: string[] = [];
    for (const [k, s] of specs.entries()) {
      const f = o.frame(s.anchor.frameId);
      const lines = [
        ...s.changes.map((c) => `   - ${c.label}: ${c.from || "?"} → ${c.to}${c.tw ? ` (Tailwind: ${c.tw})` : c.token ? ` (token: ${c.token})` : ""} — CSS ${Object.entries(c.css).map(([p, v]) => `${p}: ${v}`).join("; ")}`),
        ...(s.text ? [`   - Text: "${s.text.from}" → "${s.text.to}"`] : []),
        ...(s.props ?? []).map((p) => `   - Prop ${p.name}: ${JSON.stringify(p.from)} → ${JSON.stringify(p.to)}`),
        ...(s.move ? [`   - Move: position ${s.move.from + 1} → ${s.move.to + 1} among its ${s.move.siblings.length} siblings (${s.move.siblings.map((x) => x.label).join(", ")})`] : []),
        ...(s.remove ? ["   - Remove this element from the screen (take it out of the code; don't just hide it)"] : []),
      ];
      const why = (s as EditSpec & { why?: string[] }).why;
      blocks.push(`${k + 1}. Frame: ${f?.name ?? s.anchor.frameId}${f?.route ? ` (${f.route})` : ""}
${(await whereIs(s.anchor)).replace(/^/gm, "   ")}
   Scope: ${s.scope === "all" ? "EVERY instance: change the component / shared style itself" : "ONLY this instance (this usage site); other instances must stay as they are"}
${s.className ? `   Rendered class: "${s.className}"\n` : ""}${lines.join("\n")}${why?.length ? `\n   (Not written directly because: ${[...new Set(why)].join("; ")})` : ""}`);
    }
    return `## Task #${i.n} (id ${i.id}) — edits from the visual editor
${i.comment ? `The user's comment with these edits: «${i.comment}» — do what it asks too.\n${drawingBrief(i)}` : ""}The user changed these by hand in the lab and saw the result live in the frame. Make the code produce exactly
that result: nothing else, no redesign. Use the project's design tokens / classes where a token is named, keep its styling
approach (Tailwind classes, CSS files, CSS variables). A value may be a CSS var() — use that variable.
${i.direct?.length ? `The lab already wrote these directly (keep them, don't redo them):\n${i.direct.map((d) => `- ${d}`).join("\n")}\n` : ""}
${blocks.join("\n\n")}
${groupBrief(i)}
Check the frames you changed (\`"frame":"<frame id>"\` for another frame than the first).
${reopened(i)}`;
  };

  const elementTask = async (i: Item) => {
    const f = o.frame(i.anchor.frameId);
    const dir = shotsFor(i);
    const has = (n: string) => fs.existsSync(path.join(dir, n));
    const where = await whereIs(i.anchor);
    return `## Task #${i.n} (id ${i.id})
Comment: «${i.text}»
Frame: ${f?.name ?? i.anchor.frameId}${f?.route ? ` (${f.route})` : ""}${f?.variant ? `, data variant "${f.variant}"` : ""}, viewport ${f ? `${f.viewport.w}×${f.viewport.h}` : "?"}
${groupBrief(i)}${where}
DOM path: ${i.anchor.domPath}${drawingBrief(i)}
Before: ${has("before.png") ? path.join(dir, "before.png") : "(element screenshot not available)"} · whole frame: ${has("before-frame.png") ? path.join(dir, "before-frame.png") : "n/a"}
${reopened(i)}`;
  };

  // «Ask agent» for Options (PLAN #97): looks for one element, as previews; the lab writes the picked one later.
  const optionsTask = async (i: Item) => {
    const f = o.frame(i.anchor.frameId);
    const e = i.element ?? {};
    const st = e.styles ? Object.entries(e.styles).filter(([, v]) => v && v !== "normal" && v !== "none" && v !== "0px").map(([k, v]) => `${k}: ${v}`).join("; ") : "";
    return `## Task #${i.n} (id ${i.id}) — options for one element (propose, DON'T edit)
The user wants a few ready-made looks for this element to choose from, shown live as previews in the lab: «${i.comment ?? i.text}»
Frame: ${f?.name ?? i.anchor.frameId}${f?.route ? ` (${f.route})` : ""}
${await whereIs(i.anchor)}
${e.className ? `Rendered class: "${e.className}"\n` : ""}${st ? `Computed style now: ${st}\n` : ""}
Read the element's code and the project's design tokens (Tailwind theme / CSS variables) so every look stays in its style.
Edit NO files: any change is reverted and the task fails. Propose 2 or 3 looks that each answer the request differently.
Each look = changes to THIS element only: the CSS for the preview, and — when the project uses Tailwind — the one class
that does it (e.g. "p-6", "bg-emerald-500", "font-semibold"; one class per change, from the project's own theme).
Name each look in 1–3 plain words for someone who isn't a designer, in the language of the request, with a short why.
Put them into the result line as "options":
UILAB_RESULT {"status":"done","summary":"…","options":[{"name":"…","why":"…","changes":[{"label":"Background","css":{"background-color":"#10b981"},"tw":"bg-emerald-500"}]}]}
${reopened(i)}`;
  };

  // General comment (PLAN #47): about the whole project, not one element.
  const generalTask = (i: Item) => {
    const g = i.group ? o.groups?.()?.list.find((x) => x.id === i.group) : undefined;
    const screens = g ? o.groups!()!.pagesOf(g.id).map((p) => `${p.id} (${p.name})`).join(", ") : "";
    return `## Task #${i.n} (id ${i.id}) — general comment, not tied to one element
Comment: «${i.text}»
${g ? `It's about the group «${g.name}»: find every place in it where it applies. Its frames: ${screens || "see GET /api/frames"}.` : "It's about the project as a whole: find every place it applies."} Check the frames it changes with "frame":"<frame id>".
${groupBrief(i)}${reopened(i)}`;
  };

  /** Routes a frame navigated to that no page frame shows (server: canvas.json → seen, PLAN #138). */
  const seenScreens = (): string[] => {
    try { return ((JSON.parse(fs.readFileSync(path.join(project.uilabDir, "canvas.json"), "utf8")).seen ?? []) as { route: string; name?: string }[]).slice(0, 40).map((x) => x.name && x.name !== x.route ? `${x.name} (${x.route})` : x.route); }
    catch { return []; }
  };
  const rescanSteps = (i: Item) => `1. Pages: every screen / route / tab the app has today. Fix .uilab/pages.json (routes, names, aliases — keep old names the
   app still accepts, files). Remove pages whose screens are gone. Current frames: GET ${o.labUrl()}/api/frames.${seenScreens().length
  ? `\n   Screens the user reached in the running app that have no frame yet: ${seenScreens().join(", ")}.` : ""}
   Viewport per page = the screen it is designed for: phone {"w":390,"h":844} for a mobile app, desktop {"w":1280,"h":800}
   for a desktop site or dashboard (a layout with sm:/md:/lg: breakpoints is usually desktop); never copy the docs' example.
${steps ? `2. States: every dialog, sheet, popover or menu worth commenting on gets its own page entry in .uilab/pages.json with
   "steps": CSS selectors the lab clicks after the page loads to open it (e.g. {"id":"tx-sheet","name":"Transaction",
   "route":"/#/feed","steps":[".tx-row"]}). Check each frame you touch: ${checkCall(`{"id":"${i.id}","frame":"<frame id>"}`)}
   → consoleErrors + screenshots; look at them.` : `2. Frames: every dialog, sheet, popover, menu or reusable component worth commenting on gets a frame in .uilab/frames
   (one named export per state, e.g. open with real-looking data). Fix frames that no longer render (missing providers in
   the wrapper, renamed props). Check each frame you touch: ${checkCall(`{"id":"${i.id}","frame":"<frame id>"}`)}
   → consoleErrors + screenshots; look at them.`}
3. Data: list every API call the app makes (fetch/XHR, the data layer). Read the server code for the non-GET ones: a call
   that only reads (search, details, status) goes into .uilab/project.json → data.reads ({method, path, except?}); real
   writes stay stubbed. Then make sure every read has data: GET ${o.labUrl()}/api/data → misses. With data.live set, record
   a miss with POST ${o.labUrl()}/api/data/record-one {"path","method","body"} (reads only; never anything in neverRead);
   otherwise write fixtures into the right variant. Frames must look like the real app, not empty. Several API prefixes
   (one per part of the app)? data.prefix takes a list: ["/api/tools/", "/api/finance/"].
4. Groups: does the app have several distinct parts (separate tools, an admin area, the public site)? Then write
   .uilab/project.json → "groups": [{"id","name","routes","files","notes"?,"checks"?}] (${DOCS}/agents.md → Groups).
   Every route goes to one group BY MEANING (a portfolio site's /contacts and /admin belong to the public site, not to a
   leftover bucket); routes = path prefixes ("/tools/crm" covers /tools/crm/… and ?tab=…). files = globs of that
   part's own code (its components, its app/route folders, its lib); code several parts use (design system, layout,
   shared lib) stays in no group. A group's own rules/checks go into its notes/checks. Keep existing ids and the user's
   names; screens the user moved (.uilab/canvas.json → groupOf) stay where they are. An app with one part gets no groups.
   Was the lab set up for ONE part so far (project.json "name", agent.allow, notes or checks name only that part)? Make it
   project-wide now: "name" = the project's own name, agent.allow = the app's source + ".uilab/**", the part's own notes
   and checks move into its group (rules for the whole site stay in agent.notes), its pages/fixtures stay as they are.
   Dynamic routes (/project/[slug]) are one page each: route "/project/[slug]" + "instances": [two or three real ones].`;

  // Start (PLAN #134–136, #138): the first open of a project, Onlook's flow without approvals. Running and looking real in
  // minutes, no question unless nothing can be shown without the user; the full map is a next task.
  const startTask = (i: Item) => {
    const rich = !o.setupNotes; // a rich adapter runs the app itself (source links, hot updates)
    const seen = seenScreens();
    return `## Task #${i.n} (id ${i.id}) — project task, no element
Start: the user just opened this project in UI Lab for the first time. Get it showing in the lab, live and looking like
the real thing, in a few minutes, without asking for approvals along the way. Don't map every screen now: that's a next
task. Edit only .uilab/ — never the app's code.
Docs: ${DOCS}/adapters.md, ${DOCS}/data.md (fixtures, variants, reads).

Before anything else, write ONE short line to the user (in the language of the project's UI): what you are about to do —
look through the code to see how it runs and what data it needs, then make it show in the lab. A newcomer can't tell
that reading files means you are setting their project up.

1. Running. ${rich
  ? `The lab already runs the app${project.app ? ` (in ${project.app})` : ""} with its own dev server: ${o.devUrl}. Nothing to start.`
  : `The lab has no rich adapter for this stack.\n${(o.setupNotes ?? "").replace(/<lab>/g, o.labUrl())}`}
2. Look at it: frames are listed at GET ${o.labUrl()}/api/frames; see one rendered with
   ${checkCall(`{"id":"${i.id}","frame":"<frame id>"}`)}
   and open the PNG it returns. Read how the app gets its data (fetch/axios calls, the API it talks to).
3. Data — decide it yourself, don't ask. If the frames are empty or show a "no connection"/error state because the data
   comes from a server, write sample data: realistic fixtures in .uilab/fixtures built from the app's types and the
   server code, for everything the app reads — the screens AND what opens from them (details, cards, dialogs, search
   results), so nothing the user taps shows empty. Reads that go through POST go into data.reads. Taps never reach
   anything real. Never point the lab at a live backend on your own (it may control real things); the user can switch a
   frame to live data later. Check the frames again and fix until they look real.
4. .uilab/project.json: keep every key that exists; add "name" if missing.
5. Ask the user only if nothing can be shown without them (e.g. the app needs a login or a secret you don't have): one
   question, "choices" with your pick first, each saying what the frame will then show.
6. Summary: one short paragraph — what's on the canvas now and how it's fed. Then "next": 2–3 cards. One of them shows the
   rest of the app when it has screens, tabs or dialogs not on the canvas yet:
   {"title":"<e.g. Show every screen>","line":"<which ones>","task":"setup"} (that card runs the full map: screens,
   dialogs, data, checks, ship). The others are UI changes you would recommend for what you saw — never data chores.
${seen.length ? `Screens the user has already reached in the running app (no frame yet): ${seen.join(", ")}.\n` : ""}${reopened(i)}`;
  };

  const rescanTask = (i: Item) => `## Task #${i.n} (id ${i.id}) — project task, no element
Rescan: the project changed outside the lab (other sessions, other people). Bring the lab's map in line with the code as
it is NOW, so every screen, dialog and piece of data shows up in the lab. Edit only .uilab/ — never the app's code.
Docs: ${DOCS}/adapters.md (pages, frames) and ${DOCS}/data.md (fixtures, reads, misses).

${rescanSteps(i)}
5. Summary for the user: what was missing and what you added or fixed.
${reopened(i)}`;

  // Set up (PLAN #63): the first map of a project, plus how the lab checks, instructs and ships it.
  const setupTask = (i: Item, cfg: AgentConfig) => `## Task #${i.n} (id ${i.id}) — project task, no element
Set up this project in UI Lab: the lab has never seen it. Read the project first (README, AGENTS.md / CLAUDE.md,
package.json, src layout, how data is fetched). Edit only .uilab/ — never the app's code.
Docs: ${DOCS}/adapters.md (pages, frames), ${DOCS}/data.md (fixtures, reads, live backend), ${DOCS}/agents.md (agent config).
${o.setupNotes ? "\n" + o.setupNotes.replace(/<lab>/g, o.labUrl()) + "\n" : ""}
${rescanSteps(i)}
   No live backend you can safely read from? Write fixtures by hand from the types and the server code.
5. .uilab/project.json → "agent" (one object; keep every other key of the file):
   "agent": { "allow": ["src/**", ".uilab/**"], "checks": [{ "name": "typecheck", "run": "npm run typecheck" }], "notes": ["…"] }
   allow = globs of the app's source the agent may edit, plus ".uilab/**"; checks = the project's own fast typecheck /
   tests as shell commands ({files} = the changed files); notes = the project's rules an agent must follow, one short rule
   per string. Prove each check runs.
6. Ship: find how the project goes live (contract: ${SHIP_DOC}). Only if it's clear, write the ship command per the contract
   (.uilab/ship.mjs or the project's own script) and "ship" in project.json, then run ONLY \`<command> --status\`. Never ship,
   build, deploy or push. Unclear → skip it and say so in the summary (the Ship button can set it up later).
7. Summary for the user: what the lab now shows (groups, pages, frames, data variants), the checks, and the ship state.
${reopened(i)}`;

  const shipSetupTask = (i: Item, cfg: AgentConfig) => `## Task #${i.n} (id ${i.id}) — project task, no element
Set up "Ship to live" for this project. The lab never builds or deploys by itself: its Ship button runs the PROJECT's own
ship command and follows its output. Write that command now.

The contract (read it fully): ${SHIP_DOC}
1. Find out how this project really goes live: read its README/AGENTS.md/docs, package.json scripts, CI/deploy files, git
   log of past releases, existing deploy or build scripts. Reuse what exists; never invent a deploy target. If you can't
   tell where or how it goes live, finish with status "question" and ask the user.
2. Write the ship script inside the allowed paths (${cfg.allow.join(", ")}) — e.g. .uilab/ship.mjs — implementing
   \`--status\` (read-only) and the ship run exactly per the contract: ship committed HEAD only, checks before touching live,
   verify live serves the new build, print ::step / ::plan / ::fail / ::shipped, record what is live.
3. Add "ship": { "command": "<how to run it from the project root>", "label": "<short button label>", "target": "<where live is>" }
   to .uilab/project.json (keep every other key).
4. Run ONLY \`<command> --status\` to prove it works. Never run the ship itself, never deploy, build or push: the user presses the button.
${reopened(i)}`;

  /** How far the lab's map is behind the code: commits since the last rescan that changed the project (not .uilab,
   *  not the lab's own task commits, which keep the map in sync themselves). */
  let map: { mappedAt?: string; behind?: number } = {};
  const refreshMap = async () => {
    if (!(await gitReady)) return;
    const since = q.mappedAt ? await git.logSubjects(`${q.mappedAt}..HEAD`) : null;
    map = { mappedAt: q.mappedAt, behind: since?.filter((s) => !/^uilab #\d+:/.test(s)).length };
    o.onChange();
  };
  void refreshMap();
  /** A project the lab never set up (no project.json yet, no finished set-up task) gets the Set up banner (PLAN #63). */
  const needsSetup = () => !fs.existsSync(path.join(project.uilabDir, "project.json")) && !q.items.some((i) => (i.kind === "setup" || i.kind === "start") && (i.status === "done" || i.status === "accepted"));
  const state = () => ({ items: q.items, runner, map: { ...map, needsSetup: needsSetup() }, git: isRepo });
  /** «Init git» (PLAN #68), on the user's press: first commit of the project as it is, then the queue can run. */
  const initGit = async () => {
    await initRepo(project.root);
    gitReady = openGit();
    await gitReady;
    await refreshMap();
    if (runner.state === "blocked") setRunner({ state: "idle" });
    o.onChange();
    void tick();
    void autoStart();
  };
  void tick();
  /** First open of a project the lab never saw (PLAN #134): Start runs by itself, once, when it's a git repo. */
  const autoStart = async () => {
    // Not under the test runner (UILAB_AUTOSTART=1 forces it), and only with an agent on this machine.
    if ((process.env.UILAB_AUTOSTART ?? (process.env.NODE_TEST_CONTEXT ? "0" : "1")) === "0") return;
    if (!(await o.agents.ready).some((a) => a.ok)) return;
    if (!needsSetup() || q.items.some((i) => i.kind === "start" || i.kind === "setup")) return;
    if (!(await gitReady)) return o.log("start: waits for «Init git»");
    o.log("start: a first open — the agent gets the project running");
    projectTask("start");
  };
  return { state, initGit, add, addEdits, addOptions, projectTask, autoStart, refreshMap, sendItems, edit, remove, unsend, accept, reopen, answer, revert, stop, clear, check, retry, diff: async (id: string, c?: string) => {
    const i = get(id);
    const all = [i.checkpoint, ...(i.rounds ?? []).map((r) => r.checkpoint)].filter(Boolean);
    const sha = c ? all.find((x) => x === c) : i.checkpoint;
    return sha ? git.diffText(sha) : "";
  }, shotsDir: snapDir };
}

function describe(input: any) {
  if (!input || typeof input !== "object") return String(input ?? "");
  const v = input.command ?? input.path ?? input.file_path ?? input.pattern ?? input.image_url ?? input.query ?? Object.values(input)[0];
  return String(v ?? "").replace(/\s+/g, " ").slice(0, 160);
}
