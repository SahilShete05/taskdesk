// Who called the API over 127.0.0.1 on this machine: the person's own app, or an agent? (docs/local-callers.md)
//
// On a Mac and on a single-user server the API's TCP port is open to every process of this user, agents included.
// The `x-taskdesk` header and the Host check stop web pages, not local processes: before this, an agent's `curl` was
// the person and passed every "only the person" rule that the `api` tool keeps. Here the kernel says which process
// owns the other end of the connection (Linux: /proc/net/tcp and /proc/<pid>/fd; macOS: lsof), and that process and
// its ancestors decide:
//
// - started by this service (its own process is an ancestor): an agent session, a tool, a connector, an agent's
//   terminal. Except a terminal the person opened in the app (`personTerminals`): that is the person's own shell.
// - carries TASKDESK_TASK=<a task of this service> (runner.ts gives it to every session; children inherit it, also
//   across setsid and daemons): that task's agent.
// - a Chrome that Taskdesk runs for agents (its --user-data-dir is one of `agentDirs`: the server browser, the Mac's
//   Taskdesk Chrome, the re-login Chrome): an agent, even when it shows the app's own page.
// - Linux, the service started by systemd: a process in the service's own cgroup (or the browser host's) was started
//   by Taskdesk even when it left the tree (double fork) and dropped the variable.
// - none of these: the person (the desktop app, a browser, their own terminal, a launchd job of theirs).
// - no process found (another Unix user, it went away, the lookup failed or took too long): an agent for this
//   request only, not kept for the connection (callerOf). Fails closed.
//
// The same rule holds on the service's unix sockets (unixCallerOf): the admin socket and the one `tailscale serve`
// forwards to are 0600, but agents of a single-user server run as the service's own user and can connect to both.
// There the kernel names the connecting process too (SO_PEERCRED), and a process of the service's own user is judged
// by the rules above; a process of another user (root's tailscaled, the admin's `sudo` scripts) is not one of ours.
//
// The pure parts (parsers, `classify`) are tested in localcaller.test.ts, the lookups with real processes on Linux.
import { execFile, spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import type net from 'node:net';

export type ProcInfo = {
  pid: number;
  ppid: number;
  /** TASKDESK_TASK of its environment (null: none, or not readable). */
  task: string | null;
  /** Its command line (macOS: with the environment after it, as `ps -E` prints it; macOS shows no environment for
   *  Apple's own programs such as curl and sh, so there TASKDESK_TASK comes from an ancestor like Claude Code). */
  cmd: string;
  /** Linux: its cgroup (v2 path). */
  cgroup?: string | null;
};

export type Caller =
  | { kind: 'person'; pid: number }
  | { kind: 'self' }
  | { kind: 'agent'; task: string | null; why: string; pid: number | null; failed?: boolean };

export type Rules = {
  /** This service's own pid. */
  self: number;
  /** Shell pids of terminals the person opened in the app (terminal.ts). */
  personTerminals: ReadonlySet<number>;
  /** Is this a task of this service? A TASKDESK_TASK of another instance (an agent trying a test instance) does not count. */
  knownTask: (id: string) => boolean;
  /** --user-data-dir folders of the browsers Taskdesk runs for agents (and everything below them). */
  agentDirs: readonly string[];
  /** Linux: cgroups whose processes Taskdesk started (the service's own unit, the browser host's). */
  agentCgroups?: readonly string[];
};

const MAX_DEPTH = 256;

/** Does this command line run a browser with its profile in one of `dirs`? */
export function agentBrowser(cmd: string, dirs: readonly string[]): boolean {
  for (const d of dirs) {
    const dir = d.replace(/\/+$/, '');
    if (!dir) continue;
    const flag = `--user-data-dir=${dir}`;
    for (let i = cmd.indexOf(flag); i >= 0; i = cmd.indexOf(flag, i + 1)) {
      const next = cmd[i + flag.length];
      if (next === undefined || next === '/' || /\s/.test(next) || next === '"' || next === "'") return true;
    }
  }
  return false;
}

export const inCgroup = (cg: string, base: string) => !!base && (cg === base || cg.startsWith(`${base}/`));

/** One process: who it is by the rules above. */
export function classifyOne(pid: number, procs: ReadonlyMap<number, ProcInfo>, r: Rules): Caller {
  if (pid === r.self) return { kind: 'self' };
  const start = procs.get(pid);
  if (!start) return { kind: 'agent', task: null, why: 'its process could not be read', pid };
  let task: string | null = null;
  const seen = new Set<number>();
  for (let p: ProcInfo | undefined = start, depth = 0; p && depth < MAX_DEPTH; p = procs.get(p.ppid), depth++) {
    if (p.pid === r.self) return { kind: 'agent', task, why: 'started by Taskdesk', pid };
    if (r.personTerminals.has(p.pid)) return { kind: 'person', pid };
    if (!task && p.task && r.knownTask(p.task)) task = p.task;
    if (agentBrowser(p.cmd, r.agentDirs)) return { kind: 'agent', task, why: 'a browser Taskdesk runs for agents', pid };
    seen.add(p.pid);
    if (p.ppid <= 1 || seen.has(p.ppid)) break;
  }
  if (task) return { kind: 'agent', task, why: 'it carries the TASKDESK_TASK of a task', pid };
  if (start.cgroup && r.agentCgroups?.some((c) => inCgroup(start.cgroup as string, c))) return { kind: 'agent', task: null, why: "it runs in Taskdesk's own cgroup", pid };
  return { kind: 'person', pid };
}

/** Every process that holds the connection's socket (usually one; a forked child shares it): the least trusted wins. */
export function classify(peers: readonly number[], procs: ReadonlyMap<number, ProcInfo>, r: Rules): Caller {
  if (!peers.length) return { kind: 'agent', task: null, why: 'no process of this user holds the connection', pid: null };
  const all = peers.map((p) => classifyOne(p, procs, r));
  return all.find((c) => c.kind === 'agent') ?? all.find((c) => c.kind === 'person') ?? all[0];
}

// --- Linux ---------------------------------------------------------------------------------------------------------

/** An IPv4 address and port as /proc/net/tcp writes them (address in host byte order, little endian here). */
export function tcpHex(ip: string, port: number): string | null {
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (!m) return null;
  const bytes = [m[4], m[3], m[2], m[1]].map((b) => Number(b).toString(16).padStart(2, '0'));
  return `${bytes.join('')}:${port.toString(16).padStart(4, '0')}`.toUpperCase();
}

/** The socket of the connection from `local` to `remote` (both in tcpHex form) in /proc/net/tcp: its owner uid and inode. */
export function findTcp(table: string, local: string, remote: string): { uid: number; inode: number } | null {
  for (const line of table.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[1] !== local || f[2] !== remote) continue;
    const inode = Number(f[9]);
    if (!inode) continue; // TIME_WAIT and the like: no process holds it
    return { uid: Number(f[7]), inode };
  }
  return null;
}

