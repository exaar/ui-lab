import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button, Checkbox, Chip, ScrollShadow, Spinner, Tabs, TextArea, ToggleButton, ToggleButtonGroup, Tooltip } from "@heroui/react";
import { AlertTriangle, Check, ChevronDown, ChevronRight, History, FileDiff, GitCommitHorizontal, Globe, MessageCircleQuestion, Pencil, Plus, RotateCcw, Send, Square, Trash2, Undo2, X } from "lucide-react";
import { AgentPicker } from "./AgentPicker";
import { SENDABLE, getFrame, pickNow, useLab, type QueueFilter } from "../store";
import { api } from "../session";
import type { NextTask, Affect, QueueItem, Round, Shots as ShotSet } from "../types";
import { STATUS, ago } from "./status";
import { srcLoc } from "../session";

const spring = { type: "spring", stiffness: 520, damping: 42, mass: 0.9 } as const;

const FILTERS: Record<QueueFilter, (i: QueueItem) => boolean> = {
  open: (i) => i.status !== "accepted",
  done: (i) => i.status === "done" || i.status === "accepted",
  all: () => true,
};

export function QueuePanel({ onCollapse }: { onCollapse?: () => void }) {
  const items = useLab((s) => s.items);
  const filter = useLab((s) => s.filter);
  const checked = useLab((s) => s.checked);
  const st = useLab.getState;

  const shown = items.filter(FILTERS[filter]).sort((a, b) => a.n - b.n);
  const drafts = items.filter((i) => SENDABLE.includes(i.status));
  const checkedSendable = checked.filter((id) => drafts.some((d) => d.id === id));
  const queued = items.filter((i) => i.status === "sent").sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0));
  const runner = useLab((s) => s.runner);

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 pb-2">
        <h2 className="text-sm font-semibold">Queue</h2>
        <span className="text-xs text-muted">{drafts.length} draft · {queued.length} queued</span>
        <span className="flex-1" />
        {onCollapse && (
          <Button isIconOnly size="sm" variant="ghost" aria-label="Collapse queue" className="order-last" onPress={onCollapse}>
            <ChevronDown size={15} />
          </Button>
        )}
        <Tabs selectedKey={filter} onSelectionChange={(k) => st().setFilter(k as QueueFilter)} variant="secondary">
          <Tabs.ListContainer>
            <Tabs.List aria-label="Filter" className="text-xs">
              {(["open", "done", "all"] as const).map((k) => (
                <Tabs.Tab key={k} id={k} className="h-7 px-2.5 text-xs capitalize">
                  {k}
                  <Tabs.Indicator />
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      {runner?.state === "blocked" && (
        <div className="mb-2 flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-[12px] text-warning">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">{runner.reason}</span>
          <Button size="sm" variant="secondary" className="h-6 shrink-0 px-2 text-[11px]" onPress={() => st().retryRunner()}>Retry</Button>
        </div>
      )}

      <GeneralComment />

      <ScrollShadow className="-mx-1 min-h-0 flex-1 px-1" hideScrollBar>
        <motion.ul layout className="flex flex-col gap-2 pb-3">
          <AnimatePresence initial={false}>
            {shown.map((i) => (
              <QueueCard key={i.id} item={i} checked={checked.includes(i.id)} queuePos={queued.findIndex((q) => q.id === i.id)} />
            ))}
          </AnimatePresence>
          {shown.length === 0 && (
            <li className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">Nothing here.</li>
          )}
        </motion.ul>
      </ScrollShadow>

      <div className="flex items-center gap-2 border-t border-border pt-3">
        {checkedSendable.length > 0 ? (
          <>
            <Button size="sm" variant="ghost" onPress={() => checkedSendable.forEach((id) => st().toggleChecked(id))}>Clear</Button>
            <span className="flex-1" />
            <Button size="sm" variant="primary" onPress={() => st().send(checkedSendable)}>
              <Send size={13} /> Send selected ({checkedSendable.length})
            </Button>
          </>
        ) : (
          <>
            <AgentPicker />
            <span className="flex-1" />
            <Button size="sm" variant="secondary" isDisabled={!drafts.length} onPress={() => st().send(drafts.map((d) => d.id))}>
              <Send size={13} /> Send all ({drafts.length})
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

/** A comment not tied to one element (PLAN #47), e.g. "dark theme everywhere". With groups it is about the group in
 *  focus unless the user switches it to the whole project (#83). */
function GeneralComment() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [whole, setWhole] = useState(false);
  const groups = useLab((s) => s.groups);
  const focus = useLab((s) => s.focus);
  const group = groups.find((g) => g.id === focus && !g.virtual);
  const scoped = !!group && !whole;
  const add = (send: boolean) => {
    if (!text.trim()) return;
    void useLab.getState().addComment(null, text, send, scoped ? group!.id : undefined).then(() => { setText(""); setOpen(false); setWhole(false); });
  };
  if (!open) return (
    <button onClick={() => setOpen(true)} className="mb-2 flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-left text-[12px] text-muted ring-1 ring-white/5 hover:text-foreground hover:ring-white/15">
      <Plus size={13} /> General comment <span className="text-[11px] opacity-70">— {group ? `all of ${group.name}` : "whole project"}, no element</span>
    </button>
  );
  return (
    <div className="mb-2 flex flex-col gap-1.5 rounded-xl bg-surface p-2 ring-1 ring-accent/40">
      {group && (
        <ToggleButtonGroup selectionMode="single" disallowEmptySelection selectedKeys={[scoped ? "group" : "project"]} size="sm"
          onSelectionChange={(k) => setWhole([...k][0] === "project")} aria-label="What the comment is about" className="self-start">
          <ToggleButton id="group" className="h-6 px-2 text-[11px]">This group · {group.name}</ToggleButton>
          <ToggleButton id="project" className="h-6 px-2 text-[11px]">Whole project</ToggleButton>
        </ToggleButtonGroup>
      )}
      <TextArea aria-label="General comment" placeholder={scoped ? `About all of ${group!.name}, e.g. «denser tables»` : "About the whole project, e.g. «dark theme everywhere»"} rows={2} fullWidth autoFocus value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); add(e.ctrlKey || e.metaKey); } if (e.key === "Escape") setOpen(false); }} />
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onPress={() => setOpen(false)}>Cancel</Button>
        <Button size="sm" variant="secondary" isDisabled={!text.trim()} onPress={() => add(false)}>Add</Button>
        <Button size="sm" variant="primary" isDisabled={!text.trim()} onPress={() => add(true)}><Send size={12} /> Send</Button>
      </div>
    </div>
  );
}

