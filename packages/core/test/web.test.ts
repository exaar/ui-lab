// Any web project (PLAN #64–73) end to end: a copy of test/fixtures/web-app (plain HTML + vanilla JS, inlined by a node
// build, not a git repo) opened with `uilab open`. «Init git» on consent, the build per data variant, CSP stripped so the
// bridge runs, unstamped elements anchored by selector + insert site, pages.json steps, rebuild after an edit with the
// open sheet restored.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Frame } from "playwright-core";
import { killTree, spawnTree } from "../src/platform.ts";
import { clickIn } from "./inFrame.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = path.join(REPO, "packages/core/test/fixtures/web-app");
const LAB = "http://localhost:4973";
const DEV = "http://localhost:5283";
let dir = "", lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 90_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${await labState()}\n${out.slice(-2500)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
};
/** What the lab and its frames were doing, for a timeout's message. */
const labState = () => page?.evaluate(() => {
  const s = (window as any).__uilab?.getState();
  const fr = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-frame-id]")].map((i) => ({ id: i.dataset.frameId, box: i.getBoundingClientRect().toJSON(), w: i.offsetWidth, pe: getComputedStyle(i).pointerEvents }));
  return JSON.stringify({ mode: s?.mode, stale: s?.stale, softTick: s?.softTick, selection: s?.selection, moving: document.documentElement.hasAttribute("data-camera-moving"), dialogs: document.querySelectorAll('[role="dialog"]').length, fr });
}).catch((e) => "state: " + e);
const get = async (p: string) => (await fetch(LAB + p)).json();
const post = async (p: string, body: unknown = {}) => (await fetch(LAB + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const frame = (id: string) => page.frames().find((f) => f.name() === id);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-web-"));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", dir, "--no-open", "--port", "4973", "--target-port", "5283", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
});
after(async () => {
  await browser?.close();
  killTree(lab?.pid);
  await new Promise((r) => setTimeout(r, 1500));
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a temp folder Windows still holds */ }
});

test("the web adapter takes a project no rich adapter detects", async () => {
  const s = await get("/api/session");
  assert.equal(s.project.adapter, "web");
  assert.equal(s.queue.git, false, "not a git repository yet");
});

test("«Init git» shows the first commit, then makes it only when asked", async () => {
  const p = await get("/api/project/git");
  assert.equal(p.repo, false);
  assert.ok(p.files >= 5, `files: ${p.files}`);
  assert.ok(p.secrets.includes("notes/api-token.txt"), "a private-looking file is flagged");
  assert.ok(!fs.existsSync(path.join(dir, ".git")), "the preview made no repository");
  const q = await post("/api/project/git");
  assert.equal(q.git, true);
  const log = execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" }).trim();
  assert.equal(log, "Initial commit (before UI Lab)");
  const files = execFileSync("git", ["ls-files"], { cwd: dir, encoding: "utf8" });
  assert.ok(!/\.uilab\/build\//.test(files), "build output stays out of git");
});

test("builds once per data variant and serves each", async () => {
  await waitFor("app running", async () => (await get("/api/app"))?.state === "running");
  const full = await (await fetch(`${DEV}/?uilab-variant=full`)).text();
  const empty = await (await fetch(`${DEV}/?uilab-variant=empty`)).text();
  assert.match(full, /Groceries/);
  assert.match(empty, /"items":\[\]/);
  assert.doesNotMatch(full, /Content-Security-Policy/, "the page's CSP is dropped inside the lab");
  assert.match(full, /<head><script>\(function uilabBridge/, "the bridge runs first, inline");
});

test("frames render; a click on an unstamped element anchors it by selector and insert site", async () => {
  await page.goto(LAB);
  await waitFor("home frame rendered", async () => (await frame("page-home")?.locator(".row").count()) === 3);
  // The lab opens in Navigate (PLAN #104): Comment/Edit picks elements.
  await page.evaluate(() => (window as any).__uilab.getState().setMode("inspect"));
  // Trace (CI-only flake): did the click reach the frame, did the frame post «select», did the lab get it.
  await page.evaluate(() => { (window as any).__msgs = []; addEventListener("message", (e) => (window as any).__msgs.push(e.data?.type), true); });
  await frame("page-home")!.evaluate(() => { (window as any).__clicks = []; for (const t of ["pointerdown", "mousedown", "pointerup", "click"]) addEventListener(t, (e: any) => (window as any).__clicks.push(`${t}:${e.isTrusted ? "T" : "f"}:${Math.round(e.clientX)},${Math.round(e.clientY)}:${(e.target as Element)?.className ?? ""}`), true); });
  await clickIn(page, "page-home", frame("page-home")!.locator(".row").nth(1));
  await new Promise((r) => setTimeout(r, 1500));
  out += `
[trace] frame: ${await frame("page-home")?.evaluate(() => JSON.stringify({ clicks: (window as any).__clicks, cursor: getComputedStyle(document.documentElement).cursor, t: performance.timeOrigin })).catch((e) => "gone " + e)} lab: ${await page.evaluate(() => JSON.stringify((window as any).__msgs))}`;
  await waitFor("selection", async () => !!(await page.evaluate(() => (window as any).__uilab.getState().selection)));
  const sel = await page.evaluate(() => (window as any).__uilab.getState().selection);
  assert.match(sel.src, /^dom:#app > ul\.list > li\.row:nth-of-type\(2\)$/);
  assert.equal(sel.html, `<li class="row">Groceries</li>`);
  assert.match(sel.site, /^http:\/\/localhost:5283\/\?uilab-variant=full:\d+:\d+$/, "the script line that inserted it");
  assert.equal(await page.getByText("Not linked to code").count(), 1);
});

test("a page with steps opens its state after load", async () => {
  await waitFor("details sheet open", async () => (await frame("page-details")?.locator("#sheet.open").count()) === 1);
});

test("an edit rebuilds; the frames say so, reload on «Reload» and keep what the user had open", async () => {
  const f = frame("page-home") as Frame;
  await page.evaluate(() => (window as any).__uilab.getState().setMode("interact"));
  await clickIn(page, "page-home", f.locator("#open"));
  assert.equal(await f.locator("#sheet.open").count(), 1);
  const born = await f.evaluate(() => performance.timeOrigin);
  fs.appendFileSync(path.join(dir, "src/app.js"), `\ndocument.title = "Spending (edited)";\n`);
  // Nothing reloads under the user (PLAN #118): the frame is marked out of date instead.
  const home = page.locator('.react-flow__node[data-id="page-home"]');
  await waitFor("«Code changed» on the frame", async () => (await home.getByText("Code changed").count()) === 1);
  assert.equal(await frame("page-home")!.evaluate(() => performance.timeOrigin), born, "the frame didn't reload by itself");
  await home.getByRole("button", { name: "Reload", exact: true }).click();
  await waitFor("frame reloaded after «Reload»", async () => (await frame("page-home")!.evaluate(() => performance.timeOrigin)) !== born);
  await waitFor("chip gone", async () => (await home.getByText("Code changed").count()) === 0);
  const g = frame("page-home")!;
  await waitFor("edit visible", async () => (await g.evaluate(() => document.title)) === "Spending (edited)");
  await waitFor("sheet restored", async () => (await g.locator("#sheet.open").count()) === 1);
  assert.equal((await get("/api/app")).state, "running");
});
