import { memo, useEffect, useMemo, useRef } from "react";
import { Background, BackgroundVariant, MarkerType, MiniMap, ReactFlow, useNodesInitialized, useNodesState, useOnViewportChange, useReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { setCameraMoving } from "../frameBus";
import { lookOf, useLab } from "../store";
import { DEVICE, bodySize } from "../devices";
import { frameForRoute } from "../session";
import type { FrameDef } from "../types";
import { FrameNode, type FrameNodeT } from "./FrameNode";
import { DrawToolbar } from "./DrawToolbar";
import { SelectionCard } from "./SelectionCard";
import { QueueDock } from "./QueueDock";
import { groupView } from "../groupView";
import { repump, setLazyLoading } from "../frameLoader";

/** «All» view (PLAN #86): a group's name over its block; a click focuses that group. */
type LabelNodeT = Node<{ name: string; count: number; group: string }, "label">;
const GroupLabelNode = memo(function GroupLabelNode({ data }: NodeProps<LabelNodeT>) {
  // Screen-sized while zoomed out, through the canvas's --zoom (no re-render per zoom step).
  return (
    <button className="nodrag flex items-baseline gap-2 whitespace-nowrap text-left text-foreground/90 hover:text-accent" style={{ transform: "scale(min(6, max(1, calc(1 / var(--zoom, 1)))))", transformOrigin: "left bottom" }}
      onClick={() => useLab.getState().setFocus(data.group)}>
      <span className="text-[22px] font-semibold">{data.name}</span>
      <span className="text-[13px] text-muted">{data.count} {data.count === 1 ? "screen" : "screens"}</span>
    </button>
  );
});
const nodeTypes = { frame: FrameNode, label: GroupLabelNode };
type AnyNode = FrameNodeT | LabelNodeT;

// Frame positions the user dragged to, per project (layout is personal, not part of .uilab). Block-local with groups.
const layoutKey = () => `uilab-layout:${useLab.getState().projectKey}`;
const savedLayout = (): Record<string, { x: number; y: number }> => { try { return JSON.parse(localStorage.getItem(layoutKey()) ?? "{}"); } catch { return {}; } };
const add = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: a.x + b.x, y: a.y + b.y });
const toNode = (f: FrameDef, saved: Record<string, { x: number; y: number }>, off: { x: number; y: number }): FrameNodeT => ({
  id: f.id, type: "frame", position: add(saved[f.id] ?? f.position, off), data: { frame: f, off }, dragHandle: ".frame-handle",
});

/** At the moment the lab lays the canvas out (open, a Rescan, new frames): no frame may sit on another. Positions
 *  (server grid or hand-placed, which can go stale when a frame's size changes) are taken row by row, left to right;
 *  a frame that would cover one already placed moves right, next to it. Sizes are the declared viewports, the header
 *  above each frame counts. Runs only on layout, never while the user drags. */
function settle(nodes: AnyNode[]): AnyNode[] {
  const GAP = 120, HEAD = 80;
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const frames = nodes.filter((n): n is FrameNodeT => n.type === "frame").sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  const at = new Map<string, { x: number; y: number }>();
  for (const n of frames) {
    // A frame shown in the phone (PLAN #139) takes the phone's room.
    const vp = lookOf(useLab.getState(), n.data.frame) ? bodySize(DEVICE) : n.data.frame.viewport;
    const b = { x: n.position.x, y: n.position.y - HEAD, w: vp.w, h: vp.h + HEAD };
    for (let hit = true; hit;) {
      hit = false;
      for (const o of placed) if (b.x < o.x + o.w + GAP && o.x < b.x + b.w + GAP && b.y < o.y + o.h && o.y < b.y + b.h) { b.x = o.x + o.w + GAP; hit = true; }
    }
    placed.push(b);
    if (b.x !== n.position.x) at.set(n.id, { x: b.x, y: n.position.y });
  }
  return at.size ? nodes.map((n) => (at.has(n.id) ? { ...n, position: at.get(n.id)! } : n)) : nodes;
}

