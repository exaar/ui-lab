import { useState } from "react";
import { Button, Chip, Dropdown, Header, Label, ListBox, ScrollShadow, Separator, toast } from "@heroui/react";
import { Box, Component, LayoutGrid, LayoutTemplate, Merge, MoreHorizontal, Pencil, Sparkles } from "lucide-react";
import { useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { api } from "../session";
import { inGroup, sharedFor } from "../groupView";
import { SHARED, type FrameDef, type FrameKind, type GroupInfo, type QueueItem } from "../types";

const KINDS: { kind: FrameKind; title: string }[] = [
  { kind: "page", title: "Pages" },
  { kind: "module", title: "Modules" },
  { kind: "component", title: "Components" },
];
const ICON: Record<FrameKind, typeof Box> = { page: LayoutTemplate, module: Box, component: Component };
export const groupFail = (e: unknown) => toast.danger("Groups", { description: String((e as Error).message ?? e) });

export function TreePanel() {
  const items = useLab((s) => itemsShape(s.items));
  const frames = useLab((s) => s.frames);
  const project = useLab((s) => s.session?.project);
  const groups = useLab((s) => s.groups);
  const focus = useLab((s) => s.focus);
  const selFrame = useLab((s) => s.selection?.frameId ?? s.focusFrameId);
  const variants = useLab((s) => s.data?.variants);
  const vName = (v?: string) => variants?.find((x) => x.id === v)?.name ?? v;
  const copied = new Set(frames.filter((f) => f.copyOf).map((f) => f.copyOf));
  const name = (id: string) => groups.find((g) => g.id === id)?.name ?? id;
  const usedBy = (f: FrameDef) => (f.usedBy?.length ? `used by ${f.usedBy.map(name).join(", ")}` : "used by no group");

  // Sections: one group in focus → its pages / modules / components + the shared components it uses (#85);
  // «All» → one section per group; no groups → as always.
  type Sec = { key: string; title: string; frames: FrameDef[]; note?: (f: FrameDef) => string | undefined };
  let sections: Sec[];
  if (!groups.length) sections = KINDS.map(({ kind, title }) => ({ key: kind, title, frames: frames.filter((f) => f.kind === kind) }));
  else if (focus === "all") sections = groups.map((g) => ({ key: g.id, title: g.name, frames: frames.filter((f) => inGroup(f, g.id)), note: g.id === SHARED ? usedBy : undefined }));
  else {
    const g = focus ?? groups[0].id;
    sections = [
      ...KINDS.map(({ kind, title }) => ({ key: kind, title, frames: frames.filter((f) => f.kind === kind && inGroup(f, g)), note: g === SHARED ? usedBy : undefined })),
      { key: "shared", title: "Shared", frames: g === SHARED ? [] : frames.filter((f) => sharedFor(f, g)), note: usedBy },
    ].filter((s) => s.frames.length);
  }

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-border bg-surface/40">
      <div className="px-4 pb-2 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Project</div>
        <div className="mt-1 truncate text-sm font-medium">{project?.name ?? "…"}</div>
        <div className="truncate font-mono text-[11px] text-muted">{project?.root}</div>
      </div>
      {groups.length > 0 && <GroupList groups={groups} focus={focus} frames={frames} items={items} />}
      <ScrollShadow className="min-h-0 flex-1 px-2 pb-3" hideScrollBar>
        {/* Actions only, no selection mode: with a selection React Aria turns later clicks into selection toggles and
            onAction stopped firing after the first one. The current frame is highlighted by hand. */}
        <ListBox
          aria-label="Frames"
          onAction={(key) => useLab.getState().focusFrame(String(key))}
          className="gap-0"
        >
          {sections.map(({ key, title, frames: list, note }) => (
            <ListBox.Section key={key}>
              <Header className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</Header>
              {list.map((f) => {
                const Icon = ICON[f.kind];
                const open = items.filter((i) => i.anchor.frameId === f.id && i.status !== "accepted");
                const working = open.some((i) => i.status === "in_progress");
                const sub = note?.(f);
                return (
                  <ListBox.Item key={f.id} id={f.id} textValue={f.name} aria-current={f.id === selFrame || undefined} className={`py-1.5 ${f.id === selFrame ? "bg-default text-foreground" : ""}`}>
                    <Icon size={14} className="shrink-0 text-muted" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px]">{f.name}</span>
                      {sub && <span className="truncate text-[10px] text-muted">{sub}</span>}
                    </span>
                    {f.origin === "authored" && <Sparkles size={11} className="shrink-0 text-muted" aria-label="agent-authored frame" />}
                    {f.route && (f.copyOf || copied.has(f.id)
                      ? <span className="max-w-24 truncate text-[11px] text-muted">{vName(f.variant)}</span>
                      : <span className="max-w-32 truncate font-mono text-[11px] text-muted">{f.route}</span>)}
                    {open.length > 0 && (
                      <Chip size="sm" variant="soft" color={working ? "warning" : "default"} className="h-4 px-1.5">
                        <Chip.Label className="text-[10px]">{open.length}</Chip.Label>
                      </Chip>
                    )}
                  </ListBox.Item>
                );
              })}
            </ListBox.Section>
          ))}
        </ListBox>
      </ScrollShadow>
      <div className="border-t border-border px-4 py-2.5 text-[11px] leading-relaxed text-muted">
        <Sparkles size={10} className="mr-1 inline" />= frame authored by the agent in <span className="font-mono">.uilab/frames</span>
      </div>
    </aside>
  );
}

