// Git checkpoints for agent tasks (PLAN #30): one commit per task on the current branch, never pushed.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";

export const run = (cmd: string, args: string[], cwd: string, timeout = 60_000) =>
  new Promise<{ code: number; out: string }>((res) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      res({ code: err ? ((err as any).code ?? 1) : 0, out: String(stdout) + String(stderr) });
    });
  });

const sha = (p: string) => { try { return crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex"); } catch { return "<missing>"; } };

export interface Snapshot { /** git-root-relative path → content hash (dirty/untracked files only) */ hash: Map<string, string>; /** saved bytes of files that were dirty, for exact restore */ saved: Map<string, Buffer | null> }

export function createGit(projectDir: string) {
  // git reports the real path (macOS: /var → /private/var); compare like with like.
  const projectRoot = fs.realpathSync.native(projectDir);
  let root = "";
  const git = (args: string[], timeout?: number) => run("git", args, root || projectRoot, timeout);
  const init = async () => {
    const r = await run("git", ["rev-parse", "--show-toplevel"], projectRoot);
    if (r.code) throw new Error("not a git repository: " + projectRoot);
    root = fs.realpathSync.native(r.out.trim().split(/\r?\n/)[0]);
    return root;
  };
  /** git-root-relative ↔ project-relative */
  const toProject = (p: string) => path.relative(projectRoot, path.join(root, p)).replace(/\\/g, "/");
  const toRoot = (p: string) => path.relative(root, path.join(projectRoot, p)).replace(/\\/g, "/");

  const dirty = async (): Promise<string[]> => {
    const r = await git(["status", "--porcelain=v1", "-uall", "-z"]);
    const parts = r.out.split("\0").filter(Boolean);
    const out: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i];
      out.push(e.slice(3));
      if (e[0] === "R" || e[0] === "C") i++; // rename: next entry is the old path
    }
    return out;
  };
  const trackedDirty = async () => {
    const r = await git(["status", "--porcelain=v1", "-uno", "-z"]);
    return r.out.split("\0").filter(Boolean).map((e) => e.slice(3));
  };

  const snapshot = async (): Promise<Snapshot> => {
    const hash = new Map<string, string>(), saved = new Map<string, Buffer | null>();
    for (const p of await dirty()) {
      const abs = path.join(root, p);
      hash.set(p, sha(abs));
      try { const st = fs.statSync(abs); saved.set(p, st.size < 4 * 1024 * 1024 ? fs.readFileSync(abs) : null); } catch { saved.set(p, null); }
    }
    return { hash, saved };
  };
  /** Files whose content changed since the snapshot (git-root-relative). */
  const changedSince = async (s: Snapshot) => {
    const out: string[] = [];
    for (const p of await dirty()) if (s.hash.get(p) !== sha(path.join(root, p))) out.push(p);
    // dirty before, clean now (agent restored it to HEAD): also a change
    for (const p of s.hash.keys()) if (!out.includes(p) && s.hash.get(p) !== sha(path.join(root, p))) out.push(p);
    return out;
  };
  const inHead = async (p: string) => (await git(["cat-file", "-e", `HEAD:${p}`])).code === 0;
  /** Put files back exactly as they were at the snapshot. */
  const restore = async (s: Snapshot, files: string[]) => {
    for (const p of files) {
      const abs = path.join(root, p);
      if (s.saved.has(p)) {
        const b = s.saved.get(p);
        if (b) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, b); }
        else if (s.hash.get(p) === "<missing>") fs.rmSync(abs, { force: true });
      } else if (await inHead(p)) await git(["checkout", "HEAD", "--", p]);
      else fs.rmSync(abs, { force: true });
    }
  };
  /** A machine without a git identity can still make the lab's commits; the user's own identity wins when set. */
  const who = async () => ((await git(["config", "user.email"])).out.trim() ? [] : ["-c", "user.name=UI Lab", "-c", "user.email=uilab@localhost"]);
  const commit = async (files: string[], message: string) => {
    const a = await git(["add", "-A", "--", ...files]);
    if (a.code) throw new Error("git add failed: " + a.out.slice(0, 400));
    const c = await git([...(await who()), "commit", "-q", "-m", message, "--", ...files]);
    if (c.code) throw new Error("git commit failed: " + c.out.slice(0, 400));
    const h = await git(["rev-parse", "HEAD"]);
    return h.out.trim();
  };
  const numstat = async (sha: string) => {
    const r = await git(["show", "--numstat", "--format=", sha]);
    return r.out.trim().split(/\r?\n/).filter(Boolean).map((l) => {
      const [add, del, p] = l.split("\t");
      return { path: toProject(p), add: Number(add) || 0, del: Number(del) || 0 };
    });
  };
  const diffText = async (sha: string) => (await git(["show", "--format=", "--unified=3", sha])).out;
  const revert = async (sha: string) => {
    const r = await git([...(await who()), "revert", "--no-edit", sha]);
    if (r.code) { await git(["revert", "--abort"]); throw new Error("git revert failed (later changes touch the same lines?): " + r.out.slice(0, 300)); }
    return (await git(["rev-parse", "HEAD"])).out.trim();
  };
  const head = async () => (await git(["rev-parse", "HEAD"])).out.trim();
  /** Subjects of the commits in `range` that touched the project outside its .uilab/. */
  const logSubjects = async (range: string) => {
    const dir = path.relative(root, projectRoot).replace(/\\/g, "/") || ".";
    return (await git(["log", "--format=%s", range, "--", dir, `:(exclude)${path.posix.join(dir, ".uilab")}`])).out.split(/\r?\n/).filter(Boolean);
  };
  const branch = async () => (await git(["branch", "--show-current"])).out.trim();
  return { init, head, logSubjects, dirty, trackedDirty, snapshot, changedSince, restore, commit, numstat, diffText, revert, branch, toProject, toRoot, get root() { return root; } };
}

