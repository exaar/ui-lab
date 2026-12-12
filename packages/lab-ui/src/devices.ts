// Phone view (PLAN #139): page frames shown inside a phone, the way the page looks on a real one.
// Every size lives here; another device is one more entry.

/** How the page is opened on the phone: in Safari, or added to the Home Screen (a full-screen web app). */
export type PhoneLook = "safari" | "home";
/** A frame's own choice; absent = follow the canvas switch. */
export type FrameLook = PhoneLook | "own";

export interface Device {
  id: string;
  name: string;
  /** Screen in CSS px (points). */
  screen: { w: number; h: number };
  /** Screen corner radius. */
  radius: number;
  /** Body edge around the screen (black glass + metal band). */
  bezel: number;
  /** Dynamic Island: size and gap from the top of the screen. */
  island: { w: number; h: number; top: number };
  /** Safe areas a full-screen web app (viewport-fit=cover) gets: env(safe-area-inset-*). */
  safe: { top: number; right: number; bottom: number; left: number };
  /** Safari in portrait with the address bar at the bottom: status bar above, toolbar below. */
  safari: { top: number; bottom: number };
}

export const DEVICES: Device[] = [
  {
    id: "iphone-16-pro",
    name: "iPhone 16 Pro",
    screen: { w: 402, h: 874 },
    radius: 55,
    bezel: 14,
    island: { w: 126, h: 37, top: 11 },
    safe: { top: 62, right: 0, bottom: 34, left: 0 },
    safari: { top: 62, bottom: 134 },
  },
];

export const DEVICE = DEVICES[0];

/** Where the page itself sits on the screen and how big its viewport is. */
export function pageBox(d: Device, look: PhoneLook, cover: boolean) {
  if (look === "safari") return { top: d.safari.top, w: d.screen.w, h: d.screen.h - d.safari.top - d.safari.bottom, insets: null };
  // Home Screen: with viewport-fit=cover the page runs under the status bar and gets the safe areas;
  // without it iOS lays the page out below the status bar.
  return cover ? { top: 0, w: d.screen.w, h: d.screen.h, insets: d.safe } : { top: d.safe.top, w: d.screen.w, h: d.screen.h - d.safe.top, insets: null };
}

/** Outer size of the phone on the canvas. */
export const bodySize = (d: Device) => ({ w: d.screen.w + 2 * d.bezel, h: d.screen.h + 2 * d.bezel });
