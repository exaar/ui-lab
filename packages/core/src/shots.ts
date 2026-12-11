// Headless screenshots + console errors of a frame (PLAN #31): "before" when a comment is queued,
// "after" when the agent asks for a check. Uses the system Edge/Chrome through playwright-core.
import fs from "node:fs";
import path from "node:path";

export interface ShotTarget {
  /** Absolute URL of the frame on the project's dev server. */
  url: string;
  viewport: { w: number; h: number };
  /** DOM-stamped element ("file:line:col" or "file:line:col::instanceKey"); tried in order. */
  host?: string;
  hosts?: string[];
  /** Fallback when the stamp moved (line numbers shift after an edit). */
  domPath?: string;
  text?: string;
  /** Clicks (CSS selectors) that open the frame's state after load (pages.json "steps"). */
  steps?: string[];
  /** SVG drawn over the page before the frame shot (a drawing, PLAN #98), in viewport px. */
  overlay?: string;
}
export interface ShotResult { frame?: string; element?: string; found: "stamp" | "domPath" | "text" | "none"; consoleErrors: string[]; error?: string }

let browserP: Promise<any> | null = null;
let idle: NodeJS.Timeout | undefined;
async function browser() {
  clearTimeout(idle);
  idle = setTimeout(() => { void browserP?.then((b) => b.close()).catch(() => {}); browserP = null; }, 5 * 60_000);
  idle.unref();
  if (!browserP) {
    browserP = (async () => {
      const { chromium } = await import("playwright-core");
      for (const channel of ["msedge", "chrome"]) {
        try { return await chromium.launch({ channel, headless: true }); } catch { /* next */ }
      }
      throw new Error("no Edge/Chrome found for screenshots");
    })();
    browserP.catch(() => { browserP = null; });
  }
  return browserP;
}

/** Screenshot the whole frame and the element (with some context around it) into `outDir/<name>{,-frame}.png`. */
export async function shoot(t: ShotTarget, outDir: string, name: string): Promise<ShotResult> {
  fs.mkdirSync(outDir, { recursive: true });
  const consoleErrors: string[] = [];
  let ctx: any;
  try {
    const b = await browser();
    ctx = await b.newContext({ viewport: { width: t.viewport.w, height: t.viewport.h }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on("console", (m: any) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text().slice(0, 400)); });
    page.on("pageerror", (e: any) => consoleErrors.push(String(e?.stack ?? e).slice(0, 600)));
    await page.goto(t.url, { waitUntil: "load", timeout: 30_000 });
    await page.waitForTimeout(2200); // fixtures + first paint + entry animations
    for (const s of t.steps ?? []) {
      try { await page.locator(s).first().click({ timeout: 4000 }); await page.waitForTimeout(500); }
      catch { consoleErrors.push(`uilab: step "${s}" found nothing to click`); break; }
    }
    if (t.overlay) {
      await page.evaluate((svg: string) => {
        const d = document.createElement("div");
        d.style.cssText = "position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647";
        d.innerHTML = svg;
        document.body.appendChild(d);
      }, t.overlay);
    }
    const frame = path.join(outDir, `${name}-frame.png`);
    await page.screenshot({ path: frame, fullPage: true }); // frame sheets grow past the viewport

    const box = await page.evaluate(({ host, hosts, domPath, text }: ShotTarget) => {
      const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest("[inert],[aria-hidden=true]"); };
      const keyOf = (el: HTMLElement) => (el.getAttribute("aria-label") || (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 40));
      let el: HTMLElement | undefined, how: "stamp" | "domPath" | "text" | "none" = "none";
      const list = [...(hosts ?? []), ...(host ? [host] : [])];
      const instKey = list.map((h) => h.split("::")[1]).find((k) => k && !k.startsWith("#"));
      for (const h of list) {
        // Unstamped element (any web project): its CSS selector.
        if (h.startsWith("dom:")) {
          try { el = [...document.querySelectorAll<HTMLElement>(h.slice(4).split("::")[0])].find(visible); } catch { /* bad selector */ }
          if (el) { how = "stamp"; break; }
          continue;
        }
        const [src, key] = h.split("::");
        const all = [...document.querySelectorAll<HTMLElement>(`[data-uilab-src="${CSS.escape(src)}"]`)].filter(visible);
        el = key?.startsWith("#") ? all[Number(key.slice(1))] : key ? all.find((e) => keyOf(e) === key) : all.length === 1 ? all[0] : instKey ? all.find((e) => keyOf(e) === instKey) : all[0];
        if (el) { how = "stamp"; break; }
      }
      if (!el && domPath) {
        const sel = domPath.split(" > ").map((p) => { const [tag, cls] = p.split("."); return cls ? `${tag}.${CSS.escape(cls)}` : tag; }).join(" > ");
        try {
          el = [...document.querySelectorAll<HTMLElement>(sel)].filter(visible)
            .find((e) => (!instKey || keyOf(e) === instKey) && (!text || (e.innerText || "").includes(text.slice(0, 20))));
        } catch { /* bad selector */ }
        if (el) how = "domPath";
      }
      if (!el && text) {
        el = [...document.querySelectorAll<HTMLElement>("body *")].filter(visible).reverse().find((e) => (e.innerText || "").trim().startsWith(text.slice(0, 30)));
        if (el) how = "text";
      }
      if (!el) return { how };
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { how, x: r.left, y: r.top, w: r.width, h: r.height };
    }, t);

    let element: string | undefined;
    if (box.how !== "none" && box.w) {
      const pad = 24;
      const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
      const w = Math.min(t.viewport.w - x, box.w + pad * 2), h = Math.min(t.viewport.h - y, box.h + pad * 2);
      element = path.join(outDir, `${name}.png`);
      await page.screenshot({ path: element, clip: { x, y, width: Math.max(1, w), height: Math.max(1, h) } });
    }
    return { frame, element, found: box.how, consoleErrors };
  } catch (e) {
    return { found: "none", consoleErrors, error: String((e as Error)?.message ?? e) };
  } finally {
    await ctx?.close().catch(() => {});
  }
}

export async function closeShots() { clearTimeout(idle); await browserP?.then((b) => b.close()).catch(() => {}); browserP = null; }
