// The few things that differ between Windows and macOS/Linux: process trees, shell commands, finding and starting
// CLIs (npm shims are .cmd files on Windows), opening a URL.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { exec, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

const WIN = process.platform === "win32";

/** Spawn a process whose whole tree killTree() can stop (own process group outside Windows). A Windows .cmd/.bat
 *  shim (npm-installed CLIs) only starts through the shell, so its arguments are quoted for cmd. */
export const spawnTree = (cmd: string, args: string[], opts: SpawnOptions): ChildProcess => {
  if (WIN && /\.(cmd|bat)$/i.test(cmd)) {
    const q = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`);
    return spawn([cmd, ...args].map(q).join(" "), [], { windowsHide: true, ...opts, shell: true });
  }
  return spawn(cmd, args, { windowsHide: true, ...opts, detached: !WIN });
};

/** A command line through the platform shell, as a process tree killTree() can stop (the project's own server/build). */
export const spawnShell = (command: string, opts: SpawnOptions): ChildProcess =>
  spawn(command, [], { windowsHide: true, ...opts, shell: true, detached: !WIN });

/** Full path of a command on PATH (PATHEXT on Windows), or undefined. */
export function findCommand(name: string): string | undefined {
  const exts = WIN ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean) : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const p = path.join(dir.replace(/^"|"$/g, ""), name + ext.toLowerCase());
      try { if (fs.statSync(p).isFile()) return p; } catch { /* next */ }
    }
  }
}

/** Stop a process tree. Resolves once Windows' taskkill is done; await it before reusing the tree's ports. */
export function killTree(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve();
  if (WIN) return new Promise((res) => {
    const k = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    k.on("error", () => res()); k.on("close", () => res());
  });
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }
  return Promise.resolve();
}

/** Wait until nothing listens on host:port (a server we stopped let go of it); false if it is still taken after `ms`. */
export async function portFree(port: number, host = "127.0.0.1", ms = 20_000): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    const taken = await new Promise<boolean>((res) => {
      const s = net.connect({ port, host });
      s.once("connect", () => { s.destroy(); res(true); });
      s.once("error", () => res(false));
    });
    if (!taken) return true;
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** Run a command line in the platform shell; never rejects. */
export const runShell = (command: string, cwd: string, timeout = 240_000) =>
  new Promise<{ code: number; out: string }>((res) => {
    exec(command, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      res({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: String(stdout) + String(stderr) });
    });
  });

/** Run a program with arguments (no shell parsing of ours); never rejects. */
export const runCommand = (cmd: string, args: string[], o: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; /** answers to its prompts */ input?: string } = {}) =>
  new Promise<{ code: number; out: string }>((res) => {
    const p = spawnTree(cmd, args, { cwd: o.cwd, env: o.env, stdio: [o.input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    if (o.input !== undefined) p.stdin!.end(o.input);
    let out = "";
    p.stdout!.on("data", (d) => (out += d));
    p.stderr!.on("data", (d) => (out += d));
    const t = setTimeout(() => killTree(p.pid), o.timeout ?? 30_000);
    p.on("error", (e) => { clearTimeout(t); res({ code: 127, out: e.message }); });
    p.on("close", (code) => { clearTimeout(t); res({ code: code ?? 1, out }); });
  });

/** Start a process that outlives us (the lab, started by the MCP server); its output goes to a log file. */
export function spawnDetached(cmd: string, args: string[], logFile: string) {
  const fd = fs.openSync(logFile, "a");
  const p = spawn(cmd, args, { detached: true, windowsHide: true, stdio: ["ignore", fd, fd] });
  fs.closeSync(fd);
  p.unref();
  return p.pid;
}

export function openUrl(url: string) {
  const [cmd, args] = WIN ? ["cmd", ["/c", "start", "", url]] : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" }).unref();
}
