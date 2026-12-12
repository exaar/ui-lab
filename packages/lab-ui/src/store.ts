import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AgentPick, AgentsState, Anchor, AppState, CanvasMode, DataState, DrawingPayload, DrawTool, ElementInfo, FrameDef, GroupInfo, LearnedFlow, MapState, Mark, PendingEdit, QueueItem, QueueState, QueueStatus, RunnerState, Session, ShipState, Tokens } from "./types";
import { postToFrame, queueCall } from "./session";
import { toast } from "@heroui/react";
import type { NavMsg, RectMsg } from "@uilab/bridge/protocol";
import type { FrameLook, PhoneLook } from "./devices";

export type QueueFilter = "open" | "done" | "all";

interface LabState {
  session: Session | null;
  frames: FrameDef[];
  learned: LearnedFlow[];
  /** Open project (keys the personal frame layout in localStorage). */
  projectKey: string | null;
  setSession(s: Session): void;
  setFrames(f: FrameDef[]): void;
  setLearned(f: LearnedFlow[]): void;
  /** Groups of a big project (PLAN #74–87); empty = no group UI (#84). */
  groups: GroupInfo[];
  /** Group in focus, or "all" (#77, #86). The lab server remembers the last one. */
  focus: string | null;
  setGroups(groups: GroupInfo[], focus?: string | null): void;
  /** Switch the group in focus (the server remembers it as the last used). */
  setFocus(group: string, fromServer?: boolean): void;
  /** Frame data: variants, recording state (PLAN #22–25). */
  data: DataState | null;
  /** Server push: frames whose data changed reload (after a recording or a record the user asked for) or are marked
   *  out of date (a fixture file changed). */
  setData(d: DataState): void;
  /** Ship to live: the project's ship command, as watched by the lab server. */
  ship: ShipState | null;
  setShip(s: ShipState): void;
  /** Agent runner on the lab server (live mode). */
  runner: RunnerState | null;
  /** Agents found on this machine. */
  agents: AgentsState | null;
  setAgents(a: AgentsState): void;
  /** Agent + model for the next Send and project tasks (PLAN #59), remembered. */
  pick: AgentPick;
  setPick(p: AgentPick): void;
  /** How far the lab's map is behind the code (rescan hint). */
  map: MapState | null;
  /** The project's own process (any web project); null when its adapter runs a dev server with HMR. */
  app: AppState | null;
  setApp(a: AppState | null): void;
  /** false: the project isn't a git repository yet («Init git», PLAN #68). */
  git: boolean | undefined;
  /** The project rebuilt (no HMR, PLAN #70): every frame is out of date (#118). */
  rebuilt(): void;
  /** Frames whose code or data changed under them and that haven't reloaded yet (PLAN #118): they show
   *  «Code changed · Reload». `during`: the agent task that was running when it happened — its frames reload by
   *  themselves when that task ends. */
  stale: Record<string, { reason: "code" | "data"; during: string | null }>;
  markStale(ids: string[], reason: "code" | "data"): void;
  /** Reload frames in place: the bridge reloads the page and restores its state (#73); a frame that doesn't answer
   *  within a few seconds gets a fresh load. */
  refresh(ids: string[]): void;
  /** Bumped per frame by `refresh`. */
  softTick: Record<string, number>;
  setQueue(q: QueueState): void;
  // ── Visual editor (PLAN #48–53)
  /** The selected element as its frame describes it (Edit mode). */
  editInfo: { frameId: string; src: string; info: ElementInfo } | null;
  setEditInfo(x: LabState["editInfo"]): void;
  /** CSS custom properties each frame's page defines (tokens of projects without Tailwind). */
  frameVars: Record<string, NonNullable<ElementInfo["vars"]>>;
  tokens: Tokens | null;
  setTokens(t: Tokens | null): void;
  editScope: "instance" | "all";
  setEditScope(s: "instance" | "all"): void;
  /** Edits not applied yet, previewed live in their frames. */
  edits: PendingEdit[];
  /** Replace the edit with this key (an empty one is dropped) and re-preview it. */
  putEdit(e: PendingEdit): void;
  discardEdits(): void;
  /** Edits before each change, for Ctrl+Z (PLAN #104). */
  editUndo: PendingEdit[][];
  /** Step back the last pending edit; false when there's nothing to undo. */
  undoEdit(): boolean;
  /** «Apply» (PLAN #94, #103, #105): one queue item with every pending edit. With a comment (and/or a drawing) the item
   *  carries it too and waits in the queue unless `send`; edits alone are applied at once. */
  applyEdits(o?: { text?: string; send?: boolean; drawing?: DrawingPayload }): Promise<QueueItem | null>;
  /** «Details (CSS)»: the property panel on the right (PLAN #91, #101). */
  detailsOpen: boolean;
  setDetailsOpen(v: boolean): void;
  // ── Drawing (PLAN #93, #98, #99): a toggle inside Comment/Edit mode
  drawing: boolean;
  setDrawing(v: boolean): void;
  drawTool: DrawTool;
  setDrawTool(t: DrawTool): void;
  /** Marks per frame (frame document px). */
  marks: Record<string, Mark[]>;
  addMark(frameId: string, m: Mark): void;
  updateMark(frameId: string, id: string, p: Partial<Mark>): void;
  undoMark(): void;
  clearMarks(frameId?: string): void;
  /** Frame last drawn on (the card offers to send that drawing). */
  drawFrame: string | null;
  /** Applied batches still running: their previews stay until the real change lands. */
  applied: { itemId: string; frames: string[] }[];
  answer(id: string, text: string): void;
  stop(id: string): void;
  retryRunner(): void;
  items: QueueItem[];
  mode: CanvasMode;
  /** Space held → temporary pan. */
  spacePan: boolean;
  selection: Anchor | null;
  /** Queue item hovered in the panel → highlighted in its frame. */
  hoverItemId: string | null;
  checked: string[];
  filter: QueueFilter;
  /** Bumped per frame to load it from scratch (the header's reload, back from «Navigated away»). */
  reloadTick: Record<string, number>;
  focusFrameId: string | null;
  focusNonce: number;
  /** Selected element's rect inside its frame (frame px), for the floating inspector. */
  selRect: RectMsg | null;
  /** Navigation sources each frame reported → drawn as flow edges. */
  navs: Record<string, NavMsg[]>;
  /** Navs whose handles React Flow has registered — edges are only built from these. */
  edgeNavs: Record<string, NavMsg[]>;
  setEdgeNavs(frameId: string, navs: NavMsg[]): void;
  /** Element under the pointer in inspect mode (lights up its flow). */
  canvasHover: { frameId: string; src: string } | null;
  /** Flow edge that just fired in Play mode. */
  flowFlash: string | null;
  showFlows: boolean;
  /** Phone view (PLAN #139): the canvas switch, the look it uses, and frames that chose their own. */
  phoneOn: boolean;
  phoneLook: PhoneLook;
  /** `${projectKey}:${frameId}` → the frame's own choice. */
  frameLook: Record<string, FrameLook>;
  setPhone(on: boolean, look?: PhoneLook): void;
  setFrameLook(frameId: string, look: FrameLook | null): void;
  queueOpen: boolean;
  hoverFrameId: string | null;
  setHoverFrame(id: string | null): void;

