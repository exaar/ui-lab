// Frame data (PLAN #22–25): the project's API, served to frames from fixtures.
//
//   .uilab/project.json  "data": {
//     "prefix": "/api/",                       // requests under it are ours (or a list: ["/api/tools/", "/api/finance/"])
//     "live": { "url": "http://127.0.0.1:8000", "auth": { "header": "X-Token", "file": "../.secrets/token" } },
//     "neverRead": ["/api/speakers"],          // GETs with side effects: never forwarded, even when recording
//     "assets": ["/api/poster/*"],             // binary GETs: cached (gitignored), fetched from live on a miss
//     "writeReply": { "ok": true, "text": "" },// default answer to POST/PUT/PATCH/DELETE (never forwarded, #23)
//     "reads": [{ "method": "POST", "path": "/api/card" }, { "method": "POST", "path": "/api/watchlist", "except": ["on"] }],
//                                              // non-GET calls that only read (RPC style): treated like GETs —
//                                              // recorded, replayed, live, misses — keyed by their scalar body fields.
//                                              // `except`: a body with one of these fields is a write after all.
//     "default": "recorded"
//   }
//
//   .uilab/fixtures/<variant>/_variant.json    { name, description?, extends? = "recorded", delay?: ms for every answer }
//   .uilab/fixtures/<variant>/api/status.json  GET /api/status — the JSON body as-is, or
//                                              { "$status": 503, "$body": …, "$delay": 800 } for more control
//   …/api/rows[kind=watchlist].json            query params that must match (others are ignored)
//   …/api/card.post.json                       non-GET method (reply instead of writeReply)
//   …/api/card[id=tt1&part=meta].post.json     a declared read: [params] match the query AND the JSON body's scalars
//   .uilab/fixtures/_assets/                   binary cache (gitignored)
//
// Variant per request: header x-uilab-variant (the bridge adds it to fetch/XHR), else the
// `uilab-variant` query of the Referer (images), else data.default. Variant "live" = fresh GETs from data.live
// (nothing saved; writes still stubbed), falling back to the recording. A GET nothing answers is a "miss": the
// lab lists it on the frame (header x-uilab-frame) with a one-click record from live.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type http from "node:http";
import type { ProjectInfo } from "./adapter.ts";

export interface DataConfig {
  /** The first prefix (live probes); `prefixes` holds them all. */
  prefix: string;
  prefixes: string[];
  live?: { url: string; auth?: { header: string; file: string } };
  neverRead: string[];
  assets: string[];
  writeReply: unknown;
  default: string;
  reads: { method: string; path: string; except?: string[] }[];
}
export interface VariantInfo { id: string; name: string; description?: string; extends?: string; recordedAt?: string; files: number }
export interface Miss { path: string; variant: string; frame?: string; method?: string; body?: string }
export interface DataState { enabled: boolean; default: string; variants: VariantInfo[]; recording: boolean; live: boolean; lastRecord?: RecordReport; misses: Miss[] }
export interface RecordReport { at: string; saved: string[]; assets: number; errors: string[] }

const BASE = "recorded";
export const LIVE = "live";
const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return undefined; } };
const glob = (pat: string) => new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");

export function readDataConfig(project: ProjectInfo): DataConfig | null {
  const d = readJson(path.join(project.uilabDir, "project.json"))?.data;
  if (!d) return null;
  return {
    prefix: [d.prefix ?? "/api/"].flat()[0] ?? "/api/",
    prefixes: [d.prefix ?? "/api/"].flat().map(String).filter(Boolean),
    live: d.live,
    neverRead: d.neverRead ?? [],
    assets: d.assets ?? [],
    writeReply: d.writeReply ?? { ok: true },
    default: d.default ?? BASE,
    reads: (d.reads ?? []).map((r: any) => ({ method: String(r.method ?? "POST").toUpperCase(), path: String(r.path), except: r.except })),
  };
}

/** Volatile request params that never key a fixture (cache busters, refresh flags). */
const NOISE = /^(fresh|resume|away|_|t|ts)$/;
/** Params that key a request: the query, plus the scalar top-level fields of a declared read's JSON body. */
function paramsOf(url: URL, body?: string): [string, string][] {
  const out: [string, string][] = [...url.searchParams];
  if (body) {
    let j: unknown;
    try { j = JSON.parse(body); } catch { /* not JSON: query only */ }
    if (j && typeof j === "object" && !Array.isArray(j)) for (const [k, v] of Object.entries(j)) if (["string", "number", "boolean"].includes(typeof v)) out.push([k, String(v)]);
  }
  return out.filter(([k]) => !NOISE.test(k)).sort(([a], [b]) => a.localeCompare(b));
}

