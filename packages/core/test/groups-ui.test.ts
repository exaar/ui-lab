// Groups in the lab, end to end (PLAN #74–87), on a copy of examples/basic split into two groups (Home, About): the
// canvas shows the group in focus only, the sidebar switches it (and the server remembers it), «All» stacks both with
// labels, a component both use is Shared, a screen moves to another group, and screens reached at runtime are only remembered.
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
const LAB = "http://localhost:4975";
let dir = "", lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 90_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${out.slice(-2500)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const get = async (p: string) => (await fetch(LAB + p)).json();
const post = async (p: string, b: unknown) => (await fetch(LAB + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const iframes = () => page.locator("iframe[data-frame-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-frame-id")).sort());
const canvas = () => JSON.parse(fs.readFileSync(path.join(dir, ".uilab/canvas.json"), "utf8"));

before(async () => {
  // Inside the repo, so the copy resolves react/vite from the repo's node_modules.
  const tmp = path.join(REPO, "packages/core/test/.tmp");
  fs.mkdirSync(tmp, { recursive: true });
  dir = fs.mkdtempSync(path.join(tmp, "groups-"));
  fs.cpSync(EXAMPLE, dir, { recursive: true, filter: (s) => !/[\\/](node_modules|queue\.json|canvas\.json|flows\.json|snapshots)$/.test(s) });
  const pj = JSON.parse(fs.readFileSync(path.join(dir, ".uilab/project.json"), "utf8"));
  pj.groups = [
    { id: "home", name: "Home", routes: ["/"], files: [] },
    { id: "about", name: "About", routes: ["/#/about"], files: [] },
  ];
  fs.writeFileSync(path.join(dir, ".uilab/project.json"), JSON.stringify(pj, null, 2));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".uilab/queue.json\n.uilab/snapshots/\n");
  git("add", "-A"); git("commit", "-qm", "init");
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", dir, "--group", "about", "--no-open", "--port", "4975", "--target-port", "5285", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(LAB);
});
after(async () => { await browser?.close(); killTree(lab?.pid); });

test("the session knows the groups; a component both use is Shared", async () => {
  const s = await get("/api/session");
  assert.deepEqual(s.groups.map((g: any) => g.id), ["home", "about", "shared"]);
  assert.equal(s.focus, "about", "opened with --group about");
  const byId = Object.fromEntries(s.frames.map((f: any) => [f.id, f]));
  assert.equal(byId["page-home"].group, "home");
  assert.equal(byId["page-about"].group, "about");
  assert.equal(byId["frame-greeting"].group, "shared");
  assert.deepEqual(byId["frame-greeting"].usedBy.sort(), ["about", "home"]);
});

test("focus: only that group's frames exist; the sidebar switches and the server remembers", async () => {
  await waitFor("about frame only (+ the shared component it uses)", async () => JSON.stringify(await iframes()) === JSON.stringify(["frame-greeting", "page-about"]));
  const nav = page.getByRole("navigation", { name: "Groups" });
  await nav.getByRole("button", { name: /^Home \d/ }).click();
  await waitFor("home frame only", async () => JSON.stringify(await iframes()) === JSON.stringify(["frame-greeting", "page-home"]));
  await waitFor("server remembers", async () => canvas().focus === "home");
  // The tree lists the focused group's screens, and the shared component with who uses it.
  const tree = page.getByRole("listbox", { name: "Frames" });
  assert.equal(await tree.getByRole("option", { name: /^About/ }).count(), 0);
  assert.equal(await tree.getByRole("option", { name: /^Home/ }).count(), 1);
  assert.match(await tree.getByRole("option", { name: /Greeting/ }).innerText(), /used by Home, About/);
});

test("All: every group stacked with its label; an open lab follows focus changes from the API (MCP)", async () => {
  await page.getByRole("navigation", { name: "Groups" }).getByRole("button", { name: /^All/ }).click();
  await waitFor("both labels", async () => (await page.locator(".react-flow__node-label").count()) === 3);
  await waitFor("both pages on the canvas", async () => (await page.locator(".react-flow__node-frame").count()) === 3);
  const ys = await page.locator(".react-flow__node-frame").evaluateAll((els) => els.map((e) => [e.getAttribute("data-id"), e.getBoundingClientRect().top]));
  const y = Object.fromEntries(ys);
  assert.ok(y["page-about"] > y["page-home"], "About's block sits under Home's");
  await post("/api/focus", { group: "about" });
  await waitFor("tab followed", async () => JSON.stringify(await iframes()) === JSON.stringify(["frame-greeting", "page-about"]));
});

test("a screen moves to another group; screens reached at runtime are remembered, not framed", async () => {
  const frames = await post("/api/groups/move", { frame: "page-about", group: "home" });
  assert.equal(frames.find((f: any) => f.id === "page-about").group, "home");
  assert.deepEqual(canvas().groupOf, { about: "home" });
  await post("/api/groups/move", { frame: "page-about", group: "about" });
  // From About, a link into Home's routes is not About's page: ignored. One under About's routes joins About.
  const n0 = (await get("/api/frames")).length;
  await post("/api/pages/found", { to: "/#/elsewhere", from: "page-about" });
  assert.equal((await get("/api/frames")).length, n0, "a route of another group is not pulled in");
  await post("/api/pages/found", { to: "/#intro", from: "page-about" });
  assert.equal((await get("/api/frames")).length, n0, "an anchor inside a known page is not a page (clean room: Nextra headings)");
  // One under About's routes is remembered for the map task, but never becomes a frame by itself (PLAN #138).
  await post("/api/pages/found", { to: "/#/about/team", from: "page-about" });
  assert.equal((await get("/api/frames")).length, n0, "a screen reached in a frame doesn't spawn a frame");
  assert.deepEqual(canvas().seen?.map((x: any) => x.route), ["/#/about/team"]);
});

test("rename and merge from the API", async () => {
  await post("/api/groups/rename", { id: "about", name: "About us" });
  assert.equal((await get("/api/session")).groups.find((g: any) => g.id === "about").name, "About us");
  const r = await post("/api/groups/merge", { from: "about", into: "home" });
  assert.deepEqual(r.groups.map((g: any) => g.id), [], "one group left: no group UI (#84)");
  const s = await get("/api/session");
  assert.equal(s.frames.find((f: any) => f.id === "page-about").group, undefined);
  await waitFor("sidebar without groups", async () => (await page.getByRole("navigation", { name: "Groups" }).count()) === 0);
});
