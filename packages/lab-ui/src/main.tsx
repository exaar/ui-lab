import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { loadFlows, loadSession, subscribe } from "./session";
import { useLab } from "./store";
import { toast } from "@heroui/react";

// Inspectable from devtools / browser automation (the agent API proper is HTTP, see core/src/server.ts).
(window as unknown as { __uilab: typeof useLab }).__uilab = useLab;

// Shell renders immediately; the project arrives when the lab server answers.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

loadSession().then(async (s) => {
  useLab.getState().setSession(s);
  useLab.getState().setLearned(await loadFlows());
  subscribe({
    frames: (f) => useLab.getState().setFrames(f),
    flows: (f) => useLab.getState().setLearned(f),
    queue: (q) => useLab.getState().setQueue(q),
    agents: (a) => useLab.getState().setAgents(a),
    app: (a) => useLab.getState().setApp(a),
    reload: (why) => (why === "boot" ? useLab.getState().refresh(useLab.getState().frames.map((f) => f.id)) : useLab.getState().rebuilt()),
    focus: (g) => useLab.getState().setFocus(g, true),
    groups: ({ groups, focus }) => useLab.getState().setGroups(groups, focus ?? null),
    ship: (s) => {
      const prev = useLab.getState().ship?.current;
      useLab.getState().setShip(s);
      const c = s.current;
      if (c && prev && prev.id === c.id && prev.finishedAt === undefined && c.finishedAt !== undefined) {
        if (c.ok) toast.success("Shipped", { description: `Live is now ${c.shipped?.slice(0, 7)}${s.target ? ` · ${s.target}` : ""}` });
        else toast.danger("Ship failed", { description: c.error });
      }
    },
    data: (d) => {
      const was = useLab.getState().data?.recording;
      useLab.getState().setData(d);
      if (was && !d.recording && d.lastRecord) {
        const r = d.lastRecord;
        (r.saved.length ? toast.success : toast.danger)(`Recorded ${r.saved.length} responses${r.assets ? ` + ${r.assets} images` : ""}`,
          { description: r.errors.length ? `${r.errors.length} failed: ${r.errors.slice(0, 3).join("; ")}` : "Frames now replay it." });
      }
    },
  });
}).catch((e) => toast.danger("No project", { description: `${e?.message ?? e}. Open one with: uilab open <project-path>`, timeout: 0 }));
