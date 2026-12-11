// Visual editor: the direct write path (PLAN #48–53). An edit made in the inspector that maps onto a literal in the JSX
// at a source stamp is written here, instantly, no agent: Tailwind classes in a literal className (or a literal argument
// of cn()/clsx()), a literal text child, a literal prop, the order of literal sibling elements. Everything else (no stamp,
// a conditional class, a style in a CSS file, a list rendered by .map for one instance) stays in `rest` and goes to the
// agent as an exact spec. Stamps are "file:line:col" relative to the project root (adapter-react-vite stamp.ts).
import fs from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import type { Anchor } from "./queue.ts";
import { groupOf, setClass, type Group } from "./tw.ts";

/** One property the user changed (inspector row). */
export interface Change {
  /** Inspector key, e.g. "padding-x", "color". */
  prop: string;
  /** What the user sees, e.g. "Padding X". */
  label: string;
  /** Values as shown: computed before, chosen after ("16px" → "24px · 6"). */
  from: string; to: string;
  /** CSS for the live preview in the frame (and what the agent must produce). */
  css: Record<string, string>;
  /** Tailwind projects: the class that does it, and the group it replaces. */
  tw?: string; group?: Group;
  /** The design token chosen, if any (a Tailwind name or a CSS variable). */
  token?: string;
}
/** A JSX level that renders the element (deepest first): its stamp, how many elements that stamp renders on the page,
 *  whether it's a component usage (not a host element). */
export interface Level { src: string; label: string; count: number; comp: boolean }
export interface EditSpec {
  anchor: Anchor;
  /** PLAN #52: this usage site (default) or the component itself, every instance. */
  scope: "instance" | "all";
  levels?: Level[];
  /** The element's class attribute as rendered. */
  className?: string;
  changes: Change[];
  text?: { from: string; to: string };
  props?: { name: string; from: string | number | boolean | null; to: string | number | boolean }[];
  /** Reorder within the parent: element index before → after, among `siblings` (each one's outermost stamp, if any). */
  move?: { from: number; to: number; siblings: { src?: string; label: string }[] };
  /** «Remove» (PLAN #89): take the element out. */
  remove?: boolean;
}
export interface DirectResult {
  /** What was written, one line each, for the log and the commit. */
  done: string[];
  files: string[];
  /** What's left for the agent (same element and scope, only the parts not written). */
  rest: EditSpec[];
}

type N = { type: string; start: number; end: number; loc: { start: { line: number; column: number } }; [k: string]: any };
const CN_CALLS = new Set(["cn", "clsx", "cx", "classNames", "classnames", "twMerge", "twJoin"]);

const stampOf = (src: string) => {
  const m = src.split("::")[0].match(/^(.+):(\d+):(\d+)$/);
  return m && !src.startsWith("dom:") ? { file: m[1], line: Number(m[2]), col: Number(m[3]) } : null;
};
const parseFile = (code: string) => parse(code, { sourceType: "module", plugins: ["jsx", "typescript"], errorRecovery: true }) as any;
/** JSXElement whose opening tag starts at line:col (col 1-based, as stamped), plus its parent's children list. */
function elementAt(ast: any, line: number, col: number): { el: N; parent: N | null } | null {
  let hit: { el: N; parent: N | null } | null = null;
  const walk = (n: any, parent: N | null) => {
    if (hit || !n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) walk(c, parent); return; }
    if (typeof n.type !== "string") return;
    if (n.type === "JSXElement" && n.openingElement.loc.start.line === line && n.openingElement.loc.start.column + 1 === col) { hit = { el: n, parent }; return; }
    const p = n.type === "JSXElement" || n.type === "JSXFragment" ? n : parent;
    for (const k in n) if (k !== "loc" && k !== "start" && k !== "end" && k !== "extra" && !k.endsWith("Comments")) { const v = n[k]; if (v && typeof v === "object") walk(v, p); }
  };
  walk(ast.program, null);
  return hit;
}
const code0 = (code: string, at: [number, number]) => code.slice(at[0], at[1]);
const jsxName = (n: N): string => n.type === "JSXIdentifier" ? n.name : n.type === "JSXMemberExpression" ? `${jsxName(n.object)}.${n.property.name}` : "?";
/** Where a new attribute goes: after the tag name, or after its type arguments on a generic component (<Table<Row>). */
const attrsStart = (el: N): number => { const o = el.openingElement; return (o.typeArguments ?? o.typeParameters)?.end ?? o.name.end; };
const attr = (el: N, name: string): N | undefined => el.openingElement.attributes.find((a: N) => a.type === "JSXAttribute" && a.name?.name === name);
const quote = (s: string, like: string) => { const q = like.startsWith("'") ? "'" : '"'; return q + s.replace(new RegExp(q, "g"), q === '"' ? "&quot;" : "\\'") + q; };

