// Queue + agent loop against a throwaway git repo and a scripted fake agent (PLAN #12, #26–32).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createQueue, type Item } from "../src/queue.ts";
import { spawnTree } from "../src/platform.ts";
import { claudeCode, createAgents, hermes, type Runner } from "../src/agents.ts";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-agent.mjs");
type Turn = { write?: Record<string, string>; sleep?: number; result: { status: string; summary?: string; question?: string; options?: unknown[] } };

/** A fake `claude` on PATH (a .cmd shim on Windows, like npm's), playing the plan in Claude Code's stream format. */
function fakeClaude(planFile: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-bin-"));
  if (process.platform === "win32") fs.writeFileSync(path.join(dir, "claude.cmd"), `@"${process.execPath}" "${FAKE}" %*\r\n`);
  else { fs.writeFileSync(path.join(dir, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`); fs.chmodSync(path.join(dir, "claude"), 0o755); }
  process.env.PATH = dir + path.delimiter + process.env.PATH;
  process.env.FAKE_PLAN = planFile;
}

function setup(plan: Turn[], runner: "fake" | "claude" = "fake") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-q-"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
  fs.mkdirSync(path.join(root, "src"));
  fs.mkdirSync(path.join(root, ".uilab"));
  fs.writeFileSync(path.join(root, "src/a.ts"), "export const a = 1;\n");
  // The lab's check: fails while any file under src says BAD.
  fs.writeFileSync(path.join(root, "check.mjs"), `import fs from "node:fs"; for (const f of fs.readdirSync("src")) if (fs.readFileSync("src/" + f, "utf8").includes("BAD")) { console.log("BAD in " + f); process.exit(1); }`);
  fs.writeFileSync(path.join(root, ".uilab/project.json"), JSON.stringify({ agent: { allow: ["src/**"], checks: [{ name: "check", run: "node check.mjs" }] } }));
  fs.writeFileSync(path.join(root, ".gitignore"), ".uilab/queue.json\n.uilab/snapshots/\n");
  git("init", "-q"); git("config", "core.autocrlf", "false");
  git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  git("add", "-A"); git("commit", "-qm", "init");
  const planFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "uilab-plan-")), "plan.json");
  fs.writeFileSync(planFile, JSON.stringify(plan));
  const sessions: (string | undefined)[] = [];
  // The fake agent speaks Hermes' stream format.
  const fake: Runner = { ...hermes, id: "fake", name: "Fake", launchedUs: () => false, detect: async () => ({ id: "fake", name: "Fake", ok: true, models: [] }),
    start: ({ sessionId, cwd, promptFile }) => { sessions.push(sessionId); return spawnTree(process.execPath, [FAKE, planFile, promptFile], { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FAKE_PLAN: "" } }); } };
  if (runner === "claude") fakeClaude(planFile);
  const q = createQueue({
    project: { root, name: "t", uilabDir: path.join(root, ".uilab") }, labUrl: () => "http://localhost:0", devUrl: "http://localhost:0",
    log: () => {}, frame: () => undefined, onChange: () => {}, agents: createAgents([runner === "claude" ? claudeCode : fake]),
  });
  const calls = () => fs.readFileSync(planFile + ".calls.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; prompt: string });
  const item = (id: string) => q.state().items.find((i: Item) => i.id === id)!;
  const until = async (id: string, statuses: string[], ms = 20_000) => {
    const t0 = Date.now();
    while (!statuses.includes(item(id).status)) {
      if (Date.now() - t0 > ms) throw new Error(`#${item(id).n} stuck in ${item(id).status}: ${item(id).log.join(" | ")}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    return item(id);
  };
  const read = (f: string) => (fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f), "utf8") : null);
  const add = (text: string) => q.add({ frameId: "f", src: "src/a.ts:1:1", label: "a", tag: "div", domPath: "div" }, text);
  return { root, git, q, item, until, read, add, sessions, calls };
}

