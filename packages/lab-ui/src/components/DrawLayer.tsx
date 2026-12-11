import { useRef, useState } from "react";
import { useLab } from "../store";
import { postToFrame } from "../session";
import type { DrawingPayload, Mark } from "../types";

// Drawing on a screen (PLAN #93, #98): marks over a frame in its own px (viewport of the frame), shown until they're
// sent with a comment. Arrows learn which elements their ends sit on (the frame answers "hit"); the agent gets the
// marks drawn over a screenshot of the screen plus that list.

const INK = "#ff3b30";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** SVG markup of one mark (used live and for the screenshot the agent gets). */
export function markSvg(m: Mark): string {
  const [a, b] = m.pts;
  if (m.kind === "pen") return `<polyline points="${m.pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (m.kind === "box" && b) return `<rect x="${Math.min(a[0], b[0])}" y="${Math.min(a[1], b[1])}" width="${Math.abs(b[0] - a[0])}" height="${Math.abs(b[1] - a[1])}" rx="8" fill="none" stroke="${INK}" stroke-width="3.5"/>`;
  if (m.kind === "arrow" && b) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 16;
    const h1 = [b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45)], h2 = [b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45)];
    return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><polygon points="${b.join(",")} ${h1.join(",")} ${h2.join(",")}" fill="${INK}"/>`;
  }
  if (m.kind === "text" && m.text) {
    const w = Math.min(320, 14 + m.text.length * 7.6);
    return `<rect x="${a[0]}" y="${a[1] - 18}" width="${w}" height="24" rx="6" fill="#ffd60a"/><text x="${a[0] + 7}" y="${a[1] - 1}" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="#1c1c1e">${esc(m.text)}</text>`;
  }
  return "";
}

/** What goes to the queue with a comment: the marks as SVG + what each arrow points at. */
export function drawingPayload(frameId: string, w: number, h: number): DrawingPayload | undefined {
  const marks = useLab.getState().marks[frameId] ?? [];
  if (!marks.length) return undefined;
  const name = (x?: { src: string; label?: string } | null) => (x ? `${x.label ?? x.src} (${x.src.split("::")[0]})` : undefined);
  return {
    frameId, w, h,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${marks.map(markSvg).join("")}</svg>`,
    marks: marks.map((m) => ({ kind: m.kind, text: m.text, from: name(m.from), to: name(m.to) })),
  };
}

let seq = 0;
export function DrawLayer({ frameId, w, h }: { frameId: string; w: number; h: number }) {
  const drawing = useLab((s) => s.drawing);
  const tool = useLab((s) => s.drawTool);
  const marks = useLab((s) => s.marks[frameId]);
  const [live, setLive] = useState<Mark | null>(null);
  const [typing, setTyping] = useState<{ x: number; y: number; v: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  if (!drawing && !marks?.length) return null;

  const at = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect(), k = r.width / w;
    return [Math.round((e.clientX - r.left) / k), Math.round((e.clientY - r.top) / k)];
  };
  const finish = () => {
    const m = live;
    setLive(null);
    if (!m) return;
    const [a, b] = [m.pts[0], m.pts[m.pts.length - 1]];
    if (m.kind !== "pen" && (!b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 6)) return;
    const done: Mark = m.kind === "pen" ? m : { ...m, pts: [a, b] };
    useLab.getState().addMark(frameId, done);
    if (done.kind === "arrow") {
      postToFrame(frameId, { type: "hitAt", id: `${done.id}|from`, x: a[0], y: a[1] });
      postToFrame(frameId, { type: "hitAt", id: `${done.id}|to`, x: b[0], y: b[1] });
    }
  };
  const all = [...(marks ?? []), ...(live ? [live] : [])];
  return (
    <div
      ref={box}
      className={`absolute inset-0 z-10 ${drawing ? "nodrag nowheel cursor-crosshair" : "pointer-events-none"}`}
      onPointerDown={(e) => {
        if (!drawing || e.button !== 0) return;
        e.stopPropagation();
        const p = at(e);
        if (tool === "text") { setTyping({ x: p[0], y: p[1], v: "" }); return; }
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        setLive({ id: `m${Date.now().toString(36)}${seq++}`, kind: tool, pts: [p] });
      }}
      onPointerMove={(e) => {
        if (!live) return;
        const p = at(e);
        setLive({ ...live, pts: live.kind === "pen" ? [...live.pts, p] : [live.pts[0], p] });
      }}
      onPointerUp={finish}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute left-0 top-0 size-full" dangerouslySetInnerHTML={{ __html: all.map(markSvg).join("") }} />
      {typing && (
        <input
          autoFocus
          aria-label="Note on the screen"
          className="absolute rounded-md bg-[#ffd60a] px-1.5 py-0.5 text-[13px] font-semibold text-[#1c1c1e] outline-none"
          style={{ left: typing.x, top: typing.y - 18, width: 220 }}
          value={typing.v}
          placeholder="Note…"
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setTyping({ ...typing, v: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && typing.v.trim()) { useLab.getState().addMark(frameId, { id: `m${Date.now().toString(36)}${seq++}`, kind: "text", pts: [[typing.x, typing.y]], text: typing.v.trim() }); setTyping(null); }
            if (e.key === "Escape") setTyping(null);
          }}
          onBlur={() => { if (typing.v.trim()) useLab.getState().addMark(frameId, { id: `m${Date.now().toString(36)}${seq++}`, kind: "text", pts: [[typing.x, typing.y]], text: typing.v.trim() }); setTyping(null); }}
        />
      )}
    </div>
  );
}
