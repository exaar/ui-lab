import { useEffect, useMemo, useState } from "react";
import { Button, Spinner, toast } from "@heroui/react";
import { Check, GripVertical, RotateCcw, Unlink, X } from "lucide-react";
import { useLab } from "../store";
import { isDomSrc, postToFrame } from "../session";
import type { EditChange, PendingEdit } from "../types";
import { optionsFor, resolve, SECTIONS, twNow, type Option, type Row } from "./editModel";

// «Details (CSS)» (PLAN #91, #101): the property panel on the right, for people who know CSS; the element card opens it. Every change previews live in the frame (inline
// styles via the bridge); «Apply» turns the batch into one queue item. Tailwind projects get classes from their own theme
// (tokens first, arbitrary values as the escape hatch); other projects get their CSS variables, and the agent writes it.

export function EditPanel() {
  const mode = useLab((s) => s.mode);
  const sel = useLab((s) => s.selection);
  const info = useLab((s) => (s.editInfo && sel && s.editInfo.frameId === sel.frameId && s.editInfo.src === sel.src ? s.editInfo.info : null));
  const tokens = useLab((s) => s.tokens);
  const vars = useLab((s) => (sel ? s.frameVars[sel.frameId] : undefined)) ?? [];
  const scope = useLab((s) => s.editScope);
  const edits = useLab((s) => s.edits);
  const [applying, setApplying] = useState(false);

  const open = useLab((s) => s.detailsOpen);
  // «Details (CSS)» in the element card opens this (PLAN #91, #101); the card asks the frame about the element.
  if (mode !== "inspect" || !open) return null;
  const key = sel ? `${sel.frameId}|${sel.src}|${scope}` : "";
  const edit: PendingEdit | null = sel && info ? edits.find((e) => e.key === key) ?? { key, frameId: sel.frameId, anchor: sel, scope, levels: info.levels, className: info.className, all: info.all, changes: {} } : null;
  const put = (e: PendingEdit) => useLab.getState().putEdit(e);
  const count = edits.reduce((n, e) => n + Object.keys(e.changes).length + (e.text ? 1 : 0) + Object.keys(e.props ?? {}).length + (e.move ? 1 : 0), 0);
  const apply = async () => {
    setApplying(true);
    try {
      const it = await useLab.getState().applyEdits();
      if (it) toast(`#${it.n} applying`, { description: "Literal changes are written now; the rest goes to the agent.", timeout: 3000 });
    } catch (e) { toast.danger("Couldn't apply", { description: String((e as Error).message ?? e) }); }
    setApplying(false);
  };
  const tw = !!tokens?.tailwind;
  const unlinked = sel ? isDomSrc(sel.src) : false;
  const many = info ? info.allCount > 1 || info.levels.length > 1 : false;

  return (
    <aside className="absolute bottom-16 right-3 top-3 z-20 flex w-[300px] flex-col overflow-hidden rounded-2xl bg-surface/95 shadow-[0_24px_60px_-12px_rgba(0,0,0,.7)] ring-1 ring-white/10 backdrop-blur-xl" aria-label="Edit panel">
      <div className="border-b border-white/5 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">Details (CSS)</div>
            <div className="truncate text-[11px] text-muted">{sel ? sel.label : "Click an element in a frame"}</div>
          </div>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Close details" onPress={() => useLab.getState().setDetailsOpen(false)}><X size={14} /></Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2">
        {!sel && <p className="py-6 text-center text-[12px] text-muted">Pick an element to change its spacing, size, type, colours, text or order. Changes show live; Apply writes them.</p>}
        {sel && !info && <div className="flex justify-center py-6"><Spinner size="sm" /></div>}
        {sel && info && edit && (
          <>
            {many && (
              <div className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-background/60 p-0.5 text-[11px]" role="radiogroup" aria-label="Scope">
                {(["instance", "all"] as const).map((s) => (
                  <button key={s} role="radio" aria-checked={scope === s} onClick={() => useLab.getState().setEditScope(s)}
                    className={`rounded-md px-2 py-1 ${scope === s ? "bg-surface font-semibold text-foreground shadow" : "text-muted"}`}>
                    {s === "instance" ? "This one" : `All instances${info.allCount > 1 ? ` · ${info.allCount}` : ""}`}
                  </button>
                ))}
              </div>
            )}
            {(unlinked || !tw) && (
              <div className="mb-2 flex gap-1.5 rounded-lg bg-warning/10 p-2 text-[11px] text-warning">
                <Unlink size={12} className="mt-0.5 shrink-0" />
                <span>{unlinked ? "Not linked to code" : "No Tailwind here"}: Apply sends these changes to the agent as an exact spec{vars.length ? ", with the page's CSS variables as tokens" : ""}.</span>
              </div>
            )}
            {info.text !== undefined && (
              <Section title="Text">
                <TextField value={edit.text?.to ?? info.text} changed={!!edit.text}
                  onCommit={(to) => put({ ...edit, text: to === (edit.text?.from ?? info.text) ? undefined : { from: edit.text?.from ?? info.text!, to } })}
                  onReset={() => put({ ...edit, text: undefined })} />
                <p className="mt-1 text-[10.5px] text-muted">Or double-click the text in the frame.</p>
              </Section>
            )}
            {SECTIONS.map((sec) => {
              const rows = sec.rows.filter((r) => !r.when || r.when(info.styles));
              return (
                <Section key={sec.title} title={sec.title}>
                  {rows.map((r) => {
                    const ch = edit.changes[r.prop];
                    const computed = r.read(info.styles);
                    const cls = twNow(r, info.className, tokens);
                    const now = cls ? `${cls} · ${computed}` : computed;
                    return (
                      <RowField key={r.prop} row={r} now={now} change={ch} options={optionsFor(r, tokens, vars)}
                        onCommit={(input) => {
                          const res = resolve(r, input, tokens, vars);
                          if (!res) { toast.danger(`${r.label}: can't read “${input}”`, { timeout: 2500 }); return; }
                          put({ ...edit, changes: { ...edit.changes, [r.prop]: { prop: r.prop, label: r.label, from: ch?.from ?? (cls ? `${r.prefix}-${cls} (${computed})` : computed), ...res } } });
                        }}
                        onReset={() => { const { [r.prop]: _, ...rest } = edit.changes; put({ ...edit, changes: rest }); }} />
                    );
                  })}
                </Section>
              );
            })}
            {info.props && Object.keys(info.props).length > 0 && (
              <Section title={`Props · ${info.levels.filter((l) => l.comp).at(-1)?.label.split(" › ").pop() ?? ""}`}>
                {Object.entries(info.props).slice(0, 16).map(([name, v]) => {
                  const p = edit.props?.[name];
                  const set = (to: string | number | boolean | null) => {
                    const props = { ...(edit.props ?? {}) };
                    if (to === null || to === (p?.from ?? v)) delete props[name]; else props[name] = { from: p?.from ?? v, to };
                    put({ ...edit, props });
                  };
                  return typeof v === "boolean" ? (
                    <label key={name} className="flex items-center gap-2 py-1 text-[12px]">
                      <span className="w-24 shrink-0 truncate text-muted">{name}</span>
                      <input type="checkbox" checked={Boolean(p ? p.to : v)} onChange={(e) => set(e.target.checked)} />
                      {p && <Reset onPress={() => set(null)} />}
                    </label>
                  ) : (
                    <div key={name} className="flex items-center gap-2 py-0.5 text-[12px]">
                      <span className="w-24 shrink-0 truncate text-muted" title={name}>{name}</span>
                      <PlainInput value={String(p ? p.to : v)} changed={!!p} onCommit={(s) => set(typeof v === "number" && !isNaN(Number(s)) ? Number(s) : s)} />
                      {p && <Reset onPress={() => set(null)} />}
                    </div>
                  );
                })}
                <p className="mt-1 text-[10.5px] text-muted">Props show in the frame after Apply.</p>
              </Section>
            )}
            {info.siblings.length > 1 && (
              <Section title="Order">
                <div className="flex items-center gap-2 text-[12px]">
                  <GripVertical size={13} className="text-muted" />
                  <span className="flex-1 text-muted">{edit.move ? `Moved ${edit.move.from + 1} → ${edit.move.to + 1} of ${edit.move.siblings.length}` : `${info.index + 1} of ${info.siblings.length} · drag it in the frame`}</span>
                  {edit.move && <Reset onPress={() => { postToFrame(edit.frameId, { type: "unpreview", key: `${edit.anchor.src}|move` }); put({ ...edit, move: undefined }); }} />}
                </div>
              </Section>
            )}
            {info.className && (
              <div className="mt-2 break-all font-mono text-[10.5px] leading-snug text-muted" title="class as rendered">{info.className}</div>
            )}
          </>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-white/5 px-3.5 py-2.5">
        <span className="flex-1 text-[11px] text-muted">{count ? `${count} change${count > 1 ? "s" : ""}${edits.length > 1 ? ` · ${edits.length} elements` : ""}` : "No changes"}</span>
        <Button size="sm" variant="ghost" isDisabled={!count || applying} onPress={() => useLab.getState().discardEdits()}><X size={13} /> Discard</Button>
        <Button size="sm" variant="primary" isDisabled={!count} isPending={applying} onPress={() => void apply()}><Check size={13} /> Apply</Button>
      </div>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-white/5 py-2 last:border-0">
      <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{title}</div>
      {children}
    </section>
  );
}

function Reset({ onPress }: { onPress: () => void }) {
  return <button aria-label="Reset" title="Back to the original" onClick={onPress} className="rounded p-0.5 text-muted hover:text-foreground"><RotateCcw size={11} /></button>;
}

function PlainInput({ value, changed, onCommit, placeholder }: { value: string; changed?: boolean; onCommit(v: string): void; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v !== value) onCommit(v); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setV(value); } }}
      className={`h-7 min-w-0 flex-1 rounded-md bg-background/70 px-2 font-mono text-[11.5px] outline-none ring-1 focus:ring-accent ${changed ? "text-accent ring-accent/50" : "ring-white/10"}`} />
  );
}

