// End to end: `uilab open examples/basic`, the lab in a real browser — frames boot, a missing fixture and a
// crashing frame state are flagged, clicking an element and queueing a comment lands it on the lab server.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { killTree, spawnTree } from "../src/platform.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EXAMPLE = path.join(REPO, "examples/basic");
const LAB = "http://localhost:4971";
let lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 120_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${out.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
};

before(async () => {
  for (const f of ["queue.json", "canvas.json", "flows.json"]) fs.rmSync(path.join(EXAMPLE, ".uilab", f), { force: true });
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", EXAMPLE, "--no-open", "--port", "4971", "--target-port", "5281", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(LAB);
});
after(async () => { await browser?.close(); killTree(lab?.pid); });

const frame = (id: string) => page.frames().find((f) => f.name() === id);

test("frames boot and render the app on its fixtures", async () => {
  await waitFor("home frame shows recorded data", async () => (await frame("page-home")?.locator("h1").innerText()) === "Hello, lab");
  await waitFor("about frame", async () => (await frame("page-about")?.locator("h1").innerText()) === "About");
});

test("a GET with no fixture is flagged on its frame", async () => {
  await waitFor("miss badge", async () => (await page.getByRole("button", { name: "Data not recorded" }).count()) === 1);
  const misses = (await (await fetch(`${LAB}/api/data`)).json()).misses;
  assert.deepEqual(misses, [{ path: "/api/news", variant: "recorded", frame: "page-about" }]);
});

test("a frame state that throws is shown, the others still render", async () => {
  await waitFor("error chip", async () => (await page.getByText("Error", { exact: true }).count()) >= 1);
  const sheet = frame("frame-greeting")!;
  assert.match(await sheet.locator("pre").innerText(), /Broken failed to render:\s+broken on purpose/);
  assert.equal(await sheet.locator("h1").innerText(), "Hello, Ann");
  assert.equal(await sheet.locator("#auto").innerText(), "auto 1", "the app's own click() went through");
  assert.equal(await page.getByRole("textbox", { name: "Comment" }).count(), 0, "and selected nothing");
});

test("click an element, queue a comment", async () => {
  // The lab opens in Navigate (PLAN #104): Comment/Edit picks elements.
  await page.evaluate(() => (window as any).__uilab.getState().setMode("inspect"));
  await frame("page-home")!.locator("button").click();
  const box = page.getByRole("textbox", { name: "Comment" });
  await box.waitFor();
  await box.fill("make it green");
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  await waitFor("queue item", async () => (await (await fetch(`${LAB}/api/queue`)).json()).items.length === 1);
  const [item] = (await (await fetch(`${LAB}/api/queue`)).json()).items;
  assert.equal(item.text, "make it green");
  assert.equal(item.status, "draft");
  assert.match(item.anchor.src, /^src\/App\.tsx:\d+:\d+/);
  await fetch(`${LAB}/api/queue/clear`, { method: "POST" });
});

test("the frame list flies to a frame on every click", async () => {
  const tree = page.getByRole("listbox", { name: "Frames" });
  const view = () => page.locator(".react-flow__viewport").evaluate((e) => getComputedStyle(e).transform);
  // Wait for the camera to come to rest (slow CI runners are still mid-flight after a fixed delay).
  const fly = async (name: string) => {
    await tree.getByRole("option", { name }).click();
    let prev = "", cur = await view();
    for (let k = 0; k < 30 && cur !== prev; k++) { await page.waitForTimeout(250); prev = cur; cur = await view(); }
    return cur;
  };
  await fly("About"); await fly("Home"); // frames may still grow to their content on the first visit
  const about = await fly("About");
  const home = await fly("Home");
  assert.notEqual(home, about);
  assert.equal(await fly("About"), about);
});

test("a general comment from the queue panel (no element)", async () => {
  await page.evaluate(() => (window as any).__uilab.getState().setQueueOpen(true));
  await page.getByRole("button", { name: /General comment/ }).click();
  await page.getByRole("textbox", { name: "General comment" }).fill("dark theme everywhere");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await waitFor("general item", async () => (await (await fetch(`${LAB}/api/queue`)).json()).items.length === 1);
  const [item] = (await (await fetch(`${LAB}/api/queue`)).json()).items;
  assert.equal(item.anchor.frameId, "project");
  assert.equal(item.text, "dark theme everywhere");
  await fetch(`${LAB}/api/queue/clear`, { method: "POST" });
});

test("agent kit: the MCP server drives the running lab", async () => {
  const client = new Client({ name: "smoke", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(REPO, "packages/core/bin/uilab.mjs"), "mcp"], env: { ...process.env, UILAB_PORT: "4971" } as Record<string, string> }));
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    for (const t of ["open_project", "lab_status", "list_queue", "add_comment", "send", "answer", "set_up_project"]) assert.ok(tools.includes(t), t);
    const text = (r: any) => JSON.parse(r.content[0].text);
    const opened = text(await client.callTool({ name: "open_project", arguments: { path: EXAMPLE, browser: false } }));
    assert.equal(opened.url, LAB, "the lab already showing this project is reused");
    assert.equal(opened.needsSetup, false);
    assert.ok(opened.pages.some((p: string) => p.startsWith("page-home")));
    const added = text(await client.callTool({ name: "add_comment", arguments: { text: "bigger headings" } }));
    assert.equal(added.status, "draft");
    const listed = text(await client.callTool({ name: "list_queue", arguments: {} }));
    assert.deepEqual(listed.map((i: any) => i.text), ["bigger headings"]);
    const bad = await client.callTool({ name: "answer", arguments: { id: "#99", answer: "x" } });
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
    await fetch(`${LAB}/api/queue/clear`, { method: "POST" });
  }
});