/** Literal string nodes of a className value we may rewrite: [the node, whether it's unconditional]. null = not literal. */
function classLiterals(v: N | null | undefined): { node: N; value: string; plain: boolean }[] | null {
  if (!v) return null;
  if (v.type === "StringLiteral") return [{ node: v, value: v.value, plain: true }];
  if (v.type !== "JSXExpressionContainer") return null;
  const e = v.expression;
  if (e.type === "StringLiteral") return [{ node: e, value: e.value, plain: true }];
  if (e.type === "TemplateLiteral" && !e.expressions.length) return [{ node: e, value: e.quasis[0].value.cooked, plain: true }];
  if (e.type === "CallExpression" && e.callee.type === "Identifier" && CN_CALLS.has(e.callee.name)) {
    const out: { node: N; value: string; plain: boolean }[] = [];
    const visit = (x: any, plain: boolean) => {
      if (!x || typeof x !== "object") return;
      if (Array.isArray(x)) return x.forEach((y) => visit(y, plain));
      if (x.type === "StringLiteral") { out.push({ node: x, value: x.value, plain }); return; }
      if (x.type === "TemplateLiteral" && !x.expressions.length) { out.push({ node: x, value: x.quasis[0].value.cooked, plain }); return; }
      for (const k in x) if (k !== "loc" && k !== "start" && k !== "end" && k !== "extra") visit(x[k], false);
    };
    for (const a of e.arguments) visit(a, a.type === "StringLiteral" || a.type === "TemplateLiteral");
    return out;
  }
  return null;
}

