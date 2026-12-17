// The agent engines Taskdesk runs a task on, as equals: Claude Code (the Claude Agent SDK, also for every
// Anthropic-compatible endpoint: OpenRouter, local models, custom gateways), OpenAI Codex (@openai/codex-sdk) and
// Google Antigravity (agy over ACP, antigravity.ts), any other agent that speaks the Agent Client Protocol (Kiro,
// OpenCode, Cursor, Gemini CLI, Copilot, … acpagents.ts, on the same ACP client), and Taskdesk's own agent loop (agentloop.ts: OpenAI-compatible chat
// completions with tools, in this process, for OpenRouter and local models without Claude Code). A provider (providers.ts) names its engine; what an engine can do
// is one row of ENGINES, and every check that differs per engine (the runner, the routes, the UI through
// `/api/providers`) asks this table, never `kind === 'claude'`. A new engine is one row here plus its turn in runner.ts.
//
// Pure, no imports with side effects: the web reads the same flags through ProviderStatus.caps. Tests: engines.test.ts.

export type Engine = 'claude' | 'codex' | 'antigravity' | 'acp' | 'loop';

export type EngineCaps = {
  /** Shown name of the engine (not of a provider on it). */
  label: string;
  /** Rewind: back to a message with the code and/or the conversation (Claude Code's file checkpoints). */
  rewind: boolean;
  /** Fork at a message copies the session itself; without it a fork starts a new session with a handover note. */
  forkSession: boolean;
  /** A manual compaction (the ⤡ button, /compact). Engines without it compact by themselves. */
  compact: boolean;
  /** Messages reach the agent while it works (the same turn); else they start the next turn. */
  liveMessages: boolean;
  /** Incognito tasks (plain agent in an empty box, incognito.ts; the wrapper's mode incognito with --engine). */
  incognito: boolean;
  /** Runs on the person's own computer as a place (macplace.ts) when the provider's endpoint is on the internet. */
  elsewhere: boolean;
  /** Runs on SSH machines (places.ts): Claude Code with the mirror of the setup, an ACP agent with that machine's own
   *  sign-in and its Taskdesk tools through SSH (remoteAgent). */
  ssh: boolean;
  /** Runs as the task's owner on a shared server (through the run-as wrapper, runas.ts). */
  sharedServer: boolean;
  /** Reports the context size it uses (Task.contextUsed). */
  contextSize: boolean;
};

export const ENGINES: Record<Engine, EngineCaps> = {
  claude: { label: 'Claude Code', rewind: true, forkSession: true, compact: true, liveMessages: true, incognito: true, elsewhere: true, ssh: true, sharedServer: true, contextSize: true },
  codex: { label: 'OpenAI Codex', rewind: true, forkSession: true, compact: true, liveMessages: true, incognito: true, elsewhere: true, ssh: true, sharedServer: true, contextSize: true },
  antigravity: { label: 'Google Antigravity', rewind: true, forkSession: false, compact: true, liveMessages: true, incognito: true, elsewhere: true, ssh: true, sharedServer: true, contextSize: true },
  // Any ACP agent: one process per turn as the owner (the wrapper's acp-<id> mode), the session resumed or loaded when
  // the agent can. Manual compaction summarizes into a fresh session; rewind resets to the conversation before that message.
  acp: { label: 'ACP agent', rewind: true, forkSession: false, compact: true, liveMessages: false, incognito: true, elsewhere: true, ssh: true, sharedServer: true, contextSize: true },
  // Runs in the service's own process: its tools run as the service user, so not on a shared server (no run-as yet).
  loop: { label: 'Taskdesk agent', rewind: true, forkSession: true, compact: true, liveMessages: true, incognito: false, elsewhere: false, ssh: false, sharedServer: false, contextSize: true },
};

/** What an engine that runs on the person's own computer (`elsewhere`) starts there through the computer channel, and
 *  whether it needs that computer's own sign-in. `bin` null: the agent's own command (acpagents.ts `bin`). Claude Code
 *  gets the task's account from the server, so only its install counts. Engines that never run there: null.
 *  agentready.ts asks this table whether a computer has the engine ready (its hello and stats). */
export const ENGINE_CLI: Record<Engine, { bin: string | null; ownSignIn: boolean } | null> = {
  claude: { bin: 'claude', ownSignIn: false },
  codex: { bin: 'codex', ownSignIn: true },
  antigravity: { bin: 'agy', ownSignIn: true },
  acp: { bin: null, ownSignIn: true },
  loop: null,
};

export const ENGINE_IDS = Object.keys(ENGINES) as Engine[];
export const capsOf = (e: Engine): EngineCaps => ENGINES[e];
export const can = (e: Engine, cap: Exclude<keyof EngineCaps, 'label'>): boolean => ENGINES[e][cap];

/** Why a feature is not there on an engine, in words for the person (null: it is). `name`: the provider's name. */
export function unsupported(e: Engine, cap: Exclude<keyof EngineCaps, 'label'>, name: string): string | null {
  if (ENGINES[e][cap]) return null;
  const on = `${name} (${ENGINES[e].label})`;
  switch (cap) {
    case 'rewind':
      return `${on} keeps no checkpoints of the code or the conversation, so Taskdesk cannot go back to a message. Fork the chat instead.`;
    case 'forkSession':
      return `${on} cannot copy its session: the fork starts a new session with a handover of the chat.`;
    case 'compact':
      return `${on} compacts its session by itself; there is no manual compaction.`;
    case 'liveMessages':
      return `${on} reads new messages when its turn ends.`;
    case 'incognito':
      return `${on} runs in this service's own process, so it has no empty box of its own for an incognito chat.`;
    case 'elsewhere':
      return `${on} runs only on this server or computer, not on the person's own computer as a place.`;
    case 'ssh':
      return `${on} runs only on this server or computer, not on SSH machines.`;
    case 'sharedServer':
      return `${on} is not available on a shared server.`;
    case 'contextSize':
      return `${on} does not report its context size.`;
  }
}

/** A session id that belongs to another engine than the one that runs now: the own loop's ids start with `loop-`, so
 *  one never goes to Claude Code as --resume (and a Claude Code session never to the loop). */
export const foreignSession = (sessionId: string, engine: Engine): boolean => sessionId.startsWith('loop-') !== (engine === 'loop');
