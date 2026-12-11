// Tailwind class groups for the visual editor's direct path (PLAN #49, #50): which classes of a className a new value
// replaces. Only the properties the inspector edits; only unprefixed classes (a `hover:` or `md:` one is another state,
// left alone). Ambiguous prefixes (`text-` size/colour/alignment, `border-` width/colour, `shadow-` size/colour) are told
// apart by the value, with the project's own size names from its theme.

export type Group =
  | "display" | "flex-direction" | "flex-wrap" | "align-items" | "justify-content" | "gap" | "gap-x" | "gap-y"
  | "p" | "px" | "py" | "pt" | "pr" | "pb" | "pl" | "m" | "mx" | "my" | "mt" | "mr" | "mb" | "ml"
  | "w" | "h" | "min-w" | "max-w" | "min-h" | "max-h"
  | "font-size" | "font-weight" | "leading" | "tracking" | "text-color" | "text-align"
  | "bg-color" | "border-width" | "border-color" | "rounded" | "shadow" | "opacity";

const DISPLAY = new Set(["block", "inline-block", "inline", "flex", "inline-flex", "grid", "inline-grid", "hidden", "contents", "flow-root", "table"]);
const ALIGN = new Set(["left", "center", "right", "justify", "start", "end"]);
const WEIGHTS = new Set(["thin", "extralight", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"]);
const SIZES = ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl"];
const SHADOWS = new Set(["2xs", "xs", "sm", "md", "lg", "xl", "2xl", "none", "inner"]);
const isLen = (v: string) => /^\[(?:length:)?-?[\d.]+(px|rem|em|%|vh|vw|ch|pt)?\]$/.test(v) || /^\[(calc|var|min|max|clamp)\(/.test(v);
const isColorArb = (v: string) => /^\[(?:color:)?(#|rgb|hsl|oklch|oklab|lab|lch|color\(|var\()/.test(v);

/** Which group a class belongs to (null: not one the editor touches). `textSizes`: the project's font-size names. */
export function groupOf(cls: string, textSizes: string[] = []): Group | null {
  if (cls.includes(":")) return null; // variant (hover:, md:, dark:) — another state
  const c = cls.replace(/^!/, "").replace(/!$/, "");
  if (DISPLAY.has(c)) return "display";
  if (/^flex-(row|col)(-reverse)?$/.test(c)) return "flex-direction";
  if (/^flex-(wrap|nowrap|wrap-reverse)$/.test(c)) return "flex-wrap";
  if (/^items-/.test(c)) return "align-items";
  if (/^justify-(start|end|center|between|around|evenly|stretch|normal|\[)/.test(c)) return "justify-content";
  let m = c.match(/^gap-(x-|y-)?(.+)$/);
  if (m) return m[1] ? (m[1] === "x-" ? "gap-x" : "gap-y") : "gap";
  m = c.match(/^-?([pm])([xytrbl]?)-(.+)$/);
  if (m && !/^[se]-/.test(m[2])) return (m[1] + m[2]) as Group;
  m = c.match(/^(min-w|max-w|min-h|max-h|w|h)-(.+)$/);
  if (m) return m[1] as Group; // size-* sets both: a new w-/h- (fewer properties) wins over it, so it stays
  m = c.match(/^text-(.+)$/);
  if (m) {
    const v = m[1];
    if (ALIGN.has(v)) return "text-align";
    if (SIZES.includes(v) || textSizes.includes(v) || isLen(v) || /^\[length:/.test(v)) return "font-size";
    if (/^(ellipsis|clip|wrap|nowrap|balance|pretty)$/.test(v)) return null;
    return "text-color";
  }
  m = c.match(/^font-(.+)$/);
  if (m) return WEIGHTS.has(m[1]) || /^\[\d+\]$/.test(m[1]) ? "font-weight" : null;
  if (/^leading-/.test(c)) return "leading";
  if (/^tracking-/.test(c)) return "tracking";
  m = c.match(/^bg-(.+)$/);
  if (m) return /^(none|fixed|local|scroll|clip-|origin-|repeat|no-repeat|cover|contain|auto|center|top|bottom|left|right|linear|radial|conic|gradient|blend)/.test(m[1]) ? null : "bg-color";
  if (c === "border") return "border-width";
  m = c.match(/^border-(.+)$/);
  if (m) {
    const v = m[1];
    if (/^[xytrblse]-|^[xytrblse]$/.test(v)) return null; // one side
    if (/^\d+$/.test(v) || isLen(v)) return "border-width";
    if (/^(solid|dashed|dotted|double|hidden|none|collapse|separate)$/.test(v)) return null;
    return "border-color";
  }
  if (/^rounded(-(none|xs|sm|md|lg|xl|2xl|3xl|4xl|full|\[.+\]))?$/.test(c)) return "rounded";
  m = c.match(/^shadow(?:-(.+))?$/);
  if (m) return !m[1] || SHADOWS.has(m[1]) || isLen(m[1]) || /^\[/.test(m[1]) && !isColorArb(m[1]) ? "shadow" : null;
  if (/^opacity-/.test(c)) return "opacity";
  return null;
}

/** Groups a new class of `g` overrides (Tailwind orders utilities by how many properties they set, so `pl-4` beats
 *  `px-2` beats `p-1`: setting the wider one removes the narrower ones too, or they'd still win). */
const OVERRIDES: Partial<Record<Group, Group[]>> = {
  p: ["p", "px", "py", "pt", "pr", "pb", "pl"], px: ["px", "pl", "pr"], py: ["py", "pt", "pb"],
  m: ["m", "mx", "my", "mt", "mr", "mb", "ml"], mx: ["mx", "ml", "mr"], my: ["my", "mt", "mb"],
  gap: ["gap", "gap-x", "gap-y"],
};

/** className with `next` set for its group (null `next` + `group`: remove the group). Keeps every other class and the
 *  order; the new class takes the place of the first one it replaces. */
export function setClass(className: string, next: string | null, group: Group, textSizes: string[] = []): string {
  const kill = new Set(OVERRIDES[group] ?? [group]);
  const parts = className.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let placed = false;
  for (const p of parts) {
    const g = groupOf(p, textSizes);
    if (g && kill.has(g)) {
      if (!placed && next) { out.push(next); placed = true; }
      continue;
    }
    if (p === next) { placed = true; }
    out.push(p);
  }
  if (!placed && next) out.push(next);
  return out.join(" ");
}
