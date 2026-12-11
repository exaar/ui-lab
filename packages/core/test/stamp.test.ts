// Source stamping (adapter-react-vite/src/stamp.ts, also Next's loader): attributes land where JSX allows them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stampJsx } from "../../adapter-react-vite/src/stamp.ts";

test("generic components: the stamp goes after the type arguments", () => {
  const code = `export function V() { return <><Segmented<Show> value={v} /><DataTable<Row, string> rows={r}></DataTable></>; }`;
  const out = stampJsx(code, "src/V.tsx")!.code;
  assert.match(out, /<Segmented<Show> data-uilab-src="src\/V\.tsx:1:\d+"/);
  assert.match(out, /<DataTable<Row, string> data-uilab-src=/);
  assert.doesNotMatch(out, /data-uilab-name="[^"]*"</, "nothing between an attribute and a type argument");
});
