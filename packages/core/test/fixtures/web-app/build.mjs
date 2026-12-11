// node build.mjs <out dir>: inlines src/app.js and the data into src/index.html → <out>/index.html.
import fs from "node:fs";
import path from "node:path";
const out = process.argv[2];
const items = process.env.EMPTY ? [] : ["Rent", "Groceries", "Taxi"];
const tpl = fs.readFileSync("src/index.html", "utf8");
const js = fs.readFileSync("src/app.js", "utf8");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), tpl.replace("__DATA__", JSON.stringify({ items })).replace("/*__JS__*/", js));
console.log("built", out);