test("done: one commit with only the task's files", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 2;\n" }, result: { status: "done", summary: "a = 2" } }]);
  const i = t.add("make it 2");
  t.q.sendItems([i.id]);
  const done = await t.until(i.id, ["done", "failed"]);
  assert.equal(done.status, "done", done.error);
  assert.ok(done.checkpoint);
  assert.match(t.git("log", "-1", "--format=%s"), /^uilab #1: make it 2/);
  assert.equal(t.git("show", "--name-only", "--format=", "HEAD"), "src/a.ts");
  assert.deepEqual(done.diff, [{ path: "src/a.ts", add: 1, del: 1 }]);
  assert.deepEqual(done.checks?.map((c) => c.ok), [true]);
});

test("scope: an edit outside the allowed paths reverts the whole task", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 3;\n", "outside.txt": "x" }, result: { status: "done" } }]);
  const i = t.add("touch outside");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "failed");
  assert.match(r.error!, /outside the allowed paths \(outside\.txt\)/);
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
  assert.equal(t.read("outside.txt"), null);
  assert.equal(t.git("rev-list", "--count", "HEAD"), "1");
});

test("scope: tool caches a check leaves (node_modules/.vite, __pycache__) are not the agent's edit", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 5;\n", "node_modules/.vite/vitest/x/results.json": "{}", "py/__pycache__/m.pyc": "x" }, result: { status: "done" } }]);
  const i = t.add("five");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id, ["done", "failed"], 60_000);
  assert.equal(r.status, "done", r.error);
  assert.equal(t.git("show", "--name-only", "--format=", "HEAD"), "src/a.ts");
});

test("checks: one fix round in the same session, then it's committed", async () => {
  const t = setup([
    { write: { "src/a.ts": "BAD\n" }, result: { status: "done" } },
    { write: { "src/a.ts": "export const a = 4;\n" }, result: { status: "done", summary: "fixed" } },
  ]);
  const i = t.add("four");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "done", r.error);
  assert.ok(r.log.some((l) => l.includes("asking the agent to fix")));
  assert.equal(t.sessions.length, 2);
  assert.ok(t.sessions[1]?.startsWith("s-"), "the fix turn resumes the session");
});

test("checks: failing twice restores the files and fails the task", async () => {
  const t = setup([{ write: { "src/a.ts": "BAD\n" }, result: { status: "done" } }, { write: { "src/a.ts": "BAD again\n" }, result: { status: "done" } }]);
  const i = t.add("bad");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "failed");
  assert.match(r.error!, /Checks failed: check/);
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
});

test("question: edits are undone, the answer continues the same session", async () => {
  const t = setup([
    { write: { "src/a.ts": "half-done\n" }, result: { status: "question", question: "Red or blue?" } },
    { write: { "src/a.ts": "export const a = 'blue';\n" }, result: { status: "done", summary: "blue" } },
  ]);
  const i = t.add("colour it");
  t.q.sendItems([i.id]);
  const asked = await t.until(i.id, ["needs_answer", "failed"]);
  assert.equal(asked.question, "Red or blue?");
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
  t.q.answer(i.id, "blue");
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "done", r.error);
  assert.equal(r.requestKind, "answer");
  assert.ok(t.sessions[1]?.startsWith("s-"), "the answer resumes the session");
  assert.equal(r.rounds?.length, 1);
  assert.equal(r.rounds?.[0].outcome, "needs_answer");
});

