import type { QueueStatus } from "../types";

export const STATUS: Record<QueueStatus, { label: string; color: "default" | "accent" | "success" | "warning" | "danger"; variant: "soft" | "primary" | "secondary" | "tertiary" }> = {
  draft: { label: "Draft", color: "default", variant: "soft" },
  sent: { label: "Queued", color: "accent", variant: "soft" },
  in_progress: { label: "Working", color: "warning", variant: "soft" },
  needs_answer: { label: "Needs answer", color: "warning", variant: "primary" },
  failed: { label: "Failed", color: "danger", variant: "soft" },
  done: { label: "Review", color: "success", variant: "soft" },
  accepted: { label: "Accepted", color: "default", variant: "tertiary" },
  reopened: { label: "Reopened", color: "danger", variant: "soft" },
};

export const ago = (t?: number) => {
  if (!t) return "";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};
