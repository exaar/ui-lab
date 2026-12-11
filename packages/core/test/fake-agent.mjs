// Stand-in for an agent CLI in the queue tests: plays the next turn of a JSON plan.
//   node fake-agent.mjs <plan.json> <prompt file>   speaks Hermes stream-json
//   FAKE_PLAN=<plan.json> claude …         (via the fake `claude` shim) reads the prompt on stdin, speaks Claude Code stream-json
// turn = { write?: {file: text}, sleep?: ms, result: {status, summary?, question?} }. The plan file lives outside the
// project; <plan>.n counts the turns played, <plan>.calls.jsonl records each call's argv (and stdin prompt).
import fs from "node:fs";
import path from "node:path";

const claude = !!process.env.FAKE_PLAN;
if (process.argv.includes("--version")) { console.log("9.9.9 (fake)"); process.exit(0); }
const plan = process.env.FAKE_PLAN || process.argv[2];
const counter = plan + ".n";
const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;
fs.writeFileSync(counter, String(n + 1));
const turn = JSON.parse(fs.readFileSync(plan, "utf8"))[n] ?? { result: { status: "failed", summary: "plan ran out" } };
const prompt = claude ? fs.readFileSync(0, "utf8") : fs.readFileSync(process.argv[3], "utf8");
fs.appendFileSync(plan + ".calls.jsonl", JSON.stringify({ argv: process.argv.slice(2), prompt }) + "\n");
const say = (ev) => process.stdout.write(JSON.stringify(ev) + "\n");
const sid = `s-${process.pid}`;
const answer = `Done.\nUILAB_RESULT ${JSON.stringify(turn.result)}`;

if (claude) say({ type: "system", subtype: "init", session_id: sid, permissionMode: process.env.FAKE_MODE ?? "auto" });
for (const [file, text] of Object.entries(turn.write ?? {})) {
  if (claude) say({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Write", input: { file_path: file, content: text } }] }, session_id: sid });
  else say({ type: "tool_use", name: "write_file", input: { path: file } });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (claude) say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }] }, session_id: sid });
}
if (turn.sleep) await new Promise((r) => setTimeout(r, turn.sleep));
if (claude) {
  say({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }, { type: "text", text: answer }] }, session_id: sid });
  say({ type: "result", subtype: "success", is_error: false, result: answer, session_id: sid });
} else {
  say({ type: "text", text: "Done." });
  say({ type: "result", text: answer, session_id: sid });
}
