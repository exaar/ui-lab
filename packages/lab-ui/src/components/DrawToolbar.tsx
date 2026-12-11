import { Button, Kbd, Tooltip } from "@heroui/react";
import { ArrowUpRight, Check, Pen, Square, Trash2, Type, Undo2 } from "lucide-react";
import { useLab } from "../store";
import type { DrawTool } from "../types";

// Draw (PLAN #98, #99): a toggle inside Comment/Edit. While it's on, the mouse draws on any screen instead of picking.
const TOOLS: { id: DrawTool; label: string; icon: React.ReactNode }[] = [
  { id: "arrow", label: "Arrow", icon: <ArrowUpRight size={14} /> },
  { id: "pen", label: "Pen", icon: <Pen size={14} /> },
  { id: "box", label: "Box", icon: <Square size={14} /> },
  { id: "text", label: "Text", icon: <Type size={14} /> },
];
export function DrawToolbar() {
  const on = useLab((s) => s.drawing);
  const tool = useLab((s) => s.drawTool);
  const n = useLab((s) => Object.values(s.marks).reduce((k, m) => k + m.length, 0));
  if (!on) return null;
  return (
    <div className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-1 rounded-xl bg-surface/95 p-1 shadow-xl ring-1 ring-white/10 backdrop-blur" role="toolbar" aria-label="Draw tools">
      {TOOLS.map((t) => (
        <Button key={t.id} size="sm" variant={tool === t.id ? "primary" : "ghost"} className="h-7 gap-1 px-2 text-xs" aria-pressed={tool === t.id} onPress={() => useLab.getState().setDrawTool(t.id)}>
          {t.icon}{t.label}
        </Button>
      ))}
      <span className="mx-1 h-5 w-px bg-white/10" />
      <Tooltip delay={300}>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Undo mark" isDisabled={!n} onPress={() => useLab.getState().undoMark()}><Undo2 size={14} /></Button>
        <Tooltip.Content className="flex items-center gap-2">Undo the last mark <Kbd>Ctrl+Z</Kbd></Tooltip.Content>
      </Tooltip>
      <Tooltip delay={300}>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Clear drawing" isDisabled={!n} onPress={() => useLab.getState().clearMarks()}><Trash2 size={14} /></Button>
        <Tooltip.Content>Clear every mark</Tooltip.Content>
      </Tooltip>
      <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-xs" onPress={() => useLab.getState().setDrawing(false)}><Check size={13} /> Done</Button>
    </div>
  );
}
