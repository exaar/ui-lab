import { Button, Chip, Dropdown, Kbd, Label, Spinner, ToggleButton, ToggleButtonGroup, Tooltip } from "@heroui/react";
import { useReactFlow, useStore } from "@xyflow/react";
import { toast } from "@heroui/react";
import { Bot, Check, ChevronDown, Database, FlaskConical, RefreshCw, ScanSearch, Hand, Maximize, MousePointer2, Minus, PenLine, Play, Plus, Smartphone, Undo2, Workflow } from "lucide-react";
import type { CanvasMode } from "../types";
import { pickNow, useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { api, restartLab } from "../session";
import { ShipButton } from "./ShipButton";
import { AppStatus } from "./AppStatus";
import { DEVICE } from "../devices";

async function rescan() {
  try {
    const r = await api.projectTask("rescan", pickNow());
    toast(`#${r.n} sent to agent`, { description: "Rescanning the project: pages, frames and data", timeout: 2500 });
    useLab.getState().setQueueOpen(true);
  } catch (e) { toast.danger("Can't rescan", { description: String((e as Error).message ?? e) }); }
}

async function rerecord() {
  try {
    await api.record(12);
    toast("Recording from the live backend", { description: "Frames reload and every GET they make is saved to .uilab/fixtures/recorded (12 s). Writes still never leave the lab." });
  } catch (e) { toast.danger("Can't record", { description: String((e as Error).message ?? e) }); }
}

async function relaunch() {
  toast("Restarting the lab…", { description: "The project's dev server starts again too; this tab reloads when it's back.", timeout: 4000 });
  try { await restartLab(); } catch (e) { toast.danger("Restart failed", { description: String((e as Error).message ?? e) }); }
}

export async function applyAll() {
  try {
    const it = await useLab.getState().applyEdits();
    if (it) toast(`#${it.n} applying`, { description: "Edits linked to code are written now; the rest goes to the agent.", timeout: 3000 });
  } catch (e) { toast.danger("Couldn't apply", { description: String((e as Error).message ?? e) }); }
}

export function TopBar() {
  const mode = useLab((s) => (s.spacePan ? "pan" : s.mode));
  const items = useLab((s) => itemsShape(s.items));
  const session = useLab((s) => s.session);
  const devPort = session?.devUrl?.match(/:(\d+)/)?.[1];
  const showFlows = useLab((s) => s.showFlows);
  const data = useLab((s) => s.data);
  const runner = useLab((s) => s.runner);
  const agents = useLab((s) => s.agents);
  const agentName = (id?: string) => agents?.list.find((a) => a.id === (id ?? agents.preferred))?.name ?? "Agent";
  const map = useLab((s) => s.map);
  const stale = !map?.mappedAt || !!map.behind;
  const rf = useReactFlow();
  const working = items.find((i) => i.status === "in_progress");
  const drawing = useLab((s) => s.drawing);
  const pending = useLab((s) => s.edits.length);
  const queued = items.filter((i) => i.status === "sent").length;

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-surface/60 px-3">
      <div className="flex items-center gap-2 pr-1">
        <span className="grid size-7 place-items-center rounded-lg bg-accent text-accent-foreground"><FlaskConical size={15} /></span>
        <span className="text-sm font-semibold tracking-tight">UI Lab</span>
      </div>

      <Dropdown>
        <Button size="sm" variant="ghost" className="gap-1.5">
          <span className="font-medium">{session?.project.name ?? "…"}</span>
          <span className="text-muted">· {session?.project.adapter}</span>
          {session && stale && <span className="size-1.5 rounded-full bg-warning" aria-label="the lab's map is behind the code" />}
          <ChevronDown size={13} className="text-muted" />
        </Button>
        <Dropdown.Popover placement="bottom start">
          <Dropdown.Menu aria-label="Project" onAction={(k) => { if (k === "clear") useLab.getState().clearQueue(); if (k === "rescan") void rescan(); if (k === "record") void rerecord(); if (k === "restart") void relaunch(); }}>
            <Dropdown.Item id="root" textValue="root" isDisabled><Label className="font-mono text-xs">{session?.project.root}</Label></Dropdown.Item>
            <Dropdown.Item id="rescan" textValue="Rescan project">
              <ScanSearch size={13} />
              <div className="flex flex-col">
                <Label>Rescan project</Label>
                <span className="text-[11px] text-muted">
                  {!map?.mappedAt ? "Never rescanned: the agent maps every screen, dialog and API call" : map.behind ? `${map.behind} commit${map.behind > 1 ? "s" : ""} changed the project since the last rescan` : "Up to date with the code"}
                </span>
              </div>
            </Dropdown.Item>
            <Dropdown.Item id="record" textValue="Re-record from live" isDisabled={!data?.live || data.recording}>
              <Database size={13} />
              <div className="flex flex-col">
                <Label>Re-record from live</Label>
                <span className="text-[11px] text-muted">
                  {!data?.live ? "No data.live in .uilab/project.json" : data.variants.find((v) => v.id === "recorded")?.recordedAt
                    ? `Last: ${new Date(data.variants.find((v) => v.id === "recorded")!.recordedAt!).toLocaleString()}` : "Nothing recorded yet"}
                </span>
              </div>
            </Dropdown.Item>
            <Dropdown.Item id="restart" textValue="Restart lab">
              <RefreshCw size={13} />
              <div className="flex flex-col">
                <Label>Restart lab</Label>
                <span className="text-[11px] text-muted">The lab and the project's dev server start again; the queue stays</span>
              </div>
            </Dropdown.Item>
            <Dropdown.Item id="clear" textValue="Clear queue"><Label>Clear queue</Label></Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>

      {session?.app ? <AppStatus /> : (
      <Tooltip delay={300}>
        <Chip size="sm" variant="soft" color={session ? "success" : "default"}>
          <span className={`size-1.5 rounded-full ${session ? "bg-success" : "bg-muted"}`} />
          <Chip.Label>{session ? `dev server · :${devPort}` : "no project"}</Chip.Label>
        </Chip>
        <Tooltip.Content>{session ? `${session.devUrl} — the project's own dev server (${session.project.adapter}) with the uilab stamping` : "Open a project: uilab open <path>"}</Tooltip.Content>
      </Tooltip>
      )}

      {data?.recording && (
        <Chip size="sm" variant="soft" color="danger">
          <span className="size-1.5 animate-pulse rounded-full bg-danger" />
          <Chip.Label>recording live GETs…</Chip.Label>
        </Chip>
      )}

      <span className="flex-1" />

      {/* Three modes (PLAN #99, #104): Navigate · Comment/Edit (Draw on top) · Play. */}
      <ToggleButtonGroup
        size="sm"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[mode]}
        onSelectionChange={(k) => { const v = [...k][0]; if (v) useLab.getState().setMode(v as CanvasMode); }}
      >
        <Tooltip delay={300}>
          <ToggleButton id="pan" isIconOnly aria-label="Navigate"><Hand size={14} /></ToggleButton>
          <Tooltip.Content className="flex items-center gap-2">Navigate — move around <Kbd>H</Kbd> · hold <Kbd>Space</Kbd></Tooltip.Content>
        </Tooltip>
        <Tooltip delay={300}>
          <ToggleButton id="inspect" isIconOnly aria-label="Comment/Edit"><MousePointer2 size={14} /></ToggleButton>
          <Tooltip.Content className="flex items-center gap-2">Comment/Edit — click an element to comment on it or change it <Kbd>C</Kbd></Tooltip.Content>
        </Tooltip>
        <Tooltip delay={300}>
          <ToggleButton id="interact" isIconOnly aria-label="Play"><Play size={14} /></ToggleButton>
          <Tooltip.Content className="flex items-center gap-2">Play — use the app, canvas follows where taps lead <Kbd>P</Kbd></Tooltip.Content>
        </Tooltip>
      </ToggleButtonGroup>
      <Tooltip delay={300}>
        <ToggleButton size="sm" isIconOnly aria-label="Draw" isSelected={drawing} onChange={(v) => useLab.getState().setDrawing(v)}>
          <PenLine size={14} />
        </ToggleButton>
        <Tooltip.Content className="flex items-center gap-2">Draw on a screen to show what should change <Kbd>D</Kbd></Tooltip.Content>
      </Tooltip>

      <Tooltip delay={300}>
        <ToggleButton size="sm" isIconOnly aria-label="Flow mode" isSelected={showFlows} onChange={(v) => useLab.getState().setShowFlows(v)}>
          <Workflow size={14} />
        </ToggleButton>
        <Tooltip.Content className="flex items-center gap-2">Flow mode: arrows between screens; in Play a tap that opens another screen moves the canvas there <Kbd>F</Kbd></Tooltip.Content>
      </Tooltip>

      <PhoneSwitch />

      <div className="flex items-center">
        <Button isIconOnly size="sm" variant="ghost" aria-label="Zoom out" onPress={() => rf.zoomOut({ duration: 200 })}><Minus size={14} /></Button>
        <ZoomLabel />
        <Button isIconOnly size="sm" variant="ghost" aria-label="Zoom in" onPress={() => rf.zoomIn({ duration: 200 })}><Plus size={14} /></Button>
        <Tooltip delay={300}>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Fit all" onPress={() => rf.fitView({ padding: 0.08, duration: 450 })}><Maximize size={14} /></Button>
          <Tooltip.Content>Fit all frames</Tooltip.Content>
        </Tooltip>
      </div>

      <span className="flex-1" />

      {pending > 0 && (
        // Pending edits on any number of elements, applied together (PLAN #105).
        <div className="flex items-center gap-1 rounded-full bg-accent/15 py-0.5 pl-3 pr-1 text-xs">
          <span className="text-accent">{pending} edit{pending > 1 ? "s" : ""} pending</span>
          <Tooltip delay={300}>
            <Button isIconOnly size="sm" variant="ghost" aria-label="Undo all edits" className="size-6 min-w-6" onPress={() => useLab.getState().discardEdits()}><Undo2 size={13} /></Button>
            <Tooltip.Content className="flex items-center gap-2">Undo all · one step <Kbd>Ctrl+Z</Kbd></Tooltip.Content>
          </Tooltip>
          <Button size="sm" variant="primary" className="h-6 px-2.5 text-xs" aria-label="Apply edits" onPress={() => void applyAll()}><Check size={12} /> Apply</Button>
        </div>
      )}
      {session && <ShipButton />}

      <Chip size="md" variant="soft" color={working ? "warning" : "default"} className="gap-1.5">
        {working ? <Spinner size="sm" color="warning" className="size-3.5" /> : <Bot size={14} />}
        <Chip.Label>
          {working ? `${agentName(runner?.agent)} · working on #${working.n}${runner?.model ? ` · ${runner.model}` : ""}` : runner?.state === "blocked" ? "Agent · blocked" : `${agentName(pickNow().agent)} · idle`}
          {queued > 0 && <span className="text-muted"> · {queued} queued</span>}
        </Chip.Label>
      </Chip>
    </header>
  );
}

