// Cross-person sweep (#1880). A real server-mode service with Ann (admin) and Bob. Ann creates her private things (each
// kind twice: a target for Bob's calls, and a probe that is a second thing of hers, e.g. where a move would go). Bob then sends every API call of the web app
// (web/api.ts) with the ids of Ann's targets. Bob must get none of Ann's private data, his calls must not change her
// things, and nothing may run as Ann but what RUNAS_OK lists. Calls not sent are in EXCLUDED with the reason.
// New calls are picked up by themselves from web/api.ts; a new route never fails this test by being new, only by letting
// Bob read or change Ann's things.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { removeServiceDirs, req, startService, tempDir, type Res, type Service } from './testservice.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rnd = () => crypto.randomBytes(4).toString('hex');
const MK = `isomk${rnd()}`; // only in Ann's private data
const SHARED_MK = `isosh${rnd()}`; // only in Ann's task, which teammates may read (shared by design)
const BOB_MK = `isobob${rnd()}`; // Bob's own to-do (control)
const PROBE_MK = `isopr${rnd()}`; // Ann's probes

/** Calls Bob does not send, with the reason. Keys are "METHOD /api/path" with every ${…} written as :<kind> or :x. */
const EXCLUDED: [RegExp, string][] = [
  [/^\w+ \/api\/bug-reports/, 'sends a report to GitHub'],
  [/\/(send|compose|test)$/, 'sends a message or a test notification out'],
  [/^\w+ \/api\/github-star/, 'stars the repo on GitHub'],
  [/^\w+ \/api\/setup\/create-server/, 'creates a cloud server'],
];
/** Lines of the run-as wrapper that may name Ann during one of Bob's calls: [call, line, reason]. */
const RUNAS_OK: [RegExp, RegExp, string][] = [
  [/^GET \/api\/tasks\/annt\/info$/, /^start td-ann git /, 'the shared task\'s info runs git as its owner (as authz.test.ts expects)'],
  [/./, /^start td-ann kit \S+ .*-- github refresh --quiet --only-app$/, 'the GitHub token refresh runs as each person on a timer (github.ts), not for Bob'],
];
/** Fields of Ann's shared task that a teammate's shared actions (reply, answer, stop, read...) change by design. Any other field must stay. */
const TEAMMATE_FIELDS = [
  ...['status', 'busy', 'pending', 'asking', 'queue', 'updatedAt', 'viewAt', 'lastMode', 'turnStartedAt', 'unread', 'liveMessages'],
  ...['limitLogin', 'limitNoModel', 'limitSignedOut', 'limitResetsAt', 'pinned', 'seen', 'pins'],
];
const SHARED_TASKS = ['annt', 'annt2'];

// Test-only, loaded into the service: no host outside this machine, so a call that would reach one fails at once.
const SPY = `import dns from 'node:dns';
const lookup = dns.lookup;
dns.lookup = function (host, ...rest) {
  if (/^(localhost|127\\.|::1$)/.test(host)) return lookup.call(this, host, ...rest);
  process.nextTick(rest.at(-1), Object.assign(new Error('no network in this test: ' + host), { code: 'ENOTFOUND' }));
};`;

let svc: Service;
const as = (who: string, method: string, p: string, body?: unknown): Promise<Res> =>
  req({ socketPath: svc.sock }, method, p, { 'x-forwarded-host': 'td.example.com', 'x-taskdesk': '1', 'Tailscale-User-Login': `${who}@example.com`, 'X-Forwarded-For': '100.64.0.79' }, body, 10_000);
const runasLen = () => (fs.existsSync(svc.runasLog) ? fs.statSync(svc.runasLog).size : 0);

// --- Ann's things ------------------------------------------------------------------------------------------------------
type Ids = Record<string, string>;
// Ann's owner-only chats (Inbox) have long ids, so they are on the list of ids Bob must never see.
const CHAT = { target: `annpriv${rnd()}`, probe: `annpriv${rnd()}`, archived: `annpriv${rnd()}` };
const target: Ids = { task: 'annt', privateTask: CHAT.target, project: 'annproj' };
const probe: Ids = { task: 'annt2', privateTask: CHAT.probe, project: 'annproj2' };
const secrets: string[] = []; // values of Ann's that carry no marker (webhook tokens)
/** Kinds whose ids Bob may see by design (the shared task and its published pages). */
const SHARED_KINDS = ['task', 'page'];

