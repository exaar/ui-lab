// Frame data (PLAN #22–25, M6): fixtures per variant, stubbed writes, misses, the live variant, record-one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createData } from "../src/data.ts";

const servers: http.Server[] = [];
after(() => { for (const s of servers) s.close(); });
const listen = async (h: http.RequestListener) => {
  const s = http.createServer(h);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

async function setup() {
  const liveHits: string[] = [];
  const liveUrl = await listen((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      liveHits.push(`${req.method} ${req.url}${body ? " " + body : ""}`);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ live: true, url: req.url, ...(body ? { body: JSON.parse(body) } : {}) }));
    });
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-d-"));
  const uilabDir = path.join(root, ".uilab");
  const put = (f: string, v: unknown) => { const p = path.join(uilabDir, "fixtures", f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
  fs.mkdirSync(uilabDir);
  fs.writeFileSync(path.join(uilabDir, "project.json"), JSON.stringify({ data: { prefix: "/api/", live: { url: liveUrl }, neverRead: ["/api/speakers"], writeReply: { ok: "stub" },
    reads: [{ method: "POST", path: "/api/card" }, { method: "POST", path: "/api/watchlist", except: ["on"] }] } }));
  put("recorded/api/status.json", { power: "on" });
  put("recorded/api/rows[kind=history].json", ["h"]);
  put("recorded/api/rows.json", ["any"]);
  put("off/_variant.json", { name: "Device off" });
  put("off/api/status.json", { $status: 503, $body: { power: "off" } });
  put("recorded/api/card[id=tt1&part=meta].post.json", { title: "Dune" });
  const changes: boolean[] = [];
  const data = createData({ root, name: "t", uilabDir }, () => {}, (reload) => changes.push(reload));
  const base = await listen((req, res) => data.middleware(req, res, () => { res.writeHead(418); res.end(); }));
  const get = async (p: string, h: Record<string, string> = {}, method = "GET", body?: unknown) => {
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null), src: decodeURI(r.headers.get("x-uilab-data") ?? "") };
  };
  return { data, get, liveHits, changes, uilabDir };
}

test("variants extend the recording; query params pick the most specific fixture", async () => {
  const t = await setup();
  assert.deepEqual((await t.get("/api/status")).body, { power: "on" });
  const off = await t.get("/api/status", { "x-uilab-variant": "off" });
  assert.equal(off.status, 503);
  assert.deepEqual(off.body, { power: "off" });
  assert.deepEqual((await t.get("/api/rows?kind=history&offset=0", { "x-uilab-variant": "off" })).body, ["h"]);
  assert.deepEqual((await t.get("/api/rows?kind=other")).body, ["any"]);
  assert.equal((await t.get("/other")).status, 418, "outside the prefix goes to the dev server");
});

test("a param value with characters a file name can't hold (a time with colons) still matches its recording", async () => {
  const t = await setup();
  // Record it from live: saved as history[from=2026-08-10T17_00_00.000Z].json (":" can't be in a Windows file name).
  await t.data.recordOne("/api/history?from=2026-08-10T17:00:00.000Z");
  const r = await t.get("/api/history?from=2026-08-10T17:00:00.000Z");
  assert.equal(r.status, 200);
  assert.match(r.src, /history\[from=2026-08-10T17_00_00\.000Z\]\.json/);
  // Tomorrow the app asks with tomorrow's date: a recorded date still answers it…
  assert.match((await t.get("/api/history?from=2026-12-11T00:00:00.000Z")).src, /history\[from=2026-08-10T17_00_00\.000Z\]\.json/);
  // …but a value that isn't a date is still another request.
  assert.equal((await t.get("/api/history?from=last-week")).status, 404);
});

test("writes never leave the lab", async () => {
  const t = await setup();
  const r = await t.get("/api/power", { "x-uilab-variant": "live" }, "POST");
  assert.deepEqual(r.body, { ok: "stub" });
  assert.deepEqual(t.liveHits, []);
});

test("a GET nobody answers is a miss of its frame, until it is recorded", async () => {
  const t = await setup();
  assert.equal((await t.get("/api/home/status", { "x-uilab-frame": "page-home" })).status, 404);
  assert.deepEqual(t.data.state().misses, [{ path: "/api/home/status", variant: "recorded", frame: "page-home" }]);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(t.changes, [false], "state-only event, frames don't reload");
  await t.data.recordOne("/api/home/status");
  assert.deepEqual(t.liveHits, ["GET /api/home/status"]);
  assert.deepEqual(t.data.state().misses, []);
  assert.deepEqual((await t.get("/api/home/status")).body, { live: true, url: "/api/home/status" });
  await assert.rejects(t.data.recordOne("/api/speakers?read=1"), /neverRead/);
});

test("live variant: fresh GETs, nothing saved, never for neverRead", async () => {
  const t = await setup();
  assert.deepEqual((await t.get("/api/status", { "x-uilab-variant": "live" })).body, { live: true, url: "/api/status" });
  assert.equal(fs.existsSync(path.join(t.uilabDir, "fixtures/live")), false);
  assert.equal((await t.get("/api/speakers", { "x-uilab-variant": "live" })).status, 404);
  assert.deepEqual(t.liveHits, ["GET /api/status"]);
});

test("declared reads: POSTs keyed by their body, recorded and replayed; other POSTs stay stubbed", async () => {
  const t = await setup();
  const card = (body: unknown, h: Record<string, string> = {}) => t.get("/api/card", h, "POST", body);
  assert.deepEqual((await card({ part: "meta", id: "tt1", type: "movie", fresh: true })).body, { title: "Dune" });
  const missed = await card({ part: "sources", id: "tt1" }, { "x-uilab-frame": "page-card" });
  assert.equal(missed.status, 404);
  assert.deepEqual(t.data.state().misses, [{ path: "/api/card", variant: "recorded", frame: "page-card", method: "POST", body: '{"part":"sources","id":"tt1"}' }]);
  await t.data.recordOne("/api/card", "POST", '{"part":"sources","id":"tt1"}');
  assert.deepEqual(t.liveHits, ['POST /api/card {"part":"sources","id":"tt1"}']);
  assert.deepEqual(t.data.state().misses, []);
  assert.deepEqual((await card({ id: "tt1", part: "sources" })).body.body, { part: "sources", id: "tt1" });
  assert.deepEqual((await card({ part: "meta", id: "tt1" }, { "x-uilab-variant": "live" })).body.url, "/api/card");
  assert.deepEqual((await t.get("/api/watchlist", {}, "POST", { id: "tt1", on: true })).body, { ok: "stub" }, "except: on → a write");
  await assert.rejects(t.data.recordOne("/api/btn", "POST", "{}"), /not in data.reads/);
  assert.equal(t.liveHits.length, 2);
});