/** Flow edges: every navigating element → the frame whose route it opens. */
const NO_EDGES: Edge[] = [];
function useFlowEdges(nodes: AnyNode[], frames: FrameDef[]): Edge[] {
  // Flow mode off (the default): every input reads as null, so hovers and selections re-render nothing here.
  const show = useLab((s) => s.showFlows);
  const edgeNavs = useLab((s) => (s.showFlows ? s.edgeNavs : null));
  const liveNavs = useLab((s) => (s.showFlows ? s.navs : null));
  const hover = useLab((s) => (s.showFlows ? s.canvasHover : null));
  const sel = useLab((s) => (s.showFlows ? s.selection : null));
  const flash = useLab((s) => (s.showFlows ? s.flowFlash : null));
  const hoverFrame = useLab((s) => (s.showFlows ? s.hoverFrameId : null));

  return useMemo(() => {
    if (!show || !edgeNavs || !liveNavs) return NO_EDGES;
    // Only navs whose handle is registered (edgeNavs) AND still rendered (navs): avoids React Flow 008
    // in the frame between a handle disappearing and edgeNavs catching up.
    const navs: Record<string, typeof liveNavs[string]> = {};
    // Only frames on the canvas now (a group out of focus isn't rendered, its old navs stay in the store).
    const shown = new Set(frames.map((f) => f.id));
    for (const [fid, list] of Object.entries(edgeNavs)) if (shown.has(fid)) navs[fid] = list.filter((n) => liveNavs[fid]?.some((m) => m.src === n.src));
    // Global nav (same component in 3+ frames, e.g. a tab bar) can draw a hairball on big projects:
    // past a dozen edges, show it only for the frame you're looking at.
    const filesPerFrame = new Map<string, Set<string>>();
    for (const [fid, list] of Object.entries(navs)) for (const n of list) {
      const file = n.src.split(":")[0];
      (filesPerFrame.get(file) ?? filesPerFrame.set(file, new Set()).get(file)!).add(fid);
    }
    const focusFrame = sel?.frameId ?? hoverFrame;
    const out: (Edge & { ambient: boolean; hot: boolean })[] = [];
    for (const [fid, list] of Object.entries(navs)) {
      const seen = new Set<string>();
      const from = frames.find((x) => x.id === fid);
      for (const n of list) {
        const target = frameForRoute(n.to, frames, from?.variant);
        const id = `${fid}|${n.src}|${target?.route ?? n.to}`;
        if (!target || target.id === fid || seen.has(id)) continue;
        seen.add(id);
        const sx = nodes.find((x) => x.id === fid)?.position.x ?? 0;
        const tx = nodes.find((x) => x.id === target.id)?.position.x ?? 0;
        const back = tx < sx;
        const ambient = (filesPerFrame.get(n.src.split(":")[0])?.size ?? 0) >= 3;
        const hot = flash === id || (hover?.frameId === fid && hover.src === n.src) || (sel?.frameId === fid && sel.src === n.src.split("::")[0]);
        // Copies of a page (other data variants) repeat the original's flows: only draw them for the frame in focus.
        if (from?.copyOf && !hot && focusFrame !== fid) continue;
        out.push({
          ambient: ambient && focusFrame !== fid,
          hot,
          id,
          source: fid,
          sourceHandle: back ? `navL:${n.src}` : `nav:${n.src}`,
          target: target.id,
          targetHandle: back ? "inR" : "in",
          animated: hot,
          zIndex: hot ? 1000 : 0,
          label: hot ? n.label : undefined,
          labelStyle: { fill: "#fff", fontSize: 12, fontWeight: 600 },
          labelBgStyle: { fill: "#6d5cff" },
          labelBgPadding: [6, 3],
          labelBgBorderRadius: 6,
          style: { stroke: hot ? "#8b7bff" : "rgba(139,123,255,.45)", strokeWidth: hot ? 2.5 : 1.5 },
          markerEnd: { type: MarkerType.ArrowClosed, color: hot ? "#8b7bff" : "rgba(139,123,255,.6)", width: 16, height: 16 },
        });
      }
    }
    const crowded = out.length > 12;
    return out.filter((e) => e.hot || !(crowded && e.ambient)).map(({ ambient: _a, hot: _h, ...e }) => e);
  }, [edgeNavs, liveNavs, show, hover, sel, flash, hoverFrame, nodes, frames]);
}