function QueueCard({ item: i, checked, queuePos }: { item: QueueItem; checked: boolean; queuePos: number }) {
  const st = useLab.getState;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(i.text);
  const [reply, setReply] = useState("");
  const [reopening, setReopening] = useState(false);
  const [note, setNote] = useState("");
  const s = STATUS[i.status];
  const sendable = SENDABLE.includes(i.status);
  const project = i.anchor.frameId === "project";
  const frame = getFrame(i.anchor.frameId);
  const focus = () => { if (project) return; st().focusFrame(i.anchor.frameId); st().select(i.anchor); };

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
      transition={spring}
      onMouseEnter={() => st().setHoverItem(i.id)}
      onMouseLeave={() => st().setHoverItem(null)}
      className={`group rounded-2xl bg-surface p-3 ring-1 transition-colors ${
        i.status === "in_progress" ? "ring-warning/50" : checked ? "ring-accent/60" : "ring-white/5 hover:ring-white/15"
      } ${i.status === "accepted" ? "opacity-60" : ""}`}
    >
      <div className="flex items-center gap-2">
        {sendable ? (
          <Checkbox isSelected={checked} onChange={() => st().toggleChecked(i.id)} aria-label={`Select #${i.n}`}>
            <Checkbox.Content>
              <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
            </Checkbox.Content>
          </Checkbox>
        ) : (
          <span className="grid size-4 place-items-center">
            {i.status === "in_progress" ? <Spinner size="sm" color="warning" className="size-3.5" /> : <span className="size-1.5 rounded-full bg-muted" />}
          </span>
        )}
        <span className="font-mono text-xs font-semibold text-muted">#{i.n}</span>
        <Chip size="sm" color={s.color} variant={s.variant}>
          <Chip.Label>{i.status === "sent" && queuePos > 0 ? `Queued · ${queuePos + 1}` : s.label}</Chip.Label>
        </Chip>
        <span className="flex-1" />
        <span className="text-[11px] text-muted">{ago(i.finishedAt ?? i.sentAt ?? i.createdAt)}</span>
      </div>

      {editing ? (
        <div className="mt-2 flex flex-col gap-2">
          <TextArea aria-label="Edit comment" value={draft} rows={3} fullWidth autoFocus onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); st().editText(i.id, draft); setEditing(false); } if (e.key === "Escape") setEditing(false); }} />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onPress={() => setEditing(false)}>Cancel</Button>
            <Button size="sm" variant="secondary" onPress={() => { st().editText(i.id, draft); setEditing(false); }}>Save</Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 cursor-pointer text-[13px] leading-snug" onClick={focus}>{i.text}</p>
      )}

      {project ? (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted"><Globe size={12} /> {i.group && !i.kind ? `All of ${groupName(i.group)}` : i.anchor.label}{i.agent ? <span className="font-mono opacity-70">· {agentLabel(i)}</span> : null}</div>
      ) : (
        <button onClick={focus} className="mt-2 flex w-full items-center gap-1.5 truncate text-left text-[11px] text-muted hover:text-foreground">
          <span className="truncate">{frame.name} · {i.anchor.label}</span>
          <span className="truncate font-mono opacity-70">{srcLoc(i.anchor.src).split("/").pop()}</span>
          {i.agent && <span className="shrink-0 font-mono opacity-70">· {agentLabel(i)}</span>}
        </button>
      )}

      {!!i.rounds?.length && <EarlierRounds item={i} />}
      {!!i.rounds?.length && i.request && !sendable && (
        <div className="mt-2 flex gap-1.5 text-[12px] leading-snug">
          <span className="shrink-0 font-mono text-[11px] text-muted">R{i.rounds.length + 1}</span>
          <span className="whitespace-pre-wrap text-foreground/90">{i.request}</span>
        </div>
      )}
      {i.note && sendable && <div className="mt-2 rounded-lg bg-danger/10 px-2 py-1.5 text-[11px] text-danger">{i.note}</div>}
      {i.status === "failed" && i.error && <div className="mt-2 rounded-lg bg-danger/10 px-2 py-1.5 text-[11px] text-danger">{i.error}</div>}
      {i.status === "failed" && i.agentSummary && <div className="mt-1.5 text-[11px] text-foreground/80">{i.agentSummary}</div>}

      {i.status === "in_progress" && <AgentLog lines={i.log} />}

      {i.status === "needs_answer" && (
        <div className="mt-2 flex flex-col gap-2 rounded-xl bg-warning/10 p-2.5">
          <div className="flex gap-1.5 text-[12px] leading-snug text-foreground">
            <MessageCircleQuestion size={14} className="mt-0.5 shrink-0 text-warning" />
            <span className="whitespace-pre-wrap">{i.question}</span>
          </div>
          {!!i.choices?.length && (
            <div className="flex flex-col gap-1.5">
              {i.choices.map((c, k) => (
                <button key={c.label} onClick={() => st().answer(i.id, c.label)}
                  className="rounded-lg bg-surface px-2.5 py-2 text-left ring-1 ring-white/10 transition-colors hover:ring-warning/60">
                  <div className="text-[12px] font-semibold text-foreground">{c.label}{k === 0 && <span className="ml-1.5 font-normal text-muted">· recommended</span>}</div>
                  {c.description && <div className="mt-0.5 text-[11px] leading-snug text-muted">{c.description}</div>}
                </button>
              ))}
            </div>
          )}
          <TextArea aria-label="Answer" placeholder="Your answer…" rows={2} fullWidth value={reply} onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && reply.trim()) { e.preventDefault(); st().answer(i.id, reply); setReply(""); } }} />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onPress={() => st().reopen(i.id, "Question dismissed.")}>Dismiss</Button>
            <Button size="sm" variant="primary" isDisabled={!reply.trim()} onPress={() => { st().answer(i.id, reply); setReply(""); }}><Send size={12} /> Answer</Button>
          </div>
        </div>
      )}

      {(i.status === "done" || i.status === "accepted" || (i.status === "failed" && i.shots?.after)) && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg bg-background/60 px-2.5 py-2 text-[11px]">
          {i.agentSummary && i.status !== "failed" && <div className="whitespace-pre-wrap text-[12px] leading-snug text-foreground/90">{i.agentSummary}</div>}
          <Shots shots={i.shots} />
          <AlsoChanged affects={i.affects} />
          {i.next?.length && i.status !== "failed" ? <NextTasks item={i} /> : null}
          {(i.checkpoint || i.checks?.length) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-muted">
              {i.checkpoint && <span className={`flex items-center gap-1 ${i.revertedBy ? "line-through" : ""}`}><GitCommitHorizontal size={12} />{i.checkpoint.slice(0, 7)}</span>}
              {i.diff?.map((d) => (
                <span key={d.path}>{d.path.split("/").pop()} <span className="text-success">+{d.add}</span> <span className="text-danger">−{d.del}</span></span>
              ))}
              {i.checks?.map((c) => <span key={c.name} className={c.ok ? "text-success" : "text-danger"}>{c.ok ? "✓" : "✗"} {c.name}</span>)}
              {i.checkpoint && (
                <a href={`/api/queue/${i.id}/diff`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-accent hover:underline"><FileDiff size={12} />diff</a>
              )}
            </div>
          )}
        </div>
      )}
      {(i.status === "draft" || i.status === "sent") && i.shots?.before && (
        <img src={i.shots.before} alt="" className="mt-2 max-h-24 rounded-md object-contain ring-1 ring-white/10" />
      )}

      {reopening && (
        <div className="mt-2 flex flex-col gap-1.5">
          <TextArea aria-label="What's still wrong" placeholder="What's still wrong? (goes to the agent)" rows={2} fullWidth autoFocus value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); st().reopen(i.id, note); setReopening(false); setNote(""); } if (e.key === "Escape") setReopening(false); }} />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onPress={() => setReopening(false)}>Cancel</Button>
            <Button size="sm" variant="secondary" onPress={() => { st().reopen(i.id, note); setReopening(false); setNote(""); }}><RotateCcw size={12} /> Reopen</Button>
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-1.5">
        {sendable && !editing && (
          <>
            <Button size="sm" variant="primary" onPress={() => st().send([i.id])}><Send size={12} /> Send</Button>
            <IconBtn label="Edit" onPress={() => { setDraft(i.text); setEditing(true); }}><Pencil size={13} /></IconBtn>
            <span className="flex-1" />
            <IconBtn label="Delete" onPress={() => st().remove(i.id)}><Trash2 size={13} /></IconBtn>
          </>
        )}
        {i.status === "sent" && (
          <>
            <span className="flex-1 text-[11px] text-muted">{queuePos === 0 ? "Next up" : `Waiting behind ${queuePos}`}</span>
            <Button size="sm" variant="ghost" onPress={() => st().unsend(i.id)}><X size={12} /> Unsend</Button>
          </>
        )}
        {i.status === "done" && (
          <>
            <Button size="sm" variant="primary" onPress={() => st().accept(i.id)}><Check size={13} /> Accept</Button>
            <Button size="sm" variant="secondary" onPress={() => setReopening(true)}><RotateCcw size={12} /> Reopen</Button>
            <span className="flex-1" />
            <Tooltip delay={300}>
              <Button size="sm" variant="ghost" onPress={() => st().revert(i.id)}><Undo2 size={13} /> Revert</Button>
              <Tooltip.Content>Roll back every checkpoint of #{i.n}</Tooltip.Content>
            </Tooltip>
          </>
        )}
        {i.status === "in_progress" && (
          <>
            <span className="flex-1 text-[11px] text-muted">{ago(i.startedAt)}</span>
            <Button size="sm" variant="ghost" onPress={() => st().stop(i.id)}><Square size={11} /> Stop</Button>
          </>
        )}
        {i.status === "accepted" && (i.checkpoint || i.rounds?.some((r) => r.checkpoint && !r.revertedBy)) && (
          <>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onPress={() => st().revert(i.id)}><Undo2 size={13} /> Revert</Button>
          </>
        )}
      </div>
    </motion.li>
  );
}

