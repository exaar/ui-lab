// Framework adapter contract. A new stack = a new adapter; core and lab UI stay untouched.
// Documented in docs/adapters.md — keep both in sync.

export interface ProjectInfo {
  /** Absolute project root (where the dev-server config lives). */
  root: string;
  name: string;
  /** Absolute path of the project's .uilab folder. */
  uilabDir: string;
  /** The web app's folder relative to `root` ("" = the root itself), e.g. "remote/ui" (PLAN #134). Adapters run it from
   *  there; source stamps, `.uilab` and the agent's paths stay relative to `root`. */
  app?: string;
}

/** Absolute folder of the project's web app. */
export const appDir = (p: ProjectInfo) => (p.app ? `${p.root}/${p.app}` : p.root);

export interface Viewport { w: number; h: number }

/** A page = one route of the running app. */
export interface PageDef {
  id: string;
  name: string;
  /** URL path (+hash for hash routers) relative to the dev server, e.g. "/settings" or "/#/remote". */
  route: string;
  /** Other strings that mean this page (e.g. the literal passed to the app's go('remote')). */
  aliases?: string[];
  viewport?: Viewport;
  file?: string;
  /** Clicks that bring the page into a state (a sheet open, a tab picked) after it loads: CSS selectors, in order. For
   *  stacks without authored frames (adapter-web) a dialog is a page entry with steps. */
  steps?: string[];
  /** Group this screen belongs to (PLAN #75), when the route alone would put it elsewhere. */
  group?: string;
  /** A route template (`/project/[slug]`, `/user/:id`, PLAN #79): the concrete routes it can show. */
  instances?: string[];
}

/** An agent-authored frame in .uilab/frames (a module or a component sheet). */
export interface AuthoredFrameDef {
  id: string;
  name: string;
  kind: "module" | "component";
  /** Path relative to the project root, e.g. ".uilab/frames/volume.frame.tsx". */
  file: string;
  /** Source file the frame showcases, for the tree and HMR mapping. */
  source?: string;
  viewport?: Viewport;
  /** Named exports (states) in the file. */
  states: string[];
}

export interface RunningProject {
  /** Base URL of the dev server with the uilab plugin injected, e.g. "http://localhost:5181". */
  url: string;
  /** URL (relative to `url`) that renders an authored frame. */
  frameUrl(frame: AuthoredFrameDef, state?: string): string;
  stop(): Promise<void>;
  // ── Optional: projects the lab runs and rebuilds itself (adapter-web). Without them the dev server is the adapter's
  //    own business (HMR) and the lab treats it as always ready.
  /** Wait until pending rebuilds/restarts are over; the last build's outcome (null: nothing to build). */
  settle?(): Promise<{ ok: boolean; out: string } | null>;
  /** What the project's own process is doing, for the lab's top bar. */
  app?(): AppState;
  /** Run the project's install command (only on the user's click), then start again. */
  install?(): Promise<void>;
  /** Stop and start the project's process again (after a config change or a crash). */
  restart?(): Promise<void>;
}

export interface AppState {
  state: "unconfigured" | "installing" | "building" | "starting" | "running" | "failed";
  /** One line for the user: what's wrong or what's going on. */
  message?: string;
  /** Tail of the install/build/start output. */
  log?: string;
  /** Commands from .uilab/project.json → dev, shown to the user. */
  install?: string; build?: string; start?: string;
}

export interface FrameworkAdapter {
  id: string;
  /** Can this adapter run the project? Cheap, sync-ish file checks only. */
  detect(root: string): Promise<boolean>;
  /** Boot the project's own dev server with source stamping + the frame bridge injected. */
  start(project: ProjectInfo, opts: {
    port?: number; host?: string; log?: (s: string) => void;
    /** Connect-style middleware from core (frame data, #22–25). Mount it FIRST on the project's dev server. */
    middleware?: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => void;
    /** The project rebuilt (`change`: files changed, frames are out of date) or (re)started (`boot`: frames waiting
     *  on it load now). No HMR. */
    onReload?: (why: "boot" | "change") => void;
    /** app() changed. */
    onApp?: () => void;
  }): Promise<RunningProject>;
  /** Pages/routes. Static discovery first, `.uilab/pages.json` (agent-authored) overrides. */
  discoverPages(project: ProjectInfo): Promise<PageDef[]>;
  /** Agent-authored frames under `.uilab/frames`. */
  discoverFrames(project: ProjectInfo): Promise<AuthoredFrameDef[]>;
  /** Dynamic routes the app has (`/project/[slug]`): pages found at runtime that match one collapse into one frame with
   *  an instance switcher instead of a frame per instance (PLAN #79). Optional. */
  routeTemplates?(project: ProjectInfo): string[];
  /** What the lab's agent must know about projects this adapter runs (added to its rules), and about setting one up. */
  agentNotes?: string[];
  setupNotes?: string;
  /** How a dialog/sheet gets its own frame: an authored .frame.tsx (default) or a pages.json entry with "steps". */
  stateFrames?: "tsx" | "steps";
}