/** /proc/<pid>/stat: the parent pid (the command name in parentheses may hold spaces and parentheses itself). */
export function ppidOfStat(stat: string): number | null {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const ppid = Number(rest[1]);
  return Number.isFinite(ppid) ? ppid : null;
}

/** TASKDESK_TASK out of a NUL-separated environment (/proc/<pid>/environ). */
export function taskOfEnviron(environ: string): string | null {
  for (const kv of environ.split('\0')) if (kv.startsWith('TASKDESK_TASK=')) return kv.slice(14) || null;
  return null;
}

/** The cgroup v2 path out of /proc/<pid>/cgroup (the `0::` line). */
export function cgroupOf(text: string): string | null {
  const line = text.split('\n').find((l) => l.startsWith('0::'));
  return line ? line.slice(3).trim() || null : null;
}

async function readProcLinux(pid: number): Promise<ProcInfo | null> {
  const dir = `/proc/${pid}`;
  const stat = await fsp.readFile(`${dir}/stat`, 'utf8').catch(() => null);
  const ppid = stat === null ? null : ppidOfStat(stat);
  if (ppid === null) return null;
  // Another user's environ is not readable (EACCES): no task then, the rest still counts.
  const [environ, cmdline, cgroup] = await Promise.all([
    fsp.readFile(`${dir}/environ`, 'latin1').catch(() => ''),
    fsp.readFile(`${dir}/cmdline`, 'utf8').catch(() => ''),
    fsp.readFile(`${dir}/cgroup`, 'utf8').catch(() => ''),
  ]);
  return { pid, ppid, task: taskOfEnviron(environ), cmd: cmdline.split('\0').join(' ').trim(), cgroup: cgroupOf(cgroup) };
}

