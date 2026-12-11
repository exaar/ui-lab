# Ship to live

The lab can put accepted changes on the live site with one button, but it never builds or deploys by itself.
It runs the **project's own ship command**, follows its progress, and remembers every run.

## Config

`.uilab/project.json`:

```json
"ship": { "command": "node scripts/ship/ship.mjs", "label": "Ship to live", "target": "example.com/page" }
```

Every project gets the button. Without `ship.command` it opens **set-up**: one click sends a project task
(`kind: "ship-setup"`, `POST /api/ship/setup`) to the agent, which finds out how the project already goes live, writes
the command inside its allowed paths (e.g. `.uilab/ship.mjs`), adds `ship` to `project.json` and proves it with
`--status` only. It never ships by itself; the user presses the button.

## Command contract

The lab runs the command in the project root through a shell, in two forms:

| Call | Must do |
| --- | --- |
| `<command> --status` | Read-only. Print one line `::status <json>` with `{ head, live, commits[], files[], removed[], suites[] }`. `live` is the commit currently deployed and must be in this branch's history. `files` / `removed` = only what would change on live (not the lab's `.uilab`, not docs): commits with none of those show as nothing to ship. |
| `<command>` | Ship `HEAD`: the committed files only, never the working tree. Print the lines below. Exit 0 only when live serves the new build. |

Machine-readable lines (everything else is shown as log):

- `::step <id> <title>` — a step starts; the previous one counts as done.
- `::done <id>` — a step finished.
- `::plan <json>` — what this run ships (same shape as `::status`).
- `::fail <message>` — why the run failed, shown to the user. Say whether live was touched.
- `::shipped <commit>` — live now runs this commit. Required for success. Print it (or `::fail`) last: the lab treats it as the end of the run and stops a command that is still alive 10 s later (`UILAB_SHIP_GRACE_MS`), so a lingering handle can't hang the Ship button.

## What the lab does

- **On open and after queue changes**, it runs `--status`. Done/accepted items whose checkpoint commit is not
  an ancestor of `live` count as unshipped. The button shows `Ship N commits`.
- **Refuses to start** while the agent is working (`sent`/`in_progress`) or while items are `done` but not
  reviewed: their commits are already in `HEAD` and would ship unseen.
- **While a run is going**, the popover shows step chips and the log tail. `Stop` kills the local process
  tree; whatever already runs on a server finishes on its own, so the command's deploy step must be atomic or
  roll back by itself.
- **History.** `.uilab/ships.json` gets one entry per run (never overwritten): steps, plan, items, result,
  shipped commit. The full log goes to `.uilab/ships/<id>.log`. Both are gitignored.

API: `GET /api/ship`, `POST /api/ship` (start), `POST /api/ship/status`, `POST /api/ship/stop`, SSE event `ship`.

## Example: a Next.js site on its own server

A ship script for such a site can work like this:

1. Read the live commit from a file on the server.
2. Diff it against HEAD, keeping deployable paths only. Changed dependencies stop the run.
3. Typecheck the shipped files and run scoped tests.
4. Upload a `git archive` of the files.
5. `next build` in a stage copy of live.
6. Run the E2E suites mapped to the changed paths against the stage build, on data copies. They must end with
   `LIVE UNTOUCHED`, with no FAIL.
7. Deploy with a backup and an automatic rollback.
8. Run live HTTP checks, record the commit, then `git push`.