/** Live agent log: the last lines, newest highlighted, auto-scrolled. */
function AgentLog({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [lines.length]);
  return (
    <div ref={ref} className="mt-2 max-h-44 space-y-0.5 overflow-y-auto rounded-lg bg-background/60 px-2.5 py-2 font-mono text-[11px] text-muted">
      {lines.length === 0 && <div>Waking agent…</div>}
      {lines.map((l, k) => (
        <motion.div key={k} initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} className={`break-words ${k === lines.length - 1 ? "text-foreground" : ""}`}>
          {l}
        </motion.div>
      ))}
    </div>
  );
}

/** Before / after element screenshots taken by the lab (headless). Click opens the whole frame. */
function Shots({ shots: s }: { shots?: ShotSet }) {
  if (!s?.before && !s?.after) return null;
  const cell = (label: string, el?: string, frame?: string) => (
    <a href={frame ?? el} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
      {el ? <img src={el} alt={label} className="max-h-28 w-full rounded-md bg-black object-contain ring-1 ring-white/10" />
        : frame ? <img src={frame} alt={label} className="max-h-28 w-full rounded-md bg-black object-contain ring-1 ring-white/10" />
        : <span className="grid h-16 place-items-center rounded-md ring-1 ring-white/10 text-muted">—</span>}
    </a>
  );
  return (
    <div className="flex gap-2">
      {cell("Before", s.before, s.beforeFrame)}
      {cell("After", s.after, s.afterFrame)}
    </div>
  );
}