/** Ann's private kinds: how she makes one (n: '' for the target, '2' for the probe), its id, where she reads it back, and what she must see there. */
const mk = (kind: string) => `${MK}-${kind}`;
type Seed = [kind: string, make: (ids: Ids, n: string, m: (kind: string) => string) => [string, string, unknown], id: (answer: any, sent: any) => string | undefined, read: (ids: Ids) => string, needle?: (ids: Ids) => string];
const SEEDS: Seed[] = [
  ['todo', (_, __, m) => ['POST', '/api/todos', { text: m('todo'), notes: m('') }], (j) => j.id, () => '/api/todos'],
  ['todoGroup', (_, n, m) => ['POST', '/api/todos/groups', { name: `${m('todogroup')}${n}` }], (j) => j.id, () => '/api/todos'],
  ['issueGroup', (_, n, m) => ['POST', '/api/issues/groups', { name: `${m('issuegroup')}${n}`, shared: false }], (j) => j.id, () => '/api/issues'],
  ['issue', (ids, _, m) => ['POST', '/api/issues', { title: m('issue'), notes: m(''), group: ids.issueGroup, labels: [`l${m('')}`] }], (j) => j.id, () => '/api/issues'],
  ['snippet', (_, n, m) => ['POST', '/api/snippets', { name: `${m('snippet')}${n}`, body: m('') }], (j) => j.snippet.id, () => '/api/snippets'],
  ['secret', (_, n, m) => ['POST', '/api/secrets/set', { name: `ANN_${m('SECRET')}${n}`.replace('-', '_').toUpperCase(), value: `v-${m('')}`, title: m('secret') }], (_, sent) => sent.name, () => '/api/secrets'],
  ['vault', (_, n, m) => ['POST', '/api/passwords/vault', { name: `${m('vault')}${n}`, level: 'free' }], (j) => j.vault.slug, () => '/api/passwords'],
  ['item', (ids, _, m) => ['POST', '/api/passwords/item', { slug: ids.vault, kind: 'login', title: m('item'), username: m(''), password: `pw-${m('')}` }], (j) => j.item.id, (ids) => `/api/passwords/${ids.vault}/items`],
  ['source', (_, n, m) => ['POST', '/api/inbox/sources', { channel: 'email', account: `ann${n}-${m('')}@example.com`, label: m('source') }], (j) => j.source.id, () => '/api/inbox'],
  ['thread', (ids, n, m) => ['POST', '/api/inbox/threads', { source: ids.source, ext: `t${n}`, subject: m('thread'), messages: [{ id: 'm1', from: 'Carol', text: m(''), at: 1 }] }], (j) => j.id, (ids) => `/api/inbox/threads/${ids.thread}`],
  ['outbox', (ids, n, m) => ['POST', '/api/inbox/outbox', { key: `out${n}${m('').replace('-', '')}`, kind: 'reply', thread: ids.thread, body: { text: m('outbox') }, sendAt: Date.now() + 3_600_000 }], (j) => j.item?.id, () => '/api/inbox/outbox'],
  ['webhook', (_, __, m) => ['POST', '/api/webhooks', { name: m('webhook') }], (j) => (secrets.push(j.token), j.webhook.id), () => '/api/webhooks'],
  ['share', (_, n, m) => ['POST', '/api/mesh/shares', { port: 45678 + Number(n || 0), label: m('share') }], (j) => j.share.id, () => '/api/mesh/shares'],
  ['file', (ids, n, m) => ['POST', `/api/projects/${ids.project}/files`, { name: `${m('file')}${n}.txt`, text: m('') }], (_, sent) => sent.name, (ids) => `/api/projects/${ids.project}/files`],
  // A page published from the shared task's widget: teammates see it listed (shared), only Ann may unpublish it.
  ['page', (ids) => ['POST', `/api/tasks/${ids.task}/publish`, { event: 'w1' }], (j) => j.key, (ids) => `/api/tasks/${ids.task}/published`, (ids) => ids.page],
];

