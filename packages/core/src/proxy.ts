// The lab's front door for a project whose dev server the lab doesn't build itself (Next, any web project): core's
// frame data first, then the project's own server or a folder of files, with the frame bridge injected into every HTML
// page. Used by adapter-next and adapter-web (docs/adapters.md).
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";

type Mw = (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;

export interface ProxyOptions {
  port: number; host: string; bridgeCode: string; root: string; log: (s: string) => void;
  /** Where requests go: the project's server on this port, or files from a folder (`static`). */
  upstream: (req: http.IncomingMessage) => { port: number } | { static: string } | { placeholder: string };
  middleware?: Mw;
  cookie?: string;
  /** Paths answered with an empty 200 (analytics). A trailing `*` matches a prefix. */
  blank?: string[];
  /** How the bridge goes into HTML. "async": an async external script right after <head> (React 19 hydration skips
   *  those; an inline one breaks it). "inline": an inline script first in <head>, so it runs before any app code
   *  (catches the app's own DOM writes). */
  inject: "async" | "inline";
  /** Drop Content-Security-Policy (headers and <meta>) so the bridge may run. Inside the lab only. */
  stripCsp?: boolean;
  /** Label in logs and error pages. */
  name: string;
  /** Arguments the bridge is called with, as JS source (e.g. `undefined, { sites: true }`). */
  bridgeArgs?: string;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8", ".map": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm",
};

const CSP_META = /<meta[^>]+http-equiv\s*=\s*["']?content-security-policy(-report-only)?["']?[^>]*>/gi;

export async function startProxy(o: ProxyOptions): Promise<{ url: string; close: () => Promise<void> }> {
  const bridgeJs = `(${o.bridgeCode})(${o.bridgeArgs ?? ""});`;
  // An inline bridge must not end its own <script>: escape "</" inside it.
  const snippet = o.inject === "async" ? `<script async src="/__uilab/bridge.js"></script>` : `<script>${bridgeJs.replace(/<\//g, "<\\/")}</script>`;
  const withCookie = (h: http.IncomingHttpHeaders) => { if (o.cookie) h.cookie = [h.cookie, o.cookie].filter(Boolean).join("; "); };
  const fixHtml = (s: string) => (o.stripCsp ? s.replace(CSP_META, "") : s);
  const dropCsp = (h: http.OutgoingHttpHeaders | http.IncomingHttpHeaders) => {
    if (!o.stripCsp) return;
    for (const k of Object.keys(h)) if (/^content-security-policy/i.test(k)) delete h[k];
  };

  /** Stream an HTML body with the bridge right after <head> (or first, without a head). */
  const writeHtml = (res: http.ServerResponse, status: number, headers: http.OutgoingHttpHeaders, src: NodeJS.ReadableStream | string) => {
    // Own process for the frame (PLAN #133): same site as the lab, so only an origin-keyed cluster isolates it.
    const h: http.OutgoingHttpHeaders = { ...headers, "origin-agent-cluster": "?1" };
    delete h["content-length"];
    dropCsp(h);
    res.writeHead(status, h);
    if (typeof src === "string") return void res.end(inject(src));
    let pending = "", injected = false;
    src.setEncoding?.("utf8");
    src.on("data", (chunk: string) => {
      if (injected) return void res.write(o.stripCsp ? fixHtml(chunk) : chunk);
      pending += chunk;
      const m = /<head[^>]*>/i.exec(pending);
      if (m || pending.length > 65536) { res.write(inject(pending)); injected = true; pending = ""; }
    });
    src.on("end", () => res.end(injected ? undefined : inject(pending)));
    src.on("error", () => res.destroy());
  };
  function inject(html: string) {
    const s = fixHtml(html);
    const m = /<head[^>]*>/i.exec(s);
    return m ? s.slice(0, m.index + m[0].length) + snippet + s.slice(m.index + m[0].length) : snippet + s;
  }

  const forward = (req: http.IncomingMessage, res: http.ServerResponse, port: number) => {
    const headers = { ...req.headers, "accept-encoding": "identity" };
    withCookie(headers);
    const up = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers }, (ur) => {
      const type = String(ur.headers["content-type"] ?? "");
      if (!type.includes("text/html")) {
        const h = { ...ur.headers };
        dropCsp(h);
        res.writeHead(ur.statusCode ?? 502, h);
        ur.pipe(res);
        return;
      }
      writeHtml(res, ur.statusCode ?? 200, ur.headers, ur);
    });
    up.on("error", (e) => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/html; charset=utf-8" });
      res.end(page(`${o.name}: the project's server doesn't answer`, `${e.message}. The lab shows its state in the top bar (app status).`));
    });
    req.pipe(up);
  };

  const serveFile = (req: http.IncomingMessage, res: http.ServerResponse, dir: string) => {
    const rel = decodeURIComponent((req.url ?? "/").split("?")[0].split("#")[0]);
    const base = path.resolve(dir);
    let file = path.resolve(base, "." + rel);
    if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return void res.end(); }
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { /* 404 below */ }
    if (!fs.existsSync(file)) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      return void res.end(page(`${o.name}: not found`, `${rel} is not in ${path.relative(o.root, base) || "."}/ (the build output). Has the build run? See the app status in the top bar.`));
    }
    const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    if (type.startsWith("text/html")) return writeHtml(res, 200, { "content-type": type, "cache-control": "no-store" }, fs.readFileSync(file, "utf8"));
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  };

  const server = http.createServer((req, res) => {
    const p = (req.url ?? "/").split("?")[0];
    if (p === "/__uilab/bridge.js") {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      return void res.end(bridgeJs);
    }
    if (o.blank?.some((b) => (b.endsWith("*") ? p.startsWith(b.slice(0, -1)) : p === b))) {
      res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/plain", "cache-control": "no-store" });
      return void res.end("");
    }
    if (p === "/__uilab/health") {
      res.setHeader("content-type", "application/json");
      return void res.end(JSON.stringify({ ok: true, root: o.root }));
    }
    const go = () => {
      const u = o.upstream(req);
      if ("port" in u) return forward(req, res, u.port);
      if ("static" in u) return serveFile(req, res, u.static);
      // Not running (not set up, starting, failed): any HTML request gets a page that says so, with the bridge.
      const html = /text\/html|\*\/\*/.test(String(req.headers.accept ?? "")) || !path.extname(p);
      if (!html) { res.writeHead(503, { "content-type": "text/plain" }); return void res.end(u.placeholder); }
      writeHtml(res, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, page(o.name, u.placeholder));
    };
    if (o.middleware) o.middleware(req, res, go);
    else go();
  });

  // HMR websockets and anything else that upgrades: raw pipe to the project's server.
  server.on("upgrade", (req, socket, head) => {
    const u = o.upstream(req);
    if (!("port" in u)) return void socket.destroy();
    const headers = { ...req.headers };
    withCookie(headers);
    const up = net.connect(u.port, "127.0.0.1", () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined) lines.push(`${k}: ${x}`);
      up.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    const kill = () => { socket.destroy(); up.destroy(); };
    up.on("error", kill);
    socket.on("error", kill);
  });

  let port = o.port;
  for (;;) {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once("error", resolve);
      server.listen(port, o.host, () => { server.off("error", resolve); resolve(null); });
    });
    if (!err) break;
    if (err.code !== "EADDRINUSE" || port > o.port + 20) throw err;
    port++;
  }
  o.log(`${o.name}: lab door http://${o.host}:${port}`);
  return {
    url: `http://${o.host}:${port}`,
    close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

/** A small self-contained page (dark, like the lab) for states without an app to show. */
function page(title: string, text: string) {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#111113;color:#a1a1aa;font:13px/1.5 ui-sans-serif,system-ui"><div style="max-width:420px;padding:24px"><div style="color:#e4e4e7;font-weight:600;margin-bottom:6px">${esc(title)}</div><div style="white-space:pre-wrap">${esc(text)}</div></div></body></html>`;
}
