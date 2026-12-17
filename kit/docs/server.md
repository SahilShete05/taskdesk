[← README](../README.md)

# Server / Linux

The same Claude setup on a Taskdesk server, for each person's own Linux user `td-<person>` (the agents of [Taskdesk](https://github.com/taskdeskdev/taskdesk) on your server), and the server as the **one owner of every connector**: its keys and logins live there, and the Mac reaches the connectors through the server's **connector gateway**. So only the server ever renews a login; no refresh token is used in two places.

```bash
taskdesk export-to myserver --use-server    # into td-<your login name>: copy everything once, start the gateway, switch this Mac to it
taskdesk export-to myserver --user td-alice --use-server   # the same, with the user named
taskdesk export-to myserver --dry-run       # what would go, without reading a key or login
taskdesk use-local                        # this Mac back to its own connectors
```

## What `export-to` does

Into the person's own user `td-<person>` ([One Linux user per person](#one-linux-user-per-person)): `--user td-<person>`, else `td-<--person>`, else `td-<this Mac's login name>`. The server needs Taskdesk (`scripts/install-server.sh`), which brings the kit and the gateway unit.

1. **Kit:** `taskdesk` on the user's PATH points to the server's kit `/opt/taskdesk/kit` ([below](#on-a-taskdesk-server-since-20112026)); nothing is copied. uv too, when a connector needs `uvx` (Google).
2. **Your folder on the server** (see [One Linux user per person](#one-linux-user-per-person)), one JSON stream over ssh's stdin, never as an argument and never on the screen:
   - `connectors.json`, plus HTTP connectors registered in Claude Code by hand (e.g. a second Stripe login).
   - Every key the connectors need, from the Keychain into `secrets.json` (600), and the gateway key `TASKDESK_KIT_GATEWAY_TOKEN` (made on the Mac once, kept in its Keychain and on the server).
   - The Google logins (`google/<address>.json`).
   - Claude Code's connector logins (`mcpOAuth` from the Keychain item "Claude Code-credentials") into the gateway's `gateway-logins.json`.
   - A login or Google file the server has already is **kept**: the server renews them, the Mac's copies are older (`--force` overwrites).
3. **Your agents on the server** (`--no-agents` skips this): `~/.claude/CLAUDE.md` = the Mac's plus the line `@/opt/taskdesk/kit/assets/server-claude.md` (an import of [`assets/server-claude.md`](../assets/server-claude.md) from the server's kit, so a kit update reaches it without an export); `settings.json` gets `permissions`, `enabledPlugins`, `extraKnownMarketplaces` and `autoMemoryDirectory: ~/.taskdesk/memory` (hooks are not copied: focus and awake are macOS-only); the plugins; the skills from `~/.claude/skills` (not `synced`, the desktop app's, and not `ui-walkthrough`, Taskdesk's): the kit's own skills (links into the kit on the Mac) become links into the server's kit, the others are copied; the computer's Taskdesk memory (`~/.taskdesk/memory`, with Claude Code's own memory imported first; or `--memory <dir>`) **merged** with the server's `~/.taskdesk/memory`, the one folder every session there uses and the main copy ([Memory](#memory-the-server-is-the-main-copy)): nothing there is overwritten blindly, and from then on the Mac's sync job keeps both the same; and every connector in `~/.claude.json`, through the gateway on 127.0.0.1. Taskdesk reads `~/.claude.json` for each new session, so it needs no restart (`--restart` restarts it anyway).
4. **Gateway:** `taskdesk-gateway@td-<person>` (Taskdesk's unit, [below](#on-a-taskdesk-server-since-20112026)), enabled and restarted; it prints where it listens.
5. **`--use-server`:** the Mac switches to it (below).

Connectors with no login on the Mac to copy are listed at the end. Sign in to those once on the server, in a Taskdesk terminal (or `ssh myserver`, `sudo -u td-<you> -i`): `taskdesk gateway login <name>`. It prints a link; sign in, and paste the address the browser ends on (a `localhost` page that does not load). `taskdesk gateway status` lists the logins and until when their tokens run (no values).

### Logins from an app (no terminal)

```bash
taskdesk gateway login <name> --start --redirect https://<host>/oauth/cb/<person>/<name>
# {"connector":"…","url":"https://…/authorize?…","redirectUri":"…","state":"…","expiresAt":"…"}
taskdesk gateway login <name> --finish '<the address the browser was sent to>'
# {"connector":"…","ok":true}    on failure: {"ok":false,"error":"…"} and exit 1
```

`--start` registers a client for that redirect when needed (dynamic client registration; reused for the same redirect), keeps the PKCE verifier and the token endpoint it found in `gateway-pending.json` (600, 15 minutes, by `state`) and prints only what the browser needs. `--redirect` must be `https`, or `http` on `localhost`/`127.0.0.1`; without it the redirect is `http://localhost:53682/callback`. The app sends the browser to `url`, receives the redirect, and passes its full address to `--finish`, which checks the state, exchanges the code at that token endpoint and saves the login for the gateway. No token or verifier is ever printed. The login keeps that token endpoint: its refreshes go there, never where the server's metadata points later, and a code, refresh token or client secret goes only to an `https` token endpoint (or `http` on this machine). The token is asked for the connector's own address (`resource`): a resource the server's metadata names counts only when it is that address or a parent of it on the same origin, never another service's (RFC 9728). The secret of an OAuth app of the person's own (`--client-id`) stays in the key store and is read there at each refresh, so a rotated one counts; it is not copied into the login.

