// Codex on the person's own computer (the "my computer" place, macplace.ts; codexAwayFor in runner.ts): the SDK starts
// codexlaunch.ts, the broker (codexbroker.ts) starts that computer's own `codex` through the channel (macagent.ts ↔
// macchannel.ts) in the folder there, with the turn's token as the first line of its stdin (the channel passes no
// TASKDESK_* env), and its Taskdesk tools go through that computer's service and the channel back to the server.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { until } from "./testuntil.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

mock.method(os, 'hostname', () => 'anns-mac');

// A short folder: the turn's sockets below it must fit a unix socket path (104 bytes on macOS, whose os.tmpdir() is long).
const dir = fs.mkdtempSync(path.join(process.platform === "win32" ? os.tmpdir() : "/tmp", "td-codex-computer-"));
const data = path.join(dir, "data");
const log = path.join(dir, "log");
for (const d of [
  path.join(data, "events"),
  log,
  path.join(dir, ".local", "bin"),
])
  fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = "server";
process.env.TASKDESK_MOBILE = "0";
process.env.TASKDESK_ACCOUNT_USAGE = "off";
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, "homes");
process.env.TASKDESK_MAC_FAILOVER = "0";
// The computer runs commands in the person's login shell (`$SHELL -lc`, macagent.ts). A real login shell reads the
// machine's profile, and macOS's path_helper there puts /usr/local/bin first: a Codex installed on the Mac would answer
// instead of the fake one below ("Not logged in"). This shell runs the same command without the profile.
fs.writeFileSync(path.join(dir, "sh"), '#!/bin/sh\n[ "$1" = "-lc" ] && shift\nexec /bin/sh -c "$@"\n', { mode: 0o755 });
process.env.SHELL = path.join(dir, "sh");
process.env.PATH = `${path.join(dir, ".local", "bin")}:${path.dirname(process.execPath)}:${process.env.PATH}`;
fs.writeFileSync(
  path.join(data, "people.json"),
  JSON.stringify({
    people: [
      {
        id: "ann",
        name: "Ann",
        logins: ["ann@example.com"],
        linuxUser: "td-ann",
        admin: true,
        git: { name: "ann", email: "ann@example.com" },
        gateway: { port: 7400 },
        accountOrder: [],
        allowAgentWake: "no",
      },
    ],
  }),
);
fs.writeFileSync(
  path.join(data, "providers.json"),
  JSON.stringify([
    { id: "codex", kind: "codex", name: "OpenAI Codex", models: [""] },
  ]),
);

// The computer's own service (index.ts /servermcp/): passes the agent's MCP message over the channel. Its port goes
// into the hello (TASKDESK_PORT on that computer).
const agent = await import("./macagent.ts");
const local = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const [task, conn] = (req.url ?? "").slice("/servermcp/".length).split("/");
    const r = await agent.serverMcp(
      task,
      decodeURIComponent(conn ?? ""),
      String(req.headers["x-taskdesk-token"]),
      JSON.parse(body),
    );
    if (!r || typeof r.error === "string")
      return res.writeHead(403).end(JSON.stringify(r));
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify(r.body));
  });
});
await new Promise<void>((r) => local.listen(0, "127.0.0.1", () => r()));
process.env.TASKDESK_PORT = String((local.address() as { port: number }).port);

// Codex on the computer: `exec` reads its --config, starts mcp_servers.taskdesk (the bridge, with the token the shell
// read from stdin) and answers in exec's JSONL; anything else answers every request with an error.
fs.writeFileSync(
  path.join(dir, ".local", "bin", "codex"),
  `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const L = ${JSON.stringify(log)};
const a = process.argv.slice(2);
fs.appendFileSync(L + '/codex', JSON.stringify({ argv: a, cwd: process.cwd(), token: process.env.TASKDESK_MCP_TOKEN || null }) + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
if (a[0] !== 'exec') {
  readline.createInterface({ input: process.stdin }).on('line', (line) => { const m = JSON.parse(line); if (m.id !== undefined) out({ id: m.id, error: { code: -1, message: 'fake' } }); });
} else {
  const cfg = {};
  for (let i = 0; i < a.length; i++) if (a[i] === '--config') { const s = a[++i]; cfg[s.slice(0, s.indexOf('='))] = JSON.parse(s.slice(s.indexOf('=') + 1)); }
  let prompt = '';
  process.stdin.on('data', (d) => (prompt += d));
  process.stdin.on('end', () => {
    fs.appendFileSync(L + '/prompt', prompt);
    const b = spawn(cfg['mcp_servers.taskdesk.command'], cfg['mcp_servers.taskdesk.args'], { stdio: ['pipe', 'pipe', 'inherit'] });
    b.stdout.once('data', (d) => {
      const r = JSON.parse(String(d));
      const tools = r.result ? r.result.tools.length : -2;
      b.stdin.end();
      out({ type: 'thread.started', thread_id: 'thread-computer' });
      out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Codex ran on the computer with ' + tools + ' tools.' } });
      out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
    });
    b.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\\n');
  });
}
`,
  { mode: 0o755 },
);