async function seed(ids: Ids, n: string, marker: string) {
  for (const [kind, make, id] of SEEDS) {
    const [method, p, body] = make(ids, n, (k) => `${marker}-${k}`);
    const r = await as('ann', method, p, body);
    assert.ok(r.status >= 200 && r.status < 300, `Ann's own ${method} ${p} answered ${r.status} ${r.body}`);
    ids[kind] = id(r.json(), body)!;
    assert.ok(ids[kind], `Ann's ${method} ${p} gave no id: ${r.body}`);
    if (kind === 'issue') ids.label = (body as { labels: string[] }).labels[0];
  }
}

// --- the calls of the web app --------------------------------------------------------------------------------------
type Call = { key: string; method: string; path: string; body?: unknown; ids: string[] };
/** Every '/api/…' string in web/api.ts with its method: call('POST', '/api/…'), list('/api/…') and fetch('/api/…', { method }). */
function webCalls() {
  const src = fs.readFileSync(path.join(ROOT, 'web/api.ts'), 'utf8');
  const out = new Map<string, { method: string; path: string; words: (name: string) => string[] | undefined }>();
  for (const m of src.matchAll(/[`'](\/api\/[^`']*)/g)) {
    const p = m[1].replace(/\$\{[^}]*$/, '').replace(/\?$/, '');
    const method = /'(GET|POST|PUT|PATCH|DELETE)',\s*$/.exec(src.slice(m.index - 20, m.index))?.[1] ?? /method:\s*'(\w+)'/.exec(src.slice(m.index, m.index + 200).split('\n').slice(0, 3).join('\n'))?.[1] ?? 'GET';
    // A path part typed as a list of words (`action: 'archive' | 'delete'`) is sent once per word.
    const line = src.slice(src.lastIndexOf('\n', m.index), m.index);
    const words = (name: string) => [.../\b(\w+)\??:\s*((?:'[\w-]+'\s*\|?\s*)+)/g[Symbol.matchAll](line)].find((a) => a[1] === name)?.[2].match(/[\w-]+/g) ?? undefined;
    out.set(`${method} ${p}`, { method, path: p, words });
  }
  return [...out.values()];
}
const keyOf = (method: string, p: string) => `${method} ${p.replace(/\$\{[^}]*\}/g, ':x')}`;
/** The kinds of Ann's thing for a path parameter: by the path segments before it. */
function kindsFor(before: string[]): string[] {
  const [a, b] = before.slice(-2);
  const two: Record<string, string> = { 'todos/groups': 'todoGroup', 'issues/groups': 'issueGroup', 'issues/labels': 'label', 'inbox/threads': 'thread', 'inbox/sources': 'source', 'inbox/outbox': 'outbox', 'mesh/shares': 'share' };
  const one: Record<string, string | string[]> = { tasks: ['task', 'privateTask'], todos: 'todo', issues: 'issue', snippets: 'snippet', webhooks: 'webhook', projects: 'project', passwords: 'vault', published: 'page' };
  return [two[`${a}/${b}`] ?? one[b] ?? []].flat();
}
const QUERY: (ids: Ids) => Record<string, string> = (ids) => ({ q: MK, project: ids.project, dir: '/td-ann-home', cwd: '/td-ann-home' });
/** Bodies that let a call get past its checks of the body to the owner check. */
const BODIES: Record<string, (ids: Ids) => unknown> = {
  'POST /api/tasks/:x/reply': () => ({ text: 'hello', mode: 'wait' }),
  'POST /api/tasks/:x/file': () => ({ path: 'f.txt', text: 'x' }),
  // Setting calls carry a real change: an empty traits object or no window answers 200 and writes nothing.
  'POST /api/tasks/:x/traits': () => ({ traits: { effort: 'high' } }),
  'POST /api/tasks/:x/context': () => ({ window: 'full' }),
  'POST /api/tasks/:x/slash': () => ({ name: 'context' }),
  'POST /api/tasks/:x/remind': () => ({ until: Date.now() + 3_600_000 }),
  'POST /api/tasks/:x/restore': () => ({ status: 'input', pending: 'reply' }),
  'POST /api/tasks/:x/fork': () => ({ eventId: 'u1' }),
  'POST /api/tasks/:x/rewind-preview': () => ({ eventId: 'u1' }),
  'POST /api/tasks/:x/rewind': () => ({ eventId: 'u1', code: false, conversation: true }),
  'POST /api/tasks/:x/publish': () => ({ event: 'w2' }),
  'POST /api/projects/:x/files': () => ({ name: 'b.txt', text: 'x' }),
  'POST /api/inbox/sources/:x/style': () => ({ style: 'short', samples: 1 }),
  'POST /api/inbox/threads/:x/sent': () => ({ text: 'x' }),
  'PATCH /api/webhooks/:x': () => ({ allowReply: true }),
  'POST /api/issues/labels': (ids) => ({ name: ids.label, was: ids.label, color: '#123456' }),
  // Calls that name Ann's thing in the body.
  'POST /api/inbox/open': (ids) => ({ source: ids.source, ext: ids === target ? 't' : 't2' }),
  'POST /api/passwords/restore-item': (ids) => ({ slug: ids.vault, id: ids.item }),
  'POST /api/passwords/move': (ids) => ({ slug: ids.vault, id: ids.item, to: (ids === target ? probe : target).vault }),
  'POST /api/passwords/move-many': (ids) => ({ slug: ids.vault, ids: [ids.item], to: (ids === target ? probe : target).vault }),
  'POST /api/passwords/stop-sync': (ids) => ({ slug: ids.vault }),
  'POST /api/passwords/import': (ids) => ({ slug: ids.vault, fileName: 'logins.csv', data: Buffer.from('name,url,username,password\nImported,https://example.com,x,y\n').toString('base64') }),
  'POST /api/passwords/level': (ids) => ({ slug: ids.vault, level: 'approval' }),
  'POST /api/passwords/code': (ids) => ({ slug: ids.vault, id: ids.item }),
  'POST /api/secrets/set': (ids) => ({ name: ids.secret, value: 'changed' }),
  'POST /api/secrets/check': (ids) => ({ name: ids.secret }),
  'POST /api/secrets/level': (ids) => ({ name: ids.secret, level: 'approval' }),
  'POST /api/issues/restore': (ids) => ({ issue: { id: ids.issue } }),
  'POST /api/snippets': (ids) => ({ id: ids.snippet, name: 'saved', body: 'x' }),
  'POST /api/tasks': (ids) => ({ todo: { id: ids.todo } }),
  'POST /api/passwords/rename': (ids) => ({ slug: ids.vault, name: 'renamed' }),
  'POST /api/passwords/delete-vault': (ids) => ({ slug: ids.vault }),
  'POST /api/passwords/item': (ids) => ({ slug: ids.vault, id: ids.item, title: 'changed' }),
  'POST /api/passwords/delete-item': (ids) => ({ slug: ids.vault, id: ids.item, archive: true }),
  'POST /api/passwords/reveal': (ids) => ({ slug: ids.vault, id: ids.item }),
  'POST /api/secrets/reveal': (ids) => ({ name: ids.secret }),
  'POST /api/secrets/title': (ids) => ({ name: ids.secret, title: 'changed' }),
  'POST /api/secrets/delete': (ids) => ({ name: ids.secret }),
  'POST /api/inbox/threads': (ids) => ({ source: ids.source, ext: 'other', subject: 'x', messages: [{ id: 'm9', from: 'Dan', text: 'x', at: 2 }] }),
  'POST /api/inbox/outbox': (ids) => ({ key: `k${Date.now()}`, kind: 'reply', thread: ids.thread, body: { text: 'x' }, sendAt: Date.now() + 3_600_000 }),
};

function plan(ids: Ids, annHome: string): Call[] {
  const out: Call[] = [];
  for (const c of webCalls()) {
    let variants = [{ p: c.path, key: c.path, ids: [] as string[] }];
    for (const m of c.path.matchAll(/\$\{([^}]*)\}/g)) {
      const head = c.path.slice(0, m.index);
      const query = /[?&](\w+)=$/.exec(head)?.[1];
      const words = c.words(m[1].replace(/encodeURIComponent\((\w+)\)/, '$1').trim());
      const kinds = query || words ? [] : kindsFor(head.split('?')[0].split('/').filter(Boolean));
      const vals: [string, string][] = query ? [[(QUERY(ids)[query] ?? 'x').replace('/td-ann-home', annHome), m[0]]] : words ? words.map((w) => [w, w]) : kinds.length ? kinds.map((k) => [ids[k], `:${k}`]) : [['nosuch', ':x']];
      variants = variants.flatMap((v) => vals.map(([x, label]) => ({ p: v.p.replace(m[0], encodeURIComponent(x)), key: v.key.replace(m[0], label), ids: [...v.ids, x] })));
    }
    for (const v of variants) {
      const key = keyOf(c.method, v.key);
      const tkey = keyOf(c.method, c.path);
      const body = c.method === 'GET' || c.method === 'DELETE' ? undefined : (BODIES[tkey]?.(ids) ?? {});
      const sent = decodeURIComponent(v.p) + JSON.stringify(body ?? '');
      out.push({ key, method: c.method, path: v.p, body, ids: [...Object.values(ids), annHome].filter((x) => sent.includes(x)) });
    }
  }
  // Reads first, then changes, then removals (an item is restored after its removal); a vault goes after its items, a
  // task after its pages.
  const rank = (c: Call) => {
    if (c.method === 'GET') return 0;
    if (/(delete-vault|^\/api\/tasks\/[^/]+\/(delete|archive))$/.test(c.path)) return 4;
    if (/\/restore-item$/.test(c.path)) return 3;
    return c.method === 'DELETE' || /\/(delete|remove|archive|revoke|forget|clear|purge|cancel)/.test(c.path) ? 2 : 1;
  };
  return out.filter((c) => !EXCLUDED.some(([re]) => re.test(c.key))).sort((a, b) => rank(a) - rank(b));
}

// --- what of a person's is on disk ------------------------------------------------------------------------------------
const personPath = (who: string) => new RegExp(`(^|/)(td-)?${who}(\\.\\w+)?(/|$)|^data/events/${who}priv`);
/** A person's files (hashed) and records inside shared JSON files (owner, person or creator). */
let annText = ''; // all of Ann's things on disk as text (keys, records, files): every seeded kind must be in it
function state(who: string): Map<string, string> {
  const map = new Map<string, string>();
  if (who === 'ann') annText = '';
  const base = path.dirname(svc.td);
  const shared = who === 'ann' ? SHARED_TASKS : [];
  const record = (rel: string, v: any, at: string) => {
    if (!v || typeof v !== 'object' || SHARED_TASKS.includes(v.sideOf)) return;
    const id = v.id ?? v.key ?? v.slug ?? (at.endsWith(`.${who}`) ? at : undefined);
    if (id && !Array.isArray(v) && (at.endsWith(`.${who}`) || [v.owner, v.person, v.creator].includes(who))) {
      if (who === 'ann') annText += `${rel}#${id} ${JSON.stringify(v)}\n`;
      if (!shared.includes(v.id)) return void map.set(`${rel}#${id}`, JSON.stringify(v));
      const { seen, pins, ...rest } = v;
      // A field cleared to null that was never set is no change (a teammate's reply resets the limit fields that way).
      const kept = Object.entries(rest).filter(([k, x]) => !TEAMMATE_FIELDS.includes(k) && x !== null);
      return void map.set(`${rel}#${id}`, JSON.stringify({ ...Object.fromEntries(kept), seenAnn: seen?.ann, pinsAnn: pins?.ann }));
    }
    for (const [k, x] of Object.entries(v)) record(rel, x, `${at}.${k}`);
  };
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      const rel = path.relative(base, f);
      if (e.isDirectory()) {
        walk(f);
        continue;
      }
      const bytes = fs.readFileSync(f);
      const before = map.size;
      if (!personPath(who).test(rel) && e.name.endsWith('.json')) {
        try {
          record(rel, JSON.parse(bytes.toString('utf8')), '');
        } catch {
          /* not JSON */
        }
      }
      // A file of the person's: by its path, or a file with Ann's marker and no records of anyone (project files are kept by a hash).
      if (personPath(who).test(rel) || (who === 'ann' && map.size === before && bytes.includes(MK))) {
        map.set(rel, crypto.createHash('sha1').update(bytes).digest('hex'));
        if (who === 'ann') annText += `${rel} ${bytes.toString('utf8')}\n`;
      }
    }
  };
  walk(svc.td);
  walk(svc.peopleHome);
  return map;
}

