import { useLab } from "./store";

/** Lab-wide shortcuts (PLAN #104). Also fed by keys forwarded from inside frames (iframes eat key events). */
export function handleLabKey(k: { key: string; code: string; down: boolean; ctrl: boolean }): boolean {
  const s = useLab.getState();
  if (k.code === "Space") {
    s.setSpacePan(k.down);
    return true;
  }
  if (!k.down) return false;
  if (k.ctrl) {
    // Ctrl+Z: the last drawn mark while drawing, else the last pending edit.
    if (k.key.toLowerCase() === "z") { if (s.drawing) { s.undoMark(); return true; } return s.undoEdit(); }
    return false;
  }
  switch (k.key.toLowerCase()) {
    case "h": s.setMode("pan"); return true;
    // Comment/Edit; E and V still work from before.
    case "c": case "e": case "v": s.setMode("inspect"); return true;
    case "p": s.setMode("interact"); return true;
    case "d": s.setDrawing(!s.drawing); return true;
    case "q": s.setQueueOpen(!s.queueOpen); return true;
    case "f": s.setShowFlows(!s.showFlows); return true;
    case "delete": case "backspace": return removeSelected();
    case "escape": if (s.drawing) s.setDrawing(false); else s.select(null); return true;
  }
  return false;
}

/** «Remove» (PLAN #89): hide the selected element as a pending edit; again = bring it back. */
export function removeSelected(): boolean {
  const s = useLab.getState();
  const sel = s.selection, info = s.editInfo;
  if (s.mode !== "inspect" || !sel || !info || info.frameId !== sel.frameId || info.src !== sel.src) return false;
  const key = `${sel.frameId}|${sel.src}|${s.editScope}`;
  const cur = s.edits.find((e) => e.key === key) ?? { key, frameId: sel.frameId, anchor: sel, scope: s.editScope, levels: info.info.levels, className: info.info.className, all: info.info.all, changes: {} };
  s.putEdit({ ...cur, remove: !cur.remove });
  return true;
}

export function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}
