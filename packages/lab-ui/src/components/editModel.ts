// Visual editor model (PLAN #88–109): the property rows behind «Details (CSS)», and on top of them the plain-word
// corrections (#96) and instant Options (#97) of the element card. Every value is resolved on the project's own scale
// (Tailwind theme tokens, or the page's CSS variables / a px scale without Tailwind) into one EditChange: preview CSS
// for the frame + the Tailwind class the direct write path puts into the JSX.
import type { EditChange, ElementInfo, Tokens } from "../types";

export type Kind = "spacing" | "size" | "color" | "fontSize" | "weight" | "leading" | "tracking" | "radius" | "shadow" | "opacity" | "borderWidth" | "enum";
export interface Row {
  prop: string; label: string; kind: Kind; group: string; prefix: string;
  /** CSS properties the value sets. */
  css: string[];
  read(s: Record<string, string>): string;
  /** enum: [css value, label, tailwind class] */
  options?: [string, string, string][];
  when?(s: Record<string, string>): boolean;
}
const pair = (a: string, b: string) => (s: Record<string, string>) => (s[a] === s[b] ? s[a] : `${s[a]} / ${s[b]}`);
const flex = (s: Record<string, string>) => /flex|grid/.test(s.display);
export const SECTIONS: { title: string; rows: Row[] }[] = [
  { title: "Layout", rows: [
    { prop: "display", label: "Display", kind: "enum", group: "display", prefix: "", css: ["display"], read: (s) => s.display,
      options: [["block", "Block", "block"], ["flex", "Flex", "flex"], ["grid", "Grid", "grid"], ["inline-block", "Inline block", "inline-block"], ["inline", "Inline", "inline"], ["none", "Hidden", "hidden"]] },
    { prop: "direction", label: "Direction", kind: "enum", group: "flex-direction", prefix: "", css: ["flex-direction"], read: (s) => s["flex-direction"], when: (s) => /flex/.test(s.display),
      options: [["row", "Row →", "flex-row"], ["column", "Column ↓", "flex-col"]] },
    { prop: "align", label: "Align", kind: "enum", group: "align-items", prefix: "", css: ["align-items"], read: (s) => s["align-items"], when: flex,
      options: [["flex-start", "Start", "items-start"], ["center", "Center", "items-center"], ["flex-end", "End", "items-end"], ["stretch", "Stretch", "items-stretch"], ["baseline", "Baseline", "items-baseline"]] },
    { prop: "justify", label: "Justify", kind: "enum", group: "justify-content", prefix: "", css: ["justify-content"], read: (s) => s["justify-content"], when: flex,
      options: [["flex-start", "Start", "justify-start"], ["center", "Center", "justify-center"], ["flex-end", "End", "justify-end"], ["space-between", "Between", "justify-between"], ["space-around", "Around", "justify-around"], ["space-evenly", "Evenly", "justify-evenly"]] },
    { prop: "gap", label: "Gap", kind: "spacing", group: "gap", prefix: "gap", css: ["gap"], read: pair("row-gap", "column-gap"), when: flex },
  ] },
  { title: "Spacing", rows: [
    { prop: "padding-x", label: "Padding X", kind: "spacing", group: "px", prefix: "px", css: ["padding-left", "padding-right"], read: pair("padding-left", "padding-right") },
    { prop: "padding-y", label: "Padding Y", kind: "spacing", group: "py", prefix: "py", css: ["padding-top", "padding-bottom"], read: pair("padding-top", "padding-bottom") },
    { prop: "margin-x", label: "Margin X", kind: "spacing", group: "mx", prefix: "mx", css: ["margin-left", "margin-right"], read: pair("margin-left", "margin-right") },
    { prop: "margin-y", label: "Margin Y", kind: "spacing", group: "my", prefix: "my", css: ["margin-top", "margin-bottom"], read: pair("margin-top", "margin-bottom") },
  ] },
  { title: "Size", rows: [
    { prop: "width", label: "Width", kind: "size", group: "w", prefix: "w", css: ["width"], read: (s) => s.width },
    { prop: "height", label: "Height", kind: "size", group: "h", prefix: "h", css: ["height"], read: (s) => s.height },
  ] },
  { title: "Type", rows: [
    { prop: "font-size", label: "Size", kind: "fontSize", group: "font-size", prefix: "text", css: ["font-size"], read: (s) => s["font-size"] },
    { prop: "font-weight", label: "Weight", kind: "weight", group: "font-weight", prefix: "font", css: ["font-weight"], read: (s) => s["font-weight"] },
    { prop: "line-height", label: "Line height", kind: "leading", group: "leading", prefix: "leading", css: ["line-height"], read: (s) => s["line-height"] },
    { prop: "letter-spacing", label: "Letter spacing", kind: "tracking", group: "tracking", prefix: "tracking", css: ["letter-spacing"], read: (s) => s["letter-spacing"] },
    { prop: "color", label: "Color", kind: "color", group: "text-color", prefix: "text", css: ["color"], read: (s) => s.color },
    { prop: "text-align", label: "Align", kind: "enum", group: "text-align", prefix: "", css: ["text-align"], read: (s) => s["text-align"],
      options: [["left", "Left", "text-left"], ["center", "Center", "text-center"], ["right", "Right", "text-right"], ["justify", "Justify", "text-justify"]] },
  ] },
  { title: "Fill & border", rows: [
    { prop: "background", label: "Background", kind: "color", group: "bg-color", prefix: "bg", css: ["background-color"], read: (s) => s["background-color"] },
    { prop: "border-width", label: "Border", kind: "borderWidth", group: "border-width", prefix: "border", css: ["border-width", "border-style"], read: (s) => s["border-top-width"] },
    { prop: "border-color", label: "Border color", kind: "color", group: "border-color", prefix: "border", css: ["border-color"], read: (s) => s["border-top-color"] },
    { prop: "radius", label: "Radius", kind: "radius", group: "rounded", prefix: "rounded", css: ["border-radius"], read: (s) => s["border-top-left-radius"] },
  ] },
  { title: "Effects", rows: [
    { prop: "shadow", label: "Shadow", kind: "shadow", group: "shadow", prefix: "shadow", css: ["box-shadow"], read: (s) => s["box-shadow"] },
    { prop: "opacity", label: "Opacity", kind: "opacity", group: "opacity", prefix: "opacity", css: ["opacity"], read: (s) => s.opacity },
  ] },
];
const SCALE = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96];

