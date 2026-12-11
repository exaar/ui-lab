// `uilab mcp`: the agent kit's MCP server (PLAN #39, #62). stdio, a thin proxy over the running lab's HTTP API
// (docs/agents.md); open_project starts a lab when none runs. One lab at a time, on UILAB_PORT (default 4870).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { spawnDetached } from "./platform.ts";
import { codeVersion } from "./version.ts";

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bin/uilab.mjs");
const port = Number(process.env.UILAB_PORT || 4870);
const lab = `http://localhost:${port}`;

async function call(p: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const r = await fetch(lab + p, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  const data = (() => { try { return JSON.parse(t); } catch { return t; } })();
  if (!r.ok) throw new Error(typeof data === "object" && data?.error ? data.error : `${r.status} ${t.slice(0, 200)}`);
  return data;
}
const session = () => call("/api/session").catch(() => null);
const same = (a: string, b: string) => { const n = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/$/, ""); return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const out = (data: unknown) => ({ content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 1) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: String((e as Error)?.message ?? e) }] });
const tool = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => { try { return out(await fn(a)); } catch (e) { return fail(e); } };
const noLab = () => new Error(`No lab is running on ${lab}. Call open_project first.`);

// Close the lab running on another project. A lab from an older uilab may not know /api/shutdown: fall back to its pid
// (sessions carry it), else say plainly what blocks the port instead of passing a bare 404 on.
async function stopLab(s: any) {
  const asked = await call("/api/shutdown", {}).then(() => true, () => false);
  if (!asked && s.pid) { try { process.kill(s.pid); } catch { /* already gone */ } }
  for (let k = 0; k < 40; k++) { if (!(await session())) return; await sleep(250); }
  throw new Error(`A UI Lab on another project (${s.project?.root}) is running on ${lab} and didn't stop` +
    `${asked ? "" : " (it's from an older uilab without remote shutdown)"}. Stop it (Ctrl+C in its terminal, or end the node process running \`uilab open\`${s.pid ? `, pid ${s.pid}` : ""}), then call open_project again.`);
}

function status(s: any) {
  const items: any[] = s.queue.items;
  const count = (st: string) => items.filter((i) => i.status === st).length;
  return {
    url: lab, project: s.project, devUrl: s.devUrl,
    ...(s.groups?.length ? { groups: s.groups.map((g: any) => `${g.id} · ${g.name}`), focus: s.focus } : {}),
    pages: s.frames.filter((f: any) => f.kind === "page").map((f: any) => `${f.id} · ${f.name} ${f.route ?? ""}${f.group ? ` [${f.group}]` : ""}`.trim()),
    otherFrames: s.frames.filter((f: any) => f.kind !== "page").map((f: any) => `${f.id} · ${f.name}`),
    needsSetup: !!s.queue.map?.needsSetup, mapBehind: s.queue.map?.behind ?? null,
    runner: s.queue.runner, agents: s.agents,
    queue: { draft: count("draft"), sent: count("sent"), in_progress: count("in_progress"), needs_answer: count("needs_answer"), done: count("done"), failed: count("failed") },
  };
}
/** A sent item can sit still because the runner is blocked (uncommitted changes, no git): say so on the item, or an
 *  outer agent waiting on `sent` sees nothing happen (clean room 2). */
