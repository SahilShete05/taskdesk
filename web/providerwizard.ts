// The add-provider wizard's rules (ProviderWizard.tsx), pure and tested: which providers the first step shows (the main
// kinds, the ACP agents behind "Show more", a search over all), the steps each one has (Provider → Name → Settings →
// Sign in; Claude skips to its sign-in, kinds without settings skip Settings), the settings schema per kind, the
// body the add call sends, and which sign-in methods a client can use. The flow follows T3 Code's
// AddProviderInstanceDialog (MIT, github.com/pingdotgg/t3code); the look is Taskdesk's.
import { rankBy, terms } from './search.ts';
import type { CatalogEntry, LoginMethod, ProviderKind, ProviderStatus } from './api.ts';

export type WizardStep = 'provider' | 'identity' | 'config' | 'signin';
/** Words in the step list (translated where shown). */
export const STEP_LABEL: Record<WizardStep, string> = {
  provider: 'Provider', // i18n-ignore: tr() at render
  identity: 'Account email', // i18n-ignore: tr() at render
  config: 'Settings', // i18n-ignore: tr() at render
  signin: 'Sign in', // i18n-ignore: tr() at render
};

/** The first screen's main providers, in this order; every ACP agent is behind "Show more". */
export const MAIN_KINDS: ProviderKind[] = ['claude', 'codex', 'antigravity', 'openrouter', 'ollama', 'lmstudio', 'anthropic'];

export const entryKey = (e: Pick<CatalogEntry, 'kind' | 'agent'>) => (e.kind === 'acp' ? `acp:${e.agent ?? ''}` : e.kind);

/** What the first step lists: a search looks through every entry (label, hint, vendor, id); without one the main kinds,
 *  plus the agents once "Show more" is on. Order: the catalog's (main kinds first, then the agents). */
export function visibleEntries(entries: CatalogEntry[], o: { more: boolean; query: string }): CatalogEntry[] {
  if (terms(o.query).length) return rankBy(entries, o.query, (e) => [e.label, e.hint, e.vendor, e.agent ?? e.kind]);
  return entries.filter((e) => o.more || MAIN_KINDS.includes(e.kind));
}

/** How many entries "Show more" adds. */
export const moreCount = (entries: CatalogEntry[]) => entries.filter((e) => !MAIN_KINDS.includes(e.kind)).length;

// ---- Settings per kind ----

export type FieldType = 'url' | 'keyName' | 'list' | 'select';
export type Field = {
  id: 'baseUrl' | 'key' | 'auth' | 'models';
  label: string;
  type: FieldType;
  placeholder?: string;
  /** May stay empty. */
  optional?: boolean;
  /** The value it starts with. */
  initial?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Shown only when another field has this value. */
  showIf?: { field: Field['id']; value: string };
};

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/.*)?$/;
const HTTPS = /^https:\/\/[^\s/]+(\/\S*)?$/;
const KEY_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;

/** The settings each kind has beyond its name (server/providers.ts `checked` holds the same rules). */
export function fieldsOf(kind: ProviderKind): Field[] {
  const models = (placeholder: string, local = false): Field => ({
    id: 'models',
    label: 'Favourite models', // i18n-ignore: tr() at render
    type: 'list',
    optional: true,
    placeholder,
    hint: local ? 'Installed models show by themselves.' : 'You can also type any id in the model picker.', // i18n-ignore: tr() at render
  });
  if (kind === 'openrouter') return [models('qwen/qwen3-coder moonshotai/kimi-k2')]; // i18n-ignore: ids
  if (kind === 'ollama') return [{ id: 'baseUrl', label: 'Address', type: 'url', initial: 'http://127.0.0.1:11434', placeholder: 'http://127.0.0.1:11434' }, models('qwen3:8b', true)]; // i18n-ignore: tr() at render
  if (kind === 'lmstudio') return [{ id: 'baseUrl', label: 'Address', type: 'url', initial: 'http://127.0.0.1:1234', placeholder: 'http://127.0.0.1:1234' }, models('qwen/qwen3-8b', true)]; // i18n-ignore: tr() at render
  if (kind === 'anthropic')
    return [
      { id: 'baseUrl', label: 'Address', type: 'url', placeholder: 'https://…', hint: 'An Anthropic-compatible API: a LiteLLM proxy, a gateway, the Anthropic API.' }, // i18n-ignore: tr() at render
      // i18n-ignore: tr() at render
      { id: 'auth', label: 'Key', type: 'select', initial: 'key', options: [{ value: 'key', label: 'API key' }, { value: 'none', label: 'No key (keyless server)' }] },
      { id: 'key', label: 'Key name', type: 'keyName', optional: true, placeholder: 'MY_GATEWAY_KEY', hint: 'Empty: a name from the address.', showIf: { field: 'auth', value: 'key' } }, // i18n-ignore: tr() at render
      models('model-id'), // i18n-ignore: id
    ];
  return [];
}