export interface Option { label: string; hint?: string; swatch?: string; value: string }
/** px per spacing unit (Tailwind 4 `--spacing`, default 0.25rem = 4px). */
export const unitPx = (t: Tokens | null) => { const m = t?.spacing?.match(/^([\d.]+)(rem|px)$/); return m ? Number(m[1]) * (m[2] === "rem" ? 16 : 1) : 4; };
const arb = (v: string) => `[${v.trim().replace(/\s+/g, "_")}]`;
const num = (v: string) => (/^-?[\d.]+$/.test(v.trim()) ? Number(v) : NaN);

/** The project's own class for this row on the element, e.g. "zinc-200" for Color from text-zinc-200 (Tailwind). */
export function twNow(r: Row, className: string, t: Tokens | null): string | null {
  if (!t?.tailwind || r.kind === "enum") return null;
  const names: Record<string, string[] | undefined> = { color: t.colors.map((c) => c.name), fontSize: t.text.map((x) => x.name), weight: t.weight.map((x) => x.name),
    leading: t.leading.map((x) => x.name), tracking: t.tracking.map((x) => x.name), radius: [...t.radius.map((x) => x.name), "none", "full"], shadow: [...t.shadow.map((x) => x.name), "none"] };
  for (const c of className.split(/\s+/)) {
    if (c.includes(":")) continue;
    if (r.kind === "borderWidth" && /^border(-\d+)?$/.test(c)) return c === "border" ? "1" : c.slice(7);
    if (r.kind === "radius" && c === "rounded") return "DEFAULT";
    if (r.kind === "shadow" && c === "shadow") return "DEFAULT";
    if (!c.startsWith(r.prefix + "-")) continue;
    const v = c.slice(r.prefix.length + 1);
    const known = names[r.kind];
    if (known ? known.includes(v) : /^(-?[\d.]+|auto|full|fit|screen|px|\[.+\])$/.test(v)) return v;
  }
  return null;
}

