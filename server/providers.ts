// Providers: where a task's agent runs. "claude" is the Claude account (taskdesk switches it). The others are
// added in the app: OpenRouter, Ollama, LM Studio and any Anthropic-compatible endpoint run on Claude Code with
// another base URL (same tools, same loop), or on Taskdesk's own agent loop (agentloop.ts, `ownLoop`) when it is
// turned on or Claude Code is not installed; OpenAI Codex runs on the Codex SDK, Google Antigravity on its CLI over ACP
// (antigravity.ts), and every other ACP agent (Kiro, OpenCode, Cursor, Gemini CLI, Copilot, …) as kind `acp` with its
// `agent` (acpagents.ts). A new provider is one entry in KINDS.
// Keys are never stored here: only the name of the Keychain item (taskdesk service), read at turn start.
// Server mode has no Keychain: the key NAME comes from the environment as TASKDESK_SECRET_<NAME> (root-only env file).
// Multiplayer: keys are per person, in the token store (secrets/providers/<person>/<NAME>, tokenstore.ts); the person
// sets them in the app. A session of that person gets the key as a secret through the run-as wrapper (providerSecrets).
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './store.ts';
import { getSettings } from './settings.ts';
import { cleanEnv } from './env.ts';
import { STATUS_OUT_CAP, capOutput } from './capout.ts';
import { caps, isServer } from './mode.ts';
import { getPerson, isMultiplayer, listPeople } from './people.ts';
import { ACCOUNT_ID, runAs, wrapperHasAccounts, wrapperHasAgentKeys, wrapperHasSharedFrom } from './runas.ts';
import { pickCredential, providerShares, type ProviderAccountGrant } from './providersharing.ts';
import { Acp, AGY_SYSTEM, GOOGLE_VERIFICATION, NOT_SIGNED_IN, agyBin, agyLoginArgs, googleModels, googleUsage, isGoogleModel, parseModels, parseUsage, rejectPermission, type UsageWindow } from './antigravity.ts';
import { deleteProviderKey } from './tokenstore.ts';
import { setAside } from './setaside.ts';
import { deleteSecret } from '../kit/lib/secrets.mjs';
import { findSecret, noteSecretCheck, putSecret, pw, removeSecret, secretCheckState, secretKnown, serverSecret } from './secrets.ts';
import { accountLoginCommand, activeAccount, accountOf as claudeAccountOf, claudeConfigured, claudeSignedInQuiet } from './accounts.ts';
import { agentEnvOf, agentKeyNames, agentStoreKey, loginMethodsOf, type LoginMethod, type MethodCommands } from './loginmethods.ts';
import { exhaustedUntil, tierModels, type TierModel } from './fallback.ts';
import { openModel } from './openmodels.ts';
import { displayName, learnNames } from './modelnames.ts';
import { claudeOptions, codexOptions, type OptionDescriptor } from '../web/modeloptions.ts';
import { kitDir } from './github.ts';
import { AGENTS, agentSpec, learnedOptions, sessionModels, sessionOptions, type AcpSession, type AcpAgentSpec } from './acpagents.ts';
import { acpBin, acpLoginCommand, authMethodsOf, learnedAll, mayProbe, notInstalled, probe } from './acpprobe.ts';

import { ENGINES, can, type Engine, type EngineCaps } from './engines.ts';
export type { Engine } from './engines.ts';
export type Kind = 'claude' | 'openrouter' | 'codex' | 'antigravity' | 'acp' | 'ollama' | 'lmstudio' | 'anthropic';
export type Provider = {
  id: string;
  kind: Kind;
  name: string;
  /** Anthropic-compatible endpoint (Claude Code engine), or an OpenAI-compatible one for Codex. */
  baseUrl?: string;
  /** Name of the key in the Keychain (service "taskdesk"), e.g. OPENROUTER_API_KEY. */
  key?: string;
  /** Models to offer first in the picker (any other id can be typed). */
  models: string[];
  /** Run on Taskdesk's own agent loop instead of Claude Code (OpenRouter, local models, custom endpoints; ownLoop). */
  loop?: boolean;
  /** A custom endpoint that takes no key (a keyless gateway on any address): the person chose "No key". */
  keyless?: boolean;
  /** Kind `acp`: which agent (an id of acpagents.ts AGENTS, the ACP registry's id). */
  agent?: string;
};
/** `options`: what the model lets the person set besides itself (reasoning, speed, …; web/modeloptions.ts). */
export type Model = { provider: string; id: string; label: string; isDefault?: boolean; options?: OptionDescriptor[] };
/** `usage`: the plan's limits where the provider reports them (Antigravity, Codex, OpenRouter resetting key cap).
 * `limitedUntil`: when the provider itself hit a runtime limit and is skipped until (ms; fallback.ts `LimitBook`). */
export type ProviderStatus = Provider & {
  cap?: import('./fallback.ts').WindowCap;
  checkedAt?: number;
  runningTasks?: number;
  email?: string;
  /** The subscription the sign-in reports, in words ("ChatGPT Plus"; Codex `planType`, planName): the subtitle of an
   *  account row, like a Claude account's plan. */
  plan?: string;
  /** An ACP agent signed in with a plan instead of an API key (Grok Build): it shows as an account row. */
  subscription?: boolean;
  emailReported?: boolean;
  accountGrants?: ProviderAccountGrant[];
  accountOrder?: string[];
  /** A provider with further accounts (Codex, Antigravity; providers.ts accountsOf): every account's own status, the
   *  provider itself first, in the person's order, and their ids. Tasks may name an account's id as their provider. */
  accounts?: ProviderStatus[];
  accountIds?: string[];
  /** When ready through another member's shared account on a shared server, that member's id. */
  sharedFrom?: string;
  /** Whose credential this status describes (a grant source). Stripped before the client sees it. Limits of a shared
   *  credential are stored on that source, so every member who uses it is blocked together. */
  limitOn?: string;
  /** Other grants of this provider whose live window was already full. Stripped before the client sees it. */
  limitHits?: { person: string; until: number }[];
  engine: Engine;
  /** What the provider's engine can do (engines.ts): the UI hides what is not there. */
  caps: EngineCaps;
  /** The provider signs in with an account of its own (Codex: ChatGPT, Antigravity: Google) instead of a key or nothing. */
  signIn?: string;
  /** The person may set the address (local servers, custom endpoints); fixed for OpenRouter, Codex, Antigravity. */
  editableUrl: boolean;
  /** Places where its agent cannot run now, with the reason in words (the person's computer: not installed or signed
   *  in there, agentready.ts). Missing: it can run wherever its engine may (`caps`). */
  places?: Record<string, string>;
  ready: boolean;
  status: string;
  keyCommand?: string;
  /** The first sign-in command (older clients); `loginMethods` has every way to sign in. */
  loginCommand?: string;
  /** Every way this provider signs in, best first (loginmethods.ts; the add-provider wizard). */
  loginMethods: LoginMethod[];
  /** The provider's own docs (the wizard's "Open docs"). */
  docs?: string;
  /** The ChatGPT rate-limit request succeeded with this Codex sign-in. */
  codexSessionVerified?: boolean;
  usage?: UsageWindow[];
  limitedUntil?: number | null;
};

type KindInfo = {
  label: string;
  engine: Engine;
  baseUrl?: string;
  key?: string;
  /** The key is optional (local servers). */
  keyOptional?: boolean;
  models: string[];
  hint: string;
  /** Signs in with its own account (shown as "sign in with …"). */
  signIn?: string;
  /** Its address is fixed (no address field in the UI). */
  fixedUrl?: boolean;
};

export const KINDS: Record<Kind, KindInfo> = {
  claude: { label: 'Claude', engine: 'claude', fixedUrl: true, models: ['opus', 'sonnet', 'haiku', 'claude-fable-5-2'], hint: 'Your Claude account (switch accounts with taskdesk).' },
  openrouter: {
    label: 'OpenRouter',
    engine: 'claude',
    baseUrl: 'https://openrouter.ai/api',
    fixedUrl: true,
    key: 'OPENROUTER_API_KEY',
    models: ['moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.4', 'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4.1-flash', 'qwen/qwen3-coder-next', 'openai/gpt-oss-120b'],
    hint: 'Any model on OpenRouter, also open-source models. Runs on Claude Code, or on Taskdesk\'s own agent loop without it.',
  },
  codex: {
    label: 'OpenAI Codex',
    engine: 'codex',
    signIn: 'ChatGPT',
    fixedUrl: true,
    key: 'OPENAI_API_KEY',
    keyOptional: true,
    models: [''],
    hint: 'OpenAI Codex agent: sign in with your ChatGPT plan, or use an OpenAI API key.',
  },
  antigravity: {
    label: 'Google Antigravity',
    engine: 'antigravity',
    signIn: 'Google',
    fixedUrl: true,
    keyOptional: true,
    models: [''],
    hint: 'Google Antigravity agent (Gemini): sign in with your Google account and its Google AI plan (Pro or Ultra for Gemini 4 Neon).',
  },
  acp: {
    label: 'ACP agent',
    engine: 'acp',
    fixedUrl: true,
    keyOptional: true,
    models: [''],
    hint: 'A coding agent that speaks the Agent Client Protocol (Kiro, OpenCode, Cursor, Gemini CLI, GitHub Copilot, Grok Build, Pi, goose, Qwen Code, …), signed in with its own account.',
  },
  ollama: { label: 'Ollama', engine: 'claude', baseUrl: 'http://127.0.0.1:11434', keyOptional: true, models: [], hint: 'Local models in Ollama (0.14 or newer). Runs on Claude Code, or on Taskdesk\'s own agent loop without it.' },
  lmstudio: { label: 'LM Studio', engine: 'claude', baseUrl: 'http://127.0.0.1:1234', keyOptional: true, models: [], hint: 'Local models in LM Studio (0.4.1 or newer, server on). Runs on Claude Code, or on Taskdesk\'s own agent loop without it.' },
  anthropic: { label: 'Custom endpoint', engine: 'claude', baseUrl: '', keyOptional: true, models: [], hint: 'Any Anthropic-compatible API (a LiteLLM proxy, a gateway, the Anthropic API with a key).' },
};

const FILE = path.join(DATA_DIR, 'providers.json');
const CLAUDE: Provider = { id: 'claude', kind: 'claude', name: 'Claude', models: KINDS.claude.models };
const DEMO = process.env.TASKDESK_DEMO === '1';

/** The list as saved. Only add, update and remove read it: they save it back unchanged but for their own change. */
function loadSaved(): Provider[] {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Provider[];
    if (!Array.isArray(list)) throw new Error('not a list');
    return list.filter((p) => p.id !== 'claude' && p.kind in KINDS && (p.kind !== 'acp' || !!agentSpec(p.agent)));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(FILE, e);
    return [];
  }
}
/** The list as everything else sees it: a custom endpoint's default key name and address fix applied at read time
 *  (never saved), so a later change of the rule reaches providers saved before it. */
