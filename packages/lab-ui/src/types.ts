// Domain types: what the lab server (packages/core) serves.

export type FrameKind = "page" | "module" | "component";

export interface FrameDef {
  id: string;
  kind: FrameKind;
  name: string;
  /** Route for pages (auto-discovered), e.g. "/remote". */
  route?: string;
  /** Source file that defines the frame's root. */
  file: string;
  viewport: { w: number; h: number };
  position: { x: number; y: number };
  /** Agent-authored frames live in .uilab/frames; pages are discovered. */
  origin: "discovered" | "authored";
  dataMode: "fixtures" | "live" | "none";
  /** URL of the frame relative to the project's dev server. */
  url: string;
  /** Other strings that mean this page (literal args of the app's go()/navigate()). */
  aliases?: string[];
  /** Named states in an authored frame file. */
  states?: string[];
  /** Data variant the frame runs on (.uilab/fixtures/<variant>). */
  variant?: string;
  /** Extra copy of a page (same route, usually another variant): id of the frame it copies. */
  copyOf?: string;
  /** Clicks (CSS selectors) that open this page's state after load (pages.json "steps"). */
  steps?: string[];
  /** Group (PLAN #74–87); unset when the project has no groups. "shared": a component several groups use (usedBy). */
  group?: string;
  usedBy?: string[];
  /** Route template page (#79): known instances and the one shown; url "" = none seen yet. */
  instances?: string[];
  instance?: string;
}

/** A part of the project (core/src/server.ts GroupInfo). "other" / "shared" are the lab's own (virtual). */
export interface GroupInfo { id: string; name: string; routes: string[]; files: string[]; virtual?: boolean }
export const OTHER = "other";
export const SHARED = "shared";

/** A read no fixture answered (core/src/data.ts); method/body only for declared non-GET reads. */
export interface Miss { path: string; variant: string; frame?: string; method?: string; body?: string }
export interface VariantInfo { id: string; name: string; description?: string; extends?: string; recordedAt?: string; files: number }
export interface RecordReport { at: string; saved: string[]; assets: number; errors: string[] }
export interface DataState {
  enabled: boolean; default: string; variants: VariantInfo[]; recording: boolean; live: boolean; lastRecord?: RecordReport;
  /** GETs no fixture answered, per frame (core/src/data.ts). */
  misses?: Miss[];
  /** Server push only: variants whose fixture files just changed / everything must reload. */
  changed?: string[]; reload?: boolean;
}

export interface Session {
  project: { name: string; root: string; adapter: string; /** The web app's folder in the repo, e.g. "remote/ui" (PLAN #134). */ app?: string };
  /** Project dev server (with the uilab plugin). */
  devUrl: string;
  frames: FrameDef[];
  /** Two or more groups, else empty (#84). */
  groups?: GroupInfo[];
  /** Group in focus or "all" (#77, #86). */
  focus?: string;
  data?: DataState;
  queue: QueueState;
  ship?: ShipState;
  agents?: AgentsState;
  /** The project's own process, when the lab runs it itself (any web project); null otherwise. */
  app?: AppState | null;
}

/** core/src/adapter.ts AppState. */
export interface AppState {
  state: "unconfigured" | "installing" | "building" | "starting" | "running" | "failed";
  message?: string; log?: string; install?: string; build?: string; start?: string;
}
/** What «Init git» would commit (core/src/git.ts previewInit). */
export interface InitPreview { repo: boolean; files: number; bytes: number; top: { name: string; files: number }[]; secrets: string[]; big: { path: string; mb: number }[] }

/** Agent CLIs found on this machine (core/src/agents.ts) and the one used when none is picked. */
export interface AgentInfo { id: string; name: string; ok: boolean; version?: string; error?: string; models: string[] }
export interface AgentsState { list: AgentInfo[]; preferred?: string }
/** Agent + model for the next Send (PLAN #59); empty model = the agent's own default. */
export interface AgentPick { agent?: string; model?: string }

/** Ship to live (core/src/ship.ts, docs/ship.md). */
export interface ShipStep { id: string; title: string; state: "run" | "ok" | "fail" }
export interface ShipRunInfo {
  id: string; startedAt: number; finishedAt?: number; ok?: boolean; error?: string; shipped?: string;
  steps: ShipStep[]; plan?: { commits: string[]; files: string[]; removed: string[]; suites: string[] };
  items: { id: string; n: number; text: string }[]; lines?: string[];
}
export interface ShipState {
  configured: boolean; label: string; target?: string;
  live?: string; pending?: { commits: string[]; files: number; suites: string[]; items: string[]; groups?: string[] };
  statusError?: string; checking: boolean;
  current: ShipRunInfo | null; history: ShipRunInfo[];
}

/** A flow learned in Play mode: element `src` in frame `from` navigated to `to`. Persisted in .uilab/flows.json. */
export interface LearnedFlow { from: string; src: string; label?: string; to: string }

/** What a click on an element inside a frame resolves to. */
export interface Anchor {
  frameId: string;
  /** "file:line:col" stamped by the adapter's source plugin. */
  src: string;
  /** Human label, e.g. "DPad › button.up". */
  label: string;
  tag: string;
  domPath: string;
  text?: string;
  /** Enclosing JSX levels, nearest first (from the bridge's fiber walk). */
  parents?: ChainLevel[];
  /** Full JSX chain at the click, nearest first, and which level is selected (0 = what was clicked). */
  chain?: ChainLevel[];
  /** DOM-stamped element to screenshot for the selected level ("file:line:col::key"). */
  host?: string;
  level?: number;
  /** Unstamped element (src "dom:<selector>", PLAN #69): its markup and the script line that inserted it. */
  html?: string;
  site?: string;
}
export interface ChainLevel { src: string; label: string; tag: string; host?: string; html?: string; site?: string }