  setMode(m: CanvasMode): void;
  setSpacePan(v: boolean): void;
  select(a: Anchor | null): void;
  setHoverItem(id: string | null): void;
  toggleChecked(id: string): void;
  setFilter(f: QueueFilter): void;
  focusFrame(id: string): void;
  reloadFrame(id: string): void;
  setSelRect(r: RectMsg | null): void;
  setNavs(frameId: string, navs: NavMsg[]): void;
  setCanvasHover(h: { frameId: string; src: string } | null): void;
  flashFlow(edgeId: string): void;
  setShowFlows(v: boolean): void;
  setQueueOpen(v: boolean): void;

  /** No anchor = a general comment: about `group` when given (#83), else the whole project (PLAN #47). */
  addComment(anchor: Anchor | null, text: string, send?: boolean, group?: string, drawing?: DrawingPayload): Promise<QueueItem>;
  editText(id: string, text: string): void;
  remove(id: string): void;
  send(ids: string[]): void;
  unsend(id: string): void;
  accept(id: string): void;
  reopen(id: string, note?: string): void;
  revert(id: string): void;
  clearQueue(): void;
}

export const SENDABLE: QueueStatus[] = ["draft", "reopened", "failed"];

/** The last queue state taken, as sent: an identical one is skipped. */
let lastQueue = "";
const queueKey = (q: Pick<QueueState, "items" | "runner" | "map" | "git">) => JSON.stringify([q.items, q.runner, q.map ?? null, q.git ?? null]);
/** When the user last asked for new frame data (Record): the fixture changes that follow reload at once. */
let userDataAt = 0;
export const expectDataReload = () => { userDataAt = Date.now(); };