const sock = path.join(dir, "serve.sock");
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;
const mc = await import("./macchannel.ts");
await import("./macplace.ts");
const store = await import("./store.ts");
const runner = await import("./runner.ts");
const { asPerson } = await import("./settings.ts");
const { issuedMcpToken } = await import("./authz.ts");

// The server's answer to the agent's tool calls (index.ts dispatchMcp), noting what reached it.
const calls: { task: string; connector: string; body: unknown }[] = [];
(await import("./mcpdispatch.ts")).setMcpDispatch(
  async (task, connector, body) => {
    calls.push({ task, connector, body });
    return {
      jsonrpc: "2.0",
      id: (body as { id: number }).id,
      result: { tools: [{ name: "ask_user" }, { name: "report_done" }] },
    };
  },
);

mc.setWhois(async () => ({
  node: { id: "nMac", name: "anns-mac" },
  os: "macOS",
  login: "ann@example.com",
}));
const { markSocketConn } = await import("./routes/router.ts");
const server = http.createServer((_q, r) => r.end());
server.on("connection", markSocketConn);
server.on("upgrade", (req, socket, head) => {
  req.headers["x-forwarded-for"] = "100.64.0.201";
  void mc.handleMacUpgrade(req, socket, head, {
    person: "ann",
    actor: { kind: "person", person: "ann" },
  });
});
await new Promise<void>((r) => server.listen(sock, r));
after(() => {
  agent.stopMacAgent();
  server.close();
  local.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const cwd = path.join(dir, "homes", "td-ann", "repo");
fs.mkdirSync(cwd, { recursive: true });

test("pair the computer", async () => {
  agent.startMacAgent();
  await until(
    "pending",
    () => agent.macAgentStatus().state === "waiting-for-ok",
  );
  mc.answerPairing("ann", true);
  await until(
    "connected with spawn",
    () =>
      mc.macCanSpawn("ann") &&
      mc.macStatus("ann").info?.caps.includes("mcp-relay"),
  );
  assert.equal(
    mc.macStatus("ann").info?.port,
    Number(process.env.TASKDESK_PORT),
  );
});

test("Codex on the computer runs there, its token on stdin only, its Taskdesk tools through the channel", async () => {
  const t = store.createTask({
    prompt: "fix it",
    cwd,
    model: "",
    provider: "codex",
    place: "my-mac",
    owner: "ann",
    createdBy: { kind: "person", person: "ann" },
  } as Parameters<typeof store.createTask>[0]);
  await asPerson("ann", () => runner.send(t.id, "hello", "continue", "person", undefined, { person: "ann" }));
  await until(
    "the turn ended",
    () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => e.kind === "assistant" && e.text.includes("Codex ran on the computer")),
    30_000,
    { detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, "text" in e ? String(e.text).slice(0, 300) : ""])) },
  );
  assert.ok(store.getEvents(t.id).some((e) => e.kind === "assistant" && e.text.includes("with 2 tools.")));
  assert.equal(store.getTask(t.id)?.sessionId, "thread-computer");
  const exec = fs.readFileSync(path.join(log, "codex"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { argv: string[]; cwd: string; token: string | null }).find((r) => r.argv[0] === "exec")!;
  // A per-turn token reached its env through stdin: never the task's own token, never in its argv or in the prompt.
  assert.ok(exec.token && exec.token !== issuedMcpToken(t.id));
  assert.ok(!exec.argv.join(" ").includes(exec.token));
  assert.ok(!fs.readFileSync(path.join(log, "prompt"), "utf8").includes(exec.token));
  // The server folder below the person's home is the same path below the computer's home (macplace.ts macCwd).
  assert.equal(fs.realpathSync(exec.cwd), fs.realpathSync(path.join(dir, "repo")));
  assert.ok(calls.some((c) => c.task === t.id));
});
