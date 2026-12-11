// What the canvas shows of a project with groups (PLAN #74–87). The server lays every group out as its own block from
// (0,0); here the blocks are picked (focus) or stacked («All») and labelled.
import type { FrameDef, GroupInfo } from "./types";
import { SHARED } from "./types";

export interface GroupLabel { id: string; name: string; count: number; x: number; y: number }
export interface GroupView {
  frames: FrameDef[];
  /** Canvas offset of each shown frame's block (its saved position is block-local). */
  offset: Record<string, { x: number; y: number }>;
  labels: GroupLabel[];
}

const BLOCK_GAP = 420;
const SHARED_GAP = 320;

type Pos = (f: FrameDef) => { x: number; y: number };
const bottom = (fs: FrameDef[], pos: Pos) => fs.reduce((m, f) => Math.max(m, pos(f).y + f.viewport.h), 0);

/** Frames of a group as the sidebar and canvas see them: its own, plus the shared components it uses. */
export const inGroup = (f: FrameDef, g: string) => f.group === g;
export const sharedFor = (f: FrameDef, g: string) => f.group === SHARED && (f.usedBy ?? []).includes(g);

export function groupView(frames: FrameDef[], groups: GroupInfo[], focus: string | null, pos: Pos): GroupView {
  const zero = { x: 0, y: 0 };
  if (!groups.length) return { frames, offset: Object.fromEntries(frames.map((f) => [f.id, zero])), labels: [] };
  const offset: GroupView["offset"] = {};
  if (focus && focus !== "all") {
    const own = frames.filter((f) => inGroup(f, focus));
    // Shared components this group uses sit under its own block; the Shared group shows them all.
    const shared = focus === SHARED ? [] : frames.filter((f) => sharedFor(f, focus));
    for (const f of own) offset[f.id] = zero;
    const under = own.length ? bottom(own, pos) + SHARED_GAP : 0;
    const top = shared.reduce((m, f) => Math.min(m, pos(f).y), Infinity);
    for (const f of shared) offset[f.id] = { x: 0, y: under - (Number.isFinite(top) ? top : 0) };
    return { frames: [...own, ...shared], offset, labels: [] };
  }
  // «All»: every group's block under the previous one, each with its name above it.
  const shown: FrameDef[] = [];
  const labels: GroupLabel[] = [];
  let y = 0;
  for (const g of groups) {
    const fs = frames.filter((f) => inGroup(f, g.id));
    if (!fs.length) continue;
    const top = fs.reduce((m, f) => Math.min(m, pos(f).y), Infinity);
    const dy = y - top;
    for (const f of fs) offset[f.id] = { x: 0, y: dy };
    labels.push({ id: g.id, name: g.name, count: fs.filter((f) => f.kind === "page").length || fs.length, x: 0, y: y - 150 });
    shown.push(...fs);
    y = bottom(fs, pos) + dy + BLOCK_GAP;
  }
  return { frames: shown, offset, labels };
}