/** Suggestions for a row: the project's tokens (Tailwind theme, or the page's CSS variables). */
export function optionsFor(r: Row, t: Tokens | null, vars: NonNullable<ElementInfo["vars"]>): Option[] {
  const tw = !!t?.tailwind, u = unitPx(t);
  const fromVars = (kind: "color" | "length") => vars.filter((v) => v.kind === kind).map((v) => ({ label: v.name, hint: v.value, swatch: kind === "color" ? v.value : undefined, value: v.name }));
  switch (r.kind) {
    case "spacing": case "size": {
      const base = tw ? SCALE.map((n) => ({ label: String(n), hint: `${n * u}px`, value: String(n) })) : fromVars("length");
      const words = r.kind === "size" ? ["auto", "full", "fit", "screen"] : r.group.startsWith("m") ? ["auto"] : [];
      return [...words.map((w) => ({ label: w, value: w })), ...base];
    }
    case "color": return tw ? (t!.colors.map((c) => ({ label: c.name, swatch: `var(--color-${c.name}, ${c.value})`, value: c.name }))) : fromVars("color");
    case "fontSize": return tw ? t!.text.map((x) => ({ label: x.name, hint: x.value, value: x.name })) : fromVars("length");
    case "weight": return (t?.weight.length ? t.weight : [["thin", "100"], ["light", "300"], ["normal", "400"], ["medium", "500"], ["semibold", "600"], ["bold", "700"], ["black", "900"]].map(([name, value]) => ({ name, value })))
      .map((x) => ({ label: tw ? x.name : x.value, hint: tw ? x.value : x.name, value: tw ? x.name : x.value }));
    case "leading": return (t?.leading ?? []).map((x) => ({ label: x.name, hint: x.value, value: x.name }));
    case "tracking": return (t?.tracking ?? []).map((x) => ({ label: x.name, hint: x.value, value: x.name }));
    case "radius": return [{ label: "none", value: "none" }, ...(tw ? t!.radius.map((x) => ({ label: x.name, hint: x.value, value: x.name })) : fromVars("length")), { label: "full", value: "full" }];
    case "shadow": return [{ label: "none", value: "none" }, ...(t?.shadow ?? []).map((x) => ({ label: x.name, hint: x.value.slice(0, 28), value: x.name }))];
    case "opacity": return [0, 10, 25, 50, 75, 90, 100].map((n) => ({ label: String(n), hint: `${n}%`, value: String(n) }));
    case "borderWidth": return ["0", "1", "2", "4", "8"].map((n) => ({ label: n, hint: `${n}px`, value: n }));
    default: return [];
  }
}

