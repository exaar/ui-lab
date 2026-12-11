// The uilab Vite plugin, injected into the TARGET project's own dev server. Three jobs:
//  1. stamp JSX with source locations (pre-transform, project files only)
//  2. inject the frame bridge into every HTML page
//  3. host agent-authored frames at /__uilab/frame.html?file=…&state=…
import fs from "node:fs";
import path from "node:path";
import { stampJsx } from "./stamp.ts";

const FRAME_PREFIX = "/@uilab-frame/";
// The entry's id must not end in .tsx: @vitejs/plugin-react would wrap the virtual module in React Refresh and
// make it import itself by its \0 id, which no browser can resolve.
const VIRTUAL = "\0uilab-frame:";
const ENTRY = ".uilab-entry";

export function uilabPlugins(opts: { root: string; bridgeCode: string; middleware?: (req: any, res: any, next: () => void) => void }): any[] {
  const root = path.resolve(opts.root).replace(/\\/g, "/");
  const rel = (id: string) => path.relative(root, id).replace(/\\/g, "/");
  const inProject = (id: string) => {
    const p = id.replace(/\\/g, "/");
    return p.startsWith(root + "/") && !p.includes("/node_modules/");
  };

  const stamp = {
    name: "uilab:stamp",
    enforce: "pre",
    transform(code: string, id: string) {
      const file = id.split("?")[0];
      if (!/\.[jt]sx$/.test(file) || !inProject(file)) return null;
      return stampJsx(code, rel(file));
    },
  };

  let server: any;
  // Vite's root (the folder with index.html) may be a subfolder of the project (`root: "src/client"`).
  let appRoot = root;
  const url = (abs: string) => {
    const r = path.relative(appRoot, abs).replace(/\\/g, "/");
    return r.startsWith("..") || path.isAbsolute(r) ? "/@fs/" + abs.replace(/\\/g, "/") : "/" + r;
  };
  const host = {
    name: "uilab:host",
    configResolved(c: any) { appRoot = path.resolve(c.root).replace(/\\/g, "/"); },
    configureServer(s: any) {
      server = s;
      // Frame data first: before Vite's own middlewares (and any proxy in the project's config).
      // Frames get a process of their own (PLAN #133): the lab and its frames are one site (localhost), so the browser
      // would run every frame app on the lab's thread; an origin-keyed agent cluster lets it isolate them.
      s.middlewares.use((_req: any, res: any, next: any) => { res.setHeader("Origin-Agent-Cluster", "?1"); next(); });
      if (opts.middleware) s.middlewares.use(opts.middleware);
      s.middlewares.use(async (req: any, res: any, next: any) => {
        const url = new URL(req.url, "http://x");
        if (url.pathname === "/__uilab/health") {
          res.setHeader("content-type", "application/json");
          return res.end(JSON.stringify({ ok: true, root }));
        }
        if (url.pathname !== "/__uilab/frame.html") return next();
        const file = url.searchParams.get("file") ?? "";
        const abs = path.resolve(root, file);
        if (!inProject(abs) || !fs.existsSync(abs)) {
          res.statusCode = 404;
          return res.end("uilab: frame file not found: " + file);
        }
        // Reuse the project's own index.html head (theme classes, meta, inline boot scripts),
        // swapping its entry module for the frame entry.
        let html = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
        const entry = `${FRAME_PREFIX}${encodeURIComponent(file)}`;
        html = html.replace(/<script\s+type=["']module["'][^>]*src=["'][^"']+["'][^>]*><\/script>/, `<script type="module" src="${entry}"></script>`);
        html = await s.transformIndexHtml(req.url, html);
        res.setHeader("content-type", "text/html");
        res.end(html);
      });
    },
    transformIndexHtml() {
      return [{ tag: "script", children: `(${opts.bridgeCode})();`, injectTo: "head-prepend" }];
    },
    resolveId(id: string) {
      if (id.startsWith(FRAME_PREFIX)) return VIRTUAL + decodeURIComponent(id.slice(FRAME_PREFIX.length)) + ENTRY;
      return null;
    },
    load(id: string) {
      if (!id.startsWith(VIRTUAL) || !id.endsWith(ENTRY)) return null;
      const file = id.slice(VIRTUAL.length, -ENTRY.length).replace(/\\/g, "/");
      const abs = path.isAbsolute(file) ? file : path.join(root, file);
      const order = [...fs.readFileSync(abs, "utf8").matchAll(/^export\s+(?:const|function|let)\s+(\w+)/gm)].map((m) => m[1]);
      return frameEntry(url(abs), order);
    },
  };
  void server;
  return [stamp, host];
}

/** Renders every named export (state) of a frame file as a labeled sheet; ?state=X renders one. A state that
 *  throws shows its error in place (and on the frame in the lab) instead of blanking the whole sheet. */
function frameEntry(fileUrl: string, order: string[]) {
  return `
import { Component, createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import * as F from ${JSON.stringify(fileUrl)};
const meta = F.default || {};
const only = new URLSearchParams(location.search).get("state");
const order = ${JSON.stringify(order)};
const states = Object.entries(F).filter(([k, v]) => k !== "default" && typeof v === "function" && (!only || k === only))
  .sort((a, b) => (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999));
const Wrap = meta.wrapper || Fragment;
class Guard extends Component {
  state = { e: null };
  static getDerivedStateFromError(e) { return { e }; }
  componentDidCatch(e) { window.__uilabError?.(\`\${this.props.name}: \${e?.message ?? e}\`); }
  render() {
    return this.state.e ? h("pre", { style: { color: "#f87171", font: "12px/1.45 ui-monospace,monospace", whiteSpace: "pre-wrap", margin: 0 } },
      \`\${this.props.name} failed to render:\\n\${this.state.e?.message ?? this.state.e}\`) : this.props.children;
  }
}
const label = { font: "600 11px/1.4 ui-sans-serif,system-ui", letterSpacing: ".06em", textTransform: "uppercase", opacity: 0.45, margin: "0 0 10px" };
function Sheet() {
  return h(Wrap, null, h("div", { style: { display: "flex", flexDirection: meta.layout === "row" ? "row" : "column", flexWrap: "wrap", gap: meta.gap ?? 28, padding: meta.padding ?? 20 } },
    states.map(([k, S]) => h("section", { key: k, "data-uilab-state": k, style: { ...(meta.layout === "row" ? { flex: "1 1 0" } : null), ...(meta.stateHeight ? { height: meta.stateHeight, display: "flex", flexDirection: "column" } : null) } },
      states.length > 1 || meta.labels ? h("div", { style: label }, S.storyName || k) : null,
      meta.stateHeight ? h("div", { style: { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" } }, h(Guard, { name: k }, h(S))) : h(Guard, { name: k }, h(S))))));
}
const el = document.getElementById(meta.rootId || "root") || document.body.appendChild(document.createElement("div"));
createRoot(el).render(h(Sheet));
if (import.meta.hot) import.meta.hot.accept();
`;
}