const brief = (i: any, runner?: any) => ({
  ...(i.status === "sent" && runner?.state === "blocked" ? { blocked: `Not started: ${String(runner.reason ?? "the queue is blocked").replace(/,? then Retry\.?$/, "")}, then call send again (or press Retry in the lab).` } : {}),
  id: i.id, n: i.n, status: i.status, text: i.text, on: i.anchor.frameId === "project" ? i.anchor.label : `${i.anchor.frameId} · ${i.anchor.label} (${String(i.anchor.src).split("::")[0]})`,
  group: i.group, affects: i.affects?.map((a: any) => a.name), agent: i.agent, model: i.model, question: i.question, summary: i.agentSummary, error: i.error, checkpoint: i.checkpoint, rounds: i.rounds?.length || undefined,
});
async function itemId(ref: string) {
  const s = await session();
  if (!s) throw noLab();
  const n = Number(String(ref).replace(/^#/, ""));
  const i = s.queue.items.find((x: any) => x.id === ref || x.n === n);
  if (!i) throw new Error(`No queue item ${ref}`);
  return i.id as string;
}
const pick = { agent: z.string().optional().describe("Runner id: claude | hermes (default: the agent that started the lab, else the first one found)"),
  model: z.string().optional().describe("Model id or alias for that agent (default: the agent's own default)") };

export async function serveMcp() {
  const server = new McpServer({ name: "uilab", version: "0.1.0" });

  server.registerTool("open_project", {
    description: "Open a project folder in UI Lab (any web UI: React + Vite and Next.js with source links, anything else after Set up): starts the lab if needed (closing a lab on another project) and opens it in the browser. A big project (one repo, several parts) is split into groups: pass `group` (id or name, e.g. one tool of a site) to show only that part, or \"all\". Returns the lab URL and what it shows.",
    inputSchema: { path: z.string().describe("Absolute path of the project root"), group: z.string().optional().describe("Group to focus on: its id or name, or \"all\" (default: the last one used)"), browser: z.boolean().optional().describe("Open a browser tab (default true)") },
  }, tool(async ({ path: dir, browser, group }: { path: string; browser?: boolean; group?: string }) => {
    if (!fs.existsSync(dir)) throw new Error(`No such folder: ${dir}`);
    let s = await session();
    // Pick the group by id or name; the lab switches every open tab to it.
    const focus = async (cur: any) => {
      if (!group) return status(cur);
      const want = group.trim().toLowerCase();
      const g = want === "all" ? { id: "all" } : cur.groups?.find((x: any) => x.id.toLowerCase() === want || x.name.toLowerCase() === want)
        ?? cur.groups?.find((x: any) => x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase()));
      if (!g) {
        const st = status(cur);
        return { ...st, note: cur.groups?.length ? `No group "${group}" — groups: ${cur.groups.map((x: any) => `${x.id} (${x.name})`).join(", ")}. Opened on ${cur.focus}.`
          : `This project has no groups yet: the lab shows all of it. Rescan maps its parts into groups.` };
      }
      await call("/api/focus", { group: g.id });
      return status((await session()) ?? cur);
    };
    // Same project: reuse it, unless it runs older lab code than is on disk now (an update since it started: the UI would
    // be new and the server old, and new features would silently do nothing).
    if (s && same(s.project.root, dir) && s.code && s.code === codeVersion()) return focus(s);
    if (s) await stopLab(s);
    const log = path.join(os.tmpdir(), `uilab-${port}.log`);
    fs.writeFileSync(log, "");
    // Agents don't pass their own marker env (HERMES_AGENT, CLAUDECODE) to MCP servers: name the agent that opened
    // the lab from the MCP handshake, so the lab prefers it (PLAN #59).
    const client = String(server.server.getClientVersion()?.name ?? "").toLowerCase();
    const agent = /hermes/.test(client) ? "hermes" : /claude/.test(client) ? "claude" : "";
    if (agent) process.env.UILAB_AGENT = agent;
    const pid = spawnDetached(process.execPath, [BIN, "open", path.resolve(dir), "--port", String(port), ...(browser === false ? ["--no-open"] : [])], log);
    const tail = () => fs.readFileSync(log, "utf8").slice(-2000);
    // Stay under the agents' usual 60 s tool timeout: a slow first boot answers "starting", lab_status follows it.
    for (let k = 0; k < 90; k++) {
      await sleep(500);
      s = await session();
      if (s) return focus(s);
      try { process.kill(pid!, 0); } catch { throw new Error(`The lab stopped while starting. Its log (${log}):\n${tail()}`); }
    }
    return `The lab is still starting (log: ${log}). Call lab_status in a moment.\n${tail()}`;
  }));

  server.registerTool("lab_status", {
    description: "What the running lab shows: project, pages and frames, whether it still needs Set up, the agent runner, queue counts, agents found.",
  }, tool(async () => { const s = await session(); if (!s) throw noLab(); return status(s); }));

  server.registerTool("list_queue", {
    description: "Queue items (comments and project tasks) with status, the agent's summary, open questions, errors. A sent item that can't start says why in `blocked`.",
    inputSchema: { status: z.enum(["draft", "sent", "in_progress", "needs_answer", "done", "accepted", "reopened", "failed"]).optional() },
  }, tool(async ({ status: st }: { status?: string }) => {
    const q = await call("/api/queue").catch(() => { throw noLab(); });
    return q.items.filter((i: any) => !st || i.status === st).map((i: any) => brief(i, q.runner));
  }));

  server.registerTool("add_comment", {
    description: "Add a general comment (not tied to one element), e.g. 'dark theme everywhere'. In a project with groups it is about one group when `group` is given, else the whole project. Element comments are made by clicking in the lab.",
    inputSchema: { text: z.string(), group: z.string().optional().describe("Group id: the comment is about that part only"), send: z.boolean().optional().describe("Send to the agent right away"), ...pick },
  }, tool(async ({ text, send, agent, model, group }: { text: string; send?: boolean; agent?: string; model?: string; group?: string }) => brief(await call("/api/queue", { text, send, agent, model, group }))));

  server.registerTool("send", {
    description: "Send queue items to the lab's agent; they run one at a time. Without ids: every draft/reopened/failed item, and a blocked queue is retried. An item that can't start says why in `blocked`.",
    inputSchema: { ids: z.array(z.string()).optional().describe("Item ids or numbers (#3)"), ...pick },
  }, tool(async ({ ids, agent, model }: { ids?: string[]; agent?: string; model?: string }) => {
    let q = await call("/api/queue").catch(() => { throw noLab(); });
    const all = ids?.length ? await Promise.all(ids.map(itemId)) : q.items.filter((i: any) => ["draft", "reopened", "failed"].includes(i.status)).map((i: any) => i.id);
    if (all.length) await call("/api/queue/send", { ids: all, agent, model });
    await call("/api/queue/retry", {});
    // The runner checks git before it starts: give it a moment, so a block shows up in this answer.
    for (let k = 0; k < 20; k++) {
      await sleep(250);
      q = await call("/api/queue");
      if (q.runner.state !== "idle" || !q.items.some((i: any) => i.status === "sent")) break;
    }
    const shown = new Set([...all, ...q.items.filter((i: any) => i.status === "sent").map((i: any) => i.id)]);
    return q.items.filter((i: any) => shown.has(i.id)).map((i: any) => brief(i, q.runner));
  }));

  for (const [name, action, description, extra] of [
    ["answer", "answer", "Answer the agent's question on an item (status needs_answer); the same session continues.", { answer: z.string() }],
    ["reopen", "reopen", "Reopen a done item with a note on what's still wrong; changes are kept, it goes back to draft.", { note: z.string() }],
    ["accept", "accept", "Accept a done item (keeps its commit).", {}],
    ["revert", "revert", "Revert every checkpoint commit of an item (git revert); it becomes reopened.", {}],
  ] as const) {
    server.registerTool(name, { description, inputSchema: { id: z.string().describe("Item id or number (#3)"), ...extra } },
      tool(async (a: any) => { const id = await itemId(a.id); return brief((await call(`/api/queue/${id}/${action}`, a)).items.find((i: any) => i.id === id)); }));
  }

  server.registerTool("set_up_project", {
    description: "Run the Set up task: the lab's agent maps the project's pages, dialogs, data, checks, rules and ship command into .uilab (takes a while; watch it with list_queue).",
    inputSchema: pick,
  }, tool(async (a: { agent?: string; model?: string }) => call("/api/project/setup", a).catch((e) => { throw /fetch failed/.test(String(e)) ? noLab() : e; })));

  server.registerTool("rescan_project", {
    description: "Run Rescan: the lab's agent brings .uilab in line with code that changed outside the lab.",
    inputSchema: pick,
  }, tool(async (a: { agent?: string; model?: string }) => call("/api/project/rescan", a).catch((e) => { throw /fetch failed/.test(String(e)) ? noLab() : e; })));

  await server.connect(new StdioServerTransport());
}
