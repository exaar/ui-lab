// uilab CLI.   uilab open <path> [--group <id>] [--port 4870] [--no-open] [--idle 30] · uilab doctor · uilab kit · uilab mcp
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openProject } from "./project.ts";
import { findApp } from "./detect.ts";
import { needsInstall, pendingInstall } from "./pending.ts";
import { appDir } from "./adapter.ts";
import { startLabServer } from "./server.ts";
import { createData } from "./data.ts";
import type { FrameworkAdapter } from "./adapter.ts";
import { openUrl, spawnDetached } from "./platform.ts";
import { reactVite } from "../../adapter-react-vite/src/index.ts";
import { nextjs } from "../../adapter-next/src/index.ts";
import { web } from "../../adapter-web/src/index.ts";

// Next first: a Next project may also carry vite (vitest), never the other way round. Any web project last: it takes
// whatever the rich adapters didn't, and Set up finds how it runs (PLAN #65).
const ADAPTERS: FrameworkAdapter[] = [nextjs, reactVite, web];

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const log = (s: string) => console.log(`[uilab] ${s}`);

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bin/uilab.mjs");

async function open(target: string) {
  // A restart (/api/restart): the lab we replace must have let go of its ports first.
  const prev = Number(opt("wait-for", "0"));
  for (let k = 0; prev && k < 120; k++) { try { process.kill(prev, 0); } catch { break; } await new Promise((r) => setTimeout(r, 250)); }
  // Detect before openProject: it creates .uilab/, which must not be left behind in a project the lab can't run.
  const root = path.resolve(target);
  if (!fs.existsSync(root)) throw new Error(`No such folder: ${root}`);
  const found = await findApp(root, ADAPTERS.filter((a) => a !== web), web);
  if (!(await found.adapter.detect(path.join(root, found.app)))) throw new Error(`No adapter can run ${root}.`);
  if (found.app) log(`app in ${found.app}${found.others.length ? ` (also found: ${found.others.join(", ")})` : ""}`);
  // A .uilab/ this run creates goes again if the lab fails to start (e.g. the project's dev server won't boot).
  const fresh = !fs.existsSync(path.join(root, ".uilab"));
  try { await boot(root, found.adapter, found.app); }
  catch (e) {
    if (fresh) fs.rmSync(path.join(root, ".uilab"), { recursive: true, force: true });
    throw e;
  }
}

async function boot(root: string, adapter: FrameworkAdapter, app: string) {
  const project = openProject(root, app);
  log(`project ${project.name} · adapter ${adapter.id}`);

  const port = Number(opt("port", "4870"));
  // Lab and target servers start in parallel; neither waits on the other.
  // Frame data is served by core, mounted by the adapter on the project's own dev server.
  let lab: Awaited<ReturnType<typeof startLabServer>> | undefined;
  const data = createData(project, log, (reload) => lab?.dataEvent(reload));
  const targetPort = Number(opt("target-port", "5180"));
  // A fresh clone: the app's dependencies aren't there yet. The lab opens anyway and installs on the user's click.
  const framework = adapter.id === "next" ? "next" : adapter.id === "react-vite" ? "vite" : null;
  const run = framework && needsInstall(appDir(project), framework)
    ? await pendingInstall({ dir: appDir(project), rel: project.app ?? "", port: targetPort, log, onApp: () => lab?.appEvent(), restart: () => restart() })
    : await adapter.start(project, { port: targetPort, log, middleware: data.middleware,
      onReload: (why) => lab?.reloadEvent(why), onApp: () => lab?.appEvent() });
  log(`target dev server ${run.url}`);

  let closing = false;
  const shutdown = async (why: string) => {
    if (closing) return;
    closing = true;
    log(`stopping (${why})`);
    await Promise.allSettled([lab?.close(), run.stop()]);
    process.exit(0);
  };
  const restart = () => {
    const logFile = path.join(os.tmpdir(), `uilab-${port}.log`);
    spawnDetached(process.execPath, [BIN, "open", root, "--port", String(port), "--target-port", opt("target-port", "5180"), "--idle", opt("idle", "30"), "--no-open", "--wait-for", String(process.pid)], logFile);
    void shutdown("restarting on the updated lab code");
  };
  lab = await startLabServer({ project, adapter, run, data, port, idleMinutes: Number(opt("idle", "30")), onIdle: () => shutdown("idle, no lab tabs open"), onShutdown: () => shutdown("asked to stop"), onRestart: restart, log,
    focus: opt("group", "") || undefined });
  log(`UI Lab ready: ${lab.url}`);
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  if (!flag("no-open")) openUrl(lab.url);
}

const [cmd, target] = args;
const fail = (e: any) => { console.error(`[uilab] ${e?.stack ?? e}`); process.exit(1); };
if (cmd === "open" && target) open(target).catch(fail);
else if (cmd === "mcp") import("./mcp.ts").then((m) => m.serveMcp()).catch(fail);
else if (cmd === "doctor" || cmd === "kit") import("./install.ts").then((m) => (cmd === "doctor" ? m.doctor() : m.kit(target))).then((code) => process.exit(code), fail);
else {
  console.log(`usage:
  uilab open <project-path> [--group <id>] [--port 4870] [--target-port 5180] [--idle 30] [--no-open]
  uilab doctor     is this machine ready (Node, git, browser, agents, agent kit)
  uilab kit [claude|hermes]   install the agent kit (skill + MCP server) into every agent found, or one
  uilab mcp        the MCP server (stdio), started by your agent`);
  process.exit(cmd ? 1 : 0);
}
