// Pointer input into a frame on the lab canvas, at the element's real place on screen.
//
// Frames run in a process of their own (PLAN #133), and the canvas scales them. Playwright places a cross-process
// frame's elements without that scale (its `boundingBox()` and `locator.click()` aim off by the canvas zoom, and the
// click lands on a neighbour). These helpers measure the element inside its frame and map it through the iframe's
// box on the lab page, then use the real mouse, like a user.
import type { Locator, Page } from "playwright-core";

export interface Box { x: number; y: number; width: number; height: number }

/** The element's box on the lab page (page px), through the canvas zoom. */
export async function boxIn(page: Page, frameId: string, el: Locator): Promise<Box> {
  const ifr = await page.evaluate((id) => {
    const i = document.querySelector<HTMLIFrameElement>(`iframe[data-frame-id="${CSS.escape(id)}"]`)!;
    const r = i.getBoundingClientRect();
    return { x: r.x, y: r.y, k: r.width / i.offsetWidth };
  }, frameId);
  await el.scrollIntoViewIfNeeded();
  const r = await el.evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
  return { x: ifr.x + r.x * ifr.k, y: ifr.y + r.y * ifr.k, width: r.width * ifr.k, height: r.height * ifr.k };
}

export const center = (b: Box) => [b.x + b.width / 2, b.y + b.height / 2] as const;

/** Wait until the lab page's point (x, y) is the frame itself, not lab UI over it (the Navigate overlay that a mode
 *  switch removes a render later, a card): what Playwright's own "receives events" check does for a locator click. */
export async function frameAt(page: Page, frameId: string, x: number, y: number, ms = 10_000) {
  const t0 = Date.now();
  while (!(await page.evaluate(({ x, y, id }) => (document.elementFromPoint(x, y) as HTMLElement | null)?.dataset?.frameId === id, { x, y, id: frameId }))) {
    if (Date.now() - t0 > ms) throw new Error(`frame ${frameId} isn't under (${Math.round(x)}, ${Math.round(y)}): something covers it`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Click the element in its frame; `at`: a point inside it in element px (like Playwright's `position`). */
export async function clickIn(page: Page, frameId: string, el: Locator, at?: { x: number; y: number }) {
  // The camera may still be flying (fitView on load, a frame list jump): wait until the box holds still.
  let b = await boxIn(page, frameId, el);
  for (let t0 = Date.now(); Date.now() - t0 < 10_000;) {
    await new Promise((r) => setTimeout(r, 150));
    const n = await boxIn(page, frameId, el);
    const still = Math.abs(n.x - b.x) < 0.5 && Math.abs(n.y - b.y) < 0.5 && Math.abs(n.width - b.width) < 0.5;
    b = n;
    if (still && !(await page.evaluate(() => document.documentElement.hasAttribute("data-camera-moving")))) break;
  }
  const k = b.width / Math.max(1, (await el.evaluate((e) => e.getBoundingClientRect().width)));
  const [x, y] = at ? [b.x + at.x * k, b.y + at.y * k] : center(b);
  await frameAt(page, frameId, x, y);
  // In Comment/Edit the frame must have taken the mode (a message to another process, a moment after the lab
  // switched): before that its bridge ignores the click. It shows by the crosshair cursor.
  if ((await page.evaluate(() => (window as any).__uilab?.getState().mode)) === "inspect") {
    const t0 = Date.now();
    while (!(await el.evaluate((e) => getComputedStyle(e.ownerDocument.documentElement).cursor === "crosshair"))) {
      if (Date.now() - t0 > 10_000) throw new Error(`frame ${frameId} never switched to Comment/Edit`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  // Headless Chromium on macOS now and then routes the very first input to a fresh out-of-process frame nowhere (its
  // hit-test data isn't in yet): the frame sees no event at all. Check delivery, and click again if nothing arrived.
  for (let i = 0; i < 4; i++) {
    await el.evaluate((e) => { const w = e.ownerDocument.defaultView as any; w.__uilabGot = false; w.addEventListener("pointerdown", () => { w.__uilabGot = true; }, { capture: true, once: true }); });
    await page.mouse.click(x, y);
    await new Promise((r) => setTimeout(r, 150));
    if (await el.evaluate((e) => !!(e.ownerDocument.defaultView as any).__uilabGot).catch(() => true)) return;
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  throw new Error(`a click at (${Math.round(x)}, ${Math.round(y)}) never reached frame ${frameId}`);
}