/** New className source for an element, or why it can't be done directly. */
function classEdit(code: string, el: N, changes: Change[], textSizes: string[]): { at: [number, number]; text: string } | string {
  const a = attr(el, "className");
  const host = /^[a-z]/.test(jsxName(el.openingElement.name));
  if (!a) {
    if (!host) return "the component takes no literal className here";
    let cls = "";
    for (const c of changes) cls = setClass(cls, c.tw!, c.group!, textSizes);
    const at = attrsStart(el);
    return { at: [at, at], text: ` className="${cls}"` };
  }
  const lits = classLiterals(a.value);
  if (!lits) return "its className is computed, not a literal";
  if (!lits.length) return "its className has no literal part";
  const edits = new Map<N, string>(lits.map((l) => [l.node, l.value]));
  for (const c of changes) {
    const holding = lits.filter((l) => setClass(edits.get(l.node)!, null, c.group!, textSizes) !== edits.get(l.node));
    if (holding.some((l) => !l.plain)) return `"${c.label}" comes from a conditional class`;
    const target = holding[0] ?? lits.find((l) => l.plain);
    if (!target) return "no unconditional literal to add the class to";
    for (const h of holding.slice(1)) edits.set(h.node, setClass(edits.get(h.node)!, null, c.group!, textSizes));
    edits.set(target.node, setClass(edits.get(target.node)!, c.tw!, c.group!, textSizes));
  }
  // One replacement covering every literal we changed (they're inside the same attribute).
  const changed = lits.filter((l) => edits.get(l.node) !== l.value);
  if (!changed.length) return { at: [a.start, a.start], text: "" };
  let out = code.slice(a.start, a.end);
  for (const l of [...changed].sort((x, y) => y.node.start - x.node.start)) {
    const raw = code.slice(l.node.start, l.node.end);
    const next = l.node.type === "TemplateLiteral" ? "`" + edits.get(l.node)!.replace(/[`$\\]/g, "\\$&") + "`" : quote(edits.get(l.node)!, raw);
    out = out.slice(0, l.node.start - a.start) + next + out.slice(l.node.end - a.start);
  }
  return { at: [a.start, a.end], text: out };
}

/** Literal text child replaced, or why not. */
function textEdit(code: string, el: N, from: string, to: string): { at: [number, number]; text: string } | string {
  const kids = el.children.filter((c: N) => !(c.type === "JSXText" && !c.value.trim()));
  if (kids.length !== 1 || kids[0].type !== "JSXText") return "its text isn't a literal";
  const t = kids[0];
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  if (norm(t.value) !== norm(from)) return "its text in the code differs from the page";
  if (/[{}<>]/.test(to)) return "the new text has characters JSX needs escaped";
  const raw = code.slice(t.start, t.end);
  const lead = raw.match(/^\s*/)![0], trail = raw.match(/\s*$/)![0];
  return { at: [t.start, t.end], text: lead + to + trail };
}

function propEdit(el: N, name: string, to: string | number | boolean): { at: [number, number]; text: string } | string {
  const a = attr(el, name);
  const lit = typeof to === "string" ? JSON.stringify(to) : `{${to}}`;
  if (!a) { const at = attrsStart(el); return { at: [at, at], text: ` ${name}=${lit}` }; }
  const v = a.value;
  const ok = !v || v.type === "StringLiteral" || v.type === "JSXExpressionContainer" && ["StringLiteral", "NumericLiteral", "BooleanLiteral"].includes(v.expression.type);
  if (!ok) return `prop ${name} is computed`;
  return { at: [a.start, a.end], text: to === true && typeof to === "boolean" ? name : `${name}=${lit}` };
}

/** Writes what maps onto literals; returns the rest for the agent. Edits apply bottom-up per file so stamps stay valid. */
export function applyDirect(root: string, specs: EditSpec[], textSizes: string[] = []): DirectResult {
  const done: string[] = [];
  const files = new Set<string>();
  const rest: EditSpec[] = [];
  type Op = { file: string; at: [number, number]; text: string; line: number; col: number; what: string };
  const ops: Op[] = [];
  const moves: { spec: EditSpec; file: string }[] = [];
  const cache = new Map<string, { code: string; ast: any }>();
  const load = (file: string) => {
    if (!cache.has(file)) {
      const abs = path.join(root, file);
      if (!fs.existsSync(abs)) return null;
      const code = fs.readFileSync(abs, "utf8");
      cache.set(file, { code, ast: parseFile(code) });
    }
    return cache.get(file)!;
  };
  const why: Map<EditSpec, string[]> = new Map();
  const left = (s: EditSpec, part: Partial<EditSpec>, reason: string) => {
    let r = rest.find((x) => x.anchor === s.anchor && x.scope === s.scope);
    if (!r) { r = { ...s, changes: [], text: undefined, props: undefined, move: undefined, remove: undefined }; rest.push(r); }
    if (part.changes) r.changes.push(...part.changes);
    if (part.text) r.text = part.text;
    if (part.props) r.props = [...(r.props ?? []), ...part.props];
    if (part.move) r.move = part.move;
    if (part.remove) r.remove = true;
    why.set(r, [...(why.get(r) ?? []), reason]);
  };
  for (const s of specs) {
    const levels = (s.levels ?? []).filter((l) => stampOf(l.src));
    const where = (l: Level | undefined) => {
      const st = l && stampOf(l.src);
      const f = st && load(st.file);
      const hit = st && f ? elementAt(f.ast, st.line, st.col) : null;
      return hit && st && f ? { st, f, hit } : null;
    };
    // This usage = the outermost level rendering the element; every instance = the deepest (the component's own element).
    const usage = levels.at(-1), own = levels[0];
    const site = s.scope === "all" ? own : usage;
    const single = !!site && (s.scope === "all" || site.count <= 1);
    // Removed: the outermost literal JSX element of this usage goes; nothing else of it matters any more.
    if (s.remove) {
      const w = single ? where(site) : null;
      const kids = w?.hit.parent?.children as N[] | undefined;
      const r = !site ? "no source stamp" : !single ? "this instance shares its JSX with others (a list)" : !w ? "its JSX wasn't found at the stamp"
        : !kids?.includes(w.hit.el) ? "it's rendered by an expression (a condition or a list), not a plain child" : null;
      if (r) left(s, { remove: true }, r);
      else {
        // Take the element and the whitespace before it (its own line), so no empty line or stray space is left.
        const code = w!.f.code, el = w!.hit.el;
        let from = el.start;
        while (from > 0 && /[ \t]/.test(code[from - 1])) from--;
        if (code[from - 1] === "\n") from--;
        if (code[from - 1] === "\r") from--;
        ops.push({ file: w!.st.file, at: [from, el.end], text: "", line: w!.st.line, col: w!.st.col, what: `${s.anchor.label}: removed (${w!.st.file}:${w!.st.line})` });
      }
      continue;
    }
    // Styles. A class with no group (an agent's option) gets its group from the class itself.
    for (const c of s.changes) if (c.tw && !c.group && !/\s/.test(c.tw.trim())) c.group = groupOf(c.tw.trim(), textSizes) ?? undefined;
    const tw = s.changes.filter((c) => c.tw && c.group);
    const raw = s.changes.filter((c) => !(c.tw && c.group));
    if (raw.length) left(s, { changes: raw }, "not Tailwind classes");
    if (tw.length) {
      const w = single ? where(site) : null;
      const r = !site ? "no source stamp" : !single ? "this instance shares its JSX with others (a list)" : !w ? "its JSX wasn't found at the stamp" : classEdit(w.f.code, w.hit.el, tw, textSizes);
      if (typeof r === "string") left(s, { changes: tw }, r);
      else if (w && r.text !== code0(w.f.code, r.at)) ops.push({ file: w.st.file, at: r.at, text: r.text, line: w.st.line, col: w.st.col, what: `${s.anchor.label}: ${tw.map((c) => `${c.label} ${c.to}`).join(", ")} (${w.st.file}:${w.st.line})` });
    }
    // Text: the first level (outermost first) whose children are that literal text.
    if (s.text) {
      let r: string | { op: Op } = "no source stamp";
      for (const l of [...levels].reverse()) {
        if (s.scope === "instance" && l.count > 1) { r = "this instance shares its JSX with others (a list)"; continue; }
        const w = where(l);
        if (!w) continue;
        const t = textEdit(w.f.code, w.hit.el, s.text.from, s.text.to);
        if (typeof t === "string") { r = t; continue; }
        r = { op: { file: w.st.file, at: t.at, text: t.text, line: w.st.line, col: w.st.col, what: `${s.anchor.label}: text “${s.text.to.slice(0, 40)}” (${w.st.file}:${w.st.line})` } };
        break;
      }
      if (typeof r === "string") left(s, { text: s.text }, r); else ops.push(r.op);
    }
    // Props live at the usage site.
    for (const p of s.props ?? []) {
      const comp = [...levels].reverse().find((l) => l.comp);
      const w = comp && comp.count <= 1 ? where(comp) : null;
      const r = !comp ? "no component level" : !w ? "this instance shares its JSX with others (a list)" : propEdit(w.hit.el, p.name, p.to);
      if (typeof r === "string") left(s, { props: [p] }, r);
      else if (w) ops.push({ file: w.st.file, at: r.at, text: r.text, line: w.st.line, col: w.st.col, what: `${s.anchor.label}: ${p.name}=${JSON.stringify(p.to)} (${w.st.file}:${w.st.line})` });
    }
    if (s.move) {
      const sib = s.move.siblings.map((x) => x.src && stampOf(x.src));
      const file = sib[0] && sib[0].file;
      if (!file || sib.some((x) => !x || x.file !== file) || new Set(s.move.siblings.map((x) => x.src!.split("::")[0])).size !== sib.length) left(s, { move: s.move }, "its siblings aren't separate literal elements in one file");
      else moves.push({ spec: s, file });
    }
  }
  // Bottom-up per file, then write.
  const byFile = new Map<string, Op[]>();
  for (const op of ops) byFile.set(op.file, [...(byFile.get(op.file) ?? []), op]);
  for (const [file, list] of byFile) {
    let code = cache.get(file)!.code;
    for (const op of list.sort((a, b) => b.at[0] - a.at[0])) { code = code.slice(0, op.at[0]) + op.text + code.slice(op.at[1]); done.push(op.what); }
    fs.writeFileSync(path.join(root, file), code);
    files.add(file);
    cache.delete(file);
  }
  // Moves last, on the written code: permute the sibling elements into each other's slots.
  for (const { spec, file } of moves) {
    const f = load(file)!;
    const els = spec.move!.siblings.map((x) => { const st = stampOf(x.src!)!; return elementAt(f.ast, st.line, st.col); });
    const parent = els[0]?.parent;
    const kids = parent?.children?.filter((c: N) => !(c.type === "JSXText" && !c.value.trim())) ?? [];
    if (!parent || els.some((e) => !e || e.parent !== parent) || kids.length !== els.length || kids.some((k: N) => k.type !== "JSXElement")) {
      left(spec, { move: spec.move }, "its siblings aren't all literal elements of one parent"); continue;
    }
    const order = els.map((e) => e!.el);
    const moved = order.splice(spec.move!.from, 1)[0];
    order.splice(spec.move!.to, 0, moved);
    const slots = els.map((e) => e!.el).sort((a, b) => a.start - b.start);
    let code = f.code;
    for (let k = slots.length - 1; k >= 0; k--) code = code.slice(0, slots[k].start) + f.code.slice(order[k].start, order[k].end) + code.slice(slots[k].end);
    fs.writeFileSync(path.join(root, file), code);
    files.add(file);
    cache.delete(file);
    done.push(`${spec.anchor.label}: moved from position ${spec.move!.from + 1} to ${spec.move!.to + 1} (${file})`);
  }
  for (const r of rest) (r as EditSpec & { why?: string[] }).why = why.get(r);
  return { done, files: [...files], rest };
}

/** Human summary of a batch for the queue card and the commit title. */
export function describeEdits(specs: EditSpec[]): string {
  const parts: string[] = [];
  for (const s of specs) {
    const bits = [...(s.remove ? ["remove"] : []), ...s.changes.map((c) => `${c.label} ${c.to}`), ...(s.text ? [`text “${s.text.to.slice(0, 30)}”`] : []), ...(s.props ?? []).map((p) => `${p.name}=${JSON.stringify(p.to)}`), ...(s.move ? [`move ${s.move.from + 1}→${s.move.to + 1}`] : [])];
    parts.push(`${s.anchor.label.split(" › ").pop()}${s.scope === "all" ? " (all)" : ""}: ${bits.join(", ")}`);
  }
  return `Edit · ${parts.join("; ")}`;
}
