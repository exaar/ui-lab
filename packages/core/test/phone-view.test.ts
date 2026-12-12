// Phone view (PLAN #139), end to end on a copy of examples/basic that runs full screen (viewport-fit=cover) and pads
// itself with env(safe-area-inset-*): the canvas switch puts every page in the phone (Safari = the shorter screen,
// Home Screen = full screen with the phone's safe areas), a frame can override it, and off brings the page's own size back.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { killTree, spawnTree } from "../src/platform.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EXAMPLE = path.join(REPO, "examples/basic");
const LAB = "http://localhost:4976";
let dir = "", lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 90_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${out.slice(-2500)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const size = (id: string) => page.locator(`iframe[data-frame-id="${id}"]`).evaluate((e: HTMLIFrameElement) => `${e.offsetWidth}x${e.offsetHeight}`);
/** The page's own top padding inside the frame (it is env(safe-area-inset-top) + 0px). */
const padTop = () => page.frameLocator('iframe[data-frame-id="page-home"]').locator("#root").evaluate((e) => getComputedStyle(e).paddingTop);
/** For a look by eye: the home frame with its header, left in the test's copy. */
const shot = async (name: string) => { await page.waitForTimeout(400); await page.locator('.react-flow__node[data-id="page-home"]').screenshot({ path: path.join(dir, name) }); };
const lab$ = (fn: string) => page.evaluate(`(() => { const s = window.__uilab.getState(); ${fn} })()`);

before(async () => {
  const tmp = path.join(REPO, "packages/core/test/.tmp");
  fs.mkdirSync(tmp, { recursive: true });
  dir = fs.mkdtempSync(path.join(tmp, "phone-"));
  fs.cpSync(EXAMPLE, dir, { recursive: true, filter: (s) => !/[\\/](node_modules|queue\.json|canvas\.json|flows\.json|snapshots)$/.test(s) });
  const html = path.join(dir, "index.html");
  fs.writeFileSync(html, fs.readFileSync(html, "utf8")
    .replace("initial-scale=1", "initial-scale=1, viewport-fit=cover")
    .replace("<title>", "<style>#root{padding:env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px)}</style><title>"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".uilab/queue.json\n.uilab/snapshots/\n");
  git("add", "-A"); git("commit", "-qm", "init");
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", dir, "--no-open", "--port", "4976", "--target-port", "5286", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  await page.goto(LAB);
  await waitFor("home page frame loaded", async () => (await padTop()) === "0px");
});
after(async () => { await browser?.close(); killTree(lab?.pid); });

test("off: the page keeps its own size, a browser gives it no safe areas", async () => {
  const own = await page.evaluate(() => (window as any).__uilab.getState().frames.find((f: any) => f.id === "page-home").viewport);
  assert.equal(await size("page-home"), `${own.w}x${own.h}`);
  assert.equal(await padTop(), "0px");
});

test("Safari: the phone's width, the screen between the status bar and the address bar, no safe areas", async () => {
  await lab$(`s.setPhone(true, "safari")`);
  await waitFor("402x678", async () => (await size("page-home")) === "402x678");
  assert.equal(await padTop(), "0px");
  assert.equal(await page.getByText("9:41").count() > 0, true, "the status bar is drawn");
  await shot("phone-safari.png");
});

test("Home Screen: full screen, the page gets the phone's safe areas through its own CSS", async () => {
  await lab$(`s.setPhone(true, "home")`);
  await waitFor("402x874", async () => (await size("page-home")) === "402x874");
  await waitFor("safe top 62px", async () => (await padTop()) === "62px");
  const pb = await page.frameLocator('iframe[data-frame-id="page-home"]').locator("#root").evaluate((e) => getComputedStyle(e).paddingBottom);
  assert.equal(pb, "34px");
  await shot("phone-home.png");
});

test("a frame overrides the canvas; component sheets never go in the phone; off restores the page's own CSS", async () => {
  await lab$(`s.setFrameLook("page-home", "own")`);
  const own = await page.evaluate(() => (window as any).__uilab.getState().frames.find((f: any) => f.id === "page-home").viewport);
  await waitFor("own size again", async () => (await size("page-home")) === `${own.w}x${own.h}`);
  await waitFor("safe areas gone", async () => (await padTop()) === "0px");
  const sheet = await page.evaluate(() => (window as any).__uilab.getState().frames.find((f: any) => f.kind !== "page"));
  if (sheet) assert.notEqual(await size(sheet.id), "402x874");
  await lab$(`s.setFrameLook("page-home", null); s.setPhone(false)`);
  await waitFor("canvas off", async () => (await size("page-home")) === `${own.w}x${own.h}`);
});
