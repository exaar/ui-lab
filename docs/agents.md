# Agents

The queue lives on the lab server (`.uilab/queue.json`, gitignored). On Send the lab itself runs an agent CLI headless
and drives the loop (PLAN #40); any agent can also read and steer the queue over HTTP or the MCP server. Decisions:
PLAN #11, #12, #26–32, #39–43, #47, #57, #59–63.

## Lifecycle

Each pass over an item is a **round** (`item.rounds[]`, current round in the item's top-level fields): what it was asked
(`request` / `kind`: comment, reopen, answer), agent and model, log, summary, checks, checkpoint (+ `revertedBy`), diff
and screenshots under `snapshots/<item>/r<k>/`. A round is archived, never overwritten, when the next one starts. Revert
undoes every checkpoint of the item, newest first. `GET /api/queue/<id>/diff?c=<sha>` shows any round's diff.

```
draft ──Send──► sent ──► in_progress ──► done ──Accept──► accepted
  ▲                          │   │         │
  │                          │   └► needs_answer ──Answer──► sent (same session)
  └──── reopened ◄── Reopen ─┴──── failed   └──Revert──► reopened (git revert commit)
```

Strictly one task at a time, in send order.

## Runners

Core knows agents only through `Runner` (`core/src/agents.ts`): `detect()` (CLI on PATH + version), `start(turn)` →
a child process, `parse(line)` → events (`text`, `tool`, `tool_error`, `note`, `result {text, sessionId}`), `models`
(picker suggestions), `launchedUs()` (the agent that started the lab is the default). A new agent = one more Runner.
Windows `.cmd` shims (npm installs) and process trees go through `core/src/platform.ts`.

| | Claude Code (`claude`) | Hermes (`hermes`) |
|---|---|---|
| turn | `claude -p --output-format stream-json --verbose --permission-mode auto --allowedTools … --disallowedTools … [--model m] [--resume id]`, prompt on **stdin** | `hermes chat --query-file <prompt> --format stream-json [-m m] --source tool -t terminal,file,vision --in <project> [--resume id]` |
| permissions | auto mode decides; the allowlist (Read/Edit/Write, `npm run`, `npx`, `node`, `curl`, the first word of each check) carries the loop where auto isn't available (logged as a ⚠ note); git commands that change state are denied | Hermes' own |
| models | default, `sonnet`, `opus`, `fable`, `haiku`, any id | default, `claude-sonnet-5-5[1m]`, `claude-opus-5-5[1m]`, any id the configured provider takes |
| started-by env | `CLAUDECODE=1` | `HERMES_AGENT=true` |

- **Send** creates a batch with the picked agent + model (PLAN #59; empty model = the agent's own default). The first
  task of a batch starts a session; the following tasks, fix rounds and answers resume it.
- Project tasks (no element, `item.kind`, edit only `.uilab/**` except ship-setup):
  - `start` — **Start** (PLAN #134): runs by itself, once, on the first open of a project with no `.uilab/project.json`
    (a git repo, an agent on the machine; not under the test runner unless `UILAB_AUTOSTART=1`). It gets the app
    showing and looking real in minutes: says what it's about to do, writes the run recipe for a stack without a rich
    adapter, and fills the frames with sample fixtures by itself when the data comes from a server (PLAN #138: no
    approvals; it asks only when nothing can be shown without the user, e.g. a login). It ends with next-task cards:
    the full map (`setup`) when screens are missing, the rest are UI changes it recommends, never data chores. `POST /api/project/start`.
  - `setup` — the full map (PLAN #63): pages, frames, data reads and fixtures, `agent.allow/checks/notes`, and the ship
    command when it's clear. `POST /api/project/setup`; offered as a next-task card after Start.
  - `rescan` — Project menu → Rescan project (`POST /api/project/rescan`) brings `.uilab` in line with code that changed
    outside the lab. A finished setup/rescan stores HEAD (`mappedAt`); `queue.map.behind` = commits since then outside
    `.uilab`, not counting the lab's own `uilab #N` commits.
  - `ship-setup` — writes the project's ship command (docs/ship.md).
- **General comments** (PLAN #47): an item with no element (`anchor.frameId = "project"`), e.g. "dark theme
  everywhere". No before/after screenshots; the agent checks the frames it touches.
- `POST /api/agent/check {id, frame?, src?}` reloads a frame headless → console errors + screenshots.
- The agent ends with `UILAB_RESULT {"status":"done|question|failed","summary","question","choices","next","anchor"}`.
  `choices` (with a question, PLAN #136): up to 4 `{label, description}`, the agent's pick first, shown as buttons; the
  answer is the label (free text still works). `next` (with done, PLAN #135): up to 3 `{title, line, frame?, src?,
  task?}` cards under the finished task; a click queues it (`task: "setup"|"rescan"` runs that project task, anything
  else becomes a general comment). A card with `frame` + `src` gets a clip of that element.
- Per task the lab: snapshots the working tree → runs the turn → **scope check** (`agent.allow` globs; anything
  outside → all changes of the task restored, task failed) → **checks** (`agent.checks`; on failure one automatic fix
  round, then restore + failed) → **after screenshot** → **commit** `uilab #N: <comment>` with only the task's files,
  never pushed.
- A question restores any edits made before asking (questions come before edits).
- Refuses to start while tracked files inside the agent's scope have uncommitted changes (they'd end up in the agent's
  commit): the runner shows "blocked" with a Retry, and MCP `send` / `list_queue` put the reason on each waiting item
  (`blocked`). Files the lab writes itself (`.uilab/canvas|flows|queue.json`, `.uilab/*.log`, `.session`, snapshots,
  recorded fixtures) never block a task and never join its commit.
- Stop kills the process tree and restores the task's changes. Each turn is capped at 25 min (project tasks: 60).
- The tests run the whole loop with `core/test/fake-agent.mjs`, once as a plain runner and once behind a fake `claude`
  shim on PATH (the real Claude Code path: argv, stdin, stream, resume).

## Config — `.uilab/project.json`

```json
"agent": {
  "allow": ["src/**", ".uilab/**"],
  "checks": [
    { "name": "typecheck", "run": "npm run typecheck" },
    { "name": "tests", "run": "npx vitest related --run --passWithNoTests {files}", "when": "src/" }
  ],
  "notes": ["project-specific rules for the agent prompt"]
}
```

`{files}` = the task's changed files (project-relative) under `when`; the check is skipped if none. Without `checks`:
the project's `typecheck` script, else `npx tsc --noEmit` when it has a tsconfig, else none. Set up writes this block.

## Groups (PLAN #74–87)

A big project (one repo, several parts: tools of a site, an admin area, the public site) is split into **groups** in
`.uilab/project.json`. One repo is still one project, one lab and one `.uilab`; groups decide what the canvas shows and
what a comment's agent may edit. With fewer than two groups the lab looks and behaves as before.

```json
"groups": [
  { "id": "billing", "name": "Billing",
    "routes": ["/tools/billing"],
    "files": ["src/app/tools/billing/**", "src/app/api/billing/**"],
    "notes": ["Billing rule …"], "checks": [{ "name": "billing tests", "run": "npx tsx --test scripts/test/billing.test.ts" }] },
  { "id": "public", "name": "Public site", "routes": ["/", "/project", "/contacts", "/admin"], "files": ["src/app/page.tsx", "src/app/project/**"] }
]
```

- **routes**: path prefixes; `/tools/crm` covers `/tools/crm`, `/tools/crm/…` and `/tools/crm?tab=…`; `/` only the
  root; a trailing `*` is a plain prefix. A page belongs to the group with the longest matching route, unless the user moved
  it (canvas.json `groupOf`, wins) or pages.json gives it a `"group"`. Pages nobody claims are in **Other**.
- **files**: globs of the group's own code. A page's own file (pages.json `file`) also belongs to its group. Everything
  else the app uses is **shared**: which groups use a shared file is found by walking the import graph (relative imports
  and tsconfig `paths` such as `@/*`) up to files a group owns. A file declared for one group that another group's code imports is
  shared in fact (no owner), so the globs don't have to be perfect.
- Authored frames (components) whose source one group uses belong to it; those several groups use are **Shared** (the
  sidebar names who uses each; a group in focus shows the shared ones it uses under its own frames).
- **Agent scope** for a comment in a group: the project's `agent.allow` as the outer bound, then that group's files and
  shared files, never files another group owns (the task fails and is reverted). A round that changes shared files records
  `affects` (the other groups, the files, an after-shot of their screens that use them) and the card shows it.
- A group's `notes` go into its tasks, its `checks` run after the project's. General comments are about the group in focus
  unless sent as «Whole project» (`POST /api/queue {text, group?}`).
- Screens reached at runtime (#34, #138) are remembered for the map task, only within the reporting frame's group (#78). A dynamic route (`/project/[slug]`,
  `/user/:id`) is one page: `"route": "/project/[slug]", "instances": [...]`, the frame header switches the instance.
- Ship stays one per project; its status names the groups the pending files touch.

HTTP: `POST /api/focus {group}` (an id or `"all"`; every open lab tab follows), `POST /api/groups/rename {id, name}`,
`POST /api/groups/merge {from, into}`, `POST /api/groups/move {frame, group}`, `POST /api/canvas/instance {id, route}`.
`GET /api/session` carries `groups` and `focus`; frames carry `group` (and `usedBy`, `instances`, `instance`).
CLI: `uilab open <path> --group <id>`. MCP: `open_project {path, group}` (id or name), `add_comment {text, group}`.

## HTTP API (for any agent)

| | |
|---|---|
| `GET /api/health` · `GET /api/version` | `{ ok, clients }` · lab code version (`stale: true` = restart the lab after an update) |
| `GET /api/session` · `GET /api/frames` | project, dev server URL, groups, frames (pages + authored) with positions · frames only |
| `GET/POST /api/flows` | learned screen-to-screen flows (`{ from, src, label, to }`) |
| `POST /api/pages/found` · `POST /api/pages/alias` | pages the frames revealed at runtime (docs/adapters.md → Pages) |
| `/api/data*`, `/api/canvas*` | frame data variants, recording, misses, page copies (docs/data.md) |
| `GET /api/queue` | `{ items, runner, map, git }` (`map.needsSetup`, `map.behind`; `git: false` = not a repository yet) |
| `POST /api/queue {anchor?, text, send?, agent?, model?}` | add a comment (takes the "before" screenshot); no anchor = general comment |
| `PATCH /api/queue/:id {text}` · `DELETE /api/queue/:id` | edit / delete |
| `POST /api/queue/send {ids, agent?, model?}` | send (agent: `claude` / `hermes`; model: an alias or id, empty = the agent's default) |
| `GET /api/agents` | agents found `{ list: [{id, name, ok, version, error, models}], preferred }` |
| `POST /api/project/{setup,rescan} {agent?, model?}` · `POST /api/ship/setup` | project tasks |
| `POST /api/shutdown` | stop the lab (the MCP server switching projects) |
| `GET /api/app` | the project's own app the lab runs (any web project, Next's `next dev`, Vite): `{state, message, log, install, build, start}` |
| `POST /api/app/restart` · `POST /api/app/install` | start it again (the top bar's app status → Restart app; the lab's agent calls it when the app is down) · run `dev.install` (the lab UI only offers Install on the user's press; agents never call it) |
| `POST /api/restart` | restart the whole lab on the same ports, the project's dev server included (Project menu → Restart lab) |
| `POST /api/queue/edits` | visual editor «Apply»: `{edits: EditSpec[], agent?, model?}` → one item (docs/editor.md) |
| `GET /api/tokens` | the project's design tokens for the editor (Tailwind 4 theme; docs/editor.md) |
| `GET /api/project/git` · `POST /api/project/git` | «Init git»: what the first commit would hold `{repo, files, bytes, top, secrets, big}` · do it (the user's press only) |
| `POST /api/queue/:id/{unsend,accept,reopen,answer,revert,stop}` | `reopen {note}`, `answer {answer}` |
| `GET /api/queue/:id/diff` | the checkpoint's diff (text) |
| `POST /api/queue/clear` · `POST /api/queue/retry` | clear the queue · retry a blocked runner |
| `POST /api/agent/check {id, frame?, src?}` | headless reload of the task's (or another) frame → `{consoleErrors, element, frame, found}` screenshot paths |
| `GET /api/shots/:id/:file.png` | before/after screenshots |
| SSE `queue` on `/api/events` | live queue state (also `app`, `reload` after a rebuild, `frames`, `data`, `ship`, `agents`) |

Screenshots: headless Edge (playwright-core, system browser), `.uilab/snapshots/<id>/` (gitignored).

## Agent kit (PLAN #39, #61, #62)

- **Skill** `kit/ui-lab/SKILL.md` — how to open a project, Set up, read and steer the queue. Same file for Claude Code
  (`~/.claude/skills/ui-lab/`) and Hermes (`<hermes home>/skills/ui-lab/`).
- **MCP server** `uilab mcp` (stdio, `@modelcontextprotocol/sdk`): `open_project` (starts the lab detached, log in
  `<tmp>/uilab-<port>.log`; closes a lab on another project), `lab_status`, `list_queue`, `add_comment` (general),
  `send`, `answer`, `reopen`, `accept`, `revert`, `set_up_project`, `rescan_project`. A thin proxy over the HTTP API
  above on `UILAB_PORT` (default 4870). `send` without ids sends every draft/reopened/failed item and retries a blocked
  queue; a sent item that can't start carries `blocked: "<reason, what to do>"` in `send` and `list_queue`.
- If the first `uilab open` of a folder fails to boot, the `.uilab/` it created is removed again (nothing left behind).
- `uilab kit` copies the skill and registers the MCP server with each agent found (`claude mcp add -s user uilab -- node
  <repo>/packages/core/bin/uilab.mjs mcp`, `hermes mcp add uilab --command node --args … mcp`); `uilab doctor` checks it.
