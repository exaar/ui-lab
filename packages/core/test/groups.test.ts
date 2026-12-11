// Groups (PLAN #74–87): routes → groups, route templates, files → groups through the import graph, and the queue's
// group scope (own + shared files, never another group's own files; shared edits name the other groups).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { OTHER, fileOwnership, groupOfPage, groupOfRoute, isTemplate, matchesTemplate, mergeGroups, readGroups, routeScore, type GroupDef } from "../src/groups.ts";
import { createQueue, type Item } from "../src/queue.ts";
import { createAgents, hermes, type Runner } from "../src/agents.ts";
import { spawnTree } from "../src/platform.ts";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-agent.mjs");

const SITE: GroupDef[] = [
  { id: "public", name: "Public site", routes: ["/", "/project", "/contacts", "/admin"], files: ["src/app/page.tsx", "src/app/project/**"] },
  { id: "crm", name: "CRM", routes: ["/tools/crm"], files: ["src/crm/**"] },
  { id: "fin", name: "Billing", routes: ["/tools/billing"], files: ["src/fin/**"] },
];

test("routes: longest prefix wins, query and trailing slash ignored, / only matches itself", () => {
  assert.equal(groupOfRoute(SITE, "/tools/billing?tab=inbox"), "fin");
  assert.equal(groupOfRoute(SITE, "/tools/crm/"), "crm");
  assert.equal(groupOfRoute(SITE, "/tools/crm?tab=log"), "crm");
  assert.equal(groupOfRoute(SITE, "/"), "public");
  assert.equal(groupOfRoute(SITE, "/project/hebron_2025"), "public");
  assert.equal(groupOfRoute(SITE, "/contacts"), "public");
  assert.equal(groupOfRoute(SITE, "/tools"), OTHER, "a route no group claims is Other");
  assert.equal(groupOfRoute(SITE, "/tools/crmX"), OTHER, "a prefix only matches whole segments");
  assert.equal(routeScore("/#/remote", "/#/remote"), "/#/remote".length + 1, "hash routes");
  // The user's move beats the route.
  assert.equal(groupOfPage(SITE, { id: "c", name: "c", route: "/contacts", group: "crm" }), "crm");
});

test("route templates: one frame for every /project/<slug>", () => {
  assert.ok(isTemplate("/project/[slug]"));
  assert.ok(isTemplate("/user/:id"));
  assert.ok(!isTemplate("/project/hebron"));
  assert.ok(matchesTemplate("/project/[slug]", "/project/hebron_2025"));
  assert.ok(matchesTemplate("/project/[slug]", "/project/hebron_2025?x=1"));
  assert.ok(!matchesTemplate("/project/[slug]", "/project/a/b"));
  assert.ok(matchesTemplate("/docs/[...path]", "/docs/a/b"));
  assert.ok(matchesTemplate("/user/:id", "/user/7"));
});

/** A small project: two tools, a shared ui file both use (one through the @/ alias), a lib only one uses. */
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-g-"));
  const w = (f: string, s: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
  w("tsconfig.json", `{ // comments are fine\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] }, } }`);
  w("src/ui.tsx", "export const Button = () => null;\n");
  w("src/lib/money.ts", "export const fmt = (n: number) => String(n);\n");
  w("src/fin/Page.tsx", `import { Button } from "../ui";\nimport { fmt } from "@/lib/money";\nexport default () => Button();\n`);
  w("src/crm/Feed.tsx", `import { Button } from "@/ui";\nexport default () => Button();\n`);
  w("src/app/tools/billing/page.tsx", `import P from "@/fin/Page";\nexport default P;\n`);
  w(".uilab/project.json", JSON.stringify({ agent: { allow: ["src/**"], checks: [] }, groups: [
    { id: "fin", name: "Billing", routes: ["/tools/billing"], files: ["src/fin/**"], checks: [{ name: "fin-check", run: "node -e \"process.exit(0)\"" }] },
    { id: "crm", name: "CRM", routes: ["/tools/crm"], files: ["src/crm/**"] },
  ] }));
  return { root, info: { root, name: "g", uilabDir: path.join(root, ".uilab") } };
}

test("files: owners by globs and page files, shared ones found through the import graph", () => {
  const { info } = project();
  const groups = readGroups(info);
  const pages = [{ id: "fin", name: "Fin", route: "/tools/billing", file: "src/app/tools/billing/page.tsx" }];
  const o = fileOwnership(info, groups, pages);
  assert.deepEqual(o.owners("src/fin/Page.tsx"), ["fin"]);
  assert.deepEqual(o.owners("src/app/tools/billing/page.tsx"), ["fin"], "a page's own file belongs to its group");
  assert.deepEqual(o.owners("src/ui.tsx"), []);
  assert.deepEqual(o.usedBy("src/ui.tsx").sort(), ["crm", "fin"], "relative and @/ imports both count");
  assert.deepEqual(o.usedBy("src/lib/money.ts"), ["fin"]);
  assert.ok(o.reachers("src/ui.tsx").has("src/app/tools/billing/page.tsx"));
});