### JSON for tools

`taskdesk list --json`, `taskdesk gateway status --json` and `taskdesk secret list --json` print names and states only, never a key or token:

```bash
taskdesk list --json            # {"connectors":[{"name","type","kind":"local|key|login","state":"registered|not registered|waiting","waitsFor":[],"describe"}]}
taskdesk gateway status --json  # {"person","port","connectors":[{"name","kind","signedIn","expiresAt","renews","refreshedAt"}]}
taskdesk secret list --json     # {"backend":"file|keychain","names":[…],"items":[{"service","name","updatedAt","check":{"ok","at","detail"}}]}
taskdesk gateway check <name> --json   # {"name","ok","error"}: one initialize through this user's own gateway
taskdesk secret check <NAME> [--service s] --json   # {"ok":true|false|null,"detail","status","at"}
```

`gateway status --json` also gives each login connector a `state` (`ok`, `error`: the last renewal or call failed, `expired`, `needs-login`) and the last `error` (no token). The gateway keeps that error on the login until a renewal, a call or a new login works.

A login belongs to the address it was made at: `taskdesk remove <name>` deletes it with the connector, and `taskdesk add` over a name keeps it only when the address stays the same. Another address under that name starts without a login, and the gateway never sends (or renews) a login made at another address than the connector's: `gateway status` shows it as `needs-login`.

Keys of other services (the Keychain style `service`/`account` of the Mac, e.g. a deploy token) live in the same store: `taskdesk secret set <account> --service <service> --stdin`, read with `"$(taskdesk secret get <account> --service <service>)"` (refuses to print on a terminal without `--show`). `secret-checks.json` next to the store says how to check a key that has no well-known prefix: `{ "<service>/<account>": { "url": "https://…", "auth": "bearer|basic|raw|header:<name>", "method": "GET|POST" } }` (https only; the value only goes into that header). Built in, by the key's prefix: Stripe, GitHub, Linear, Slack, Resend, OpenRouter, OpenAI, Anthropic, Groq, xAI, Hugging Face, HubSpot, Cal.com and Telnyx. A check gives `ok: true` (the service took the key), `false` (it refused it) or `null` (unknown: no check known, not reachable, or the service answered 429 or 5xx, which says nothing about the key; the Check on the server says the same).

## Memory: the server is the main copy

The agents on the server write memory all day, so the server's Taskdesk memory (`~/.taskdesk/memory`, [docs/memory.md](../../docs/memory.md)) is the main copy and the computer's own Taskdesk memory (`~/.taskdesk/memory` there) follows it. Before each run, Claude Code's own memory folders on the computer are imported into it and Claude Code there is pointed at it (`autoMemoryDirectory`), so a terminal session writes into the same store. `taskdesk memory sync` keeps the two the same, in both directions, and the computer's background sync job (`com.taskdesk.kit.sync`, every 10 minutes) runs it. A saved setting from before (`~/.claude/memory` on the server) now means the store.