export type Values = Partial<Record<Field['id'], string>>;
export const initialValues = (kind: ProviderKind): Values => Object.fromEntries(fieldsOf(kind).filter((f) => f.initial !== undefined).map((f) => [f.id, f.initial!]));
export const fieldShown = (f: Field, v: Values) => !f.showIf || (v[f.showIf.field] ?? '') === f.showIf.value;

/** What is wrong with a field's value, in words (translated where shown); null when fine. */
export function fieldProblem(kind: ProviderKind, f: Field, v: Values): string | null {
  if (!fieldShown(f, v)) return null;
  const val = (v[f.id] ?? '').trim();
  if (!val) return f.optional ? null : f.type === 'url' ? 'Give the address.' : 'Fill this in.'; // i18n-ignore: tr() at render
  if (f.type === 'url') {
    if ((kind === 'ollama' || kind === 'lmstudio') && !LOCAL.test(val)) return 'Local models need an address on this computer (http://127.0.0.1:port).'; // i18n-ignore: tr() at render
    if (!HTTPS.test(val) && !LOCAL.test(val)) return 'Give the address: https://… (or http://127.0.0.1:port for a proxy on this computer).'; // i18n-ignore: tr() at render
  }
  if (f.type === 'keyName' && !KEY_NAME.test(val)) return 'A key name is upper case: letters, digits and _.'; // i18n-ignore: tr() at render
  return null;
}
export const configProblems = (kind: ProviderKind, v: Values) => fieldsOf(kind).map((f) => fieldProblem(kind, f, v)).filter((p): p is string => !!p);

/** The steps of an entry. Claude adds an account (its own sign-in), no name or settings. */
export function stepsOf(e: Pick<CatalogEntry, 'kind'>): WizardStep[] {
  if (e.kind === 'claude') return ['provider', 'signin'];
  return ['provider', fieldsOf(e.kind).length ? 'config' : 'identity', 'signin'];
}
export function nextStep(e: Pick<CatalogEntry, 'kind'>, at: WizardStep): WizardStep | null {
  const s = stepsOf(e);
  return s[s.indexOf(at) + 1] ?? null;
}
export function prevStep(e: Pick<CatalogEntry, 'kind'>, at: WizardStep): WizardStep | null {
  const s = stepsOf(e);
  const i = s.indexOf(at);
  return i > 0 ? s[i - 1] : null;
}

/** What Back does from the current step. Going back from Sign in on an unfinished provider created in this wizard
 *  removes the draft when the user can edit providers, so editing the name or picking another provider never leaves
 *  an orphan or creates a duplicate. */
export function backAction(o: {
  step: WizardStep;
  entry: CatalogEntry | null;
  providers: Pick<ProviderStatus, 'id' | 'kind' | 'agent'>[];
  created: Pick<ProviderStatus, 'id'> | null;
  prov: Pick<ProviderStatus, 'id' | 'ready'> | null;
  canEdit: boolean;
}): { step: WizardStep | 'close'; removeId?: string } {
  if (o.step === 'provider' || !o.entry) return { step: 'close' };
  if (o.step === 'signin') {
    if (o.created && !o.prov?.ready) {
      if (o.canEdit) return { step: prevStep(o.entry, o.step) ?? 'provider', removeId: o.created.id };
      return { step: 'provider' };
    }
    if (o.prov && reuses(o.entry, o.providers)) return { step: 'provider' };
  }
  return { step: prevStep(o.entry, o.step) ?? 'provider' };
}

/** Merges an updated or newly added provider into a list by id without duplicates. */
export function mergeProvider<P extends { id: string }>(list: P[], updated: P): P[] {
  const i = list.findIndex((x) => x.id === updated.id);
  return i >= 0 ? list.map((x, j) => (j === i ? updated : x)) : [...list, updated];
}

