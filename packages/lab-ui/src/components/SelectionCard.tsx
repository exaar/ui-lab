import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "@xyflow/react";
import { Breadcrumbs, Button, Chip, TextArea, Tooltip, toast } from "@heroui/react";
import { ArrowRight, Check, Copy, FileCode, PenLine, Send, Plus, Unlink, X } from "lucide-react";
import { useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { getFrame } from "../store";
import { frameForRoute, isDomSrc, srcLoc } from "../session";
import { EditBlock, usePendingEdit } from "./EditBlock";
import { drawingPayload } from "./DrawLayer";
import type { Anchor } from "../types";

const CARD_W = 340;

/** Inspector + composer, floating next to the selected element's frame on the canvas. */
export function SelectionCard() {
  const picked = useLab((s) => s.selection);
  // A drawing with no element selected gets the card too, anchored to the whole screen (PLAN #98).
  const drawFrame = useLab((s) => (!s.selection && s.drawFrame && s.marks[s.drawFrame]?.length ? s.drawFrame : null));
  const sel: Anchor | null = picked ?? (drawFrame ? screenAnchor(drawFrame) : null);
  const rect = useLab((s) => s.selRect);
  useStore((s) => (sel ? s.transform : null)); // re-place on pan/zoom, only while a card is shown
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!sel) return setPos(null);
    const ifr = document.querySelector<HTMLIFrameElement>(`iframe[data-frame-id="${sel.frameId}"]`);
    const host = card.current?.parentElement;
    if (!ifr || !host) return;
    const fr = ifr.getBoundingClientRect(), box = host.getBoundingClientRect();
    // «Details (CSS)» takes the right side (EditPanel, 300px + margin).
    const hr = useLab.getState().detailsOpen && useLab.getState().mode === "inspect" ? { ...box.toJSON(), width: box.width - 312, right: box.right - 312 } as DOMRect : box;
    const k = fr.width / ifr.offsetWidth;
    const h = card.current?.offsetHeight ?? 300;
    const elTop = fr.top + (picked ? rect?.t ?? 0 : 0) * k - hr.top;
    // Prefer the gap right of the frame, then left, then overlap the frame's right side.
    let x = fr.right - hr.left + 14;
    if (x + CARD_W > hr.width - 8) x = fr.left - hr.left - CARD_W - 14;
    if (x < 8) x = Math.min(hr.width - CARD_W - 8, Math.max(8, fr.left - hr.left + (rect?.r ?? 0) * k + 14));
    const y = Math.min(hr.height - h - 8, Math.max(8, elTop - 12));
    setPos((p) => (p && Math.abs(p.x - x) < 0.5 && Math.abs(p.y - y) < 0.5 ? p : { x, y }));
  });

  return (
    <div
      ref={card}
      className="absolute z-20 transition-opacity duration-150"
      style={{ width: CARD_W, left: pos?.x ?? -9999, top: pos?.y ?? 0, opacity: sel && pos ? 1 : 0, pointerEvents: sel && pos ? "auto" : "none" }}
    >
      {sel && <Inspector sel={sel} />}
    </div>
  );
}

/** The whole screen as the anchor of a drawing made without selecting an element. */
function screenAnchor(frameId: string): Anchor {
  const f = getFrame(frameId);
  return { frameId, src: "frame", label: f.name, tag: "screen", domPath: "" };
}

