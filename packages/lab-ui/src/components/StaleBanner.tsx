import { useEffect, useState } from "react";
import { Button, toast } from "@heroui/react";
import { RefreshCw } from "lucide-react";

/** The lab UI is served live from disk; the lab server and the bridge in the frames were loaded when the lab started.
 *  After an update the two disagree and new features silently do nothing (core/src/version.ts): say so, restart on press. */
export function StaleBanner() {
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const check = () => fetch("/api/version").then((r) => (r.ok ? r.json() : { stale: true })).then((v) => setStale(!!v.stale)).catch(() => {});
    void check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, []);
  if (!stale) return null;
  const restart = async () => {
    setBusy(true);
    try {
      const before = (await (await fetch("/api/version")).json()).pid;
      // A lab from before this banner existed can't restart itself: the agent's open_project does it.
      if (!(await fetch("/api/restart", { method: "POST" })).ok) throw new Error("This lab is too old to restart itself: ask your agent to open the project in UI Lab again.");
      for (let k = 0; k < 240; k++) {
        await new Promise((r) => setTimeout(r, 500));
        const v = await fetch("/api/version").then((r) => r.json()).catch(() => null);
        if (v?.pid && v.pid !== before) { location.reload(); return; }
      }
      throw new Error("the new lab didn't come up; see uilab-<port>.log in the temp folder");
    } catch (e) { toast.danger("Restart failed", { description: String((e as Error).message ?? e) }); setBusy(false); }
  };
  return (
    <div className="absolute left-1/2 top-3 z-30 flex w-[min(620px,calc(100%-24px))] -translate-x-1/2 items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-lg ring-1 ring-warning/50">
      <RefreshCw size={16} className="shrink-0 text-warning" />
      <div className="min-w-0 flex-1 text-[12px] leading-snug">
        <div className="font-semibold">UI Lab was updated after this lab started</div>
        <div className="text-muted">The frames still run the old lab code, so new features won't work. Restart the lab (the project and the queue stay as they are).</div>
      </div>
      <Button size="sm" variant="primary" isPending={busy} onPress={() => void restart()}>Restart lab</Button>
    </div>
  );
}