/** The zoom readout on its own: only it re-renders while the camera zooms, rounded to whole percent. */
function ZoomLabel() {
  const pct = useStore((s) => Math.round(s.transform[2] * 100));
  return <span className="w-11 text-center font-mono text-xs text-muted">{pct}%</span>;
}

/** Phone view for every screen (PLAN #139): on/off, and how the page is opened on the phone. A frame can override it. */
function PhoneSwitch() {
  const on = useLab((s) => s.phoneOn);
  const look = useLab((s) => s.phoneLook);
  const looks = { safari: "Safari", home: "Home Screen" } as const;
  return (
    <div className="flex items-center">
      <Tooltip delay={300}>
        <ToggleButton size="sm" isIconOnly aria-label="Phone view" isSelected={on} onChange={(v) => useLab.getState().setPhone(v)}>
          <Smartphone size={14} />
        </ToggleButton>
        <Tooltip.Content>Phone view: every screen inside an {DEVICE.name}, as opened in {looks[look]}</Tooltip.Content>
      </Tooltip>
      <Dropdown>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Phone view look" className="w-5 min-w-5"><ChevronDown size={12} /></Button>
        <Dropdown.Popover placement="bottom" className="min-w-64">
          <Dropdown.Menu aria-label="Phone view look" onAction={(k) => useLab.getState().setPhone(true, k as keyof typeof looks)}>
            <Dropdown.Item id="safari" textValue="Safari">
              <div className="flex flex-col">
                <Label className={on && look === "safari" ? "font-semibold" : ""}>{on && look === "safari" ? "✓ " : ""}Safari</Label>
                <span className="text-[11px] text-muted">Status bar on top, address bar below: a shorter screen</span>
              </div>
            </Dropdown.Item>
            <Dropdown.Item id="home" textValue="Home Screen">
              <div className="flex flex-col">
                <Label className={on && look === "home" ? "font-semibold" : ""}>{on && look === "home" ? "✓ " : ""}Home Screen</Label>
                <span className="text-[11px] text-muted">Added to the Home Screen: full screen, safe areas as on the phone</span>
              </div>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </div>
  );
}