test("files: a file declared for one group that another group imports is shared in fact", () => {
  const { root, info } = project();
  fs.writeFileSync(path.join(root, "src/fin/Card.tsx"), "export const Card = () => null;\n");
  fs.writeFileSync(path.join(root, "src/crm/Feed.tsx"), `import { Button } from "@/ui";\nimport { Card } from "@/fin/Card";\nexport default () => [Button(), Card()];\n`);
  const o = fileOwnership(info, readGroups(info), []);
  assert.deepEqual(o.owners("src/fin/Card.tsx"), [], "CRM uses it: no single owner");
  assert.deepEqual(o.usedBy("src/fin/Card.tsx").sort(), ["crm", "fin"]);
  assert.deepEqual(o.owners("src/fin/Page.tsx"), ["fin"], "only Billing uses it: still Billing's");
});

test("merge: routes, files and checks move over, the group is gone", () => {
  const { info } = project();
  mergeGroups(info, "crm", "fin");
  const gs = readGroups(info);
  assert.deepEqual(gs.map((g) => g.id), ["fin"]);
  assert.deepEqual(gs[0].routes, ["/tools/billing", "/tools/crm"]);
  assert.deepEqual(gs[0].files, ["src/fin/**", "src/crm/**"]);
});

function queue(plan: unknown[]) {
  const { root, info } = project();
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
  fs.writeFileSync(path.join(root, ".gitignore"), ".uilab/queue.json\n.uilab/snapshots/\n");
  git("init", "-q"); git("config", "core.autocrlf", "false");
  git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  git("add", "-A"); git("commit", "-qm", "init");
  const planFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "uilab-plan-")), "plan.json");
  fs.writeFileSync(planFile, JSON.stringify(plan));
  const fake: Runner = { ...hermes, id: "fake", name: "Fake", launchedUs: () => false,
    start: ({ cwd, promptFile }) => spawnTree(process.execPath, [FAKE, planFile, promptFile], { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FAKE_PLAN: "" } }) };
  const frames: Record<string, string> = { "page-fin": "fin", "page-crm": "crm" };
  const q = createQueue({
    project: info, labUrl: () => "http://localhost:0", devUrl: "http://localhost:0", log: () => {}, frame: () => undefined, onChange: () => {},
    agents: createAgents([fake]),
    groups: () => {
      const list = readGroups(info);
      const o = fileOwnership(info, list, []);
      return { list, ...o, frameGroup: (id) => frames[id], pagesOf: (g) => Object.entries(frames).filter(([, x]) => x === g).map(([id]) => ({ id, name: id, file: "" })) };
    },
  });
  const item = (id: string) => q.state().items.find((i: Item) => i.id === id)!;
  const until = async (id: string) => {
    const t0 = Date.now();
    while (!["done", "failed"].includes(item(id).status)) {
      if (Date.now() - t0 > 60_000) throw new Error(`stuck: ${item(id).log.join(" | ")}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    return item(id);
  };
  const calls = () => fs.readFileSync(planFile + ".calls.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l) as { prompt: string });
  const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
  return { q, until, git, calls, read };
}

test("queue: a group's comment never edits another group's own files", async () => {
  const t = queue([{ write: { "src/crm/Feed.tsx": "export default () => 1;\n" }, result: { status: "done" } }]);
  const i = t.q.add({ frameId: "page-fin", src: "src/fin/Page.tsx:1:1", label: "x", tag: "div", domPath: "div" }, "denser");
  assert.equal(i.group, "fin");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id);
  assert.equal(r.status, "failed");
  assert.match(r.error!, /another group \(src\/crm\/Feed\.tsx → CRM\)/);
  assert.match(t.read("src/crm/Feed.tsx"), /Button/, "reverted");
  const p = t.calls()[0].prompt;
  assert.match(p, /Group: «Billing»/);
  assert.match(p, /never edit them.*CRM: src\/crm\/\*\*/s);
});

test("queue: a shared edit is allowed and names the other groups it changes; group checks run too", async () => {
  const t = queue([{ write: { "src/ui.tsx": "export const Button = () => 'b';\n" }, result: { status: "done", summary: "button" } }]);
  const i = t.q.add({ frameId: "page-fin", src: "src/fin/Page.tsx:1:1", label: "x", tag: "div", domPath: "div" }, "button");
  t.q.sendItems([i.id]);
  const r = await t.until(i.id);
  assert.equal(r.status, "done", r.error);
  assert.deepEqual(r.affects?.map((a) => [a.group, a.files]), [["crm", ["src/ui.tsx"]]]);
  assert.ok(r.checks?.some((c) => c.name === "fin-check" && c.ok), "the group's own check ran");
  assert.ok(r.log.some((l) => l.includes("also changes CRM")));
});

test("queue: a general comment can be about one group or the whole project", async () => {
  const t = queue([{ result: { status: "done", summary: "nothing" } }, { result: { status: "done", summary: "nothing" } }]);
  const a = t.q.add(undefined, "denser tables", false, undefined, "crm");
  const b = t.q.add(undefined, "dark theme everywhere");
  assert.equal(a.group, "crm");
  assert.equal(b.group, undefined);
  t.q.sendItems([a.id, b.id]);
  await t.until(a.id); await t.until(b.id);
  const [pa, pb] = t.calls().map((c) => c.prompt);
  assert.match(pa, /about the group «CRM»/);
  assert.match(pa, /about THIS group only/);
  assert.match(pb, /the whole project, every group/);
});
