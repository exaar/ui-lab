# Framework adapters

UI Lab core and the lab UI know nothing about a specific stack. Everything stack-specific lives in an
**adapter** implementing `FrameworkAdapter` (`packages/core/src/adapter.ts`). Adding a stack = writing one
adapter and registering it in `packages/core/src/cli.ts` (`ADAPTERS`). Core and lab UI stay untouched.

Rich adapters (React + Vite, Next) give source links, component frames and HMR. Everything else runs through the
universal **web adapter** (last section): the agent writes how the project runs into `.uilab/project.json`, no code.

Optional parts of the contract, for adapters that run the project themselves: `RunningProject.settle/app/install/restart`,
`start` options `onReload/onApp`, and `FrameworkAdapter.agentNotes/setupNotes/stateFrames` (extra agent rules, an extra
Set up step, and whether dialogs get `.frame.tsx` files or pages.json `steps`).

Reference implementation: `packages/adapter-react-vite`.

## Contract

```ts
interface FrameworkAdapter {
  id: string;                                   // "react-vite"
  detect(root): Promise<boolean>;               // cheap file checks: can I run this project?
  start(project, { port, host, log, middleware }): Promise<RunningProject>;
  discoverPages(project): Promise<PageDef[]>;   // routes → page frames
  discoverFrames(project): Promise<AuthoredFrameDef[]>; // .uilab/frames/*.frame.tsx
}

interface RunningProject {
  url: string;                                  // project dev server with the uilab plugin
  frameUrl(frame, state?): string;              // URL that renders an authored frame
  stop(): Promise<void>;
}
```

## What `start()` must provide

The adapter boots the project's **own** dev server (its own tool version and config) and adds:

1. **Source stamping.** Every element written in the project's source carries
   - `data-uilab-src="src/file.tsx:line:col"` (where the JSX is written; 1-based column),
   - `data-uilab-name="Owner › Tag"` (owning component and element name),
   - `data-uilab-nav="<target>"` when a navigation target is statically visible
     (e.g. `onPress={() => go('commands')}`, `<Link to="/x">`, `href="/x"`).
   Library components get the attributes too; most pass `data-*` through to the DOM.
   react-vite: `stamp.ts`, a pre-transform with `@babel/parser` + `magic-string`, project files only.
2. **The frame bridge** (`packages/bridge/src/bridge.ts`) injected into every HTML page, before app code.
   It reads its frame id from `window.name` (the lab sets the iframe name) and speaks the
   postMessage protocol in `packages/bridge/src/protocol.ts`. Nothing else is needed from the adapter.
3. **An authored-frame host**: `frameUrl(frame)` must render a `.uilab/frames/*.frame.tsx` file with the
   project's own document head (theme classes, meta, global CSS). react-vite serves
   `/__uilab/frame.html?file=…&state=…`, built from the project's `index.html` with its entry script
   swapped for a generated entry that renders every named export as a labeled state.

4. **Frame data**: mount `opts.middleware` (from core, see `docs/data.md`) as the FIRST middleware of the
   project's dev server, before its own proxy rules. react-vite: `configureServer` → `middlewares.use`.

The target project is never modified except inside `.uilab/`.

## Pages

