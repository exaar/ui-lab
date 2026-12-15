# UI Lab — Plan

**Status (2026-12-11):** M1–M3, M6, M7, M7.5, M8, M8.5 (Groups) and Ship are built; M6–M8 gates closed by the
owner. M9 clean room: two fresh-agent runs on Windows passed (React+Vite+Tailwind 3, Next pages router + MDX) and
the friend's test on his own Windows machine went well. Published 2026-12-11 as **UI Lab** (public repo, fresh history;
the development history stays in a private archive). Left: a live macOS run. Next: M10 Redesign, decided in #112–137.

## What it is

A local "Claude Design for your real code". The user asks their agent to open a project in UI Lab; the lab boots
the project's own dev server, shows its **live UI** (pages, dialogs, components) as frames on a canvas, the user clicks
elements and leaves comments, the lab's agent edits the real source with a checkpoint per task, the frames update.
Closing the tab stops the lab.

Decision numbers are stable (code and docs cite them as `PLAN #N`); gaps are retired decisions, listed at the end.

## Decisions

### Product and audience

| # | Decision |
|---|----------|
| 1 | Built for its owner first, designed to go open source. Separate project, own repo. |
| 13 | Public repo, MIT, name **UI Lab** (CLI `uilab`). `main` is protected: changes land through pull requests that pass CI on Windows and macOS. |
| 36 | Project-agnostic: anything specific to one project (ship scripts, frames, pages, fixtures) lives in that project's repo/`.uilab`, never in ui-lab. |
| 39 | **Product form:** a standalone tool (CLI + local lab web app) plus a thin **agent kit** (skill + MCP server). Not an agent framework or plugin; works with any agent. |
| 42 | **Platforms:** Windows + macOS; Linux best-effort. Process control, browser lookup and paths are cross-platform (`platform.ts`). |
| 43 | **MVP audience:** the owner + a friend who each give the GitHub link to their own agent; it installs the lab and opens their own projects. Opening a project = "ask your agent". |
| 44 | **Tests:** queue state machine, rounds, scope check, checkpoints/revert on a temp repo, runners with a fake agent, browser e2e; before every commit and in GitHub Actions on Windows + macOS. |
| 45 | **Clean-room proof:** a fresh agent with no help installs the lab from the README and sets up an unfamiliar open-source project; then the friend; then publish. |
| 55 | **No demo mode:** the lab runs only on a real project; `examples/basic` is the smallest one (tests + first try). |
| 17 | **On-demand lifecycle:** started when asked, stops on command or after an idle timeout (30 min, no lab tab). No always-on service. |

### Canvas and frames

