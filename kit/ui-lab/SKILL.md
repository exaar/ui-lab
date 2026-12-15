---
name: ui-lab
description: Use when the user wants to see, comment on or tweak a project's UI in UI Lab.
---

# UI Lab

UI Lab opens a project's **live web UI** on a canvas in the browser (React + Vite and Next.js with links to the source;
any other web UI — plain HTML/JS, Python- or server-rendered pages — after Set up; not desktop apps). The user clicks elements and
leaves comments; the lab runs an agent CLI (Claude Code or Hermes) headless on each comment, checks the result, takes
before/after screenshots and makes one git commit per task (Revert undoes it). You don't do the edits yourself: the
lab's own agent does, inside the lab. The user can also change things by hand in Comment/Edit mode (key C):
the element card has Options (ready-made looks), plain-word corrections, palette colours, Remove, text in place, Draw on
the screen, live in the frame; «Apply» makes one queue item, the lab writes literal changes itself and sends the rest to
its agent (docs/editor.md).

## Open a project

- With the `uilab` MCP tools: `open_project` with the project's absolute path (plus `group`, an id or name, when the user
  means one part of a bigger project, e.g. one tool of a site; `lab_status` lists the groups). It starts the lab (closing one on another
  project), opens a browser tab and returns the lab URL plus what it shows.
- Without MCP: `uilab open <project-path>` (keeps running; `--no-open` skips the browser tab). The lab is at
  http://localhost:4870 and stops by itself 30 min after the last lab tab closes.
- The project must be a git repository (checkpoints are commits). A folder that isn't one opens with an «Init git» banner:
  the user reviews what the first commit would hold and presses it — never init or commit for them unasked. Uncommitted
  changes in the files the agent may edit block the queue until they're committed or stashed — tell the user, never stash
  or commit for them unasked.
- The top bar's app status shows the project's app the lab runs (`GET /api/app`) with Restart app; Project menu →
  Restart lab restarts everything. A lab task that finds the app down restarts it itself (`POST /api/app/restart`).
  Dependencies install only when the user presses Install there.

## First time on a project: Start

`needsSetup: true` in `open_project` / `lab_status` means the lab has never seen this project. Its agent **starts** it by
itself (a few minutes): gets the app showing and looking real with sample data, without approvals. It asks only when
nothing can be shown without the user (e.g. a login) — relay it with its choices and `answer` with the user's pick. A fresh clone shows «Install» in the lab's
top bar first (never install for the user). Start ends with next-task cards in the lab; the full map of every screen,
dialog and API call (`set_up_project`, 15–30 min on a big app) is usually one of them.
Later, when the code changed outside the lab, `rescan_project` (or Project menu → Rescan) does the same for what changed.

## The queue

- Element comments come from clicks in the lab. General comments (whole project, e.g. "dark theme everywhere"):
  `add_comment` with `send: true`, or the lab's queue panel. An element comment can't be made over MCP: tell the user
  to click the element in Comment/Edit mode (key C).
- Every Send picks the agent and model (`agent`: `claude` / `hermes`, `model`: e.g. `sonnet`, `opus` — empty = the
  agent's own default). Items run one at a time.
- An item stuck in `sent` with a `blocked` field won't start: tell the user the reason (usually their own uncommitted
  changes) — never commit or stash for them — then call `send` again once they've dealt with it.
- `list_queue` shows status: `needs_answer` = the agent asked something → relay the question, then `answer`. `done` →
  the user reviews in the lab, then `accept` or `reopen` with a note; `revert` undoes every commit of the item.
- Never edit files in `.uilab/queue.json` or `.uilab/snapshots/` by hand.

## Install / trouble

The lab's log: `uilab-<port>.log` in the OS temp folder (`open_project` shows its tail when the lab fails to start).
Installed from its GitHub repo: `git clone <repo>`, `npm ci`, `npm link`, then `uilab kit` (this skill + the MCP server
for every agent found) and `uilab doctor` (Node ≥ 22.18, git, Chrome or Edge for screenshots, agents, kit). Update:
`git pull && npm ci && uilab kit`. Docs in the repo: `docs/agents.md` (queue, runners, HTTP API), `docs/adapters.md`,
`docs/data.md`, `docs/ship.md`.