export type QueueStatus = "draft" | "sent" | "in_progress" | "needs_answer" | "done" | "accepted" | "reopened" | "failed";

export interface DiffFile { path: string; add: number; del: number }

export interface QueueItem {
  id: string;
  n: number;
  anchor: Anchor;
  text: string;
  status: QueueStatus;
  createdAt: number;
  sentAt?: number;
  startedAt?: number;
  finishedAt?: number;
  /** Git checkpoint created after the agent processed this item. */
  checkpoint?: string;
  diff?: DiffFile[];
  /** Live agent log lines while in progress, summary after. */
  log: string[];
  agentSummary?: string;
  note?: string;
  question?: string;
  /** Answers to pick from (PLAN #136), the agent's pick first. */
  choices?: { label: string; description?: string }[];
  /** What the agent would do next (PLAN #135); a click queues one. */
  next?: NextTask[];
  answer?: string;
  error?: string;
  revertedBy?: string;
  shots?: { before?: string; beforeFrame?: string; after?: string; afterFrame?: string };
  checks?: { name: string; ok: boolean; out: string }[];
  /** What the current round was asked: the comment, a reopen note or an answer. */
  request?: string;
  requestKind?: RoundKind;
  agent?: string;
  model?: string;
  /** Finished earlier rounds, oldest first (never overwritten). */
  rounds?: Round[];
  /** Project-level task without an element: first set-up / rescan of the project's map / write the ship command. */
  kind?: "start" | "setup" | "rescan" | "ship-setup" | "options";
  /** «Ask agent» for Options (PLAN #97): the looks the agent proposed. */
  options?: { name: string; why?: string; changes: { label: string; css: Record<string, string>; tw?: string }[] }[];
  /** The user's comment that came with editor edits / a drawing. */
  comment?: string;
  drawing?: { marks: DrawingPayload["marks"]; shot?: string };
  /** Group the comment is about (#76, #83); unset = whole project. */
  group?: string;
  /** Other groups the change of shared files touched, with their screens after it (#76). */
  affects?: Affect[];
}
export interface NextTask { title: string; line?: string; frame?: string; src?: string; task?: "setup" | "rescan"; pic?: string }
export interface Affect { group: string; name: string; files: string[]; shots: { frameId: string; name: string; url?: string }[] }

export type RoundKind = "comment" | "reopen" | "answer";
export type Shots = { before?: string; beforeFrame?: string; after?: string; afterFrame?: string };
export interface Round {
  k: number;
  kind: RoundKind;
  request: string;
  agent?: string;
  model?: string;
  outcome: QueueStatus;
  startedAt?: number;
  finishedAt?: number;
  log: string[];
  summary?: string;
  error?: string;
  question?: string;
  checkpoint?: string;
  revertedBy?: string;
  diff?: DiffFile[];
  checks?: { name: string; ok: boolean; out: string }[];
  shots?: Shots;
  affects?: Affect[];
}

/** How far the lab's map is behind the code: commits since the last rescan (undefined = never rescanned). */
export interface MapState { mappedAt?: string; behind?: number; /** Never set up in the lab (PLAN #63). */ needsSetup?: boolean }
export interface QueueState { items: QueueItem[]; runner: RunnerState; map?: MapState; /** The project is a git repository (else «Init git», PLAN #68). */ git?: boolean }
export interface RunnerState { state: "idle" | "working" | "blocked"; itemId?: string; reason?: string; agent?: string; model?: string }

/** PLAN #99: "pan" = Navigate, "inspect" = Comment/Edit (with Draw on top), "interact" = Play. */
export type CanvasMode = "inspect" | "pan" | "interact";

// ── Visual editor (PLAN #48–53)
export type { ElementInfo } from "@uilab/bridge/protocol";
export interface Token { name: string; value: string }
/** core/src/tokens.ts */
export interface Tokens {
  tailwind: false | number; spacing?: string;
  colors: Token[]; text: Token[]; weight: Token[]; radius: Token[]; shadow: Token[]; leading: Token[]; tracking: Token[];
}
/** core/src/edit.ts Change */
export interface EditChange { prop: string; label: string; from: string; to: string; css: Record<string, string>; tw?: string; group?: string; token?: string }
export interface EditLevel { src: string; label: string; count: number; comp: boolean }
/** An element's pending edits in one scope (becomes a core EditSpec on Apply). */
export interface PendingEdit {
  key: string; frameId: string; anchor: Anchor; scope: "instance" | "all";
  levels: EditLevel[]; className: string; all: string | null;
  changes: Record<string, EditChange>;
  text?: { from: string; to: string };
  props?: Record<string, { from: string | number | boolean | null; to: string | number | boolean }>;
  move?: { from: number; to: number; siblings: { src?: string; label: string }[] };
  /** «Remove» (PLAN #89): take the element out. */
  remove?: boolean;
}

// ── Drawing (PLAN #93, #98)
export type DrawTool = "pen" | "arrow" | "box" | "text";
export interface Mark {
  id: string; kind: DrawTool;
  /** Frame document px: pen = the stroke, arrow/box = [start, end], text = [where]. */
  pts: [number, number][];
  text?: string;
  /** Arrow ends: the elements under them (filled in by the frame). */
  from?: { src: string; label?: string } | null; to?: { src: string; label?: string } | null;
}
/** What goes with a queue item: the marks, their SVG (frame px) and what each arrow points at. */
export interface DrawingPayload { frameId: string; w: number; h: number; svg: string; marks: { kind: DrawTool; text?: string; from?: string; to?: string }[] }