/** Run a queue call on the lab server and take its answer as the new queue state. */
const remote = (p: string, body?: unknown, method?: string) =>
  queueCall(p, body, method).then((q) => { if (q?.items) useLab.getState().setQueue(q); return q; })
    .catch((e) => { toast.danger("Queue", { description: String(e?.message ?? e) }); throw e; });

export const useLab = create<LabState>()(
  persist(
    (set, get) => ({
      session: null,
      frames: [],
      learned: [],
      projectKey: null,
      setSession: (session) => {
        const key = session.project.root;
        lastQueue = queueKey(session.queue);
        set({
          session,
          data: session.data ?? null,
          frames: session.frames,
          groups: session.groups ?? [],
          focus: session.focus ?? null,
          projectKey: key,
          ...(get().projectKey !== key ? { checked: [] } : {}),
          items: session.queue.items, runner: session.queue.runner, map: session.queue.map ?? null, git: session.queue.git,
          ship: session.ship ?? null, agents: session.agents ?? null, app: session.app ?? null,
        });
      },
      // The server always sends the whole list: keep the old object of every frame that didn't change, so only
      // changed frames re-render (and nothing does when nothing changed).
      setFrames: (frames) => {
        const prev = new Map(get().frames.map((f) => [f.id, f]));
        let same = frames.length === prev.size;
        const next = frames.map((f) => {
          const old = prev.get(f.id);
          if (old && JSON.stringify(old) === JSON.stringify(f)) return old;
          same = false;
          return f;
        });
        if (!same || next.some((f, i) => f !== get().frames[i])) set({ frames: next });
      },
      groups: [],
      focus: null,
      setGroups: (groups, focus) => {
        const s = get(), f = focus !== undefined ? focus : s.focus;
        if (f === s.focus && JSON.stringify(groups) === JSON.stringify(s.groups)) return;
        set({ groups, focus: f });
      },
      setFocus: (focus, fromServer) => {
        if (get().focus === focus) return;
        set({ focus, selection: null, selRect: null });
        if (!fromServer) void fetch("/api/focus", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ group: focus }) }).catch(() => {});
      },
      setLearned: (learned) => set({ learned }),
      data: null,
      ship: null,
      setShip: (ship) => set({ ship }),
      runner: null,
      agents: null,
      setAgents: (agents) => set({ agents }),
      pick: {},
      setPick: (pick) => set({ pick }),
      map: null,
      app: null,
      setApp: (app) => set({ app }),
      git: undefined,
      rebuilt: () => get().markStale(get().frames.map((f) => f.id), "code"),
      stale: {},
      markStale: (ids, reason) => {
        if (!ids.length) return;
        const during = get().items.find((i) => i.status === "in_progress")?.id ?? null;
        set((s) => {
          const stale = { ...s.stale };
          // An earlier "code" wins over "data" (a code change says more); `during` follows the latest change.
          for (const id of ids) stale[id] = { reason: stale[id]?.reason === "code" ? "code" : reason, during };
          return { stale };
        });
      },
      softTick: {},
      refresh: (ids) => {
        if (!ids.length) return;
        set((s) => {
          const stale = { ...s.stale }, softTick = { ...s.softTick };
          for (const id of ids) { delete stale[id]; softTick[id] = (softTick[id] ?? 0) + 1; }
          return { stale, softTick };
        });
      },
      setQueue: (q) => {
        // The same queue again (a log-less event, a reconnect): nothing to re-render.
        const { items, runner, map, git } = q;
        const json = queueKey(q);
        if (json === lastQueue) return;
        lastQueue = json;
        const wasRunning = get().items.filter((i) => i.status === "in_progress").map((i) => i.id);
        set((s) => ({ items, runner, map: map ?? s.map, git: git ?? s.git, checked: s.checked.filter((id) => items.some((i) => i.id === id)) }));
        // A task ended: the frames that went out of date while it ran reload by themselves (PLAN #118).
        const ended = wasRunning.filter((id) => items.find((i) => i.id === id)?.status !== "in_progress");
        if (ended.length) get().refresh(Object.entries(get().stale).filter(([, v]) => v.during && ended.includes(v.during)).map(([k]) => k));
        // An applied batch finished (or stopped): drop its previews, the frame shows the real code now.
        const { applied } = get();
        const over = applied.filter((a) => { const it = items.find((i) => i.id === a.itemId); return !it || !["draft", "sent", "in_progress"].includes(it.status); });
        if (over.length) {
          for (const a of over) {
            const st = items.find((i) => i.id === a.itemId)?.status;
            for (const f of a.frames) postToFrame(f, { type: "unpreview", done: st === "done" || st === "accepted" });
          }
          set({ applied: applied.filter((a) => !over.includes(a)) });
          // Pending edits on those frames were previewed too: put them back.
          for (const e of get().edits) previewEdit(e);
        }
      },
      editInfo: null,
      setEditInfo: (editInfo) => {
        if (editInfo?.info?.vars) set((s) => ({ frameVars: { ...s.frameVars, [editInfo.frameId]: editInfo.info.vars! } }));
        set({ editInfo });
      },
      frameVars: {},
      tokens: null,
      setTokens: (tokens) => set({ tokens }),
      editScope: "instance",
      setEditScope: (editScope) => set({ editScope }),
      edits: [],
      editUndo: [],
      putEdit: (e) => {
        const empty = !Object.keys(e.changes).length && !e.text && !Object.keys(e.props ?? {}).length && !e.move && !e.remove;
        set((s) => ({ editUndo: [...s.editUndo, s.edits].slice(-60), edits: [...s.edits.filter((x) => x.key !== e.key), ...(empty ? [] : [e])] }));
        previewEdit(e);
      },
      undoEdit: () => {
        const { editUndo, edits } = get();
        if (!editUndo.length) return false;
        const prev = editUndo[editUndo.length - 1];
        for (const e of edits) clearPreview(e, !prev.some((p) => p.key === e.key && p.move));
        set({ edits: prev, editUndo: editUndo.slice(0, -1) });
        for (const e of prev) previewEdit(e);
        return true;
      },
      discardEdits: () => {
        for (const f of new Set(get().edits.map((e) => e.frameId))) postToFrame(f, { type: "unpreview" });
        set({ edits: [], editUndo: [] });
      },
      detailsOpen: false,
      setDetailsOpen: (detailsOpen) => set({ detailsOpen }),
      drawing: false,
      setDrawing: (drawing) => set((s) => ({ drawing, mode: drawing ? "inspect" : s.mode })),
      drawTool: "arrow",
      setDrawTool: (drawTool) => set({ drawTool }),
      marks: {},
      drawFrame: null,
      addMark: (frameId, m) => set((s) => ({ marks: { ...s.marks, [frameId]: [...(s.marks[frameId] ?? []), m] }, drawFrame: frameId })),
      updateMark: (frameId, id, p) => set((s) => ({ marks: { ...s.marks, [frameId]: (s.marks[frameId] ?? []).map((m) => (m.id === id ? { ...m, ...p } : m)) } })),
      undoMark: () => { const f = get().drawFrame; if (f) set((s) => ({ marks: { ...s.marks, [f]: (s.marks[f] ?? []).slice(0, -1) } })); },
      clearMarks: (frameId) => set((s) => (frameId ? { marks: { ...s.marks, [frameId]: [] } } : { marks: {}, drawFrame: null })),
      applyEdits: async (o) => {
        const edits = get().edits;
        if (!edits.length) return null;
        const specs = edits.map((e) => ({
          anchor: e.anchor, scope: e.scope, levels: e.levels, className: e.className, changes: Object.values(e.changes), text: e.text, move: e.move, remove: e.remove || undefined,
          props: e.props ? Object.entries(e.props).map(([name, p]) => ({ name, from: p.from, to: p.to })) : undefined,
        }));
        const it = (await queueCall("/edits", { edits: specs, text: o?.text, send: o?.text ? !!o.send : true, drawing: o?.drawing, ...pickNow() })) as QueueItem;
        if (o?.drawing) get().clearMarks(o.drawing.frameId);
        // A preview move would fight the re-render: put the element back now; styles and text stay until it's done.
        for (const e of edits) if (e.move) postToFrame(e.frameId, { type: "unpreview", key: `${e.anchor.src}|move` });
        set((s) => ({ edits: [], editUndo: [], applied: [...s.applied, { itemId: it.id, frames: [...new Set(edits.map((e) => e.frameId))] }] }));
        void remote("", undefined, "GET");
        return it;
      },
      applied: [],
      answer: (id, text) => { void remote(`/${id}/answer`, { answer: text }); },
      stop: (id) => { void remote(`/${id}/stop`, {}); },
      retryRunner: () => { void remote("/retry", {}); },
      setData: ({ changed, reload, ...data }) => {
        const s = get();
        const ext = new Map(data.variants.map((v) => [v.id, v.extends]));
        // A frame depends on its variant and everything that variant extends (down to the recording).
        const dependsOn = (v: string | undefined, c: string) => {
          for (let cur = v, i = 0; cur && i < 8; cur = ext.get(cur), i++) if (cur === c) return true;
          return false;
        };
        const hit = s.frames.filter((f) => f.dataMode === "fixtures" && (reload || changed?.some((c) => dependsOn(f.variant ?? data.default, c)))).map((f) => f.id);
        // The same data state again: keep the old object, nothing that reads it re-renders.
        if (JSON.stringify(data) !== JSON.stringify(s.data)) set({ data });
        // A recording the user started: its frames reload now. A fixture file changed under them: out of date (#118).
        if (reload || Date.now() - userDataAt < 5000) s.refresh(hit);
        else s.markStale(hit, "data");
      },
      items: [],
      // The lab opens in Navigate (PLAN #104).
      mode: "pan",
      spacePan: false,
      selection: null,
      hoverItemId: null,
      checked: [],
      filter: "open",
      reloadTick: {},
      focusFrameId: null,
      focusNonce: 0,
      selRect: null,
      navs: {},
      edgeNavs: {},
      setEdgeNavs: (frameId, navs) => set((s) => ({ edgeNavs: { ...s.edgeNavs, [frameId]: navs } })),
      canvasHover: null,
      flowFlash: null,
      showFlows: false,
      phoneOn: false,
      phoneLook: "safari",
      frameLook: {},
      setPhone: (phoneOn, look) => set((s) => ({ phoneOn, phoneLook: look ?? s.phoneLook })),
      setFrameLook: (frameId, look) => set((s) => {
        const frameLook = { ...s.frameLook };
        const k = `${s.projectKey}:${frameId}`;
        if (look) frameLook[k] = look; else delete frameLook[k];
        return { frameLook };
      }),
      queueOpen: false,
      hoverFrameId: null,
      setHoverFrame: (hoverFrameId) => { if (get().hoverFrameId !== hoverFrameId) set({ hoverFrameId }); },

      setSelRect: (selRect) => set({ selRect }),
      setNavs: (frameId, navs) => set((s) => ({ navs: { ...s.navs, [frameId]: navs } })),
      setCanvasHover: (canvasHover) => {
        const c = get().canvasHover;
        if (c?.frameId !== canvasHover?.frameId || c?.src !== canvasHover?.src) set({ canvasHover });
      },
      flashFlow: (flowFlash) => {
        set({ flowFlash });
        setTimeout(() => { if (get().flowFlash === flowFlash) set({ flowFlash: null }); }, 1600);
      },
      setShowFlows: (showFlows) => set({ showFlows }),
      setQueueOpen: (queueOpen) => set({ queueOpen }),

      setMode: (mode) => set((s) => ({ mode, drawing: mode === "inspect" ? s.drawing : false })),
      setSpacePan: (spacePan) => set({ spacePan }),
      select: (selection) => set({ selection, selRect: selection ? get().selRect : null }),
      setHoverItem: (hoverItemId) => set({ hoverItemId }),
      toggleChecked: (id) =>
        set((s) => ({ checked: s.checked.includes(id) ? s.checked.filter((x) => x !== id) : [...s.checked, id] })),
      setFilter: (filter) => set({ filter }),
      focusFrame: (id) => set((s) => ({ focusFrameId: id, focusNonce: s.focusNonce + 1 })),
      reloadFrame: (id) => set((s) => ({ reloadTick: { ...s.reloadTick, [id]: (s.reloadTick[id] ?? 0) + 1 } })),

      addComment: async (anchor, text, sendNow, group, drawing) => {
        const a = anchor ? { ...anchor, chain: anchor.chain?.slice(0, 8) } : undefined;
        const it = await queueCall("", { anchor: a, text, send: sendNow, group, drawing, ...pickNow() });
        if (drawing) get().clearMarks(drawing.frameId);
        void remote("", undefined, "GET");
        return it as QueueItem;
      },
      editText: (id, text) => { void remote(`/${id}`, { text }, "PATCH"); },
      remove: (id) => { void remote(`/${id}`, undefined, "DELETE"); },
      send: (ids) => { set((s) => ({ checked: s.checked.filter((x) => !ids.includes(x)) })); void remote("/send", { ids, ...pickNow() }); },
      unsend: (id) => { void remote(`/${id}/unsend`, {}); },
      accept: (id) => { void remote(`/${id}/accept`, {}); },
      reopen: (id, note) => { void remote(`/${id}/reopen`, { note }); },
      revert: (id) => { void remote(`/${id}/revert`, {}).then(() => toast.success("Reverted", { description: "A revert commit undid the checkpoint." })).catch(() => {}); },
      clearQueue: () => { void remote("/clear", {}); },
    }),
    {
      name: "uilab-m1",
      // v1: Flow mode (showFlows) is off by default (PLAN #111); an older saved "on" doesn't carry over.
      version: 1,
      migrate: (old: any, v) => (v < 1 ? { ...old, showFlows: false } : old),
      // The queue lives on the lab server (.uilab/queue.json); only UI preferences persist here.
      partialize: (s) => ({ projectKey: s.projectKey, filter: s.filter, showFlows: s.showFlows, phoneOn: s.phoneOn, phoneLook: s.phoneLook, frameLook: s.frameLook, queueOpen: s.queueOpen, pick: s.pick, editScope: s.editScope }),
    },
  ),
);