function Inspector({ sel }: { sel: Anchor }) {
  const items = useLab((s) => itemsShape(s.items));
  const mode = useLab((s) => s.mode);
  const [text, setText] = useState("");
  const screen = sel.src === "frame";
  const edit = usePendingEdit(sel);
  const pending = useLab((s) => s.edits.length);
  const marks = useLab((s) => s.marks[sel.frameId]?.length ?? 0);
  const ta = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setText("");
    if (sel) requestAnimationFrame(() => ta.current?.focus({ preventScroll: true }));
  }, [sel?.frameId, sel?.chain?.[0]?.src ?? sel?.src]); // walking levels keeps the draft

  const navs = useLab((s) => s.navs[sel.frameId]);
  const leadsTo = [...new Set((navs ?? []).filter((n) => n.src === sel.src).map((n) => n.to))]
    .map((to) => frameForRoute(to, useLab.getState().frames))
    .filter((f): f is NonNullable<typeof f> => !!f && f.id !== sel.frameId);

  const frame = getFrame(sel.frameId);
  const [file, line, col] = srcLoc(sel.src).split(":");
  const existing = items.filter((i) => i.anchor.frameId === sel.frameId && i.anchor.src === sel.src && i.status !== "accepted");

  // One card = one queue item (PLAN #103, #105): the comment, every pending edit and this screen's drawing together.
  const add = (send: boolean) => {
    const t = text.trim();
    if (!t && !pending) return;
    if (!t && pending) return apply();
    setText("");
    const drawing = drawingPayload(sel.frameId, frameWidth(sel.frameId), frameHeight(sel.frameId));
    const s = useLab.getState();
    (pending ? s.applyEdits({ text: t, send, drawing }) : s.addComment(sel, t, send, undefined, drawing))
      .then((it) => it && toast(send ? `#${it.n} sent to agent` : `#${it.n} added to queue`, { description: sel.label, timeout: 2500 }))
      .catch((e) => { setText(t); toast.danger("Couldn't queue", { description: String(e?.message ?? e) }); });
  };
  const apply = () => {
    useLab.getState().applyEdits()
      .then((it) => it && toast(`#${it.n} applying`, { description: "Edits linked to code are written now; the rest goes to the agent.", timeout: 3000 }))
      .catch((e) => toast.danger("Couldn't apply", { description: String(e?.message ?? e) }));
  };
  // A drawing needs words for the agent: its card keeps Queue / Send even with edits pending.
  const onlyEdits = !text.trim() && pending > 0 && !marks;

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-surface/95 p-3.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,.7)] ring-1 ring-white/10 backdrop-blur-xl">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{sel.label}</div>
          <div className="mt-0.5 truncate text-xs text-muted">in {frame.name}{frame.route ? ` · ${frame.route}` : ""}</div>
        </div>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Clear selection" onPress={() => useLab.getState().select(null)}>
          <X size={14} />
        </Button>
      </div>

      {!screen && sel.chain && sel.chain.length > 1 && (
        // Walk up/down the JSX levels under the click: icon → Key usage → Key's Button → grid …
        <Breadcrumbs
          className="-mt-1 flex-wrap text-[11px]"
          onAction={(k) => {
            const i = Number(k), c = sel.chain![i];
            useLab.getState().select({ ...sel, src: c.src, label: c.label, tag: c.tag, host: c.host, html: c.html, site: c.site, level: i, text: i === 0 ? sel.text : undefined });
          }}
        >
          {sel.chain.slice(0, 5).map((c, i) => ({ c, i })).reverse().map(({ c, i }) => (
            <Breadcrumbs.Item key={i} id={String(i)} className={i === (sel.level ?? 0) ? "font-semibold text-foreground" : "text-muted"}>
              {c.label.split(" › ").pop()}
            </Breadcrumbs.Item>
          ))}
        </Breadcrumbs>
      )}

      {screen ? (
        <div className="flex items-center gap-1.5 rounded-xl bg-background/60 px-2.5 py-2 text-[12px]">
          <PenLine size={13} className="shrink-0 text-danger" /> Drawing on the whole screen · {marks} mark{marks === 1 ? "" : "s"}
        </div>
      ) : isDomSrc(sel.src) ? (
        // Any web project (PLAN #69): no source stamp. The agent finds the code by the markup and the insert site.
        <Tooltip delay={300}>
          <Tooltip.Trigger className="flex w-full items-center gap-1.5 rounded-xl bg-background/60 px-2.5 py-2 text-left text-[12px]">
            <Unlink size={13} className="shrink-0 text-warning" />
            <span className="min-w-0 flex-1 truncate">
              Not linked to code{sel.site ? <span className="font-mono text-muted"> · inserted at {siteShort(sel.site)}</span> : null}
            </span>
          </Tooltip.Trigger>
          <Tooltip.Content className="max-w-96 text-[11px]">
            This project has no source stamps, so the lab can't say which line wrote this element. The agent gets its selector, its HTML
            {sel.site ? " and the script line that inserted it" : ""} and finds the code itself.
            <div className="mt-1 break-all font-mono text-muted">{srcLoc(sel.src).slice(4)}</div>
          </Tooltip.Content>
        </Tooltip>
      ) : (
      <div className="flex items-center gap-1.5 rounded-xl bg-background/60 px-2.5 py-2 font-mono text-[12px]">
        <FileCode size={13} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">{file}<span className="text-muted">:{line}:{col}</span></span>
        <Tooltip delay={300}>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Copy location" className="size-6 min-w-6"
            onPress={() => { navigator.clipboard?.writeText(`${file}:${line}:${col}`); toast("Copied", { timeout: 1200 }); }}>
            <Copy size={12} />
          </Button>
          <Tooltip.Content>Copy file:line:col</Tooltip.Content>
        </Tooltip>
      </div>
      )}

      {!screen && <><div className="flex flex-wrap gap-1.5">
        <Chip size="sm" variant="tertiary"><Chip.Label className="font-mono">&lt;{sel.tag}&gt;</Chip.Label></Chip>
        {sel.text && <Chip size="sm" variant="tertiary"><Chip.Label className="max-w-40 truncate">“{sel.text}”</Chip.Label></Chip>}
        {existing.map((i) => (
          <Chip key={i.id} size="sm" color="accent" variant="soft"><Chip.Label>#{i.n}</Chip.Label></Chip>
        ))}
      </div>
      <div className="truncate font-mono text-[11px] text-muted" title={sel.domPath}>{sel.domPath}</div></>}

      {/* Edit actions (PLAN #109): under the DOM path, before the comment box; Comment/Edit mode only. */}
      {!screen && mode === "inspect" && <EditBlock sel={sel} edit={edit} />}
      {!screen && marks > 0 && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          <PenLine size={12} className="text-danger" /> Drawing on this screen · {marks} mark{marks === 1 ? "" : "s"} — goes with the comment
          <button className="ml-auto text-muted underline decoration-dotted hover:text-foreground" onClick={() => useLab.getState().clearMarks(sel.frameId)}>clear</button>
        </div>
      )}

      {leadsTo.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          Leads to
          {leadsTo.map((f) => (
            <Button key={f.id} size="sm" variant="secondary" className="h-6 gap-1 px-2 text-xs" onPress={() => useLab.getState().focusFrame(f.id)}>
              <ArrowRight size={12} /> {f.name} <span className="font-mono opacity-60">{f.route}</span>
            </Button>
          ))}
        </div>
      )}

      <TextArea
        ref={ta}
        aria-label="Comment"
        placeholder={screen ? "What should the agent do with this drawing?" : "What should change here?"}
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); add(e.ctrlKey || e.metaKey); }
          if (e.key === "Escape") { if (screen) useLab.getState().clearMarks(sel.frameId); else useLab.getState().select(null); }
        }}
        fullWidth
        className="resize-none"
      />
      <div className="flex items-center gap-2">
        <span className="flex-1 whitespace-nowrap text-[11px] text-muted">{onlyEdits ? `${pending} edit${pending > 1 ? "s" : ""} pending` : "↵ queue · Ctrl+↵ send"}</span>
        {onlyEdits ? (
          // Edits alone: written now, one item in the queue (PLAN #103).
          <Button size="sm" variant="primary" onPress={apply} aria-label="Apply"><Check size={13} /> Apply</Button>
        ) : (
          <>
            <Button size="sm" variant="secondary" isDisabled={!text.trim()} onPress={() => add(false)}>
              <Plus size={14} /> Queue
            </Button>
            <Button size="sm" variant="primary" isDisabled={!text.trim()} onPress={() => add(true)}>
              <Send size={13} /> Send
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** The page's width on the canvas (a phone view runs it at the phone's width, PLAN #139). */
function frameWidth(frameId: string) {
  const ifr = document.querySelector<HTMLIFrameElement>(`iframe[data-frame-id="${frameId}"]`);
  return ifr?.offsetWidth || getFrame(frameId).viewport.w;
}

/** The frame's height on the canvas (authored frames size to their content). */
function frameHeight(frameId: string) {
  const ifr = document.querySelector<HTMLIFrameElement>(`iframe[data-frame-id="${frameId}"]`);
  return ifr?.offsetHeight || getFrame(frameId).viewport.h;
}

/** "http://localhost:5180/app.js?x=1:120:7" → "app.js:120" ("/" for a script inline in the page). */
function siteShort(site: string) {
  const m = site.match(/^https?:\/\/[^/]+(\/[^?#]*)?[^:]*:(\d+):\d+$/);
  if (!m) return site;
  const file = (m[1] ?? "/").split("/").pop() || "page";
  return `${file}:${m[2]}`;
}
