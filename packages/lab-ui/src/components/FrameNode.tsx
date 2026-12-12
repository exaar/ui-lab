import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type Node, type NodeProps } from "@xyflow/react";
import { Button, Chip, Dropdown, Header, Label, Popover, Separator, Spinner, Tooltip, toast } from "@heroui/react";
import { Box, CircleAlert, CloudOff, Component, CopyPlus, Database, DatabaseZap, FolderInput, History, Layers, LayoutTemplate, Radio, RotateCw, Smartphone, Trash2, Undo2 } from "lucide-react";
import { SHARED, type FrameDef, type Miss } from "../types";
import { expectDataReload, lookOf, previewEdit, useLab } from "../store";
import { DEVICE, bodySize, pageBox, type FrameLook } from "../devices";
import { PhoneFrame } from "./PhoneFrame";
import { pageRoutes, sliceOf } from "../frameIndex";
import { onFrame } from "../frameBus";
import { DrawLayer } from "./DrawLayer";
import { sizeTo } from "./editModel";
import { api, frameForRoute, postFlow, sameRoute } from "../session";
import type { FromFrame, ToFrame } from "@uilab/bridge/protocol";
import { handleLabKey } from "../keys";
import { queueFrame } from "../frameLoader";
import { VersionsDialog } from "./VersionsDialog";

/** Report a screen reached at runtime once per lab session; the server remembers it for the map task, no frame (PLAN #138). */
const reported = new Set<string>();
/** `from`: the reporting frame — with groups a found page only joins that frame's own group (PLAN #78). */
function foundPage(to: string, name: string | undefined, from: FrameDef) {
  const key = `${from.group ?? ""}|${to}`;
  if (reported.has(key)) return;
  reported.add(key);
  void fetch("/api/pages/found", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, name, from: from.copyOf ?? from.id }) }).catch(() => reported.delete(key));
}
/** A page frame booted on a tab its route doesn't name (the app renamed it): the server records the alias. */
function pageAlias(frame: string, alias: string) {
  if (reported.has(`${frame}=${alias}`)) return;
  reported.add(`${frame}=${alias}`);
  void api.pageAlias(frame, alias).then((fs) => useLab.getState().setFrames(fs)).catch(() => {});
}

export type FrameNodeT = Node<{ frame: FrameDef; /** Block offset of its group on the canvas. */ off?: { x: number; y: number } }, "frame">;

const KIND_ICON = { page: LayoutTemplate, module: Box, component: Component };