/** The project's groups (PLAN #74–87): pick one to focus on, «All» stacks them; rename and merge from the row menu.
 *  A screen moves to another group from its frame header. */
function GroupList({ groups, focus, frames, items }: { groups: GroupInfo[]; focus: string | null; frames: FrameDef[]; items: QueueItem[] }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const st = useLab.getState;
  const groupOfItem = (i: QueueItem) => i.group ?? frames.find((f) => f.id === i.anchor.frameId)?.group;
  const openIn = (g: string) => items.filter((i) => i.status !== "accepted" && groupOfItem(i) === g).length;
  const screens = (g: string) => frames.filter((f) => f.group === g && !f.copyOf && (g === SHARED || f.kind === "page")).length;
  const save = (id: string) => {
    if (draft.trim()) void api.renameGroup(id, draft).then(({ groups: gs }) => st().setGroups(gs)).catch(groupFail);
    setRenaming(null);
  };
  const real = groups.filter((g) => !g.virtual);
  const row = (id: string, label: string, count: number, open: number, Icon?: typeof Box, menu?: React.ReactNode) => (
    <div key={id} className={`group/row flex items-center rounded-lg pr-1 ${focus === id ? "bg-default text-foreground" : "hover:bg-default/50"}`}>
      {renaming === id ? (
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => save(id)} aria-label="Group name"
          onKeyDown={(e) => { if (e.key === "Enter") save(id); if (e.key === "Escape") setRenaming(null); }}
          className="mx-1 my-0.5 min-w-0 flex-1 rounded-md bg-background px-2 py-1 text-[13px] outline-none ring-1 ring-accent/60" />
      ) : (
        <button onClick={() => st().setFocus(id)} aria-current={focus === id || undefined} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left">
          {Icon ? <Icon size={13} className="shrink-0 text-muted" /> : <span className={`size-1.5 shrink-0 rounded-full ${focus === id ? "bg-accent" : "bg-muted/50"}`} />}
          <span className="min-w-0 flex-1 truncate text-[13px]">{label}</span>
          {open > 0 && <Chip size="sm" variant="soft" className="h-4 px-1.5"><Chip.Label className="text-[10px]">{open}</Chip.Label></Chip>}
          <span className="font-mono text-[11px] text-muted">{count}</span>
        </button>
      )}
      {menu}
    </div>
  );
  return (
    <nav aria-label="Groups" className="px-2 pb-1">
      <Header className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Groups</Header>
      {row("all", "All", frames.filter((f) => f.kind === "page" && !f.copyOf).length, 0, LayoutGrid)}
      {groups.map((g) => row(g.id, g.name, screens(g.id), openIn(g.id), g.id === SHARED ? Component : undefined, g.virtual ? undefined : (
        <Dropdown>
          <Button isIconOnly size="sm" variant="ghost" aria-label={`${g.name} menu`} className="size-6 min-w-6 opacity-0 group-hover/row:opacity-100 data-[pressed]:opacity-100">
            <MoreHorizontal size={13} />
          </Button>
          <Dropdown.Popover placement="right top" className="min-w-52">
            <Dropdown.Menu aria-label={g.name} onAction={(k) => {
              const key = String(k);
              if (key === "rename") { setDraft(g.name); setRenaming(g.id); }
              else if (key.startsWith("merge:")) void api.mergeGroup(g.id, key.slice(6)).then(({ groups: gs, frames: fs }) => { st().setFrames(fs); st().setGroups(gs); }).catch(groupFail);
            }}>
              <Dropdown.Section>
                <Dropdown.Item id="rename" textValue="Rename"><Pencil size={13} /><Label>Rename…</Label></Dropdown.Item>
              </Dropdown.Section>
              {real.length > 1 ? <Separator /> : null}
              {real.length > 1 ? (
                <Dropdown.Section>
                  <Header className="px-2 pb-1 text-[11px] text-muted"><Merge size={11} className="mr-1 inline" />Merge into</Header>
                  {real.filter((x) => x.id !== g.id).map((x) => <Dropdown.Item key={x.id} id={`merge:${x.id}`} textValue={x.name}><Label>{x.name}</Label></Dropdown.Item>)}
                </Dropdown.Section>
              ) : null}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      )))}
    </nav>
  );
}