/** Other groups this change reached through shared files (PLAN #76): which, through what, and how their screens look now. */
function AlsoChanged({ affects }: { affects?: Affect[] }) {
  if (!affects?.length) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-warning/10 px-2 py-1.5 text-[11px]">
      <div className="flex items-start gap-1.5 text-warning">
        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span>Also changes {affects.map((a) => a.name).join(", ")} — through shared {[...new Set(affects.flatMap((a) => a.files))].map((f) => f.split("/").pop()).join(", ")}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {affects.flatMap((a) => a.shots.map((s) => (
          <a key={a.group + s.frameId} href={s.url} target="_blank" rel="noreferrer" className="flex w-[calc(50%-4px)] min-w-0 flex-col gap-0.5" onClick={(e) => { if (!s.url) e.preventDefault(); }}>
            <span className="truncate text-[10px] text-muted">{a.name} · {s.name}</span>
            {s.url ? <img src={s.url} alt={`${a.name} · ${s.name}`} className="max-h-24 w-full rounded bg-black object-contain object-top ring-1 ring-white/10" />
              : <span className="grid h-10 place-items-center rounded text-muted ring-1 ring-white/10">no shot</span>}
          </a>
        )))}
      </div>
    </div>
  );
}

const groupName = (id: string) => useLab.getState().groups.find((g) => g.id === id)?.name ?? id;

