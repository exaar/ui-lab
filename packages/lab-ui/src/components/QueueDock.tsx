import { AnimatePresence, motion } from "motion/react";
import { Kbd, Spinner } from "@heroui/react";
import { ListTodo } from "lucide-react";
import { SENDABLE, useLab } from "../store";
import { itemsShape } from "../frameIndex";
import { QueuePanel } from "./QueuePanel";

const spring = { type: "spring", stiffness: 420, damping: 38, mass: 0.9 } as const;

/** Queue as a canvas overlay, bottom-left: a status pill that expands into the full queue. */
export function QueueDock() {
  const open = useLab((s) => s.queueOpen);
  const items = useLab((s) => itemsShape(s.items));
  const drafts = items.filter((i) => SENDABLE.includes(i.status) && i.status !== "failed").length;
  const failed = items.filter((i) => i.status === "failed").length;
  const queued = items.filter((i) => i.status === "sent").length;
  const review = items.filter((i) => i.status === "done").length;
  const working = items.find((i) => i.status === "in_progress");

  return (
    <motion.div
      layout
      transition={spring}
      style={{ borderRadius: open ? 20 : 999 }}
      className={`absolute bottom-3 left-3 z-30 overflow-hidden bg-surface/95 shadow-[0_24px_60px_-12px_rgba(0,0,0,.75)] ring-1 ring-white/10 backdrop-blur-xl ${
        open ? "flex h-[min(70vh,680px)] w-[400px] flex-col" : ""
      }`}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {open ? (
          <motion.div
            key="panel"
            className="flex min-h-0 flex-1 flex-col p-3"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.08, duration: 0.18 } }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
          >
            <QueuePanel onCollapse={() => useLab.getState().setQueueOpen(false)} />
          </motion.div>
        ) : (
          <motion.button
            key="pill"
            layout="position"
            onClick={() => useLab.getState().setQueueOpen(true)}
            className="flex h-10 items-center gap-2.5 whitespace-nowrap pl-3.5 pr-4 text-[13px] outline-none"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.06, duration: 0.15 } }}
            exit={{ opacity: 0, transition: { duration: 0.06 } }}
          >
            {working ? <Spinner size="sm" color="warning" className="size-4" /> : <ListTodo size={16} className="text-muted" />}
            <span className="font-semibold">Queue</span>
            {working && <Badge tone="warning">#{working.n} working</Badge>}
            {queued > 0 && <Badge tone="accent">{queued} queued</Badge>}
            {review > 0 && <Badge tone="success">{review} review</Badge>}
            {failed > 0 && <Badge tone="danger">{failed} failed</Badge>}
            {drafts > 0 && <Badge tone="default">{drafts} to send</Badge>}
            {!working && !queued && !review && !drafts && !failed && <span className="text-muted">empty</span>}
            <Kbd className="ml-0.5 h-5 text-[10px]">Q</Kbd>
          </motion.button>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function Badge({ tone, children }: { tone: "warning" | "accent" | "success" | "danger" | "default"; children: React.ReactNode }) {
  const c = {
    warning: "bg-warning/15 text-warning",
    danger: "bg-danger/15 text-danger",
    accent: "bg-accent/15 text-accent",
    success: "bg-success/15 text-success",
    default: "bg-white/8 text-muted",
  }[tone];
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${c}`}>{children}</span>;
}
