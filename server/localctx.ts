// The local-caller rules of the API's TCP port (index.ts) and the phone listener (mobile.ts): who is the person and
// who is an agent of this service (localcaller.ts, identity.ts, docs/local-callers.md). Shared so the phone listener
// applies the same rule when its bearer token reaches it from this machine.
import type http from 'node:http';
import path from 'node:path';
import { DATA_DIR, getTask } from './store.ts';
import { personTerminalPids } from './terminal.ts';
import { profileDir as macChromeProfile } from './macbrowser.ts';
import { ownCgroup, type Rules } from './localcaller.ts';
import { withLocalCaller } from './identity.ts';
import type { Ctx } from './ctx.ts';
import { isServer } from './mode.ts';
import { isMultiplayer } from './people.ts';
import { meshConfig } from './mesh.ts';

/** Browsers Taskdesk runs for agents keep their profiles in its data folder (the server browser, the re-login Chrome)
 *  or in the Taskdesk Chrome profile. */
const AGENT_DIRS = [DATA_DIR, macChromeProfile()];
let agentCgroups: string[] = [];
void ownCgroup().then((cg) => {
  // The service's own unit, and the browser host's next to it (its Chromes are the agents' server browser).
  if (cg) agentCgroups = [cg, path.posix.join(path.posix.dirname(cg), 'taskdesk-browser.service')];
});

export const callerRules = (): Rules => ({ self: process.pid, personTerminals: personTerminalPids(), knownTask: (id) => !!getTask(id), agentDirs: AGENT_DIRS, agentCgroups });

/** The API listener's local caller: the person's own process, or an agent. */
export const exactCtx = (req: http.IncomingMessage, ctx: Ctx) => withLocalCaller(req, ctx, callerRules);

/** The phone listener's local caller: same rule. On a single-user server the Taskdesk network's node forwards phones to
 *  the loopback listener as root (taskdesk-mesh.service, docs/mesh.md), so root is the person there, as root already
 *  can read everything; a same-user agent is still an agent. */
export const mobileCtx = (req: http.IncomingMessage, ctx: Ctx) =>
  withLocalCaller(req, ctx, callerRules, { trustRoot: isServer() && !isMultiplayer() && !!meshConfig() });
