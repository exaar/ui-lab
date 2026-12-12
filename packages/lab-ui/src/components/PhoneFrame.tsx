import type { ReactNode } from "react";
import { bodySize, pageBox, type Device, type PhoneLook } from "../devices";

/** Phone view (PLAN #139): a page frame drawn inside the phone — body, Dynamic Island, status bar, and Safari's
 *  toolbar or a full-screen web app. `children` is the page itself, already sized to the page box. */
export function PhoneFrame({ d, look, cover, host, selected, children }: {
  d: Device; look: PhoneLook; cover: boolean; host: string; selected: boolean; children: ReactNode;
}) {
  const body = bodySize(d);
  const pb = pageBox(d, look, cover);
  // Over the page (a full-screen app) the system draws in whichever colour reads; difference-blend does that here.
  const overPage = look === "home" && cover;
  // Otherwise the bar sits on its own white strip (Safari, or a web app with the default status-bar style).
  const ink = overPage ? "#fff" : "#000";
  return (
    <div
      className={`relative transition-shadow ${selected ? "ring-2 ring-accent/70" : ""}`}
      style={{
        width: body.w, height: body.h, padding: d.bezel, borderRadius: d.radius + d.bezel,
        background: "#0b0b0c",
        // Metal band, then the shadow on the canvas.
        boxShadow: "inset 0 0 0 2px #6b6b70, inset 0 0 0 4px #2a2a2d, 0 30px 70px -25px rgba(0,0,0,.85)",
      }}
    >
      <div className="relative overflow-hidden" style={{ width: d.screen.w, height: d.screen.h, borderRadius: d.radius, background: overPage ? "#000" : "#fff" }}>
        <div className="absolute left-0" style={{ top: pb.top, width: pb.w, height: pb.h }}>{children}</div>
        <StatusBar d={d} color={ink} blend={overPage} />
        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full bg-black" style={{ top: d.island.top, width: d.island.w, height: d.island.h }} />
        {look === "safari" && <SafariBar d={d} host={host} />}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full"
          style={{ bottom: 8, width: 134, height: 5, background: ink, mixBlendMode: overPage ? "difference" : undefined }}
        />
      </div>
    </div>
  );
}

function StatusBar({ d, color, blend }: { d: Device; color: string; blend: boolean }) {
  const side = (d.screen.w - d.island.w) / 2;
  const y = d.island.top + d.island.h / 2;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: d.safe.top, color, mixBlendMode: blend ? "difference" : undefined }}>
      <span className="absolute text-center text-[17px] font-semibold tracking-tight" style={{ left: 0, width: side, top: y - 11, lineHeight: "22px", fontFamily: "-apple-system, 'SF Pro Text', system-ui, sans-serif" }}>9:41</span>
      <span className="absolute flex items-center justify-center gap-[6px]" style={{ right: 0, width: side, top: y - 7, height: 14 }}>
        <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor" aria-hidden><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5.5" width="3" height="6.5" rx="1" /><rect x="10" y="3" width="3" height="9" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
        <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor" aria-hidden><path d="M8 2.2c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8 .5 10.2 10.2 0 0 0 .8 3.4L2 4.6a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.7.5 3.6 1.4l1.2-1.2A6.8 6.8 0 0 0 8 3.9a6.8 6.8 0 0 0-4.8 1.9L4.4 7A5.1 5.1 0 0 1 8 5.6Zm0 3.4c.5 0 .9.2 1.2.5L8 10.7 6.8 9.5c.3-.3.7-.5 1.2-.5Z" /></svg>
        <svg width="27" height="13" viewBox="0 0 27 13" fill="none" aria-hidden><rect x=".5" y=".5" width="23" height="12" rx="3.8" stroke="currentColor" opacity=".4" /><rect x="2" y="2" width="20" height="9" rx="2.5" fill="currentColor" /><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" fill="currentColor" opacity=".45" /></svg>
      </span>
    </div>
  );
}

/** Safari's bottom bar in portrait (iOS 18): the address field, then back/forward/share/bookmarks/tabs. */
function SafariBar({ d, host }: { d: Device; host: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 border-t border-black/10 bg-[#f7f7f7]/95" style={{ height: d.safari.bottom }}>
      <div className="mx-[10px] mt-[8px] flex h-[46px] items-center justify-center gap-1.5 rounded-[14px] bg-white text-[16px] text-black shadow-[0_1px_4px_rgba(0,0,0,.12)]" style={{ fontFamily: "-apple-system, system-ui, sans-serif" }}>
        <span className="text-[13px] font-medium text-black/50">AA</span>
        <span className="flex-1 truncate text-center">{host}</span>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#000" strokeWidth="1.6" className="mr-3" aria-hidden><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3" /></svg>
      </div>
      <div className="mt-[6px] flex items-center justify-around px-3 text-[#007aff]">
        {["M14 4 8 10l6 6", "M8 4l6 6-6 6", "M10 3v10M6 7l4-4 4 4M5 10H4v7h12v-7h-1", "M4 4h5a2 2 0 0 1 2 2v11a2 2 0 0 0-2-2H4ZM16 4h-5a2 2 0 0 0-2 2v11a2 2 0 0 1 2-2h5Z", "M7 3h9v9M4 6h9v11H4Z"].map((dPath, i) => (
          <svg key={i} width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={dPath} /></svg>
        ))}
      </div>
    </div>
  );
}
