// Agent runners (PLAN #40–41, #59–60): how the lab starts one turn of an agent CLI headless and reads its stream.
// Core knows agents only through this interface; adding one = one more Runner here (docs/agents.md).
import fs from "node:fs";
import type { ChildProcess } from "node:child_process";
import { findCommand, runCommand, spawnTree } from "./platform.ts";

/** What the queue needs from an agent's stream, whatever its format. */
export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; input?: unknown }
  | { type: "tool_error"; text: string }
  /** The turn's last answer (ends with the UILAB_RESULT line) and the session to resume. */
  | { type: "result"; text: string; sessionId?: string }
  | { type: "note"; text: string };

export interface Turn {
  promptFile: string;
  /** Model id or alias; empty = the agent's own default. */
  model?: string;
  sessionId?: string;
  cwd: string;
  /** Shell commands the lab's checks run (pre-approved where the agent asks for permissions). */
  checks: string[];
}

export interface Runner {
  id: string;
  name: string;
  /** Suggestions for the picker; any other model id can be typed in. */
  models: string[];
  /** This agent started the process we run in (its CLI sets an env var), so it's the natural default. */
  launchedUs(): boolean;
  detect(): Promise<AgentInfo>;
  start(t: Turn): ChildProcess;
  parse(line: string): AgentEvent[];
}
export interface AgentInfo { id: string; name: string; ok: boolean; version?: string; error?: string; models: string[] }

const detectCli = async (r: { id: string; name: string; models: string[] }, cmd: string): Promise<AgentInfo> => {
  const bin = findCommand(cmd);
  if (!bin) return { ...r, ok: false, error: `${cmd} not found on PATH` };
  const v = await runCommand(bin, ["--version"], { timeout: 20_000 });
  return v.code === 0 ? { ...r, ok: true, version: v.out.match(/\bv?\d+\.\d+[\w.+-]*/)?.[0] ?? v.out.trim().split(/\r?\n/)[0] } : { ...r, ok: false, error: v.out.trim().slice(0, 300) };
};
const json = (line: string): any => { if (!line.startsWith("{")) return null; try { return JSON.parse(line); } catch { return null; } };

/** Hermes: `hermes chat --format stream-json`, events text / tool_use / tool_result / result. */
export const hermes: Runner = {
  id: "hermes", name: "Hermes",
  models: ["claude-sonnet-5-5[1m]", "claude-opus-5-5[1m]"],
  launchedUs: () => process.env.HERMES_AGENT === "true" || process.env.UILAB_AGENT === "hermes",
  detect() { return detectCli(this, "hermes"); },
  start: ({ promptFile, model, sessionId, cwd }) => spawnTree(findCommand("hermes") ?? "hermes",
    ["chat", "--query-file", promptFile, "--format", "stream-json", ...(model ? ["-m", model] : []), "--source", "tool", "-t", "terminal,file,vision", "--in", cwd, ...(sessionId ? ["--resume", sessionId] : [])],
    { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8" } }),
  parse(line) {
    const ev = json(line);
    if (ev?.type === "text") return ev.text ? [{ type: "text", text: ev.text }] : [];
    if (ev?.type === "tool_use") return [{ type: "tool", name: ev.name, input: ev.input }];
    if (ev?.type === "tool_result" && ev.is_error) return [{ type: "tool_error", text: String(ev.output) }];
    if (ev?.type === "result") return [{ type: "result", text: ev.text ?? "", sessionId: ev.session_id }];
    return [];
  },
};

/** Claude Code: `claude -p --output-format stream-json --verbose`, the prompt on stdin (no command-line limits). */
export const claudeCode: Runner = {
  id: "claude", name: "Claude Code",
  models: ["sonnet", "opus", "fable", "haiku"],
  launchedUs: () => process.env.CLAUDECODE === "1" || process.env.UILAB_AGENT === "claude",
  detect() { return detectCli(this, "claude"); },
  start({ promptFile, model, sessionId, cwd, checks }) {
    // Auto mode decides on its own; the allowlist carries the loop where auto isn't available (PLAN #60).
    const firstWords = checks.map((c) => c.trim().split(/\s+/)[0]).filter((w) => w && !/[()*,]/.test(w));
    const allow = ["Read", "Edit", "Write", "MultiEdit", "Glob", "Grep", "Bash(npm run *)", "Bash(npx *)", "Bash(node *)", "Bash(curl *)",
      ...[...new Set(firstWords)].map((w) => `Bash(${w} *)`)];
    const deny = ["commit", "push", "reset", "checkout", "stash", "revert", "add", "restore", "switch", "rebase", "merge"].map((g) => `Bash(git ${g} *)`);
    const stdin = fs.openSync(promptFile, "r");
    try {
      return spawnTree(findCommand("claude") ?? "claude", ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "auto",
        "--allowedTools", allow.join(","), "--disallowedTools", deny.join(","), ...(model ? ["--model", model] : []), ...(sessionId ? ["--resume", sessionId] : [])],
      { cwd, stdio: [stdin, "pipe", "pipe"] });
    } finally { fs.closeSync(stdin); }
  },
  parse(line) {
    const ev = json(line);
    if (!ev) return [];
    if (ev.type === "system" && ev.subtype === "init" && ev.permissionMode && ev.permissionMode !== "auto")
      return [{ type: "note", text: `permission mode ${ev.permissionMode} (auto isn't available): only the allowlist runs without asking` }];
    const blocks: any[] = Array.isArray(ev.message?.content) ? ev.message.content : [];
    if (ev.type === "assistant") return blocks.flatMap((b): AgentEvent[] =>
      b.type === "text" && b.text ? [{ type: "text", text: b.text }] : b.type === "tool_use" ? [{ type: "tool", name: b.name, input: b.input }] : []);
    if (ev.type === "user") return blocks.filter((b) => b.type === "tool_result" && b.is_error)
      .map((b) => ({ type: "tool_error", text: typeof b.content === "string" ? b.content : JSON.stringify(b.content) }));
    if (ev.type === "result") return [{ type: "result", text: ev.result ?? (Array.isArray(ev.errors) ? ev.errors.join("; ") : ""), sessionId: ev.session_id }];
    return [];
  },
};

export const RUNNERS: Runner[] = [claudeCode, hermes];

/** Agents on this machine (detected once per lab run, in the background). */
export function createAgents(runners: Runner[] = RUNNERS) {
  let infos: AgentInfo[] = runners.map((r) => ({ id: r.id, name: r.name, ok: false, models: r.models, error: "checking…" }));
  const ready = Promise.all(runners.map((r) => r.detect().catch((e): AgentInfo => ({ id: r.id, name: r.name, ok: false, models: r.models, error: String(e) }))))
    .then((all) => { infos = all; return all; });
  /** The agent that started the lab if it's here, else the first one found. */
  const preferred = () => runners.find((r) => r.launchedUs() && infos.find((i) => i.id === r.id)?.ok)?.id ?? infos.find((i) => i.ok)?.id ?? runners[0]?.id;
  return {
    ready,
    list: () => infos,
    preferred,
    get: (id?: string) => runners.find((r) => r.id === (id || preferred())) ?? runners[0],
  };
}
export type Agents = ReturnType<typeof createAgents>;