const load = (): Provider[] => loadSaved().map(withCustomKey);
function save(list: Provider[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
}

export const listProviders = (): Provider[] => [CLAUDE, ...load()];
export const getProvider = (id: string | undefined): Provider => listProviders().find((p) => p.id === (id || 'claude')) ?? CLAUDE;
/** Provider kinds that can run on Taskdesk's own agent loop (agentloop.ts) instead of Claude Code: they speak the
 *  OpenAI-compatible chat completions API too. A custom endpoint (`anthropic`) may speak only Anthropic's API, so it
 *  runs there only with its own `loop` setting (OPT_IN_LOOP), never by the env or because Claude Code is missing. */
export const OPT_IN_LOOP: ReadonlySet<Kind> = new Set<Kind>(['anthropic']);
export const LOOP_KINDS: ReadonlySet<Kind> = new Set<Kind>(['openrouter', 'ollama', 'lmstudio', 'anthropic']);

let claudeSeen: { at: number; bin: string; value: boolean } | null = null;
/** Is the Claude Code CLI on this machine (TASKDESK_CLAUDE, the usual folders, the PATH)? Cached for 30 s. */
export function claudeCodeInstalled(): boolean {
  const set = process.env.TASKDESK_CLAUDE;
  if (claudeSeen && claudeSeen.bin === (set ?? '') && Date.now() - claudeSeen.at < 30_000) return claudeSeen.value;
  let value: boolean;
  if (set) value = set.startsWith('/') ? fs.existsSync(set) : onPath(set);
  else {
    const dirs = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
    value = dirs.some((d) => fs.existsSync(path.join(d, 'claude'))) || onPath('claude');
  }
  claudeSeen = { at: Date.now(), bin: set ?? '', value };
  return value;
}
function onPath(bin: string): boolean {
  return (process.env.PATH ?? '').split(':').some((d) => d && fs.existsSync(path.join(d, bin)));
}

/**
 * Does this provider run on Taskdesk's own agent loop? Only the kinds that speak chat completions, never on a shared
 * server (the loop's tools would run as the service user). TASKDESK_OWN_LOOP=1 turns it on for all of them, =0 off;
 * else the provider's own setting (`loop`), and always when Claude Code is not installed (no other way to run them).
 * A custom endpoint (OPT_IN_LOOP) only by its own setting.
 */
export function ownLoop(p: Provider): boolean {
  if (!LOOP_KINDS.has(p.kind) || isMultiplayer()) return false;
  if (OPT_IN_LOOP.has(p.kind)) return !!p.loop;
  const env = process.env.TASKDESK_OWN_LOOP;
  if (env === '1') return true;
  if (env === '0') return false;
  return !!p.loop || !claudeCodeInstalled();
}

export const engineOf = (p: Provider): Engine => (ownLoop(p) ? 'loop' : KINDS[p.kind].engine);

/** A model-only task starts on the one provider that offers the model. Ambiguous ids keep the default; an unlisted "vendor/model" id goes to OpenRouter. */
export function inferProvider(model: unknown, fallback: string, providers: Provider[] = listProviders()): string {
  if (typeof model !== 'string' || !model.trim()) return fallback;
  const matches = providers.filter((p) => p.models.includes(model.trim()));
  if (matches.length === 1) return matches[0].id;
  // OpenRouter ids are "vendor/model" and any id works there, listed or not: a "vendor/model" id no provider lists goes to the one OpenRouter provider.
  const routers = providers.filter((p) => p.kind === 'openrouter');
  return !matches.length && model.includes('/') && routers.length === 1 ? routers[0].id : fallback;
}

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/[^\s'"`$;|&<>]*)?$/;
const HTTPS = /^https:\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d+)?(\/[^\s'"`$;|&<>]*)?$/i;

/** A host on this computer, the local network or the tailnet: loopback, private and link-local ranges (IPv4, IPv6 and
 *  IPv4-mapped), Tailscale's 100.64.0.0/10 and *.ts.net, and .local, .lan, .internal, .home.arpa names. */
export function nearHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^(localhost|[a-z0-9.-]+\.(local|lan|internal|home\.arpa|ts\.net))$/.test(h)) return true;
  const v4 = h.match(/^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  // The URL parser writes ::ffff:127.0.0.1 as ::ffff:7f00:1.
  const mapped = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) {
    const [hi, lo] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
    return nearHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  // ::1, unique local fc00::/7, link-local fe80::/10.
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}
/** Is this address on this computer, the local network or the tailnet? Only there a custom endpoint goes without a key by itself. */
export function nearAddress(url: string): boolean {
  try {
    return nearHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
/** The key name a custom endpoint gets when none is given, from its address's host (https://llm.example.com →
 *  CUSTOM_LLM_EXAMPLE_COM_API_KEY): another host never picks up a key stored for this one. */
export function defaultKeyName(url: string): string {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    // no host: the plain name
  }
  let slug = host.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (slug.length > 40) slug = `${slug.slice(0, 32)}_${createHash('sha256').update(host).digest('hex').slice(0, 6).toUpperCase()}`;
  return slug ? `CUSTOM_${slug}_API_KEY` : 'CUSTOM_API_KEY';
}
/** Claude Code adds /v1/messages itself: an address with /v1 at its end would ask /v1/v1/messages. */
const withoutV1 = (url: string) => url.replace(/\/+$/, '').replace(/\/v1$/i, '');
/** A custom endpoint as it is used (read time only, never saved): its address without a trailing /v1, and on an
 *  address not nearby a key name, unless the person chose "No key". Without one every request went out with a dummy
 *  key and failed with 401, and the person had nowhere to enter a key (issue #874). */
export function withCustomKey(p: Provider): Provider {
  if (p.kind !== 'anthropic' || !p.baseUrl) return p;
  const baseUrl = withoutV1(p.baseUrl);
  const out = baseUrl === p.baseUrl ? p : { ...p, baseUrl };
  if (out.key || out.keyless || nearAddress(baseUrl)) return out;
  const key = defaultKeyName(baseUrl);
  return KEY_NAME.test(key) ? { ...out, key } : out;
}
/** Does a session on this provider need its key (a missing key is an error, not a dummy)? */
export const needsKey = (p: Provider) => p.kind !== 'claude' && (!KINDS[p.kind].keyOptional || (p.kind === 'anthropic' && !!p.key && !p.keyless));

/** The address and key name of a provider, checked: a key only goes where its kind allows, and a key name is never shell code. */
function checked(kind: Kind, baseUrl: string | undefined, key: string | undefined, keyless = false): { baseUrl: string; key: string } {
  const info = KINDS[kind];
  let url = (baseUrl ?? info.baseUrl ?? '').trim().replace(/\/+$/, '');
  if (kind === 'anthropic') url = withoutV1(url);
  let name = keyless ? '' : (key ?? '').trim();
  if (name && !KEY_NAME.test(name)) throw new Error('The key name has only A-Z, 0-9 and _ (e.g. OPENROUTER_API_KEY).');
  // AGENT_… is the agents' own namespace (loginmethods.ts agentStoreKey): no other provider reads or writes a key there.
  if (/^AGENT_/.test(name)) throw new Error('Key names that start with AGENT_ are for coding agents; pick another name.');
  if (kind === 'openrouter' && url !== info.baseUrl) throw new Error(`OpenRouter always uses ${info.baseUrl}.`);
  if ((kind === 'ollama' || kind === 'lmstudio') && !LOCAL.test(url)) throw new Error('Local models need an address on this computer (http://127.0.0.1:port).');
  if (kind === 'codex' && url && !HTTPS.test(url) && !LOCAL.test(url)) throw new Error('Give an https:// address, or leave it empty for OpenAI.');
  if (kind === 'anthropic' && !HTTPS.test(url) && !LOCAL.test(url)) throw new Error('Give the address: https://… (or http://127.0.0.1:port for a proxy on this computer).');
  if (!info.keyOptional && !name) throw new Error('Give the key name.');
  // The default key name is not saved: it comes from the address at read time (withCustomKey).
  if (kind === 'anthropic' && name === defaultKeyName(url) && !nearAddress(url)) name = '';
  return { baseUrl: url, key: name };
}

const normProviderUrl = (u: string | undefined) => (u ?? '').trim().replace(/\/+$/, '').toLowerCase();

/** Whether two non-account providers point to the exact same agent, server address, or key configuration. */
function sameProviderTarget(a: Provider, b: Provider): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'acp') return a.agent === b.agent;
  if (a.kind === 'ollama' || a.kind === 'lmstudio') {
    const def = KINDS[a.kind].baseUrl ?? '';
    return normProviderUrl(a.baseUrl || def) === normProviderUrl(b.baseUrl || def);
  }
  if (a.kind === 'openrouter') {
    const def = KINDS.openrouter.key ?? '';
    return (a.key || def) === (b.key || def);
  }
  if (a.kind === 'anthropic') {
    const ca = withCustomKey(a);
    const cb = withCustomKey(b);
    return normProviderUrl(ca.baseUrl) === normProviderUrl(cb.baseUrl) && !!ca.keyless === !!cb.keyless && (ca.key || '') === (cb.key || '');
  }
  return false;
}

/** Error sentence when adding or editing `candidate` would duplicate an existing provider; null when unique. */
function duplicateProviderError(candidate: Provider, existing: Provider[], excludeId?: string): string | null {
  const dup = existing.find((x) => x.id !== excludeId && sameProviderTarget(x, candidate));
  if (!dup) return null;
  if (candidate.kind === 'acp') return `${agentSpec(candidate.agent)?.label ?? candidate.name} is already added.`;
  if (candidate.kind === 'openrouter') return `OpenRouter with key ${candidate.key || KINDS.openrouter.key} is already added.`;
  if (candidate.kind === 'ollama' || candidate.kind === 'lmstudio') return `${KINDS[candidate.kind].label} at ${candidate.baseUrl || KINDS[candidate.kind].baseUrl} is already added.`;
  if (candidate.kind === 'anthropic') return `An endpoint for ${withCustomKey(candidate).baseUrl} with the same key is already added.`;
  return `${candidate.name} is already added.`;
}

// A numbered account owns its login folder and its settings. Keep the highest number even after removal.
function lastAccountNumber(kind: string, list: Provider[], removing = false): number {
  const file = path.join(DATA_DIR, `last-${kind}-account`);
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : 1;
  const last = Math.max(saved, ...accountsOf(kind, list).map((p) => p.id === kind ? 1 : Number(p.id.slice(kind.length + 1))));
  if (removing && last > saved) {
    fs.writeFileSync(file + '.tmp', String(last));
    fs.renameSync(file + '.tmp', file);
  }
  return last;
}

export function addProvider(input: { kind: string; name?: string; baseUrl?: string; key?: string; keyless?: boolean; models?: string[]; agent?: string }, person?: string | null): Provider {
  if (!(input.kind in KINDS) || input.kind === 'claude') throw new Error('Unknown provider type.');
  const kind = input.kind as Kind;
  const info = KINDS[kind];
  // An ACP agent: one of the known ones (the wrapper has a mode for each), no address or key of its own.
  const spec = kind === 'acp' ? agentSpec(input.agent) : undefined;
  if (kind === 'acp' && !spec) throw new Error(`Unknown agent. Known: ${AGENTS.map((a) => a.id).join(', ')}.`);
  const keyless = kind === 'anthropic' && input.keyless === true;
  const { baseUrl, key } = kind === 'acp' ? { baseUrl: '', key: agentKey({ kind, agent: spec?.id }, input.key, person) } : kind === 'antigravity' ? { baseUrl: '', key: agentKey({ kind }, input.key, person) } : checked(kind, input.baseUrl, input.key ?? info.key, keyless);
  const list = loadSaved();
  const base = kind === 'anthropic' ? 'custom' : spec ? spec.id : kind;
  const label = spec ? spec.label : info.label;
  let id = base;
  if ((kind === 'codex' || kind === 'antigravity') && list.some((p) => p.id === base)) {
    let n = lastAccountNumber(kind, list) + 1;
    // A login folder can outlive a provider removed before we remembered its number.
    while (kind === 'codex' && !perPerson() && fs.existsSync(codexFolder(`codex-${n}`))) n++;
    id = `${base}-${n}`;
  } else {
    for (let n = 2; list.some((p) => p.id === id); n++) id = `${base}-${n}`;
  }
  const p: Provider = {
    id,
    kind,
    name: (input.name ?? '').trim().slice(0, 40) || (id === base ? label : `${label} ${id.split('-').pop()}`),
    ...(spec ? { agent: spec.id } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(key ? { key } : {}),
    ...(keyless ? { keyless } : {}),
    models: (input.models?.map((m) => m.trim()).filter(Boolean) ?? []).length ? input.models!.map((m) => m.trim()).filter(Boolean) : info.models,
  };
  const dup = duplicateProviderError(p, list);
  if (dup) throw new Error(dup);
  save([...list, p]);
  if (DEMO) demoFresh.add(p.id);
  return withCustomKey(p);
}

/** The demo: a provider added while it runs is not signed in until its sign-in ran once (the wizard shows each step);
 *  the ones there at start stay ready, as before. Nothing real happens: no terminal command, no key stored. */
const demoFresh = new Set<string>();
export const demoPending = (id: string) => DEMO && demoFresh.has(id);
export const demoSignIn = (id: string) => void demoFresh.delete(id);

/** A sign-in that takes a usage cap and Check again like a Claude account: Codex, Antigravity, and an ACP agent with a
 *  plan (Grok Build). */
export const takesCap = (p: Pick<Provider, 'kind' | 'agent'>) => p.kind === 'codex' || p.kind === 'antigravity' || (p.kind === 'acp' && !!agentSpec(p.agent)?.plan);

export function updateProvider(id: string, patch: Partial<Pick<Provider, 'name' | 'baseUrl' | 'key' | 'models' | 'loop' | 'keyless'>>, person?: string | null): Provider {
  const list = loadSaved();
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) throw new Error('Unknown provider.');
  const next: Provider = { ...list[i], ...(patch.name !== undefined ? { name: String(patch.name).trim().slice(0, 40) || list[i].name } : {}), ...(patch.models ? { models: patch.models } : {}) };
  if (patch.loop !== undefined) {
    if (patch.loop && !LOOP_KINDS.has(next.kind)) throw new Error(`${next.name} cannot run on Taskdesk's own agent loop.`);
    if (patch.loop) next.loop = true;
    else delete next.loop;
  }
  if (patch.keyless !== undefined && next.kind === 'anthropic') {
    if (patch.keyless) next.keyless = true;
    else delete next.keyless;
  }
  if (patch.key !== undefined && (next.kind === 'acp' || next.kind === 'antigravity')) {
    const k = agentKey(next, patch.key, person);
    if (k) next.key = k;
    else delete next.key;
  } else if ((patch.baseUrl !== undefined || patch.key !== undefined || patch.keyless !== undefined) && next.kind !== 'acp' && next.kind !== 'antigravity') {
    const c = checked(next.kind, patch.baseUrl ?? list[i].baseUrl, patch.key ?? list[i].key, !!next.keyless);
    next.baseUrl = c.baseUrl || undefined;
    next.key = c.key || undefined;
  }
  if (patch.models) next.models = patch.models.map((m) => m.trim()).filter((m, j, a) => (m || next.kind === 'codex' || next.kind === 'antigravity' || next.kind === 'acp') && a.indexOf(m) === j);
  const dup = duplicateProviderError(next, list, id);
  if (dup) throw new Error(dup);
  if (next.baseUrl !== list[i].baseUrl || next.key !== list[i].key || next.keyless !== list[i].keyless) providerShares.forget(id);
  invalidateProviderStatus(id);
  list[i] = next;
  save(list);
  return withCustomKey(next);
}

/** An agent provider's key name (ACP agents, Antigravity): one of the env vars the agent names, kept under the agent's
 *  own store name (`agentStoreKey`, AGENT_<AGENT>_<VAR>), so it never reads or overwrites another provider's key. The
 *  env var name or the store name both work. A store name another provider already uses is refused. */
function agentKey(p: { id?: string; kind: string; agent?: string }, key: string | undefined, person?: string | null): string {
  const k = (key ?? '').trim().toUpperCase();
  if (!k) return '';
  const auth = p.agent ? authMethodsOf(p.agent, person) : [];
  const env = agentKeyNames(p, auth).includes(k) ? k : agentEnvOf(p, k, auth);
  if (!env) throw new Error(`This agent takes no key named ${k}.`);
  const stored = agentStoreKey(p, env);
  if (listProviders().some((x) => x.id !== p.id && x.key === stored && (x.kind !== p.kind || x.agent !== p.agent))) throw new Error(`This agent takes no key named ${k}.`);
  return stored;
}

/** An agent's own API key as its env (ACP agents, Antigravity), when its provider keeps one and the key is stored:
 *  the store name mapped back to the agent's env var here, at the start, and nowhere else. On a shared server the
 *  person's own key (their token store), which the run-as wrapper hands over as a secret on stdin (runas.ts
 *  secretAllowed). Never logged, never in an event, never argv. */
export function agentKeyEnv(p: Provider, person: string | null | undefined): Record<string, string> | undefined {
  if ((p.kind !== 'acp' && p.kind !== 'antigravity') || !p.key || (perPerson() && !wrapperHasAgentKeys())) return undefined;
  const env = agentEnvOf(p, p.key, p.agent ? authMethodsOf(p.agent, person) : []);
  if (!env) return undefined;
  // The same key the status and the turn use (readSharedKeyFor): a working own key, else a shared grant's key.
  const value = readSharedKeyFor(p, person).key;
  return value ? { [env]: value } : undefined;
}

export async function removeProvider(id: string) {
  const list = loadSaved();
  const p = list.find((x) => x.id === id);
  if (p && accountOf(p)) {
    lastAccountNumber(p.kind, list, true);
    if (!perPerson()) {
      if (p.kind === 'codex') fs.rmSync(codexFolder(id), { recursive: true, force: true });
    } else {
      // Only the owner can clear their home. Antigravity's empty directory itself has a root-owned parent.
      const cmd = p.kind === 'codex'
        ? '[[ $CODEX_HOME == "$HOME/.codex-accounts/$1" ]] && rm -rf --one-file-system -- "$CODEX_HOME"'
        : '[[ $TASKDESK_AGY_HOME == "/var/lib/taskdesk-accounts/$USER/$1" ]] && find "$TASKDESK_AGY_HOME" -xdev -mindepth 1 -delete';
      await Promise.all(listPeople().map(async (person) => {
        const r = await cliRun('pty', null, ['-c', cmd, '_', id], person.id, 10000, undefined, id);
        if (!r.ok) throw new Error('Could not clear the account folder.');
      }));
    }
  }
  providerShares.forget(id);
  invalidateProviderStatus(id);
  for (const k of seenEmails.keys()) if (k.endsWith(`\0${id}`)) seenEmails.delete(k);
  save(loadSaved().filter((p) => p.id !== id));
}

// ---- Keys (Keychain, taskdesk service) ----

const KIT_LINK = path.join(os.homedir(), '.local/bin/taskdesk');
const KIT = fs.existsSync(KIT_LINK) ? KIT_LINK : undefined;

/** A provider key on a computer or a one-person server: from the person's vaults (secrets.ts, Settings › Passwords and keys › Keys),
 *  else where it was kept before (the Keychain, the kit's store, the env file) while those are still read. Never logged,
 *  never sent to the app. */
export function readKey(name: string | undefined): string | null {
  if (!name || !KEY_NAME.test(name)) return null;
  return serverSecret(null, name);
}

/** The command the person runs in the terminal to type a key (hidden input). */
const KEY_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const kitCommand = () => `${shellQuote(process.execPath)} ${shellQuote(path.join(ROOT, 'kit/bin/taskdesk'))}`;

/**
 * The apiKeyHelper command that hands Claude Code a provider key from where this install keeps it, per platform
 * (pure, tested in providers.test.ts): on every platform the kit's `taskdesk secret get`, which reads the person's
 * vaults through the service (docs/secrets.md), at the key's level (an "Asks you" key asks in that task).
 * Claude Code runs the helper through the platform's shell: sh on macOS and Linux, cmd.exe on Windows (Node's
 * `shell: true`), so Windows quotes with double quotes (a path there holds no `"`).
 */
export function keyHelperCommand(o: { platform: NodeJS.Platform; key: string; node: string; kit: string }): string {
  if (!KEY_NAME.test(o.key)) throw new Error('Bad key name.');
  const q = o.platform === 'win32' ? (v: string) => `"${v}"` : shellQuote;
  return `${q(o.node)} ${q(o.kit)} secret get ${o.key}`;
}

export const keyCommand = (name: string) => {
  if (!KEY_NAME.test(name)) throw new Error('Bad key name.');
  // Into the person's vaults (Settings › Passwords and keys › Keys) through the kit, on every platform.
  if (process.platform !== 'darwin' || !caps.keychain) return `${kitCommand()} secret set ${name}`;
  return KIT ? `taskdesk secret set ${name}` : `security add-generic-password -U -s taskdesk -a ${name} -w`;
};

/** Single computer: store the key typed in the app (empty: remove it), where readKey reads it: the Keychain item of the
 *  taskdesk service on a Mac, the kit's file store elsewhere (the same as `taskdesk secret set`). Never logged. */
export function setLocalKey(name: string, value: string) {
  storeKeyFor(null, name, value);
}

/** Stores a key typed in the app (a provider's, a voice key) into the person's vaults (secrets.ts); empty deletes it,
 *  also the copy from before the vaults (so it cannot come back through the fallback). */
export function storeKeyFor(person: string | null | undefined, name: string, value: string) {
  if (!KEY_NAME.test(name)) throw new Error('Bad key name.');
  const v = value.trim();
  const p = pw(person);
  if (!v) {
    removeSecret(p, name);
    if (perPerson() && person) deleteProviderKey(person, name);
    else if (!perPerson()) deleteSecret(name);
    return;
  }
  if (/[\s\0]/.test(v) || v.length > 4096) throw new Error('The key must be one line without spaces.');
  putSecret(p, { name, value: v });
}

/** Multiplayer: the key of this person (null person = nobody's). Elsewhere: readKey. */
const perPerson = () => isServer() && isMultiplayer();
export function readKeyFor(name: string | undefined, person?: string | null): string | null {
  if (!perPerson()) return readKey(name);
  return name && person && KEY_NAME.test(name) ? serverSecret(person, name) : null;
}

/** One sign-in a member may use: the grant's source, run as that person's Linux user when it is shared. */
export type LoginCredential = { source: string; linuxUser: string; shared: boolean; grantId: string };

/** Eligible grants for `person` on provider `p` in their preference order (shared servers, non-Claude). */
function eligibleGrants(p: Provider, person: string | null | undefined): ProviderAccountGrant[] {
  if (!perPerson() || !person || p.kind === 'claude') return [];
  const viewer = getPerson(person);
  if (!viewer) return [];
  const orders = getSettings(person).providerAccountOrder ?? {};
  const base = baseIdOf(p.id);
  const order = [...(orders[base] ?? []), ...(base !== p.id ? orders[p.id] ?? [] : [])];
  return providerShares.orderedFor(p.id, viewer, listPeople(), order);
}

/** First shared grant (sourced from another member) that `person` may use for provider `p`. */
export function sharedGrantFor(p: Provider, person: string | null | undefined): ProviderAccountGrant | null {
  return eligibleGrants(p, person).find((g) => g.source !== person) ?? null;
}

/**
 * Sign-in grants `person` may use, in their order. A missing login or a dead stub is not a grant: it is not in this
 * list, so it cannot hide a shared sign-in. An own grant and a shared grant are separate records.
 */
export function loginCredentials(p: Provider, person: string | null | undefined): LoginCredential[] {
  if (!perPerson() || !person || (p.kind !== 'antigravity' && p.kind !== 'codex' && p.kind !== 'acp')) return [];
  const out: LoginCredential[] = [];
  for (const g of eligibleGrants(p, person)) {
    const who = getPerson(g.source);
    if (!who) continue;
    out.push({ source: g.source, linuxUser: who.linuxUser, shared: g.source !== person, grantId: g.id });
  }
  return out;
}

/** The credential a turn uses: the first grant that is not blocked, else the first (the page still shows that limit). */
export function credentialToUse(p: Provider, person: string | null | undefined, blocked: (source: string) => boolean = () => false): LoginCredential | null {
  return pickCredential(loginCredentials(p, person), (c) => blocked(c.source));
}

/** Whose sign-in a model list reads: each grant's source, or the viewer when they have no grant yet. */
function credentialSources(p: Provider, person: string | null | undefined): (string | null | undefined)[] {
  const creds = loginCredentials(p, person);
  return creds.length ? creds.map((c) => c.source) : [person];
}

/**
 * Linux user of the shared sign-in a turn copies (`--shared-from`), when the credential `person` would use is
 * another member's and the wrapper can copy it. Undefined when they use their own sign-in.
 */
export function sharedSourceUser(p: Provider, person: string | null | undefined): string | undefined {
  if (!wrapperHasSharedFrom()) return undefined;
  const c = credentialToUse(p, person);
  return c?.shared ? c.linuxUser : undefined;
}

/** Which key to use. A working own key stays that person's. A missing or refused own key does not hide a shared one.
 *  With no shared key, the own key is returned even when refused, so the page can say it does not work. */
export function pickKey(own: string | null, ownRefused: boolean, shared: { key: string; source: string; refused: boolean }[]): { key: string | null; sharedFrom?: string } {
  if (own && !ownRefused) return { key: own };
  const alt = shared.find((s) => s.key && !s.refused);
  if (alt) return { key: alt.key, sharedFrom: alt.source };
  return { key: own };
}

/** Resolves a provider API key for `person`: their own key when it works, else a shared grant's key. */
export function readSharedKeyFor(p: Provider, person: string | null | undefined): { key: string | null; sharedFrom?: string } {
  const own = readKeyFor(p.key, person);
  const shared: { key: string; source: string; refused: boolean }[] = [];
  for (const g of eligibleGrants(p, person)) {
    if (g.source === person || !p.key) continue;
    const key = readKeyFor(p.key, g.source);
    if (key) shared.push({ key, source: g.source, refused: secretCheckState(g.source, p.key) === false });
  }
  return pickKey(own, !!own && !!p.key && secretCheckState(person, p.key) === false, shared);
}

/** Multiplayer: the secrets a Claude Code session of `person` on this provider needs (the run-as wrapper hands them to
 * the session; never argv, never an event). Empty elsewhere (the key comes through apiKeyHelper there). */
export function providerSecrets(p: Provider, person: string | null | undefined): Record<string, string> {
  if (!perPerson() || p.kind === 'claude' || engineOf(p) !== 'claude' || !p.key) return {};
  const { key } = readSharedKeyFor(p, person);
  return key ? { ANTHROPIC_API_KEY: key } : {};
}

// ---- Codex CLI (bundled with @openai/codex-sdk) ----

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let codexPath: string | null | undefined;
/** When the last scan found no Codex CLI: a miss is kept for a while (an install shows up within CODEX_MISS_MS). */
let codexMissAt = 0;
const CODEX_MISS_MS = 30_000;
/** The Codex CLI: found once, then kept while it is there (a removed or replaced one makes the next call scan again). */
export function codexBin(): string | null {
  if (codexPath && fs.existsSync(codexPath)) return codexPath;
  if (codexPath === null && Date.now() - codexMissAt < CODEX_MISS_MS) return null;
  codexPath = null;
  const pnpm = path.join(ROOT, 'node_modules/.pnpm');
  try {
    for (const d of fs.readdirSync(pnpm).filter((d) => /^@openai\+codex@.*-(darwin|linux)-/.test(d))) {
      const vendor = path.join(pnpm, d, 'node_modules/@openai/codex/vendor');
      for (const t of fs.readdirSync(vendor)) {
        const bin = path.join(vendor, t, 'bin/codex');
        if (fs.existsSync(bin)) codexPath = bin;
      }
    }
  } catch {
    // not installed
  }
  if (!codexPath) {
    for (const p of [path.join(os.homedir(), '.local/bin/codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex', '/usr/bin/codex']) if (fs.existsSync(p)) codexPath = p;
  }
  if (!codexPath) codexMissAt = Date.now();
  return codexPath;
}

/** Tests: forget the found (or missed) Codex CLI. */
export function resetCodexBin() {
  codexPath = undefined;
  codexMissAt = 0;
}

function run(bin: string, args: string[], timeout = 10_000, env?: Record<string, string>): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { env: { ...cleanEnv(), ...(env ?? {}) }, timeout }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}`.trim() }));
  });
}

/** On a shared server every person runs one root-owned Codex CLI as themselves (scripts/install-codex.sh, the run-as
 *  wrapper's mode codex); their ChatGPT sign-in is their own ~/.codex. */
export const CODEX_SYSTEM = '/usr/local/bin/codex';
/** Where to look for it (the wrapper always runs CODEX_SYSTEM; tests point the check at a stand-in). */
const codexSystemCheck = () => process.env.TASKDESK_CODEX_SYSTEM_CHECK || CODEX_SYSTEM;
/** The Codex CLI this machine runs: the shared one on a shared server, else the bundled or installed one. */
export const codexCli = (): string | null => (perPerson() ? (fs.existsSync(codexSystemCheck()) ? CODEX_SYSTEM : null) : codexBin());

/** On a shared server every person without a Claude Code of their own runs the root-owned one (scripts/install-claude.sh,
 *  the run-as wrapper's mode claude); their sign-in is their own ~/.claude. */
export const CLAUDE_SYSTEM = '/usr/local/bin/claude';
/** Is the shared one there (tests point the check at a stand-in)? */
export const claudeSystemInstalled = (): boolean => fs.existsSync(process.env.TASKDESK_CLAUDE_SYSTEM_CHECK || CLAUDE_SYSTEM);

/**
 * Another sign-in of Codex or Antigravity, like Claude's accounts: every provider of the kind but the first (id
 * `codex`, `antigravity`) is an account of its own, with its own folder. Codex: CODEX_HOME=~/.codex-accounts/<id>.
 * Antigravity reads only $HOME/.gemini, so the run-as wrapper (`--account`) runs it with a HOME of the account's own,
 * /var/lib/taskdesk-accounts/<person>/<id>: a shared server only. Undefined for the first provider of a kind (the person's own ~/.codex,
 * ~/.gemini) and every other kind.
 */
export function accountOf(p: { id: string; kind: string }): string | undefined {
  // Only the ids the add call makes for a further one (`codex-2`); any other id keeps the person's own sign-in.
  return (p.kind === 'codex' || p.kind === 'antigravity') && p.id.startsWith(`${p.kind}-`) && /^\d+$/.test(p.id.slice(p.kind.length + 1)) && ACCOUNT_ID.test(p.id) ? p.id : undefined;
}

/** The provider an account belongs to: `codex-3` → `codex` (accountOf), any other id itself. One provider per agent shows in
 *  the pickers, lists and the fallback order; its accounts sit under it (`accounts` of its status), like Claude's. */
export function baseIdOf(id: string): string {
  const m = /^(codex|antigravity)-\d+$/.exec(id);
  return m && accountOf({ id, kind: m[1] }) ? m[1] : id;
}

/** The accounts of provider `base` in the saved order: the provider itself first, then its further accounts by number. */
export function accountsOf(base: string, list: Provider[] = listProviders()): Provider[] {
  const num = (id: string) => (id === base ? 0 : Number(id.slice(base.length + 1)));
  return list.filter((p) => p.id === base || (baseIdOf(p.id) === base && p.id !== base)).sort((a, b) => num(a.id) - num(b.id));
}

/** The providers as the pickers and lists show them: one per agent, its further accounts folded in (an account whose
 *  provider is gone shows by itself). */
export function shownProviders(list: Provider[] = listProviders()): Provider[] {
  return list.filter((p) => baseIdOf(p.id) === p.id || !list.some((x) => x.id === baseIdOf(p.id)));
}

/** An account's place in the person's order of provider `base`'s accounts (`providerAccountOrder[base]`: account ids,
 *  or on a shared server the ids of the grants each account has; the first named wins), else after them by number. */
export function accountRank(order: string[], account: string, grants: string[] = []): number {
  const at = [account, ...grants].map((id) => order.indexOf(id)).filter((i) => i >= 0);
  return at.length ? Math.min(...at) : order.length;
}

/** Provider `base`'s accounts in `person`'s order (accountRank; a shared server also ranks by the grants of each). */
export function orderedAccountsOf(base: string, person: string | null | undefined, list: Provider[] = listProviders()): Provider[] {
  const accounts = accountsOf(base, list);
  if (accounts.length < 2) return accounts;
  const order = getSettings(person).providerAccountOrder?.[base] ?? [];
  const viewer = person && perPerson() ? getPerson(person) : undefined;
  const grants = (id: string) => (viewer ? providerShares.list(id, viewer, listPeople()).map((g) => g.id) : []);
  const rank = new Map(accounts.map((a, i) => [a.id, accountRank(order, a.id, grants(a.id)) * 1000 + i]));
  return [...accounts].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
}

/** Why another account cannot run here (null: it can): Antigravity's needs a shared server's wrapper, and both need a
 *  wrapper that knows --account. */
export function accountProblem(p: { id: string; kind: string }): string | null {
  if (!accountOf(p)) return null;
  if (perPerson()) return wrapperHasAccounts() ? null : 'Another account needs the newest server update (sudo /opt/taskdesk-deploy/scripts/update-server.sh).';
  return p.kind === 'antigravity' ? 'Another Antigravity account works on a shared Taskdesk server only: Antigravity keeps its sign-in in ~/.gemini alone.' : null;
}

/** The sign-in command's prefix for another Antigravity account: the wrapper gives the terminal the account's home
 *  (TASKDESK_AGY_HOME), agy alone runs with it as HOME. */
const agyLoginPrefix = (p: { id: string; kind: string }) => (accountOf(p) ? 'HOME="$TASKDESK_AGY_HOME" ' : '');

/** The sign-in command's prefix for another Codex account on this computer (its CODEX_HOME); on a shared server the
 *  wrapper sets it for the terminal instead. */
const codexLoginPrefix = (account: string | undefined) => (account && !perPerson() ? `CODEX_HOME='${codexHomeHere(account)}' ` : '');

const codexFolder = (account: string) => path.join(os.homedir(), '.codex-accounts', account);

/** This computer: the Codex folder of another account (made when missing). */
function codexHomeHere(account: string): string {
  const dir = codexFolder(account);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** The env of a Codex CLI on this computer for `account` (CODEX_HOME), else nothing. */
export const codexAccountEnv = (account: string | undefined): Record<string, string> => (account && !perPerson() ? { CODEX_HOME: codexHomeHere(account) } : {});

/** Starts the Codex CLI as the person (shared server: through the wrapper) or as this user. `account`: accountOf. */
function codexSpawn(bin: string, args: string[], person: string | null | undefined, account?: string): ChildProcess {
  if (!perPerson()) return spawn(bin, args, { env: { ...cleanEnv(), ...codexAccountEnv(account) }, stdio: ['pipe', 'pipe', 'ignore'] });
  const who = person ? getPerson(person) : undefined;
  if (!who) throw new Error('No person to run as.');
  return runAs(who, 'codex', args, { cwd: path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', who.linuxUser), ...(account ? { account } : {}) });
}

type CodexWindow = { usedPercent?: unknown; resetsAt?: unknown; windowDurationMins?: unknown };
type CodexSnapshot = { limitId?: unknown; limitName?: unknown; primary?: CodexWindow | null; secondary?: CodexWindow | null };

/** Codex `account/rateLimits/read` response → usage windows (5-hour, weekly, …). Pure, tested. */
export function parseCodexRateLimits(raw: unknown): UsageWindow[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as { rateLimits?: CodexSnapshot | null; rateLimitsByLimitId?: Record<string, CodexSnapshot> | null };
  const byId = obj.rateLimitsByLimitId && typeof obj.rateLimitsByLimitId === 'object' ? Object.entries(obj.rateLimitsByLimitId) : [];
  const entries: [string, CodexSnapshot][] = byId.length ? byId : obj.rateLimits ? [['codex', obj.rateLimits]] : [];
  const winKind = (mins: unknown, fallback: UsageWindow['window']): UsageWindow['window'] => {
    const m = typeof mins === 'number' && Number.isFinite(mins) && mins > 0 ? mins : null;
    if (m === null) return fallback;
    if (m <= 600) return '5h';
    if (m <= 2880) return 'day';
    if (m <= 20160) return 'week';
    return 'month';
  };
  const toMs = (v: unknown): number | null => {
    const n = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
    return n === null ? null : n < 1e12 ? n * 1000 : n;
  };
  const out: UsageWindow[] = [];
  const seen = new Set<string>();
  for (const [id, snap] of entries) {
    if (!snap || typeof snap !== 'object') continue;
    const rawName = typeof snap.limitName === 'string' && snap.limitName.trim() ? snap.limitName.trim() : '';
    const group = rawName || (entries.length === 1 || id === 'codex' ? 'Codex' : id);
    for (const [w, fallback] of [
      [snap.primary, '5h'] as const,
      [snap.secondary, 'week'] as const,
    ]) {
      if (!w || typeof w !== 'object' || typeof w.usedPercent !== 'number' || !Number.isFinite(w.usedPercent)) continue;
      const window = winKind(w.windowDurationMins, fallback);
      const k = `${group}\u0000${window}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ group, window, pct: Math.max(0, Math.min(100, Math.round(w.usedPercent))), resetsAt: toMs(w.resetsAt) });
    }
  }
  return out;
}

