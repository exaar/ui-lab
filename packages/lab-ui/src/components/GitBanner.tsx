import { useState } from "react";
import { Button, Spinner, toast } from "@heroui/react";
import { GitBranch, TriangleAlert } from "lucide-react";
import { useLab } from "../store";
import { api } from "../session";
import type { InitPreview } from "../types";

/** A project that isn't a git repository (PLAN #68): every lab change is a commit you can revert, so nothing runs until
 *  the user agrees to «Init git». They see what the first commit holds first; nothing leaves the machine. */
export function GitBanner() {
  const git = useLab((s) => s.git);
  const [preview, setPreview] = useState<InitPreview | null>(null);
  const [busy, setBusy] = useState<"look" | "init" | null>(null);
  if (git !== false) return null;
  const look = async () => {
    setBusy("look");
    try { setPreview(await api.gitPreview()); } catch (e) { toast.danger("Can't look", { description: String((e as Error).message ?? e) }); }
    setBusy(null);
  };
  const init = async () => {
    setBusy("init");
    try { useLab.getState().setQueue(await api.gitInit()); toast.success("Git initialised", { description: "First commit made. The lab can run tasks now." }); }
    catch (e) { toast.danger("Init git failed", { description: String((e as Error).message ?? e) }); }
    setBusy(null);
  };
  const mb = (b: number) => (b / 1048576).toFixed(b > 10 * 1048576 ? 0 : 1);
  return (
    <div className="absolute left-1/2 top-3 z-10 flex w-[min(640px,calc(100%-24px))] -translate-x-1/2 flex-col gap-2 rounded-2xl bg-surface px-4 py-3 shadow-lg ring-1 ring-warning/40">
      <div className="flex items-center gap-3">
        <GitBranch size={16} className="shrink-0 text-warning" />
        <div className="min-w-0 flex-1 text-[12px] leading-snug">
          <div className="font-semibold">This project isn't a git repository</div>
          <div className="text-muted">The lab saves every change as a commit you can revert, so it needs one. «Init git» makes a local repository with a first commit of the project as it is. Nothing is uploaded anywhere.</div>
        </div>
        {!preview && <Button size="sm" variant="secondary" isPending={busy === "look"} onPress={() => void look()}>Review first commit</Button>}
      </div>
      {preview && (
        <div className="rounded-xl bg-background/60 p-3 text-[12px]">
          <div><b>{preview.files}</b> files · {mb(preview.bytes)} MB, following the project's .gitignore{preview.top.length ? ":" : ""}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted">
            {preview.top.slice(0, 16).map((t) => <span key={t.name}>{t.name} <span className="opacity-60">{t.files}</span></span>)}
          </div>
          {(preview.secrets.length > 0 || preview.big.length > 0) && (
            <div className="mt-2 flex gap-2 rounded-lg bg-warning/10 p-2 text-[11px] text-warning">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" />
              <div>
                {preview.secrets.length > 0 && <div>Looks private, would be committed: <span className="font-mono">{preview.secrets.slice(0, 8).join(", ")}</span></div>}
                {preview.big.length > 0 && <div>Big files: <span className="font-mono">{preview.big.slice(0, 5).map((b) => `${b.path} (${b.mb} MB)`).join(", ")}</span></div>}
                <div className="text-muted">Add them to the project's .gitignore first if they shouldn't be in history, then review again.</div>
              </div>
            </div>
          )}
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onPress={() => setPreview(null)}>Cancel</Button>
            <Button size="sm" variant="ghost" isPending={busy === "look"} onPress={() => void look()}>Review again</Button>
            <Button size="sm" variant="primary" isDisabled={!!busy} onPress={() => void init()}>
              {busy === "init" ? <Spinner size="sm" className="size-3.5" /> : <GitBranch size={13} />} Init git
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