/** What the user typed or picked → preview CSS, display value, and (Tailwind) the class. null = can't read it. */
export function resolve(r: Row, input: string, t: Tokens | null, vars: NonNullable<ElementInfo["vars"]>): Omit<EditChange, "prop" | "label" | "from"> | null {
  const v = input.trim();
  if (!v) return null;
  const tw = !!t?.tailwind, u = unitPx(t);
  const set = (val: string) => Object.fromEntries(r.css.map((p) => [p, p === "border-style" ? "solid" : val]));
  const isVar = /^--[\w-]+$/.test(v);
  if (isVar) { const x = vars.find((y) => y.name === v); return { to: v, css: set(`var(${v})`), token: v, ...(x ? {} : {}) }; }
  const cls = (suffix: string) => (tw ? { tw: r.prefix + (suffix === "" ? "" : "-" + suffix), group: r.group } : {});
  switch (r.kind) {
    case "enum": { const o = r.options!.find((x) => x[0] === v || x[1] === v || x[2] === v); return o ? { to: o[1], css: set(o[0]), ...(tw ? { tw: o[2], group: r.group } : {}) } : null; }
    case "spacing": case "size": {
      const words: Record<string, string> = { auto: "auto", full: "100%", fit: "fit-content", screen: r.prefix === "h" ? "100vh" : "100vw" };
      if (words[v]) return { to: v, css: set(words[v]), ...cls(v) };
      const n = num(v);
      if (!isNaN(n)) return { to: `${n * u}px · ${n}`, css: set(`${n * u}px`), token: tw ? String(n) : undefined, ...cls(String(n)) };
      const px = v.match(/^(-?[\d.]+)px$/);
      if (px && tw && t!.tailwind === 4 && Number(px[1]) % (u / 4) === 0) { const k = Number(px[1]) / u; return { to: `${px[1]}px · ${k}`, css: set(v), ...cls(String(k)) }; }
      return CSS.supports(r.css[0], v) ? { to: v, css: set(v), ...cls(arb(v)) } : null;
    }
    case "color": {
      const tok = t?.colors.find((c) => c.name === v);
      if (tok) return { to: v, css: set(`var(--color-${tok.name}, ${tok.value})`), token: v, ...cls(v) };
      return CSS.supports("color", v) ? { to: v, css: set(v), ...cls(arb(v)) } : null;
    }
    case "fontSize": {
      const tok = t?.text.find((x) => x.name === v);
      if (tok) return { to: `${v} · ${tok.value}`, css: set(`var(--text-${v}, ${tok.value})`), token: v, ...cls(v) };
      const len = /^[\d.]+$/.test(v) ? `${v}px` : v;
      return CSS.supports("font-size", len) ? { to: len, css: set(len), ...cls(arb(len)) } : null;
    }
    case "weight": {
      const tok = (t?.weight ?? []).find((x) => x.name === v);
      if (tok) return { to: `${v} · ${tok.value}`, css: set(tok.value), token: v, ...cls(v) };
      return /^\d{3}$/.test(v) ? { to: v, css: set(v), ...cls(arb(v)) } : null;
    }
    case "leading": case "tracking": {
      const tok = (r.kind === "leading" ? t?.leading : t?.tracking)?.find((x) => x.name === v);
      if (tok) return { to: `${v} · ${tok.value}`, css: set(tok.value), token: v, ...cls(v) };
      return CSS.supports(r.css[0], v) ? { to: v, css: set(v), ...cls(arb(v)) } : null;
    }
    case "radius": {
      if (v === "none") return { to: v, css: set("0"), ...cls("none") };
      if (v === "full") return { to: v, css: set("9999px"), ...cls("full") };
      const tok = t?.radius.find((x) => x.name === v);
      if (tok) return { to: `${v} · ${tok.value}`, css: set(`var(--radius-${v}, ${tok.value})`), token: v, ...cls(v) };
      const len = /^[\d.]+$/.test(v) ? `${v}px` : v;
      return CSS.supports("border-radius", len) ? { to: len, css: set(len), ...cls(arb(len)) } : null;
    }
    case "shadow": {
      if (v === "none") return { to: v, css: set("none"), ...cls("none") };
      const tok = t?.shadow.find((x) => x.name === v);
      if (tok) return { to: v, css: set(`var(--shadow-${v}, ${tok.value})`), token: v, ...cls(v) };
      return CSS.supports("box-shadow", v) ? { to: v, css: set(v), ...cls(arb(v)) } : null;
    }
    case "opacity": {
      const n = num(v.replace("%", ""));
      if (isNaN(n) || n < 0 || n > 100) return null;
      return { to: `${n}%`, css: set(String(n / 100)), ...cls(String(n)) };
    }
    case "borderWidth": {
      const n = num(v.replace("px", ""));
      if (isNaN(n)) return null;
      return { to: `${n}px`, css: set(`${n}px`), ...(tw ? { tw: n === 1 ? "border" : [0, 2, 4, 8].includes(n) ? `border-${n}` : `border-${arb(`${n}px`)}`, group: r.group } : {}) };
    }
  }
}


// ── Plain-word corrections (PLAN #96) ─────────────────────────────────────────────────────────────────────────────
// One click = one step along the project's own scale, from the value the element has now (its pending change, else its
// class, else its computed style). Never an off-scale value in a Tailwind project.

