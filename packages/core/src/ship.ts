// Ship to live (docs/ship.md): runs the PROJECT's own ship command (.uilab/project.json → ship.command) and
// follows its machine-readable lines. The lab never builds or deploys itself; it only starts, watches and
// remembers. History (one entry per run, never overwritten) lives in .uilab/ships.json, full logs in .uilab/ships/.
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ProjectInfo } from "./adapter.ts";
import { run } from "./git.ts";
import { killTree, spawnTree } from "./platform.ts";

export interface ShipConfig { command: string; label?: string; target?: string }
export interface ShipStep { id: string; title: string; state: "run" | "ok" | "fail" }
export interface ShipPlan { head: string; live: string; commits: string[]; files: string[]; removed: string[]; suites: string[]; manual?: string[]; dirty?: string[] }
export interface ShipRun {
  id: string; startedAt: number; finishedAt?: number; ok?: boolean; error?: string;
  steps: ShipStep[]; plan?: ShipPlan; shipped?: string; items: { id: string; n: number; text: string }[]; log: string;
}
export interface ShipState {
  configured: boolean; label: string; target?: string;
  /** Commit on live per the project's --status, and what would ship now. */
  live?: string; pending?: { commits: string[]; files: number; suites: string[]; items: string[]; /** Groups it touches (PLAN #80). */ groups?: string[] };
  statusError?: string; checking: boolean;
  current: (Omit<ShipRun, "log"> & { lines: string[] }) | null;
  history: Omit<ShipRun, "log">[];
}

/** How long a ship command may linger after its final ::shipped / ::fail / ::status line. */
export const FINAL_GRACE_MS = Number(process.env.UILAB_SHIP_GRACE_MS) || 10_000;

type Item = { id: string; n: number; text: string; status: string; checkpoint?: string };

export function readShipConfig(project: ProjectInfo): ShipConfig | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(project.uilabDir, "project.json"), "utf8")).ship;
    return s?.command ? s : null;
  } catch { return null; }
}

