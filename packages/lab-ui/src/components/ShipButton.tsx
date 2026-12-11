// Ship to live: what is on live vs what the lab changed, one button to run the project's ship command,
// its steps and log while it runs, and the last runs. The ship itself (build, E2E, deploy) is the project's.
import { useEffect, useRef, useState } from "react";
import { Button, Chip, Popover, ScrollShadow, Spinner, toast } from "@heroui/react";
import { Check, CircleAlert, ExternalLink, RefreshCw, Rocket, Square, X } from "lucide-react";
import { pickNow, useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { AgentPicker } from "./AgentPicker";
import { api } from "../session";
import type { ShipRunInfo, ShipStep } from "../types";
import { ago } from "./status";

export function ShipButton() {
  const ship = useLab((s) => s.ship);
  const items = useLab((s) => itemsShape(s.items));
  const [open, setOpen] = useState(false);
  if (!ship) return null;
  if (!ship.configured) return <ShipSetup />;
  const cur = ship.current;
  const running = !!cur && cur.finishedAt === undefined;
  const pending = ship.pending;
  // Commits whose files never reach live (the lab's own .uilab, docs) leave nothing to ship: the project's --status lists
  // only the files that would go out (docs/ship.md).
  const idle = pending && !pending.files ? pending.commits.length : 0;
  const toShip = idle ? 0 : pending?.commits.length ?? 0;
  const review = items.filter((i) => i.status === "done");
  const busy = items.filter((i) => i.status === "sent" || i.status === "in_progress");
  const blocked = review.length ? `#${review.map((i) => i.n).join(", #")} not reviewed: accept or revert first`
    : busy.length ? "The agent is still working" : !pending ? (ship.statusError ?? "Checking what is on live…") : !toShip ? "Live is up to date" : "";
  const failedLast = !running && cur && cur.ok === false;

  const start = async () => {
    try { useLab.getState().setShip(await api.ship()); } catch (e) { toast.danger("Can't ship", { description: String((e as Error).message ?? e) }); }
  };

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button size="sm" variant={toShip && !running ? "primary" : "secondary"} className="gap-1.5" aria-label={ship.label}>
        {running ? <Spinner size="sm" className="size-3.5" /> : failedLast ? <CircleAlert size={14} className="text-danger" /> : <Rocket size={14} />}
        {running ? `Shipping · ${cur!.steps.at(-1)?.title ?? "starting"}` : toShip ? `Ship ${toShip} commit${toShip > 1 ? "s" : ""}${pending?.groups?.length ? ` · ${shortGroups(pending.groups)}` : ""}` : "Live"}
      </Button>
      <Popover.Content placement="bottom end" className="w-[440px]">
        <Popover.Dialog className="flex flex-col gap-3 p-1">
          <div className="flex items-center gap-2">
            <Popover.Heading className="text-sm font-semibold">{ship.label}</Popover.Heading>
            {ship.target && <span className="truncate text-xs text-muted">{ship.target}</span>}
            <span className="flex-1" />
            <Button isIconOnly size="sm" variant="ghost" aria-label="Re-check live" isDisabled={running || ship.checking}
              onPress={() => api.shipStatus().then((s) => useLab.getState().setShip(s)).catch(() => {})}>
              <RefreshCw size={13} className={ship.checking ? "animate-spin" : ""} />
            </Button>
          </div>

          {running || (cur && Date.now() - (cur.finishedAt ?? 0) < 10 * 60_000) ? <Run run={cur!} running={running} /> : null}

          {!running && (
            <>
              <div className="flex flex-col gap-1.5 text-[12px]">
                <div className="flex items-center gap-2 text-muted">
                  <span>On live</span>
                  <span className="font-mono text-foreground">{ship.live?.slice(0, 7) ?? "—"}</span>
                  {pending && <span>· {toShip ? `${toShip} commit(s), ${pending.files} file(s) to ship` : idle ? `nothing to ship — ${idle} commit(s) since live don't change it` : "nothing to ship"}</span>}
                  {pending && toShip > 0 && pending.groups?.length ? <span>· touches {pending.groups.join(", ")}</span> : null}
                </div>
                {pending && toShip > 0 && (
                  <ScrollShadow className="max-h-40" hideScrollBar>
                    <ul className="flex flex-col gap-1">
                      {pending.commits.map((c) => (
                        <li key={c} className="flex gap-2 font-mono text-[11px]">
                          <span className="text-muted">{c.slice(0, 7)}</span>
                          <span className="truncate text-foreground/90">{c.slice(8)}</span>
                        </li>
                      ))}
                    </ul>
                  </ScrollShadow>
                )}
                {pending && toShip > 0 && pending.suites.length > 0 && (
                  <div className="text-[11px] text-muted">Checks before live: {pending.suites.join(", ")}</div>
                )}
              </div>
              {blocked && toShip > 0 && <div className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-[12px] text-warning">{blocked}</div>}
              {ship.statusError && <div className="rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger">{ship.statusError}</div>}
              <Button size="sm" variant="primary" isDisabled={!!blocked} onPress={start} className="self-end">
                <Rocket size={13} /> {ship.label}{toShip ? ` (${toShip})` : ""}
              </Button>
            </>
          )}

          {ship.history.length > 0 && !running && (
            <div className="flex flex-col gap-1 border-t border-border pt-2 text-[11px]">
              <span className="text-[10px] uppercase tracking-wider text-muted">Earlier</span>
              {ship.history.slice(0, 5).map((h) => (
                <div key={h.id} className="flex items-center gap-2">
                  {h.ok ? <Check size={12} className="text-success" /> : <X size={12} className="text-danger" />}
                  <span className="text-muted">{ago(h.startedAt)}</span>
                  <span className="font-mono">{h.shipped?.slice(0, 7) ?? ""}</span>
                  <span className="truncate text-muted">{h.ok ? (h.items.length ? h.items.map((i) => `#${i.n}`).join(" ") : `${h.plan?.commits.length ?? 0} commit(s)`) : h.error}</span>
                </div>
              ))}
            </div>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function Run({ run, running }: { run: ShipRunInfo; running: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const lines = run.lines ?? [];
  useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [lines.length]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {run.steps.map((s) => <StepChip key={s.id} s={s} />)}
      </div>
      <div ref={ref} className="max-h-56 overflow-y-auto rounded-lg bg-background/60 px-2.5 py-2 font-mono text-[11px] leading-snug text-muted">
        {lines.length === 0 && <div>Starting…</div>}
        {lines.map((l, k) => <div key={k} className={`whitespace-pre-wrap break-words ${k === lines.length - 1 && running ? "text-foreground" : ""}`}>{l}</div>)}
      </div>
      {running && (
        <Button size="sm" variant="ghost" className="self-end" onPress={() => api.shipStop().catch(() => {})}>
          <Square size={11} /> Stop
        </Button>
      )}
      {!running && run.ok && (
        <div className="flex items-center gap-2 rounded-lg bg-success/10 px-2.5 py-1.5 text-[12px] text-success">
          <Check size={14} /> Live is now <span className="font-mono">{run.shipped?.slice(0, 7)}</span>
          <span className="flex-1" />
          <a className="flex items-center gap-1 hover:underline" href={useLab.getState().ship?.target ? `https://${useLab.getState().ship!.target}` : undefined} target="_blank" rel="noreferrer">
            open <ExternalLink size={11} />
          </a>
        </div>
      )}
      {!running && run.ok === false && (
        <div className="rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger">{run.error} · full log .uilab/ships/{run.id}.log</div>
      )}
    </div>
  );
}

function StepChip({ s }: { s: ShipStep }) {
  return (
    <Chip size="sm" variant="soft" color={s.state === "ok" ? "success" : s.state === "fail" ? "danger" : "warning"}>
      {s.state === "run" ? <Spinner size="sm" color="warning" className="size-3" /> : s.state === "ok" ? <Check size={11} /> : <X size={11} />}
      <Chip.Label>{s.title}</Chip.Label>
    </Chip>
  );
}

/** No ship command yet: every project gets the button; the agent writes the project's own command (docs/ship.md). */
function ShipSetup() {
  const task = useLab((s) => s.items.filter((i) => i.kind === "ship-setup").sort((a, b) => b.n - a.n)[0]);
  const working = task && ["sent", "in_progress"].includes(task.status);
  const setup = async () => {
    try { const r = await api.shipSetup(pickNow()); toast(`#${r.n} sent to agent`, { description: "Setting up Ship to live", timeout: 2500 }); useLab.getState().setQueueOpen(true); }
    catch (e) { toast.danger("Couldn't start", { description: String((e as Error).message ?? e) }); }
  };
  return (
    <Popover>
      <Button size="sm" variant="secondary" className="gap-1.5" aria-label="Ship to live">
        {working ? <Spinner size="sm" className="size-3.5" /> : <Rocket size={14} />} Ship
      </Button>
      <Popover.Content placement="bottom end" className="w-[400px]">
        <Popover.Dialog className="flex flex-col gap-3 p-1">
          <Popover.Heading className="text-sm font-semibold">Ship to live</Popover.Heading>
          <p className="text-[12px] leading-snug text-muted">
            This project has no ship command yet. The lab never deploys by itself: it runs the project's own command
            (checks → build → put on live → verify) and shows its steps. The agent can write it from how this project already goes live.
          </p>
          {task && (
            <div className="rounded-lg bg-background/60 px-2.5 py-1.5 text-[12px]">
              #{task.n} · {task.status === "needs_answer" ? "the agent has a question — see the queue" : task.status.replace("_", " ")}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <AgentPicker placement="bottom end" />
            <Button size="sm" variant="primary" isDisabled={working} onPress={setup}>
              <Rocket size={13} /> {task && task.status !== "accepted" ? "Continue set-up" : "Set up with the agent"}
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** «Billing, CRM» on the button; past two names «Billing, CRM +2» (PLAN #80). */
const shortGroups = (g: string[]) => (g.length > 2 ? `${g.slice(0, 2).join(", ")} +${g.length - 2}` : g.join(", "));