type Vars = NonNullable<ElementInfo["vars"]>;
export interface Ctx { info: ElementInfo; tokens: Tokens | null; vars: Vars; changes: Record<string, EditChange> }
export type CorrectionId = "size" | "inside" | "between" | "weight" | "corners";
export const CORRECTIONS: { id: CorrectionId; label: string; minus: string; plus: string; hint: string }[] = [
  { id: "size", label: "Size", minus: "−", plus: "+", hint: "Text: its size. A box: its width and height." },
  { id: "inside", label: "Space inside", minus: "−", plus: "+", hint: "Room between the edge and what's inside." },
  { id: "between", label: "Space between", minus: "−", plus: "+", hint: "Gap between the things inside it." },
  { id: "weight", label: "Text", minus: "lighter", plus: "bolder", hint: "How heavy the letters are." },
  { id: "corners", label: "Corners", minus: "sharper", plus: "rounder", hint: "How round the corners are." },
];
/** Rows the corrections use that the Details panel doesn't list. */
const PADDING: Row = { prop: "padding", label: "Space inside", kind: "spacing", group: "p", prefix: "p", css: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  read: (s) => s["padding-top"] };
const rowOf = (prop: string): Row => prop === "padding" ? PADDING : SECTIONS.flatMap((x) => x.rows).find((r) => r.prop === prop)!;
const px = (v: string | undefined) => { const n = parseFloat(v ?? ""); return isNaN(n) ? 0 : n; };
const remPx = (v: string) => (/rem$/.test(v) ? parseFloat(v) * 16 : parseFloat(v));
const PX_SPACE = [0, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 128];
const PX_TEXT = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 36, 40, 48, 56, 64];
const PX_RADIUS = [0, 2, 4, 6, 8, 12, 16, 20, 24, 32];
const WEIGHTS: [string, number][] = [["thin", 100], ["extralight", 200], ["light", 300], ["normal", 400], ["medium", 500], ["semibold", 600], ["bold", 700], ["extrabold", 800], ["black", 900]];
/** Next value on a numeric scale from `now` (nearest step first, then one further in `dir`). */
const stepNum = (scale: number[], now: number, dir: 1 | -1) => {
  let k = 0;
  for (let i = 0; i < scale.length; i++) if (Math.abs(scale[i] - now) < Math.abs(scale[k] - now)) k = i;
  const near = scale[k];
  // Between two steps: moving toward the nearer one counts as the step.
  if (dir > 0 && near > now + 0.01) return near;
  if (dir < 0 && near < now - 0.01) return near;
  return scale[Math.min(scale.length - 1, Math.max(0, k + dir))];
};
/** Make the change for one row from a value the row's resolve() understands. */
const make = (ctx: Ctx, r: Row, input: string, computed: string): EditChange | null => {
  const res = resolve(r, input, ctx.tokens, ctx.vars);
  if (!res) return null;
  const ch = ctx.changes[r.prop];
  const cls = twNow(r, ctx.info.className, ctx.tokens);
  return { prop: r.prop, label: r.label, from: ch?.from ?? (cls ? `${r.prefix}-${cls} (${computed})` : computed), ...res };
};
/** Spacing-like rows (padding, gap, width, height): the pending token, else the class, else computed px / unit. */
function spacingStep(ctx: Ctx, prop: string, nowPx: number, dir: 1 | -1): EditChange | null {
  const r = rowOf(prop), tw = !!ctx.tokens?.tailwind, u = unitPx(ctx.tokens);
  if (tw) {
    // Steps a person notices (no 0.5/1.5…): 4px → 8 → 12 …
    const SC = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96];
    const pend = ctx.changes[prop]?.token, cls = twNow(r, ctx.info.className, ctx.tokens);
    const now = pend && !isNaN(Number(pend)) ? Number(pend) : cls && !isNaN(Number(cls)) ? Number(cls) : nowPx / u;
    return make(ctx, r, String(stepNum(SC, now, dir)), `${Math.round(nowPx)}px`);
  }
  const pend = ctx.changes[prop] ? px(Object.values(ctx.changes[prop].css)[0]) : nowPx;
  return make(ctx, r, `${stepNum(PX_SPACE, pend, dir)}px`, `${Math.round(nowPx)}px`);
}
function fontStep(ctx: Ctx, dir: 1 | -1): EditChange | null {
  const r = rowOf("font-size"), t = ctx.tokens, nowPx = px(ctx.info.styles["font-size"]);
  if (t?.tailwind && t.text.length) {
    const list = [...t.text].sort((a, b) => remPx(a.value) - remPx(b.value));
    const pend = ctx.changes["font-size"]?.token ?? twNow(r, ctx.info.className, t);
    let k = list.findIndex((x) => x.name === pend);
    if (k < 0) { k = 0; list.forEach((x, i) => { if (Math.abs(remPx(x.value) - nowPx) < Math.abs(remPx(list[k].value) - nowPx)) k = i; }); }
    const next = list[Math.min(list.length - 1, Math.max(0, k + dir))];
    return make(ctx, r, next.name, `${nowPx}px`);
  }
  const pend = ctx.changes["font-size"] ? px(Object.values(ctx.changes["font-size"].css)[0]) : nowPx;
  return make(ctx, r, `${stepNum(PX_TEXT, pend, dir)}px`, `${nowPx}px`);
}
function weightStep(ctx: Ctx, dir: 1 | -1): EditChange | null {
  const r = rowOf("font-weight"), t = ctx.tokens;
  const list: [string, number][] = t?.weight.length ? t.weight.map((x) => [x.name, Number(x.value)] as [string, number]).sort((a, b) => a[1] - b[1]) : WEIGHTS;
  const pendTok = ctx.changes["font-weight"]?.token;
  const now = pendTok ? list.find((x) => x[0] === pendTok)?.[1] ?? 400 : ctx.changes["font-weight"] ? px(Object.values(ctx.changes["font-weight"].css)[0]) : px(ctx.info.styles["font-weight"]) || 400;
  const next = stepNum(list.map((x) => x[1]), now, dir);
  const name = list.find((x) => x[1] === next)![0];
  return make(ctx, r, t?.tailwind ? name : String(next), ctx.info.styles["font-weight"]);
}
function cornerStep(ctx: Ctx, dir: 1 | -1): EditChange | null {
  const r = rowOf("radius"), t = ctx.tokens, nowPx = px(ctx.info.styles["border-top-left-radius"]);
  if (t?.tailwind) {
    const list: [string, number][] = [["none", 0], ...[...t.radius].map((x) => [x.name, remPx(x.value)] as [string, number]).sort((a, b) => a[1] - b[1]), ["full", 9999]];
    const pend = ctx.changes.radius?.token ?? ctx.changes.radius?.to ?? twNow(r, ctx.info.className, t);
    let k = list.findIndex((x) => x[0] === pend);
    if (k < 0) { k = 0; list.forEach((x, i) => { if (Math.abs(x[1] - nowPx) < Math.abs(list[k][1] - nowPx)) k = i; }); }
    return make(ctx, r, list[Math.min(list.length - 1, Math.max(0, k + dir))][0], `${nowPx}px`);
  }
  const pend = ctx.changes.radius ? px(Object.values(ctx.changes.radius.css)[0]) : nowPx;
  return make(ctx, r, `${stepNum(PX_RADIUS, pend, dir)}px`, `${nowPx}px`);
}
/** Text-only elements get their text size; other elements their box. */
export const isText = (info: ElementInfo) => info.text !== undefined;
export const canBetween = (info: ElementInfo) => (info.kids ?? 0) > 1 && /flex|grid/.test(info.styles.display);
/** The changes one correction click makes (one or two rows). */
export function correct(ctx: Ctx, id: CorrectionId, dir: 1 | -1): EditChange[] {
  const s = ctx.info.styles;
  const out: (EditChange | null)[] = [];
  if (id === "size") {
    if (isText(ctx.info)) out.push(fontStep(ctx, dir));
    else { out.push(spacingStep(ctx, "width", px(s.width), dir)); out.push(spacingStep(ctx, "height", px(s.height), dir)); }
  }
  if (id === "inside") out.push(spacingStep(ctx, "padding", Math.max(px(s["padding-top"]), px(s["padding-left"])), dir));
  if (id === "between") out.push(spacingStep(ctx, "gap", px(s["row-gap"]) || px(s["column-gap"]), dir));
  if (id === "weight") out.push(weightStep(ctx, dir));
  if (id === "corners") out.push(cornerStep(ctx, dir));
  return out.filter((x): x is EditChange => !!x);
}
/** A size dragged with a handle, snapped to the scale (Tailwind: the nearest spacing step). */
export function sizeTo(ctx: Ctx, w?: number, h?: number): EditChange[] {
  const tw = !!ctx.tokens?.tailwind, u = unitPx(ctx.tokens);
  const one = (prop: "width" | "height", v: number) => make(ctx, rowOf(prop), tw ? String(Math.max(0, Math.round(v / u))) : `${Math.round(v)}px`, ctx.info.styles[prop]);
  return [w !== undefined ? one("width", w) : null, h !== undefined ? one("height", h) : null].filter((x): x is EditChange => !!x);
}
/** Palette swatch → the element's text colour (text-only) or its fill. */
export function colorTo(ctx: Ctx, name: string, target: "text" | "fill", value?: string): EditChange | null {
  const r = rowOf(target === "text" ? "color" : "background");
  const from = ctx.info.styles[target === "text" ? "color" : "background-color"];
  // A colour the page's classes use but the theme files don't list (a UI kit's theme in node_modules): Tailwind still
  // has the class and its --color-* variable, so it previews and writes like a token.
  if (ctx.tokens?.tailwind && !ctx.tokens.colors.some((c) => c.name === name) && !name.startsWith("--")) {
    const ch = ctx.changes[r.prop];
    return { prop: r.prop, label: r.label, from: ch?.from ?? from, to: name, token: name, css: Object.fromEntries(r.css.map((p) => [p, value ?? `var(--color-${name})`])), tw: `${r.prefix}-${name}`, group: r.group };
  }
  return make(ctx, r, name, from);
}
/** The swatches: the colours the page uses most that the project defines (Tailwind), else its colour variables. */
export function swatches(info: ElementInfo, tokens: Tokens | null, vars: Vars): { name: string; css: string }[] {
  // The frame resolves each name to its colour on the page (only names that are colours there come back).
  if (tokens?.tailwind) return (info.palette ?? []).slice(0, 14).map((c) => ({ name: c.name, css: c.value }));
  return vars.filter((v) => v.kind === "color").slice(0, 14).map((v) => ({ name: v.name, css: v.value }));
}