function TextField({ value, changed, onCommit, onReset }: { value: string; changed: boolean; onCommit(v: string): void; onReset(): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="flex items-start gap-1.5">
      <textarea value={v} rows={2} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v.trim() && v !== value) onCommit(v.trim()); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
        className={`min-w-0 flex-1 resize-none rounded-md bg-background/70 px-2 py-1 text-[12px] outline-none ring-1 focus:ring-accent ${changed ? "text-accent ring-accent/50" : "ring-white/10"}`} />
      {changed && <Reset onPress={onReset} />}
    </div>
  );
}

function RowField({ row, now, change, options, onCommit, onReset }: { row: Row; now: string; change?: EditChange; options: Option[]; onCommit(v: string): void; onReset(): void }) {
  const shown = change ? change.token ?? change.to.split(" · ")[0] : "";
  const [v, setV] = useState(shown);
  const [open, setOpen] = useState(false);
  useEffect(() => setV(shown), [shown]);
  const list = useMemo(() => { const q = v.trim().toLowerCase(); return (q && q !== shown.toLowerCase() ? options.filter((o) => o.label.toLowerCase().includes(q)) : options).slice(0, 80); }, [v, options, shown]);
  if (row.kind === "enum") {
    const cur = change ? row.options!.find((o) => o[1] === change.to)?.[0] : now;
    return (
      <div className="flex items-center gap-2 py-0.5 text-[12px]">
        <span className="w-24 shrink-0 text-muted">{row.label}</span>
        <select value={cur ?? ""} onChange={(e) => onCommit(e.target.value)}
          className={`h-7 min-w-0 flex-1 rounded-md bg-background/70 px-1.5 text-[11.5px] outline-none ring-1 ${change ? "text-accent ring-accent/50" : "ring-white/10"}`}>
          {!row.options!.some((o) => o[0] === cur) && <option value={cur ?? ""}>{cur || "—"}</option>}
          {row.options!.map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}
        </select>
        {change ? <Reset onPress={onReset} /> : <span className="w-[15px]" />}
      </div>
    );
  }
  return (
    <div className="relative flex items-center gap-2 py-0.5 text-[12px]">
      <span className="w-24 shrink-0 text-muted">{row.label}</span>
      <div className="relative min-w-0 flex-1">
        {row.kind === "color" && <span className="pointer-events-none absolute left-1.5 top-1.5 size-4 rounded ring-1 ring-white/20" style={{ background: change ? Object.values(change.css)[0] : now.split(" · ").pop() }} />}
        <input value={v} placeholder={now} aria-label={row.label}
          onChange={(e) => { setV(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => { setTimeout(() => setOpen(false), 120); if (v.trim() && v !== shown) onCommit(v); }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setV(shown); setOpen(false); } }}
          className={`h-7 w-full rounded-md bg-background/70 font-mono text-[11.5px] outline-none ring-1 placeholder:text-muted/70 focus:ring-accent ${row.kind === "color" ? "pl-7 pr-2" : "px-2"} ${change ? "text-accent ring-accent/50" : "ring-white/10"}`} />
        {open && list.length > 0 && (
          <div className="absolute left-0 right-0 top-8 z-40 max-h-60 overflow-y-auto rounded-lg bg-surface p-1 shadow-xl ring-1 ring-white/10" role="listbox">
            {list.map((o) => (
              <button key={o.value} role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); setV(o.label); setOpen(false); onCommit(o.value); }}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11.5px] hover:bg-white/5">
                {o.swatch && <span className="size-3.5 shrink-0 rounded ring-1 ring-white/20" style={{ background: o.swatch }} />}
                <span className="min-w-0 flex-1 truncate font-mono">{o.label}</span>
                {o.hint && <span className="shrink-0 truncate font-mono text-[10px] text-muted">{o.hint}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      {change ? <Reset onPress={onReset} /> : <span className="w-[15px]" />}
    </div>
  );
}