/** A param value that is a date or a timestamp (2026-12-11, 2026-12-11T23_59_59.000Z). */
const DATED = /^\d{4}-\d{2}-\d{2}([T ][\d_:.]+Z?)?$/;
/** Characters a file name can't hold (Windows) become "_" — in names written AND in values matched against them. */
const safeName = (s: string) => s.replace(/[<>:"|?*\\/]/g, "_");
/** File name for a request: path segments as folders, matched query params in [..], method suffix. */
function fileFor(pathname: string, method: string, params: [string, string][] = []) {
  const rel = pathname.replace(/^\/+/, "").split("/").map((s) => s.replace(/[<>:"|?*\\]/g, "_")).join("/") || "_root";
  const q = params.length ? `[${safeName(params.map(([k, v]) => `${k}=${v}`).join("&"))}]` : "";
  return `${rel}${q}${method === "GET" ? "" : "." + method.toLowerCase()}.json`;
}

/** onChange(true): frames must reload (a recording finished); onChange(false): state only (a new miss). */
export function createData(project: ProjectInfo, log: (s: string) => void, onChange: (reload: boolean) => void) {
  const dir = path.join(project.uilabDir, "fixtures");
  const assetsDir = path.join(dir, "_assets");
  const cfg = () => readDataConfig(project);
  let recording: { tmp: string; saved: Set<string>; assets: number; errors: string[]; timer: NodeJS.Timeout } | null = null;
  let lastRecord: RecordReport | undefined;
  const misses = new Map<string, Miss>();
  let missT: NodeJS.Timeout | undefined;

  const variants = (): VariantInfo[] => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.endsWith(".new"))
      .map((e) => {
        const meta = readJson(path.join(dir, e.name, "_variant.json")) ?? {};
        let files = 0;
        const walk = (d: string) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) x.isDirectory() ? walk(path.join(d, x.name)) : x.name !== "_variant.json" && files++; };
        walk(path.join(dir, e.name));
        return { id: e.name, name: meta.name ?? e.name, description: meta.description, extends: e.name === BASE ? undefined : meta.extends ?? BASE, recordedAt: meta.recordedAt, files };
      })
      .sort((a, b) => (a.id === BASE ? -1 : b.id === BASE ? 1 : a.name.localeCompare(b.name)));
  };

  const state = (): DataState => {
    const c = cfg();
    // A miss is over once something answers it (recorded here, or a fixture written by the agent).
    for (const [k, m] of misses) if (answered(m)) misses.delete(k);
    return { enabled: !!c, default: c?.default ?? BASE, variants: variants(), recording: !!recording, live: !!c?.live, lastRecord, misses: [...misses.values()] };
  };

  /** variant → its extends chain, nearest first, always ending in the base recording. */
  const chain = (v: string) => {
    const out: string[] = [];
    let cur: string | undefined = v;
    while (cur && !out.includes(cur) && out.length < 8) {
      out.push(cur);
      cur = cur === BASE ? undefined : readJson(path.join(dir, cur, "_variant.json"))?.extends ?? BASE;
    }
    return out;
  };

  /** Best fixture file in one variant folder: all its [params] must match the request; most params wins. */
  const lookup = (variant: string, url: URL, method: string, body?: string): string | null => {
    const have = new Map(paramsOf(url, body));
    const stem = fileFor(url.pathname, method).replace(/(\.[a-z]+)?\.json$/, "");
    const folder = path.join(dir, variant, path.dirname(stem));
    const base = path.basename(stem);
    const suffix = (method === "GET" ? "" : "." + method.toLowerCase()) + ".json";
    if (!fs.existsSync(folder)) return null;
    let best: { file: string; n: number } | null = null;
    for (const f of fs.readdirSync(folder)) {
      if (!f.endsWith(suffix) || (method === "GET" && /\.(post|put|patch|delete)\.json$/.test(f))) continue;
      const name = f.slice(0, -suffix.length);
      const m = name.match(/^(.*?)(?:\[(.*)\])?$/)!;
      if (m[1] !== base) continue;
      const params = m[2] ? m[2].split("&").map((kv) => kv.split("=")) : [];
      // The file holds the value as it was saved (":" → "_"), so compare it that way (2026-08-10T17:00:00Z). A date in a
      // param (from/to of "the last 4 months") changes every day: any date matches a recorded date, an exact one wins.
      let n = 0;
      if (!params.every(([k, v]) => {
        const want = safeName(have.get(k) ?? ""), got = v ?? "";
        if (want === got) { n += 2; return true; }
        if (DATED.test(want) && DATED.test(got)) { n += 1; return true; }
        return false;
      })) continue;
      if (!best || n > best.n) best = { file: path.join(folder, f), n };
    }
    return best?.file ?? null;
  };

  const answered = (m: Miss) => {
    const url = new URL(m.path, "http://x");
    return cfg()?.assets.some((p) => glob(p).test(url.pathname)) ? !!readAsset(url) : chain(m.variant).some((v) => lookup(v, url, m.method ?? "GET", m.body));
  };
  const miss = (m: Miss) => {
    const k = `${m.frame}|${m.variant}|${m.method ?? "GET"} ${m.path} ${m.body ?? ""}`;
    if (misses.has(k) || misses.size >= 200) return;
    misses.set(k, m);
    log(`data: no fixture for ${m.method ?? "GET"} ${m.path}${m.body ? " " + m.body.slice(0, 80) : ""} (${m.variant}${m.frame ? `, frame ${m.frame}` : ""})`);
    clearTimeout(missT);
    missT = setTimeout(() => onChange(false), 300);
  };

  const assetKey = (url: URL) => crypto.createHash("sha1").update(url.pathname + url.search).digest("hex").slice(0, 20);
  const readAsset = (url: URL) => {
    const meta = readJson(path.join(assetsDir, assetKey(url) + ".json"));
    const bin = path.join(assetsDir, assetKey(url) + ".bin");
    return meta && fs.existsSync(bin) ? { type: meta.type as string, body: fs.readFileSync(bin) } : null;
  };
  const writeAsset = (url: URL, type: string, body: Buffer) => {
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, assetKey(url) + ".bin"), body);
    fs.writeFileSync(path.join(assetsDir, assetKey(url) + ".json"), JSON.stringify({ url: url.pathname + url.search, type }));
  };

  const fromLive = async (url: URL, c: DataConfig, method = "GET", body?: string) => {
    if (!c.live) throw new Error("no live backend configured");
    const headers: Record<string, string> = {};
    if (c.live.auth) {
      // Read at call time, never logged or stored (fixtures only hold response bodies).
      const tok = fs.readFileSync(path.resolve(project.root, c.live.auth.file), "utf8").trim();
      headers[c.live.auth.header] = tok;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const r = await fetch(c.live.url.replace(/\/$/, "") + url.pathname + url.search, { method, body, headers, signal: AbortSignal.timeout(20_000) });
    return { status: r.status, type: r.headers.get("content-type") ?? "application/octet-stream", body: Buffer.from(await r.arrayBuffer()) };
  };

  /** A declared read (data.reads) — a non-GET call that only reads. */
  const isRead = (c: DataConfig, method: string, url: URL, body?: string) => c.reads.some((r) => r.method === method && r.path === url.pathname
    && !(r.except ?? []).some((k) => paramsOf(url, body).some(([p]) => p === k)));
  const saveJson = (folder: string, url: URL, method: string, body: string | undefined, text: string) => {
    const f = path.join(folder, fileFor(url.pathname, method, paramsOf(url, body)));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(JSON.parse(text), null, 2) + "\n");
  };

  const send = (res: http.ServerResponse, status: number, type: string, body: Buffer | string, { src = "" }: { src?: string } = {}) => {
    // x-uilab-data says where an answer came from (variant/file, writeReply, asset cache, miss) — for debugging.
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-uilab-data": encodeURI(src) });
    res.end(body);
  };

  /** Connect-style middleware for the TARGET dev server. Mounted by the adapter before everything else. */
  const middleware = async (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => {
    const c = cfg();
    if (!c || !req.url || !c.prefixes.some((p) => req.url!.startsWith(p))) return next();
    const url = new URL(req.url, "http://x");
    const method = (req.method ?? "GET").toUpperCase();
    try {
      // Writes are drained and never leave the lab (#23); a declared read keeps its body as part of its key.
      const body = method === "GET" || method === "HEAD" ? undefined : await new Promise<string>((ok) => {
        let b = ""; req.setEncoding("utf8"); req.on("data", (d) => { if (b.length < 1_000_000) b += d; }); req.on("end", () => ok(b)); req.on("error", () => ok(b));
      });
      const reads = method === "GET" || (method !== "HEAD" && isRead(c, method, url, body));
      const fromReferer = (() => { try { return new URL(String(req.headers.referer)).searchParams.get("uilab-variant"); } catch { return null; } })();
      const variant = String(req.headers["x-uilab-variant"] || fromReferer || c.default);
      const frame = req.headers["x-uilab-frame"] ? String(req.headers["x-uilab-frame"]) : undefined;
      const isAsset = c.assets.some((p) => glob(p).test(url.pathname));
      const blocked = c.neverRead.some((p) => url.pathname === p || url.pathname.startsWith(p.replace(/\*$/, "")));

      // ── Recording: first GET of each request goes live, everything after is served from the new recording.
      if (recording && reads && !blocked) {
        const key = `${method} ${url.pathname}${url.search} ${body ?? ""}`;
        if (!recording.saved.has(key)) {
          recording.saved.add(key);
          try {
            const live = await fromLive(url, c, method, body);
            if (live.type.includes("json")) {
              if (live.status === 200) saveJson(recording.tmp, url, method, body, live.body.toString("utf8"));
              else recording.errors.push(`${key} → HTTP ${live.status}`);
            } else if (live.status === 200) { writeAsset(url, live.type, live.body); recording.assets++; }
            return send(res, live.status, live.type, live.body, { src: "live (recording)" });
          } catch (e) { recording.errors.push(`${key} → ${String(e)}`); }
        }
      }

      // ── Live variant: fresh reads, nothing saved; the recording answers when live can't.
      if (variant === LIVE && reads && c.live && !blocked && !recording) {
        const live = await fromLive(url, c, method, body).catch(() => null);
        if (live) return send(res, live.status, live.type, live.body, { src: "live" });
      }

      // ── Replay: variant chain → base recording.
      if (method === "GET" && isAsset) {
        const a = readAsset(url);
        if (a) return send(res, 200, a.type, a.body, { src: "asset cache" });
        if (c.live && !blocked) {
          const live = await fromLive(url, c).catch(() => null);
          if (live?.status === 200) { writeAsset(url, live.type, live.body); return send(res, 200, live.type, live.body, { src: "asset (fetched)" }); }
        }
        miss({ path: url.pathname + url.search, variant, frame });
        return send(res, 404, "application/json", JSON.stringify({ error: "uilab: asset not recorded" }));
      }
      const variantDelay = Math.max(0, ...chain(variant).map((v) => Number(readJson(path.join(dir, v, "_variant.json"))?.delay) || 0));
      if (variantDelay && !recording) await new Promise((r) => setTimeout(r, Math.min(variantDelay, 30_000)));
      for (const v of recording ? [BASE + ".new", ...chain(variant)] : chain(variant)) {
        const f = lookup(v, url, method === "HEAD" ? "GET" : method, reads ? body : undefined);
        if (!f) continue;
        const raw = readJson(f);
        const wrapped = raw && typeof raw === "object" && !Array.isArray(raw) && "$body" in raw;
        const status = wrapped ? raw.$status ?? 200 : 200;
        const delay = wrapped ? raw.$delay ?? 0 : 0;
        if (delay) await new Promise((r) => setTimeout(r, Math.min(delay, 30_000)));
        return send(res, status, "application/json", JSON.stringify(wrapped ? raw.$body : raw), { src: `${v}/${path.relative(path.join(dir, v), f).replace(/\\/g, "/")}` });
      }
      if (!reads && method !== "HEAD") return send(res, 200, "application/json", JSON.stringify(c.writeReply), { src: "writeReply" });
      if (reads) miss({ path: url.pathname + url.search, variant, frame, ...(method === "GET" ? {} : { method, body }) });
      return send(res, 404, "application/json", JSON.stringify({ error: `uilab: no fixture for ${method} ${url.pathname} in ${variant}` }), { src: "miss" });
    } catch (e) {
      log(`data: ${method} ${req.url} failed: ${e}`);
      return send(res, 500, "application/json", JSON.stringify({ error: String(e) }));
    }
  };

  /** Re-record from live: GETs that frames make in the next `seconds` are recorded into recorded/. */
  const record = async (seconds: number) => {
    const c = cfg();
    if (!c?.live) throw new Error("no data.live in .uilab/project.json");
    if (recording) throw new Error("already recording");
    // Reachability + auth check first, so a dead backend doesn't wipe nothing into an empty recording.
    const probe = await fromLive(new URL(c.prefix.replace(/\/$/, "") + "/status", "http://x"), c).catch((e) => ({ status: 0, type: "", body: Buffer.from(String(e)) }));
    if (probe.status === 0 || probe.status === 401 || probe.status === 403) throw new Error(`live backend not usable (${probe.status || probe.body.toString().slice(0, 80)})`);
    const tmp = path.join(dir, BASE + ".new");
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    const sec = Math.max(4, Math.min(60, seconds));
    recording = { tmp, saved: new Set(), assets: 0, errors: [], timer: setTimeout(() => finish(), sec * 1000) };
    log(`data: recording from ${c.live.url} for ${sec}s`);
    onChange(true);
    return state();
  };
  const finish = () => {
    if (!recording) return;
    const r = recording;
    recording = null;
    clearTimeout(r.timer);
    const saved: string[] = [];
    const walk = (d: string) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) x.isDirectory() ? walk(path.join(d, x.name)) : saved.push(path.relative(r.tmp, path.join(d, x.name)).replace(/\\/g, "/")); };
    walk(r.tmp);
    if (saved.length) {
      const prev = readJson(path.join(dir, BASE, "_variant.json")) ?? {};
      fs.writeFileSync(path.join(r.tmp, "_variant.json"), JSON.stringify({ name: prev.name ?? "Recorded", description: prev.description ?? "Real GET responses from the live backend.", recordedAt: new Date().toISOString(), source: cfg()?.live?.url }, null, 2) + "\n");
      // Copy, don't rename: on Windows a watched directory can't be renamed (EPERM).
      const dst = path.join(dir, BASE);
      try {
        if (fs.existsSync(dst)) for (const x of fs.readdirSync(dst)) fs.rmSync(path.join(dst, x), { recursive: true, force: true, maxRetries: 3 });
        fs.cpSync(r.tmp, dst, { recursive: true });
      } catch (e) { r.errors.push(`saving the recording: ${e}`); }
    }
    try { fs.rmSync(r.tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left behind; gitignored, cleared next time */ }
    lastRecord = { at: new Date().toISOString(), saved, assets: r.assets, errors: r.errors };
    log(`data: recorded ${saved.length} responses, ${r.assets} assets${r.errors.length ? `, ${r.errors.length} errors` : ""}`);
    onChange(true);
  };

  /** Record one read (a miss) from live into the base recording; the fixtures watcher then reloads the frames. */
  const recordOne = async (p: string, method = "GET", body?: string) => {
    const c = cfg();
    if (!c?.live) throw new Error("no data.live in .uilab/project.json");
    const url = new URL(p, "http://x");
    method = method.toUpperCase();
    if (!c.prefixes.some((p) => url.pathname.startsWith(p))) throw new Error(`not under ${c.prefixes.join(" / ")}`);
    if (c.neverRead.some((x) => url.pathname === x || url.pathname.startsWith(x.replace(/\*$/, "")))) throw new Error(`${url.pathname} is in data.neverRead`);
    if (method !== "GET" && !isRead(c, method, url, body)) throw new Error(`${method} ${url.pathname} is not in data.reads: writes never leave the lab`);
    const live = await fromLive(url, c, method, method === "GET" ? undefined : body);
    if (live.status !== 200) throw new Error(`live answered HTTP ${live.status}`);
    if (live.type.includes("json")) saveJson(path.join(dir, BASE), url, method, method === "GET" ? undefined : body, live.body.toString("utf8"));
    else writeAsset(url, live.type, live.body);
    log(`data: recorded ${method} ${url.pathname}${url.search} from live`);
    onChange(false);
    return state();
  };

  return { middleware, state, record, recordOne, finish, dir };
}

/** Insert `uilab-variant` into a frame route, before any hash: "/#/remote" → "/?uilab-variant=x#/remote". */
export function withVariant(route: string, variant: string | undefined) {
  if (!variant) return route;
  const i = route.indexOf("#");
  const [p, h] = i < 0 ? [route, ""] : [route.slice(0, i), route.slice(i)];
  return `${p}${p.includes("?") ? "&" : "?"}uilab-variant=${encodeURIComponent(variant)}${h}`;
}
