// Self-contained script that runs INSIDE a frame. Serialized with toString(), so no imports/closures.
// Demo frames pass the frame id; real frames (served by the adapter's dev server) get it from the iframe's name.
/* eslint-disable */
export function uilabBridge(frameIdArg?: string, opts?: { /** record which script line inserted each element (stacks without source stamps) */ sites?: boolean }) {
  const frameId = frameIdArg || window.name;
  // Frame data variant (PLAN #25): the lab puts ?uilab-variant= in the frame URL; every API call the app
  // makes carries it as a header, so the dev server answers from that variant's fixtures. Captured once
  // at boot: the app's own pushState may drop the query. Runs top-level too (screenshots, phone).
  const variant = new URLSearchParams(location.search).get("uilab-variant");
  if (variant && !(window as any).__uilabVariant) {
    (window as any).__uilabVariant = true;
    const origFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!h.has("x-uilab-variant")) h.set("x-uilab-variant", variant);
      if (frameId) h.set("x-uilab-frame", frameId); // lets the lab show which frame asked for data nobody recorded
      return origFetch(input, { ...init, headers: h });
    };
    const origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...a: any[]) {
      (origOpen as any).apply(this, a);
      try { this.setRequestHeader("x-uilab-variant", variant); if (frameId) this.setRequestHeader("x-uilab-frame", frameId); } catch { /* not opened */ }
    } as any;
  }
  if (!frameId || window.parent === window || (window as any).__uilabBridge) return;
  (window as any).__uilabBridge = true;
  // ── Insert sites (PLAN #69): with no source stamps, the next best link to the code is the script line that put an
  //    element into the page. Every DOM insertion API records its caller's location for the elements it inserts.
  const sites = new WeakMap<Node, string>();
  if (opts?.sites) {
    const caller = () => {
      const lim = (Error as any).stackTraceLimit;
      (Error as any).stackTraceLimit = 4;
      const st = new Error().stack ?? "";
      (Error as any).stackTraceLimit = lim;
      // Frames with a location: [0] caller(), [1] the wrapper below, [2] whoever called the DOM API.
      const line = st.split("\n").filter((l) => /:\d+:\d+\)?\s*$/.test(l))[2] ?? "";
      const m = line.match(/((?:https?|file):\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/);
      return m ? `${m[1]}:${m[2]}:${m[3]}` : null;
    };
    const mark = (nodes: Iterable<Node> | ArrayLike<Node>, site: string | null) => { if (site) for (const n of Array.from(nodes as ArrayLike<Node>)) if (n.nodeType === 1 && !sites.has(n)) sites.set(n, site); };
    const wrapSetter = (proto: any, prop: string) => {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (!d?.set) return;
      Object.defineProperty(proto, prop, { ...d, set(this: Element, v: unknown) { const s = caller(); d.set!.call(this, v); if (prop === "innerHTML") mark(this.children, s); } });
    };
    wrapSetter(Element.prototype, "innerHTML");
    const wrap = (proto: any, name: string, nodesOf: (args: any[], self: any, ret: any) => Iterable<Node> | ArrayLike<Node>) => {
      const orig = proto[name];
      if (typeof orig !== "function") return;
      proto[name] = function (this: any, ...args: any[]) { const s = caller(); const r = orig.apply(this, args); try { mark(nodesOf(args, this, r), s); } catch { /* never break the app */ } return r; };
    };
    const nodeArgs = (a: any[]) => a.filter((x) => x instanceof Node).flatMap((x) => (x.nodeType === 11 ? Array.from((x as DocumentFragment).childNodes) : [x]));
    wrap(Node.prototype, "appendChild", (a) => [a[0]]);
    wrap(Node.prototype, "insertBefore", (a) => [a[0]]);
    wrap(Node.prototype, "replaceChild", (a) => [a[0]]);
    for (const n of ["append", "prepend", "replaceChildren", "before", "after", "replaceWith"]) wrap(Element.prototype, n, nodeArgs);
    wrap(Element.prototype, "insertAdjacentElement", (a) => [a[1]]);
    const origAdj = Element.prototype.insertAdjacentHTML;
    Element.prototype.insertAdjacentHTML = function (this: Element, where: InsertPosition, html: string) {
      const s = caller();
      const box = /^(beforebegin|afterend)$/i.test(where) ? this.parentElement : this;
      const before = new Set(box ? Array.from(box.children) : []);
      origAdj.call(this, where, html);
      if (box) mark(Array.from(box.children).filter((e) => !before.has(e)), s);
    };
  }
  /** Nearest recorded insert site at or above an element. */
  const siteOf = (el: Element | null): string | undefined => { for (let e = el; e && e !== document.body; e = e.parentElement) { const s = sites.get(e); if (s) return s; } return undefined; };
  const ACCENT = "#8b7bff";
  let mode: "inspect" | "pan" | "interact" = "inspect";
  /** Comment/Edit mode (PLAN #99, "inspect"): pick elements, preview edits, text in place, drag among siblings, resize. */
  const picking = () => mode === "inspect";
  let pins: { n: number; src: string; status: string }[] = [];
  let selectedSrc: string | null = null;
  let highlightSrc: string | null = null;
  const post = (m: Record<string, unknown>) => parent.postMessage({ uilab: 1, frameId, ...m }, "*");
  // A frame whose app crashed is blank: say why (the lab shows it on the frame). Frame sheets report the errors
  // their per-state boundaries catch through __uilabError.
  const errors = new Set<string>();
  const reportError = (msg: string) => {
    const m = msg.replace(/^Uncaught\s+/, "").slice(0, 300);
    if (!m || errors.has(m) || errors.size >= 5) return;
    errors.add(m);
    post({ type: "error", message: m });
  };
  (window as any).__uilabError = reportError;
  addEventListener("error", (e) => reportError(String(e.error?.message ?? e.message ?? "")));
  // A script that fails to load (a module whose import graph has a 404/500 somewhere) leaves the page blank with no
  // runtime error at all; its error event doesn't bubble, so catch it in the capture phase.
  addEventListener("error", (e) => {
    const t = e.target as HTMLScriptElement | null;
    if (t && t !== (window as any) && t.tagName === "SCRIPT") reportError(`App code failed to load: ${t.src || "inline script"} (it or one of its imports answers with an error, see the dev server)`);
  }, true);
  addEventListener("unhandledrejection", (e) => reportError(String((e.reason as any)?.message ?? e.reason ?? "")));
  // A frame's app must never pull keyboard focus out of the lab. Modals (React Aria FocusScope `contain`,
  // focus traps) answer a blur by calling el.focus() again, and focus() inside an iframe moves the
  // window's focus into the frame: the lab's comment box lost every keystroke while a dialog was open.
  // Programmatic focus is only honoured while this frame already holds focus (the user is in it).
  const origFocus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (this: HTMLElement, opts?: FocusOptions) {
    if (!document.hasFocus()) return;
    return origFocus.call(this, opts);
  };
  // The query is part of a route (Next: /tools/crm?tab=log); the lab's own uilab-variant is not.
  const here = () => {
    const q = new URLSearchParams(location.search);
    q.delete("uilab-variant");
    const s = q.toString();
    return location.pathname + (s ? "?" + s : "") + location.hash;
  };
  let lastHere = here();
  const bootHere = lastHere;
  const bootAt = performance.now();
  let toldCurrent = false;
  let lastClick: { src: string | null; label?: string; t: number } = { src: null, t: 0 };
  let learned: { src: string; to: string }[] = [];
  /** Every route and alias of the project's page frames (from the lab). */
  let pageNames: string[] = [];

  // All lab overlays live in one root outside the app's DOM; mutations inside it are ignored.
  const uiRoot = document.createElement("uilab-overlay");
  uiRoot.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483640;display:block";
  // Last child of <body>: React 19 skips unknown trailing body nodes when it hydrates server HTML (Next),
  // while an extra child of <html> breaks hydration. The bridge runs in <head>, so wait for <body>.
  // Mode cursor via a stylesheet inside the overlay, never an inline style on <html> (hydration mismatch).
  const cursorCss = document.createElement("style");
  uiRoot.appendChild(cursorCss);
  const mount = () => document.body.appendChild(uiRoot);
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
  const mk = (css: string) => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;pointer-events:none;box-sizing:border-box;" + css;
    uiRoot.appendChild(d);
    return d;
  };
  const hoverBox = mk(`border:1.5px solid ${ACCENT};background:${ACCENT}14;border-radius:4px;display:none;transition:all 90ms cubic-bezier(.2,.8,.2,1)`);
  const hoverTag = mk(`background:${ACCENT};color:#fff;font:600 10px/16px ui-sans-serif,system-ui;padding:0 6px;border-radius:4px;display:none;white-space:nowrap`);
  const selBox = mk(`border:2px solid ${ACCENT};border-radius:4px;display:none;box-shadow:0 0 0 4px ${ACCENT}33`);
  const hiBox = mk(`border:2px dashed #ffb547;border-radius:4px;display:none;background:#ffb5471a`);
  const pinLayer = mk("inset:0;");

  // ── Element → JSX resolution ────────────────────────────────────────────────────────────────
  // A "hit" is one stamped JSX level for a DOM node. Stamps reach the DOM directly for host elements,
  // but a project component that doesn't forward props (e.g. <Key id="home" …>) swallows its usage-site
  // stamp. For React we walk the fiber tree: every stamped JSX level above the node, nearest first.
  // Resolved levels are marked on their host element (data-uilab-alias) so find() can locate them later.
  type Hit = { el: HTMLElement; src: string; name: string; fiber?: any };
  const fiberOf = (el: Element): any => { for (const k in el) if (k.startsWith("__reactFiber$")) return (el as any)[k]; return null; };
  const hostOf = (f: any): HTMLElement | null => { let c = f; while (c) { if (c.stateNode instanceof HTMLElement) return c.stateNode; c = c.child; } return null; };
  const alias = (el: HTMLElement, src: string) => {
    if (el.dataset.uilabSrc === src) return;
    const cur = (el.getAttribute("data-uilab-alias") || "").split(" ").filter(Boolean);
    if (!cur.includes(src)) el.setAttribute("data-uilab-alias", [...cur, src].join(" "));
  };
  const chainAt = (t: EventTarget | null, max = 8): Hit[] => {
    if (!(t instanceof Element)) return [];
    const out: Hit[] = [];
    let f = fiberOf(t);
    while (f && out.length < max) {
      const p = f.memoizedProps;
      const src = p && typeof p === "object" ? p["data-uilab-src"] : undefined;
      if (typeof src === "string" && !out.some((h) => h.src === src)) {
        const el = f.stateNode instanceof HTMLElement ? f.stateNode : hostOf(f);
        if (el) { alias(el, src); out.push({ el, src, name: p["data-uilab-name"] || src, fiber: f }); }
      }
      f = f.return;
    }
    if (out.length) return out;
    // Not React (or no fiber): DOM stamps only.
    let e: Element | null = t.closest("[data-uilab-src]");
    while (e && out.length < max) {
      const h = e as HTMLElement;
      out.push({ el: h, src: h.dataset.uilabSrc!, name: h.dataset.uilabName || h.tagName.toLowerCase() });
      e = h.parentElement?.closest("[data-uilab-src]") ?? null;
    }
    if (out.length) return out;
    // No source stamps at all (any web project, PLAN #69): the element and its ancestors by CSS selector.
    for (let d: Element | null = t; d && d !== document.body && d !== document.documentElement && out.length < max; d = d.parentElement) {
      if (d.tagName === "UILAB-OVERLAY" || !(d instanceof HTMLElement || d instanceof SVGElement)) continue;
      out.push({ el: d as HTMLElement, src: "dom:" + cssPath(d), name: domName(d) });
    }
    return out;
  };
  /** A selector that finds this element again after a reload: an id, else stable attributes, else tag.class:nth-of-type
   *  from the nearest ancestor with an id. */
  const cssPath = (el: Element): string => {
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      if (e.id && !/\d{4,}|^:/.test(e.id) && document.querySelectorAll("#" + CSS.escape(e.id)).length === 1) { parts.unshift("#" + CSS.escape(e.id)); break; }
      if (e === document.body) { parts.unshift("body"); break; }
      const tag = e.tagName.toLowerCase();
      const cls = [...e.classList].filter((c) => /^[a-zA-Z][\w-]*$/.test(c) && !/\d{3,}/.test(c)).slice(0, 2).map((c) => "." + CSS.escape(c)).join("");
      const sibs = e.parentElement ? [...e.parentElement.children].filter((s) => s.tagName === e!.tagName) : [];
      parts.unshift(tag + cls + (sibs.length > 1 ? `:nth-of-type(${sibs.indexOf(e) + 1})` : ""));
    }
    return parts.join(" > ");
  };
  const domName = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    const cls = [...el.classList].find((c) => /^[a-zA-Z][\w-]*$/.test(c));
    const label = el.getAttribute("aria-label") || (el.children.length === 0 ? (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24) : "");
    return `${tag}${cls ? "." + cls : ""}${label ? ` “${label}”` : ""}`;
  };
  const isDom = (id: string | null | undefined) => !!id && id.startsWith("dom:");
  const hitAt = (t: EventTarget | null): Hit | null => chainAt(t, 1)[0] ?? null;
  // Inspect sees through pointer-events:none (disabled buttons, decorative layers inside the hit):
  // descend from the real target to the deepest child box under the pointer.
  const deepAt = (t: EventTarget | null, x: number, y: number): Element | null => {
    if (!(t instanceof Element)) return null;
    let cur: Element = t;
    for (let guard = 0; guard < 40; guard++) {
      let next: Element | null = null;
      for (let i = cur.children.length - 1; i >= 0; i--) {
        const c = cur.children[i];
        if (c.tagName === "UILAB-OVERLAY") continue;
        const r = c.getBoundingClientRect();
        if (r.width && r.height && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) { next = c; break; }
      }
      if (!next) return cur;
      cur = next;
    }
    return cur;
  };
  const inspectTarget = (e: MouseEvent) => deepAt(e.target, e.clientX, e.clientY);
  const sel$ = (src: string) => `[data-uilab-src="${CSS.escape(src)}"],[data-uilab-alias~="${CSS.escape(src)}"]`;

  // One JSX location can render many elements (lists, tabs). Flows need the instance: "src::key".
  const instKey = (el: HTMLElement) => (el.getAttribute("aria-label") || (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40));
  const idOf = (h: Hit) => {
    if (isDom(h.src)) return h.src; // a selector is already instance-precise
    const all = document.querySelectorAll(sel$(h.src));
    if (all.length < 2) return h.src;
    const k = instKey(h.el);
    return k ? `${h.src}::${k}` : `${h.src}::#${[...all].indexOf(h.el)}`;
  };
  const hostId = (el: HTMLElement) => {
    const own = el.dataset.uilabSrc;
    if (!own) return document.querySelector("[data-uilab-src]") ? undefined : "dom:" + cssPath(el);
    const all = document.querySelectorAll(`[data-uilab-src="${CSS.escape(own)}"]`);
    const k = instKey(el);
    return all.length < 2 ? own : k ? `${own}::${k}` : `${own}::#${[...all].indexOf(el)}`;
  };
  const find = (id: string | null): HTMLElement | null => {
    if (!id) return null;
    if (isDom(id)) { try { return document.querySelector<HTMLElement>(id.slice(4).split("::")[0]); } catch { return null; } }
    const [src, key] = id.split("::");
    const all = [...document.querySelectorAll<HTMLElement>(sel$(src))];
    // Prefer a visible match: apps often keep inert/hidden copies (ghost tab bars, kept-mounted screens).
    const vis = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest("[inert],[aria-hidden=true]"); };
    const pick = (xs: HTMLElement[]) => xs.find(vis) ?? xs[0] ?? null;
    if (!key) return pick(all);
    if (key.startsWith("#")) return all[Number(key.slice(1))] ?? null;
    return pick(all.filter((e) => instKey(e) === key));
  };
  // What a press "means" for flows: the nearest interactive element, then its stamp.
  const pressed = (t: EventTarget | null): Hit | null => {
    if (!(t instanceof Element)) return null;
    const ia = t.closest('a,button,[role="tab"],[role="button"],[role="link"],[role="menuitem"],[role="option"],[role="switch"]');
    return hitAt(ia ?? t);
  };
  const place = (box: HTMLElement, el: HTMLElement | null) => {
    if (!el) { box.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    box.style.display = "block";
    box.style.left = r.left - 2 + "px"; box.style.top = r.top - 2 + "px";
    box.style.width = r.width + 4 + "px"; box.style.height = r.height + 4 + "px";
  };
  const domPath = (el: Element) => {
    const parts: string[] = [];
    let e: Element | null = el;
    while (e && e !== document.body && parts.length < 6) {
      const cls = (e.getAttribute("class") || "").split(/\s+/).filter(Boolean)[0];
      parts.unshift(e.tagName.toLowerCase() + (cls ? "." + cls : ""));
      e = e.parentElement;
    }
    return parts.join(" > ");
  };
  const color: Record<string, string> = { draft: "#71717a", reopened: "#f87171", failed: "#f87171", sent: ACCENT, in_progress: "#f5a524", needs_answer: "#f5a524", done: "#22c55e" };
  const drawPins = () => {
    pinLayer.innerHTML = "";
    const byEl = new Map<string, number>();
    for (const p of pins) {
      const el = find(p.src);
      if (!el) continue;
      const k = byEl.get(p.src) || 0; byEl.set(p.src, k + 1);
      const r = el.getBoundingClientRect();
      const b = document.createElement("div");
      b.textContent = String(p.n);
      b.style.cssText = `position:absolute;left:${r.right - 10 - k * 18}px;top:${r.top - 9}px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px 9px 9px 2px;background:${color[p.status] || ACCENT};color:#fff;font:700 10px/18px ui-sans-serif,system-ui;text-align:center;box-shadow:0 2px 6px #0006;`;
      pinLayer.appendChild(b);
    }
  };
  const rectOf = (el: HTMLElement | null) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  };
  /** A hash that names an element on this page (`#lists`, a footnote) is a jump inside the page, not a route
   *  (hash routers use `#/x` or `#t=x`, which name no element). */
  const isAnchor = (hash: string) => {
    if (!hash || hash.length < 2 || hash[1] === "/") return false;
    let id = hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* keep raw */ }
    return !!(document.getElementById(id) || document.getElementsByName(id).length);
  };
  // Navigation sources: explicit stamps (data-uilab-nav, from the adapter's static pass) plus
  // any same-origin <a href> the runtime can see. Reported in frame coords so the lab can draw flows.
  const navTarget = (el: Element) => {
    const n = (el as HTMLElement).dataset?.uilabNav;
    if (n) return n;
    const a = el.closest("a[href]") as HTMLAnchorElement | null;
    if (a && a.origin === location.origin) return a.pathname + (isAnchor(a.hash) ? "" : a.hash);
    return null;
  };
  let lastNavs = "";
  const reportNavs = () => {
    const navs: { src: string; label: string; to: string; y: number; text?: string }[] = [];
    const textOf = (el: HTMLElement) => (el.getAttribute("aria-label") || el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40) || undefined;
    const add = (el: HTMLElement, to: string) => {
      const stamped = hitAt(el);
      if (!stamped || !to) return;
      if (el.closest("[inert]")) return; // spacer copies (e.g. a ghost tab bar)
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return; // hidden (e.g. an inactive screen kept mounted)
      const src = idOf(stamped);
      if (navs.some((n) => n.src === src && n.to === to)) return;
      navs.push({ src, label: stamped.name, to, y: Math.round(r.top + r.height / 2), text: textOf(el) });
    };
    document.querySelectorAll<HTMLElement>("[data-uilab-nav], a[href]").forEach((el) => { const to = navTarget(el); if (to) add(el, to); });
    // Tab bars routed in code (onSelectionChange → go(key)) have no static nav target. When one tab's key
    // names a known page, its siblings are pages too: each tab navigates to its own key.
    document.querySelectorAll<HTMLElement>('[role="tablist"]').forEach((list) => {
      const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"][data-key]')];
      if (!tabs.some((t) => pageNames.includes(t.dataset.key!))) return;
      for (const t of tabs) add(t, t.dataset.key!);
      // The tab selected when the frame booted names the page it shows (once; later clicks are Play mode).
      const cur = tabs.find((t) => t.getAttribute("aria-selected") === "true");
      if (!toldCurrent && cur && !list.closest("[inert]") && here() === bootHere) { toldCurrent = true; post({ type: "current", key: cur.dataset.key }); }
    });
    for (const l of learned) {
      const el = find(l.src);
      if (!el || navs.some((n) => n.src === l.src && n.to === l.to)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      navs.push({ src: l.src, label: el.dataset.uilabName || l.src, to: l.to, y: Math.round(r.top + r.height / 2) });
    }
    const key = JSON.stringify(navs);
    if (key !== lastNavs) { lastNavs = key; post({ type: "navs", navs }); }
  };
  let lastSel = "";
  /** Editor overlays (resize handles, other instances), set up further down. */
  let placeExtra = () => {};
  const redraw = () => {
    place(selBox, find(selectedSrc)); place(hiBox, find(highlightSrc)); drawPins();
    placeExtra();
    const sr = JSON.stringify(rectOf(find(selectedSrc)));
    if (sr !== lastSel) { lastSel = sr; post({ type: "selrect", rect: JSON.parse(sr) }); }
    reportNavs();
    const content = document.getElementById("root") ?? document.body;
    // Content portalled outside the app root (modals, sheets, popovers) is usually position:fixed and adds no
    // height: size to the bottom of whatever is visible there, and a fixed overlay needs at least the device
    // viewport the frame declares (-1 = "use the viewport"), or the sheet is cut off.
    let h = content ? Math.ceil(content.getBoundingClientRect().height) : 0;
    if (content && content !== document.body) {
      for (const el of document.body.children) {
        if (el === content || el === uiRoot || /^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(el.tagName)) continue;
        for (const x of [el, ...el.querySelectorAll("*")].slice(0, 400)) {
          const r = x.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (getComputedStyle(x).position === "fixed") { h = -1; break; }
          h = Math.max(h, Math.ceil(r.bottom + scrollY));
        }
        if (h === -1) break;
      }
    }
    if (h && h !== lastH) { lastH = h; post({ type: "size", h }); }
  };
  let lastH = 0;

  let lastHover: string | null | undefined;
  document.addEventListener("mousemove", (e) => {
    // In Play mode only navigating elements report hover (lights up their flow), no outline.
    const navEl = mode === "interact" && e.target instanceof Element ? e.target.closest("[data-uilab-nav], a[href]") : null;
    if (drag) return;
    const hovered = picking() ? hitAt(inspectTarget(e)) : navEl ? hitAt(navEl) : mode === "interact" ? pressed(e.target) : null;
    const hs = hovered ? idOf(hovered) : null;
    if (hs !== lastHover) { lastHover = hs; post({ type: "hover", src: hs }); }
    const el = picking() ? hovered?.el ?? null : null;
    place(hoverBox, el);
    if (el && hovered) {
      const r = el.getBoundingClientRect();
      hoverTag.textContent = hovered.name;
      hoverTag.style.display = "block";
      hoverTag.style.left = Math.max(2, r.left - 2) + "px";
      hoverTag.style.top = (r.top > 22 ? r.top - 20 : r.bottom + 4) + "px";
    } else hoverTag.style.display = "none";
  }, true);
  document.addEventListener("mouseout", (e) => { if (!e.relatedTarget) { hoverBox.style.display = "none"; hoverTag.style.display = "none"; } });
  const rememberPress = (e: Event) => {
    if (mode !== "interact") return;
    const h = pressed(e.target);
    const txt = h ? (h.el.innerText || "").trim().slice(0, 24) : "";
    lastClick = { src: h ? idOf(h) : null, label: h ? `${h.name}${txt ? ` “${txt}”` : ""}` : undefined, t: Date.now() };
  };
  document.addEventListener("pointerdown", rememberPress, true);

  // ── Visual editor (PLAN #48–53): what the inspector shows, live preview, text in place, drag to reorder.
  const STYLE_PROPS = ["display", "position", "flex-direction", "flex-wrap", "align-items", "justify-content", "row-gap", "column-gap",
    "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-right", "margin-bottom", "margin-left",
    "width", "height", "font-size", "font-weight", "line-height", "letter-spacing", "color", "text-align", "font-family",
    "background-color", "border-top-width", "border-top-color", "border-top-style", "border-top-left-radius", "box-shadow", "opacity"];
  const textOnly = (el: Element) => el.childNodes.length > 0 && [...el.childNodes].every((n) => n.nodeType === 3);
  /** Every fiber of the page (React): how many elements each of these stamps renders. */
  const countSrcs = (srcs: string[], from: any) => {
    const n = new Map(srcs.map((s) => [s, 0]));
    let root = from; while (root?.return) root = root.return;
    const stack = root ? [root] : [];
    for (let guard = 0; stack.length && guard < 60000; guard++) {
      const f = stack.pop();
      const s = f.memoizedProps && typeof f.memoizedProps === "object" ? f.memoizedProps["data-uilab-src"] : undefined;
      if (typeof s === "string" && n.has(s)) n.set(s, n.get(s)! + 1);
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return n;
  };
  const primitives = (p: any) => {
    const out: Record<string, string | number | boolean> = {};
    for (const k in p) {
      const v = p[k];
      if (k === "children" || k === "className" || k === "style" || k === "key" || k.startsWith("data-uilab") || /^on[A-Z]/.test(k)) continue;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
    }
    return out;
  };
  /** Elements like this one, for "All instances" of an unstamped element: same tag and classes. */
  const likeSel = (el: Element) => el.tagName.toLowerCase() + [...el.classList].filter((c) => /^[a-zA-Z][\w-]*$/.test(c)).map((c) => "." + CSS.escape(c)).join("");
  const sibsOf = (el: Element) => el.parentElement ? [...el.parentElement.children].filter((c) => c !== uiRoot && !/^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(c.tagName)) as HTMLElement[] : [];
  const outerSrc = (el: Element) => { const lv = chainAt(el).filter((h) => h.el === el); return lv.length ? lv[lv.length - 1].src : undefined; };
  let varsSent = false;
  /** The page's CSS custom properties on :root/html/body: a project without Tailwind still has its own tokens. */
  const cssVars = () => {
    const names = new Set<string>();
    const visit = (rules: CSSRuleList) => {
      for (const r of Array.from(rules)) {
        if ((r as CSSStyleRule).selectorText && /(^|,)\s*(:root|html|body)\b/.test((r as CSSStyleRule).selectorText)) {
          const st = (r as CSSStyleRule).style;
          for (let k = 0; k < st.length; k++) if (st[k].startsWith("--")) names.add(st[k]);
        }
        if ((r as CSSGroupingRule).cssRules) visit((r as CSSGroupingRule).cssRules);
      }
    };
    for (const s of Array.from(document.styleSheets)) { try { visit(s.cssRules); } catch { /* cross-origin */ } }
    const cs = getComputedStyle(document.documentElement);
    return [...names].slice(0, 400).map((name) => {
      const value = cs.getPropertyValue(name).trim();
      const kind = CSS.supports("color", value) ? "color" : /^-?[\d.]+(px|rem|em|%)$/.test(value) ? "length" : "other";
      return { name, value, kind };
    }).filter((v) => v.value);
  };
  /** Colour classes the page uses most (bg-/text-/border-…): the project's palette in practice (PLAN #96 swatches). */
  const paletteUsed = () => {
    const n = new Map<string, number>();
    /** A class that uses the name, to resolve it below (only classes the page has exist in its CSS). */
    const via = new Map<string, string>();
    const els = document.querySelectorAll("[class]");
    for (let k = 0; k < els.length && k < 4000; k++) {
      const c = els[k].getAttribute("class") || "";
      for (const x of c.split(/\s+/)) {
        const m = x.match(/^(bg|text|border|fill|stroke)-([a-z]+(?:-\d{2,3})?|white|black)$/);
        if (!m) continue;
        n.set(m[2], (n.get(m[2]) ?? 0) + 1);
        if (!via.has(m[2]) || m[1] === "bg") via.set(m[2], x);
      }
    }
    // With the colour each name has on this page: a probe with its bg- class (the lab can't read the project's CSS, and
    // `@theme inline` emits no --color-* variables). Names that aren't colours (text-xs, bg-cover) paint nothing.
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;width:1px;height:1px;left:-9px;top:-9px";
    uiRoot.appendChild(probe);
    const out: { name: string; value: string }[] = [];
    for (const [name] of [...n].sort((a, b) => b[1] - a[1])) {
      if (out.length >= 24) break;
      const cls = via.get(name)!;
      probe.className = cls;
      const st = getComputedStyle(probe);
      const v = cls.startsWith("bg-") ? st.backgroundColor : cls.startsWith("text-") ? st.color : cls.startsWith("border-") ? st.borderTopColor : cls.startsWith("fill-") ? st.fill : st.stroke;
      probe.className = "";
      const base = cls.startsWith("bg-") ? "" : cls.startsWith("text-") ? getComputedStyle(probe).color : cls.startsWith("border-") ? getComputedStyle(probe).borderTopColor : getComputedStyle(probe).fill;
      if (v && v !== "rgba(0, 0, 0, 0)" && v !== "transparent" && v !== "none" && v !== base) out.push({ name, value: v });
    }
    probe.remove();
    return out;
  };
  const infoOf = (id: string, withVars = false) => {
    const el = find(id);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const styles: Record<string, string> = {};
    for (const p of STYLE_PROPS) styles[p] = cs.getPropertyValue(p);
    const stamped = !isDom(id);
    const lv = stamped ? chainAt(el).filter((h) => h.el === el) : [];
    const counts = lv[0]?.fiber ? countSrcs(lv.map((h) => h.src), lv[0].fiber) : null;
    const levels = lv.map((h) => ({ src: h.src, label: h.name, comp: !!h.fiber && typeof h.fiber.type !== "string",
      count: counts?.get(h.src) || document.querySelectorAll(sel$(h.src)).length || 1 }));
    const usage = [...lv].reverse().find((h) => h.fiber && typeof h.fiber.type !== "string");
    const all = stamped ? (lv[0] ? `[data-uilab-src="${CSS.escape(lv[0].src)}"]` : null) : likeSel(el);
    const sibs = sibsOf(el);
    const r0 = sibs[0]?.getBoundingClientRect(), r1 = sibs[1]?.getBoundingClientRect();
    const axis = r0 && r1 && Math.abs(r1.left - r0.left) > Math.abs(r1.top - r0.top) ? "x" : "y";
    const out = {
      tag: el.tagName.toLowerCase(), className: el.getAttribute("class") ?? "", styles,
      text: textOnly(el) ? el.textContent ?? "" : undefined,
      levels, all, allCount: all ? (() => { try { return document.querySelectorAll(all).length; } catch { return 1; } })() : 1,
      props: usage ? primitives(usage.fiber.memoizedProps) : undefined,
      index: sibs.indexOf(el), siblings: sibs.map((s) => ({ src: outerSrc(s), label: domName(s) })), axis,
      vars: varsSent && !withVars ? undefined : cssVars(),
      palette: paletteUsed(),
      kids: el.children.length,
    };
    varsSent = true;
    return out;
  };
  const undos = new Map<string, (() => void)[]>();
  /** `done`: the edit landed in the code. Text stays as it is (React already put the same text into the same node);
   *  inline styles go, so the real classes show. */
  const unpreview = (key?: string, done = false) => {
    for (const [k, list] of [...undos]) if (!key || k === key) {
      if (!(done && k.endsWith("|text"))) for (const u of list.reverse()) try { u(); } catch { /* gone */ }
      undos.delete(k);
    }
  };
  /** Text preview on the element's own text node: React keeps a reference to that node, so replacing it (textContent)
   *  would leave React updating a detached node after the edit lands. */
  const setText = (el: HTMLElement, text: string) => {
    const nodes = [...el.childNodes] as Text[];
    const old = nodes.map((n) => n.data);
    nodes.forEach((n, k) => { n.data = k === 0 ? text : ""; });
    return () => nodes.forEach((n, k) => { n.data = old[k]; });
  };
  const preview = (key: string, id: string, all: string | null, css: Record<string, string>, text?: string) => {
    unpreview(key);
    const list: (() => void)[] = [];
    let els: HTMLElement[] = [];
    if (all) { try { els = [...document.querySelectorAll<HTMLElement>(all)]; } catch { els = []; } }
    else { const one = find(id); if (one) els = [one]; }
    for (const el of els) {
      for (const [p, v] of Object.entries(css)) {
        const old = el.style.getPropertyValue(p), prio = el.style.getPropertyPriority(p);
        el.style.setProperty(p, v, "important");
        list.push(() => { if (old) el.style.setProperty(p, old, prio); else el.style.removeProperty(p); });
      }
      if (text !== undefined && textOnly(el)) list.push(setText(el, text));
    }
    undos.set(key, list);
  };
  // Text in place: double-click the selected element (only text inside), or «Edit text» in the card.
  let editing = false;
  const startTextEdit = (el: HTMLElement) => {
    if (editing || !textOnly(el)) return false;
    const id = selectedSrc!, from = el.textContent ?? "";
    const own = [...el.childNodes] as Text[];
    const ownData = own.map((n) => n.data);
    editing = true;
    el.setAttribute("contenteditable", "plaintext-only");
    origFocus.call(el);
    const range = document.createRange(); range.selectNodeContents(el);
    getSelection()?.removeAllRanges(); getSelection()?.addRange(range);
    const finish = (commit: boolean) => {
      if (!editing) return;
      editing = false;
      el.removeAttribute("contenteditable");
      el.removeEventListener("keydown", onKey, true); el.removeEventListener("blur", onBlur);
      const to = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      // Typing may have replaced the text nodes: put React's own nodes back, with the new text in them.
      el.replaceChildren(...own);
      own.forEach((n, k) => { n.data = ownData[k]; });
      if (!commit || !to || to === from.replace(/\s+/g, " ").trim()) return;
      undos.set(`${id}|text`, [setText(el, to)]);
      post({ type: "textEdit", src: id, from, to, info: infoOf(id) });
    };
    const onKey = (k: KeyboardEvent) => { k.stopPropagation(); if (k.key === "Enter" && !k.shiftKey) { k.preventDefault(); finish(true); } else if (k.key === "Escape") { k.preventDefault(); finish(false); } };
    const onBlur = () => finish(true);
    el.addEventListener("keydown", onKey, true); el.addEventListener("blur", onBlur);
    return true;
  };
  document.addEventListener("dblclick", (e) => {
    if (!picking() || !e.isTrusted || editing) return;
    const el = find(selectedSrc);
    if (!el || !(e.target instanceof Node) || !el.contains(e.target) || !textOnly(el)) return;
    e.preventDefault(); e.stopPropagation();
    startTextEdit(el);
  }, true);
  // Resize by the edges (PLAN #89): handles on the selected element; the lab snaps the size to the project's scale.
  const handles = (["e", "s", "se"] as const).map((k) => {
    const h = mk(`width:10px;height:10px;background:#fff;border:2px solid ${ACCENT};border-radius:3px;display:none;pointer-events:auto;cursor:${k === "e" ? "ew-resize" : k === "s" ? "ns-resize" : "nwse-resize"}`);
    h.dataset.uilabHandle = k;
    return h;
  });
  const placeHandles = () => {
    const el = picking() && !editing ? find(selectedSrc) : null;
    const r = el?.getBoundingClientRect();
    for (const h of handles) {
      if (!r || !r.width) { h.style.display = "none"; continue; }
      const k = h.dataset.uilabHandle;
      h.style.display = "block";
      h.style.left = (k === "s" ? r.left + r.width / 2 : r.right) - 5 + "px";
      h.style.top = (k === "e" ? r.top + r.height / 2 : r.bottom) - 5 + "px";
    }
  };
  let sizing: { el: HTMLElement; k: string; x: number; y: number; w: number; h: number; old: [string, string]; on: boolean } | null = null;
  let swallowClick = false;
  document.addEventListener("pointerdown", (e) => {
    const k = e.target instanceof HTMLElement ? e.target.dataset.uilabHandle : undefined;
    if (!k || !picking()) return;
    const el = find(selectedSrc);
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    const r = el.getBoundingClientRect();
    sizing = { el, k, x: e.clientX, y: e.clientY, w: r.width, h: r.height, old: [el.style.width, el.style.height], on: false };
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (!sizing) return;
    sizing.on = true;
    const { el, k } = sizing;
    if (k !== "s") el.style.setProperty("width", Math.max(4, sizing.w + e.clientX - sizing.x) + "px", "important");
    if (k !== "e") el.style.setProperty("height", Math.max(4, sizing.h + e.clientY - sizing.y) + "px", "important");
    redraw();
  }, true);
  document.addEventListener("pointerup", () => {
    const d = sizing;
    sizing = null;
    if (!d?.on) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 300);
    const r = d.el.getBoundingClientRect();
    // The lab previews the snapped size under its own key right away; drop the raw drag size.
    d.el.style.width = d.old[0]; d.el.style.height = d.old[1];
    post({ type: "resized", src: selectedSrc, w: d.k !== "s" ? Math.round(r.width) : undefined, h: d.k !== "e" ? Math.round(r.height) : undefined, info: infoOf(selectedSrc!) });
  }, true);
  // «Applies to: All N» (PLAN #102): the other instances, outlined dashed.
  let scopeAll: string | null = null;
  const scopeBoxes: HTMLElement[] = [];
  const placeScope = () => {
    let els: HTMLElement[] = [];
    if (scopeAll && picking()) { try { els = [...document.querySelectorAll<HTMLElement>(scopeAll)].slice(0, 60); } catch { els = []; } }
    const me = find(selectedSrc);
    els = els.filter((x) => x !== me);
    while (scopeBoxes.length < els.length) scopeBoxes.push(mk(`border:2px dashed ${ACCENT};border-radius:4px;display:none`));
    scopeBoxes.forEach((b, k) => place(b, els[k] ?? null));
  };
  placeExtra = () => { placeHandles(); placeScope(); };
  // Drag to reorder within the parent: press on the selected element in Comment/Edit mode and move.
  let drag: { el: HTMLElement; sibs: HTMLElement[]; from: number; axis: "x" | "y"; x: number; y: number; on: boolean; to: number } | null = null;
  const dropLine = mk(`background:${ACCENT};border-radius:2px;display:none;box-shadow:0 0 0 2px #fff8`);
  document.addEventListener("pointerdown", (e) => {
    if (!picking() || editing || sizing || !e.isTrusted || e.button !== 0) return;
    const el = find(selectedSrc);
    if (!el || !(e.target instanceof Node) || !el.contains(e.target)) return;
    const sibs = sibsOf(el);
    if (sibs.length < 2) return;
    const r0 = sibs[0].getBoundingClientRect(), r1 = sibs[1].getBoundingClientRect();
    drag = { el, sibs, from: sibs.indexOf(el), axis: Math.abs(r1.left - r0.left) > Math.abs(r1.top - r0.top) ? "x" : "y", x: e.clientX, y: e.clientY, on: false, to: sibs.indexOf(el) };
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.on = true;
    const rest = drag.sibs.filter((s) => s !== drag!.el);
    const pos = drag.axis === "x" ? e.clientX : e.clientY;
    let k = rest.findIndex((s) => { const r = s.getBoundingClientRect(); return pos < (drag!.axis === "x" ? r.left + r.width / 2 : r.top + r.height / 2); });
    if (k < 0) k = rest.length;
    drag.to = k;
    const ref = rest[Math.min(k, rest.length - 1)].getBoundingClientRect();
    const edge = k < rest.length ? (drag.axis === "x" ? ref.left : ref.top) : (drag.axis === "x" ? ref.right : ref.bottom);
    const pr = drag.el.parentElement!.getBoundingClientRect();
    dropLine.style.display = "block";
    if (drag.axis === "x") Object.assign(dropLine.style, { left: edge - 2 + "px", top: pr.top + "px", width: "3px", height: pr.height + "px" });
    else Object.assign(dropLine.style, { left: pr.left + "px", top: edge - 2 + "px", width: pr.width + "px", height: "3px" });
  }, true);
  document.addEventListener("pointerup", () => {
    const d = drag;
    drag = null;
    dropLine.style.display = "none";
    if (!d?.on) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 300);
    if (d.to === d.from) return;
    const id = selectedSrc!, parent = d.el.parentElement!, next = d.el.nextSibling;
    const rest = d.sibs.filter((s) => s !== d.el);
    parent.insertBefore(d.el, rest[d.to] ?? rest[rest.length - 1].nextSibling);
    undos.set(`${id}|move`, [() => parent.insertBefore(d.el, next)]);
    post({ type: "moved", src: id, from: d.from, to: d.to, siblings: d.sibs.map((s) => ({ src: outerSrc(s), label: domName(s) })), info: infoOf(id) });
    redraw();
  }, true);

  // ── Frame state across reloads (PLAN #73). A project without HMR reloads its frames after every rebuild; a sheet the
  //    user opened in Play mode would close. Play-mode clicks since load are kept per frame (sessionStorage, this tab
  //    only); a reload the lab asks for replays them, then the scroll. Page "steps" (pages.json) run on every load first.
  const stateKey = `uilab:state:${frameId}`;
  /** boot: the route this record started on; href: the full URL to load it again (the app may rewrite its URL). */
  type Saved = { boot: string; href: string; clicks: string[]; scroll: [number, number] };
  const readSaved = (): Saved | null => { try { return JSON.parse(sessionStorage.getItem(stateKey) || "null"); } catch { return null; } };
  const writeSaved = (s: Saved) => { try { sessionStorage.setItem(stateKey, JSON.stringify(s)); } catch { /* storage off */ } };
  const keep = (() => { try { const k = sessionStorage.getItem(stateKey + ":keep"); sessionStorage.removeItem(stateKey + ":keep"); return k === "1"; } catch { return false; } })();
  const fresh = (): Saved => ({ boot: bootHere, href: location.href, clicks: [], scroll: [0, 0] });
  let saved: Saved = (keep && readSaved()?.boot === bootHere ? readSaved() : null) ?? fresh();
  let restoring = true; // nothing is recorded until steps + replay are done
  writeSaved(saved);
  document.addEventListener("click", (e) => {
    if (restoring || mode !== "interact" || !e.isTrusted || !(e.target instanceof Element) || uiRoot.contains(e.target)) return;
    const t = e.target.closest('a,button,input,select,label,summary,[role],[onclick],[tabindex]') ?? e.target;
    saved.clicks = [...saved.clicks, cssPath(t)].slice(-30);
    writeSaved(saved);
  }, true);
  let scrollT: number | undefined;
  addEventListener("scroll", () => { if (restoring) return; clearTimeout(scrollT); scrollT = window.setTimeout(() => { saved.scroll = [scrollX, scrollY]; writeSaved(saved); }, 200); }, true);
  const waitFor = async (sel: string, ms = 3000) => {
    for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
      try { const el = document.querySelector<HTMLElement>(sel); if (el && el.getClientRects().length) return el; } catch { return null; }
    }
    return null;
  };
  const restore = async (steps: string[]) => {
    for (const s of steps) {
      const el = await waitFor(s);
      if (!el) { post({ type: "restored", ok: false, what: "steps", missing: s }); restoring = false; return; }
      el.click();
      await new Promise((r) => setTimeout(r, 250));
    }
    if (keep && saved.clicks.length) {
      for (const s of saved.clicks) {
        const el = await waitFor(s, 2000);
        if (!el) { post({ type: "restored", ok: false, what: "state", missing: s }); saved = fresh(); writeSaved(saved); restoring = false; return; }
        el.click();
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (keep) { scrollTo(saved.scroll[0], saved.scroll[1]); post({ type: "restored", ok: true, what: "state" }); }
    restoring = false;
  };
  let stepsDone = false;
  // A lab that never sends steps (older lab UI, frames outside the lab): still restore after a moment.
  setTimeout(() => { if (!stepsDone) { stepsDone = true; void restore([]); } }, 2500);
  const block = (e: Event) => { if (editing || (e.target instanceof Node && uiRoot.contains(e.target))) return; if (picking() && hitAt(inspectTarget(e as MouseEvent))) { e.preventDefault(); e.stopPropagation(); } };
  document.addEventListener("pointerdown", block, true);
  document.addEventListener("mousedown", block, true);
  document.addEventListener("click", (e) => {
    if (mode === "interact") {
      // Play mode: the app handles the click. If it navigates, the location hooks below report it
      // with this element as the source; a static nav stamp is the fallback when nothing navigates.
      if (Date.now() - lastClick.t > 600) rememberPress(e);
      const el = e.target instanceof Element ? e.target.closest("[data-uilab-nav]") : null;
      const to = el && navTarget(el);
      if (to) {
        const before = here();
        setTimeout(() => { if (here() === before) post({ type: "navigate", to, src: lastClick.src, label: lastClick.label }); }, 350);
      }
      return;
    }
    // Only a real click selects: apps call el.click() themselves (menus opening on mount), which must not pick anything.
    if (!picking() || !e.isTrusted) return;
    if (editing) return; // typing into the element's text
    if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; } // the end of a drag
    if (e.target instanceof Node && uiRoot.contains(e.target)) return;
    const chain = chainAt(inspectTarget(e));
    if (!chain.length) return;
    e.preventDefault(); e.stopPropagation();
    const h = chain[0], el = h.el;
    selectedSrc = idOf(h); // instance-precise: one JSX line can render many elements (all the Keys)
    // Unstamped levels carry their markup and insert site: what the agent searches the code for.
    const extra = (x: Hit) => (isDom(x.src) ? { html: x.el.outerHTML.replace(/\s+/g, " ").slice(0, 700), site: siteOf(x.el) } : {});
    post({
      type: "select", src: selectedSrc, label: h.name, tag: el.tagName.toLowerCase(), domPath: domPath(el),
      text: (el.innerText || "").trim().slice(0, 80) || undefined,
      // Enclosing JSX levels, nearest first: lets the lab walk up (icon → Key usage → Key's Button → grid…).
      parents: chain.slice(1).map((p) => ({ src: idOf(p), label: p.name, tag: p.el.tagName.toLowerCase(), host: hostId(p.el), ...extra(p) })),
      // How to find the element again without the bridge (screenshots): its own DOM stamp + instance key.
      host: hostId(el),
      ...extra(h),
    });
    lastSel = "";
    redraw();
  }, true);
  const fwdKey = (down: boolean) => (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (e.code === "Space") e.preventDefault();
    post({ type: "key", key: e.key, code: e.code, down, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
  };
  addEventListener("keydown", fwdKey(true));
  addEventListener("keyup", fwdKey(false));
  addEventListener("wheel", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    post({ type: "wheel", x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, ctrl: true });
  }, { passive: false });
  addEventListener("scroll", redraw, true);
  addEventListener("resize", redraw);
  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.uilab !== 1) return;
    if (m.type === "mode") { mode = m.mode === "edit" ? "inspect" : m.mode; cursorCss.textContent = picking() ? "html,html *{cursor:crosshair!important}" : mode === "interact" ? "html{cursor:pointer}" : ""; if (!picking()) { hoverBox.style.display = "none"; hoverTag.style.display = "none"; } }
    if (m.type === "inspect") { const info = infoOf(m.src, !!m.vars); post({ type: "inspected", src: m.src, info }); }
    if (m.type === "preview") preview(m.key, m.src, m.all ?? null, m.css ?? {}, m.text);
    if (m.type === "unpreview") unpreview(m.key, !!m.done);
    if (m.type === "editText") { const el = find(selectedSrc); if (el) startTextEdit(el); }
    if (m.type === "scope") scopeAll = m.all ?? null;
    // Drawing (PLAN #98): which element is under a point of an arrow.
    if (m.type === "hitAt") {
      const at = document.elementFromPoint(m.x, m.y);
      const h = at ? chainAt(deepAt(at, m.x, m.y))[0] : undefined;
      post({ type: "hit", id: m.id, src: h ? idOf(h) : null, label: h?.name });
    }
    if (m.type === "pins") pins = m.pins;
    if (m.type === "learned") learned = m.items;
    if (m.type === "pin") { pinHome = m.home; pinRoutes = (m.routes as string[]).map(norm); pageNames = m.names ?? []; lastNavs = ""; }
    if (m.type === "selected") selectedSrc = m.src;
    if (m.type === "steps" && !stepsDone) { stepsDone = true; void restore(m.steps ?? []); }
    // The project was rebuilt: reload, then bring back what the user had open.
    // Load the URL the kept clicks started from (the app may have rewritten it since), then replay them.
    if (m.type === "reload") {
      try { sessionStorage.setItem(stateKey + ":keep", "1"); } catch { /* storage off */ }
      origReplace(history.state, "", saved.href);
      location.reload();
      return;
    }
    if (m.type === "device") { safeInsets = m.insets; applySafe(); post({ type: "device", cover: isCover() }); }
    if (m.type === "highlight") highlightSrc = m.src;
    if (m.type === "leave") { hoverBox.style.display = "none"; hoverTag.style.display = "none"; lastHover = undefined; }
    redraw();
  });
  // Navigation done by the app itself (router push/replace, hash routing) is reported with the
  // element clicked just before it, so the lab can follow it and learn the flow.
  // Pinned frames: a page frame IS its route. In Play mode, a navigation to another page that has its
  // own frame is reported (the lab follows it on the canvas) and then undone here, so this frame stays
  // put. Our listeners run before the app's (injected first), so the app never renders the other page.
  // Navigations to routes without a frame are left alone (the lab shows a "navigated away" chip).
  const norm = (u: string) => {
    let s = u.replace(/^https?:\/\/[^/]+/, "");
    if (s.startsWith("#")) s = "/" + s;
    s = s.replace(/\/#\/?$/, "/").replace(/(.)\/+$/, "$1");
    return s || "/";
  };
  let pinHome: string | null = null;
  let pinRoutes: string[] = [];
  const origReplace = history.replaceState.bind(history);
  const reportNav = () => {
    const now = here();
    if (now === lastHere) return;
    // A jump to an anchor on the same page is no navigation.
    if (location.hash && isAnchor(location.hash) && now.split("#")[0] === lastHere.split("#")[0]) { lastHere = now; return; }
    const fresh = Date.now() - lastClick.t < 1500;
    // The app canonicalising its own URL while it boots (a hash router writing "#t=now" on load) is not a navigation:
    // it's another name of this page. The lab records it as an alias instead of finding a "new" page.
    if (!fresh && performance.now() - bootAt < 3000) {
      lastHere = now;
      post({ type: "navigate", to: now, src: null, boot: true });
      return;
    }
    post({ type: "navigate", to: now, src: fresh ? lastClick.src : null, label: fresh ? lastClick.label : undefined });
    if (mode === "interact" && pinHome && norm(now) !== norm(pinHome) && pinRoutes.includes(norm(now))) {
      origReplace(history.state, "", lastHere); // back to where this frame lives, before the app reacts
      return;
    }
    lastHere = now;
    requestAnimationFrame(redraw);
  };
  for (const k of ["pushState", "replaceState"] as const) {
    const orig = history[k].bind(history);
    history[k] = (...args: Parameters<History["pushState"]>) => { orig(...args); reportNav(); };
  }
  addEventListener("popstate", reportNav);
  addEventListener("hashchange", reportNav);
  let queued = false;
  const onMut = (recs: MutationRecord[]) => {
    if (recs.every((m) => uiRoot.contains(m.target) || m.target === document.documentElement && [...m.addedNodes].every((n) => n === uiRoot))) return;
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; redraw(); }); }
  };
  new MutationObserver(onMut).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
  // Phone view (PLAN #139): a frame can't get env(safe-area-inset-*) from the browser, so the page's own rules
  // that use them are rewritten with the phone's numbers (and put back when the view goes away).
  let safeInsets: { top: number; right: number; bottom: number; left: number } | null = null;
  const isCover = () => /viewport-fit\s*=\s*cover/i.test(document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "");
  const safeOrig = new Map<CSSStyleDeclaration, string>();
  const subEnv = (css: string, ins: NonNullable<typeof safeInsets>) => {
    let out = "", i = 0;
    for (;;) {
      const at = css.indexOf("env(", i);
      if (at < 0) return out + css.slice(i);
      // Find the matching ")" (the fallback can hold var(...) or calc(...)).
      let depth = 0, end = at + 3;
      for (; end < css.length; end++) { if (css[end] === "(") depth++; else if (css[end] === ")" && --depth === 0) break; }
      const side = /^env\(\s*safe-area-inset-(top|right|bottom|left)\b/.exec(css.slice(at, end + 1))?.[1] as keyof typeof ins | undefined;
      out += css.slice(i, at) + (side ? `${ins[side]}px` : css.slice(at, end + 1));
      i = end + 1;
    }
  };
  const safeDecls = () => {
    const out: CSSStyleDeclaration[] = [];
    const walk = (rules: CSSRuleList) => {
      for (const r of Array.from(rules)) {
        const st = (r as CSSStyleRule).style;
        if (st && (safeOrig.get(st) ?? st.cssText).includes("safe-area-inset")) out.push(st);
        const kids = (r as CSSGroupingRule).cssRules;
        if (kids) walk(kids);
      }
    };
    for (const sh of Array.from(document.styleSheets)) { try { walk(sh.cssRules); } catch { /* cross-origin sheet */ } }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[style*=safe-area-inset]"))) out.push(el.style);
    return out;
  };
  const applySafe = () => {
    const on = safeInsets && isCover() ? safeInsets : null;
    for (const st of new Set([...safeDecls(), ...safeOrig.keys()])) {
      const orig = safeOrig.get(st) ?? st.cssText;
      if (on) { safeOrig.set(st, orig); st.cssText = subEnv(orig, on); }
      else if (safeOrig.has(st)) { st.cssText = orig; safeOrig.delete(st); }
    }
  };
  // Style tags added or rewritten later (dev-server hot updates) get the same treatment.
  let safeQueued = false;
  new MutationObserver(() => {
    if (!safeInsets || safeQueued) return;
    safeQueued = true;
    requestAnimationFrame(() => { safeQueued = false; applySafe(); });
  }).observe(document.head, { childList: true, subtree: true, characterData: true });
  post({ type: "ready", url: here() });
  redraw();
}
