// One listener for every frame's bridge messages and one for the pointer, instead of one pair per frame: a hover
// message from one frame used to run every frame's handler (PLAN #114).
import { isFromFrame, type FromFrame } from "@uilab/bridge/protocol";

interface Entry { win: () => Window | null | undefined; on: (m: FromFrame) => void; leave: () => void; hovering: boolean }
const frames = new Map<string, Entry>();
/** The camera is moving (pan, zoom, a frame dragged): pointer traffic from frames is ignored meanwhile. */
let moving = false;

function onMessage(e: MessageEvent) {
  if (!e.source || !isFromFrame(e.data)) return;
  for (const f of frames.values()) {
    if (f.win() !== e.source) continue;
    if (moving && e.data.type === "hover") return;
    if (e.data.type === "hover") f.hovering = true;
    f.on(e.data);
    return;
  }
}
// Pointer events in the lab document mean the pointer is outside every iframe (iframes don't reliably get mouseleave).
function onPointer() {
  for (const f of frames.values()) if (f.hovering) { f.hovering = false; f.leave(); }
}

/** Route this frame's bridge messages to `on`; `leave` runs when the pointer leaves it. Returns the unsubscribe. */
export function onFrame(id: string, win: Entry["win"], on: Entry["on"], leave: Entry["leave"]): () => void {
  if (!frames.size) { addEventListener("message", onMessage); addEventListener("pointermove", onPointer, { passive: true }); }
  frames.set(id, { win, on, leave, hovering: false });
  return () => {
    frames.delete(id);
    if (!frames.size) { removeEventListener("message", onMessage); removeEventListener("pointermove", onPointer); }
  };
}

const moveListeners = new Set<(m: boolean) => void>();
/** Set by the canvas on move start/end; a short tail keeps it set between wheel ticks. */
export function setCameraMoving(m: boolean) {
  if (moving === m) return;
  moving = m;
  document.documentElement.toggleAttribute("data-camera-moving", m);
  for (const l of moveListeners) l(m);
}
export const cameraMoving = () => moving;
export function onCameraMove(l: (m: boolean) => void) { moveListeners.add(l); return () => void moveListeners.delete(l); }