// ── A project that isn't a git repository (PLAN #68): «Init git» runs only on the user's consent, after they saw what the
//    first commit would hold. Nothing leaves the machine: no remote is added.
const SECRETISH = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|session|sqlite3?|db|kdbx)|.*(secret|token|credential|password|passwd).*|id_rsa.*|\.npmrc|\.pypirc)$/i;
export interface InitPreview { repo: boolean; files: number; bytes: number; top: { name: string; files: number }[]; secrets: string[]; big: { path: string; mb: number }[] }

/** What `git add -A` would take in, honouring the project's own .gitignore, without touching the project. */
export async function previewInit(projectDir: string): Promise<InitPreview> {
  const inRepo = (await run("git", ["rev-parse", "--show-toplevel"], projectDir)).code === 0;
  if (inRepo) return { repo: true, files: 0, bytes: 0, top: [], secrets: [], big: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uilab-git-"));
  try {
    await run("git", ["init", "-q", tmp], projectDir);
    const r = await run("git", ["--git-dir", path.join(tmp, ".git"), "--work-tree", projectDir, "ls-files", "--others", "--exclude-standard", "-z"], projectDir, 120_000);
    const files = r.out.split("\0").filter(Boolean).map((f) => f.replace(/\\/g, "/"));
    const top = new Map<string, number>();
    let bytes = 0;
    const big: InitPreview["big"] = [];
    for (const f of files) {
      const k = f.includes("/") ? f.split("/")[0] + "/" : f;
      top.set(k, (top.get(k) ?? 0) + 1);
      try { const n = fs.statSync(path.join(projectDir, f)).size; bytes += n; if (n > 5 * 1024 * 1024) big.push({ path: f, mb: Math.round(n / 1048576) }); } catch { /* gone */ }
    }
    return { repo: false, files: files.length, bytes, top: [...top].map(([name, n]) => ({ name, files: n })).sort((a, b) => b.files - a.files).slice(0, 30),
      secrets: files.filter((f) => SECRETISH.test(f) && !/\.example$|\.sample$|\.template$/.test(f)).slice(0, 30), big: big.slice(0, 20) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** git init + one commit of everything the project's .gitignore lets in. */
export async function initRepo(projectDir: string) {
  if ((await run("git", ["rev-parse", "--show-toplevel"], projectDir)).code === 0) return;
  const step = async (args: string[]) => { const r = await run("git", args, projectDir, 180_000); if (r.code) throw new Error(`git ${args[0]} failed: ${r.out.slice(0, 400)}`); };
  await step(["init", "-q"]);
  await step(["add", "-A"]);
  // A machine without a git identity can still make the first commit; the user's own identity wins when set.
  const who = (await run("git", ["config", "user.email"], projectDir)).out.trim() ? [] : ["-c", "user.name=UI Lab", "-c", "user.email=uilab@localhost"];
  await step([...who, "commit", "-q", "--allow-empty", "-m", "Initial commit (before UI Lab)"]);
}