/** The pids that hold socket `inode` open. Only processes of `uid` (the socket's owner) can, and only theirs are readable. */
async function pidsOfInode(inode: number, uid: number): Promise<number[]> {
  const want = `socket:[${inode}]`;
  const out: number[] = [];
  const pids = (await fsp.readdir('/proc').catch(() => [] as string[])).filter((n) => /^\d+$/.test(n));
  await Promise.all(
    pids.map(async (p) => {
      const st = await fsp.stat(`/proc/${p}`).catch(() => null);
      if (!st || st.uid !== uid) return;
      const fds = await fsp.readdir(`/proc/${p}/fd`).catch(() => [] as string[]);
      for (const fd of fds) {
        if ((await fsp.readlink(`/proc/${p}/fd/${fd}`).catch(() => '')) === want) {
          out.push(Number(p));
          return;
        }
      }
    }),
  );
  return out.sort((a, b) => a - b);
}

/** The processes (with their ancestors) that hold the client end of a connection to this service. */
export async function lookupLinux(remoteIp: string, remotePort: number, localIp: string, localPort: number): Promise<Found> {
  const procs = new Map<number, ProcInfo>();
  const local = tcpHex(remoteIp, remotePort); // the client's own end
  const remote = tcpHex(localIp, localPort);
  if (!local || !remote) return { peers: [], procs };
  const table = await fsp.readFile('/proc/net/tcp', 'utf8').catch(() => '');
  const sock = findTcp(table, local, remote);
  if (!sock) return { peers: [], procs };
  const peers = await pidsOfInode(sock.inode, sock.uid);
  if (!peers.length) return { peers, procs, owner: sock.uid };
  for (const peer of peers) {
    for (let pid = peer, depth = 0; pid > 1 && !procs.has(pid) && depth < MAX_DEPTH; depth++) {
      const p = await readProcLinux(pid);
      if (!p) break;
      procs.set(pid, p);
      pid = p.ppid;
    }
  }
  return { peers, procs };
}

// --- macOS ---------------------------------------------------------------------------------------------------------

/**
 * `lsof -nP -iTCP:<port> -sTCP:ESTABLISHED -Fpn`: every connection to the service's port, both ends. Returns the
 * client port → the pids holding that client end (`127.0.0.1:52345->127.0.0.1:5270`; the service's own lines, with
 * its port first, are skipped).
 */
export function parseLsof(out: string, servicePort: number): Map<number, number[]> {
  const map = new Map<number, number[]>();
  let pid = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1)) || 0;
    else if (line.startsWith('n') && pid) {
      const m = /^n(.*):(\d+)->(.*):(\d+)$/.exec(line.trim());
      if (!m || Number(m[4]) !== servicePort) continue;
      const port = Number(m[2]);
      const list = map.get(port) ?? [];
      if (!list.includes(pid)) list.push(pid);
      map.set(port, list);
    }
  }
  return map;
}

/**
 * `ps -axww -o pid=,ppid=,command=` (every process, no environment), or `ps -Eww -o pid=,ppid=,command= -p …` (a few,
 * each with its environment after the command; macOS prints none for Apple's own programs such as curl and sh).
 */
export function parsePsAll(out: string): Map<number, ProcInfo> {
  const map = new Map<number, ProcInfo>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (!m) continue;
    const cmd = m[3].trim();
    const task = /(?:^|\s)TASKDESK_TASK=(\S+)/.exec(cmd)?.[1] ?? null;
    map.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), task, cmd });
  }
  return map;
}

