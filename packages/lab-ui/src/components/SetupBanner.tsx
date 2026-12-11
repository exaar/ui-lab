import { Button, Spinner, toast } from "@heroui/react";
import { Sparkles } from "lucide-react";
import { pickNow, useLab } from "../store";
import { api } from "../session";
import { AgentPicker } from "./AgentPicker";

/** A project the lab never set up (PLAN #63): the canvas shows only what the lab found by itself; the agent maps the rest
 *  on the button, never on its own. */
export function SetupBanner() {
  const needs = useLab((s) => s.map?.needsSetup);
  const task = useLab((s) => s.items.filter((i) => i.kind === "setup").sort((a, b) => b.n - a.n)[0]);
  const git = useLab((s) => s.git);
  if (!needs || git === false) return null; // «Init git» comes first: tasks need checkpoints
  const busy = task && ["sent", "in_progress"].includes(task.status);
  const failed = task?.status === "failed";
  const start = async () => {
    try { const r = await api.projectTask("setup", pickNow()); toast(`#${r.n} sent to agent`, { description: "Setting up the project: screens, dialogs, data, checks, ship", timeout: 2500 }); useLab.getState().setQueueOpen(true); }
    catch (e) { toast.danger("Couldn't start", { description: String((e as Error).message ?? e) }); }
  };
  return (
    <div className="absolute left-1/2 top-3 z-10 flex w-[min(640px,calc(100%-24px))] -translate-x-1/2 items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-lg ring-1 ring-accent/40">
      {busy ? <Spinner size="sm" className="size-4 shrink-0" /> : <Sparkles size={16} className="shrink-0 text-accent" />}
      <div className="min-w-0 flex-1 text-[12px] leading-snug">
        <div className="font-semibold">{busy ? `Setting up the project · #${task.n}` : task?.status === "needs_answer" ? `Set up #${task.n} has a question — see the queue` : failed ? `Set up #${task.n} couldn't finish` : "This project isn't set up in UI Lab yet"}</div>
        <div className="text-muted">
          {busy ? "The agent maps every screen, dialog and API call into .uilab, finds the checks and how it ships. Often 15–30 min."
            // The agent's own words: e.g. a desktop app ("not a web UI") the lab can't show at all.
            : failed ? (task.agentSummary || task.error || "See the queue for its log.")
            : "Only the pages the lab found by itself are shown. The agent maps the rest: dialogs, data, checks, rules, ship."}
        </div>
      </div>
      {!busy && (
        <div className="flex shrink-0 items-center gap-1">
          <AgentPicker placement="bottom end" />
          <Button size="sm" variant="primary" onPress={start}><Sparkles size={13} /> {failed ? "Try again" : task ? "Continue set-up" : "Set up project"}</Button>
        </div>
      )}
    </div>
  );
}
