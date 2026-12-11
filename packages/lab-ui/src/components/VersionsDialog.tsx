import { useEffect, useMemo, useState } from "react";
import { Button, Chip, Modal, ScrollShadow, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { ChevronLeft, ChevronRight, GitCommitHorizontal } from "lucide-react";
import { useLab } from "../store";
import type { FrameDef, QueueItem, Shots } from "../types";
import { ago } from "./status";

/** One state of a screen: the frame right after an agent round (or before the first one). */
export interface Version {
  key: string;
  at: number;
  title: string;
  request?: string;
  summary?: string;
  checkpoint?: string;
  reverted?: boolean;
  shots: Shots;
}

/** Every version of a frame (page copies on other data variants share one history), oldest first. */
export function versionsOf(f: FrameDef, frames: FrameDef[], items: QueueItem[]): Version[] {
  const same = new Set(frames.filter((x) => (f.route ? x.route === f.route : x.id === f.id)).map((x) => x.id));
  const out: Version[] = [];
  let first: { at: number; shots: Shots } | null = null;
  for (const i of items.filter((x) => same.has(x.anchor.frameId))) {
    const rounds = [...(i.rounds ?? []).map((r) => ({ ...r, cur: false })),
      ...(i.finishedAt && i.status !== "in_progress" ? [{ k: (i.rounds?.length ?? 0) + 1, request: i.request ?? i.text, summary: i.agentSummary, checkpoint: i.checkpoint,
        revertedBy: i.revertedBy, shots: i.shots, startedAt: i.startedAt, finishedAt: i.finishedAt, cur: true }] : [])];
    for (const r of rounds) {
      const before = r.shots?.beforeFrame;
      if (before && (!first || (r.startedAt ?? 0) < first.at)) first = { at: r.startedAt ?? 0, shots: { beforeFrame: before, before: r.shots?.before } };
      if (!r.shots?.afterFrame) continue;
      out.push({
        key: `${i.id}:${r.k}`, at: r.finishedAt ?? 0, title: `#${i.n}${rounds.length > 1 ? ` · round ${r.k}` : ""}`,
        request: r.request, summary: r.summary, checkpoint: r.checkpoint, reverted: !!r.revertedBy, shots: r.shots,
      });
    }
  }
  out.sort((a, b) => a.at - b.at);
  if (first) out.unshift({ key: "original", at: first.at, title: "Original", request: "Before the first lab change", shots: { afterFrame: first.shots.beforeFrame } });
  return out;
}

export function VersionsDialog({ frame, isOpen, onClose }: { frame: FrameDef; isOpen: boolean; onClose: () => void }) {
  const items = useLab((s) => s.items);
  const frames = useLab((s) => s.frames);
  const versions = useMemo(() => versionsOf(frame, frames, items), [frame, frames, items]);
  const [idx, setIdx] = useState(versions.length - 1);
  const [view, setView] = useState<"after" | "compare">("after");
  useEffect(() => { if (isOpen) setIdx(versions.length - 1); }, [isOpen]); // newest on open
  const v = versions[Math.min(idx, versions.length - 1)];
  const prev = versions[idx - 1];
  const step = (d: number) => setIdx((k) => Math.max(0, Math.min(versions.length - 1, k + d)));

  useEffect(() => {
    if (!isOpen) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); step(1); }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [isOpen, versions.length]);

  const shot = (src: string | undefined, label: string) => (
    <figure className="flex h-full min-h-0 min-w-0 flex-col items-center gap-2">
      <figcaption className="text-[11px] uppercase tracking-wider text-muted">{label}</figcaption>
      {src ? <img src={src} alt={label} className="min-h-0 flex-1 rounded-[22px] object-contain ring-1 ring-white/10" />
        : <div className="grid w-64 flex-1 place-items-center rounded-[22px] text-sm text-muted ring-1 ring-white/10">no screenshot</div>}
    </figure>
  );

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => { if (!o) onClose(); }} variant="blur">
      <Modal.Container size="cover">
        <Modal.Dialog className="flex h-[92vh] flex-col">
          <Modal.Header className="flex flex-row items-center gap-3">
            <Modal.Heading className="text-base">{frame.name} · versions</Modal.Heading>
            <span className="text-xs text-muted">{versions.length ? `${idx + 1} / ${versions.length} · ← → to step` : ""}</span>
            <span className="flex-1" />
            <ToggleButtonGroup size="sm" selectionMode="single" disallowEmptySelection selectedKeys={[view]}
              onSelectionChange={(k) => { const x = [...k][0]; if (x) setView(x as "after" | "compare"); }}>
              <ToggleButton id="after" className="h-7 px-2.5 text-xs">Version</ToggleButton>
              <ToggleButton id="compare" className="h-7 px-2.5 text-xs">Compare with previous</ToggleButton>
            </ToggleButtonGroup>
            <Modal.CloseTrigger />
          </Modal.Header>
          <Modal.Body className="flex min-h-0 flex-1 gap-4 overflow-hidden">
            {!v ? (
              <div className="grid flex-1 place-items-center text-sm text-muted">No versions yet: they appear after the agent's first change on this screen.</div>
            ) : (
              <>
                <div className="flex min-h-0 min-w-0 flex-1 items-stretch justify-center gap-6">
                  <Button isIconOnly variant="ghost" aria-label="Older" className="self-center" isDisabled={idx === 0} onPress={() => step(-1)}><ChevronLeft /></Button>
                  {view === "compare" && (v.shots.beforeFrame ? shot(v.shots.beforeFrame, "Before this change") : shot(prev?.shots.afterFrame, prev ? `Before · ${prev.title}` : "Before"))}
                  {shot(v.shots.afterFrame, v.title)}
                  <Button isIconOnly variant="ghost" aria-label="Newer" className="self-center" isDisabled={idx >= versions.length - 1} onPress={() => step(1)}><ChevronRight /></Button>
                </div>
                <ScrollShadow className="w-72 shrink-0" hideScrollBar>
                  <ol className="flex flex-col gap-1.5">
                    {[...versions.keys()].reverse().map((k) => {
                      const x = versions[k];
                      return (
                        <li key={x.key}>
                          <button onClick={() => setIdx(k)}
                            className={`flex w-full gap-2.5 rounded-xl p-2 text-left ring-1 transition-colors ${k === idx ? "bg-accent/15 ring-accent/60" : "ring-white/5 hover:ring-white/20"}`}>
                            {x.shots.afterFrame && <img src={x.shots.afterFrame} alt="" className="h-20 w-10 shrink-0 rounded-md object-cover object-top ring-1 ring-white/10" />}
                            <span className="flex min-w-0 flex-1 flex-col gap-1">
                              <span className="flex items-center gap-1.5 text-[12px] font-semibold">
                                {x.title}
                                {k === versions.length - 1 && <Chip size="sm" color="accent" variant="soft" className="h-4"><Chip.Label className="text-[10px]">latest</Chip.Label></Chip>}
                                {x.reverted && <Chip size="sm" color="danger" variant="soft" className="h-4"><Chip.Label className="text-[10px]">reverted</Chip.Label></Chip>}
                              </span>
                              {x.request && <span className="line-clamp-2 text-[11px] leading-snug text-foreground/80">{x.request}</span>}
                              <span className="flex items-center gap-2 font-mono text-[10px] text-muted">
                                {x.at ? ago(x.at) : ""}
                                {x.checkpoint && <span className="flex items-center gap-0.5"><GitCommitHorizontal size={10} />{x.checkpoint.slice(0, 7)}</span>}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  {v.summary && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-background/60 p-2.5 text-[12px] leading-snug text-foreground/80">{v.summary}</p>}
                </ScrollShadow>
              </>
            )}
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