/** The ChatGPT plan in a Codex `account/rateLimits/read` response (`plus`, `pro`, `prolite`, …); null without one. */
export function codexPlanOf(raw: unknown): string | null {
  const r = raw as { rateLimits?: { planType?: unknown } } | null;
  const p = r?.rateLimits?.planType;
  return typeof p === 'string' && /^[a-z0-9_]+$/.test(p) && p !== 'unknown' ? p : null;
}

/** A ChatGPT plan id in words: `plus` → "ChatGPT Plus", `prolite` → "ChatGPT Pro Lite". */
export function chatgptPlanName(plan: string | null | undefined): string | undefined {
  if (!plan) return undefined;
  const known: Record<string, string> = { free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' };
  return `ChatGPT ${known[plan] ?? plan.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}`;
}

/** The ChatGPT plan each person's Codex last reported (`codexPlan`; the Usage page's subscriptions). */
const codexPlans = new Map<string, { plan: string | null; at: number }>();

const planKey = (person: string | null | undefined, account?: string) => (account ? `${person ?? ''}\u0000${account}` : (person ?? ''));

/** The person's ChatGPT plan, as their own Codex sign-in reports it (`account`: another one, accountOf); null without
 *  a ChatGPT sign-in. Cached 6 h. */
export async function codexPlan(person: string | null | undefined, account?: string): Promise<string | null> {
  const key = planKey(person, account);
  const c = codexPlans.get(key);
  if (c && Date.now() - c.at < 6 * 3_600_000) return c.plan;
  const bin = codexCli();
  if (!bin) return null;
  const raw = await readCodexLimits(bin, person, 6_000, account);
  if (raw === undefined) return c?.plan ?? null;
  const plan = codexPlanOf(raw);
  codexPlans.set(key, { plan, at: Date.now() });
  return plan;
}

/** Reads the signed-in ChatGPT plan's rate limits from Codex's own app-server over stdio (no model call, ~100 ms). */
async function readCodexUsage(bin: string, person: string | null | undefined, timeout = 6_000, account?: string): Promise<UsageWindow[] | null> {
  const raw = await readCodexLimits(bin, person, timeout, account);
  if (raw !== undefined) codexPlans.set(planKey(person, account), { plan: codexPlanOf(raw), at: Date.now() });
  return raw ? parseCodexRateLimits(raw) : null;
}

/** Codex app-server's `account/rateLimits/read` result; null when it answered with an error (no ChatGPT sign-in),
 *  undefined when it did not answer at all. */
function readCodexLimits(bin: string, person: string | null | undefined, timeout = 6_000, account?: string): Promise<unknown> {
  return codexRpc(bin, person, 'account/rateLimits/read', timeout, account);
}

/** One request to `codex app-server` as the person: its result, null on an error answer, undefined without an answer. */
function codexRpc(bin: string, person: string | null | undefined, method: string, timeout = 6_000, account?: string): Promise<unknown> {
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    let child: ChildProcess;
    try {
      child = codexSpawn(bin, ['app-server', '--listen', 'stdio://'], person, account);
    } catch {
      return resolve(undefined);
    }
    const done = (raw: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin?.end();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      resolve(raw);
    };
    const timer = setTimeout(() => done(undefined), timeout);
    child.on('error', () => done(undefined));
    child.on('exit', () => done(undefined));
    child.stdin?.on('error', () => {});
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buf += chunk;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        let msg: { id?: number; result?: unknown; error?: unknown };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) return done(undefined);
          child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
          child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method, params: {} })}\n`);
        } else if (msg.id === 2) {
          return done(msg.error ? null : msg.result);
        }
      }
    });
    child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'taskdesk', version: '0.1.0' }, capabilities: {} } })}\n`);
  });
}

