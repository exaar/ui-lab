import { useEffect, useState } from "react";
import { Button, Spinner, Tooltip, toast } from "@heroui/react";
import { ChevronDown, ChevronRight, PenLine, RotateCcw, Sparkles, Trash2, Type, Unlink } from "lucide-react";
import { pickNow, useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { isDomSrc, loadTokens, postToFrame, queueCall } from "../session";
import type { Anchor, EditChange, ElementInfo, PendingEdit, QueueItem, Tokens } from "../types";
import { canBetween, colorTo, correct, CORRECTIONS, instantLooks, isText, swatches, type Ctx, type Look } from "./editModel";
import { removeSelected } from "../keys";

// The edit part of the element card (PLAN #96–109): one row of actions (Options, Draw, Remove, Edit text), palette
// swatches, the plain-word corrections and «Applies to» folded under «Adjust», «Details (CSS)» at the bottom. Every
// change previews live in the frame and stays pending until Apply (or Queue/Send with a comment).

type Vars = NonNullable<ElementInfo["vars"]>;
const NO_VARS: Vars = [];
export interface PendingCtx { info: ElementInfo | null; edit: PendingEdit | null; tokens: Tokens | null; vars: Vars }

/** The selected element as the frame describes it, and its pending edit in the current scope. */
export function usePendingEdit(sel: Anchor): PendingCtx {
  const mode = useLab((s) => s.mode);
  const info = useLab((s) => (s.editInfo && s.editInfo.frameId === sel.frameId && s.editInfo.src === sel.src ? s.editInfo.info : null));
  const scope = useLab((s) => s.editScope);
  const edits = useLab((s) => s.edits);
  const tokens = useLab((s) => s.tokens);
  const vars = useLab((s) => s.frameVars[sel.frameId]) ?? NO_VARS;
  const screen = sel.src === "frame";
  useEffect(() => { if (mode === "inspect" && !useLab.getState().tokens) void loadTokens().then((t) => useLab.getState().setTokens(t)); }, [mode]);
  // Ask the frame to describe the element whenever the selection changes.
  // A frame that reloads meanwhile (a rebuild, progressive loading) drops the question: ask again until it answers.
  const has = !!info;
  useEffect(() => {
    if (mode !== "inspect" || screen || has) return;
    const ask = () => postToFrame(sel.frameId, { type: "inspect", src: sel.src, vars: !useLab.getState().frameVars[sel.frameId] });
    ask();
    let n = 0;
    const t = setInterval(() => { if (++n > 8) clearInterval(t); else ask(); }, 1200);
    return () => clearInterval(t);
  }, [mode, sel.frameId, sel.src, screen, has]);
  // «All N»: the other instances outlined in the frame (PLAN #102).
  useEffect(() => {
    if (screen) return;
    postToFrame(sel.frameId, { type: "scope", all: mode === "inspect" && scope === "all" && info ? info.all : null });
    return () => postToFrame(sel.frameId, { type: "scope", all: null });
  }, [scope, info?.all, sel.frameId, mode, screen]);
  const key = `${sel.frameId}|${sel.src}|${scope}`;
  const edit = info ? edits.find((e) => e.key === key) ?? { key, frameId: sel.frameId, anchor: sel, scope, levels: info.levels, className: info.className, all: info.all, changes: {} } : null;
  return { info, edit, tokens, vars };
}

const putChanges = (edit: PendingEdit, ch: EditChange[]) => {
  if (ch.length) useLab.getState().putEdit({ ...edit, changes: { ...edit.changes, ...Object.fromEntries(ch.map((c) => [c.prop, c])) } });
};
const lookKey = (sel: Anchor) => `${sel.src}|look`;
const previewLook = (edit: PendingEdit, look: Look | null) => {
  const sel = edit.anchor;
  if (!look) return postToFrame(sel.frameId, { type: "unpreview", key: lookKey(sel) });
  const css = Object.assign({}, ...look.changes.map((c) => c.css));
  postToFrame(sel.frameId, { type: "preview", key: lookKey(sel), src: sel.src, all: edit.scope === "all" ? edit.all : null, css });
};

export function EditBlock({ sel, edit: pe }: { sel: Anchor; edit: PendingCtx }) {
  const { info, edit, tokens, vars } = pe;
  const scope = useLab((s) => s.editScope);
  const items = useLab((s) => itemsShape(s.items));
  const [adjust, setAdjust] = useState(false);
  const [looks, setLooks] = useState(false);
  const [ask, setAsk] = useState("");
  const [target, setTarget] = useState<"fill" | "text">("fill");
  useEffect(() => { setLooks(false); setAsk(""); if (info) setTarget(isText(info) ? "text" : "fill"); }, [sel.frameId, sel.src, !!info]);
  if (!info || !edit) {
    return <div className="flex items-center gap-2 text-[11px] text-muted"><Spinner size="sm" className="size-3" /> Reading the element…</div>;
  }
  const ctx: Ctx = { info, tokens, vars, changes: edit.changes };
  const tw = !!tokens?.tailwind;
  const unlinked = isDomSrc(sel.src) || !tw;
  const many = info.allCount > 1 || info.levels.length > 1;
  const sw = swatches(info, tokens, vars);
  const colorProp = target === "text" ? "color" : "background";
  const curColor = edit.changes[colorProp]?.token ?? edit.changes[colorProp]?.to;
  const touched = Object.keys(edit.changes).length + (edit.text ? 1 : 0) + (edit.move ? 1 : 0) + (edit.remove ? 1 : 0);
  const agentItem = [...items].reverse().find((i) => i.kind === "options" && i.anchor.frameId === sel.frameId && i.anchor.src === sel.src);
  const agentLooks: Look[] = (agentItem?.options ?? []).map((o, k) => ({
    id: `agent-${k}`, name: o.name, why: o.why ?? "",
    changes: o.changes.map((c, j) => ({ prop: `look:${c.tw ?? c.label}:${j}`, label: c.label, from: "", to: c.tw ?? Object.values(c.css).join(" "), css: c.css, tw: c.tw })),
  }));
  const busy = agentItem && ["draft", "sent", "in_progress"].includes(agentItem.status);

  const adopt = (l: Look) => { previewLook(edit, null); putChanges(edit, l.changes); };
  const askAgent = async () => {
    if (!ask.trim()) return;
    try {
      const it = (await queueCall("/options", { anchor: { ...sel, chain: sel.chain?.slice(0, 8) }, text: ask.trim(), element: { className: info.className, styles: info.styles, text: info.text }, ...pickNow() })) as QueueItem;
      toast(`#${it.n} asking the agent for options`, { description: "Usually 1–5 min; they show up here.", timeout: 3000 });
      setAsk("");
    } catch (e) { toast.danger("Couldn't ask", { description: String((e as Error).message ?? e) }); }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-background/40 p-2">
      {/* One row of actions, in words (PLAN #109). */}
      <div className="flex flex-wrap gap-1">
        <Act icon={<Sparkles size={12} />} label="Options" on={looks} onPress={() => setLooks(!looks)} tip="Ready-made looks for this element: hover to see, click to take" />
        <Act icon={<PenLine size={12} />} label="Draw" onPress={() => useLab.getState().setDrawing(true)} tip="Draw on the screen to show what should change (D)" />
        <Act icon={<Trash2 size={12} />} label={edit.remove ? "Bring back" : "Remove"} on={!!edit.remove} onPress={() => removeSelected()} tip="Take this element out (Delete)" />
        {info.text !== undefined && <Act icon={<Type size={12} />} label="Edit text" onPress={() => postToFrame(sel.frameId, { type: "editText" })} tip="Type the new text right in the frame (or double-click it)" />}
      </div>

      {looks && (
        <div className="flex flex-col gap-1">
          {[...instantLooks(ctx), ...agentLooks].map((l) => (
            <button key={l.id} onMouseEnter={() => previewLook(edit, l)} onMouseLeave={() => previewLook(edit, null)} onClick={() => adopt(l)}
              className="flex items-baseline gap-2 rounded-lg px-2 py-1 text-left text-[12px] ring-1 ring-white/10 hover:bg-accent/10 hover:ring-accent/50">
              <span className="font-semibold">{l.name}</span>
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{l.why}</span>
            </button>
          ))}
          {busy && <div className="flex items-center gap-2 px-2 py-1 text-[11px] text-muted"><Spinner size="sm" className="size-3" /> The agent is thinking up options · usually 1–5 min</div>}
          {agentItem?.status === "failed" && <div className="px-2 text-[11px] text-danger">The agent couldn't: {agentItem.error}</div>}
          <div className="flex gap-1">
            <input value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") void askAgent(); }}
              placeholder="Ask the agent, e.g. make the status stand out" aria-label="Ask the agent for options"
              className="h-7 min-w-0 flex-1 rounded-md bg-background/70 px-2 text-[11.5px] outline-none ring-1 ring-white/10 focus:ring-accent" />
            <Button size="sm" variant="secondary" className="h-7 text-xs" isDisabled={!ask.trim() || !!busy} onPress={() => void askAgent()}>Ask agent</Button>
          </div>
        </div>
      )}

      {sw.length > 0 && (
        <div className="flex items-center gap-1.5">
          <div className="flex shrink-0 overflow-hidden rounded-md text-[10.5px] ring-1 ring-white/10" role="radiogroup" aria-label="Colour of">
            {(["fill", "text"] as const).map((t) => (
              <button key={t} role="radio" aria-checked={target === t} onClick={() => setTarget(t)} className={`px-1.5 py-0.5 ${target === t ? "bg-white/10 text-foreground" : "text-muted"}`}>{t === "fill" ? "Fill" : "Text"}</button>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
            {sw.map((c) => (
              <button key={c.name} title={c.name} aria-label={`Colour ${c.name}`} onClick={() => { const ch = colorTo(ctx, c.name, target, c.css); if (ch) putChanges(edit, [ch]); }}
                className={`size-[18px] rounded-[5px] ring-1 ${curColor === c.name ? "ring-2 ring-accent" : "ring-white/20"}`} style={{ background: c.css }} />
            ))}
          </div>
        </div>
      )}

      <button className="flex items-center gap-1 text-left text-[11.5px] font-medium text-muted hover:text-foreground" onClick={() => setAdjust(!adjust)} aria-expanded={adjust}>
        {adjust ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Adjust
        {scope === "all" && <span className="ml-1 rounded bg-accent/20 px-1 text-[10px] text-accent">all {info.allCount}</span>}
      </button>
      {adjust && (
        <div className="flex flex-col gap-1 pl-1">
          {CORRECTIONS.filter((c) => c.id !== "between" || canBetween(info)).map((c) => {
            const props = c.id === "size" ? (isText(info) ? ["font-size"] : ["width", "height"]) : c.id === "inside" ? ["padding"] : c.id === "between" ? ["gap"] : c.id === "weight" ? ["font-weight"] : ["radius"];
            const changed = props.some((p) => edit.changes[p]);
            return (
              <div key={c.id} className="flex items-center gap-1.5 text-[12px]" title={c.hint}>
                <span className={`flex-1 ${changed ? "text-accent" : ""}`}>{c.label}{c.id === "size" && <span className="text-[10.5px] text-muted"> · {isText(info) ? "text" : "box"}</span>}</span>
                <Step label={c.minus} aria={`${c.label} ${c.minus === "−" ? "smaller" : c.minus}`} onPress={() => putChanges(edit, correct(ctx, c.id, -1))} />
                <Step label={c.plus} aria={`${c.label} ${c.plus === "+" ? "bigger" : c.plus}`} onPress={() => putChanges(edit, correct(ctx, c.id, 1))} />
                {changed
                  ? <button aria-label={`Reset ${c.label}`} title="Back to the original" className="text-muted hover:text-foreground" onClick={() => { const rest = { ...edit.changes }; for (const p of props) delete rest[p]; useLab.getState().putEdit({ ...edit, changes: rest }); }}><RotateCcw size={11} /></button>
                  : <span className="w-[11px]" />}
              </div>
            );
          })}
          {many && (
            <div className="mt-1 flex items-center gap-2 text-[11.5px]">
              <span className="text-muted">Applies to</span>
              <div className="grid flex-1 grid-cols-2 gap-0.5 rounded-md bg-background/60 p-0.5" role="radiogroup" aria-label="Applies to">
                {(["instance", "all"] as const).map((s) => (
                  <button key={s} role="radio" aria-checked={scope === s} onClick={() => useLab.getState().setEditScope(s)}
                    className={`rounded px-1.5 py-0.5 ${scope === s ? "bg-surface font-semibold text-foreground shadow" : "text-muted"}`}>
                    {s === "instance" ? "This one" : `All ${info.allCount > 1 ? info.allCount : ""}`.trim()}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 text-[11px]">
        <button className="text-muted underline decoration-dotted hover:text-foreground" onClick={() => useLab.getState().setDetailsOpen(true)}>Details (CSS)</button>
        {touched > 0 && <button className="text-muted underline decoration-dotted hover:text-foreground" onClick={() => {
          postToFrame(sel.frameId, { type: "unpreview", key: `${sel.src}|move` });
          useLab.getState().putEdit({ ...edit, changes: {}, text: undefined, props: undefined, move: undefined, remove: undefined });
        }}>Reset this element</button>}
        {unlinked && touched > 0 && (
          // PLAN #106: no direct write here — say so before the press.
          <Tooltip delay={300}>
            <Tooltip.Trigger className="ml-auto flex items-center gap-1 text-warning"><Unlink size={11} /> via agent, ~2–5 min</Tooltip.Trigger>
            <Tooltip.Content className="max-w-72 text-[11px]">{isDomSrc(sel.src) ? "This element isn't linked to code" : "This project has no Tailwind"}, so the lab can't write the change itself: Apply hands it to the agent as an exact spec.</Tooltip.Content>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function Act({ icon, label, onPress, tip, on }: { icon: React.ReactNode; label: string; onPress(): void; tip: string; on?: boolean }) {
  return (
    <Tooltip delay={400}>
      <Button size="sm" variant={on ? "primary" : "secondary"} className="h-7 gap-1 px-2 text-[11.5px]" onPress={onPress}>{icon}{label}</Button>
      <Tooltip.Content className="max-w-64 text-[11px]">{tip}</Tooltip.Content>
    </Tooltip>
  );
}
function Step({ label, aria, onPress }: { label: string; aria: string; onPress(): void }) {
  return <button aria-label={aria} onClick={onPress} className="h-6 min-w-8 rounded-md bg-white/5 px-2 text-[11.5px] ring-1 ring-white/10 hover:bg-white/10 active:bg-accent/30">{label}</button>;
}
