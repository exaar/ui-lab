// Frames boot two at a time, on-screen ones first in reading order, then the nearest off-screen ones: ten iframes
// booting at once (a 12-screen app) showed nothing for 3.4 s and all black until ~6 s; this way the first is up in ~2.6 s.
const PARALLEL = 2;
const TIMEOUT = 15_000;

interface Ticket { priority: () => number; go: () => void; done: boolean; timer?: ReturnType<typeof setTimeout> }
let active = 0;
const waiting = new Set<Ticket>();
/** «All» view of a big project (PLAN #86): frames off screen wait until they're scrolled into view. */
let lazy = false;
export function setLazyLoading(v: boolean) { lazy = v; pump(); }
/** The canvas moved: frames that came into view may start. */
export function repump() { pump(); }
const OFF = 1e7;

function pump() {
  while (active < PARALLEL && waiting.size) {
    const next = [...waiting].sort((a, b) => a.priority() - b.priority())[0];
    if (lazy && next.priority() >= OFF) return;
    waiting.delete(next);
    active++;
    next.timer = setTimeout(() => finish(next), TIMEOUT); // a frame that never loads must not hold its slot
    next.go();
  }
}
function finish(t: Ticket) {
  if (t.done) return;
  t.done = true;
  clearTimeout(t.timer);
  if (waiting.delete(t)) return;
  active--;
  pump();
}

/** Wait for a slot; `go` runs when it's this frame's turn. Returns `loaded` (call on the iframe's load) — also the cancel.
 *  `rect` is the frame's box on screen (null if unknown). */
export function queueFrame(rect: () => DOMRect | null, go: () => void): () => void {
  const priority = () => {
    const r = rect();
    if (!r) return Infinity;
    const onScreen = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
    return onScreen ? Math.floor(Math.max(0, r.top) / 200) * 1e4 + Math.max(0, r.left) : OFF + Math.hypot(r.left + r.width / 2 - innerWidth / 2, r.top + r.height / 2 - innerHeight / 2);
  };
  const t: Ticket = { priority, go, done: false };
  waiting.add(t);
  queueMicrotask(pump); // let every frame of this render enqueue before the first pick
  return () => finish(t);
}