const run = (file: string, args: string[], timeout = 5000) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 64 * 1024 * 1024, env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C' } }, (err, stdout) => {
      // lsof exits 1 when it finds nothing: that is an answer, not an error.
      if (err && !stdout) reject(err);
      else resolve(stdout);
    });
  });

type MacSnap = { at: number; ports: Map<number, number[]>; procs: Map<number, ProcInfo> };
let current: { at: number; p: Promise<MacSnap>; done: boolean } | null = null;
let next: Promise<MacSnap> | null = null;

/**
 * One lsof and one ps for every connection that opens in a burst (the app and a browser open several at once): a
 * snapshot that started after the connection answers it; else the one that starts when the running one ends, shared by
 * every connection waiting for it. So a burst costs at most two runs, never one per connection.
 */
export function macSnapshot(notBefore: number, take: () => Promise<MacSnap>): Promise<MacSnap> {
  if (current && current.at >= notBefore) return current.p;
  if (next) return next;
  if (current && !current.done) {
    const n: Promise<MacSnap> = current.p.catch(() => null).then(() => {
      if (next === n) next = null;
      return start(take);
    });
    next = n;
    return n;
  }
  return start(take);
}
function start(take: () => Promise<MacSnap>): Promise<MacSnap> {
  const c = { at: Date.now(), p: take(), done: false };
  current = c;
  void c.p.catch(() => {}).finally(() => (c.done = true));
  return c.p;
}
/** Tests: forget the shared snapshots. */
export const _resetMac = () => void ((current = null), (next = null));

const takeMac = (servicePort: number) => async (): Promise<MacSnap> => {
  const at = Date.now();
  const [lsof, ps] = await Promise.all([run('/usr/sbin/lsof', ['-nP', '-w', '-b', `-iTCP:${servicePort}`, '-sTCP:ESTABLISHED', '-Fpn']), run('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='])]);
  return { at, ports: parseLsof(lsof, servicePort), procs: parsePsAll(ps) };
};

async function lookupMac(remotePort: number, localPort: number, since: number) {
  let snap = await macSnapshot(since, takeMac(localPort));
  // Not in it (lsof ran a moment too early): one newer snapshot, shared with whoever else waits now.
  if (!snap.ports.has(remotePort)) snap = await macSnapshot(Date.now(), takeMac(localPort));
  const peers = snap.ports.get(remotePort) ?? [];
  // The environment (TASKDESK_TASK) only of the callers and their ancestors: a few processes, not all of them.
  const chain = new Set<number>();
  for (const peer of peers) for (let p = snap.procs.get(peer), d = 0; p && p.pid > 1 && !chain.has(p.pid) && d < MAX_DEPTH; p = snap.procs.get(p.ppid), d++) chain.add(p.pid);
  const procs = new Map(snap.procs);
  if (chain.size) {
    const env = parsePsAll(await run('/bin/ps', ['-Eww', '-o', 'pid=,ppid=,command=', '-p', [...chain].join(',')]));
    for (const [pid, p] of env) if (procs.has(pid)) procs.set(pid, { ...procs.get(pid)!, task: p.task });
  }
  return { peers, procs };
}

// --- per connection --------------------------------------------------------------------------------------------------

/** How long one lookup may take before the request goes on without it (as an agent, see `callerOf`). */
export const LOOKUP_MS = 4000;
const known = new WeakMap<net.Socket, Promise<Caller>>();
const born = new WeakMap<net.Socket, number>();

/**
 * Who holds the other end of this connection. One lookup per connection, kept for its life (keep-alive reuses it);
 * index.ts starts it as the connection opens, so it runs while the request's headers arrive.
 *
 * Fail-safe for the person, closed for agents: a lookup that fails is tried once more; one that still fails or takes
 * longer than LOOKUP_MS answers "agent" for this request only and is not kept, so the person's next request looks again.
 * The app keeps working meanwhile (agents may do nearly everything); only the "only the person" actions say no until a
 * lookup works. Failing open instead would let an agent make itself the person by making the lookup slow (many
 * processes, a busy machine). docs/local-callers.md. `o`: tests only.
 */
