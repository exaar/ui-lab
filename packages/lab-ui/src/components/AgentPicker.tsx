import { useState } from "react";
import { Button, Input, Popover } from "@heroui/react";
import { Bot, ChevronDown } from "lucide-react";
import { pickNow, useLab } from "../store";

/** Agent + model for the next Send and the project tasks (PLAN #59): any agent found, its suggested models, or any id. */
export function AgentPicker({ placement = "top start" }: { placement?: "top start" | "bottom end" | "bottom start" }) {
  const agents = useLab((s) => s.agents);
  useLab((s) => s.pick);
  const now = pickNow();
  const agentId = now.agent ?? agents?.preferred;
  const agent = agents?.list.find((a) => a.id === agentId);
  const [custom, setCustom] = useState("");
  const set = (p: { agent?: string; model?: string }) => useLab.getState().setPick({ agent: p.agent ?? agentId, model: p.model });
  const label = `${agent?.name ?? "Agent"} · ${now.model || "default"}`;

  return (
    <Popover>
      <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px]" aria-label="Agent and model">
        <Bot size={13} /> {label} <ChevronDown size={12} className="text-muted" />
      </Button>
      <Popover.Content placement={placement} className="w-[320px]">
        <Popover.Dialog className="flex flex-col gap-3 p-1">
          <Popover.Heading className="text-sm font-semibold">Agent for the next Send</Popover.Heading>
          <div className="flex flex-col gap-1">
            {(agents?.list ?? []).map((a) => (
              <button key={a.id} disabled={!a.ok} onClick={() => set({ agent: a.id })}
                className={`flex items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] ring-1 ${a.id === agentId ? "bg-accent/15 ring-accent/50" : "ring-white/5 hover:ring-white/15"} disabled:cursor-not-allowed disabled:opacity-50`}>
                <span className="font-medium">{a.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{a.ok ? a.version : a.error}</span>
              </button>
            ))}
          </div>
          {agent?.ok && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-muted">Model</span>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Model">
                {["", ...agent.models, ...(now.model && !agent.models.includes(now.model) ? [now.model] : [])].map((m) => (
                  <button key={m || "default"} role="radio" aria-checked={(now.model ?? "") === m} onClick={() => set({ model: m || undefined })}
                    className={`h-7 rounded-lg px-2 text-[11px] ring-1 ${m ? "font-mono" : ""} ${(now.model ?? "") === m ? "bg-accent/15 ring-accent/50" : "ring-white/10 hover:ring-white/25"}`}>
                    {m || "Default"}
                  </button>
                ))}
              </div>
              <Input aria-label="Other model id" placeholder="Other model id, Enter" value={custom} className="h-7 font-mono text-[11px] ring-1 ring-white/10"
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && custom.trim()) { set({ model: custom.trim() }); setCustom(""); } }} />
              <span className="text-[11px] leading-snug text-muted">Default = whatever {agent.name} is set to use. Any id the agent accepts works.</span>
            </div>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
