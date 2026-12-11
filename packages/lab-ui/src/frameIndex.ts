// What each frame shows of the shared lab state (its queue pins, versions count, learned flows, the app's routes),
// computed once per state change for all frames instead of once per frame. FrameNode subscribes to its own slice
// as a string, so a queue or frames update re-renders only the frames whose slice actually changed (PLAN #114).
import type { FrameDef, LearnedFlow, QueueItem } from "./types";
import { versionsOf } from "./components/VersionsDialog";

export interface FrameSlice {
  /** Open (not accepted) items anchored here: number, element, status. JSON, compared as a string. */
  pins: string;
  versions: number;
  /** Flows learned from this frame (Play mode), JSON. */
  learned: string;
}

const EMPTY: FrameSlice = { pins: "[]", versions: 0, learned: "[]" };
let last: { items: QueueItem[]; frames: FrameDef[]; learned: LearnedFlow[]; out: Map<string, FrameSlice> } | null = null;

export function frameSlices(items: QueueItem[], frames: FrameDef[], learned: LearnedFlow[]): Map<string, FrameSlice> {
  if (last && last.items === items && last.frames === frames && last.learned === learned) return last.out;
  const pins = new Map<string, { n: number; src: string; status: string }[]>();
  for (const i of items) {
    if (i.status === "accepted") continue;
    const l = pins.get(i.anchor.frameId) ?? [];
    l.push({ n: i.n, src: i.anchor.src, status: i.status });
    pins.set(i.anchor.frameId, l);
  }
  const flows = new Map<string, { src: string; to: string }[]>();
  for (const l of learned) (flows.get(l.from) ?? flows.set(l.from, []).get(l.from)!).push({ src: l.src, to: l.to });
  const out = new Map<string, FrameSlice>();
  for (const f of frames) {
    out.set(f.id, {
      pins: JSON.stringify(pins.get(f.id) ?? []),
      versions: items.length ? versionsOf(f, frames, items).length : 0,
      learned: JSON.stringify(flows.get(f.id) ?? []),
    });
  }
  last = { items, frames, learned, out };
  return out;
}

export const sliceOf = (s: { items: QueueItem[]; frames: FrameDef[]; learned: LearnedFlow[] }, id: string) =>
  frameSlices(s.items, s.frames, s.learned).get(id) ?? EMPTY;

/** The queue without its live agent log: the same array object as long as only log lines arrive (8 times a second
 *  while the agent works). Chrome that shows counts and statuses subscribes to this, not to `items`. */
let lastShape: { items: QueueItem[]; key: string; out: QueueItem[] } | null = null;
export function itemsShape(items: QueueItem[]): QueueItem[] {
  if (lastShape?.items === items) return lastShape.out;
  const key = JSON.stringify(items, (k, v) => (k === "log" ? undefined : v));
  if (lastShape?.key === key) { lastShape = { ...lastShape, items }; return lastShape.out; }
  lastShape = { items, key, out: items };
  return items;
}

/** Routes and names of the project's pages, for the bridge's pin message (which links stay inside the app). */
let lastRoutes: { frames: FrameDef[]; key: string } | null = null;
export function pageRoutes(frames: FrameDef[]): string {
  if (lastRoutes?.frames === frames) return lastRoutes.key;
  const key = JSON.stringify(frames.filter((x) => x.kind === "page").map((x) => [x.id, x.route ?? "", ...(x.aliases ?? [])]));
  lastRoutes = { frames, key };
  return key;
}
