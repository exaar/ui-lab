// Visual editor direct path (PLAN #49): literal JSX edits at a stamp, everything else left for the agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyDirect, type EditSpec, type Change } from "../src/edit.ts";
import { groupOf, setClass } from "../src/tw.ts";

const anchor = { frameId: "f", src: "x", label: "L", tag: "div", domPath: "" };
const repo = (files: Record<string, string>) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-edit-"));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  return { d, read: (f: string) => fs.readFileSync(path.join(d, f), "utf8") };
};
const pad = (tw: string): Change => ({ prop: "padding", label: "Padding", from: "8px", to: "24px", css: { padding: "24px" }, tw, group: "p" });
const color = (tw: string): Change => ({ prop: "color", label: "Color", from: "", to: tw, css: {}, tw, group: "text-color" });

test("tailwind groups tell size, colour and alignment apart", () => {
  assert.equal(groupOf("text-sm"), "font-size");
  assert.equal(groupOf("text-red-500"), "text-color");
  assert.equal(groupOf("text-center"), "text-align");
  assert.equal(groupOf("text-display", ["display"]), "font-size");
  assert.equal(groupOf("text-[13px]"), "font-size");
  assert.equal(groupOf("text-[#fff]"), "text-color");
  assert.equal(groupOf("border"), "border-width");
  assert.equal(groupOf("border-zinc-700"), "border-color");
  assert.equal(groupOf("border-t"), null);
  assert.equal(groupOf("hover:bg-red-500"), null);
  assert.equal(groupOf("max-w-md"), "max-w");
  assert.equal(groupOf("mx-auto"), "mx");
  assert.equal(setClass("flex px-2 pl-4 hover:p-8 p-1 text-sm", "p-6", "p"), "flex p-6 hover:p-8 text-sm");
  assert.equal(setClass("text-sm text-zinc-400", "text-white", "text-color"), "text-sm text-white");
});

test("a literal className is rewritten at the stamp; this instance vs every instance", () => {
  const { d, read } = repo({
    "src/Card.tsx": `export function Card({ className, children }: any) {\n  return <div className={cn("rounded-lg p-2", className)}>{children}</div>;\n}\n`,
    "src/App.tsx": `export function App() {\n  return (\n    <main>\n      <Card className="text-zinc-400">Hi</Card>\n      <p className='text-sm'>x</p>\n    </main>\n  );\n}\n`,
  });
  const levels = [{ src: "src/Card.tsx:2:10", label: "Card › div", count: 1, comp: false }, { src: "src/App.tsx:4:7", label: "App › Card", count: 1, comp: true }];
  const specs: EditSpec[] = [
    { anchor, scope: "all", levels, changes: [pad("p-6")] },
    { anchor, scope: "instance", levels, changes: [color("text-white")], text: { from: "Hi", to: "Hello" } },
    { anchor, scope: "instance", levels: [{ src: "src/App.tsx:5:7", label: "p", count: 1, comp: false }], changes: [pad("p-4")] },
  ];
  const r = applyDirect(d, specs);
  assert.deepEqual(r.rest, [], JSON.stringify(r.rest));
  assert.match(read("src/Card.tsx"), /cn\("rounded-lg p-6", className\)/);
  assert.match(read("src/App.tsx"), /<Card className="text-white">Hello<\/Card>/);
  assert.match(read("src/App.tsx"), /<p className='text-sm p-4'>x<\/p>/);
  assert.equal(r.done.length, 4);
});

test("conditional classes, lists and unstamped elements go to the agent", () => {
  const { d, read } = repo({
    "src/List.tsx": `export const List = ({ items, on }: any) => (\n  <ul>{items.map((i: any) => <li key={i} className={cn("p-2", on && "p-4")}>{i}</li>)}</ul>\n);\n`,
  });
  const before = read("src/List.tsx");
  const li = { src: `src/List.tsx:2:${before.split("\n")[1].indexOf("<li") + 1}`, label: "List › li", count: 3, comp: false };
  const r = applyDirect(d, [
    { anchor, scope: "instance", levels: [li], changes: [pad("p-6")] },
    { anchor, scope: "all", levels: [li], changes: [pad("p-6")] },
    { anchor: { ...anchor, src: "dom:#x" }, scope: "instance", changes: [{ prop: "color", label: "Color", from: "", to: "red", css: { color: "red" } }] },
  ]);
  assert.equal(read("src/List.tsx"), before);
  assert.equal(r.rest.length, 3);
  assert.match(String((r.rest[0] as any).why), /list/);
  assert.match(String((r.rest[1] as any).why), /conditional/);
});

test("literal siblings reorder in the source", () => {
  const { d, read } = repo({
    "src/Nav.tsx": `export const Nav = () => (\n  <nav>\n    <a className="a">One</a>\n    <a className="b">Two</a>\n    <a className="c">Three</a>\n  </nav>\n);\n`,
  });
  const sib = (l: number) => ({ src: `src/Nav.tsx:${l}:5`, label: "a" });
  const r = applyDirect(d, [{ anchor, scope: "instance", levels: [], changes: [], move: { from: 2, to: 0, siblings: [sib(3), sib(4), sib(5)] } }]);
  assert.deepEqual(r.rest, []);
  assert.match(read("src/Nav.tsx"), /<a className="c">Three<\/a>\n    <a className="a">One<\/a>\n    <a className="b">Two<\/a>/);
});

test("remove: a literal child goes with its line; one inside an expression or a list goes to the agent", () => {
  const { d, read } = repo({
    "src/App.tsx": `export function App({ on }: any) {\n  return (\n    <main>\n      <h1>Title</h1>\n      <p>Gone</p>\n      {on && <b>Maybe</b>}\n    </main>\n  );\n}\n`,
  });
  const r = applyDirect(d, [
    { anchor, scope: "instance", levels: [{ src: "src/App.tsx:5:7", label: "p", count: 1, comp: false }], changes: [], remove: true },
    { anchor, scope: "instance", levels: [{ src: "src/App.tsx:6:14", label: "b", count: 1, comp: false }], changes: [], remove: true },
  ]);
  assert.equal(read("src/App.tsx"), `export function App({ on }: any) {\n  return (\n    <main>\n      <h1>Title</h1>\n      {on && <b>Maybe</b>}\n    </main>\n  );\n}\n`);
  assert.equal(r.rest.length, 1);
  assert.equal(r.rest[0].remove, true);
  assert.match((r.rest[0] as any).why.join(), /expression/);
});

test("an agent option's class without a group is placed by its own group", () => {
  const { d, read } = repo({ "src/App.tsx": `export const A = () => <div className="p-2 bg-zinc-800">x</div>;\n` });
  const r = applyDirect(d, [{ anchor, scope: "instance", levels: [{ src: "src/App.tsx:1:24", label: "div", count: 1, comp: false }],
    changes: [{ prop: "look:0", label: "Background", from: "", to: "bg-emerald-500", css: { "background-color": "#10b981" }, tw: "bg-emerald-500" }] }]);
  assert.deepEqual(r.rest, []);
  assert.match(read("src/App.tsx"), /className="p-2 bg-emerald-500"/);
});
