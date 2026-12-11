import { Button, Spinner, toast } from "@heroui/react";
import { Sparkles } from "lucide-react";
import { pickNow, useLab } from "../store";
import { api } from "../session";
import { AgentPicker } from "./AgentPicker";

/** A project the lab never saw (PLAN #134): Start runs by itself on the first open and gets the app showing, looking
 *  real; the banner follows it in the agent's own words, and offers Start when no agent could begin it. */
export function SetupBanner() {
  const needs = useLab((s) => s.map?.needsSetup);
  const task = useLab((s) => s.items.filter((i) => i.kind === "start" || i.kind === "setup").sort((a, b) => b.n - a.n)[0]);
  const git = useLab((s) => s.git);
  // A fresh clone: its dependencies come first (the user's click), then Start runs by itself after the lab restarts.
  const install = useLab((s) => (s.app?.state === "unconfigured" || s.app?.state === "installing" || (s.app?.state === "failed" && !!s.app.install)) && s.session?.project.adapter !== "web" ? s.app : null);
  if (git === false) return null; // «Init git» comes first: tasks need checkpoints
  if (install) {
    const running = install.state === "installing";
    return (
      <div className="absolute left-1/2 top-3 z-10 flex w-[min(640px,calc(100%-24px))] -translate-x-1/2 items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-lg ring-1 ring-accent/40">
        {running ? <Spinner size="sm" className="size-4 shrink-0" /> : <Sparkles size={16} className="shrink-0 text-accent" />}
        <div className="min-w-0 flex-1 text-[12px] leading-snug">
          <div className="font-semibold">{running ? "Installing dependencies…" : install.state === "failed" ? "Install failed" : "This project is new to UI Lab"}</div>
          <div className="line-clamp-2 text-muted">{running ? install.message : install.state === "failed" ? install.message : <>Its dependencies aren't installed yet. Install runs <code className="font-mono">{install.install}</code>, then the agent starts it.</>}</div>
        </div>
        {!running && <Button size="sm" variant="primary" onPress={() => void api.appInstall().catch((e) => toast.danger("Couldn't install", { description: String((e as Error).message ?? e) }))}>Install</Button>}
      </div>
    );
  }
  if (!needs) return null;
  const busy = task && ["sent", "in_progress"].includes(task.status);
  const failed = task?.status === "failed";
  const asks = task?.status === "needs_answer";
  // The agent's latest words to the user (its first line says what it's about to do).
  const said = task?.log.filter((l) => l.startsWith("💬 ")).at(-1)?.slice(2).trim();
  const start = async () => {
    try { const r = await api.projectTask("start", pickNow()); toast(`#${r.n} sent to agent`, { description: "Getting the project running", timeout: 2500 }); }
    catch (e) { toast.danger("Couldn't start", { description: String((e as Error).message ?? e) }); }
  };
  return (
    <div className="absolute left-1/2 top-3 z-10 flex w-[min(640px,calc(100%-24px))] -translate-x-1/2 items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-lg ring-1 ring-accent/40">
      {busy ? <Spinner size="sm" className="size-4 shrink-0" /> : <Sparkles size={16} className="shrink-0 text-accent" />}
      <div className="min-w-0 flex-1 text-[12px] leading-snug">
        <div className="font-semibold">
          {busy ? `Starting the project · #${task.n}` : asks ? `#${task.n} has a question` : failed ? `Start #${task.n} couldn't finish` : "This project is new to UI Lab"}
        </div>
        <div className="line-clamp-2 text-muted">
          {asks ? <button className="text-left text-foreground hover:underline" onClick={() => useLab.getState().setQueueOpen(true)}>{task.question} — answer in the queue</button>
            : busy ? said || "The agent looks at how the project runs and what data it needs, then makes it show here."
            // The agent's own words: e.g. a desktop app ("not a web UI") the lab can't show at all.
            : failed ? (task.agentSummary || task.error || "See the queue for its log.")
            : "The agent gets it running and looking real, in a few minutes."}
        </div>
      </div>
      {!busy && !asks && (
        <div className="flex shrink-0 items-center gap-1">
          <AgentPicker placement="bottom end" />
          <Button size="sm" variant="primary" onPress={start}><Sparkles size={13} /> {failed ? "Try again" : "Start"}</Button>
        </div>
      )}
    </div>
  );
}