/** One model of Codex's `model/list` (app-server protocol v2 `Model`, Codex 0.174): the fields Taskdesk reads. */
type CodexListed = TierModel & { supportedReasoningEfforts?: unknown; defaultReasoningEffort?: unknown; serviceTiers?: unknown; additionalSpeedTiers?: unknown };

/** Codex's own model list (`model/list`, as the person): ids with their description, the default, and what each model
 *  lets the person set (reasoning levels, service tiers; codexOptions). Empty when it does not answer. */
async function codexModelList(person: string | null | undefined, account?: string): Promise<CodexListed[]> {
  const bin = codexCli();
  if (!bin) return [];
  type Raw = { id?: unknown; displayName?: unknown; description?: unknown; isDefault?: unknown; hidden?: unknown; supportedReasoningEfforts?: unknown; defaultReasoningEffort?: unknown; serviceTiers?: unknown; additionalSpeedTiers?: unknown };
  const raw = (await codexRpc(bin, person, 'model/list', 8_000, account)) as { data?: Raw[] } | null | undefined;
  return (raw?.data ?? [])
    .filter((m) => typeof m.id === 'string' && m.hidden !== true)
    .map((m) => ({
      id: m.id as string,
      label: typeof m.displayName === 'string' ? m.displayName : undefined,
      description: typeof m.description === 'string' ? m.description : undefined,
      isDefault: m.isDefault === true,
      supportedReasoningEfforts: m.supportedReasoningEfforts,
      defaultReasoningEffort: m.defaultReasoningEffort,
      serviceTiers: m.serviceTiers,
      additionalSpeedTiers: m.additionalSpeedTiers,
    }));
}

/** Whose Codex lists the models for everyone (`providerModels` has no person; the list is the same for everyone of a
 *  plan): on a shared server the first person whose Codex reported a ChatGPT plan, else the first person; the one
 *  account elsewhere. Undefined when nobody can run it. */
function codexLister(): string | null | undefined {
  if (!perPerson()) return null;
  for (const [id, c] of codexPlans) if (id && c.plan && getPerson(id)) return id;
  return listPeople()[0]?.id;
}

const tierCache = new Map<string, { at: number; tiers: { strong: string; fast: string } }>();
/**
 * Automatic's strong and fast model of a subscription for this person (fallback.ts tierModels): Claude Opus and
 * Sonnet; Codex from its own model list; Antigravity from the models agy listed at the person's last status check (one
 * check now when there is none yet). Cached 30 min. '' = the provider's own default model.
 */
export async function tierModelsFor(p: Provider, person: string | null | undefined): Promise<{ strong: string; fast: string }> {
  if (p.kind === 'claude') return tierModels('claude', []);
  const key = `${person ?? ''}\u0000${p.id}`;
  const hit = tierCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.tiers;
  let list: TierModel[] = [];
  if (p.kind === 'codex') {
    for (const who of credentialSources(p, person)) {
      list = await codexModelList(who, accountOf(p)).catch(() => []);
      if (list.length) break;
    }
  } else if (p.kind === 'antigravity') {
    let cat: AgyCatalog = { models: [], current: null };
    for (const who of credentialSources(p, person)) {
      cat = await agyCatalog(p, who);
      if (cat.models.length) break;
    }
    list = cat.models.map((m) => (m.id === cat.current ? { ...m, isDefault: true } : m));
  } else if (p.kind === 'openrouter' && !p.models.some(Boolean)) {
    // OpenRouter without a list of its own: the best and the cheap open coding model of the week (openmodels.ts).
    return { strong: openModel('best'), fast: openModel('cheap') };
  } else {
    list = p.models.filter(Boolean).map((id) => ({ id }));
    // An endpoint without a saved list (Ollama, LM Studio, a custom one, an ACP agent): the models it serves, so
    // Automatic and the orchestrator get a fast tier there too.
    if (!list.length) list = await providerModels(p, person).then((ms) => ms.filter((m) => m.id).map(({ id, label, isDefault }) => ({ id, ...(label ? { label } : {}), ...(isDefault ? { isDefault } : {}) })), () => []);
  }
  const tiers = tierModels(p.kind, list);
  if (list.length) tierCache.set(key, { at: Date.now(), tiers });
  return tiers;
}

/** OpenRouter `/api/v1/key`: a key with a resetting spending cap (`daily`, `weekly`, `monthly`) as a usage window. */
export function parseOpenRouterUsage(data: { limit?: number | null; limit_remaining?: number | null; limit_reset?: string | null } | undefined, now = Date.now()): UsageWindow[] {
  if (!data || typeof data.limit !== 'number' || !(data.limit > 0) || typeof data.limit_remaining !== 'number') return [];
  const reset = data.limit_reset;
  if (reset !== 'daily' && reset !== 'weekly' && reset !== 'monthly') return [];
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const resetsAt =
    reset === 'daily'
      ? Date.UTC(y, m, day + 1)
      : reset === 'weekly'
        ? Date.UTC(y, m, day + ((8 - d.getUTCDay()) % 7 || 7))
        : Date.UTC(y, m + 1, 1);
  const pct = Math.max(0, Math.min(100, Math.round(((data.limit - data.limit_remaining) / data.limit) * 100)));
  const window: UsageWindow['window'] = reset === 'daily' ? 'day' : reset === 'weekly' ? 'week' : 'month';
  return [{ group: 'OpenRouter', window, pct, resetsAt }];
}

// ---- Antigravity CLI (antigravity.ts) ----

/** The model list from the same ACP entry point that runs tasks, scoped to this sign-in. */
type AgyCatalog = ReturnType<typeof sessionModels> & { options?: OptionDescriptor[] };
const agyCatalogs = new Map<string, { at: number; result: Promise<AgyCatalog> }>();
const scopedModelKey = (p: Provider, person?: string | null) => `${p.id}\0${person ?? ''}`;
function agyCatalog(p: Provider, person?: string | null) {
  const key = scopedModelKey(p, person);
  const cached = agyCatalogs.get(key);
  if (cached && Date.now() - cached.at < MODELS_CACHE_MS) return cached.result;
  const result = probeAgyCatalog(p, person);
  agyCatalogs.set(key, { at: Date.now(), result });
  void result.then(({ models }) => {
    if (!models.length && agyCatalogs.get(key)?.result === result) agyCatalogs.delete(key);
  });
  return result;
}

