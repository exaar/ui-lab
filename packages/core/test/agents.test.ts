// Runners read their agent's real stream format (claude-stream.jsonl = a recorded `claude -p --output-format stream-json
// --verbose --permission-mode acceptEdits` turn whose Bash call was denied).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCode, hermes, type AgentEvent } from "../src/agents.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

test("claude: tools, denied tools, text and the result with its session", () => {
  const evs: AgentEvent[] = fs.readFileSync(path.join(HERE, "claude-stream.jsonl"), "utf8").split("\n").flatMap((l) => claudeCode.parse(l.trim()));
  assert.deepEqual(evs.map((e) => e.type), ["note", "tool", "tool_error", "tool", "text", "result"]);
  assert.match((evs[0] as any).text, /acceptEdits/);
  assert.equal((evs[1] as any).name, "Bash");
  assert.match((evs[2] as any).text, /require approval/);
  const r = evs.at(-1) as Extract<AgentEvent, { type: "result" }>;
  assert.match(r.sessionId!, /^[0-9a-f-]{36}$/);
  assert.match(r.text, /curl command was not run/);
});

test("claude: a session without auto mode is flagged in the log", () => {
  assert.deepEqual(claudeCode.parse(JSON.stringify({ type: "system", subtype: "init", permissionMode: "default" })).map((e) => e.type), ["note"]);
  assert.deepEqual(claudeCode.parse(JSON.stringify({ type: "system", subtype: "init", permissionMode: "auto" })), []);
});

test("hermes: text, tools, errors, result", () => {
  const lines = [{ type: "text", text: "hi" }, { type: "tool_use", name: "terminal", input: { command: "ls" } }, { type: "tool_result", is_error: true, output: "boom" },
    { type: "tool_result", is_error: false, output: "fine" }, { type: "result", text: "x\nUILAB_RESULT {}", session_id: "abc" }];
  assert.deepEqual(lines.flatMap((l) => hermes.parse(JSON.stringify(l))).map((e) => e.type), ["text", "tool", "tool_error", "result"]);
  assert.deepEqual(hermes.parse("not json"), []);
});
