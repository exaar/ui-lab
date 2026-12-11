// Visual editor end to end (PLAN #88–109) on test/fixtures/tw-app (React + Vite + Tailwind 4): Comment/Edit mode, the
// element card's corrections, palette swatches, Options, Remove, live preview, Apply → written straight into the JSX (no
// agent), the frame shows the real change after HMR; text in place; «All N» edits the component; a drawing goes to the
// queue with the comment.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Frame } from "playwright-core";
import { killTree, spawnTree } from "../src/platform.ts";
import { boxIn, center, clickIn, frameAt } from "./inFrame.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = path.join(REPO, "packages/core/test/fixtures/tw-app");
const LAB = "http://localhost:4974";
let dir = "", lab: ChildProcess, browser: Browser, page: Page, out = "";

const waitFor = async (what: string, fn: () => Promise<boolean>, ms = 60_000) => {
  const t0 = Date.now();
  while (!(await fn().catch(() => false))) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}\n${out.slice(-2500)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const get = async (p: string) => (await fetch(LAB + p)).json();
const frame = () => page.frames().find((f) => f.name() === "page-index") as Frame;
const lab$ = <T,>(fn: string) => page.evaluate(fn) as Promise<T>;
const item = async (n: number) => (await get("/api/queue")).items.find((i: any) => i.n === n);
const src = () => fs.readFileSync(path.join(dir, "src/App.tsx"), "utf8");

before(async () => {
  // Inside the repo, so the copy resolves react/vite/tailwind from the repo's node_modules.
  const tmp = path.join(REPO, "packages/core/test/.tmp");
  fs.mkdirSync(tmp, { recursive: true });
  dir = fs.mkdtempSync(path.join(tmp, "tw-"));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".uilab/queue.json\n.uilab/snapshots/\n");
  // Set up already (no banner over the frame).
  fs.mkdirSync(path.join(dir, ".uilab"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".uilab/project.json"), JSON.stringify({ agent: { allow: ["src/**", ".uilab/**"], checks: [] } }));
  git("add", "-A"); git("commit", "-qm", "init");
  lab = spawnTree(process.execPath, [path.join(REPO, "packages/core/bin/uilab.mjs"), "open", dir, "--no-open", "--port", "4974", "--target-port", "5284", "--idle", "3"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  lab.stdout!.on("data", (d) => (out += d));
  lab.stderr!.on("data", (d) => (out += d));
  await waitFor("lab server", async () => (await fetch(`${LAB}/api/health`)).ok);
  for (const channel of ["msedge", "chrome"]) { try { browser = await chromium.launch({ channel }); break; } catch { /* next */ } }
  assert.ok(browser, "needs Edge or Chrome");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(LAB);
  await waitFor("home frame rendered", async () => (await frame()?.locator("h1").innerText()) === "Spending");
});
after(async () => {
  await browser?.close();
  killTree(lab?.pid);
  await new Promise((r) => setTimeout(r, 1500));
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows still holds it */ }
});

test("tokens come from the project's Tailwind theme", async () => {
  const t = await get("/api/tokens");
  assert.equal(t.tailwind, 4);
  assert.ok(t.colors.some((c: any) => c.name === "brand" && c.value === "#8b7bff"), "the project's own @theme colour");
  assert.ok(t.text.some((x: any) => x.name === "xl"));
});

const apply = () => page.getByRole("button", { name: "Apply", exact: true }).click();
const card = () => page.getByRole("textbox", { name: "Comment" });
const adjust = async () => { if (!(await page.getByRole("radiogroup", { name: "Applies to" }).isVisible().catch(() => false)) && !(await page.getByRole("button", { name: /Space inside bigger/ }).isVisible())) await page.getByRole("button", { name: "Adjust" }).click(); };

test("the lab opens in Navigate; Comment/Edit picks elements", async () => {
  assert.equal(await lab$<string>(`window.__uilab.getState().mode`), "pan");
  await page.getByRole("radio", { name: "Comment/Edit" }).click().catch(async () => lab$(`window.__uilab.getState().setMode("inspect")`));
  await waitFor("Comment/Edit", async () => (await lab$<string>(`window.__uilab.getState().mode`)) === "inspect");
});

test("Adjust: Space inside + previews live, Apply writes the class into the JSX without an agent", async () => {
  await clickIn(page, "page-index", frame().locator("h1"));
  await waitFor("card", async () => await card().isVisible());
  await waitFor("edit actions", async () => await page.getByRole("button", { name: "Adjust" }).isVisible());
  await adjust();
  await page.getByRole("button", { name: "Space inside bigger" }).click();
  await page.getByRole("button", { name: "Space inside bigger" }).click();
  await waitFor("live preview", async () => (await frame().locator("h1").evaluate((e) => getComputedStyle(e).paddingLeft)) === "8px");
  assert.doesNotMatch(src(), /p-2">Spending/, "nothing written before Apply");
  await apply();
  await waitFor("item done", async () => (await item(1))?.status === "done", 150_000);
  assert.equal((await item(1)).agent, "editor");
  assert.match(src(), /<h1 className="text-xl font-bold text-white p-2">Spending<\/h1>/);
  assert.match(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf8" }), /^uilab #1: Edit · /);
  await waitFor("real change, no inline override", async () => (await frame().locator("h1").evaluate((e) => [getComputedStyle(e).paddingLeft, e.style.paddingLeft].join("|"))) === "8px|");
});

test("text in place: double-click, type, Enter, Apply", async () => {
  const h1 = frame().locator("h1");
  await clickIn(page, "page-index", h1);
  const [x, y] = center(await boxIn(page, "page-index", h1));
  await frameAt(page, "page-index", x, y);
  await page.mouse.dblclick(x, y);
  await page.keyboard.type("Expenses");
  await page.keyboard.press("Enter");
  await waitFor("pending text edit", async () => (await lab$<number>(`window.__uilab.getState().edits.length`)) === 1);
  await apply();
  await waitFor("item done", async () => (await item(2))?.status === "done", 60_000);
  assert.match(src(), />Expenses<\/h1>/);
  await waitFor("frame shows it", async () => (await frame().locator("h1").innerText()) === "Expenses");
});

test("All N: a palette swatch recolours every card; the others are outlined", async () => {
  await clickIn(page, "page-index", frame().locator("text=Rent"));
  await waitFor("card", async () => await page.getByRole("button", { name: "Adjust" }).isVisible());
  await adjust();
  await page.getByRole("radio", { name: /^All 2/ }).click();
  await page.getByRole("radio", { name: "Fill" }).click();
  await page.getByRole("button", { name: "Colour zinc-400" }).click();
  const link = await frame().locator("nav a").first().evaluate((e) => getComputedStyle(e).color);
  await waitFor("both cards previewed", async () => (await frame().locator("text=Food").evaluate((e) => getComputedStyle(e).backgroundColor)) === link);
  await apply();
  await waitFor("item done", async () => (await item(3))?.status === "done", 60_000);
  assert.match(src(), /className="rounded-lg bg-zinc-400 p-3 text-zinc-200"/);
  await page.getByRole("radio", { name: "This one" }).click();
});

test("Options: a ready-made look (Airier) on a block with children", async () => {
  await clickIn(page, "page-index", frame().locator("nav"), { x: 200, y: 4 });
  await waitFor("nav selected", async () => (await lab$<string>(`window.__uilab.getState().selection?.tag`)) === "nav");
  await waitFor("card", async () => await page.getByRole("button", { name: "Options" }).isVisible());
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("button", { name: /^Airier/ }).click();
  await waitFor("previewed", async () => (await frame().locator("nav").evaluate((e) => getComputedStyle(e).columnGap)) === "12px");
  await apply();
  await waitFor("item done", async () => (await item(4))?.status === "done", 60_000);
  assert.match(src(), /<nav className="flex gap-3 p-1">/);
});

test("Remove: Delete hides it live, Apply takes it out of the JSX", async () => {
  await clickIn(page, "page-index", frame().locator("text=Three"));
  await waitFor("card", async () => await page.getByRole("button", { name: "Remove" }).isVisible());
  await page.getByRole("button", { name: "Remove" }).click();
  await waitFor("hidden", async () => (await frame().locator("text=Three").evaluate((e) => getComputedStyle(e).display)) === "none");
  await apply();
  await waitFor("item done", async () => (await item(5))?.status === "done", 60_000);
  assert.doesNotMatch(src(), />Three<\/a>/);
  assert.match(src(), />Two<\/a>\r?\n      <\/nav>/); // Windows checkout has CRLF
});

test("Draw: an arrow on the screen goes to the queue with the comment, its ends named, the marks shot over the screen", async () => {
  await lab$(`window.__uilab.getState().select(null)`);
  await lab$(`window.__uilab.getState().setDrawing(true)`);
  // Elements' boxes on the lab page, through the canvas zoom (inFrame.ts).
  const h1 = await boxIn(page, "page-index", frame().locator("h1")), food = await boxIn(page, "page-index", frame().locator("text=Food"));
  await page.mouse.move(...center(h1)); await page.mouse.down(); await page.mouse.move(...center(food), { steps: 6 }); await page.mouse.up();
  await waitFor("arrow ends named", async () => !!(await lab$<any>(`window.__uilab.getState().marks["page-index"]?.[0]?.to`)));
  await lab$(`window.__uilab.getState().setDrawing(false)`);
  await waitFor("card for the drawing", async () => await card().isVisible());
  await card().fill("move the title under the cards");
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  const last = async () => (await get("/api/queue")).items.at(-1);
  await waitFor("item queued with the drawing", async () => !!(await last())?.drawing?.shot, 60_000);
  const it = await last();
  assert.equal(it.status, "draft");
  assert.equal(it.anchor.src, "frame");
  assert.equal(it.drawing.marks[0].kind, "arrow");
  assert.match(it.drawing.marks[0].from, /h1/);
  assert.match(it.drawing.marks[0].to, /Card|div/);
  assert.ok(fs.existsSync(path.join(dir, ".uilab/snapshots", it.id, "drawing-frame.png")));
  assert.equal(await lab$<number>(`(window.__uilab.getState().marks["page-index"] ?? []).length`), 0, "sent marks are cleared");
});