async function probeAgyCatalog(p: Provider, person?: string | null): Promise<AgyCatalog> {
  const bin = agyBin();
  const who = person ? getPerson(person) : undefined;
  const account = accountOf(p);
  if (!bin || accountProblem(p) || (perPerson() && !who)) return { models: [], current: null };
  const secrets = agentKeyEnv(p, person);
  const cwd = who && perPerson() ? path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', who.linuxUser) : os.homedir();
  try {
    const child = who && perPerson()
      ? runAs(who, 'agy', ['acp'], { cwd, secrets, account })
      : spawn(bin, ['acp'], { cwd, env: { ...cleanEnv(), ...secrets }, stdio: ['pipe', 'pipe', 'pipe'] });
    const acp = new Acp(child, () => {}, (method, params) => method === 'session/request_permission' ? rejectPermission(params) : null, 'Antigravity');
    const timer = setTimeout(() => child.kill('SIGTERM'), 10_000);
    try {
      await acp.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      const session = await acp.request<AcpSession>('session/new', { cwd, mcpServers: [] });
      const { models, current } = sessionModels(session);
      return {
        models: googleModels(models),
        current: current && isGoogleModel(current) ? current : null,
        options: sessionOptions(session).filter((option) => option.type === 'select' && option.role === 'reasoning'),
      };
    } finally {
      clearTimeout(timer);
      child.stdin?.end();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
  } catch {
    return { models: [], current: null };
  }
}

/**
 * One credential for a check: try each grant in order, as that grant's source (never the viewer's empty home when
 * they have no grant). The first sign-in with room wins. A full window is remembered (`hits`) and skipped. When every
 * grant is full, the first full one is the result, so the page shows that reset. When none signs in, the first
 * grant's error is the result. No grants: check the viewer, so a new sign-in can be recorded.
 */
export async function firstWorking<T extends { ok: boolean; usage?: { pct: number; resetsAt?: number | null }[] }>(
  grants: { source: string }[],
  viewer: string | null | undefined,
  run: (source: string | null | undefined) => Promise<T>,
): Promise<{ source: string | null; shared: boolean; result: T; hits: { person: string; until: number }[] }> {
  const hits: { person: string; until: number }[] = [];
  if (!grants.length) {
    const result = await run(viewer);
    return { source: viewer ?? null, shared: false, result, hits };
  }
  let limited: { source: string; result: T } | null = null;
  let failed: { source: string; result: T } | null = null;
  for (const g of grants) {
    const result = await run(g.source);
    if (!result.ok) {
      failed ??= { source: g.source, result };
      continue;
    }
    const until = exhaustedUntil(result.usage);
    if (until !== null) {
      hits.push({ person: g.source, until });
      limited ??= { source: g.source, result };
      continue;
    }
    return { source: g.source, shared: g.source !== viewer, result, hits };
  }
  if (limited) return { source: limited.source, shared: limited.source !== viewer, result: limited.result, hits: hits.filter((h) => h.person !== limited.source) };
  const miss = failed!;
  return { source: miss.source, shared: miss.source !== viewer, result: miss.result, hits };
}

/** Runs `agy models` first and only then `agy -p /usage`, so two processes never race to refresh
 *  `~/.gemini/antigravity-cli/antigravity-oauth-token` when the 1-hour access token is stale. */
export async function probeAntigravity(
  exec: (args: string[]) => Promise<{ ok: boolean; out: string }>,
): Promise<{ ok: true; usage: UsageWindow[] } | { ok: false; out: string }> {
  const r = await exec(['models']);
  const models = googleModels(parseModels(r.out));
  if (!r.ok || !models.length || GOOGLE_VERIFICATION.test(r.out)) return { ok: false, out: r.out };
  const u = await exec(['-p', '/usage']);
  if (GOOGLE_VERIFICATION.test(u.out) || NOT_SIGNED_IN.test(u.out)) return { ok: false, out: u.out };
  return { ok: true, usage: u.ok ? googleUsage(parseUsage(u.out)) : [] };
}

/** Status text when `agy models` fails: only report "Not signed in" when agy actually says so (or printed nothing),
 *  otherwise surface the first real error line (e.g. reauth/network/timeout). */
export function antigravityErrorStatus(out: string): string {
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || NOT_SIGNED_IN.test(out)) return 'Not signed in: sign in with your Google account';
  const meaningful = lines.find((l) => !/^fetching available models\b/i.test(l)) ?? lines[0];
  return meaningful.slice(0, 160);
}

/** Runs a short agy command as the person (multiplayer: through the run-as wrapper, mode agy; else this user). */
export function agyRun(args: string[], person: string | null | undefined, timeout = 20_000, env?: Record<string, string>, account?: string): Promise<{ ok: boolean; out: string }> {
  return cliRun('agy', agyBin(), args, person, timeout, env, account);
}

/** Only the display address leaves the CLI account's home. Shared servers read it as its owner. */
export function providerEmail(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) ? value : undefined;
}

/** The email of a Codex, Antigravity or Grok sign-in as its status last reported it (or the person typed it): the
 *  Usage page names a subscription by it, like a Claude account (routes/usage.ts). Memory only. */
const seenEmails = new Map<string, string>();
export const noteAccountEmail = (person: string | null | undefined, id: string, email: string) => void seenEmails.set(`${person ?? ''}\0${id}`, email);
export const forgetAccountEmail = (person: string | null | undefined, id: string) => void seenEmails.delete(`${person ?? ''}\0${id}`);
export const accountEmailOf = (person: string | null | undefined, id: string): string | undefined =>
  seenEmails.get(`${person ?? ''}\0${id}`) ?? providerEmail(getSettings(person).providerEmails?.[id]);

/** Known emails for provider account `id` visible to `person` (cached CLI-reported email, persisted grants on a shared
 *  server, and optionally the manual email label). Returned lowercase without duplicates. */
export function knownAccountEmails(id: string, person: string | null | undefined, opts: { includeManual?: boolean } = {}): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    const e = providerEmail(typeof v === 'string' ? v.trim() : v);
    if (e) out.add(e.toLowerCase());
  };
  add(seenEmails.get(`${person ?? ''}\0${id}`));
  if (opts.includeManual !== false) add(getSettings(person).providerEmails?.[id]);
  if (perPerson() && person) {
    const viewer = getPerson(person);
    if (viewer) {
      for (const g of providerShares.list(id, viewer, listPeople())) {
        add(g.email);
        add(seenEmails.get(`${g.source}\0${id}`));
      }
    }
  }
  return [...out];
}

/** Existing account of the same multi-account kind (`codex` or `antigravity`) that already holds `email` for `person`. */
export function duplicateAccountByEmail(
  kind: 'codex' | 'antigravity',
  email: string,
  person: string | null | undefined,
  excludeId?: string,
  opts: { includeManual?: boolean } = {},
): Provider | null {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  for (const a of accountsOf(kind)) {
    if (a.id === excludeId) continue;
    if (knownAccountEmails(a.id, person, opts).includes(target)) return a;
  }
  return null;
}

/** Clears a duplicate OAuth sign-in from a secondary/newly-signed-in Codex or Antigravity account slot so retrying
 *  immediately prompts for a different account. Only deletes when the slot's stored identity matches `expectedEmail`. */
export async function clearDuplicateAccountLogin(p: Provider, person: string | null | undefined, expectedEmail: string): Promise<boolean> {
  const target = expectedEmail.trim().toLowerCase();
  if (!target || (p.kind !== 'antigravity' && p.kind !== 'codex')) return false;
  const account = accountOf(p);
  if (!perPerson() && account) return false;
  if (p.kind === 'antigravity') {
    const script = `
      const fs = require('node:fs');
      const path = require('node:path');
      const home = process.env.TASKDESK_AGY_HOME || require('node:os').homedir();
      const target = ${JSON.stringify(target)};
      try {
        const file = path.join(home, '.gemini/antigravity-cli/antigravity-oauth-token');
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (typeof data.id_token_email === 'string' && data.id_token_email.trim().toLowerCase() === target) {
          fs.unlinkSync(file);
          process.stdout.write('cleared');
        }
      } catch { process.exitCode = 1; }
    `;
    const r = perPerson()
      ? await cliRun('pty', null, ['-c', 'exec node -e ' + shq(script)], person, 4000, undefined, account)
      : await run(process.execPath, ['-e', script], 4000);
    if (r.ok && r.out.trim() === 'cleared') {
      invalidateProviderStatus(p.id);
      return true;
    }
    return false;
  }
  const bin = codexCli();
  if (!bin) return false;
  const identity = await codexRpc(bin, person, 'account/read', 6_000, account);
  const current = providerEmail((identity as { account?: { email?: unknown } } | null)?.account?.email);
  if (!current || current.toLowerCase() !== target) return false;
  const r = await cliRun('codex', bin, ['logout'], person, 10_000, undefined, account);
  if (r.ok) invalidateProviderStatus(p.id);
  return r.ok;
}

/** The Google AI plan of one Antigravity sign-in ("Google AI Pro"), per person and account, like a Codex account's
 *  ChatGPT plan: the kit's `googlePlan` (kit/lib/plans.mjs, Google's own loadCodeAssist `paidTier`) run in that
 *  account's home (the run-as wrapper's `--account` on a shared server). Cached 6 h, a failed read keeps the last one.
 *  `googlePlanCached` is what a status shows without waiting; it starts a read when the cache is old. */
const googlePlans = new Map<string, { plan: { id: string; name: string } | null; at: number; pending?: Promise<{ id: string; name: string } | null> }>();
export async function googleAccountPlan(person: string | null | undefined, account?: string): Promise<{ id: string; name: string } | null> {
  const key = `${person ?? ''}\0${account ?? ''}`;
  const c = googlePlans.get(key);
  if (c && Date.now() - c.at < 6 * 3_600_000) return c.plan;
  if (c?.pending) return c.pending;
  const read = async (): Promise<{ id: string; name: string } | null> => {
    if (!perPerson()) {
      if (account) return null; // another Antigravity account runs on a shared server only (accountProblem)
      const { googlePlan } = await import('../kit/lib/plans.mjs');
      return (await googlePlan()) as { id: string; name: string } | null;
    }
    const lib = JSON.stringify(path.join(kitDir(), 'lib', 'plans.mjs'));
    const script = `import(${lib}).then((m) => m.googlePlan()).then((p) => process.stdout.write(JSON.stringify(p ?? null))).catch(() => { process.exitCode = 1; });`;
    const r = await cliRun('pty', null, ['-c', 'exec node -e ' + shq(script)], person, 45_000, undefined, account);
    if (!r.ok) throw new Error('no plan');
    const line = r.out.trim().split('\n').pop() ?? 'null';
    const j = JSON.parse(line) as { id?: unknown; name?: unknown } | null;
    return j && typeof j.id === 'string' && j.id ? { id: j.id, name: typeof j.name === 'string' && j.name ? j.name : j.id } : null;
  };
  const pending = read()
    .then((plan) => (googlePlans.set(key, { plan, at: Date.now() }), plan))
    .catch(() => (googlePlans.set(key, { plan: c?.plan ?? null, at: Date.now() - 5 * 3_600_000 }), c?.plan ?? null));
  googlePlans.set(key, { plan: c?.plan ?? null, at: c?.at ?? 0, pending });
  return pending;
}
export function googlePlanCached(person: string | null | undefined, account?: string): string | undefined {
  const c = googlePlans.get(`${person ?? ''}\0${account ?? ''}`);
  if (!c || (!c.pending && Date.now() - c.at >= 6 * 3_600_000)) void googleAccountPlan(person, account);
  return c?.plan?.name ?? undefined;
}