export function Canvas() {
  const allFrames = useLab((s) => s.frames);
  const groups = useLab((s) => s.groups);
  const focus = useLab((s) => s.focus);
  // With groups: only the group in focus (its frames boot, the rest don't exist), or every group stacked (#77, #86).
  const view = useMemo(() => {
    const saved = savedLayout();
    return groupView(allFrames, groups, focus, (f) => saved[f.id] ?? f.position);
  }, [allFrames, groups, focus]);
  const frames = view.frames;
  const all = groups.length > 0 && focus === "all";
  useEffect(() => { setLazyLoading(all); return () => setLazyLoading(false); }, [all]);
  const [nodes, setNodes, onNodesChange] = useNodesState<AnyNode>([]);
  useEffect(() => {
    const saved = savedLayout();
    setNodes((prev) => settle([
      ...view.labels.map((l): LabelNodeT => ({ id: `label:${l.id}`, type: "label", position: { x: l.x, y: l.y }, data: { name: l.name, count: l.count, group: l.id }, draggable: false, selectable: false })),
      ...frames.map((f) => {
        const off = view.offset[f.id] ?? { x: 0, y: 0 };
        const old = prev.find((n): n is FrameNodeT => n.id === f.id && n.type === "frame");
        // A drag in progress keeps its spot; otherwise the frame goes where the layout says now (hand-placed or the
        // server's grid). Keeping old positions left frames on each other after a Rescan changed their sizes.
        if (old?.dragging) return old.data.frame === f ? old : { ...old, data: { frame: f, off } };
        const next = toNode(f, saved, off);
        // Nothing changed for this frame: the same node object, so React Flow doesn't re-render it.
        if (old && old.data.frame === f && old.data.off?.x === off.x && old.data.off?.y === off.y && old.position.x === next.position.x && old.position.y === next.position.y) return old;
        return old ? { ...old, position: next.position, data: next.data } : next;
      }),
    ]));
  }, [frames, view, setNodes]);
  const rf = useReactFlow();
  const focusNonce = useLab((s) => s.focusNonce);
  const pan = useLab((s) => s.spacePan || s.mode === "pan");
  const edges = useFlowEdges(nodes, frames);
  const initialized = useNodesInitialized();

  // Fit once frames have real sizes (the fitView prop can fire before iframes are measured).
  useEffect(() => {
    if (initialized) requestAnimationFrame(() => rf.fitView({ padding: 0.06 }));
  }, [initialized, rf]);
  // Another group in focus: show all of it.
  useEffect(() => {
    if (!groups.length) return;
    const t = setTimeout(() => rf.fitView({ padding: 0.06, duration: 300 }), 60);
    return () => clearTimeout(t);
  }, [focus, groups.length, rf]);

  useEffect(() => {
    const id = useLab.getState().focusFrameId;
    if (focusNonce && id) rf.fitView({ nodes: [{ id }], padding: 0.12, duration: 450, maxZoom: 1.25 });
  }, [focusNonce, rf]);

  // The zoom goes into a CSS variable (frame headers stay screen-sized through it) and the camera's motion into a
  // flag, both outside React: panning and zooming re-render no component (PLAN #133).
  const box = useRef<HTMLDivElement>(null);
  const settleT = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { box.current?.style.setProperty("--zoom", String(rf.getViewport().zoom)); }, [rf]);
  useOnViewportChange({
    onStart: () => { clearTimeout(settleT.current); setCameraMoving(true); },
    onChange: (v) => box.current?.style.setProperty("--zoom", String(v.zoom)),
    // A short tail: wheel panning sends start/end per tick.
    onEnd: (v) => { box.current?.style.setProperty("--zoom", String(v.zoom)); clearTimeout(settleT.current); settleT.current = setTimeout(() => setCameraMoving(false), 150); },
  });

  return (
    <div ref={box} className="relative size-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => setCameraMoving(true)}
        onNodeDragStop={(_, n) => {
          setCameraMoving(false);
          if (n.type !== "frame") return;
          const off = (n as FrameNodeT).data.off ?? { x: 0, y: 0 };
          const saved = savedLayout();
          saved[n.id] = { x: n.position.x - off.x, y: n.position.y - off.y };
          localStorage.setItem(layoutKey(), JSON.stringify(saved));
        }}
        onMoveEnd={() => repump()}
        onPaneClick={() => useLab.getState().select(null)}
        colorMode="dark"
        minZoom={0.1}
        maxZoom={2}
        panOnScroll
        zoomOnPinch
        zoomOnDoubleClick={false}
        selectionOnDrag={false}
        nodesConnectable={false}
        elementsSelectable={false}
        className={pan ? "cursor-grab" : ""}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="rgba(255,255,255,.09)" />
        <MiniMap
          pannable
          zoomable
          className="!bg-surface !rounded-xl overflow-hidden ring-1 ring-white/10"
          maskColor="rgba(0,0,0,.55)"
          nodeColor="rgba(255,255,255,.18)"
          nodeBorderRadius={6}
        />
      </ReactFlow>
      <DrawToolbar />
      <SelectionCard />
      <QueueDock />
    </div>
  );
}
