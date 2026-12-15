import { useState } from "react";
import { Button, Chip, Popover, Spinner, toast } from "@heroui/react";
import { Download, RotateCw } from "lucide-react";
import { useLab } from "../store";
import { api } from "../session";
import type { AppState } from "../types";

const LABEL: Record<AppState["state"], string> = {
  unconfigured: "not set up", installing: "installing…", building: "building…", starting: "starting…", running: "running", failed: "failed",
};
const COLOR: Record<AppState["state"], "success" | "warning" | "danger" | "default"> = {
  unconfigured: "default", installing: "warning", building: "warning", starting: "warning", running: "success", failed: "danger",
};

/** Top bar: the project's own app the lab runs (any web project, PLAN #65, #70, #72; Next's next dev; Vite in-process, #140):
 *  its state, log and a Restart that needs no agent. Install runs only on the user's press. */
export function AppStatus() {
  const app = useLab((s) => s.app);
  const session = useLab((s) => s.session);
  const [busy, setBusy] = useState<"install" | "restart" | null>(null);
  if (!app || !session) return null;
  const port = session.devUrl.match(/:(\d+)/)?.[1];
  const act = async (what: "install" | "restart") => {
    setBusy(what);
    try { useLab.getState().setApp(await (what === "install" ? api.appInstall() : api.appRestart())); }
    catch (e) { toast.danger(what === "install" ? "Can't install" : "Can't restart", { description: String((e as Error).message ?? e) }); }
    setBusy(null);
  };
  const working = ["installing", "building", "starting"].includes(app.state);
  return (
    <Popover>
      <Button size="sm" variant="ghost" className="h-7 gap-1.5 px-2" aria-label="App status">
        <Chip size="sm" variant="soft" color={COLOR[app.state]}>
          {working ? <Spinner size="sm" color="warning" className="size-3" /> : <span className={`size-1.5 rounded-full ${app.state === "running" ? "bg-success" : app.state === "failed" ? "bg-danger" : "bg-muted"}`} />}
          <Chip.Label>app · {LABEL[app.state]}{app.state === "running" && port ? ` · :${port}` : ""}</Chip.Label>
        </Chip>
      </Button>
      <Popover.Content placement="bottom start" className="w-[480px]">
        <Popover.Dialog>
          <Popover.Heading className="text-sm font-semibold">The project's app · {LABEL[app.state]}</Popover.Heading>
          <p className="mt-1 text-[12px] text-muted">
            {app.message ?? (app.state === "running" ? "The lab runs it and rebuilds or restarts it after every change, then reloads the frames." : "")}
          </p>
          <dl className="mt-2 grid grid-cols-[64px_1fr] gap-x-2 gap-y-0.5 font-mono text-[11px]">
            {app.install && <><dt className="text-muted">install</dt><dd className="truncate" title={app.install}>{app.install}</dd></>}
            {app.build && <><dt className="text-muted">build</dt><dd className="truncate" title={app.build}>{app.build}</dd></>}
            {app.start && <><dt className="text-muted">start</dt><dd className="truncate" title={app.start}>{app.start}</dd></>}
          </dl>
          {app.log && <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-background/70 p-2 font-mono text-[10.5px] leading-snug text-muted">{app.log.trim().split("\n").slice(-40).join("\n")}</pre>}
          <div className="mt-3 flex items-center justify-end gap-2">
            {app.install && (
              <Button size="sm" variant="secondary" isPending={busy === "install"} isDisabled={working} onPress={() => void act("install")}>
                <Download size={13} /> Install dependencies
              </Button>
            )}
            {app.state !== "unconfigured" && (
              <Button size="sm" variant="secondary" isPending={busy === "restart"} isDisabled={working} onPress={() => void act("restart")}>
                <RotateCw size={13} /> Restart app
              </Button>
            )}
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