export async function googleAccountEmail(person: string | null | undefined, account?: string): Promise<string | undefined> {
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const home = process.env.TASKDESK_AGY_HOME || require('node:os').homedir();
    try {
      const file = path.join(home, '.gemini/antigravity-cli/antigravity-oauth-token');
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data.token && typeof data.id_token_email === 'string') process.stdout.write(data.id_token_email);
    } catch { process.exitCode = 1; }
  `;
  const r = perPerson()
    ? await cliRun('pty', null, ['-c', 'exec node -e ' + shq(script)], person, 4000, undefined, account)
    : await run(process.execPath, ['-e', script], 4000);
  return r.ok ? providerEmail(r.out.trim()) : undefined;
}

/** Runs a short command of an engine's CLI as the person: on a shared server through the run-as wrapper (the person's
 *  own sign-in in their home), else this user with `bin`. */
function cliRun(mode: 'agy' | 'codex' | 'pty', bin: string | null, args: string[], person: string | null | undefined, timeout: number, env?: Record<string, string>, account?: string): Promise<{ ok: boolean; out: string }> {
  if (!perPerson()) {
    if (account && mode === 'agy') return Promise.resolve({ ok: false, out: 'Another Antigravity account works on a shared Taskdesk server only.' });
    return bin ? run(bin, args, timeout, { ...(env ?? {}), ...(mode === 'codex' ? codexAccountEnv(account) : {}) }) : Promise.resolve({ ok: false, out: `${mode} is not installed` });
  }
  const who = person ? getPerson(person) : undefined;
  if (!who) return Promise.resolve({ ok: false, out: 'No person to run as.' });
  return new Promise((resolve) => {
    let child: ReturnType<typeof runAs>;
    try {
      // `env`: an agent's own key (agentKeyEnv), a secret on stdin.
      child = runAs(who, mode, args, { cwd: path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', who.linuxUser), ...(env ? { secrets: env } : {}), ...(account ? { account } : {}) });
    } catch (e) {
      return resolve({ ok: false, out: (e as Error).message });
    }
    child.stdin!.end();
    const out = capOutput(child, [child.stdout, child.stderr], STATUS_OUT_CAP);
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !out.over, out: out.text.trim() });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, out: e.message });
    });
  });
}

// ---- Environment for the Claude Code engine ----

/**
 * Settings for a Claude Code session on this provider: the key comes from the Keychain through apiKeyHelper,
 * so it is never in the environment that the agent's shell commands inherit. Undefined for Claude.
 */
export function claudeSettings(p: Provider, person?: string | null): { apiKeyHelper: string } | undefined {
  if (p.kind === 'claude') return undefined;
  // Multiplayer: the person's key (or shared key) reaches the session as ANTHROPIC_API_KEY (providerSecrets); no helper then.
  if (perPerson() && p.key && readSharedKeyFor(p, person).key) return undefined;
  if (!perPerson() && p.key && KEY_NAME.test(p.key) && secretKnown(null, p.key)) {
    // The helper reads it through the kit at each start, at its level (never in the session's environment).
    return { apiKeyHelper: keyHelperCommand({ platform: process.platform, key: p.key, node: process.execPath, kit: path.join(ROOT, 'kit/bin/taskdesk') }) };
  }
  // Local servers take any token; a helper also stops Claude Code from using the Claude login.
  return { apiKeyHelper: `echo ${p.kind}` };
}

/** A model the Claude login cannot run (#1600): an Ollama or LM Studio "name:tag", an OpenRouter "vendor/model", or a
 *  model another provider lists. Never the default (empty), an id with "claude" in it or one of Claude's own names.
 *  Claude Code would only start to refuse it. */
export function claudeCannotRun(model: string | undefined, providers: Provider[] = listProviders()): boolean {
  const m = model?.trim();
  if (!m || /claude/i.test(m) || KINDS.claude.models.includes(m)) return false;
  return m.includes(':') || m.includes('/') || providers.some((p) => p.kind !== 'claude' && p.models.includes(m));
}

/** The model Claude Code refused, from its error: older versions exit with "[claude-code:unrecognized_model]
 *  {"model":"gemma4:e4b",…}" on stderr, newer ones end the turn with "There's an issue with the selected model
 *  (gemma4:e4b). It may not exist or you may not have access to it." '' when it names none; null for other errors. */
export function refusedModel(error: string | null | undefined): string | null {
  if (!error) return null;
  if (error.includes('[claude-code:unrecognized_model]')) return error.match(/\[claude-code:unrecognized_model\][^\n]*?"model"\s*:\s*"([^"\\\n]+)"/)?.[1] ?? '';
  return error.match(/issue with the selected model \(([^)\n]+)\)/i)?.[1] ?? null;
}

/** What to tell the person about a model Claude Code cannot run on `p`: which model, why, and where to pick another
 *  (the task's model: ⌘⇧M, ⌘K → Model…). */
export function cannotRunText(model: string, p: Provider, providers: Provider[] = listProviders()): string {
  const change = '⌘⇧M (⌘K → Model…).';
  if (p.kind === 'claude') {
    const has = providers.find((x) => x.kind !== 'claude' && x.models.includes(model));
    const why = `Claude Code cannot run the model ${model} on Claude: it runs Claude models only.`;
    return has ? `${why} Pick a Claude model, or the same model on ${has.name}: ${change}` : `${why} Pick a Claude model: ${change} A local model needs Ollama or LM Studio first (⇧A).`;
  }
  if (p.kind === 'ollama') return `Claude Code cannot run the model ${model}: ${p.name} does not have it. Download it (ollama pull ${model}) or pick another model: ${change}`;
  return `Claude Code cannot run the model ${model}: ${p.name} does not know it. Pick another model: ${change}`;
}

/** Extra environment for a Claude Code session on this provider (no key in it). Throws when the key is missing. */
export function claudeEnv(p: Provider, model: string, person?: string | null): Record<string, string> {
  if (p.kind === 'claude') return {};
  const info = KINDS[p.kind];
  const url = p.baseUrl || info.baseUrl;
  if (!url) throw new Error(`${p.name} has no address. Remove it and add it again (⇧A).`);
  if (!model) throw new Error(`No model chosen for ${p.name}. Pick one: ⌘⇧M (⌘K → Model…).`);
  if (needsKey(p) && !readSharedKeyFor(p, person).key)
    throw new Error(perPerson() ? `Your key ${p.key} for ${p.name} is not set. Add it: ⇧A → ${p.name} → Enter key.` : caps.keychain ? `The key ${p.key} for ${p.name} is not in the key store. Add it: ⇧A → ${p.name} → Enter key.` : `The key ${p.key} for ${p.name} is not set: add TASKDESK_SECRET_${p.key} to /etc/taskdesk/env and restart the service.`);
  return {
    ANTHROPIC_BASE_URL: url,
    // Every model alias (also the small one Claude Code uses for titles and subagents) goes to the chosen model.
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_SMALL_FAST_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // Local models can be slow to answer the first request.
    API_TIMEOUT_MS: '600000',
  };
}

/**
 * Multiplayer: a Claude Code session of `person` on this provider runs as their Linux user through the run-as wrapper,
 * which passes only a few env keys. The endpoint and model names go in through Claude Code's own settings (`env`, not
 * secret), the person's key as the ANTHROPIC_API_KEY secret on stdin. Nothing for Claude (its login comes per turn).
 */
export function ownerSession(p: Provider, model: string, person: string): { settings?: { apiKeyHelper?: string; env: Record<string, string> }; secrets: Record<string, string> } {
  if (p.kind === 'claude' || engineOf(p) !== 'claude') return { secrets: {} };
  const env = claudeEnv(p, model, person);
  const helper = claudeSettings(p, person);
  return { settings: { ...(helper ?? {}), env }, secrets: providerSecrets(p, person) };
}

/**
 * A Claude Code session on this provider that runs on another machine (an SSH place, the person's own Mac): nothing of
 * this machine reaches it but Claude Code's settings and the secrets the spawner hands over (the place's stdin, the
 * Mac channel). The endpoint and model names go in through the settings' `env`; the key as the ANTHROPIC_API_KEY secret.
 * The apiKeyHelper is a guard: it hands Claude Code that same key (or a dummy for keyless servers), so a session whose key
 * did not arrive never falls back to the machine's own Claude login and sends its token to another endpoint.
 */
export function portableSession(p: Provider, model: string, person: string | null): { settings?: { apiKeyHelper: string; env: Record<string, string> }; secrets: Record<string, string> } {
  if (p.kind === 'claude' || engineOf(p) !== 'claude') return { secrets: {} };
  const env = claudeEnv(p, model, person);
  const key = p.key ? readSharedKeyFor(p, person).key : null;
  return key ? { settings: { apiKeyHelper: 'printf %s "$ANTHROPIC_API_KEY"', env }, secrets: { ANTHROPIC_API_KEY: key } } : { settings: { apiKeyHelper: `echo ${p.kind}`, env }, secrets: {} };
}

/** The provider's address is on this machine (Ollama, LM Studio, a local proxy): another machine cannot reach it. */
export const isLocalAddress = (p: Provider) => p.kind !== 'claude' && LOCAL.test((p.baseUrl ?? KINDS[p.kind].baseUrl ?? '').trim().replace(/\/+$/, ''));

/**
 * Why a task on this provider cannot run on another place (an SSH machine or the person's Mac), or null when it can.
 * Claude and the Claude Code providers with an address on the internet run there (portableSession); Antigravity and
 * the ACP agents run there with that machine's own install and sign-in (`ssh`: the place is an SSH machine, else the
 * person's computer); Codex and the own loop only here, a local server only where it listens.
 */
export function elsewhereProblem(p: Provider, placeName: string, here: string, ssh = false): string | null {
  if (p.kind === 'claude') return null;
  // The place's name ("This server") stands in the middle of a sentence here.
  const at = here.charAt(0).toLowerCase() + here.slice(1);
  if (!can(engineOf(p), ssh ? 'ssh' : 'elsewhere')) return `${p.name} runs only on ${at}, not on ${placeName}. Move this chat to ${at} (⌘K → Run this chat on…), or pick another model.`;
  if (isLocalAddress(p)) return `${p.name} listens at ${p.baseUrl ?? KINDS[p.kind].baseUrl} on ${at}, which ${placeName} cannot reach. Move this chat to ${at} (⌘K → Run this chat on…), or pick another model.`;
  return null;
}

/** May "Auto" pick another place for a task on this provider? Only for the engines that run there with this machine's
 *  own setup (Claude Code); an ACP agent runs there only when the person moves it (that machine has its own sign-in). */
export const runsElsewhere = (p: Provider) => engineOf(p) === 'claude' && !elsewhereProblem(p, '', '');

// ---- Models and status ----

const modelCache = new Map<string, { at: number; models: Model[] }>();
const MODELS_CACHE_MS = 5 * 60_000;
const MODELS_EMPTY_MS = 30_000;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const short = (id: string) => (id.includes('/') ? id.split('/').slice(1).join('/') : id);
const LABELS: Record<string, string> = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5', 'claude-fable-5-2': 'Fable 5.2', '': 'Default model' };

/** The models a provider offers: its favourites first, then what its API lists (local models, OpenRouter's tool models).
 *  An ACP agent's are what `person`'s own sessions reported (acpprobe.ts keeps them per person). */
export async function providerModels(p: Provider, person?: string | null): Promise<Model[]> {
  const cacheKey = ['acp', 'antigravity', 'codex'].includes(p.kind) ? scopedModelKey(p, person) : p.id;
  const hit = modelCache.get(cacheKey);
  if (hit && Date.now() - hit.at < MODELS_CACHE_MS) return hit.models;
  const ids = [...p.models];
  if (DEMO && p.kind === 'ollama' && !ids.length) ids.push('qwen3-coder:30b', 'gpt-oss:20b', 'llama3.2:3b');
  if (DEMO && p.kind === 'lmstudio' && !ids.length) ids.push('qwen3-coder-30b', 'gpt-oss-20b');
  let agyList: AgyCatalog | undefined;
  try {
    if (p.kind === 'acp') {
      // What the credential's sessions reported (the status probe, every turn): the shared source's list when that
      // is the sign-in this member uses (acpprobe.ts keeps it per person).
      for (const who of credentialSources(p, person)) {
        const found = acpModelsOf(p, who);
        if (found.length) {
          ids.push(...found.map((m) => m.id));
          break;
        }
      }
    } else if (p.kind === 'antigravity') {
      if (!DEMO) {
        for (const who of credentialSources(p, person)) {
          agyList = await agyCatalog(p, who);
          if (agyList.models.length) break;
        }
      }
      if (agyList) ids.splice(0, ids.length, ...agyList.models.map((m) => m.id));
    } else if (p.kind === 'ollama') {
      const j = (await getJson(`${p.baseUrl}/api/tags`)) as { models?: { name: string }[] };
      ids.push(...(j.models ?? []).map((m) => m.name));
    } else if (p.kind === 'lmstudio') {
      const j = (await getJson(`${p.baseUrl}/v1/models`)) as { data?: { id: string }[] };
      ids.push(...(j.data ?? []).map((m) => m.id).filter((id) => !/embed/i.test(id)));
    } else if (p.kind === 'openrouter') {
      const j = (await getJson('https://openrouter.ai/api/v1/models?supported_parameters=tools')) as { data?: { id: string; name?: string }[] };
      learnNames(j.data ?? []);
      ids.push(...(j.data ?? []).map((m) => m.id));
    }
  } catch {
    // offline or not running: only the favourites
  }
  // Codex: its live list with each model's options (favourites first); only the favourites when it does not answer.
  let codexListed: CodexListed[] = [];
  // Demo: a sample of what Codex lists (no CLI behind it).
  if (p.kind === 'codex' && DEMO)
    codexListed = [
      { id: 'gpt-5.5', label: 'GPT-5.5', isDefault: true, supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'], defaultReasoningEffort: 'medium', serviceTiers: ['fast'] },
      { id: 'gpt-5.5-mini', label: 'GPT-5.5 mini', supportedReasoningEfforts: ['minimal', 'low', 'medium', 'high'], defaultReasoningEffort: 'medium' },
    ] as CodexListed[];
  if (p.kind === 'codex' && DEMO) ids.push(...codexListed.map((m) => m.id));
  if (p.kind === 'codex' && !DEMO) {
    const whos = person === undefined ? [codexLister()] : credentialSources(p, person);
    for (const who of whos) {
      if (who === undefined) continue;
      codexListed = await codexModelList(who, accountOf(p)).catch(() => []);
      if (codexListed.length) break;
    }
    ids.push(...codexListed.map((m) => m.id));
  }
  if (p.kind === 'antigravity' && ids.length) ids.splice(0, ids.length, ...ids.filter(isGoogleModel));
  const agentDefault = p.kind === 'acp' ? credentialSources(p, person).map((who) => learnedAll(who)[p.agent ?? '']?.defaultModel).find(Boolean) : undefined;
  const cliDefault = codexListed.find((m) => m.isDefault)?.id ?? agyList?.current ?? agentDefault;
  if (p.kind === 'antigravity' && cliDefault) ids.unshift('');
  const configured = ids.includes(p.models[0]) ? p.models[0] : undefined;
  const defaultId = p.kind === 'claude' ? 'opus' : p.kind === 'openrouter' ? openModel('best') : configured || cliDefault || ids[0];
  const agyLabel = (id: string) => agyList?.models.find((m) => m.id === id)?.label;
  const optionsOf = (id: string): OptionDescriptor[] | undefined => {
    if (p.kind === 'claude') return claudeOptions(id);
    if (p.kind === 'antigravity' && id === agyList?.current) return agyList.options;
    if (p.kind === 'acp') return DEMO ? demoAcpOptions(id) : credentialSources(p, person).map((who) => learnedOptions(learnedAll(who), p.agent ?? '', id)).find((o) => o?.length) ;
    const listed = codexListed.find((m) => id ? m.id === id : m.isDefault);
    return listed ? codexOptions(listed) : undefined;
  };
  if (defaultId && p.kind === 'openrouter' && !ids.includes(defaultId)) ids.unshift(defaultId);
  if (p.kind === 'codex' && codexListed.some(m => m.isDefault)) ids.unshift('');
  const models = [...new Set(ids)].map((id): Model => {
    const resolved = id || cliDefault || '';
    const listed = codexListed.find((m) => m.id === resolved);
    const options = optionsOf(resolved);
    const acpLabel = p.kind === 'acp' ? credentialSources(p, person).flatMap((who) => acpModelsOf(p, who)).find((m) => m.id === resolved)?.label : undefined;
    return { provider: p.id, id, ...(id === defaultId && id ? { isDefault: true } : {}), label: LABELS[resolved] ?? (p.kind === 'antigravity' ? agyLabel(resolved) : undefined) ?? acpLabel ?? listed?.label ?? displayName(resolved) ?? (p.kind === 'openrouter' ? resolved : short(resolved)), ...(options?.length ? { options } : {}) };
  });
  // A Codex list that did not answer is kept for 30 s only (MODELS_EMPTY_MS): with the usual 5 minutes, one slow start of
  // Codex left every picker with only "Default model" for that long.
  const emptyList = !DEMO && ((p.kind === 'codex' && !codexListed.length) || (p.kind === 'antigravity' && !models.length));
  modelCache.set(cacheKey, { at: emptyList ? Date.now() - (MODELS_CACHE_MS - MODELS_EMPTY_MS) : Date.now(), models });
  return models;
}

// ---- ACP agents (acpagents.ts, acpprobe.ts) ----

/** Demo (TASKDESK_DEMO=1): sample models and a thought_level option, so the picker shows ACP agents without installs. */
const DEMO_ACP: Record<string, { id: string; label: string }[]> = {
  kiro: [{ id: 'auto', label: 'Auto' }, { id: 'claude-sonnet-5.5', label: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5.5', label: 'Claude Haiku 5.5' }],
  cursor: [{ id: 'auto', label: 'Auto' }, { id: 'composer-3', label: 'Composer 3' }, { id: 'gpt-5.5', label: 'GPT-5.5' }],
  gemini: [{ id: 'gemini-4-pro', label: 'Gemini 4 Pro' }, { id: 'gemini-4-flash', label: 'Gemini 4 Flash' }],
  opencode: [{ id: 'opencode/big-pickle', label: 'Big Pickle' }, { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5' }],
};
function demoAcpOptions(model: string): OptionDescriptor[] {
  const levels = /flash|haiku|auto|pickle/.test(model) ? ['low', 'medium'] : ['low', 'medium', 'high', 'max'];
  const level: OptionDescriptor = {
    id: 'thought_level',
    label: 'Thinking', // i18n-ignore: the agent's own word
    type: 'select',
    role: 'reasoning',
    options: levels.map((l) => ({ id: l, label: l.charAt(0).toUpperCase() + l.slice(1), ...(l === 'medium' ? { isDefault: true } : {}) })),
  };
  const mode: OptionDescriptor = { id: 'mode', label: 'Mode', type: 'select', options: [{ id: 'code', label: 'Code', isDefault: true }, { id: 'architect', label: 'Architect' }] }; // i18n-ignore: the agent's own words
  return [level, mode];
}
/** The models the person's sessions of an agent reported (demo: the samples). */
function acpModelsOf(p: Provider, person: string | null | undefined): { id: string; label: string }[] {
  if (DEMO) return DEMO_ACP[p.agent ?? ''] ?? DEMO_ACP.kiro;
  return learnedAll(person)[p.agent ?? '']?.models ?? [];
}
/** Drops a provider's cached model lists (every person's for an ACP agent, Codex or Antigravity). */
export const dropModels = (id: string) => {
  for (const k of modelCache.keys()) if (k === id || k.startsWith(`${id}\0`)) modelCache.delete(k);
};

export function refreshSignInModels(p: Provider, person?: string | null) {
  invalidateProviderStatus(p.id);
  modelCache.delete(scopedModelKey(p, person));
  agyCatalogs.delete(scopedModelKey(p, person));
  tierCache.delete(`${person ?? ''}\0${p.id}`);
}

/** An ACP provider's status: installed, signed in (its own check, else one short session), its models.
 *  The check runs as the credential's source. A shared grant is enough to start that check: the member does not
 *  need their own login, and a missing login must not leave the page at "Not checked yet". */
async function acpStatus(p: Provider, spec: AcpAgentSpec, base0: Omit<ProviderStatus, 'ready' | 'status'>, person: string | null | undefined): Promise<ProviderStatus> {
  // A plan sign-in (Grok Build with SuperGrok or X Premium), signed in or not, shows as an account row like a Claude,
  // Codex or Antigravity account: its plan, usage and cap (fallback.ts isSubscription). An API key keeps its card.
  const base = { ...base0, ...(spec.plan && !agentKeyEnv(p, person) ? { subscription: true } : {}) };
  if (!acpBin(spec)) return { ...base, ready: false, status: notInstalled(spec) };
  const loginCommand = acpLoginCommand(spec);
  // The probe may have learned the agent's own sign-in methods (`initialize.authMethods`).
  const loginMethods = loginMethodsOf(p, place(), { acp: loginCommand, acpStart: acpStart(spec), acpAuth: authMethodsOf(spec.id, person) });
  const creds = loginCredentials(p, person);
  // No grant: a shared server starts the agent only once this person uses it. A grant: check that sign-in.
  if (!creds.length && !mayProbe(spec, person)) return { ...base, loginMethods, ready: false, status: `Not checked yet: sign in to ${spec.label} first`, ...(loginCommand ? { loginCommand } : {}) };
  const checked = await firstWorking(creds, person, async (source) => {
    const r = await probe(spec, source, undefined, agentKeyEnv(p, source));
    const usage = r.plan?.usage ?? [];
    return { ok: r.ok, usage, signedOut: r.signedOut, error: r.error, models: r.models, tier: r.plan?.tier };
  });
  dropModels(p.id);
  const mark = checked.source ? { limitOn: checked.source, ...(checked.hits.length ? { limitHits: checked.hits } : {}) } : {};
  const from = checked.shared && checked.source ? { sharedFrom: checked.source } : {};
  if (checked.result.ok) {
    const models = checked.result.models.length ? ` · ${checked.result.models.length} model${checked.result.models.length === 1 ? '' : 's'}` : '';
    const usage = checked.result.usage ?? [];
    return { ...base, ...from, ...mark, loginMethods, ready: true, status: `Signed in${checked.result.tier ? ` · ${checked.result.tier}` : ''}${models}`, ...(loginCommand ? { loginCommand } : {}), ...(usage.length ? { usage } : {}), ...(checked.result.tier ? { plan: checked.result.tier } : {}) };
  }
  const r = checked.result;
  return { ...base, ...mark, loginMethods, ready: false, status: r.signedOut ? `Not signed in: ${spec.hint}` : `${spec.label} does not start: ${r.error ?? 'no answer'}`, ...(loginCommand ? { loginCommand } : {}) };
}

export async function allModels(person?: string | null): Promise<Model[]> {
  const lists = await Promise.all(shownProviders().map((p) => providerModels(p, person)));
  return lists.flat();
}

/** The docs of each kind (the wizard's "Open docs"); an ACP agent has its own (acpagents.ts `docs`). */
const KIND_DOCS: Partial<Record<Kind, string>> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  antigravity: 'https://antigravity.google/docs/cli/tutorial/',
  openrouter: 'https://openrouter.ai/docs/quickstart',
  ollama: 'https://docs.ollama.com/integrations/claude-code',
  lmstudio: 'https://lmstudio.ai/docs/developer',
};

const place = () => ({ server: isServer(), shared: perPerson(), agentKeys: perPerson() && wrapperHasAgentKeys() });
const shq = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** An ACP agent's start (for an ACP terminal sign-in method: the agent's command plus the method's args). */
function acpStart(spec: AcpAgentSpec): string | null {
  const bin = perPerson() ? spec.system : acpBin(spec);
  return bin ? [shq(bin), ...spec.args.map(shq)].join(' ') : null;
}
/** The sign-in commands of a provider here (loginmethods.ts gets them resolved). */
function commandsOf(p: Provider, spec: AcpAgentSpec | undefined, person: string | null | undefined): MethodCommands {
  // The demo shows every method (its sign-in runs nothing real, routes/accounts.ts).
  if (DEMO && p.kind !== 'claude') return { codex: '"codex"', agy: "agy -p '/login'", ...(spec ? { acp: [spec.bin, ...spec.login].join(' '), acpStart: [spec.bin, ...spec.args].join(' ') } : {}) };
  if (p.kind === 'claude' && !isServer()) {
    const claude: MethodCommands['claude'] = {};
    for (const m of ['subscription', 'console', 'sso'] as const) {
      try {
        claude[m] = accountLoginCommand('', m);
      } catch {
        // Claude Code not installed yet: no command (the wizard says so and links the docs).
      }
    }
    return { claude };
  }
  if (p.kind === 'codex') {
    const bin = codexCli();
    return { codex: bin ? `${codexLoginPrefix(accountOf(p))}"${bin}"` : null };
  }
  if (p.kind === 'antigravity') {
    const bin = agyBin();
    return { agy: bin ? `${agyLoginPrefix(p)}"${perPerson() ? AGY_SYSTEM : bin}" ${agyLoginArgs.map((a) => `'${a}'`).join(' ')}` : null };
  }
  if (spec) return { acp: acpLoginCommand(spec) ?? null, acpStart: acpStart(spec), acpAuth: authMethodsOf(spec.id, person) };
  return {};
}

/** A provider's sign-in commands here, from its static methods (nothing run, nothing probed): a card watch matches a
 *  card's command against them (cardwatch.ts). */
export function loginCommandsOf(p: Provider, person: string | null | undefined): string[] {
  const spec = p.kind === 'acp' ? agentSpec(p.agent) : undefined;
  try {
    return loginMethodsOf(p, place(), commandsOf(p, spec, person)).flatMap((m) => (m.command ? [m.command] : []));
  } catch {
    return [];
  }
}

/**
 * Whether a provider is signed in for this person, for a card watch (cardwatch.ts): from what Taskdesk keeps only, no
 * key value read, no network, no agent run, and never through another member's grant. null: cannot tell (a ChatGPT or
 * Google sign-in of Codex, Antigravity, an ACP agent, a local server): such a card needs the agent's own `watch`.
 */
export function signedInQuiet(p: Provider, person: string | null): boolean | null {
  if (p.kind === 'claude') return claudeSignedInQuiet(person);
  const own = (name: string) => !!findSecret(pw(person), name);
  // Signs in with an account of its own; its key is only one way in: a key there says yes, none says nothing.
  if (p.kind === 'codex' || p.kind === 'antigravity' || p.kind === 'acp') return p.key && own(p.key) ? true : null;
  if (!needsKey(p) || !p.key) return null;
  return own(p.key);
}

/** Deduplicates concurrent live status checks for the same provider and person (e.g. several tasks hitting a limit at once). */
const statusInFlight = new Map<string, Promise<ProviderStatus>>();
/** Short TTL cache for live provider status checks (harmonized with Claude accounts: prevents spawning 20+ CLIs on every page open). */
export const STATUS_CACHE_MS = 60_000;
/** Keep last known usage windows briefly when a live probe succeeds (ready: true) but its optional usage sub-command times out. */
export const USAGE_FALLBACK_MS = 15 * 60_000;
const statusCache = new Map<string, { at: number; status: ProviderStatus }>();
const lastGoodUsage = new Map<string, { at: number; usage: UsageWindow[] }>();

/** Drop cached provider status (and in-flight dedup) after any mutation (sign-in, key, sharing, cap, edit, remove). */
export function invalidateProviderStatus(id?: string): void {
  if (!id) {
    statusCache.clear();
    statusInFlight.clear();
    lastGoodUsage.clear();
    return;
  }
  const prefix = `${id}\0`;
  for (const k of statusCache.keys()) if (k.startsWith(prefix)) statusCache.delete(k);
  for (const k of statusInFlight.keys()) if (k.startsWith(prefix)) statusInFlight.delete(k);
  for (const k of lastGoodUsage.keys()) if (k.startsWith(prefix)) lastGoodUsage.delete(k);
}

/** Pure helper: fall back to recent non-expired usage windows when a live probe succeeded but returned no usage (e.g. CLI timeout). */
export function fallbackUsage(
  live: UsageWindow[] | undefined,
  cached: { at: number; usage: UsageWindow[] } | undefined,
  now = Date.now(),
): UsageWindow[] | undefined {
  if (live?.length) return live;
  if (!cached || now - cached.at > USAGE_FALLBACK_MS) return live;
  const fresh = cached.usage.filter((w) => w.resetsAt === null || w.resetsAt > now);
  return fresh.length ? fresh : live;
}

/** Run async work with bounded concurrency so probing many providers does not starve short CLI timeouts. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return out;
}

const CACHEABLE_KINDS: ReadonlySet<Kind> = new Set(['antigravity', 'codex', 'openrouter', 'acp']);

/** Whether the provider can run now, in one line for the switch dialog. Pass `{ cached: true }` on UI read endpoints to reuse a recent ready result for `STATUS_CACHE_MS`. */
export function providerStatus(p: Provider, person?: string | null, opts?: { cached?: boolean; refresh?: boolean }): Promise<ProviderStatus> {
  const key = `${p.id}\0${p.kind}\0${person ?? ''}`;
  const refresh = opts?.refresh === true;
  const useCache = opts?.cached === true && !refresh && CACHEABLE_KINDS.has(p.kind);
  const cacheable = CACHEABLE_KINDS.has(p.kind);
  if (useCache) {
    const cached = statusCache.get(key);
    if (cached && Date.now() - cached.at < STATUS_CACHE_MS) {
      const cap = takesCap(p) ? getSettings(cached.status.sharedFrom ?? person).providerCaps?.[p.id] : cached.status.cap;
      return Promise.resolve({ ...cached.status, ...(takesCap(p) ? { cap } : {}) });
    }
  }
  const pending = statusInFlight.get(key);
  if (pending && !refresh) return pending;
  const run = computeProviderStatus(p, person).then((raw) => {
    const now = Date.now();
    // A mutation or a newer refresh may have superseded this run while it probed: its result goes back to its own
    // caller, but never overwrites or repopulates the caches of the current configuration.
    const current = statusInFlight.get(key) === run;
    const usageKey = `${p.id}\0${raw.limitOn ?? raw.sharedFrom ?? person ?? ''}`;
    let status = raw;
    if (raw.ready && current) {
      if (raw.usage?.length) {
        lastGoodUsage.set(usageKey, { at: now, usage: raw.usage });
        status = { ...raw, checkedAt: now };
      } else if (cacheable) {
        const previous = lastGoodUsage.get(usageKey);
        const kept = fallbackUsage(raw.usage, previous, now);
        if (previous && kept?.length) status = { ...raw, usage: kept, checkedAt: previous.at };
      }
    }
    const finalStatus = takesCap(p)
      ? { ...status, cap: getSettings(status.sharedFrom ?? person).providerCaps?.[p.id], checkedAt: status.checkedAt ?? now }
      : status;
    // Only cache ready results: a transient failure or sign-out must allow immediate retry and sign-in polling.
    if (current) {
      if (cacheable && finalStatus.ready) statusCache.set(key, { at: now, status: finalStatus });
      else statusCache.delete(key);
    }
    return finalStatus;
  }).finally(() => {
    if (statusInFlight.get(key) === run) statusInFlight.delete(key);
  });
  statusInFlight.set(key, run);
  return run;
}

async function computeProviderStatus(p: Provider, person?: string | null): Promise<ProviderStatus> {
  const info = KINDS[p.kind];
  const engine = engineOf(p);
  const signIn = p.kind === 'acp' ? agentSpec(p.agent)?.label : info.signIn;
  const spec = p.kind === 'acp' ? agentSpec(p.agent) : undefined;
  const docs = spec?.docs ?? KIND_DOCS[p.kind];
  const base = { ...p, engine, caps: ENGINES[engine], editableUrl: !info.fixedUrl, loginMethods: loginMethodsOf(p, place(), commandsOf(p, spec, person)), ...(docs ? { docs } : {}), ...(signIn ? { signIn } : {}), ...(p.key && KEY_NAME.test(p.key) ? { keyCommand: keyCommand(p.key) } : {}) };
  if (demoPending(p.id)) return { ...base, ready: false, status: p.kind === 'ollama' || p.kind === 'lmstudio' ? `Not running at ${p.baseUrl ?? info.baseUrl ?? ''}` : p.key && !base.loginMethods.some((m) => m.kind !== 'key') ? `Key missing: ${p.key}` : 'Not signed in' };
  if (DEMO && p.kind === 'acp') return { ...base, ready: true, status: `Signed in · ${acpModelsOf(p, person).length} models` };
  if (DEMO && p.kind !== 'claude') {
    const h = 3_600_000;
    const usage: UsageWindow[] | undefined =
      p.kind === 'antigravity'
        ? [
            { group: 'Gemini', window: '5h', pct: 34, resetsAt: Date.now() + 3 * h },
            { group: 'Gemini', window: 'week', pct: 12, resetsAt: Date.now() + 120 * h },
            { group: 'Claude and GPT', window: '5h', pct: 100, resetsAt: Date.now() + 2 * h },
            { group: 'Claude and GPT', window: 'week', pct: 50, resetsAt: Date.now() + 140 * h },
          ]
        : p.kind === 'codex'
          ? [
              { group: 'Codex', window: '5h', pct: 100, resetsAt: Date.now() + 95 * 60_000 },
              { group: 'Codex', window: 'week', pct: 41, resetsAt: Date.now() + 96 * h },
            ]
          : undefined;
    return { ...base, ready: true, status: p.kind === 'codex' ? 'Signed in with ChatGPT' : p.kind === 'antigravity' ? 'Signed in · Gemini 4 Neon' : p.kind === 'ollama' ? 'Running · 3 local models' : p.kind === 'lmstudio' ? 'Server on · 2 local models' : 'Key in Keychain · $18.40 credits left', ...(usage ? { usage } : {}) };
  }
  // Taskdesk works without a Claude account too (modelready.ts): then Claude is not ready, the other providers are.
  if (p.kind === 'claude') return claudeConfigured(person ?? null) ? { ...base, ready: true, email: (perPerson() ? claudeAccountOf({ person: person ?? null, actor: { kind: 'system' } }) : activeAccount())?.email, status: 'Claude account' } : { ...base, ready: false, status: caps.keychain ? 'Not signed in: run claude in a terminal and sign in, or add an account (⇧A)' : 'No Claude account: add one with Add (⇧A)' };
  const openRouterOf = async (key: string, sharedFrom?: string): Promise<ProviderStatus> => {
    const j = (await getJson('https://openrouter.ai/api/v1/key', { Authorization: `Bearer ${key}` })) as { data?: { limit?: number | null; limit_remaining?: number | null; limit_reset?: string | null; usage?: number } };
    const left = j.data?.limit_remaining;
    const usage = parseOpenRouterUsage(j.data);
    if (!sharedFrom && p.key) noteSecretCheck(perPerson() ? person ?? '' : '', p.key, 'taskdesk', { ok: true, detail: 'OpenRouter accepted it' });
    return {
      ...base,
      ...(sharedFrom ? { sharedFrom, limitOn: sharedFrom } : {}),
      ready: true,
      status: typeof left === 'number' ? `Key works · $${left.toFixed(2)} left` : typeof j.data?.usage === 'number' ? `Key works · $${j.data.usage.toFixed(2)} used` : 'Key works',
      ...(usage.length ? { usage } : {}),
    };
  };
  let { key, sharedFrom: keySharedFrom } = readSharedKeyFor(p, person);
  if (p.kind === 'openrouter') {
    if (!key) return { ...base, ready: false, status: `Key missing: ${p.key}` };
    try {
      return await openRouterOf(key, keySharedFrom);
    } catch (e) {
      // Refused (401/403): the key's check on Settings › Passwords and keys › Keys says so too; a network error says nothing about it.
      const msg = (e as Error).message;
      const refused = /\b40[13]\b/.test(msg);
      if (!keySharedFrom && p.key && refused) noteSecretCheck(perPerson() ? person ?? '' : '', p.key, 'taskdesk', { ok: false, detail: `OpenRouter refused it (${msg})` });
      // A refused own key must not hide a shared grant's key. The check above makes the next read skip it.
      if (!keySharedFrom && refused) {
        const again = readSharedKeyFor(p, person);
        if (again.key && again.sharedFrom) {
          try {
            return await openRouterOf(again.key, again.sharedFrom);
          } catch (e2) {
            return { ...base, ready: false, status: `Key does not work (${(e2 as Error).message})` };
          }
        }
      }
      return { ...base, ready: false, status: `Key does not work (${msg})` };
    }
  }
  if (p.kind === 'codex') {
    const bin = codexCli();
    if (!bin) return { ...base, ready: false, status: perPerson() ? 'Codex is not installed on this server (scripts/install-codex.sh)' : 'Codex is not installed (pnpm install in the Taskdesk folder)' };
    // A server has no browser for the localhost callback: the device code flow (a code to type on any device). On a
    // shared server the terminal runs as the person, so the sign-in lands in their own ~/.codex.
    // Another account (accountOf): its own folder, here CODEX_HOME before the command; on a shared server the wrapper
    // sets it for the terminal (POST /api/providers/:id/login passes the account).
    const account = accountOf(p);
    const login = `${codexLoginPrefix(account)}${isServer() ? `"${bin}" login --device-auth` : `"${bin}" login`}`;
    if (key) return { ...base, ...(keySharedFrom ? { sharedFrom: keySharedFrom, limitOn: keySharedFrom } : {}), ready: true, status: `OpenAI API key (${p.key})`, loginCommand: login };
    const problem = accountProblem(p);
    if (problem) return { ...base, ready: false, status: problem };
    const checked = await firstWorking(loginCredentials(p, person), person, async (source) => {
      const r = await cliRun('codex', bin, ['login', 'status'], source, 15_000, undefined, account);
      const signedIn = r.ok && !/not logged in/i.test(r.out);
      if (!signedIn) return { ok: false as const, usage: [] as UsageWindow[], out: r.out, verified: false };
      const usage = await readCodexUsage(bin, source, 6_000, account);
      return { ok: true as const, usage: usage ?? [], out: r.out, verified: usage != null };
    });
    if (checked.result.ok && (checked.source || !perPerson())) {
      const identity = await codexRpc(bin, checked.source, 'account/read', 6_000, account);
      const email = providerEmail((identity as { account?: { email?: unknown } } | null)?.account?.email);
      const plan = chatgptPlanName(codexPlans.get(planKey(checked.source, account))?.plan);
      const from = checked.shared && checked.source ? { sharedFrom: checked.source } : {};
      const mark = checked.source ? { limitOn: checked.source, ...(checked.hits.length ? { limitHits: checked.hits } : {}) } : {};
      const usage = checked.result.usage;
      return { ...base, ...from, ...mark, email, ...(plan ? { plan } : {}), ready: true, status: checked.result.out.split('\n')[0], loginCommand: login, ...(checked.result.verified ? { codexSessionVerified: true } : {}), ...(usage.length ? { usage } : {}) };
    }
    return { ...base, ready: false, status: 'Not signed in: sign in with ChatGPT, or enter an API key', loginCommand: login };
  }
  if (p.kind === 'acp') {
    const spec = agentSpec(p.agent);
    if (!spec) return { ...base, ready: false, status: 'Unknown agent' };
    return acpStatus(p, spec, base, person);
  }
  if (p.kind === 'antigravity') {
    const bin = agyBin();
    // Multiplayer: the sign-in is the person's own (their ~/.gemini): the terminal and the check run as them.
    const login = `${agyLoginPrefix(p)}"${perPerson() ? AGY_SYSTEM : bin}" ${agyLoginArgs.map((a) => `'${a}'`).join(' ')}`;
    if (!bin) return { ...base, ready: false, status: 'Antigravity is not installed (scripts/install-agy.sh)' };
    const problem = accountProblem(p);
    if (problem) return { ...base, ready: false, status: problem };
    // The plan's limits: agy's own read-only /usage (no model call, about a second). Another account: its own folder.
    const account = accountOf(p);
    // Each grant is checked as its source. A viewer with no grant of their own is not probed first, so a stub
    // token cannot delay or replace the shared sign-in.
    const checked = await firstWorking(loginCredentials(p, person), person, async (source) => {
      const probed = await probeAntigravity((args) => agyRun(args, source, 30_000, agentKeyEnv(p, source), account));
      return probed.ok ? { ok: true as const, usage: probed.usage } : { ok: false as const, usage: [] as UsageWindow[], out: probed.out };
    });
    if (checked.result.ok && (checked.source || !perPerson())) {
      const from = checked.shared && checked.source ? { sharedFrom: checked.source } : {};
      const mark = checked.source ? { limitOn: checked.source, ...(checked.hits.length ? { limitHits: checked.hits } : {}) } : {};
      const email = key ? undefined : await googleAccountEmail(checked.source, account);
      const plan = agentKeyEnv(p, checked.source) ? undefined : googlePlanCached(checked.source, account);
      return { ...base, ...from, ...mark, email, ...(plan ? { plan } : {}), ready: true, status: 'Signed in with Google', loginCommand: login, ...(checked.result.usage.length ? { usage: checked.result.usage } : {}) };
    }
    refreshSignInModels(p, person);
    const out = checked.result.ok ? '' : checked.result.out;
    return { ...base, ready: false, status: antigravityErrorStatus(out), loginCommand: login };
  }
  // Local servers and custom endpoints: is the server up? A local server also needs a model: without one no task can start.
  const url = p.baseUrl ?? info.baseUrl ?? '';
  try {
    // A local server's list must be the live one, not the picker's cached list with the favourites.
    if (p.kind === 'ollama' || p.kind === 'lmstudio') modelCache.delete(p.id);
    const models = (await providerModels({ ...p, models: [] })).length;
    if (p.kind === 'ollama') await getJson(`${url}/api/version`);
    else if (p.kind === 'lmstudio') await getJson(`${url}/v1/models`);
    if (p.kind === 'anthropic') return { ...base, ...(keySharedFrom ? { sharedFrom: keySharedFrom, limitOn: keySharedFrom } : {}), ready: !p.key || !!key, status: p.key && !key ? `Key missing: ${p.key}` : url };
    if (!models) return { ...base, ready: false, status: `Running, but no model yet: add one in ${info.label}` };
    return { ...base, ready: true, status: `Running · ${models} model${models === 1 ? '' : 's'}` };
  } catch {
    return { ...base, ready: false, status: p.kind === 'anthropic' ? url : `Not running at ${url}` };
  } finally {
    // The list above was without the favourite models: it must not stay in the cache for the model picker (also on failure).
    modelCache.delete(p.id);
  }
}

/** A model's name alone: "Opus 5.5", "Kimi K3.1 Pro" (OpenRouter's own name, modelnames.ts), else the id's short form. */
export const modelName = (model: string) => LABELS[model] ?? displayName(model) ?? (model ? short(model) : 'Default model');
export const label = (p: Provider, model: string) => `${modelName(model)}${p.kind === 'claude' ? '' : ` · ${p.name}`}`;

// ---- The add-provider wizard's list (web/ProviderWizard.tsx) ----

/** Where install-server.sh keeps the deploy checkout (the admin's install commands name it). */
const DEPLOY = '/opt/taskdesk-deploy';
export type CatalogEntry = {
  kind: Kind;
  /** Kind `acp`: the agent. */
  agent?: string;
  label: string;
  hint: string;
  vendor?: string;
  docs?: string;
  /** Its CLI is on this machine (agents, Codex, Antigravity); missing = nothing to install. */
  installed?: boolean;
  /** Not installed: the exact command an admin runs on a server (the pinned install scripts); a computer: none. */
  install?: string;
  /** Several of it make sense (two OpenRouter keys, two endpoints); one sign-in per person otherwise. */
  multi: boolean;
  /** Several of it are separate sign-ins (accounts), each with its own limits: Codex, Antigravity. */
  account?: boolean;
};
/** The agents deploy/acp-agents.json pins with a release day (install-acp-agent.sh installs only these). */
function pinnedAgents(): Set<string> {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'deploy/acp-agents.json'), 'utf8')) as { agents?: Record<string, { published?: string | null }> };
    return new Set(Object.entries(j.agents ?? {}).filter(([, v]) => !!v?.published).map(([k]) => k));
  } catch {
    return new Set();
  }
}
export type CatalogExisting = Pick<Provider, 'id' | 'kind' | 'name' | 'agent'>;

/** The providers already added, without endpoints, keys or key names and without any status check: GET /api/providers/catalog's `existing` and GET /api/providers?fast=1. */
export const catalogExisting = (providers: Provider[] = listProviders()): CatalogExisting[] =>
  providers.map((p) => ({ id: p.id, kind: p.kind, name: p.name, ...(p.agent ? { agent: p.agent } : {}) }));

/** Every kind and every known ACP agent, with what the wizard needs to offer it. Admin-only parts: `install`. */
export function providerCatalog(): CatalogEntry[] {
  const server = isServer();
  // The demo shows both: most agents installed, two not (the admin's install command).
  const demoMissing = new Set(['muse-code', 'goose']);
  const kinds: CatalogEntry[] = (['claude', 'codex', 'antigravity', 'openrouter', 'ollama', 'lmstudio', 'anthropic'] as Kind[]).map((kind) => {
    const info = KINDS[kind];
    // Claude Code: on a shared server the one every new person runs (scripts/install-claude.sh); elsewhere the
    // welcome tour installs it, so no admin command there.
    const installed = kind === 'codex' ? DEMO || !!codexCli() : kind === 'antigravity' ? DEMO || !!agyBin() : kind === 'claude' && perPerson() ? DEMO || claudeSystemInstalled() : undefined;
    const script = kind === 'codex' ? 'install-codex.sh' : kind === 'antigravity' ? 'install-agy.sh' : kind === 'claude' ? 'install-claude.sh' : null;
    return {
      kind,
      label: info.label,
      hint: info.hint,
      ...(KIND_DOCS[kind] ? { docs: KIND_DOCS[kind] } : {}),
      ...(installed !== undefined ? { installed } : {}),
      ...(installed === false && server && script ? { install: `sudo ${DEPLOY}/scripts/${script}` } : {}),
      // Codex keeps each account in its own CODEX_HOME; Antigravity's extra accounts need a shared server (its wrapper
      // mounts the account's folder over ~/.gemini), see accountProblem.
      multi: kind === 'openrouter' || kind === 'anthropic' || kind === 'ollama' || kind === 'lmstudio' || kind === 'codex' || (kind === 'antigravity' && (DEMO || perPerson())),
      ...(kind === 'codex' || kind === 'antigravity' ? { account: true } : {}),
    };
  });
  const pins = pinnedAgents();
  const agents: CatalogEntry[] = AGENTS.map((a) => {
    const installed = DEMO ? !demoMissing.has(a.id) : !!acpBin(a);
    // Only an agent with a pin that has its release day (out 3 days) installs: install-acp-agent.sh refuses the rest.
    return { kind: 'acp' as const, agent: a.id, label: a.label, hint: a.hint, vendor: a.vendor, ...(a.docs ? { docs: a.docs } : {}), installed, ...(!installed && server && pins.has(a.id) ? { install: `sudo ${DEPLOY}/scripts/install-acp-agent.sh ${a.id}` } : {}), multi: false };
  });
  return [...kinds, ...agents];
}
