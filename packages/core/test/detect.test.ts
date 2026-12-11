// Where the app lives (PLAN #134): a rich app anywhere in the repo beats the any-web fallback; the root wins; project.json
// pins it. A fresh clone's install command comes from its lockfile.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findApp, richApps } from "../src/detect.ts";
import { installCommand, needsInstall } from "../src/pending.ts";
import { reactVite } from "../../adapter-react-vite/src/index.ts";
import { nextjs } from "../../adapter-next/src/index.ts";
import { web } from "../../adapter-web/src/index.ts";

const RICH = [nextjs, reactVite];
const repo = (files: Record<string, string>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-detect-"));
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); }
  return root;
};
const VITE_APP = (dir: string) => ({ [`${dir}package.json`]: JSON.stringify({ dependencies: { react: "19", vite: "8" } }), [`${dir}vite.config.ts`]: "export default {}" });

test("a React+Vite app in a subfolder of a Python repo is found there", async () => {
  const root = repo({ "server.py": "", "remote/server.py": "", ...VITE_APP("remote/ui/"), "remote/ui/node_modules/x/package.json": "{}" });
  const f = await findApp(root, RICH, web);
  assert.equal(f.adapter.id, "react-vite");
  assert.equal(f.app, "remote/ui");
});

test("an app at the root is the project's app; nested ones aren't looked for", async () => {
  const root = repo({ ...VITE_APP(""), ...VITE_APP("examples/demo/") });
  assert.deepEqual((await richApps(root, RICH)).map((x) => x.app), [""]);
});

test("several apps: nearest first, the rest reported; project.json app / adapter pins the choice", async () => {
  const root = repo({ ...VITE_APP("apps/admin/"), ...VITE_APP("web/") });
  const f = await findApp(root, RICH, web);
  assert.equal(f.app, "web");
  assert.deepEqual(f.others, ["apps/admin"]);
  fs.mkdirSync(path.join(root, ".uilab"));
  fs.writeFileSync(path.join(root, ".uilab/project.json"), JSON.stringify({ app: "apps/admin/" }));
  assert.equal((await findApp(root, RICH, web)).app, "apps/admin");
  fs.writeFileSync(path.join(root, ".uilab/project.json"), JSON.stringify({ adapter: "web" }));
  assert.equal((await findApp(root, RICH, web)).adapter.id, "web");
});

test("no rich app anywhere: any web project at the root", async () => {
  const root = repo({ "index.html": "<p>x</p>", "node_modules/react/package.json": "{}" });
  const f = await findApp(root, RICH, web);
  assert.equal(f.adapter.id, "web");
  assert.equal(f.app, "");
});

test("install: the lockfile's own command; only when node_modules is missing", () => {
  assert.equal(installCommand(repo({ "package.json": "{}", "package-lock.json": "{}" })), "npm ci");
  assert.equal(installCommand(repo({ "package.json": "{}", "pnpm-lock.yaml": "" })), "pnpm install --frozen-lockfile");
  assert.equal(installCommand(repo({ "package.json": "{}", "yarn.lock": "" })), "yarn install --frozen-lockfile");
  assert.equal(installCommand(repo({ "package.json": "{}" })), "npm install");
  assert.equal(needsInstall(repo({ "package.json": "{}" }), "vite"), true);
  assert.equal(needsInstall(repo({ "package.json": "{}", "node_modules/vite/package.json": "{}" }), "vite"), false);
  const hoisted = repo({ "node_modules/vite/package.json": "{}", "apps/web/package.json": "{}" });
  assert.equal(needsInstall(path.join(hoisted, "apps/web"), "vite"), false, "found in a folder above");
});