/** Send an edit's live preview to its frame: all style changes under one key, the text under another, removal apart. */
export function previewEdit(e: PendingEdit) {
  const css = Object.assign({}, ...Object.values(e.changes).map((c) => c.css));
  const all = e.scope === "all" ? e.all : null;
  postToFrame(e.frameId, { type: "preview", key: `${e.anchor.src}|${e.scope}|style`, src: e.anchor.src, all, css });
  if (e.text) postToFrame(e.frameId, { type: "preview", key: `${e.anchor.src}|text`, src: e.anchor.src, text: e.text.to });
  else postToFrame(e.frameId, { type: "unpreview", key: `${e.anchor.src}|text` });
  if (e.remove) postToFrame(e.frameId, { type: "preview", key: `${e.anchor.src}|${e.scope}|remove`, src: e.anchor.src, all, css: { display: "none" } });
  else postToFrame(e.frameId, { type: "unpreview", key: `${e.anchor.src}|${e.scope}|remove` });
}
/** Drop an edit's previews (Undo); a drag stays unless `move` (the previous state didn't have it). */
function clearPreview(e: PendingEdit, move: boolean) {
  for (const k of [`${e.anchor.src}|${e.scope}|style`, `${e.anchor.src}|text`, `${e.anchor.src}|${e.scope}|remove`]) postToFrame(e.frameId, { type: "unpreview", key: k });
  if (move && e.move) postToFrame(e.frameId, { type: "unpreview", key: `${e.anchor.src}|move` });
}

/** The remembered pick, if that agent is on this machine; otherwise the lab's preferred agent (and its default model). */
export function pickNow(): AgentPick {
  const { pick, agents } = useLab.getState();
  return pick.agent && agents?.list.some((a) => a.id === pick.agent && a.ok) ? pick : {};
}

/** Frame lookup outside React (falls back to a stub so stale queue items never crash the UI). */
export function getFrame(id: string): FrameDef {
  return (
    useLab.getState().frames.find((f) => f.id === id) ?? {
      id, kind: "page", name: id, file: "", url: "", viewport: { w: 390, h: 844 }, position: { x: 0, y: 0 }, origin: "discovered", dataMode: "none",
    }
  );
}


/** A frame's phone look (PLAN #139): its own choice, else the canvas switch. Pages only: component sheets keep their size. */
export function lookOf(s: Pick<LabState, "phoneOn" | "phoneLook" | "frameLook" | "projectKey">, f: FrameDef): PhoneLook | null {
  if (f.kind !== "page" || f.origin === "authored") return null;
  const own = s.frameLook[`${s.projectKey}:${f.id}`];
  const look = own ?? (s.phoneOn ? s.phoneLook : "own");
  return look === "own" ? null : look;
}