test("reopen keeps every round; revert undoes all of them", async () => {
  const t = setup([
    { write: { "src/a.ts": "export const a = 5;\n" }, result: { status: "done", summary: "five" } },
    { write: { "src/a.ts": "export const a = 6;\n" }, result: { status: "done", summary: "six" } },
  ]);
  const i = t.add("five");
  t.q.sendItems([i.id]);
  const first = await t.until(i.id, ["done", "failed"]);
  const c1 = first.checkpoint;
  t.q.reopen(i.id, "make it six");
  t.q.sendItems([i.id]);
  await t.until(i.id, ["sent", "in_progress", "done"]);
  const second = await t.until(i.id, ["done", "failed"]);
  assert.equal(second.rounds?.length, 1);
  assert.equal(second.rounds?.[0].checkpoint, c1);
  assert.equal(second.rounds?.[0].summary, "five");
  assert.equal(second.rounds?.[0].outcome, "done");
  assert.equal(second.request, "make it six");
  await t.q.revert(i.id);
  const r = t.item(i.id);
  assert.equal(r.status, "reopened");
  assert.ok(r.revertedBy && r.rounds?.[0].revertedBy);
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
});

test("blocked while the user has uncommitted changes in the agent's scope", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 7;\n" }, result: { status: "done" } }]);
  fs.writeFileSync(path.join(t.root, "src/a.ts"), "export const a = 'mine';\n");
  const i = t.add("seven");
  t.q.sendItems([i.id]);
  for (let k = 0; k < 100 && t.q.state().runner.state !== "blocked"; k++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(t.q.state().runner.state, "blocked");
  assert.match(t.q.state().runner.reason!, /src\/a\.ts/);
  t.git("commit", "-qam", "mine");
  t.q.retry();
  assert.equal((await t.until(i.id, ["done", "failed"])).status, "done");
});

test("a lab log committed by mistake doesn't block the queue when the lab writes it again", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 9;\n" }, result: { status: "done" } }]);
  fs.mkdirSync(path.join(t.root, ".uilab"), { recursive: true });
  fs.writeFileSync(path.join(t.root, ".uilab/project.json"), JSON.stringify({ agent: { allow: ["src/**", ".uilab/**"], checks: [{ name: "check", run: "node check.mjs" }] } }));
  fs.writeFileSync(path.join(t.root, ".uilab/next-dev.log"), "old\n");
  t.git("add", "-f", ".uilab/next-dev.log", ".uilab/project.json"); t.git("commit", "-qm", "log");
  fs.writeFileSync(path.join(t.root, ".uilab/next-dev.log"), "new\n");
  const i = t.add("nine");
  t.q.sendItems([i.id]);
  assert.equal((await t.until(i.id, ["done", "failed"])).status, "done");
});

test("stop kills the agent's process tree and restores its edits", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 8;\n" }, sleep: 30_000, result: { status: "done" } }]);
  const i = t.add("slow");
  t.q.sendItems([i.id]);
  await t.until(i.id, ["in_progress"]);
  for (let k = 0; k < 100 && t.read("src/a.ts") === "export const a = 1;\n"; k++) await new Promise((r) => setTimeout(r, 30));
  t.q.stop(i.id);
  const r = await t.until(i.id, ["reopened", "failed", "done"], 10_000);
  assert.equal(r.status, "reopened");
  assert.match(r.note!, /Stopped/);
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
});

test("rescan maps the project: .uilab only, and remembers how far the map is behind", async () => {
  const t = setup([
    { write: { "src/a.ts": "export const a = 9;\n" }, result: { status: "done" } },
    { write: { ".uilab/pages.json": '{"pages":[]}' }, result: { status: "done", summary: "mapped" } },
  ]);
  const first = t.q.projectTask("rescan");
  const bad = await t.until(first.id, ["done", "failed"]);
  assert.equal(bad.status, "failed", "a rescan never edits the app");
  assert.equal(t.read("src/a.ts"), "export const a = 1;\n");
  assert.equal(t.q.state().map.mappedAt, undefined);
  t.q.projectTask("rescan");
  assert.equal((await t.until(first.id, ["done", "failed"])).status, "done");
  for (let k = 0; k < 100 && !t.q.state().map.mappedAt; k++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(t.q.state().map.mappedAt, t.git("rev-parse", "HEAD"));
  assert.equal(t.q.state().map.behind, 0);
  fs.writeFileSync(path.join(t.root, "src/b.ts"), "export const b = 1;\n");
  t.git("add", "-A"); t.git("commit", "-qm", "outside work");
  await t.q.refreshMap();
  assert.equal(t.q.state().map.behind, 1);
});

test("general comment: no element, no screenshots, the agent gets the whole project", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 10;\n" }, result: { status: "done", summary: "everywhere" } }]);
  const i = t.q.add(undefined, "dark theme everywhere", true);
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "done", r.error);
  assert.equal(r.anchor.frameId, "project");
  const prompt = t.calls()[0].prompt;
  assert.match(prompt, /general comment, not tied to one element/);
  assert.match(prompt, /«dark theme everywhere»/);
  assert.match(t.git("log", "-1", "--format=%s"), /^uilab #1: dark theme everywhere/);
});