Pages the adapter doesn't declare are **found at runtime**: when a frame reports a nav target that no page frame shows
(a `data-uilab-nav` stamp, a same-origin link, a Play-mode navigation, or a tab of an ARIA tab bar whose sibling tab
already names a known page), the lab reports it via `POST /api/pages/found {to, name, from}`. Since PLAN #138 a new
screen is only **remembered** (`canvas.json` → `seen`) and never becomes a frame by itself: the frame just navigates, and
the map task (Start's «Show every screen» card, Set up, Rescan) gets the list and declares the pages; pages found by
older labs (`canvas.json` → `found`) stay on the canvas. In a project with groups
(docs/agents.md → Groups) a found page only joins the group of the reporting frame `from`: a global nav doesn't pull the
whole site in (PLAN #78). A found route that matches a **route template** (`adapter.routeTemplates()`, e.g. Next's
`app/project/[slug]/page.tsx` → `/project/[slug]`, or a pages.json page whose route has `[x]` / `:x`) becomes one page with
`instances` instead of a page per instance (#79); the frame header switches between them (`POST /api/canvas/instance`). They live in `.uilab/canvas.json`
→ `found`; a bare nav name gets a route shaped like the known pages (`remote` ↔ `/#/remote` ⇒ `home` → `/#/home`).
Not pages: a jump to an element on the same page (`/posts/x#heading`, footnotes; a hash that names an element id,
unless the project's own routes use such hashes) and links the dev server can't serve as HTML (404/410, a feed or
other file). Found pages like that from older labs are dropped once at start.
Declared pages win once the agent adds them to pages.json. When the app renames a route but keeps the old one working
(tab key `search`, pages.json still says `/#/commands`), the page frame boots with a tab selected that its route doesn't
name; the bridge reports that key once (`current`) and the lab records it as an alias of the page
(`POST /api/pages/alias {frame, alias}` → canvas.json `aliases`), so the screen isn't found a second time. A name another
declared page answers to is never taken.

`discoverPages` resolution order:

1. `.uilab/pages.json` — authored by the agent when static discovery can't see the router
   (custom/hash routers). Format:
   ```json
   { "pages": [ { "id": "remote", "name": "Remote", "route": "/#/remote",
                  "aliases": ["remote", "/"], "file": "src/screens/remote.tsx",
                  "viewport": { "w": 390, "h": 844 } } ] }
   ```
   `route` is a path (+hash for hash routers) on the dev server. `viewport` matches the kind of app: 390×844 for a
   phone app, 1280×800 for a desktop site (Set up picks it from the code, not from this example). `aliases` are other strings that mean
   this page — literal arguments of the app's own `go()` / `navigate()`, used to map flows.
2. Static router scan (react-vite: react-router `path:` / `<Route path>`).
3. Fallback: a single `/` page.

## Authored frames (`.uilab/frames/*.frame.tsx`)

Storybook-CSF-like: a default export with static metadata, named exports are states.

```tsx
export default {
  title: "TouchPad",
  kind: "component",            // "module" | "component"
  source: "src/screens/touchpad.tsx",
  viewport: { w: 390, h: 1080 },// width is kept; height grows to content
  wrapper: Shell,               // optional provider wrapper
  stateHeight: 300,             // optional fixed height per state (for fill-the-parent components)
  layout: "column",             // or "row"
};
export const Arrows = () => <TouchPad … />;
export const Disabled = () => <TouchPad … isDisabled />;
```

The metadata is read **statically** (literals only), so the lab never executes project code in Node.
Files without `.frame.` in the name (e.g. `_env.tsx` helpers) are ignored by discovery.

A state that throws renders its error in place, the other states still render. Any uncaught error in a frame (pages
too) reaches the lab through the bridge (`error` message) and shows as a red **Error** chip on the frame: a frame
never just stays blank. The usual cause is a missing provider: give `wrapper` everything the app's root provides.

## Flows between screens

Three sources, merged by the lab:

- static `data-uilab-nav` stamps and same-origin `<a href>` (reported by the bridge with element positions);
- runtime navigation in **Play mode** (`pushState`/`replaceState`/`popstate`/`hashchange`), attributed to
  the last pressed interactive element;
- learned flows persisted in `.uilab/flows.json` (written by the lab server when Play mode discovers one).

The arrows and the camera following a Play-mode navigation to its screen show only in **Flow** mode (top bar, key F; off
by default).

## Canvas layout

The server lays frames out in rows; the user's drags are saved per project in the browser. Whenever the layout is
computed (open, a Rescan, new frames), a frame that would lie on another (or on its title) moves right, next to it;
that covers saved positions gone stale after frames changed size. Nothing is rearranged while the user drags: moving
one frame never moves another.

## Element resolution in the bridge

The bridge resolves a click to **every stamped JSX level** above the DOM node, nearest first. For React it
walks the fiber tree (`__reactFiber$…` → `.return`), reading `data-uilab-src` from each fiber's props — so
a usage site survives even when a project component doesn't forward props (`<Key id="home">` → the lab
still offers `remote.tsx:538`). The lab shows the chain as breadcrumbs. Non-React stacks fall back to DOM
stamps. Inspect mode hit-tests through `pointer-events: none` (disabled controls are selectable).

Elements rendered many times from one JSX location (lists, tabs) are identified as `src::key`
(aria-label or text), so a learned flow sticks to the right instance.

## Next.js (`packages/adapter-next`)

Detected when `package.json` depends on `next` and the project has a `next.config.*` or an `app/`/`pages/` dir.
Checked before react-vite (a Next repo may carry vite for vitest). Webpack dev only, no Turbopack.

- **Dev server.** The project's own `next dev` runs as a child on `port + 1` (or `dev.upstreamPort`), output in
  `.uilab/next-dev.log`. Its state (`starting/running/failed`) and a Restart are in the top bar's app status; a
  start waits until the port is free (a stopped `next dev` may still hold it). `next.config.*` is never edited: `src/preload.cjs` is passed via `NODE_OPTIONS --require`
  and wraps Next's internal `loadConfig()` to prepend the stamping loader (`src/loader.cjs`, the same
  `stampJsx` as react-vite) to the webpack rules, and to switch the dev badge off.
- **Front door.** `core/src/proxy.ts` (shared with the web adapter) listens on `port`: the core middleware (frame data) first, then the dev server.
  HTML gets `<script async src="/__uilab/bridge.js">` right after `<head>`. It must be an async *external*
  script: React 19 hydration skips those in `<head>` but not an inline one. For the same reason the bridge
  mounts its overlay as the last child of `<body>` and sets cursors through its own stylesheet, never on
  `<html>`. The HMR websocket is piped raw.
- **Session.** `.uilab/project.json` → `dev.cookie {name, command}`: the command prints a cookie value (a
  locally signed login, for example). The proxy adds it to every request, and `.uilab/.session` holds
  `name=value` for `data.live.auth` (gitignored). `dev.env` is extra env for `next dev`. `dev.blank` lists
  paths (with a trailing `*` for prefixes) answered with an empty 200, for analytics scripts.
- **Pages.** `.uilab/pages.json` if present, otherwise every static `page.*` under `app/` or `src/app/`. Route
  groups are flattened, while dynamic, parallel and private folders are skipped. A route may carry a query
  (`/tools/crm?tab=log`), and the bridge's `here()` keeps the query minus `uilab-variant`.
- **Not yet.** Authored `.frame.tsx` sheets (they need a route host inside the app) and the pages router scan.


## Any web project (`packages/adapter-web`, PLAN #64–73)

The fallback: it takes every project the rich adapters didn't detect, so the lab never refuses to open a folder. Until
Start (or Set up) has written `.uilab/project.json` → `"dev"`, every frame shows a "not set up" page and the Start banner is up.
A project without a web UI at all (a desktop app) is reported by Set up as "not a web UI"; the lab can't show it.

```jsonc
"dev": {
  "static": ".uilab/build/{variant}",            // a folder of HTML the lab serves, per data variant (or a fixed folder)
  "build": "python .uilab/build.py {out}",       // writes it: before serving, after every change; {out} = .uilab/build/<variant>
                                                 // with {variant} in it: once per variant, env from fixtures/<v>/_variant.json "env"
  "start": "python app.py --port {port}",        // or: the project's own server ({port} and env PORT = the port the lab picked)
  "port": 8000, "ready": "/health",              // a fixed port when start can't take one · what answers once it's up
  "restartOnChange": true,                       // a change restarts the server (servers that don't reload by themselves)
  "watch": ["src/**", "templates/**"],           // what counts as a change (default: the whole project; gitignored files never count)
  "install": "pip install -r requirements.txt",  // offered as a button in the app status, runs only on the user's press
  "env": { "APP_ENV": "demo" }
}
```

- **Front door** (`core/src/proxy.ts`, shared with Next): core's frame data first (writes stubbed), then the server or the
  folder. HTML gets the bridge as an *inline* script first in `<head>` (it must run before any app code to see the app's
  own DOM writes), and the page's Content-Security-Policy (header or `<meta>`) is dropped — inside the lab only.
- **Lifecycle** (`GET /api/app`, the top bar's app status): `unconfigured → building → starting → running`, or `failed`
  with the output's tail. Changes under `watch` (never gitignored files, never `.uilab/` except a helper script the build or
  start command names) rebuild or restart, then every frame reloads (SSE `reload`). A build that keeps changing tracked
  files stops after a few rounds instead of looping. `RunningProject.settle()` lets the queue wait for the rebuild: its
  outcome counts as a check named `build`, and `/api/agent/check` looks at the new build.
- **No source stamps.** The bridge anchors a click on the DOM: `src` = `dom:<css selector>` (an id, else
  `tag.class:nth-of-type` from the nearest id), plus the element's HTML. With `sites` on (this adapter) it also wraps the DOM
  insertion APIs (`innerHTML`, `appendChild`, `insertBefore`, `append`, `insertAdjacentHTML`, …) and records the caller's
  `url:line:col` per inserted element: the anchor's `site`. The agent's task quotes the lines around it as the frame got
  them, so it can search the project for them. The lab says "Not linked to code" on such elements.
- **States** are pages, not `.frame.tsx`: a pages.json entry may carry `"steps"`, CSS selectors the lab clicks after the
  page loads (`{"id": "details", "route": "/", "steps": ["#open"]}`). Screenshots replay them too.
- **State across reloads** (bridge): Play-mode clicks since load are kept per frame in sessionStorage; a reload after a
  rebuild loads the URL they started from, replays them and the scroll. One that finds nothing to click → "State not
  restored" on the frame. A frame's own Reload button starts fresh.
- **An app that rewrites its URL on load** (`/` → `/#t=now`) gets that URL as an alias of its page (bridge `navigate`
  with `boot: true`), not a new page.
