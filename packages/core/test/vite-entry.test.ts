// The react-vite adapter loads the project's own Vite as ESM: Vite ≤5 resolves to a CJS build under require (clean-room find).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { viteEsmEntry } from "../../adapter-react-vite/src/index.ts";

const project = (exportsField: unknown) => {
  // realpath: macOS tmpdir is a symlink (/var → /private/var) and require.resolve answers with the real path.
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "uilab-vite-")));
  const v = path.join(d, "node_modules", "vite");
  fs.mkdirSync(path.join(v, "dist"), { recursive: true });
  fs.writeFileSync(path.join(d, "package.json"), "{}");
  fs.writeFileSync(path.join(v, "package.json"), JSON.stringify({ name: "vite", main: "./index.cjs", exports: exportsField }));
  return { d, v, req: createRequire(path.join(d, "package.json")) };
};

test("Vite 5 layout (import/require conditions): the ESM entry, not index.cjs", () => {
  const { v, req } = project({ ".": { import: { types: "./dist/index.d.ts", default: "./dist/index.js" }, require: { default: "./index.cjs" } }, "./package.json": "./package.json" });
  assert.equal(viteEsmEntry(req), path.join(v, "dist", "index.js"));
});

test("Vite 6+ layout (plain string export) resolves as is", () => {
  const { v, req } = project({ ".": "./dist/index.js", "./package.json": "./package.json" });
  assert.equal(viteEsmEntry(req), path.join(v, "dist", "index.js"));
});
