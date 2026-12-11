// `uilab doctor` and `uilab kit` (PLAN #61): is this machine ready, and the agent kit (skill + MCP server) installed into
// every agent found. Agents are reached only through their own CLIs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgents } from "./agents.ts";
import { findCommand, runCommand } from "./platform.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(HERE, "../bin/uilab.mjs");
const SKILL = path.resolve(HERE, "../../../kit/ui-lab/SKILL.md");
const MCP = [process.execPath, BIN, "mcp"];

/** Where each agent keeps skills, and how to (re)register the MCP server with its CLI. */
const KITS: Record<string, { skillsDir: (bin: string) => Promise<string>; hasMcp: (bin: string) => Promise<boolean>; addMcp: (bin: string) => Promise<{ code: number; out: string }> }> = {
  claude: {
    skillsDir: async () => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "skills"),
    hasMcp: async (bin) => (await runCommand(bin, ["mcp", "get", "uilab"])).code === 0,
    addMcp: async (bin) => {
      await runCommand(bin, ["mcp", "remove", "uilab", "-s", "user"]);
      return runCommand(bin, ["mcp", "add", "-s", "user", "uilab", "--", ...MCP]);
    },
  },
  hermes: {
    skillsDir: async (bin) => {
      const cfg = (await runCommand(bin, ["config", "path"])).out.trim().split(/\r?\n/).pop() ?? "";
      return path.join(cfg ? path.dirname(cfg) : process.env.HERMES_HOME ?? path.join(os.homedir(), ".hermes"), "skills");
    },
    hasMcp: async (bin) => /\builab\b/.test((await runCommand(bin, ["mcp", "list"])).out),
    addMcp: async (bin) => {
      await runCommand(bin, ["mcp", "remove", "uilab"]);
      // `hermes mcp add` connects, lists the tools and asks whether to enable them all.
      return runCommand(bin, ["mcp", "add", "uilab", "--command", MCP[0], "--args", ...MCP.slice(1)], { timeout: 120_000, input: "Y\n" });
    },
  },
};

async function kitState(id: string) {
  const kit = KITS[id], bin = kit && findCommand(id);
  if (!kit || !bin) return null;
  const file = path.join(await kit.skillsDir(bin), "ui-lab", "SKILL.md");
  const skill = !fs.existsSync(file) ? "missing" : fs.readFileSync(file, "utf8") === fs.readFileSync(SKILL, "utf8") ? "ok" : "outdated";
  return { bin, kit, file, skill, mcp: await kit.hasMcp(bin) };
}

export async function doctor() {
  let bad = 0;
  const line = (ok: boolean | "warn", what: string, fix?: string) => {
    if (ok === false) bad++;
    console.log(`${ok === true ? "✓" : ok === "warn" ? "!" : "✗"} ${what}${ok !== true && fix ? `\n    → ${fix}` : ""}`);
  };
  const [maj, min] = process.versions.node.split(".").map(Number);
  line(maj > 22 || (maj === 22 && min >= 18), `Node ${process.versions.node}`, "Node 22.18 or newer (https://nodejs.org)");
  line(!!findCommand("git"), "git", "install git: checkpoints and Revert need it");
  line(!!findCommand("uilab"), "uilab on PATH", `npm link (in ${path.resolve(HERE, "../../..")})`);
  try {
    const { chromium } = await import("playwright-core");
    let ok = "";
    for (const channel of ["msedge", "chrome"]) { try { const b = await chromium.launch({ channel, headless: true }); await b.close(); ok = channel; break; } catch { /* next */ } }
    line(!!ok, ok ? `browser for screenshots: ${ok === "msedge" ? "Edge" : "Chrome"}` : "browser for screenshots", "install Google Chrome or Microsoft Edge");
  } catch (e) { line(false, "browser for screenshots", String(e)); }
  const agents = await createAgents().ready;
  const found = agents.filter((a) => a.ok);
  for (const a of agents) line(a.ok ? true : "warn", a.ok ? `${a.name} ${a.version ?? ""}`.trim() : `${a.name}: ${a.error}`);
  if (!found.length) line(false, "no agent found", "install Claude Code (https://claude.com/claude-code) or Hermes, then run uilab doctor again");
  for (const a of found) {
    const k = await kitState(a.id);
    if (!k) continue;
    line(k.skill === "ok" ? true : "warn", `${a.name}: UI Lab skill ${k.skill}`, "uilab kit");
    line(k.mcp ? true : "warn", `${a.name}: uilab MCP server ${k.mcp ? "registered" : "missing"}`, "uilab kit");
  }
  console.log(bad ? `\n${bad} problem${bad > 1 ? "s" : ""} to fix.` : "\nReady: ask your agent to open a project in UI Lab.");
  return bad ? 1 : 0;
}

/** Into every agent found, or only `only` (claude / hermes). */
export async function kit(only?: string) {
  const agents = (await createAgents().ready).filter((a) => a.ok && (!only || a.id === only));
  if (!agents.length) { console.log("No agent found (Claude Code, Hermes): install one first."); return 1; }
  let bad = 0;
  for (const a of agents) {
    const k = await kitState(a.id);
    if (!k) continue;
    fs.mkdirSync(path.dirname(k.file), { recursive: true });
    fs.copyFileSync(SKILL, k.file);
    console.log(`✓ ${a.name}: skill → ${k.file}`);
    const r = await k.kit.addMcp(k.bin);
    if (r.code === 0 && (await k.kit.hasMcp(k.bin))) console.log(`✓ ${a.name}: MCP server "uilab" → ${MCP.join(" ")}`);
    else { bad++; console.log(`✗ ${a.name}: could not register the MCP server:\n${r.out.trim().slice(-800)}`); }
  }
  console.log(bad ? "" : "\nRestart the agent's session to load the skill and the MCP tools.");
  return bad ? 1 : 0;
}