test("claude runner: the whole loop through the claude CLI (stdin prompt, stream-json, resume, model)", async () => {
  const t = setup([
    { write: { "src/a.ts": "half\n" }, result: { status: "question", question: "Which one?" } },
    { write: { "src/a.ts": "export const a = 11;\n" }, result: { status: "done", summary: "eleven" } },
  ], "claude");
  const i = t.add("eleven");
  t.q.sendItems([i.id], { model: "opus" });
  assert.equal((await t.until(i.id, ["needs_answer", "failed"])).question, "Which one?");
  t.q.answer(i.id, "this one");
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "done", r.error);
  assert.equal(r.agent, "claude");
  assert.equal(r.model, "opus");
  assert.ok(r.log.some((l) => l.startsWith("▸ Write")), r.log.join(" | "));
  const [first, second] = t.calls();
  const argv = first.argv.join(" ");
  for (const f of ["-p", "--output-format stream-json", "--verbose", "--permission-mode auto", "--model opus"]) assert.ok(argv.includes(f), `${f} in ${argv}`);
  assert.match(argv, /Bash\(node \*\)/, "the check command is allowlisted");
  assert.match(first.prompt, /Comment: «eleven»/, "the prompt comes on stdin");
  assert.match(second.argv.join(" "), /--resume s-\d+/);
  assert.match(second.prompt, /The user answered: «this one»/);
});

test("set up: maps into .uilab only and clears needsSetup", async () => {
  const t = setup([{ write: { ".uilab/pages.json": '{"pages":[]}' }, result: { status: "done", summary: "set up" } }]);
  fs.rmSync(path.join(t.root, ".uilab/project.json"));
  t.git("commit", "-qam", "no lab config yet");
  assert.equal(t.q.state().map.needsSetup, true);
  const i = t.q.projectTask("setup");
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "done", r.error);
  assert.equal(t.q.state().map.needsSetup, false);
  const prompt = t.calls()[0].prompt;
  assert.match(prompt, /Set up this project in UI Lab/);
  assert.match(prompt, /"checks"/);
});

// Visual editor (PLAN #49, #53): Apply = one item; literal edits are written by the lab, the rest goes to the agent.
const editSetup = (plan: Turn[]) => {
  const t = setup(plan);
  fs.writeFileSync(path.join(t.root, "src/Box.tsx"), `export const Box = () => (\n  <div className="p-2 text-sm">\n    <p>Hello</p>\n  </div>\n);\n`);
  t.git("add", "-A"); t.git("commit", "-qm", "box");
  const anchor = { frameId: "f", src: "src/Box.tsx:2:3", label: "Box › div", tag: "div", domPath: "div" };
  const levels = [{ src: "src/Box.tsx:2:3", label: "Box › div", count: 1, comp: false }];
  return { ...t, anchor, levels };
};