// ── Options (PLAN #97): ready-made looks, each a bundle of corrections ──────────────────────────────────────────────
export interface Look { id: string; name: string; why: string; changes: EditChange[] }
export function instantLooks(ctx: Ctx): Look[] {
  const between = canBetween(ctx.info);
  const bundle = (steps: [CorrectionId, 1 | -1][]) => {
    let c = { ...ctx, changes: { ...ctx.changes } };
    const out: EditChange[] = [];
    for (const [id, d] of steps) for (const ch of correct(c, id, d)) { out.push(ch); c = { ...c, changes: { ...c.changes, [ch.prop]: ch } }; }
    return out;
  };
  const text = isText(ctx.info);
  const opacity = (v: string) => { const r = rowOf("opacity"); const res = resolve(r, v, ctx.tokens, ctx.vars); return res ? [{ prop: r.prop, label: r.label, from: ctx.info.styles.opacity, ...res }] : []; };
  const looks: Look[] = [
    { id: "denser", name: "Denser", why: text ? "Smaller text, tighter" : "Less space inside" + (between ? " and between" : ""), changes: text ? bundle([["size", -1]]) : bundle([["inside", -1], ...(between ? [["between", -1]] as [CorrectionId, -1][] : [])]) },
    { id: "airier", name: "Airier", why: text ? "Bigger text, more room" : "More space inside" + (between ? " and between" : ""), changes: text ? bundle([["size", 1], ["inside", 1]]) : bundle([["inside", 1], ...(between ? [["between", 1]] as [CorrectionId, 1][] : [])]) },
    { id: "louder", name: "Louder", why: text ? "Bolder and bigger" : "Bolder text", changes: bundle([["weight", 1], ...(text ? [["size", 1]] as [CorrectionId, 1][] : [])]) },
    { id: "calmer", name: "Calmer", why: "Lighter and quieter", changes: [...bundle([["weight", -1]]), ...opacity("75")] },
  ];
  return looks.filter((l) => l.changes.length);
}