export function createShip(o: { project: ProjectInfo; items: () => Item[]; onChange: () => void; log: (s: string) => void; groupsOf?: (files: string[]) => string[] }) {
  const { project } = o;
  const histFile = path.join(project.uilabDir, "ships.json");
  const logDir = path.join(project.uilabDir, "ships");
  const readHist = (): ShipRun[] => { try { return JSON.parse(fs.readFileSync(histFile, "utf8")); } catch { return []; } };
  let current: (ShipRun & { lines: string[] }) | null = null;
  let child: ChildProcess | null = null;
  let live: string | undefined, pending: ShipState["pending"], statusError: string | undefined, checking = false;

  /** Items whose checkpoint commit is not on live yet (accepted or still under review). */
  const unshipped = async (liveCommit: string) => {
    const out: string[] = [];
    for (const i of o.items()) {
      if (!i.checkpoint || !["accepted", "done"].includes(i.status)) continue;
      const r = await run("git", ["merge-base", "--is-ancestor", i.checkpoint, liveCommit], project.root);
      if (r.code !== 0) out.push(i.id);
    }
    return out;
  };

  /** Spawn the ship command; each stdout line → handler. Resolves with the exit code. */
  const exec = (args: string, onLine: (l: string) => void) => new Promise<number>((resolve) => {
    const cfg = readShipConfig(project)!;
    const p = spawnTree(`${cfg.command} ${args}`.trim(), [], { cwd: project.root, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    // A final line (::shipped / ::fail / ::status) ends the run even if the command never exits: a script with an open
    // handle (an unread fetch body, a keep-alive socket) would otherwise hold the lab at "running" forever.
    let end: number | null = null, grace: NodeJS.Timeout | undefined, settled = false;
    const finish = (code: number) => { if (settled) return; settled = true; clearTimeout(grace); if (buf) { onLine(buf); buf = ""; } resolve(code); };
    const line = (l: string) => {
      onLine(l);
      const final = l.startsWith("::shipped ") ? 0 : l.startsWith("::fail ") ? 1 : l.startsWith("::status ") ? 0 : null;
      if (final === null || end !== null) return;
      end = final;
      grace = setTimeout(() => { onLine(`(the command printed its result but did not exit in ${FINAL_GRACE_MS / 1000} s; the lab stopped it)`); killTree(p.pid); finish(end!); }, FINAL_GRACE_MS);
    };
    const on = (b: Buffer) => { buf += b.toString(); const ls = buf.split(/\r?\n/); buf = ls.pop()!; ls.forEach(line); };
    p.stdout!.on("data", on); p.stderr!.on("data", on);
    p.on("close", (code) => finish(code ?? 1));
    p.on("error", (e) => { onLine("::fail " + e.message); finish(1); });
    if (args === "") child = p;
  });

  const status = async () => {
    // Not configured (or the config was just removed/added by hand or by the set-up task): tell the lab anyway.
    if (!readShipConfig(project)) { live = pending = statusError = undefined; o.onChange(); return; }
    if (checking || current?.finishedAt === undefined && current) return;
    checking = true; o.onChange();
    let st: ShipPlan | null = null, err = "";
    await exec("--status", (l) => {
      if (l.startsWith("::status ")) { try { st = JSON.parse(l.slice(9)); } catch { /* ignore */ } }
      else if (l.startsWith("::fail ")) err = l.slice(7);
    });
    checking = false;
    if (st) {
      const s = st as ShipPlan;
      live = s.live; statusError = undefined;
      let groups: string[] | undefined;
      try { groups = o.groupsOf?.([...s.files, ...s.removed]); } catch { /* no groups shown */ }
      pending = { commits: s.commits, files: s.files.length + s.removed.length, suites: s.suites, items: await unshipped(s.live), groups: groups?.length ? groups : undefined };
    } else statusError = err || "ship --status gave no answer";
    o.onChange();
  };

  const start = () => {
    const cfg = readShipConfig(project);
    if (!cfg) throw new Error("no ship.command in .uilab/project.json");
    if (current && current.finishedAt === undefined) throw new Error("a ship is already running");
    const busy = o.items().filter((i) => ["sent", "in_progress"].includes(i.status));
    if (busy.length) throw new Error(`the agent is still working (#${busy.map((i) => i.n).join(", #")}); ship when the queue is idle`);
    const review = o.items().filter((i) => i.status === "done");
    if (review.length) throw new Error(`#${review.map((i) => i.n).join(", #")} not reviewed yet: accept or revert first (their commits would ship too)`);
    const id = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const items = o.items().filter((i) => pending?.items.includes(i.id)).map((i) => ({ id: i.id, n: i.n, text: i.text.slice(0, 140) }));
    current = { id, startedAt: Date.now(), steps: [], items, log: `.uilab/ships/${id}.log`, lines: [] };
    fs.mkdirSync(logDir, { recursive: true });
    const logStream = fs.createWriteStream(path.join(logDir, `${id}.log`));
    o.log(`ship ${id}: ${cfg.command}`);
    o.onChange();
    let t: NodeJS.Timeout | undefined;
    const changed = () => { clearTimeout(t); t = setTimeout(o.onChange, 200); };
    const cur = current;
    void exec("", (l) => {
      logStream.write(l + "\n");
      const last = cur.steps[cur.steps.length - 1];
      if (l.startsWith("::step ")) {
        const [, sid, ...title] = l.split(" ");
        if (last?.state === "run") last.state = "ok";
        cur.steps.push({ id: sid, title: title.join(" "), state: "run" });
      } else if (l.startsWith("::done ")) { const s = cur.steps.find((x) => x.id === l.slice(7).trim()); if (s) s.state = "ok"; }
      else if (l.startsWith("::plan ")) { try { cur.plan = JSON.parse(l.slice(7)); } catch { /* ignore */ } }
      else if (l.startsWith("::fail ")) { cur.error = l.slice(7); if (last?.state === "run") last.state = "fail"; }
      else if (l.startsWith("::shipped ")) cur.shipped = l.slice(10).trim();
      else if (!l.startsWith("::")) { cur.lines.push(l); if (cur.lines.length > 400) cur.lines.splice(0, cur.lines.length - 400); }
      changed();
    }).then((code) => {
      logStream.end();
      child = null;
      cur.finishedAt = Date.now();
      cur.ok = code === 0 && !!cur.shipped && !cur.error;
      if (!cur.ok && !cur.error) cur.error = `ship command exited with ${code}`;
      for (const s of cur.steps) if (s.state === "run") s.state = cur.ok ? "ok" : "fail";
      const { lines: _l, ...rec } = cur;
      fs.writeFileSync(histFile, JSON.stringify([...readHist(), rec], null, 2) + "\n");
      o.log(`ship ${id}: ${cur.ok ? "live " + cur.shipped?.slice(0, 7) : "FAILED " + cur.error}`);
      o.onChange();
      void status();
    });
  };

  return {
    status,
    start,
    stop() { killTree(child?.pid); },
    state(): ShipState {
      const cfg = readShipConfig(project);
      return {
        configured: !!cfg, label: cfg?.label ?? "Ship to live", target: cfg?.target,
        live, pending, statusError, checking,
        current: current ? { ...current, lines: current.lines.slice(-200), log: undefined } as ShipState["current"] : null,
        history: readHist().slice(-10).reverse(),
      };
    },
  };
}