export function callerOf(
  sock: net.Socket,
  rules: () => Rules,
  o: { platform?: NodeJS.Platform; lookup?: (sock: net.Socket, platform: NodeJS.Platform) => Promise<Found | null>; ms?: number; trustRoot?: boolean } = {},
): Promise<Caller> {
  const platform = o.platform ?? process.platform;
  const lookup = o.lookup ?? lookupOf;
  const ms = o.ms ?? LOOKUP_MS;
  const had = known.get(sock);
  if (had) return had;
  if (!born.has(sock)) born.set(sock, Date.now());
  const attempt = async (): Promise<Caller> => {
    const { remoteAddress, remotePort, localAddress, localPort } = sock;
    if (!remoteAddress || !remotePort || !localAddress || !localPort) return { kind: 'agent', task: null, why: 'the connection has no address', pid: null };
    const found = await lookup(sock, platform);
    // The service runs on macOS and Linux only; anywhere else the old rule (no lookup there).
    if (!found) return { kind: 'person', pid: 0 };
    // Nobody of this user holds it (another user, or it went away): no answer to keep, the next request looks again.
    // Only the phone listener trusts root on a server (its Taskdesk network node): root can already read the token.
    if (!found.peers.length) {
      if (o.trustRoot && found.owner === 0) return { kind: 'person', pid: 0 };
      throw new Error(noPeerWhy(found.owner, process.getuid?.()));
    }
    return classify(found.peers, found.procs, rules());
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms);
    timer.unref();
  });
  const p = Promise.race([attempt().catch(() => attempt()), late])
    .finally(() => clearTimeout(timer))
    .catch((e): Caller => {
      if (known.get(sock) === p) known.delete(sock);
      return { kind: 'agent', task: null, why: `the lookup failed (${(e as Error).message})`, pid: null, failed: true };
    });
  known.set(sock, p);
  return p;
}

/** Linux: `owner` is the uid of the socket's client end, when the lookup found the socket but no process of it. */
export type Found = { peers: number[]; procs: Map<number, ProcInfo>; owner?: number };

/**
 * Why no process holds the connection, for the log. Another user's socket stays an agent's (fails closed); the log only
 * names it. uid 0 is how WSL's localhost relay shows a connection from Windows (the Windows browser, but also a Windows
 * program an agent starts through interop, so it is never trusted): docs/windows-wsl.md.
 */
export function noPeerWhy(owner: number | undefined, self: number | undefined): string {
  if (owner === undefined || owner === self) return 'no process of this user holds the connection';
  if (owner === 0) return 'the connection belongs to root, not to this user (on WSL: its localhost relay from Windows, see docs/windows-wsl.md)';
  return `the connection belongs to another user (uid ${owner})`;
}
function lookupOf(sock: net.Socket, platform: NodeJS.Platform): Promise<Found | null> {
  const { remoteAddress, remotePort, localAddress, localPort } = sock;
  if (platform === 'linux') return lookupLinux(remoteAddress!, remotePort!, localAddress!, localPort!);
  if (platform === 'darwin') return lookupMac(remotePort!, localPort!, born.get(sock) ?? 0);
  return Promise.resolve(null);
}

/** Linux: the cgroup of this process (to find what it started even after a double fork), when systemd started it. */
export async function ownCgroup(): Promise<string | null> {
  if (process.platform !== 'linux') return null;
  return serviceCgroup(await fsp.readFile('/proc/self/cgroup', 'utf8').catch(() => ''));
}

/** The cgroup out of /proc/self/cgroup when it is the service's own unit (deploy/taskdesk.service). A test instance,
 *  started by hand or by an agent, shares its starter's cgroup (an agent's unit, a login session): never that one. */
