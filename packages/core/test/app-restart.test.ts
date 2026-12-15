// Restarts without an agent: the app status's «Restart app» (POST /api/app/restart) and Project menu → «Restart lab»
// (POST /api/restart). The restarted lab must come back with the project's dev server up on the same port: a stopped
// server that still held its port used to leave the new lab without one (EADDRINUSE behind a "ready" check).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { killTree, portFree, spawnTree } from "../src/platform.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = path.join(REPO, "packages/core/test/fixtures/tw-app");
const LAB = "http://localhost:4977";
const DEV = "http://localhost:5287";
let dir = "", lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 90_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${out.slice(-2500)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
};
const get = async (p: string) => (await fetch(LAB + p)).json();
const devUp = async () => (await fetch(DEV + "/", { signal: AbortSignal.timeout(5000) })).ok;

before(async () => {
  // Inside the repo, so the copy resolves react/vite/tailwind from the repo's node_modules.
  const tmp = path.join(REPO, "packages/core/test/.tmp");
  fs.mkdirSync(tmp, { recursive: true });
  dir = fs.mkdtempSync(path.join(tmp, "restart-"));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  fs.mkdirSync(path.join(dir, ".uilab"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".uilab/project.json"), JSON.stringify({ agent: { allow: ["src/**", ".uilab/**"], checks: [] } }));
  git("add", "-A"); git("commit", "-qm", "init");
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", dir, "--no-open", "--port", "4977", "--target-port", "5287", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
});
after(async () => {
  await browser?.close();
  // After «Restart lab» the lab is a new detached process: stop it through its API, then the one we spawned.
  await fetch(`${LAB}/api/shutdown`, { method: "POST" }).catch(() => {});
  await killTree(lab?.pid);
  await new Promise((r) => setTimeout(r, 1500));
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows still holds it */ }
});

test("killTree resolves once the tree is gone and its port is free", async () => {
  const port = 5297;
  const server = spawnTree(process.execPath, ["-e", `require("http").createServer((q, s) => s.end("ok")).listen(${port}, "127.0.0.1")`], { stdio: "ignore" });
  await waitFor("test server", () => new Promise((res) => http.get(`http://127.0.0.1:${port}/`, (r) => { r.resume(); res(r.statusCode === 200); }).on("error", () => res(false))), 15_000);
  assert.equal(await portFree(port, "127.0.0.1", 0), false);
  await killTree(server.pid);
  assert.equal(await portFree(port, "127.0.0.1", 10_000), true);
});

test("the app status shows the dev server, and Restart app brings it back", async () => {
  await waitFor("app running", async () => (await get("/api/app"))?.state === "running");
  assert.ok(await devUp());
  const r = await fetch(`${LAB}/api/app/restart`, { method: "POST" });
  assert.equal(r.status, 200);
  await waitFor("app running after restart", async () => (await get("/api/app"))?.state === "running" && (await devUp()));
});

test("Project menu → Restart lab: a new lab on the same ports with the dev server up", async () => {
  const before = (await get("/api/version")).pid;
  await page.goto(LAB);
  await page.locator("header").getByText(/app · running/).waitFor({ timeout: 60_000 });
  await page.locator("header button", { hasText: "· react-vite" }).click(); // the Project menu
  await page.getByRole("menuitem", { name: /Restart lab/ }).click();
  await waitFor("new lab", async () => { const v = await get("/api/version"); return !!v.pid && v.pid !== before; }, 120_000);
  await waitFor("dev server after the lab restart", async () => (await get("/api/app"))?.state === "running" && (await devUp()), 120_000);
  // The tab reloads onto the new lab by itself.
  await page.locator("header").getByText(/app · running/).waitFor({ timeout: 60_000 });
});