| # | Decision |
|---|----------|
| 2 | Source of truth = the **live code** of the target project. No detached mockups. |
| 3 | Infinite **canvas** of frames + **tree** sidebar (pages → modules → components). |
| 15 | Canvas = React Flow; each frame is an **iframe** at a real viewport size. Lab chrome = HeroUI + Tailwind; don't hand-roll what exists. |
| 9 | Frames are **hybrid**: pages auto-discovered; dialog/sheet/component frames authored by the agent in `.uilab/`. |
| 21 | Queue = collapsible dock on the canvas (Q); the comment card floats next to the selected element. |
| 34 | **The canvas follows the app:** nav targets with no frame are ~~added at runtime~~ remembered at runtime (#138; `canvas.json` → `seen`, older `found` frames stay); in-page anchors and links the app can't serve are not pages. The agent keeps `.uilab` in sync with new pages/dialogs. |
| 35 | A frame's app can't steal keyboard focus from the lab. |
| 38 | Authored frames size to portalled content (an open modal/sheet). |
| 56 | **A frame never fails silently:** Error chip, per-state errors, "N not recorded" with one-click Record. |
| 20 | **Flows between screens:** navigating elements draw arrows to the frame they open; **Play mode** (P) uses the app inside a frame. |
| 111 | **Flow mode, off by default** (F): off = no arrows, Play navigates inside the same frame; on = arrows, and a Play tap that opens another framed page moves the camera there (#20). Frames never overlap when the lab lays them out (open, Rescan, new frames), stale saved positions included; nothing is rearranged while the user drags. A `.uilab/` created by a failed first start is removed. |
| 32 | **Rounds, never overwritten:** every agent pass over an item is its own round (request, model, log, summary, checks, checkpoint, before/after shots). |
| 33 | **Versions of a screen:** frame header → Versions: every state the lab produced for that screen, newest first, compare with the round's own before. |

### Data

| # | Decision |
|---|----------|
| 10 | Frames run on fixtures by default, with a per-frame Live backend variant. |
| 22 | Base = a one-time **recording of real GET responses**; the agent derives **named variants** (playing / paused / empty…). |
| 23 | **Writes never reach the real backend**, in any mode: the lab answers with a plausible OK. "Live" only means fresh GETs. |
| 24 | Recording takes quiet GETs only (never side-effecting reads); JSON fixtures committed, binary assets gitignored and re-fetched. |
| 25 | **A frame = page + data variant**; the same page can sit on the canvas several times with different variants. |
| 58 | **Reads that aren't GETs** are declared in `data.reads` and recorded/replayed like GETs; every other write stays stubbed. |
| 71 | Variants for inlined data can be a build/start command + env, not only recorded fixtures. |

### Agent and queue

| # | Decision |
|---|----------|
| 5 | **Comment queue:** send one, a selection or all. |
| 11 | Agent-agnostic core: the queue is exposed over a local HTTP API + MCP server. |
| 12 | Lifecycle draft → sent → in progress → done → accepted / reopened, plus needs answer and failed. Items run **strictly one at a time**. |
| 28 | **Needs answer:** on an ambiguous comment the agent asks; the user answers on the card, the same session continues. |
| 29 | **Agent scope:** allowed paths in `.uilab/project.json`; anything outside is reverted and the task fails. No installs, builds or deploys by the agent. |
| 30 | **Checkpoints:** one commit per task on the current branch, `uilab #N: …`, never pushed. Revert = `git revert`. |
| 31 | Self-check per task: the project's checks, console errors from the frame, before/after screenshots (headless Edge/Chrome). |
| 40 | **The agent lives inside the lab:** Send spawns the agent CLI headless and the lab drives the loop. |
| 41 | **Runner per agent** behind one interface (`docs/agents.md`): Claude Code and Hermes now, others later. No agent name in core. |
| 47 | **General comment:** an item with no element (whole project). The card thread is the conversation; no chat panel. |
| 57 | **Rescan:** an agent task that maps the code as it is now into `.uilab` (only `.uilab`); the project menu marks a map that's behind. |
| 59 | **Agent + model picker** on every Send and project task; the last choice is remembered. |
| 60 | Claude Code runner: `claude -p --output-format stream-json`, prompt on stdin, auto permission mode + an allowlist; the lab's own rails unchanged. |
| 61 | **Install:** `git clone` → `npm ci` → `npm link` → `uilab kit` → `uilab doctor`. An npm package only when published. |
| 62 | **MCP server = stdio `uilab mcp`** on the official SDK, proxying the running lab and starting one when none runs. |
| 63 | **Set up project:** an unmapped project opens at once with a banner; the Set up task (= Rescan on an empty `.uilab` + checks, notes, ship) runs only on the button. |
| 18 | `.uilab/` lives in the target project: its map, frames and fixtures are committed; the queue, snapshots and logs are gitignored. |
| 37 | **Ship button in every project:** without a ship command it sets one up (agent, proven with `--status`); the user ships. |

### Any web project

| # | Decision |
|---|----------|
| 8 | `uilab open <path>` boots the project's own dev server with the lab's plumbing; the project is modified only inside `.uilab/`. |
| 64 | **Any web UI is in the MVP**, not only React+Vite / Next (the friend's project is a Python-built single-page dashboard). |
| 65 | **Two adapter tiers:** rich built-in adapters (React+Vite, Next: source stamps, component frames, HMR) and one **universal proxy adapter**; for the latter the agent writes the config in `.uilab/project.json`, never code. |
| 66 | No adapters generated as code at runtime; new frameworks get real, tested adapters in this repo post-MVP. |
| 67 | **Desktop apps are out**, for good. |
| 68 | **No git → «Init git»** on the user's consent; nothing leaves the machine. |
| 69 | **Unstamped elements:** anchor = selector + text + HTML + screenshot; the bridge records the JS line that inserted the element where it can. |
| 70 | **No HMR → rebuild + reload** after every round and on watched-file changes. |
| 72 | Dependencies install only on the user's click. |
| 73 | **State survives a reload:** URL, scroll and the click path are replayed; "state not restored" when they can't be. |

### Groups (big repos)

| # | Decision |
|---|----------|
| 74 | **Project = the whole repo, split into Groups** (one lab, one `.uilab`; each tool of a site, the public site…). |
| 75 | A group = routes + the folders of its code; Set up / Rescan propose groups, the user renames, merges and moves screens. |
| 76 | **Edit scope follows the group;** shared files allowed but flagged, with screenshots of the other groups' affected screens. |
| 77 | **Open = focus on a group;** other groups' frames load only when visited. |
| 78 | Runtime-found pages stay inside the reporting frame's group. |
| 79 | **One frame per route template** with an instance switcher. |
| 80 | Ship stays one per project; the button names the groups its commits touch. |
| 81 | `data.prefix` can be a list; notes and checks exist per group on top of the project's. |
| 82 | Unclaimed screens → group **Other**; Set up places screens by meaning first. |
| 83 | General comments are scoped to the focused group, with a «This group / Whole project» switch. |
| 84 | **Fewer than two groups → no group UI.** The lab's own interface gets a bigger redesign later, separate work. |
| 85 | Components are listed per group; ones used by several groups go to **Shared**. |
| 86 | **«All» view** shows every group's row, frames loading as they scroll into view. |

### Visual editor

The editor works; how it works for the user is redone in the UI Lab redesign (#110). Until then every edit is assumed
to go through the agent; the direct write path stays as is.

| # | Decision |
|---|----------|
| 49 | **Hybrid write path:** an edit that maps onto a literal at the stamped source is written directly (no agent); anything else goes to the agent as an exact spec. |
| 50 | **Tokens first:** the project's own scale (Tailwind theme, CSS variables); arbitrary values as an escape hatch. |
| 52 | **Instance vs component:** this usage by default, «All N» edits the component. |
| 53 | **Manual edits are history too:** Apply → one queue item with a round, shots, checkpoint and Revert. |
| 88 | The editor is for someone who **judges by eye**, not a designer: nothing in the main UI needs a CSS word. Out: free positioning, inserting elements (a comment to the agent). |
| 89 | **Direct manipulation** in the frame: drag among siblings, resize, Delete, double-click text, palette swatches; all live. |
| 90 | **Choices instead of knobs:** ready-made looks + a set of plain-word corrections. |
| 91 | The CSS property panel survives only behind «Details (CSS)». |
| 92 | No separate inspector: the element card holds the comment box and the edit actions. |
| 93 | **Drawing on the screen** (arrow, pen, box, text) to mark changes. |
| 94 | Edits stay pending and live until **Apply**. |
| 95 | The looks are called **Options** («variant» = data variant, «Versions» = screen history). |
| 96 | **Corrections:** palette swatches; Size, Space inside, Space between, Text weight, Corners; one click = one step on the project's scale. |
| 97 | Options: Denser / Airier / Louder / Calmer at once; «Ask agent» adds 2–3 previews-only looks. |
| 98 | **A drawing goes to the agent** (screenshot with marks + the elements each arrow touches + the comment); nothing written from it directly. |
| 99 | **Three canvas modes:** Navigate, Comment/Edit (with the Draw toggle), Play. |
| 100 | Drag only among siblings; moving into another block = an arrow in a drawing. |
| 101 | «Details (CSS)» opens the old property panel on the right. |
| 102 | «Applies to: This one · All N», the other instances outlined. |
| 103 | **One card = one queue item:** only edits → Apply; edits + comment/drawing → Queue / Send, one commit. |
| 104 | **Keys:** H (and Space) Navigate, C Comment/Edit, P Play, D Draw, F Flow, Q queue. The lab opens in Navigate. |
| 105 | Pending edits pile up across elements; one Apply applies them all. |
| 106 | Projects without source links: Apply always goes through the agent, and the card says so. |
| 108 | The element card is the selection card, improved, never replaced. |
| 109 | Edit actions sit under the DOM path, corrections folded under «Adjust», «Details (CSS)» at the bottom. |
| 110 | **M8 closed on technical function;** the editor's UX is redone in the redesign, not before the MVP. |

### Redesign (M10)

| # | Decision |
|---|----------|
| 112 | **The redesign is for a stranger:** a first-time user understands the lab without being told (first run, hints, plain labels). |
| 113 | **Scope = the whole lab interface:** top bar, tree, canvas, queue, element card, modes, the editor's UX (#110) and groups' UI (#84). Server and bridge change only where they slow the interface. |
| 114 | **Speed first:** frames load fast, many frames on the canvas stay smooth, panning and dragging never lag, and a frame never reloads without a visible reason. Startup is already fast. |
| 115 | **Hybrid layout:** canvas and selection work like a design tool (Figma); the agent's work (queue and conversation) is a permanent panel, like a chat-first builder, not a hidden dock. |
| 116 | **Process:** 2–3 static mockups on real screens → the owner picks → decisions here + GLOSSARY → built in pieces, one PR each with tests; speed fixes land before the new layout. |
| 117 | **Layout A:** screens left, tools at the bottom centre, the element card floats next to the element; the agent's work stays a separate window over the canvas, like today's queue (how it squares with #115: open). |
| 118 | **No silent reloads:** changes that hot-update in place stay automatic; anything else that would reload a frame shows «Code changed · Reload» on it. Frames touched by a just-finished agent task reload by themselves. |
| 119 | **Only visible frames are live:** a frame off screen freezes into its last screenshot and comes back alive (URL, scroll, clicks replayed, #73) when it returns. |
| 120 | The element card keeps comment, path and source line plus one row of quick changes; Options, Adjust and Details (CSS) move under «More», nothing removed. The quick changes themselves are redone (current ones rejected). |
| 121 | **One Send** plus a «Collect, send later» switch; comments can be written while the agent works. |
| 122 | The first mockups' look was rejected as generic AI-made UI. **Visual direction: between a colour-grading tool (neutral grey with no tint, dense, numbers in mono, colour only for state) and a quiet pro tool (Linear / Figma UI3: no decoration, hierarchy from type and spacing).** |
| 123 | The agent window floats over the canvas, open by default, movable and resizable; Q folds it into a strip that still shows status and the current step. |
| 124 | **The quick-change buttons are out** (unclear effect until pressed, crooked steps, wrong actions, cheap look); replaced by #126. |
| 125 | **Dark (graphite) and light themes from day one:** one set of design tokens, every component reads only tokens. |
| 126 | **Direct manipulation replaces quick changes:** drag an edge = size, drag the hatched gap = space between, Alt+drag = space inside, double-click = text; the value shows while dragging and snaps to the project's scale; a hint line names each gesture; colours from the project's palette under «More». |
| 127 | **Selection = white + black double outline** (visible on any screen, adds no colour); primary buttons are neutral, no colour accent. |
| 128 | Agent window (default top right): running task with live log, review items with before/after and Accept / Reopen / Revert, queue, folded history, general comment box. Element card: path, source line, comment, «More», «Send». |
| 129 | **The lab stays a browser tool the user's agent opens on a folder**, never a separate desktop app; the bar for speed and responsiveness is the closest desktop competitor. |
| 130 | **Kept as differentiators:** approvals as they work today (the agent doesn't ask per action inside the lab's rails; the user is asked only when something is broken or blocked), Versions with rollback and before/after compare, the project split into screens and elements (components), Flow mode over screens, Ship to live. |
| 131 | **Warm agent session:** the agent starts when the lab opens and lives between tasks; each task is still its own turn with its own checkpoint and Revert; within a session the agent remembers earlier tasks; after 10 idle minutes it stops and the next task starts fresh. Claude Code first, Hermes after a check. |
| 132 | A comment written while the agent works joins the queue; the running task's card has «Add to current task», which reaches the agent mid-turn. |
| 133 | **Build order, one PR each, the owner checks between:** 1) speed (narrow subscriptions, zoom through CSS, heavy work paused while the camera moves, built lab UI instead of a dev server, «Code changed» instead of silent reloads, frames in their own process); 2) warm agent session; 3) design system with both themes + the new layout. |
| 134 | **«Start» replaces the first Set up** (supersedes #63 for a new project): the lab scans the repo itself first (React+Vite / Next apps in any subfolder, not only the root, their ports, a server of the user's already on it); the agent says in one line what it is about to do, saves a run recipe in `.uilab/project.json` (prepare, install with inputs/outputs, servers with port), and the lab, not the agent, installs (skipped when the inputs didn't change), starts, waits until ready and puts one frame on the canvas; next open = the recipe, no agent. Target: about 3–4 minutes. Mapping screens and recording data become next-task cards (#135), not a gate. |
| 135 | **Next-task cards:** every agent task ends with 2–3 cards in the agent window: a title of about four words as the user would ask, one quieter line (what and where), a real clip of the element; a click queues it as a task. |
| 136 | **One question only when it isn't obvious** (several apps, no dev script, an unusual start, a busy port): options are real ways to run it, the agent's pick first, each saying what runs and what the frame will show. ~~(e.g. sample data / as is / live)~~ → #138. A failed start keeps step, command, reason and output tail; the repair finds the cause, proposes, and asks before changing how the project installs or runs. Sample data stays in `.uilab/fixtures`, never in the project's code. |
| 137 | Build order after speed (#133 1): **Start + next-task cards** (#134–136), then the warm agent session, then the design system + new layout. |
| 138 | **Open like Onlook, minus the approvals** (owner's clean-run check): Start never asks where the data comes from: it writes sample fixtures itself for every screen and what opens from it (cards, dialogs, search); it asks only when nothing can be shown without the user (a login, a secret). Next-task cards are UI changes the agent recommends plus «Show every screen»; never data chores (fixtures, variants), which belong to the task at hand. Every task asks only when the answer changes what gets built, otherwise does the obvious thing and says what it assumed. A screen reached inside a frame (tab, link, Play) never spawns a frame by itself: the frame navigates, the lab remembers the route for the map task. |
| 139 | **Phone view:** one switch in the top bar puts every page frame inside a phone (iPhone 16 Pro, 402×874; one list of devices in `lab-ui/src/devices.ts`, more go there), and a frame can override it in its header (follow / Safari / Home Screen / own size). Two looks: **Safari** (status bar + bottom address bar, a shorter screen) and **Home Screen** (full screen; a page with viewport-fit=cover gets the phone's safe areas through its own `env(safe-area-inset-*)` rules, rewritten by the bridge since a frame can't get them from the browser). Component sheets keep their own size. The phone is drawn in CSS (no device images in the repo). A view preference: kept in the browser, nothing in `.uilab`. |
| 140 | **Restarts without an agent:** the top bar's app status covers every adapter (Next's `next dev`, Vite, any web project) with state, log tail and «Restart app»; a dev server that dies shows as failed there instead of frames failing silently. Project menu → «Restart lab» restarts the lab and the dev server on the same ports, the queue kept. A start waits for its port to be free. A lab task that finds the app down restarts it through the lab API itself, never asks the user to. |

## Milestones

- **M1 Shell · M2 Engine · M2.5 Data · M3 Queue + agent loop** — built (canvas, react-vite adapter, fixtures and
  variants, rounds, checkpoints, versions).
- **M6 Trust** — built: progressive frame loading, error chips, misses + Record, Live variant, tests + CI.
- **M7 Any agent** — built: runners (Claude Code, Hermes), model picker, agent kit (skill + MCP), Set up, general
  comments, `uilab doctor` / `kit`.
- **M7.5 Any web project** — built: `adapter-web` (proxy, rebuild + reload, state replay, unstamped anchors), Init git,
  install on click.
- **M8 Editor** — built, closed (#110).
- **M8.5 Groups** — built (`core/src/groups.ts`, group focus, scoped edits, Shared, «All»).
- **Ship to live** — built (docs/ship.md).
- **M9 Clean room** — in progress. Done: two fresh-agent runs on Windows (install from the README in ~1 min; open, Set
  up and an element comment end to end on a Vite 5 + Tailwind 3 app and on a Next 13 + MDX blog; every lab bug found
  was fixed), the friend's test on Windows, published. Left: a live macOS run.
- **M10 Redesign** — decided (#112–138). Speed, part 1 built: per-frame store slices, no-op updates skipped, zoom
  through CSS, pointer off frames while the camera moves, one message listener, the lab UI served built, frames out
  of process, no silent reloads (fixtures compared by content; Vite's own full reloads held; «Code changed · Reload»;
  frames touched by a finished task reload by themselves). Start + next-task cards built (#134–136: apps in subfolders
  found, Install for a fresh clone, Start on the first open with one question, next cards). Next: freezing
  off-screen frames (#119), the warm agent session, the design system + new layout.

**Post-MVP:** Codex and other runners, phone access (open a frame on a phone, comment
from it), more rich adapters (Vue, Svelte…, #66), free positioning / inserting elements, live render of old versions
(#33).

## Retired decisions

4 → #65 (React+Vite only) · 6, 48 → #88 (editor scope) · 7 → post-MVP (phone) · 14, 16, 19, 46, 54 (v0 scope, shell
prototype, build process, M6 priority, milestone order: done) · 26, 27 → #41, #59
(Hermes-only runner, fixed model) · 51 → #91–92 (right-side inspector) · 87 (one site's migration: that project's
business) · 107 → #110 (M8 gate).