- **Per file, the newer one wins** (mtime; a tie goes to the server). The one it replaces is copied first to `~/.claude/backups/memory-sync/<time>/` on its side (last 30 runs kept). A file is only written while it is still what the sync saw (sha1), so a note an agent writes at that moment is left for the next run.
- **`MEMORY.md` is merged**, not copied: the server's lines in the server's order (for a file whose line differs, the newer side's line), then the lines only the Mac has, appended. No line twice for the same file.
- **A forgotten note goes on both sides.** A note forgotten in Taskdesk (Settings › Memory, `memory_forget`, the nightly run) leaves a tombstone; the sync moves the other side's copy to its trash too, unless that copy changed after the forget (then it is copied back, so no edit is lost). A file deleted by hand without a tombstone is only logged once (`deleted on the Mac, NOT deleted on the other side …`) and stays on the other side.
- **Server not reachable** (no network, or the desktop app not running): skipped quietly; the next run catches up.
- **The host** is the server's name on the Taskdesk network ([docs/mesh.md](../../docs/mesh.md)) (Settings › Environments › Taskdesk network shows it, e.g. `td-alice@taskdesk.mesh.internal`). While the desktop app runs, ssh goes through its loopback SSH forward (`lib/meshlive.mjs` reads the app's `mesh-live.json` and trusts it only while that app still runs; the forward's port changes per start, so the name is the known_hosts alias). The server's own host keys come with it and are pinned in `~/.config/taskdesk/mesh-known-hosts` (`StrictHostKeyChecking=yes`, never on first use). A Host block of yours for that name that sends it elsewhere (HostName, ProxyJump, ProxyCommand) wins; otherwise your User, IdentityFile … still apply. The person needs an SSH key on the server.
- The server side needs no kit update: memsync sends [`lib/memory-io.mjs`](../lib/memory-io.mjs) to `node -e` over ssh, as the server user (`sudo -u`).
- State (known files, last sync, deletions already logged) in `~/.config/taskdesk/memory-sync-state.json` on the Mac; the log is the sync job's (`~/Library/Logs/taskdesk-sync.log`, lines `memory: …`).

```bash
taskdesk memory                                        # where it syncs to
taskdesk memory setup myserver --user td-alice          # export-to --user td-<person> sets this itself
taskdesk memory sync --dry-run                         # what would change
taskdesk memory sync                                   # now
taskdesk memory off                                    # stop (nothing deleted)
```

## On a Taskdesk server (since 20.11.2026)

The kit is part of Taskdesk (`kit/` in taskdeskdev/taskdesk). Taskdesk's `scripts/install-server.sh` (every deploy, `sudo /opt/taskdesk-deploy/scripts/update-server.sh`) copies it to **`/opt/taskdesk/kit`** (root-owned, readable for every person's user), links `/usr/local/bin/taskdesk` to it, installs the gateway unit **`taskdesk-gateway@.service`** (Taskdesk's `deploy/`) and restarts the running gateways when the kit changed.

Each person is set up with `sudo scripts/person-gateway.sh td-<person>` (`add-person.sh` runs it and adds a line `td-<person>` to `/etc/taskdesk/kit.people`; every deploy runs it again for each line):

- settings from an older layout move to `~/.config/taskdesk` (`taskdesk _migrate`);
- `~/.local/bin/taskdesk` points to the kit;
- `taskdesk-gateway@td-<person>` is on once the person has a `gateway.json` (from `export-to`). A gateway on a server with only the Taskdesk network listens on `127.0.0.1` at once; on a server still running Tailscale it waits up to 5 minutes for a Tailscale address before it listens (while it runs and waits, the script says it is starting instead of failing; `hasTailscale`).

On a single-person server the agents run as the service's own user `taskdesk` and use its gateway. Once `/home/taskdesk/.config/taskdesk/gateway.json` exists, every deploy runs the same script for that user, so `taskdesk-gateway@taskdesk` is enabled and comes back after a restart or a reboot.

## The gateway

`taskdesk gateway serve` (lib/gateway.mjs, no dependencies) serves `http://<server>:<port>/u/<person>/mcp/<connector>` as a streamable-HTTP MCP server, for each connector of that person:

| Connector | On the server |
|---|---|
| Local (Google, Slack, Cal.com, HubSpot …) | runs once (`taskdesk run` with the person's folder), shared by every client; each client's `initialize` is answered from the one upstream start, request ids are mapped per client; stopped after 30 min idle |
| HTTP with a key (Linear, GitHub) | passed through, headers filled in from the person's keys |
| HTTP with a login (Notion, Vercel, Stripe, Canva, Lovable, Supabase, Qonto …) | passed through with the server's login; renewed by the gateway only (a rotated refresh token is saved at once); a login the service refuses comes back as an error naming `taskdesk gateway login`, never as a 401 (that would start a login against the gateway) |

**Port:** `--port`, else `TASKDESK_KIT_GATEWAY_PORT` (e.g. in `~/.config/taskdesk/gateway.env`, which the template unit reads), else `port` in `~/.config/taskdesk/gateway.json`, else 7391.

**Access:** it listens on `127.0.0.1` only (on a server still running Tailscale also on its Tailscale address, 100.64.0.0/10), never on a public address; check with `ss -ltn 'sport = :<port>'`. The computer reaches it through Taskdesk itself, over the Taskdesk network: `http://127.0.0.1:<the desktop app's proxy port>/gateway/u/<person>/…` (`server/gatewayroute.ts` forwards only `/u/<person>/connectors` and `/u/<person>/mcp/<name>`, only for the person the request comes from, to their port in `people.json`, or `TASKDESK_KIT_GATEWAY_PORT`/7391 on a server of one person). Every request needs `Authorization: Bearer <that person's TASKDESK_KIT_GATEWAY_TOKEN>`; a wrong key, an unknown person and a wrong path all get the same 403. `/health` answers without a key and says nothing else.

## The Mac in server mode

`taskdesk use-server myserver [--person p] [--port n]` (or `export-to … --use-server`) checks that the gateway answers with this computer's key, then registers every connector in Claude Code as `http` to the gateway, with `taskdesk headers <name>` as `headersHelper` (it prints the bearer key from the Keychain). With the server's name on the Taskdesk network (`use-server td-alice@taskdesk.mesh.internal`) the gateway is the desktop app's proxy (a computer still on Tailscale keeps the server's Tailscale address until it moves), `http://127.0.0.1:<port>/gateway/u/<person>`, and `taskdesk headers` adds the proxy's secret (`X-Taskdesk-Net`) from the running app at each connect; the connectors work while the desktop app runs, and with the app closed `taskdesk headers` fails rather than send the key to that loopback port. `~/.config/taskdesk/server.json` remembers it, so `apply` and setup keep it that way. This covers the terminal, the desktop app's Code sessions and Taskdesk on the Mac: they all read `~/.claude.json`. Restart open sessions and the desktop app after the switch; a session that was already running keeps its old connection until then.

Connectors that drive the Mac itself (`chrome-devtools` to the Mac's Chrome, `cua-driver` to its apps; recipe field `thisMachine`) never switch: they stay local on the Mac, also in server mode.

Nothing on the Mac is deleted. The old logins stay in the Keychain, unused; `use-server` lists what can go once the server works (keys: `taskdesk secret rm NAME`; the Google folder; the connector logins). Keep them if you want `use-local` to work without signing in again, but a login the server has renewed since may ask once.

## One Linux user per person

Taskdesk multiplayer: each person has a Linux user `td-<person>` on the server, and everything of theirs runs as that user, the gateway too. `taskdesk export-to myserver --user td-alice` (the person follows from the user; `--person` must match it). There is no shared user for several people:

```
/home/td-<person>/                       0750, the person's user
  .local/bin/taskdesk                    the kit's command (/opt/taskdesk/kit)
  .config/taskdesk/                    700, the kit's normal folder
    gateway.json                         {"person": "<person>", "port": <n>}: whose gateway this user runs
    gateway.env                          optional, e.g. TASKDESK_KIT_GATEWAY_PORT=7392 (wins over gateway.json)
    connectors.json                      their connectors (no keys)
    secrets.json                         600: their keys and TASKDESK_KIT_GATEWAY_TOKEN
    gateway-logins.json                  600: their OAuth logins, renewed by their gateway only
    gateway-pending.json                 600: logins started with --start, not finished yet
    google/                              700: their Google logins
    server.json                          http://127.0.0.1:<port>/u/<person>: their own Claude Code uses their gateway
  .claude/                               their CLAUDE.md, settings, skills, memory, plugins
  .claude.json                           their connectors, through their gateway
```

- **Gateway:** `taskdesk-gateway@td-<person>.service` (Taskdesk's `deploy/`, [above](#on-a-taskdesk-server-since-20112026)), home `/home/<user>` (export-to checks it). It serves only `/u/<person>/…` from that folder; any other person gets 403.
- **Port:** one per person. `--port n`, else the port in their `gateway.json`, else the first free one from 7391 (export-to asks the server with `ss`). Taskdesk keeps the same number in `people.json` (`gateway.port`).
- **Kit commands** as that user need no `--person` and no `TASKDESK_KIT_HOME` (`sudo -u td-alice taskdesk gateway status --json`); `--person` for someone else is refused.
- **The agents** of that user are always that person's; skills and memory always go there.
- **Taskdesk** manages a person by running the kit as their user (its `kit` mode) or by writing these files; the gateway reads them on every request.

## Keys on Linux

With Taskdesk running, every `secret` command reads and stores keys in the person's vaults (Settings › Passwords and keys › Keys, [docs/secrets.md](../../docs/secrets.md)) over the kit's link to the service, at the key's level. The kit's own store holds the link, the gateway key and the keys from before the move (read only until 2027-06-30): on Linux (or with `TASKDESK_KIT_SECRETS=file`) `secrets.json` (600) in the kit's folder instead of the Keychain; `taskdesk headers`, `run` and `apply` read through the same function.

```bash
taskdesk secret where                     # where the keys are
printf %s "$KEY" | taskdesk secret set NAME --stdin
```