const KIND = { comment: "Comment", reopen: "Reopened", answer: "Answer" } as const;

/** Earlier rounds of this item: what was asked, what the agent did, its screenshots, commit and full log. */
function EarlierRounds({ item: i }: { item: QueueItem }) {
  const [open, setOpen] = useState(false);
  const rounds = i.rounds ?? [];
  return (
    <div className="mt-2 rounded-lg bg-background/40 text-[11px]">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-muted hover:text-foreground">
        <History size={12} />
        <span className="flex-1">{rounds.length} earlier {rounds.length === 1 ? "round" : "rounds"}</span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && <div className="flex flex-col gap-2 px-2.5 pb-2.5">{rounds.map((r) => <RoundView key={r.k} item={i} r={r} />)}</div>}
    </div>
  );
}

function RoundView({ item: i, r }: { item: QueueItem; r: Round }) {
  const [log, setLog] = useState(false);
  const s = STATUS[r.outcome];
  return (
    <div className="flex flex-col gap-1.5 border-t border-white/5 pt-2">
      <div className="flex items-center gap-1.5">
        <span className="font-mono font-semibold text-muted">R{r.k}</span>
        <span className="text-muted">{KIND[r.kind]}</span>
        {(r.agent || r.model) && <span className="font-mono text-muted opacity-70">{agentLabel(r)}</span>}
        <Chip size="sm" color={s?.color} variant={s?.variant} className="h-4"><Chip.Label className="text-[10px]">{r.outcome === "done" ? (r.checkpoint ? "Changed" : "No changes") : s?.label ?? r.outcome}</Chip.Label></Chip>
        <span className="flex-1" />
        <span className="text-muted">{r.finishedAt ? ago(r.finishedAt) : ""}</span>
      </div>
      {r.request && <div className="whitespace-pre-wrap text-[12px] leading-snug text-foreground/90">{r.request}</div>}
      {r.summary && <div className="whitespace-pre-wrap leading-snug text-foreground/70">{r.summary}</div>}
      {r.error && <div className="rounded bg-danger/10 px-1.5 py-1 text-danger">{r.error}</div>}
      <Shots shots={r.shots} />
      <AlsoChanged affects={r.affects} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-muted">
        {r.checkpoint && <span className={`flex items-center gap-1 ${r.revertedBy ? "line-through" : ""}`}><GitCommitHorizontal size={12} />{r.checkpoint.slice(0, 7)}</span>}
        {r.revertedBy && <span>reverted by {r.revertedBy.slice(0, 7)}</span>}
        {r.diff?.map((d) => <span key={d.path}>{d.path.split("/").pop()} <span className="text-success">+{d.add}</span> <span className="text-danger">−{d.del}</span></span>)}
        {r.checks?.map((c) => <span key={c.name} className={c.ok ? "text-success" : "text-danger"}>{c.ok ? "✓" : "✗"} {c.name}</span>)}
        {r.checkpoint && <a href={`/api/queue/${i.id}/diff?c=${r.checkpoint}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-accent hover:underline"><FileDiff size={12} />diff</a>}
        {r.log.length > 0 && <button onClick={() => setLog(!log)} className="text-accent hover:underline">{log ? "hide log" : `log (${r.log.length})`}</button>}
      </div>
      {log && <AgentLog lines={r.log} />}
    </div>
  );
}

/** "Claude Code · opus" for a task or round (rounds from before M7 ran on Hermes). */
function agentLabel(x: { agent?: string; model?: string }) {
  const name = useLab.getState().agents?.list.find((a) => a.id === (x.agent ?? "hermes"))?.name ?? x.agent ?? "Hermes";
  return `${name} · ${x.model || "default"}`;
}

function IconBtn({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tooltip delay={400}>
      <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={onPress}>{children}</Button>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

/** What the agent would do next (PLAN #135): a click queues it — a project task (map the screens) runs as one, anything
 *  else as a comment on the project, the element it starts from named. */
function NextTasks({ item }: { item: QueueItem }) {
  const [taken, setTaken] = useState<string[]>([]);
  const go = async (t: NextTask) => {
    setTaken((x) => [...x, t.title]);
    try {
      if (t.task) await api.projectTask(t.task, pickNow());
      else {
        const where = t.src ? `
(Starts from ${t.src}${t.frame ? ` on frame ${t.frame}` : ""}.)` : "";
        await useLab.getState().addComment(null, `${t.title}${t.line ? ` — ${t.line}` : ""}${where}`, true);
      }
    } catch { setTaken((x) => x.filter((y) => y !== t.title)); }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Next</div>
      {item.next!.map((t) => {
        const used = taken.includes(t.title);
        return (
          <button key={t.title} disabled={used} onClick={() => void go(t)}
            className="flex items-center gap-2.5 rounded-lg bg-surface px-2.5 py-2 text-left ring-1 ring-white/10 transition-colors hover:ring-accent/60 disabled:opacity-50">
            {t.pic && <img src={t.pic} alt="" className="h-10 w-14 shrink-0 rounded object-cover object-top ring-1 ring-white/10" />}
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-semibold text-foreground">{t.title}{used && <span className="ml-1.5 font-normal text-muted">· queued</span>}</span>
              {t.line && <span className="block text-[11px] leading-snug text-muted">{t.line}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
