// Source stamping: every JSX element in the project's own files gets
//   data-uilab-src="src/file.tsx:line:col"   where it is written
//   data-uilab-name="Owner › Tag"            owning component › element
//   data-uilab-nav="…"                        literal navigation target, when statically visible
// Host elements carry it to the DOM directly; library components (HeroUI/React Aria) pass data-* through.
import { parse } from "@babel/parser";
import MagicString from "magic-string";

const SKIP = new Set(["Fragment", "React.Fragment", "StrictMode", "React.StrictMode", "Suspense", "React.Suspense", "Profiler", "React.Profiler"]);
const NAV_ATTRS = new Set(["onClick", "onPress", "onAction", "onSelectionChange", "to", "href"]);
const NAV_CALLS = new Set(["go", "navigate", "push", "replace", "goTo", "assign"]);

type N = { type: string; start: number; end: number; loc: { start: { line: number; column: number } }; [k: string]: any };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const isComp = (n: string | undefined) => !!n && /^[A-Z]/.test(n);

function jsxName(n: N): string {
  if (n.type === "JSXIdentifier") return n.name;
  if (n.type === "JSXMemberExpression") return `${jsxName(n.object)}.${n.property.name}`;
  if (n.type === "JSXNamespacedName") return `${n.namespace.name}:${n.name.name}`;
  return "?";
}

function ownerName(n: N, parent: N | undefined): string | undefined {
  if ((n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") && isComp(n.id?.name)) return n.id.name;
  if (n.type === "VariableDeclarator" && n.id?.type === "Identifier" && isComp(n.id.name)) return n.id.name;
  if (n.type === "ObjectProperty" && n.key?.type === "Identifier" && isComp(n.key.name) && parent) return n.key.name;
  return undefined;
}

/** First literal navigation target inside an attribute value, e.g. onPress={() => env.go('commands')}. */
function navLiteral(v: N | null): string | undefined {
  if (!v) return;
  if (v.type === "StringLiteral") return v.value;
  let found: string | undefined;
  const visit = (x: any) => {
    if (found || !x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(visit);
    if (x.type === "CallExpression") {
      const c = x.callee;
      const name = c.type === "Identifier" ? c.name : c.type === "MemberExpression" && c.property?.type === "Identifier" ? c.property.name : undefined;
      const a0 = x.arguments?.[0];
      if (name && NAV_CALLS.has(name) && a0?.type === "StringLiteral") { found = a0.value; return; }
      if (name && NAV_CALLS.has(name) && a0?.type === "TemplateLiteral" && a0.expressions.length === 0) { found = a0.quasis[0].value.cooked; return; }
    }
    for (const k in x) if (k !== "loc" && k !== "start" && k !== "end") visit(x[k]);
  };
  visit(v.type === "JSXExpressionContainer" ? v.expression : v);
  return found;
}

export function stampJsx(code: string, relFile: string): { code: string; map: any } | null {
  if (!/<[A-Za-z]/.test(code)) return null;
  let ast: any;
  try {
    ast = parse(code, { sourceType: "module", plugins: ["jsx", "typescript"], errorRecovery: true });
  } catch {
    return null; // let the real compiler report syntax errors
  }
  const s = new MagicString(code);
  let count = 0;
  const owners: string[] = [];
  const walk = (n: any, parent?: any) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) walk(c, parent); return; }
    if (typeof n.type !== "string") return;
    const own = ownerName(n, parent);
    if (own) owners.push(own);
    if (n.type === "JSXOpeningElement") {
      const name = jsxName(n.name);
      const attrs: N[] = n.attributes ?? [];
      const has = attrs.some((a) => a.type === "JSXAttribute" && a.name?.name === "data-uilab-src");
      if (!SKIP.has(name) && !has) {
        const { line, column } = n.loc.start;
        const owner = owners[owners.length - 1];
        const label = owner && owner !== name ? `${owner} › ${name}` : name;
        let nav: string | undefined;
        for (const a of attrs) if (a.type === "JSXAttribute" && NAV_ATTRS.has(a.name?.name)) nav ??= navLiteral(a.value);
        // After the type arguments of a generic component (<Table<Row> …>), not between the name and them.
        const at = (n.typeArguments ?? n.typeParameters)?.end ?? n.name.end;
        s.appendLeft(at, ` data-uilab-src="${esc(`${relFile}:${line}:${column + 1}`)}" data-uilab-name="${esc(label)}"${nav ? ` data-uilab-nav="${esc(nav)}"` : ""}`);
        count++;
      }
    }
    for (const k in n) {
      if (k === "loc" || k === "start" || k === "end" || k === "extra" || k === "comments" || k === "leadingComments" || k === "trailingComments") continue;
      const v = n[k];
      if (v && typeof v === "object") walk(v, n);
    }
    if (own) owners.pop();
  };
  walk(ast.program);
  if (!count) return null;
  return { code: s.toString(), map: s.generateMap({ hires: true, source: relFile, includeContent: true }) };
}