export function serviceCgroup(text: string): string | null {
  const cg = cgroupOf(text);
  return cg && cg.split('/').pop() === 'taskdesk.service' ? cg : null;
}

// --- unix sockets ----------------------------------------------------------------------------------------------------

/** Who connected to one of the service's unix sockets: a process of another user (root's tailscaled, a script run with
 *  sudo), or one of the service's own user, judged like a caller on the TCP port. */
export type UnixCaller = { kind: 'other-user'; uid: number } | Caller;

// Node has no call for SO_PEERCRED; perl has one, and perl-base is part of every Debian and Ubuntu install. The
// connection goes to it as fd 3 (a copy: the service's own end stays as it is).
const PEERCRED_PL = "use Socket; open(my $s, '+<&=', 3) or exit 2; my $c = getsockopt($s, SOL_SOCKET, SO_PEERCRED) or exit 3; my ($p, $u) = unpack('iI', $c); print \"$p $u\\n\";";

/** Linux: the pid and uid of the process that connected to this unix socket. */
export function unixPeerCred(sock: net.Socket, ms = LOOKUP_MS): Promise<{ pid: number; uid: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn('perl', ['-e', PEERCRED_PL], { stdio: ['ignore', 'pipe', 'ignore', sock], env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout: ms });
    let out = '';
    child.stdout?.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => {
      const m = /^(\d+) (\d+)$/.exec(out.trim());
      if (code === 0 && m) resolve({ pid: Number(m[1]), uid: Number(m[2]) });
      else reject(new Error(`SO_PEERCRED: no answer (exit ${code})`));
    });
  });
}

const unixKnown = new WeakMap<net.Socket, UnixCaller>();
const unixPending = new WeakMap<net.Socket, Promise<UnixCaller>>();

/**
 * Who connected to this unix socket, once per connection (index.ts starts it as the connection opens and waits for it
 * before each request). Linux only; elsewhere null (the Mac does not use these sockets). Fails closed: a lookup that
 * fails (also after one more try) counts as an agent of no task for that request, and the connection's next request
 * looks again (like callerOf). `o`: tests only.
 */
export function unixCallerOf(sock: net.Socket, rules: () => Rules, o: { platform?: NodeJS.Platform; cred?: (sock: net.Socket) => Promise<{ pid: number; uid: number }>; uid?: number } = {}): Promise<UnixCaller> | null {
  if ((o.platform ?? process.platform) !== 'linux') return null;
  const had = unixPending.get(sock);
  const known = unixKnown.get(sock);
  if (had && !(known?.kind === 'agent' && known.failed)) return had;
  unixKnown.delete(sock);
  const own = o.uid ?? process.getuid?.();
  const attempt = async (): Promise<UnixCaller> => {
    const cred = await (o.cred ?? unixPeerCred)(sock);
    if (cred.uid !== own) return { kind: 'other-user', uid: cred.uid };
    const procs = new Map<number, ProcInfo>();
    for (let pid = cred.pid, depth = 0; pid > 1 && !procs.has(pid) && depth < MAX_DEPTH; depth++) {
      const info = await readProcLinux(pid);
      if (!info) break;
      procs.set(pid, info);
      pid = info.ppid;
    }
    return classifyOne(cred.pid, procs, rules());
  };
  const p = attempt()
    .catch(() => attempt())
    .catch((e): UnixCaller => ({ kind: 'agent', task: null, why: `the lookup failed (${(e as Error).message})`, pid: null, failed: true }));
  unixPending.set(sock, p);
  void p.then((c) => unixKnown.set(sock, c));
  return p;
}

/** The answer of unixCallerOf for this connection, once it is there (undefined before, and off Linux). */
export const unixCallerKnown = (sock: net.Socket): UnixCaller | undefined => unixKnown.get(sock);

/** Did an agent open this unix connection (a process of the service's own user that Taskdesk started or that carries a
 *  task, or one the lookup could not name)? Then it did not come through `tailscale serve` or the Taskdesk network. */
export function agentPeer(sock: net.Socket): boolean {
  return unixKnown.get(sock)?.kind === 'agent';
}
