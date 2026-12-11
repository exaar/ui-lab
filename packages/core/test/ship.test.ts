// Ship runner: a command that prints its result but never exits must not hold the lab at "running" (PLAN: ship contract).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.UILAB_SHIP_GRACE_MS = "500";
const { createShip } = await import("../src/ship.ts");

test("ship: ::shipped then a hung process → the run finishes ok and the process is stopped", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-ship-"));
  const uilabDir = path.join(root, ".uilab");
  fs.mkdirSync(uilabDir);
  const script = path.join(root, "ship.mjs");
  fs.writeFileSync(script, `if (process.argv.includes("--status")) { console.log('::status {"head":"a","live":"a","commits":[],"files":[],"removed":[],"suites":[]}'); process.exit(0); }
console.log("::step build Build"); console.log("::shipped abc123"); setInterval(() => {}, 1000);`);
  fs.writeFileSync(path.join(uilabDir, "project.json"), JSON.stringify({ ship: { command: `node "${script.replace(/\\/g, "/")}"` } }));
  const ship = createShip({ project: { root, name: "t", uilabDir } as never, items: () => [], onChange: () => {}, log: () => {} });
  ship.start();
  const t0 = Date.now();
  while (ship.state().current?.finishedAt === undefined) {
    if (Date.now() - t0 > 20_000) throw new Error("ship never finished: " + JSON.stringify(ship.state().current));
    await new Promise((r) => setTimeout(r, 50));
  }
  const cur = ship.state().current!;
  assert.equal(cur.ok, true, cur.error);
  assert.equal(cur.shipped, "abc123");
  assert.deepEqual(cur.steps.map((s) => s.state), ["ok"]);
  assert.ok(cur.lines.some((l) => l.includes("did not exit")));
});