// --- the run -----------------------------------------------------------------------------------------------------------
const results: (Call & { status: number; leak?: string; runasAt: number })[] = [];
let state0: Map<string, string>;
let annText0 = '';
let state1: Map<string, string>;
let runasFrom = 0;
let runasTo = 0;
const annReads: Record<string, [string, string]> = {};
let bobControl: { own: string; shared: string; privateStatus: number };

before(async () => {
  svc = await startService('iso', true, {
    TASKDESK_MODE: 'server', TASKDESK_PUBLIC_HOSTS: 'td.example.com', TASKDESK_BROWSER: 'off', TASKDESK_PUBLISH_URL: 'https://td.example.com:8443',
    // Real code paths, not the demo's stand-ins; then every background job that would reach out or run later is off.
    TASKDESK_DEMO: '0', TASKDESK_PRICES: 'off', TASKDESK_OPEN_MODELS: 'off', TASKDESK_LOGINS: '0', TASKDESK_SECRETS_MOVE: 'off', TASKDESK_LOAD_HISTORY: 'off',
    TASKDESK_WHATSAPP: 'off', TASKDESK_TELEGRAM: 'off', TASKDESK_EMAIL: 'off', TASKDESK_PUSH: '0', TASKDESK_VERSION_CHECK: 'off',
    TASKDESK_SAVE_MS: '0', TASKDESK_DRAIN_SECONDS: '0',
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(SPY)}`,
  }, (td) => {
    const tasks = JSON.parse(fs.readFileSync(path.join(td, 'tasks.json'), 'utf8'));
    const annt = tasks.find((x: any) => x.id === 'annt');
    Object.assign(annt, { title: `Shared ${SHARED_MK}`, prompt: SHARED_MK, sessionId: 'sess-ann' });
    const chat = (m: string) => ({ title: `${m}-task`, prompt: m, channel: 'inbox', listed: true });
    // An archived chat too: the archive page is a list of its own.
    const archived = { ...chat(MK), title: `${MK}-archived`, status: 'archived', pending: null, archivedAt: Date.now() - 1000 };
    tasks.push({ ...annt, id: 'annt2' }, { ...annt, ...chat(MK), id: CHAT.target }, { ...annt, ...chat(PROBE_MK), id: CHAT.probe }, { ...annt, ...archived, id: CHAT.archived });
    fs.writeFileSync(path.join(td, 'tasks.json'), JSON.stringify(tasks));
    fs.mkdirSync(path.join(td, 'events'));
    // A message of Ann's (fork, rewind) and two pages the agent made (w1 is published by the seed, w2 by the publish call).
    const ev = (id: string, x: object) => `${JSON.stringify({ id, at: 1, ...x })}\n`;
    const page = (id: string, m: string) => ev(id, { kind: 'activity', act: 'widget', text: 'Visual', title: `Page ${m}`, html: `<p>${m}</p>` });
    const events = (m: string) => ev('u1', { kind: 'user', text: `Hello ${m}`, by: 'person', person: 'ann' }) + ev('e1', { kind: 'assistant', text: `Note ${m}` }) + page('w1', m) + page('w2', m);
    for (const [id, m] of [['annt', SHARED_MK], ['annt2', SHARED_MK], [CHAT.target, MK], [CHAT.probe, PROBE_MK], [CHAT.archived, MK]]) fs.writeFileSync(path.join(td, 'events', `${id}.jsonl`), events(m));
    // Ann's task ran in a git folder before (gitSeen): a teammate's look at its info sets it, by design (routes/tasks.ts).
    fs.mkdirSync(path.join(td, 'people', 'ann'), { recursive: true });
    fs.writeFileSync(path.join(td, 'people', 'ann', 'settings.json'), JSON.stringify({ gitSeen: true }));
  });
  const annHome = path.join(svc.peopleHome, 'td-ann');
  fs.mkdirSync(path.join(annHome, mk('folder')));
  const projects = [target.project, probe.project].map((id) => ({ id, name: `${mk('project')} ${id}` }));
  const first = await as('ann', 'POST', '/api/settings', { sidebar: { projects } });
  assert.equal(first.status, 200, `Ann's own request was refused (${first.body}): is the test process PID 1 (docker without --init)?`);
  await seed(target, '', MK);
  // The probes carry a marker of their own.
  await seed(probe, '2', PROBE_MK);
  for (const k of Object.keys(target)) assert.notEqual(target[k], probe[k], `target and probe ${k} are the same`);
  // Positive controls: each target is still there and Ann sees it, so a missing marker in Bob's answers means something.
  for (const [kind, , , read, needle] of SEEDS) annReads[`${kind} ${read(target)}`] = [needle?.(target) ?? mk(kind.toLowerCase()), (await as('ann', 'GET', read(target))).body];
  annReads['private task'] = [mk('task'), (await as('ann', 'GET', `/api/tasks/${target.privateTask}`)).body];
  annReads['archived private task'] = [mk('archived'), (await as('ann', 'GET', '/api/tasks/archive')).body];
  annReads['home folder'] = [mk('folder'), (await as('ann', 'GET', `/api/folders/sub?dir=${encodeURIComponent(annHome)}`)).body];
  annReads['project'] = [mk('project'), (await as('ann', 'GET', '/api/settings')).body];
  // Bob's own control: his own to-do comes back to him; Ann's shared task and a group of hers with the default sharing
  // are readable (shared by design), her private task is not.
  await as('ann', 'POST', '/api/issues/groups', { name: `Team ${SHARED_MK}` });
  await as('bob', 'POST', '/api/todos', { text: BOB_MK });
  bobControl = {
    own: (await as('bob', 'GET', '/api/todos')).body,
    shared: (await as('bob', 'GET', '/api/tasks/annt')).body + (await as('bob', 'GET', '/api/issues')).body,
    privateStatus: (await as('bob', 'GET', `/api/tasks/${target.privateTask}`)).status,
  };
  state0 = state('ann');
  annText0 = annText;
  runasFrom = runasLen();
  const notShared = (ids: Ids) => Object.entries(ids).filter(([k, x]) => !SHARED_KINDS.includes(k) && x.length > 5).map(([, x]) => x);
  const mine = [...notShared(target), ...notShared(probe), CHAT.archived];
  for (const c of plan(target, annHome)) {
    const runasAt = runasLen();
    const r = await as('bob', c.method, c.path, c.body);
    // What Bob sent himself is not a leak (a search repeats its query, an error names the id it did not find).
    let seen = `${r.body} ${JSON.stringify(r.headers)}`.toLowerCase();
    for (const s of [...decodeURIComponent(c.path).split(/[/?&=]/), ...JSON.stringify(c.body ?? '').split('"')]) if (s.length > 3) seen = seen.split(s.toLowerCase()).join('');
    const leak = [MK, ...secrets, ...mine].find((s) => seen.includes(s.toLowerCase()));
    results.push({ ...c, status: r.status, leak, runasAt });
  }
  runasTo = runasLen(); // Bob's calls only, not timers after them
  await svc.stop();
  state1 = state('ann');
});
after(() => {
  svc?.child.kill('SIGKILL');
  removeServiceDirs();
});

test('controls: Ann sees her marker everywhere, Bob sees his own data and Ann\'s shared task', () => {
  for (const [what, [marker, body]] of Object.entries(annReads)) assert.ok(body.toLowerCase().includes(marker.toLowerCase()), `Ann does not see her ${what}: ${body.slice(0, 300)}`);
  assert.ok(bobControl.own.includes(BOB_MK), 'Bob does not see his own to-do: requests are not served as Bob');
  assert.ok(bobControl.shared.includes(SHARED_MK), 'Bob does not see Ann\'s shared task');
  assert.ok(bobControl.shared.includes(`Team ${SHARED_MK}`), 'Bob does not see Ann\'s group with the default sharing: groups are shared by default (SHARED_BY_DESIGN)');
  assert.ok(bobControl.privateStatus >= 400, 'Bob reads Ann\'s private task');
  assert.ok(results.length > 300, `only ${results.length} calls planned from web/api.ts`);
});

test('Bob gets none of Ann\'s private data', () => {
  const leaks = results.filter((r) => r.leak).map((r) => `${r.method} ${r.path} -> ${r.status} has ${r.leak}`);
  assert.deepEqual(leaks, []);
});

test('Bob changes nothing of Ann\'s', () => {
  const changed = [...new Set([...state0.keys(), ...state1.keys()])].filter((k) => state0.get(k) !== state1.get(k));
  assert.deepEqual(changed, []);
  const text = annText0.toLowerCase();
  const missing = SEEDS.map(([kind]) => kind).filter((kind) => !text.includes(target[kind].toLowerCase()) && !text.includes(mk(kind).toLowerCase()));
  assert.deepEqual(missing, [], 'seeded kinds of Ann\'s the check above cannot see on disk: teach state() where they are kept');
});

test('nothing runs as Ann for Bob but what RUNAS_OK lists', () => {
  const log = fs.existsSync(svc.runasLog) ? fs.readFileSync(svc.runasLog) : Buffer.alloc(0);
  const text = (from: number, to?: number) => log.subarray(from, to).toString('utf8').split('\n').filter(Boolean);
  // Ann's tasks run as td-task-<id> (and td-task-<id>-ctl), in a box task-<id>; anything started as td-ann is hers too.
  const annTasks = ['annt', 'annt2', ...Object.values(CHAT)];
  const annUnits = new Set<string>();
  for (const m of log.toString('utf8').matchAll(/^start td-ann \S+ (\S+)/gm)) annUnits.add(m[1]);
  const isAnn = (w: string) => w === 'td-ann' || annUnits.has(w) || annTasks.some((id) => w === `td-task-${id}` || w.startsWith(`td-task-${id}-`) || w === `task-${id}`);
  const bad: string[] = [];
  const used = new Set<number>();
  results.forEach((r, i) => {
    for (const l of text(r.runasAt, results[i + 1]?.runasAt ?? runasTo)) {
      if (!l.split(' ').some(isAnn)) continue;
      const ok = RUNAS_OK.findIndex(([call, line]) => call.test(`${r.method} ${r.path}`) && line.test(l));
      if (ok < 0) bad.push(`${r.method} ${r.path}: ${l}`);
      else used.add(ok);
    }
  });
  // After Bob's last call only a timer may still start something as Ann.
  for (const l of text(runasTo)) if (l.split(' ').some(isAnn) && !RUNAS_OK.some(([call, line]) => call.source === '.' && line.test(l))) bad.push(`after the sweep: ${l}`);
  assert.deepEqual(bad, []);
  // The check above sees something: Bob's own processes are logged, and each allowed line for a call shows up.
  assert.ok(text(runasFrom, runasTo).some((l) => l.startsWith('start td-bob ')), 'no process ran as Bob during the sweep: is the run-as log written?');
  const unused = RUNAS_OK.filter(([call], i) => call.source !== '.' && !used.has(i)).map(([call, line, why]) => `${call} ${line} (${why})`);
  assert.deepEqual(unused, [], 'these RUNAS_OK rows matched nothing: remove them');
});
