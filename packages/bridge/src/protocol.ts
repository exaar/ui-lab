// postMessage protocol between the lab (parent) and a frame (iframe).
// The adapters inject the bridge into every page of the target project's dev server.

export interface PinMsg { n: number; src: string; status: string }

export type ToFrame =
  /** "inspect" = Comment/Edit mode (PLAN #99); "pan" = Navigate; "interact" = Play. */
  | { uilab: 1; type: "mode"; mode: "inspect" | "pan" | "interact" }
  /** «Edit text» in the element card: start editing the selected element's text in place. */
  | { uilab: 1; type: "editText" }
  /** «Applies to: All N» (PLAN #102): outline these other instances dashed; null = none. */
  | { uilab: 1; type: "scope"; all: string | null }
  /** Drawing (PLAN #98): which element is at this point (frame viewport px)? Answer: "hit". */
  | { uilab: 1; type: "hitAt"; id: string; x: number; y: number }
  /** Visual editor: describe this element (answer: "inspected"). */
  | { uilab: 1; type: "inspect"; src: string; /** also send the page's CSS variables again (a lab that lost them) */ vars?: boolean }
  /** Live preview of an edit: inline styles (and text) on the element, or on every element matching `all`. Same key = replace. */
  | { uilab: 1; type: "preview"; key: string; src: string; all?: string | null; css?: Record<string, string>; text?: string }
  /** Undo previews: one key, or all of them. */
  | { uilab: 1; type: "unpreview"; key?: string; /** the edit landed: keep previewed text (React wrote the same) */ done?: boolean }
  | { uilab: 1; type: "pins"; pins: PinMsg[] }
  | { uilab: 1; type: "selected"; src: string | null }
  | { uilab: 1; type: "highlight"; src: string | null }
  /** Pointer left the frame (parent-side, reliable even when the iframe misses mouseleave). */
  | { uilab: 1; type: "leave" }
  /** Flows learned earlier (from .uilab/flows.json): report these elements as nav sources too. */
  | { uilab: 1; type: "learned"; items: { src: string; to: string }[] }
  /** Page frames stay on their own route in Play mode; navigations to these other routes get undone. */
  | { uilab: 1; type: "pin"; home: string | null; routes: string[]; names?: string[] }
  /** Clicks that open this page frame's state (pages.json "steps"), sent once after "ready". Restores kept state after. */
  | { uilab: 1; type: "steps"; steps: string[] }
  /** The project was rebuilt (no HMR): reload and bring back the state the user had open (PLAN #73). */
  | { uilab: 1; type: "reload" }
  /** Phone view (PLAN #139): the safe areas a full-screen web app gets on the phone, or null (a browser tab).
   *  Applied only when the page asks for them (viewport-fit=cover), as on the phone. Answer: "device". */
  | { uilab: 1; type: "device"; insets: { top: number; right: number; bottom: number; left: number } | null };

/** What the inspector shows for an element (bridge infoOf). */
export interface ElementInfo {
  tag: string; className: string; styles: Record<string, string>;
  /** Only text inside: what inline editing changes. */
  text?: string;
  /** JSX levels that render this very element, deepest first; count = elements that stamp renders on the page. */
  levels: { src: string; label: string; comp: boolean; count: number }[];
  /** Selector of every instance ("All instances") and how many there are. */
  all: string | null; allCount: number;
  /** Primitive props at the usage site (a component). */
  props?: Record<string, string | number | boolean>;
  index: number; siblings: { src?: string; label: string }[]; axis: "x" | "y";
  /** The page's CSS custom properties (first answer only). */
  vars?: { name: string; value: string; kind: "color" | "length" | "other" }[];
  /** Colour names the page's classes use most (bg-/text-/border-…), most used first: the palette swatches. */
  palette?: { name: string; value: string }[];
  /** Child elements: a block with children gets «Space between». */
  kids?: number;
}

export interface NavMsg { src: string; label: string; to: string; /** frame-local y of the element center */ y: number; /** visible text, names a page found through it */ text?: string }
export interface RectMsg { l: number; t: number; r: number; b: number }

export type FromFrame =
  | { uilab: 1; type: "navs"; frameId: string; navs: NavMsg[] }
  | { uilab: 1; type: "selrect"; frameId: string; rect: RectMsg | null }
  /** `boot`: the app rewrote its own URL while loading (no click): another name of this page, not a navigation. */
  | { uilab: 1; type: "navigate"; frameId: string; to: string; src: string | null; label?: string; boot?: boolean }
  | { uilab: 1; type: "ready"; frameId: string; url?: string }
  /** Answer to "device": whether the page lays itself out under the status bar (viewport-fit=cover). */
  | { uilab: 1; type: "device"; frameId: string; cover: boolean }
  /** Uncaught error in the frame's app (or a frame sheet state that failed to render). */
  | { uilab: 1; type: "error"; frameId: string; message: string }
  /** Key of the tab selected when a page frame booted: the name the app uses for this page. */
  | { uilab: 1; type: "current"; frameId: string; key: string }
  /** Steps or a kept state couldn't be brought back: `missing` is the selector nothing answered. */
  | { uilab: 1; type: "restored"; frameId: string; ok: boolean; what: "steps" | "state"; missing?: string }
  /** Content height, so authored frames (component sheets) can size to fit. */
  | { uilab: 1; type: "size"; frameId: string; h: number }
  | { uilab: 1; type: "hover"; frameId: string; src: string | null }
  | { uilab: 1; type: "inspected"; frameId: string; src: string; info: ElementInfo | null }
  /** Text edited in place (double-click in Comment/Edit mode, or «Edit text»). */
  | { uilab: 1; type: "textEdit"; frameId: string; src: string; from: string; to: string; info: ElementInfo | null }
  /** Dragged to another place among its siblings (already moved in the frame). */
  /** Resized by a handle (already shown in the frame while dragging): the new size in px. */
  | { uilab: 1; type: "resized"; frameId: string; src: string; w?: number; h?: number; info: ElementInfo | null }
  | { uilab: 1; type: "hit"; frameId: string; id: string; src: string | null; label?: string }
  | { uilab: 1; type: "moved"; frameId: string; src: string; from: number; to: number; siblings: { src?: string; label: string }[]; info: ElementInfo | null }
  | {
      uilab: 1;
      type: "select";
      frameId: string;
      src: string;
      label: string;
      tag: string;
      domPath: string;
      text?: string;
      parents?: { src: string; label: string; tag: string; host?: string; html?: string; site?: string }[];
      /** The element's own DOM stamp (+instance key): locates it without the bridge. */
      host?: string;
      /** Unstamped element (src "dom:<selector>"): its markup and the script line that inserted it. */
      html?: string;
      site?: string;
    }
  | { uilab: 1; type: "key"; frameId: string; key: string; code: string; down: boolean; ctrl: boolean; shift: boolean }
  | { uilab: 1; type: "wheel"; frameId: string; x: number; y: number; dx: number; dy: number; ctrl: boolean };

export function isFromFrame(d: unknown): d is FromFrame {
  return !!d && typeof d === "object" && (d as { uilab?: number }).uilab === 1;
}