export const FrameNode = memo(function FrameNode({ id, data }: NodeProps<FrameNodeT>) {
  const f = data.frame;
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(0);
  /** Where the frame's app currently is (Play mode can navigate it away from its own route). */
  const [here, setHere] = useState<string | null>(null);
  /** Authored frames (component sheets) grow to their content; pages keep the device viewport. */
  const [contentH, setContentH] = useState<number | null>(null);
  // -1 from the bridge: a fixed overlay (modal, sheet) is open → the declared device viewport.
  const frameH = f.origin === "authored" && contentH ? (contentH < 0 ? f.viewport.h : Math.min(2400, Math.max(120, contentH))) : f.viewport.h;
  const devUrl = useLab((s) => s.session?.devUrl);
  // Phone view (PLAN #139): the page runs at the phone's viewport inside a drawn phone.
  const look = useLab((s) => lookOf(s, f));
  /** The page asks to run under the status bar (viewport-fit=cover): told by the bridge. */
  const [cover, setCover] = useState(false);
  const pb = look ? pageBox(DEVICE, look, cover) : null;
  const screenW = pb ? pb.w : f.viewport.w, screenH = pb ? pb.h : frameH;
  const outerW = look ? bodySize(DEVICE).w : f.viewport.w;
  // Every subscription is this frame's own slice as a primitive: a store update re-renders only the frames it touches.
  const learnedKey = useLab((s) => sliceOf(s, f.id).learned);
  const myLearned = useMemo(() => JSON.parse(learnedKey) as { src: string; to: string }[], [learnedKey]);
  const rf = useReactFlow();

  const mode = useLab((s) => (s.spacePan ? "pan" : s.mode));
  const tick = useLab((s) => s.reloadTick[f.id] ?? 0);
  const softTick = useLab((s) => s.softTick[f.id] ?? 0);
  const stale = useLab((s) => s.stale[f.id]?.reason ?? null);
  // Progressive boot (frameLoader): no src until it's this frame's turn; a placeholder until it has loaded.
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  /** Steps or kept state that couldn't be brought back after a load (PLAN #73). */
  const [notes, setNotes] = useState<string[]>([]);
  const lastReady = useRef(0);
  const release = useRef<() => void>(() => {});
  const box = useRef<HTMLDivElement>(null);
  // A route template with no instance seen yet has nothing to show (url "").
  const url = devUrl && (f.url || !f.instances) ? devUrl + f.url : null;
  useEffect(() => {
    if (!url) return;
    setSrc(null); setLoaded(false); setErrors([]); setNotes([]);
    release.current = queueFrame(() => box.current?.getBoundingClientRect() ?? null, () => setSrc(url));
    return release.current;
  }, [url, tick]);
  const navs = useLab((s) => s.navs[f.id]);
  const updateInternals = useUpdateNodeInternals();
  // One source handle per element that navigates somewhere (deduped by element).
  const navHandles = useMemo(() => {
    const seen = new Map<string, number>();
    // Handle y is in node space: the page's own y plus where the page sits inside the phone.
    const top = pb ? DEVICE.bezel + pb.top : 0;
    for (const n of navs ?? []) if (!seen.has(n.src)) seen.set(n.src, top + Math.min(screenH - 6, Math.max(6, n.y)));
    return [...seen];
  }, [navs, screenH, pb?.top]);
  // Register handles first, then publish the navs for edges (avoids React Flow error 008).
  useEffect(() => {
    updateInternals(id);
    const r = requestAnimationFrame(() => useLab.getState().setEdgeNavs(f.id, navs ?? []));
    return () => cancelAnimationFrame(r);
  }, [navHandles, navs, id, f.id, updateInternals]);

  const pinsKey = useLab((s) => sliceOf(s, f.id).pins);
  const pins = useMemo(() => JSON.parse(pinsKey) as { n: number; src: string; status: string }[], [pinsKey]);
  const working = pins.find((i) => i.status === "in_progress");
  const openCount = pins.length;
  const versionCount = useLab((s) => sliceOf(s, f.id).versions);
  const hoverSrc = useLab((s) => {
    if (!s.hoverItemId) return null;
    const it = s.items.find((i) => i.id === s.hoverItemId);
    return it && it.anchor.frameId === f.id ? it.anchor.src : null;
  });
  const selSrc = useLab((s) => (s.selection?.frameId === f.id ? s.selection.src : null));
  const isSelectedFrame = useLab((s) => s.selection?.frameId === f.id);

  const post = (m: ToFrame extends infer T ? (T extends ToFrame ? Omit<T, "uilab"> : never) : never) => ref.current?.contentWindow?.postMessage({ uilab: 1, ...m }, "*");
  useEffect(() => { if (ready) post({ type: "mode", mode }); }, [ready, mode]);
  useEffect(() => { if (ready) post({ type: "pins", pins }); }, [ready, pins]);
  useEffect(() => { if (ready) post({ type: "selected", src: selSrc }); }, [ready, selSrc]);
  useEffect(() => { if (ready) post({ type: "highlight", src: hoverSrc }); }, [ready, hoverSrc]);
  useEffect(() => { if (ready) post({ type: "learned", items: myLearned }); }, [ready, myLearned]);
  useEffect(() => { if (ready) post({ type: "device", insets: look === "home" ? DEVICE.safe : null }); }, [ready, look]);
  const routesKey = useLab((s) => pageRoutes(s.frames));
  const flow = useLab((s) => s.showFlows);
  const pin = useMemo(() => {
    const pages = JSON.parse(routesKey) as [string, ...string[]][];
    return {
      // Flow mode off: the frame is an ordinary browser, a tap navigates in place (PLAN #111).
      home: flow && f.kind === "page" ? f.route ?? null : null,
      routes: pages.filter(([id]) => id !== f.id).flatMap(([, ...r]) => r).filter((x) => x.startsWith("/") || x.startsWith("#")),
      names: pages.flatMap(([, ...r]) => r).filter(Boolean),
    };
  }, [routesKey, f.id, f.kind, f.route, flow]);
  useEffect(() => { if (ready) post({ type: "pin", ...pin }); }, [ready, pin]);
  // Once per load: the page's steps (pages.json), then whatever state a rebuild-reload kept.
  useEffect(() => { if (ready) post({ type: "steps", steps: f.steps ?? [] }); }, [ready]);
  // Reload in place (a «Reload» on an out-of-date frame, a finished task, a recording): the frame reloads itself and
  // restores its state; a frame that can't (no bridge answering) gets a fresh load instead.
  useEffect(() => {
    if (!softTick || !src) return;
    const asked = Date.now();
    setErrors([]); setNotes([]);
    post({ type: "reload" });
    const t = setTimeout(() => { if (lastReady.current < asked) useLab.getState().reloadFrame(f.id); }, 6000);
    return () => clearTimeout(t);
  }, [softTick]);

  // Out of date while it hasn't loaded or is broken: nothing of the user's to lose, reload it now.
  useEffect(() => { if (stale && (!loaded || errors.length)) useLab.getState().refresh([f.id]); }, [stale, loaded, errors.length]);

  useEffect(() => {
    const onMsg = (m: FromFrame) => {
      if (m.type === "ready") {
        lastReady.current = Date.now(); setReady((r) => r + 1); if (m.url) setHere(m.url);
        // A reloaded frame lost its previews: send the pending ones again.
        setTimeout(() => { for (const e of useLab.getState().edits) if (e.frameId === f.id) previewEdit(e); }, 300);
      }
      else if (m.type === "error") setErrors((e) => [...e, m.message]);
      else if (m.type === "restored") {
        if (!m.ok) setNotes((n) => [...n, m.what === "steps" ? `This page's step found nothing to click: ${m.missing}` : `The state you had open wasn't restored after the rebuild (nothing matches ${m.missing}). The page shows its first screen.`]);
      }
      else if (m.type === "current") {
        const mine = frameForRoute(m.key, useLab.getState().frames);
        if (f.kind === "page" && (!mine || (mine.copyOf ?? mine.id) !== (f.copyOf ?? f.id))) pageAlias(f.copyOf ?? f.id, m.key);
      }
      else if (m.type === "size") setContentH(m.h);
      else if (m.type === "device") setCover(m.cover);
      else if (m.type === "hover") {
        useLab.getState().setCanvasHover(m.src ? { frameId: f.id, src: m.src } : null);
      } else if (m.type === "select") {
        useLab.getState().select({ frameId: f.id, src: m.src, label: m.label, tag: m.tag, domPath: m.domPath, text: m.text, host: m.host, html: m.html, site: m.site,
          chain: [{ src: m.src, label: m.label, tag: m.tag, host: m.host, html: m.html, site: m.site }, ...(m.parents ?? [])], level: 0 });
      } else if (m.type === "inspected") {
        const s = useLab.getState();
        if (s.selection?.frameId === f.id && s.selection.src === m.src && m.info) s.setEditInfo({ frameId: f.id, src: m.src, info: m.info });
      } else if (m.type === "textEdit" || m.type === "moved") {
        // Done inside the frame (double-click text, drag): a pending edit of the selected element.
        const s = useLab.getState();
        // The frame describes the element with the edit: no race with a slower "inspected" answer.
        const info = m.info ?? (s.editInfo?.src === m.src ? s.editInfo.info : null);
        if (s.selection?.frameId === f.id && s.selection.src === m.src && info) {
          const key = `${f.id}|${m.src}|instance`;
          const cur = s.edits.find((e) => e.key === key) ?? { key, frameId: f.id, anchor: s.selection, scope: "instance" as const, levels: info.levels, className: info.className, all: info.all, changes: {} };
          s.putEdit(m.type === "textEdit" ? { ...cur, text: { from: cur.text?.from ?? m.from, to: m.to } } : { ...cur, move: { from: cur.move?.from ?? m.from, to: m.to, siblings: m.siblings } });
        }
      } else if (m.type === "resized") {
        // A size dragged by a handle (PLAN #89): snapped to the project's scale, previewed, pending.
        const s = useLab.getState();
        const info = m.info ?? (s.editInfo?.src === m.src ? s.editInfo.info : null);
        if (s.selection?.frameId === f.id && s.selection.src === m.src && info) {
          const key = `${f.id}|${m.src}|${s.editScope}`;
          const cur = s.edits.find((e) => e.key === key) ?? { key, frameId: f.id, anchor: s.selection, scope: s.editScope, levels: info.levels, className: info.className, all: info.all, changes: {} };
          const ch = sizeTo({ info, tokens: s.tokens, vars: s.frameVars[f.id] ?? [], changes: cur.changes }, m.w, m.h);
          s.putEdit({ ...cur, changes: { ...cur.changes, ...Object.fromEntries(ch.map((c) => [c.prop, c])) } });
        }
      } else if (m.type === "hit") {
        // Drawing: the element under an arrow's end.
        const [id, end] = String(m.id).split("|");
        if (m.src) useLab.getState().updateMark(f.id, id, { [end]: { src: m.src, label: m.label } });
      } else if (m.type === "selrect") {
        if (useLab.getState().selection?.frameId === f.id) useLab.getState().setSelRect(m.rect);
      } else if (m.type === "navs") {
        useLab.getState().setNavs(f.id, m.navs);
        // Nav targets without a page frame are screens the lab doesn't know yet (a tab added since): remembered, not framed.
        for (const n of m.navs) if (!frameForRoute(n.to, useLab.getState().frames)) foundPage(n.to, n.text, f);
      }
      else if (m.type === "navigate") {
        if (m.boot) {
          // The app canonicalised its URL on load: this page answers to that too.
          if (f.kind === "page" && f.route && !f.instances && !sameRoute(m.to, f.route) && !f.aliases?.some((a) => sameRoute(a, m.to))) pageAlias(f.copyOf ?? f.id, m.to);
          return;
        }
        // Play mode: follow the flow on the canvas, and learn it (persisted in .uilab/flows.json).
        setHere(m.to);
        const target = frameForRoute(m.to, useLab.getState().frames, f.variant);
        if (!target && f.kind === "page") foundPage(m.to, m.label?.match(/“(.+)”/)?.[1], f);
        if (target && target.id !== f.id) {
          if (m.src) {
            useLab.getState().flashFlow(`${f.id}|${m.src}|${target.route}`);
            const known = useLab.getState().learned.some((l) => l.from === f.id && l.src === m.src && l.to === target.route);
            if (!known && target.route) {
              const flow = { from: f.id, src: m.src, label: m.label, to: target.route };
              useLab.getState().setLearned([...useLab.getState().learned, flow]);
              postFlow(flow);
            }
          }
          if (useLab.getState().showFlows) useLab.getState().focusFrame(target.id);
        }
      } else if (m.type === "key") handleLabKey(m);
      else if (m.type === "wheel") {
        // Ctrl/pinch-zoom over a frame: zoom the canvas around the cursor.
        const el = ref.current!, r = el.getBoundingClientRect();
        const pane = el.closest(".react-flow")!.getBoundingClientRect();
        const vp = rf.getViewport();
        const px = r.left + m.x * vp.zoom - pane.left, py = r.top + m.y * vp.zoom - pane.top;
        const z = Math.min(2, Math.max(0.1, vp.zoom * Math.exp(-m.dy * 0.01)));
        rf.setViewport({ zoom: z, x: px - (px - vp.x) * (z / vp.zoom), y: py - (py - vp.y) * (z / vp.zoom) });
      }
    };
    // The pointer left the frame: clear its hover outline.
    const onLeave = () => {
      ref.current?.contentWindow?.postMessage({ uilab: 1, type: "leave" }, "*");
      useLab.getState().setCanvasHover(null);
    };
    return onFrame(f.id, () => ref.current?.contentWindow, onMsg, onLeave);
  }, [f.id, rf]);

  const [versionsOpen, setVersionsOpen] = useState(false);
  const Icon = KIND_ICON[f.kind];
  const away = f.kind === "page" && f.route && here && !sameRoute(here, f.instance ?? f.route);

  return (
    <div
      className="group/frame relative"
      style={{ width: outerW }}
      onPointerEnter={() => useLab.getState().setHoverFrame(f.id)}
      onPointerLeave={() => useLab.getState().setHoverFrame(null)}
    >
      {/* Flow endpoints on both sides: edges leave/enter on whichever side faces the other frame. */}
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} className="!size-2 !border-0 !opacity-0" style={{ top: 28 }} />
      <Handle type="target" position={Position.Right} id="inR" isConnectable={false} className="!size-2 !border-0 !opacity-0" style={{ top: 28 }} />
      {navHandles.map(([src, y]) => (
        <Fragment key={src}>
          <Handle type="source" position={Position.Right} id={`nav:${src}`} isConnectable={false} className="!size-1.5 !border-0 !opacity-0" style={{ top: y }} />
          <Handle type="source" position={Position.Left} id={`navL:${src}`} isConnectable={false} className="!size-1.5 !border-0 !opacity-0" style={{ top: y }} />
        </Fragment>
      ))}
      <ScreenSized width={outerW}>
      <div
        className="frame-handle flex h-7 cursor-grab items-center gap-1.5 overflow-hidden whitespace-nowrap text-[12px] text-muted active:cursor-grabbing"
        onDoubleClick={() => useLab.getState().focusFrame(f.id)}
      >
        <Icon size={14} className={`shrink-0 ${isSelectedFrame ? "text-accent" : ""}`} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
          <span className={`max-w-full shrink-0 truncate font-medium ${isSelectedFrame ? "text-foreground" : ""}`}>{f.name}</span>
          {f.route && <span className="min-w-0 truncate font-mono text-[11px] opacity-70">{f.route}</span>}
          <span className="hidden min-w-0 truncate font-mono text-[11px] opacity-40 group-hover/frame:inline">{screenW}×{screenH}{look ? ` · ${DEVICE.name}` : ""}</span>
        </span>
        {working && (
          <Chip size="sm" color="warning" variant="soft" className="shrink-0">
            <Spinner size="sm" color="warning" className="size-3" />
            <Chip.Label>#{working.n}</Chip.Label>
          </Chip>
        )}
        {openCount > 0 && !working && (
          <Chip size="sm" variant="soft" className="shrink-0"><Chip.Label>{openCount}</Chip.Label></Chip>
        )}
        {away && (
          <Tooltip delay={200}>
            <Button size="sm" variant="secondary" className="nodrag h-6 shrink-0 gap-1 px-2 text-[11px]" onPress={() => { setHere(null); useLab.getState().reloadFrame(f.id); }}>
              <Undo2 size={11} /> <span className="font-mono">{here}</span>
            </Button>
            <Tooltip.Content>Navigated away in Play mode — back to {f.instance ?? f.route}</Tooltip.Content>
          </Tooltip>
        )}
        {versionCount > 0 && (
          <Tooltip delay={300}>
            <Button size="sm" variant="ghost" aria-label="Versions" className="nodrag h-6 min-w-0 shrink-0 gap-1 px-1.5 text-[11px]" onPress={() => setVersionsOpen(true)}>
              <History size={12} /> {versionCount}
            </Button>
            <Tooltip.Content>Versions of this screen: every change the lab made, with screenshots</Tooltip.Content>
          </Tooltip>
        )}
        {errors.length > 0 && (
          <Tooltip delay={150}>
            <Tooltip.Trigger className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-danger/15 px-1.5 text-[11px] text-danger"><CircleAlert size={12} /> Error</Tooltip.Trigger>
            <Tooltip.Content className="max-w-80 whitespace-pre-wrap font-mono text-[11px]">{errors.join("\n\n")}</Tooltip.Content>
          </Tooltip>
        )}
        {notes.length > 0 && (
          <Tooltip delay={150}>
            <Tooltip.Trigger className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-warning/15 px-1.5 text-[11px] text-warning"><Undo2 size={12} /> {notes.some((n) => n.startsWith("This page's step")) ? "Step" : "State"} not restored</Tooltip.Trigger>
            <Tooltip.Content className="max-w-80 whitespace-pre-wrap text-[11px]">{notes.join("\n\n")}</Tooltip.Content>
          </Tooltip>
        )}
        {f.instances && <InstancePicker f={f} />}
        {f.group && f.kind === "page" && !f.copyOf && <GroupPicker f={f} />}
        {f.kind === "page" && f.origin !== "authored" && <LookPicker f={f} />}
        <Misses f={f} />
        {f.kind === "page" && f.dataMode === "fixtures" ? <VariantPicker f={f} /> : f.dataMode === "none" && (
          <Tooltip delay={300}>
            <Tooltip.Trigger className="grid size-6 shrink-0 place-items-center rounded-md"><CloudOff size={12} /></Tooltip.Trigger>
            <Tooltip.Content>No frame data configured: API calls fail (add "data" to .uilab/project.json)</Tooltip.Content>
          </Tooltip>
        )}
        <span className="hidden shrink-0 items-center group-hover/frame:flex">
        <Button isIconOnly size="sm" variant="ghost" aria-label="Reload frame" className="nodrag size-6 min-w-6 shrink-0" onPress={() => useLab.getState().reloadFrame(f.id)}>
          <RotateCw size={13} />
        </Button>
        </span>
      </div>
      </ScreenSized>
      {versionsOpen && <VersionsDialog frame={f} isOpen onClose={() => setVersionsOpen(false)} />}

      {(() => {
        const page = (
      <div
        className={pb ? "relative size-full overflow-hidden" : `relative overflow-hidden rounded-[22px] bg-black shadow-[0_20px_60px_-20px_rgba(0,0,0,.8)] ring-1 transition-shadow ${
          isSelectedFrame ? "ring-accent/70" : "ring-white/10"
        }`}
        style={pb ? undefined : { width: f.viewport.w, height: frameH }}
        ref={box}
      >
        {src && (
          <iframe
            key={tick}
            ref={ref}
            title={f.name}
            name={f.id}
            data-frame-id={f.id}
            src={src}
            onLoad={() => { setLoaded(true); release.current(); }}
            className={`block size-full border-0 ${mode !== "pan" ? "nodrag nowheel" : ""}`}
            style={{ pointerEvents: mode !== "pan" ? "auto" : "none" }}
          />
        )}
        {!url && f.instances && (
          <div className="absolute inset-0 grid place-items-center bg-surface px-6 text-center text-xs text-muted">
            No {f.route} page seen yet. Open one from another screen in Play mode, or add "instances" to this page in .uilab/pages.json.
          </div>
        )}
        {!loaded && url && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-surface">
            <div className="flex flex-col items-center gap-2 text-xs text-muted">
              <Spinner size="sm" />
              {src ? "Loading…" : "Waiting…"}
            </div>
          </div>
        )}
        {mode === "pan" && <div className="absolute inset-0 cursor-grab active:cursor-grabbing" />}
        {stale && loaded && (
          // Its code or data changed and it hasn't reloaded (PLAN #118): the user decides when, nothing reloads under them.
          <div className="nodrag absolute inset-x-0 bottom-0 flex items-center gap-2 border-t border-white/10 bg-black/85 px-3 py-2 text-[12px] text-white/80">
            <span className="min-w-0 flex-1 truncate">{stale === "code" ? "Code changed" : "Data changed"}</span>
            <Button size="sm" variant="secondary" className="h-6 px-2 text-[11px]" onPress={() => useLab.getState().refresh([f.id])}>Reload</Button>
          </div>
        )}
        <DrawLayer frameId={f.id} w={screenW} h={screenH} />
        {working && <div className="uilab-working-ring pointer-events-none absolute inset-x-0 top-0 h-[3px]" />}
      </div>
        );
        if (!look) return page;
        let host = "localhost";
        try { if (devUrl) host = new URL(devUrl).host; } catch { /* keep */ }
        return <PhoneFrame d={DEVICE} look={look} cover={cover} host={host} selected={isSelectedFrame}>{page}</PhoneFrame>;
      })()}
    </div>
  );
});

