# UI Lab

See your web app's real screens side by side on one canvas, click any button, heading or card, and write what should
change ("make this bigger", "same height as the card next to it"). An AI agent (Claude Code or Hermes) makes the change
in your actual source code, checks it, shows you before/after screenshots and saves it as a git commit you can undo.

It runs on your machine, on your project, with your agent. Nothing is uploaded anywhere. MIT license.

## What you need

- **Windows or macOS**
- **Node.js 22.18 or newer** (`node -v`)
- **git**
- **Chrome or Edge** (the lab uses it for screenshots)
- **An agent CLI:** [Claude Code](https://claude.com/claude-code) or Hermes, logged in
- **A web project in a git repository.** Best with React + Vite or Next.js (a click leads straight to the line of code).
  Any other web UI (plain HTML/JS, pages served by Python or another backend) works after Set up. Desktop apps don't.

## Install

The easy way: give your agent this repo's link and say *"install UI Lab from this repo"*. It runs the steps below.

By hand:

```
git clone https://github.com/exaar/ui-lab
cd ui-lab
npm ci
npm link          # puts the `uilab` command on your PATH
uilab kit         # teaches your agents about UI Lab (a skill + the `uilab` MCP tools)
uilab doctor      # checks Node, git, browser, agents, kit: everything should be green
```

Then **start a new agent session** (agents load new tools at start).

## First run

1. In the new agent session say: *"open ~/code/my-app in UI Lab"*. A browser tab opens at http://localhost:4870
   with your app's pages on the canvas.
2. The first time on a project the lab's agent **starts** it by itself: it says what it's about to do, gets the app
   showing (an app in a subfolder, like `web/` or `remote/ui/`, is found on its own), and when the app's data comes from
   a server it fills the screens with sample data by itself. No approvals along the way. A few minutes. A fresh clone without its dependencies
   shows **Install** in the top bar first.
3. The finished Start leaves 2–3 **next** cards, e.g. *Show every screen*, which maps every screen, dialog and
   component into the project's `.uilab/` folder. Click one to queue it.

No agent at hand? `uilab open <project-path>` does the same from a terminal.

## Using it

**Moving around.** Scroll or drag to move, pinch or Ctrl+scroll to zoom. Drag a screen by its title to put it
elsewhere; nothing else moves.

**Modes** (top bar, or keys):

- **Navigate** `H`: look around. The lab opens in it.
- **Comment/Edit** `C`: click an element to select it and comment on it.
- **Play** `P`: use the app as normal (tabs, menus, forms) inside its screen.
- **Draw** `D`: draw arrows, boxes and notes over a screen for the agent ("move this there").
- **Flow** `F`: arrows between screens; a click in Play that opens another screen then moves the camera to it.
  Off by default.
- **Phone view** (phone icon in the top bar): every screen inside an iPhone, as opened in Safari or from the Home Screen
  (the arrow next to it picks which); a screen's own phone icon overrides it for that screen. Off by default.
- `Q` opens the queue.

**Asking for a change.** In Comment/Edit mode click an element, type what you want and press **Send** (runs now) or
**Queue** (collect several, send later). The queue panel (`Q`) picks which agent and model does the work. For something
about the whole app ("dark theme everywhere") use **General comment** in the queue panel.

**What happens then.** Tasks run one at a time. The card in the queue shows the agent working, then a short summary and
before/after screenshots; the screen on the canvas updates live. Then:

- **Accept**: keep it.
- **Reopen** with a note ("almost, but…"): the same agent continues with full context.
- **Revert**: undo the change (a git revert commit).
- If the agent has a question, the card asks it; answer there.

Every task is one commit in your repo titled `uilab #N: <your comment>`. The lab never pushes.

**Quick edits without words** (Comment/Edit, in the element's card): Options (ready-made looks), size / space / weight /
corner nudges, palette colours, Remove, editing text in place. **Apply** turns them into one queue item, like a comment.

**Going live.** **Ship to live** in the top bar runs the project's own deploy command, if Set up found one (or sets one
up on your press). The lab never deploys by itself.

## Good to know

- **Your files are safe.** The lab itself writes only to `<project>/.uilab/`. Code changes come only from tasks you
  sent, and only inside the folders Set up allowed (`.uilab/project.json` → `agent.allow`). A task that touches anything
  else is rolled back.
- **Commit your own edits first.** If you have uncommitted changes in files the agent may edit, the queue waits
  ("blocked") so your work doesn't end up in the agent's commit. Commit or stash, then press **Retry** in the queue.
  Your agent sees the same reason in `send` / `list_queue`.
- **Not a git repo yet?** The lab shows an **Init git** banner with what the first commit would contain. Nothing happens
  until you press it.
- **It stops by itself** 30 minutes after the last lab tab closes (or Ctrl+C in its terminal).
- **Code changed outside the lab?** A dot appears on the project menu: **Rescan project** updates the map.

## Trouble

- **Run `uilab doctor` first.** It names what's missing.
- **The lab's log** is `uilab-4870.log` in the temp folder (`%TEMP%` on Windows, `$TMPDIR` on macOS). If the lab
  doesn't start, the error is at its end; your agent's `open_project` shows it too.
- **Your agent doesn't know the `uilab` tools:** run `uilab kit` again, then start a new agent session.
- **A screen is blank or shows a red Error chip:** that screen threw an error (usually a provider or data Set up
  missed). Ask your agent to look at it, or leave a comment on it.
- **Port taken:** `uilab open <path> --port 4880 --target-port 5190`.

## Update / remove

- **Update:** `git pull && npm ci && uilab kit` in the `ui-lab` folder, then a new agent session.
- **Remove:**
  - `npm unlink -g ui-lab`
  - `claude mcp remove uilab -s user` and/or `hermes mcp remove uilab`
  - delete the `ui-lab` folder in `~/.claude/skills/` and/or `~/.hermes/skills/`
  - delete the cloned repo
  - projects keep their `.uilab/` folder; delete it to forget the lab there.

## For developers

```
uilab open <project-path> [--group <id>] [--port 4870] [--target-port 5180] [--idle 30] [--no-open]
uilab doctor | uilab kit [claude|hermes] | uilab mcp
npm run typecheck && npm test     # unit, queue loop with a scripted agent, browser end-to-end; CI on Windows + macOS
```

Contributing: `main` is protected. Work on a branch, run `npm run typecheck && npm test`, open a pull request; it
merges only when CI is green on Windows and macOS.

- `packages/lab-ui`: the lab itself (React 19, HeroUI v3, Tailwind 4, React Flow). The lab serves it built, and
  builds it at start when its sources changed; `UILAB_DEV=1 uilab open …` serves it from source with hot reload
  while you work on it.
- `packages/core`: CLI, lab server, HTTP API, queue and agent runners, MCP server
- `packages/adapter-react-vite`, `packages/adapter-next`, `packages/adapter-web`: how projects are started and linked to
  their source
- `packages/bridge`: the script inside every screen
- `examples/basic`: the smallest project the lab can open (used by the tests)
- `kit/ui-lab/SKILL.md`: the skill `uilab kit` installs into each agent

Docs:

- [`docs/agents.md`](docs/agents.md): queue, agent runners, HTTP API, MCP tools, groups
- [`docs/adapters.md`](docs/adapters.md): supporting a stack, pages, flows, any web project
- [`docs/data.md`](docs/data.md): frame data (fixtures, variants, recording)
- [`docs/editor.md`](docs/editor.md): visual edits in the element card
- [`docs/ship.md`](docs/ship.md): Ship to live
- [`PLAN.md`](PLAN.md): every product decision and the road to release