test("edits: literal changes are written and committed without an agent", async () => {
  const t = editSetup([]);
  const i = t.q.addEdits([{ anchor: t.anchor, scope: "instance", levels: t.levels, changes: [{ prop: "padding", label: "Padding", from: "8px", to: "24px", css: { padding: "24px" }, tw: "p-6", group: "p" }] }]);
  const done = await t.until(i.id, ["done", "failed"]);
  assert.equal(done.status, "done", done.error);
  assert.equal(done.agent, "editor");
  assert.match(t.read("src/Box.tsx")!, /className="p-6 text-sm"/);
  assert.match(t.git("log", "-1", "--format=%s"), /^uilab #\d+: Edit · /);
  assert.ok(!fs.existsSync(t.root + "/plan.json.calls.jsonl"));
});

test("edits: what isn't a literal goes to the agent as a spec, after the literal part is written", async () => {
  const t = editSetup([{ write: { "src/extra.css": ".x{}\n" }, result: { status: "done", summary: "colour via css" } }]);
  const i = t.q.addEdits([{ anchor: t.anchor, scope: "instance", levels: t.levels, changes: [
    { prop: "padding", label: "Padding", from: "8px", to: "24px", css: { padding: "24px" }, tw: "p-6", group: "p" },
    { prop: "shadow", label: "Shadow", from: "none", to: "0 1px 2px red", css: { "box-shadow": "0 1px 2px red" } },
  ] }]);
  const done = await t.until(i.id, ["done", "failed"]);
  assert.equal(done.status, "done", done.error);
  const prompt = t.calls()[0].prompt;
  assert.match(prompt, /edits from the visual editor/);
  assert.match(prompt, /already wrote these directly[\s\S]*Padding 24px/);
  assert.match(prompt, /Shadow: none → 0 1px 2px red/);
  assert.doesNotMatch(prompt.split("already wrote")[1].split("1. Frame")[1], /- Padding/);
  assert.match(t.read("src/Box.tsx")!, /p-6/);
  assert.match(done.agentSummary!, /^Written directly: /);
});

test("edits + a comment: one item that waits for Send; the literal part is written, the agent gets the comment", async () => {
  const t = editSetup([{ result: { status: "done", summary: "comment done" } }]);
  const i = t.q.addEdits([{ anchor: t.anchor, scope: "instance", levels: t.levels, changes: [{ prop: "padding", label: "Padding", from: "8px", to: "24px", css: { padding: "24px" }, tw: "p-6", group: "p" }] }],
    undefined, { text: "and make it friendlier", send: false });
  assert.equal(t.item(i.id).status, "draft", "a comment waits in the queue");
  assert.match(t.item(i.id).text, /^and make it friendlier\n\nEdit · /);
  t.q.sendItems([i.id]);
  const done = await t.until(i.id, ["done", "failed"], 60_000);
  assert.equal(done.status, "done", done.error);
  assert.match(t.read("src/Box.tsx")!, /p-6/);
  assert.match(t.calls()[0].prompt, /The user's comment with these edits: «and make it friendlier»/);
  assert.match(t.git("log", "-1", "--format=%s"), /^uilab #\d+: and make it friendlier/);
});

test("options: the agent proposes looks and edits nothing; an edit fails the task", async () => {
  const opts = [{ name: "Calm", why: "less noise", changes: [{ label: "Background", css: { "background-color": "#111" }, tw: "bg-zinc-900" }] }, { name: "junk" }];
  const t = editSetup([{ result: { status: "done", summary: "two looks", options: opts } }, { write: { "src/Box.tsx": "x" }, result: { status: "done", summary: "oops", options: opts } }]);
  const i = t.q.addOptions(t.anchor, "make it calmer", { className: "p-2 text-sm" });
  const done = await t.until(i.id, ["accepted", "failed"], 60_000);
  assert.equal(done.status, "accepted", done.error);
  assert.deepEqual(done.options, [{ name: "Calm", why: "less noise", changes: [{ label: "Background", css: { "background-color": "#111" }, tw: "bg-zinc-900" }] }]);
  assert.match(t.calls()[0].prompt, /options for one element \(propose, DON'T edit\)[\s\S]*«make it calmer»[\s\S]*Rendered class: "p-2 text-sm"/);
  assert.equal(done.checkpoint, undefined);
  const j = t.q.addOptions(t.anchor, "again", undefined);
  const bad = await t.until(j.id, ["accepted", "failed"], 60_000);
  assert.equal(bad.status, "failed");
  assert.doesNotMatch(t.read("src/Box.tsx")!, /^x$/, "its edit was reverted");
});

test("start: runs by itself on a first open, fills data without asking, ends with next-task cards; edits only .uilab (PLAN #134-138)", async () => {
  const t = setup([
    { write: { ".uilab/fixtures/recorded/api/status.json": "{}" }, result: { status: "done", summary: "filled", next: [
      { title: "Show every screen", line: "Search, Collection, Home", task: "setup" },
      { title: "Give cards room", line: "Home: monitor names", frame: "page-home", src: "src/a.ts:1:1" },
      { line: "no title: dropped" },
    ] } },
  ]);
  fs.rmSync(path.join(t.root, ".uilab/project.json"));
  fs.writeFileSync(path.join(t.root, ".uilab/canvas.json"), JSON.stringify({ seen: [{ route: "/#/search", name: "Search" }] }));
  t.git("add", "-A"); t.git("commit", "-qm", "fresh");
  process.env.UILAB_AUTOSTART = "1";
  try { await t.q.autoStart(); await t.q.autoStart(); } finally { delete process.env.UILAB_AUTOSTART; }
  const starts = t.q.state().items.filter((i: Item) => i.kind === "start");
  assert.equal(starts.length, 1, "once");
  const done = await t.until(starts[0].id, ["done", "needs_answer", "failed"]);
  assert.equal(done.status, "done", done.error);
  assert.equal(t.calls().length, 1, "one turn: no approval round");
  const prompt = t.calls()[0].prompt;
  assert.match(prompt, /Start: the user just opened this project/);
  assert.match(prompt, /decide it yourself, don't ask/);
  assert.doesNotMatch(prompt, /As it is/, "no data question");
  assert.match(prompt, /never data chores/);
  assert.match(prompt, /already reached in the running app \(no frame yet\): Search \(\/#\/search\)/);
  assert.deepEqual(done.next?.map((n) => [n.title, n.task, n.frame]), [["Show every screen", "setup", undefined], ["Give cards room", undefined, "page-home"]]);
  assert.equal(t.q.state().map.needsSetup, false, "a finished Start is the project's first set-up");
  await t.q.autoStart();
  assert.equal(t.q.state().items.filter((i: Item) => i.kind === "start").length, 1, "never again");
});

test("start: a question it can't avoid comes with clean choices; the answer continues the same task", async () => {
  const t = setup([
    { result: { status: "question", question: "The app needs a login. How should the frames show it?", choices: [{ label: "Signed in", description: "sample user" }, { label: "Login screen" }, "Both", { nope: 1 }] } },
    { result: { status: "done", summary: "ok" } },
  ]);
  const i = t.q.projectTask("start");
  const asked = await t.until(i.id, ["needs_answer", "failed"]);
  assert.equal(asked.status, "needs_answer", asked.error);
  assert.deepEqual(asked.choices, [{ label: "Signed in", description: "sample user" }, { label: "Login screen", description: undefined }, { label: "Both", description: undefined }]);
  t.q.answer(asked.id, "Signed in");
  const done = await t.until(asked.id, ["done", "failed"]);
  assert.equal(done.status, "done", done.error);
  assert.match(t.calls()[1].prompt, /The user answered: «Signed in»/);
});

test("start: an edit to the app's code reverts the task", async () => {
  const t = setup([{ write: { "src/a.ts": "export const a = 9;\n" }, result: { status: "done" } }]);
  const i = t.q.projectTask("start");
  const r = await t.until(i.id, ["done", "failed"]);
  assert.equal(r.status, "failed");
  assert.match(r.error!, /outside the allowed paths \(src\/a\.ts\)/);
});