/** The providers already added for this entry. */
export const existingOf = <P extends Pick<ProviderStatus, 'id' | 'kind' | 'agent'>>(e: Pick<CatalogEntry, 'kind' | 'agent'>, providers: P[]): P[] =>
  providers.filter((p) => p.kind === e.kind && (e.kind !== 'acp' || p.agent === e.agent) && p.id !== 'claude');

/** An entry of one-per-person sign-in (Codex, Antigravity, an agent) that is there already: the wizard signs in to it
 *  instead of adding a second one. Several of a kind (two OpenRouter keys, two endpoints) are fine. */
export const reuses = (e: CatalogEntry, providers: Pick<ProviderStatus, 'id' | 'kind' | 'agent'>[]) => !e.multi && e.kind !== 'claude' && existingOf(e, providers).length > 0;

/** The add call's body. */
export function addBody(e: CatalogEntry, email: string, v: Values): { kind: ProviderKind; agent?: string; email?: string; baseUrl?: string; key?: string; keyless?: boolean; models?: string[] } {
  const fields = fieldsOf(e.kind);
  const has = (id: Field['id']) => fields.some((f) => f.id === id && fieldShown(f, v));
  const models = has('models') ? (v.models ?? '').split(/[\s,]+/).filter(Boolean) : [];
  return {
    kind: e.kind,
    ...(e.agent ? { agent: e.agent } : {}),
    ...(email.trim() ? { email: email.trim() } : {}),
    ...(has('baseUrl') ? { baseUrl: (v.baseUrl ?? '').trim() } : {}),
    ...(e.kind === 'anthropic' ? (v.auth === 'none' ? { keyless: true } : { key: (v.key ?? '').trim() || undefined }) : {}),
    ...(models.length ? { models } : {}),
  };
}

/** The update call's body when a provider created in this wizard session is edited after going back. */
export function updateBody(e: CatalogEntry, email: string, v: Values): { email?: string; baseUrl?: string; key?: string; keyless?: boolean; models?: string[] } {
  const fields = fieldsOf(e.kind);
  const has = (id: Field['id']) => fields.some((f) => f.id === id && fieldShown(f, v));
  const models = has('models') ? (v.models ?? '').split(/[\s,]+/).filter(Boolean) : undefined;
  return {
    ...(email.trim() ? { email: email.trim() } : {}),
    ...(has('baseUrl') ? { baseUrl: (v.baseUrl ?? '').trim() } : {}),
    ...(e.kind === 'anthropic' ? (v.auth === 'none' ? { keyless: true } : { keyless: false, key: (v.key ?? '').trim() || undefined }) : {}),
    ...(models ? { models } : {}),
  };
}

// ---- Sign in ----

/** The sign-in methods this client can use, best first. OpenRouter's browser sign-in needs an address that can take
 *  its answer (the app itself, or https), else only its key. Older servers: one method from `loginCommand`. */
export function methodsFor(p: Pick<ProviderStatus, 'loginMethods' | 'loginCommand' | 'key' | 'kind'>, o: { openRouterBrowser: boolean }): LoginMethod[] {
  const list = p.loginMethods ?? [
    ...(p.loginCommand ? [{ id: 'login', label: 'Sign in', kind: 'terminal' as const, command: p.loginCommand }] : []), // i18n-ignore: tr() at render
    ...(p.key ? [{ id: 'key', label: 'API key', kind: 'key' as const, keyName: p.key }] : []), // i18n-ignore: tr() at render
  ];
  return list.filter((m) => !(p.kind === 'openrouter' && m.kind === 'browser' && !o.openRouterBrowser));
}

/** Which sign-in page the terminal's output links to (tourSignIn.ts), for a method that opens one. */
export function linkProvider(kind: ProviderKind, m: Pick<LoginMethod, 'kind'>): 'claude' | 'codex' | 'antigravity' | null {
  if (m.kind !== 'browser' && m.kind !== 'device') return null;
  return kind === 'claude' || kind === 'codex' || kind === 'antigravity' ? kind : null;
}

/** "Not installed" in a status line (providers.ts, acpprobe.ts notInstalled). */
export const notInstalled = (status: string | undefined) => /not installed/i.test(status ?? '');

/** The host a "Get a key" link goes to, shown next to it (an agent names its own link: the person sees where it leads
 *  before a click). Null for anything but https. */
export function linkHost(url: string | undefined): string | null {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' ? u.hostname : null;
  } catch {
    return null;
  }
}
