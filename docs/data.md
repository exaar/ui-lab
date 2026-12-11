# Frame data (fixtures & variants)

Frames never talk to the project's real backend by default. Core serves the project's API from
`.uilab/fixtures/`, mounted by the adapter as the first middleware of the project's own dev server.
Decisions: PLAN #22–25.

## Config — `.uilab/project.json`

```json
"data": {
  "prefix": "/api/",
  "live": { "url": "http://127.0.0.1:8000", "auth": { "header": "X-Token", "file": "../.secrets/token" } },
  "neverRead": ["/api/speakers"],
  "assets": ["/api/poster/*"],
  "writeReply": { "ok": true, "text": "" },
  "default": "recorded",
  "reads": [{ "method": "POST", "path": "/api/card" }, { "method": "POST", "path": "/api/watchlist", "except": ["on"] }]
}
```

- `prefix` — requests under it are answered by the lab; everything else is the dev server as usual.
- `live` — used for **recording**, recording a single miss, the **Live backend** variant and fetching missing binary assets. `auth.file` is read at call
  time (path relative to the project root); the secret is never written to fixtures or logs.
- `neverRead` — GETs with side effects. Never forwarded, not even while recording.
- `assets` — binary GETs (images). Cached in `fixtures/_assets/` (gitignored), fetched from live on a miss.
- `writeReply` — default answer to every POST/PUT/PATCH/DELETE. **Writes never reach the real backend.**
- `reads` — non-GET calls that only read (RPC-style APIs: a title card, a search, a status query). They are treated
  exactly like GETs: recorded, replayed, live, misses. Their fixture is keyed by the query **and the scalar top-level
  fields of the JSON body** (`api/card[id=tt1&part=meta&type=movie].post.json`); array/object fields don't key it.
  `except`: a body carrying one of these fields is a write after all (`watchlist {id}` reads, `{id, on}` writes).
  Who decides: the agent, from the server code (Rescan). Everything not listed stays a stubbed write.

Query params match the fixture's `[k=v]` as saved (characters a file name can't hold, like `:`, are `_`). A date or
timestamp value matches any recorded date (an exact one wins), so ranges like `from=<4 months ago>&to=<today>` keep
working the next day.

`prefix` may be a list when the app's parts call different API roots: `"prefix": ["/api/tools/", "/api/billing/"]`.

## Layout

```
.uilab/fixtures/
  recorded/                       base: real GET answers ("Re-record from live" rewrites it)
    _variant.json                 { name, description, recordedAt, source }
    api/status.json               GET /api/status
    api/rows[kind=watchlist&offset=0&limit=20].json   GET with query params that must match
  playing/                        a variant
    _variant.json                 { name, description, extends: "recorded", delay?: ms }
    api/nowplaying.json           overrides just this endpoint; the rest comes from `extends`
    api/btn.post.json             reply to POST /api/btn (instead of writeReply)
  _assets/                        binary cache (gitignored)
```

A fixture file is the JSON body as-is, or a wrapper for more control:

```json
{ "$status": 503, "$delay": 1500, "$body": { "error": "down" } }
```

Lookup for a request in variant V: V → V.extends → … → `recorded`. In each folder the file whose
`[params]` all match the request wins (more params = more specific; a file without params matches any
query). `_variant.json` `delay` slows every answer of the variant (loading states).

## Variants (written by the agent)

A variant is a named data situation worth seeing next to the others: playing / paused / device off /
offline / empty list / slow network. Rules:

1. Derive from the recording: copy the recorded file and change only what makes the situation.
2. Override only the endpoints that differ; `extends` provides the rest.
3. Follow the app's own types (e.g. a shared `contracts/` types file, the API client's response type).
4. `name` is what the human sees in the frame header — short, in the project's language; `description`
   says what's special in one line.
5. Files are hot: saving a fixture reloads every frame on that variant (and on variants extending it).
6. Data the page carries inline (any web project whose build bakes it into the HTML): a variant is a build. Its
   `_variant.json` holds `"env"` for the build command (`dev.build` with `{variant}` runs once per variant, see
   docs/adapters.md → "Any web project"); the folder may hold fixtures too for the API calls the page still makes.

## Live backend

With `data.live` set, every page's variant picker also offers **Live backend** (variant id `live`): GETs go to
the live backend fresh on every request, nothing is saved, `neverRead` still applies and writes are still
answered by the lab. When live can't answer, the recording does.

## Misses

A read (GET or a declared read) no fixture answers gets a 404 and becomes a **miss** of the frame that asked (the bridge adds
`x-uilab-frame`). The frame header shows "N not recorded"; with `data.live`, **Record** fetches that one read
into `recorded/` and the frames reload. A miss disappears as soon as anything answers it (a recording or a
fixture the agent wrote).

## How a frame picks its variant

The lab puts `?uilab-variant=<id>` in the frame URL. The bridge adds `x-uilab-variant` to every
fetch/XHR of the app; images fall back to the Referer. No header → `data.default`.
Which variant each frame shows and extra page copies live in `.uilab/canvas.json`.

## Lab API

| | |
|---|---|
| `GET /api/data` | variants, default, recording state, last recording report, `misses: [{ path, variant, frame }]` |
| `POST /api/data/record {seconds}` | record live GETs made by frames for N s (frames reload twice) |
| `POST /api/data/record-one {path, method?, body?}` | record one read (a miss) from live into `recorded/` |
| `GET /api/canvas` | `{ frames: { id: { variant } }, copies: [{ id, of, variant }] }` |
| `POST /api/canvas/variant {id, variant}` | switch a page frame's variant |
| `POST /api/canvas/copy {of, variant?}` | add a copy of a page → `{ id, frames }` |
| `DELETE /api/canvas/copy?id=` | remove a copy |