/** GETs this frame made that no fixture answers (PLAN M6): listed with a one-click record from the live backend. */
function Misses({ f }: { f: FrameDef }) {
  const live = useLab((s) => !!s.data?.live);
  const missKey = useLab((s) => JSON.stringify(s.data?.misses?.filter((m) => m.frame === f.id) ?? []));
  const misses = useMemo(() => JSON.parse(missKey) as Miss[], [missKey]);
  const [busy, setBusy] = useState<string | null>(null);
  if (!misses.length) return null;
  const label = (m: Miss) => `${m.method ? m.method + " " : ""}${m.path}${m.body ? " " + m.body : ""}`;
  const record = async (m: Miss) => {
    setBusy(label(m));
    try { expectDataReload(); useLab.getState().setData(await api.recordOne(m)); toast.success("Recorded", { description: `${label(m)} — frames reload with it.` }); }
    catch (e) { toast.danger("Can't record", { description: String((e as Error).message ?? e) }); }
    setBusy(null);
  };
  return (
    <Popover>
      <Button size="sm" variant="ghost" className="nodrag h-6 min-w-0 shrink-0 gap-1 px-1.5 text-[11px] text-warning" aria-label="Data not recorded">
        <DatabaseZap size={12} /> {misses.length} not recorded
      </Button>
      <Popover.Content placement="bottom end" className="w-96">
        <Popover.Dialog>
          <Popover.Heading className="text-sm font-semibold">No data for these requests</Popover.Heading>
          <p className="mt-1 text-[11px] text-muted">
            The frame asked for them and got 404, so it may look broken.{" "}
            {live ? "Record each from the live backend (reads only, nothing is written)." : `No live backend in .uilab/project.json: add a fixture under .uilab/fixtures/${misses[0].variant}/ or ask the agent to.`}
          </p>
          <ul className="mt-2 space-y-1">
            {misses.map((m) => (
              <li key={label(m) + m.variant} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={label(m)}>{label(m)}</span>
                {live && <Button size="sm" variant="secondary" className="h-6 px-2 text-[11px]" isPending={busy === label(m)} onPress={() => void record(m)}>Record</Button>}
              </li>
            ))}
          </ul>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** Frame header: which data variant this page runs on, + copies of the page with other variants (PLAN #25). */
function VariantPicker({ f }: { f: FrameDef }) {
  const data = useLab((s) => s.data);
  const variants = data?.variants ?? [];
  const isLiveData = f.variant === "live";
  const cur = isLiveData ? { name: "Live backend" } : variants.find((v) => v.id === f.variant);
  const fail = (e: unknown) => toast.danger("Canvas", { description: String((e as Error).message ?? e) });
  const onAction = async (k: React.Key) => {
    const key = String(k);
    try {
      if (key === "copy") {
        const { id, frames } = await api.copyFrame(f.id);
        // New copy goes to the end of the page row (positions are personal, in localStorage).
        const st = useLab.getState();
        const layoutKey = `uilab-layout:${st.projectKey}`;
        const saved = JSON.parse(localStorage.getItem(layoutKey) ?? "{}");
        let right = 0;
        for (const fr of frames.filter((x) => x.kind === "page" && x.id !== id)) {
          const p = saved[fr.id] ?? fr.position;
          if (Math.abs(p.y - (saved[f.id] ?? f.position).y) < 400) right = Math.max(right, p.x + fr.viewport.w);
        }
        saved[id] = { x: right + 170, y: (saved[f.id] ?? f.position).y };
        localStorage.setItem(layoutKey, JSON.stringify(saved));
        st.setFrames(frames);
        requestAnimationFrame(() => st.focusFrame(id));
      } else if (key === "remove") useLab.getState().setFrames(await api.removeCopy(f.id));
      else if (key.startsWith("v:")) useLab.getState().setFrames(await api.setVariant(f.id, key.slice(2)));
    } catch (e) { fail(e); }
  };
  return (
    <Dropdown>
      <Button size="sm" variant="ghost" className="nodrag h-6 min-w-0 shrink gap-1 px-1.5 text-[11px]" aria-label="Data variant">
        {isLiveData ? <Radio size={11} className="shrink-0 text-success" /> : <Database size={11} className="shrink-0" />}
        <span className="truncate">{cur?.name ?? f.variant ?? "—"}</span>
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-56">
        <Dropdown.Menu aria-label="Data variant" onAction={onAction}>
          <Dropdown.Section>
            <Header className="px-2 pb-1 text-[11px] text-muted">Data</Header>
            {variants.map((v) => (
              <Dropdown.Item key={v.id} id={`v:${v.id}`} textValue={v.name}>
                <div className="flex min-w-0 flex-col">
                  <Label className={v.id === f.variant ? "font-semibold" : ""}>{v.id === f.variant ? "✓ " : ""}{v.name}</Label>
                  {v.description && <span className="truncate text-[11px] text-muted">{v.description}</span>}
                </div>
              </Dropdown.Item>
            ))}
            {data?.live ? (
              <Dropdown.Item id="v:live" textValue="Live backend">
                <div className="flex min-w-0 flex-col">
                  <Label className={isLiveData ? "font-semibold" : ""}>{isLiveData ? "✓ " : ""}Live backend</Label>
                  <span className="truncate text-[11px] text-muted">Fresh GETs, nothing saved; writes stay in the lab</span>
                </div>
              </Dropdown.Item>
            ) : null}
            {!variants.length && <Dropdown.Item id="none" textValue="none" isDisabled><Label className="text-muted">Nothing recorded yet — Project menu › Re-record from live</Label></Dropdown.Item>}
          </Dropdown.Section>
          <Separator />
          <Dropdown.Section>
            <Dropdown.Item id="copy" textValue="Add copy"><CopyPlus size={13} /><Label>Add a copy of this page</Label></Dropdown.Item>
            {f.copyOf ? <Dropdown.Item id="remove" textValue="Remove copy" variant="danger"><Trash2 size={13} /><Label>Remove this copy</Label></Dropdown.Item> : null}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The page's group (PLAN #75): shown in «All», and the way to move the screen to another group. */
function GroupPicker({ f }: { f: FrameDef }) {
  const groups = useLab((s) => s.groups);
  const all = useLab((s) => s.focus === "all");
  const targets = groups.filter((g) => g.id !== f.group && g.id !== SHARED);
  if (!targets.length) return null;
  const move = async (k: React.Key) => {
    try { useLab.getState().setFrames(await api.moveToGroup(f.id, String(k))); toast.success("Moved", { description: `${f.name} → ${groups.find((g) => g.id === k)?.name}` }); }
    catch (e) { toast.danger("Groups", { description: String((e as Error).message ?? e) }); }
  };
  return (
    <Dropdown>
      <Button size="sm" variant="ghost" aria-label="Group" className={`nodrag h-6 min-w-0 shrink gap-1 px-1.5 text-[11px] ${all ? "" : "hidden group-hover/frame:flex"}`}>
        <FolderInput size={11} className="shrink-0" />
        {all && <span className="max-w-28 truncate">{groups.find((g) => g.id === f.group)?.name ?? f.group}</span>}
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-48">
        <Dropdown.Menu aria-label="Move to group" onAction={(k) => void move(k)}>
          <Dropdown.Section>
            <Header className="px-2 pb-1 text-[11px] text-muted">Move this screen to</Header>
            {targets.map((g) => <Dropdown.Item key={g.id} id={g.id} textValue={g.name}><Label>{g.name}</Label></Dropdown.Item>)}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The frame's own phone view (PLAN #139): follow the canvas switch, or pick a look for this screen only. */
function LookPicker({ f }: { f: FrameDef }) {
  const own = useLab((s) => s.frameLook[`${s.projectKey}:${f.id}`] ?? null);
  const canvas = useLab((s) => (s.phoneOn ? s.phoneLook : "own"));
  const name = { safari: "Phone · Safari", home: "Phone · Home Screen", own: `Own size ${f.viewport.w}×${f.viewport.h}` };
  const items: [string, string][] = [["follow", `Follow the canvas (${name[canvas]})`], ["safari", name.safari], ["home", name.home], ["own", name.own]];
  const cur = own ?? "follow";
  return (
    <Dropdown>
      <Button isIconOnly size="sm" variant="ghost" aria-label="Phone view of this screen" className={`nodrag size-6 min-w-6 shrink-0 ${own ? "text-accent" : "hidden group-hover/frame:flex"}`}>
        <Smartphone size={12} />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-60">
        <Dropdown.Menu aria-label="Phone view of this screen" onAction={(k) => useLab.getState().setFrameLook(f.id, k === "follow" ? null : (String(k) as FrameLook))}>
          <Dropdown.Section>
            <Header className="px-2 pb-1 text-[11px] text-muted">This screen</Header>
            {items.map(([id, label]) => <Dropdown.Item key={id} id={id} textValue={label}><Label className={id === cur ? "font-semibold" : ""}>{id === cur ? "✓ " : ""}{label}</Label></Dropdown.Item>)}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Route template frame (PLAN #79): which of its instances it shows. */
function InstancePicker({ f }: { f: FrameDef }) {
  const list = f.instances ?? [];
  if (!list.length) return null;
  const pick = async (k: React.Key) => {
    try { useLab.getState().setFrames(await api.setInstance(f.id, String(k))); }
    catch (e) { toast.danger("Canvas", { description: String((e as Error).message ?? e) }); }
  };
  return (
    <Dropdown>
      <Button size="sm" variant="ghost" className="nodrag h-6 min-w-0 shrink gap-1 px-1.5 text-[11px]" aria-label="Which one">
        <Layers size={11} className="shrink-0" />
        <span className="max-w-40 truncate font-mono">{(f.instance ?? list[0]).split("/").pop()}</span>
        <span className="opacity-60">{list.length}</span>
      </Button>
      <Dropdown.Popover placement="bottom end" className="max-h-96 min-w-56 overflow-y-auto">
        <Dropdown.Menu aria-label="Instance" onAction={(k) => void pick(k)}>
          {list.map((r) => (
            <Dropdown.Item key={r} id={r} textValue={r}><Label className={`font-mono text-[12px] ${r === f.instance ? "font-semibold" : ""}`}>{r === f.instance ? "✓ " : ""}{r}</Label></Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Keeps frame chrome at a constant on-screen size while the canvas zooms out (Figma-style). Pure CSS: the canvas
 *  writes the zoom into `--zoom` (Canvas.tsx), so zooming re-renders nothing. */
function ScreenSized({ width, children }: { width: number; children: React.ReactNode }) {
  return (
    <div className="absolute bottom-full left-0 pb-1.5" style={{ width: `calc(${width}px * min(1, var(--zoom, 1)))`, transform: "scale(max(1, calc(1 / var(--zoom, 1))))", transformOrigin: "left bottom" }}>
      {children}
    </div>
  );
}
