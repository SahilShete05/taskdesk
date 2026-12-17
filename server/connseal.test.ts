// Sealed connectors (connseal.ts, docs/security-model.md "Connector sign-ins: the device mints the access token"): at
// "Asks you" a connector's sign-in is on the server only sealed to the person's devices, in a vault at "Never" (each
// device its own `keep` copy); a task's approval makes one device claim it, refresh it at the provider itself and hand
// over only the access token; a rotated refresh token is sealed again on the device; the access token is refreshed
// again later in the approval without asking; an older app is refused; an earlier seal moves at its next request;
// "Fills at once" needs a device's approval; a device linked later can open it, a removed one cannot.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';
import { createRequire } from 'node:module';

// The person's gateway: what Taskdesk hands it (the approval's credential) and the calls.
type Seen = { url: string; body: Record<string, unknown> & { method?: string; cred?: { minted?: { accessToken: string; account?: string }; keys?: Record<string, string>; def?: string } } };
const seen: Seen[] = [];
let restarted = false;
/** The gateway says the approval's access token ends (kit/lib/gateway.mjs MINT_NEEDED), once. */
let ending = false;
const gw = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    seen.push({ url: req.url ?? '', body });
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url?.endsWith('/grant')) return res.end('{"ok":true}');
    // A gateway that restarted has lost the credential: it says so once (kit/lib/gateway.mjs CRED_MISSING).
    if (body.method === 'tools/call' && restarted) {
      restarted = false;
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32050, message: 'not here' } }));
    }
    if (body.method === 'tools/call' && ending) {
      ending = false;
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32051, message: 'ends' } }));
    }
    const result = body.method === 'tools/list' ? { tools: [{ name: 'search_mail', annotations: { readOnlyHint: true } }] } : { content: [{ type: 'text', text: 'ran' }] };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
  });
});
await new Promise<void>((r) => gw.listen(0, '127.0.0.1', r));
const port = (gw.address() as { port: number }).port;
after(() => gw.close());

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connseal-'));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connseal-store-'));
process.env.TASKDESK_KIT_SECRETS = 'file';
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bea'), person('cid')] }));

const cs = await import('./connseal.ts');
const v = await import('./vault.ts');
const sl = await import('./sitelogins.ts');
const s = await import('./secrets.ts');
const pw = await import('./pwstore.ts');
const sealed = await import('./sealed.ts');
const store = await import('./store.ts');
const L = await import('./logins.ts');
const { until } = await import('./testuntil.ts');
const { handleVaultMcp, _gatewayKey } = await import('./vaultmcp.ts');
const { getPerson } = await import('./people.ts');
for (const p of ['ann', 'bea', 'cid']) _gatewayKey(p, `Bearer ${p}-gateway`);

// The person's kit, in memory: each connector's sign-in in the clear (or none), its level, its keys.
const TOKEN = ['ya29', 'sealed', 'example', 'token', '0123456789'].join('-');
// What the kit exports: the token file and the mint part a device refreshes with (kit/lib/credseal.mjs withMint).
const TOKEN_URL = 'https://oauth2.example.com/token';
const fresh = (t = TOKEN) => ({ v: 1, def: '5ea1ed00def00001', files: [{ env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'ann@example.com.json', content: JSON.stringify({ token: t, refresh_token: `${t}-refresh` }) }], mint: { kind: 'oauth', tokenUrl: TOKEN_URL, clientId: 'cid', clientSecret: 'installed-app-secret', refreshToken: `${t}-refresh`, account: 'ann@example.com' } });
type KitC = { bundle: (Omit<ReturnType<typeof fresh>, 'mint'> & { mint?: unknown }) | null; level: string; keys: string[]; shared?: string[]; sealed?: boolean };
const kits: Record<string, Record<string, KitC>> = {};
const kitCalls: string[][] = [];
cs._setIo({
  prime: async () => {},
  kit: async (p, args, stdin) => {
    kitCalls.push([p.id, ...args]);
    const all = (kits[p.id] ??= {});
    const [cmd, sub, name] = args;
    if (cmd === 'level') {
      all[sub].level = name;
      if (name === 'free') all[sub].sealed = false;
      return '';
    }
    const c = all[name];
    if (sub === 'export') return JSON.stringify({ bundle: c.bundle, ...(c.bundle ? { hash: 'h' } : {}), keys: c.keys, shared: c.shared ?? [], def: `def-${name}` });
    if (sub === 'drop') {
      const dropped = !!c.bundle;
      c.bundle = null;
      c.sealed = true;
      return JSON.stringify({ dropped, sealed: true });
    }
    if (sub === 'import') {
      if (c.level === 'approval') throw new Error('imported while it still asks');
      c.bundle = JSON.parse(stdin!);
      return '{"ok":true}';
    }
    throw new Error(`kit ${args.join(' ')}`);
  },
});
const kp = (id: string) => getPerson(id)!;

const phone = createECDH('prime256v1');
phone.generateKeys();
const phonePub = phone.getPublicKey().toString('base64');
const mac = createECDH('prime256v1');
mac.generateKeys();
const macPub = mac.getPublicKey().toString('base64');

// The provider's token endpoint, as each device reaches it: the refresh tokens it saw, and whether it rotates.
const provider = { refreshed: [] as string[], rotate: false, n: 0, fail: '' };
const providerFetch = (async (url: string, init: { body: string }) => {
  assert.equal(url, TOKEN_URL, 'only the token endpoint inside the sealed item');
  const q = new URLSearchParams(init.body);
  assert.equal(q.get('client_secret'), 'installed-app-secret');
  provider.refreshed.push(q.get('refresh_token')!);
  if (provider.fail) return new Response(JSON.stringify({ error: provider.fail }), { status: 400 });
  provider.n++;
  return new Response(JSON.stringify({ access_token: `AT-${provider.n}`, expires_in: 3600, scope: 'mail.read', ...(provider.rotate ? { refresh_token: `RT-rotated-${provider.n}` } : {}) }), { status: 200 });
}) as unknown as typeof fetch;
const cm = createRequire(import.meta.url)('../electron/connmint.cjs');
const lom = await import('./loginsonmac.ts');
const mc = await import('./macchannel.ts');
const { _openRequests } = await import('./routes/sitelogins.ts');
/** The computer's channel as the service sees it: connected, with its hello's caps. */
function plugMac(person: string, node: string, caps: string[]) {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (m: string) => void sent.push(JSON.parse(m)) };
  mc._test.conns.set(person, new Map([[node, { ready: true, info: { caps }, ws, node: { id: node, name: node } } as never]]));
  return sent;
}
const who = (device: 'phone' | 'computer') => (device === 'phone' ? 'phone' : `computer:${macPub}`);

/**
 * What a device does after Face ID / Touch ID for a connector's request: claims it, opens the sign-in with its own keep
 * box, refreshes at the provider and answers with the access token (plus a key vault's token for API keys). Returns
 * what it holds for a refresh later in the approval.
 */
async function approveOn(person: string, lg: ReturnType<typeof sl.getLoginGrant> & object, device: 'phone' | 'computer') {
  const key = device === 'phone' ? phone : mac;
  const pub = key.getPublicKey().toString('base64');
  const ask = device === 'phone' ? (sl.phoneView(person).grants.find((g) => g.id === lg.id) as unknown as { mint: unknown }).mint : sl.macAskOf(lg, pub)!.mint;
  const m = cm.readMint(ask);
  assert.ok(m, 'the device got its boxes');
  sl.claimLogin(person, lg.id, lg.rev, device === 'phone' ? 'phone' : 'mac', who(device));
  const keepOpen = (box: unknown, slug: string) => sealed.open(key.getPrivateKey(), pub, box as Parameters<typeof sealed.open>[2], sealed.aadFor('keep', person, slug));
  const r = await cm.mintFromAsk({ person, mint: m, vaultToken: keepOpen(m.keep, m.vault), targetToken: m.moveTo ? keepOpen(m.moveTo.keep, m.moveTo.vault) : undefined }, { open: sealed.open, seal: sealed.seal, fetch: providerFetch });
  const tokens = Object.fromEntries(lg.vaults.map((slug) => [slug, release(person, slug, device)]));
  await sl.approveLogin(person, lg.id, tokens, lg.rev, undefined, device === 'phone' ? 'phone' : 'mac', undefined, r.answer, who(device));
  return r.held;
}
/** A device answers every later refresh with what it holds. */
const holding = new Map<string, unknown>();
sl.onMintEvent((g, change) => {
  if (change === 'remint' && holding.has(g.id)) void cm.mintHeld(holding.get(g.id), { seal: sealed.seal, fetch: providerFetch }).then((a: unknown) => sl.answerRemint(g.person, g.id, g.claimedBy!, a));
  if (change === 'forget') holding.delete(g.id);
});
const signinValue = (person: string, name: string, device: 'phone' | 'computer' = 'phone') => {
  const it = cs.credItem(person, name)!;
  const key = device === 'phone' ? phone : mac;
  const pub = key.getPublicKey().toString('base64');
  const box = device === 'phone' ? it.vault.keep! : it.vault.keepComputers!.find((b) => sealed.isSealed(b, pub))!;
  const k = cm.vaultKey(sealed.open(key.getPrivateKey(), pub, box, sealed.aadFor('keep', person, it.vault.slug)));
  return JSON.parse(sealed.open(k.priv, k.publicKey, it.item.fields.value!, pw.fieldAad(person, it.vault.slug, it.item.id, 'value')));
};

/** What a device does after Face ID / Touch ID for API keys: opens its release copy of the vault and hands the token. */
function release(who: string, slug: string, device: 'phone' | 'computer', key = device === 'phone' ? phone : mac) {
  const cfg = sl.vaultsOf(who).find((x) => x.slug === slug)!;
  const box = device === 'phone' ? cfg.sealed! : cfg.sealedComputers![0];
  return sealed.open(key.getPrivateKey(), key.getPublicKey().toString('base64'), box, sealed.aadFor('release', who, slug));
}
const onDisk = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'utf8'))
    .join('\n');

test('without a device "Asks you" is not offered, with the reason; sealing does nothing', async () => {
  assert.deepEqual(L.levelOf({ name: 'gmail' }, true, false), { level: 'free', levels: ['free', 'never'], levelWhy: cs.NO_DEVICE });
  // One already at "Asks you" can still be changed.
  assert.deepEqual(L.levelOf({ name: 'gmail', level: 'approval' }, true, false).levels, ['free', 'approval', 'never']);
  kits.cid = { gmail: { bundle: fresh(), level: 'approval', keys: [] } };
  assert.equal(await cs.sealConnector(kp('cid'), 'gmail'), 'no-device');
  assert.ok(kits.cid.gmail.bundle, 'its sign-in stays as it is');
});

test('sealing at rest: the sign-in is in "Connector sign-ins" at "Never", each device its own keep copy; no clear copy anywhere', async () => {
  sl.setPhoneKey('ann', phonePub, undefined);
  sl.registerComputerKey('ann', { publicKey: macPub, host: 'Mac', node: 'ann-mac' });
  s.putSecret('ann', { name: 'GMAIL_EXTRA_KEY', value: 'gmail-extra-key-value' });
  kits.ann = { gmail: { bundle: fresh(), level: 'approval', keys: ['GMAIL_EXTRA_KEY'] } };
  v.setKitAsk('ann', 'gmail', true);
  assert.equal(await cs.sealConnector(kp('ann'), 'gmail'), 'sealed');
  assert.equal(kits.ann.gmail.bundle, null, 'the kit dropped its clear copy');
  const it = cs.credItem('ann', 'gmail')!;
  assert.equal(it.vault.level, 'never');
  assert.equal(it.vault.name, cs.SIGNINS);
  // No device can be asked to release its key: none has a release box, the server has no copy.
  assert.equal(sl.vaultsOf('ann').some((x) => x.slug === it.vault.slug), false);
  assert.deepEqual(cs.keepsOn('ann', it.vault), ['phone', 'computer']);
  assert.equal(cs.sealOf('ann', 'gmail'), 'sealed');
  assert.equal(signinValue('ann', 'gmail', 'computer').mint.refreshToken, `${TOKEN}-refresh`);
  // Its own key followed it to "Asks you" (a key has nothing shorter to hand over).
  assert.equal(s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.level, 'approval');
  const disk = onDisk(data);
  assert.ok(!disk.includes(TOKEN), 'no clear token on disk');
  assert.ok(!disk.includes('gmail-extra-key-value'), 'no clear key on disk');
  // No program or agent reads, lists or writes it as a key.
  assert.equal((await s.readSecretFor('ann', 'gmail', s.CRED_SERVICE, { by: 'kit' })).ok, false);
  assert.ok(!s.allSecrets('ann').some((f) => f.item.secret?.service === s.CRED_SERVICE));
  assert.throws(() => s.putSecret('ann', { name: 'gmail', service: s.CRED_SERVICE, value: 'x' }), /Taskdesk keeps them/);
});

test('migration: a clear sign-in at "Asks you" is sealed on the next read; a second read changes nothing', async () => {
  kits.ann.drive = { bundle: fresh(`${TOKEN}-drive`), level: 'approval', keys: [] };
  v.setKitAsk('ann', 'drive', true);
  const rows = [{ name: 'gmail', level: 'approval', sealed: true }, { name: 'drive', level: 'approval', clear: true }, { name: 'free-one', level: undefined, clear: true }];
  assert.equal(await cs.sealWaiting(kp('ann'), rows), true);
  assert.equal(kits.ann.drive.bundle, null);
  assert.equal(cs.sealOf('ann', 'drive'), 'sealed');
  assert.equal(cs.credItem('ann', 'drive')!.vault.slug, cs.credItem('ann', 'gmail')!.vault.slug, 'one vault for the sign-ins');
  const n = kitCalls.length;
  assert.equal(await cs.sealWaiting(kp('ann'), rows.map((r) => ({ ...r, clear: false, sealed: r.name !== 'free-one' }))), false);
  assert.equal(kitCalls.length, n, 'nothing to do: no kit call');
  assert.equal(await cs.sealConnector(kp('ann'), 'drive'), 'nothing');
});

test('approve on the phone: it refreshes the sign-in itself, the server and the gateway get only the access token', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann', title: 'Mail triage' } as Parameters<typeof store.createTask>[0]);
  const call = handleVaultMcp(t.id, 'gmail', { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'search_mail', arguments: { q: 'invoice' } } }) as Promise<{ result?: { content: { text: string }[] } }>;
  const g = await until('the request', () => v.grantsOf('ann').find((x) => x.taskId === t.id && x.state === 'pending'), 5000);
  assert.ok(g.linked, 'linked to a key request');
  assert.throws(() => v.approve('ann', g.id, undefined, undefined), /sealed to your devices/);
  const lg = sl.getLoginGrant(g.linked!)!;
  assert.equal(lg.kind, 'secret');
  assert.deepEqual(lg.sites, ['gmail (read only)']);
  assert.equal(lg.mint?.id, cs.credItem('ann', 'gmail')!.item.id);
  assert.equal(lg.mint?.moveTo, undefined);
  // The card offers Touch ID only on a computer that mints (its hello names logins-mint); a helper from before would
  // only answer the click with "use the phone" (routes/sitelogins.ts openRequests, loginsonmac.ts macCanAsk).
  lom._setGuardOn(() => true);
  const onMac = () => _openRequests('ann').find((r) => r.id === lg.id)?.onMac;
  assert.equal(onMac(), false, 'computer offline');
  plugMac('ann', 'ann-mac', ['logins-ask']);
  assert.equal(onMac(), false, 'a helper that cannot mint');
  assert.equal(lom.askOnMac(lg), false);
  const shown = plugMac('ann', 'ann-mac', ['logins-ask', 'logins-mint']);
  assert.equal(onMac(), true);
  assert.equal(lom.askOnMac(lg), true);
  assert.equal(shown.at(-1)?.t, 'logins-ask');
  mc._test.conns.delete('ann');
  // Only the key's vault is released; never the sign-in's.
  assert.deepEqual(lg.vaults, [s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.slug]);
  // An app from before (it offers the vault's key, no mint): refused, the request stays open.
  await assert.rejects(sl.approveLogin('ann', lg.id, { [lg.vaults[0]]: release('ann', lg.vaults[0], 'phone') }, lg.rev), /Update the Taskdesk app/);
  assert.equal(sl.getLoginGrant(lg.id)!.state, 'pending');
  holding.set(lg.id, await approveOn('ann', lg, 'phone'));
  const done = sl.getLoginGrant(lg.id)!;
  assert.equal(done.endedBy, 'used');
  assert.deepEqual(provider.refreshed, [`${TOKEN}-refresh`], 'refreshed once, on the device');
  assert.deepEqual(v.connectorResults('ann', done.id), [{ name: 'gmail', mode: 'read', state: 'active' }]);
  assert.deepEqual(v.connectorResults('bea', done.id), []);
  assert.deepEqual(v.connectorResults('ann', 'unrelated'), []);
  const r = await call;
  assert.equal(r.result?.content[0].text, 'ran');
  assert.equal(v.getGrant(g.id)!.state, 'active');
  const hand = seen.filter((x) => x.url === '/u/ann/grant');
  assert.equal(hand.length, 1);
  assert.equal(hand[0].body.cred!.minted!.accessToken, 'AT-1');
  assert.equal(hand[0].body.cred!.minted!.account, 'ann@example.com');
  assert.deepEqual(hand[0].body.cred!.keys, { GMAIL_EXTRA_KEY: 'gmail-extra-key-value' });
  assert.equal(hand[0].body.cred!.def, '5ea1ed00def00001');
  assert.ok(!JSON.stringify(hand[0].body).includes('refresh'), 'no refresh token reaches the gateway');
  assert.ok(!JSON.stringify(v.accessOf(g.id)).includes('refresh'), 'nor the service');
  // A second device that comes later: approved already.
  assert.throws(() => sl.claimLogin('ann', lg.id, lg.rev, 'mac', who('computer')), /already|another device/);
  // The gateway restarted: Taskdesk hands it over again and the call goes through.
  restarted = true;
  const again = (await handleVaultMcp(t.id, 'gmail', { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'search_mail', arguments: {} } })) as { result?: { content: { text: string }[] } };
  assert.equal(again.result?.content[0].text, 'ran');
  // The access token ends: the phone refreshes again without asking, the call goes on with the new one.
  ending = true;
  const later = (await handleVaultMcp(t.id, 'gmail', { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'search_mail', arguments: {} } })) as { result?: { content: { text: string }[] } };
  assert.equal(later.result?.content[0].text, 'ran');
  assert.equal(v.accessOf(g.id)!.cred!.minted!.accessToken, 'AT-2');
  assert.equal(seen.filter((x) => x.url === '/u/ann/grant').at(-1)!.body.cred!.minted!.accessToken, 'AT-2');
  // Its end: gone from memory, the gateway drops it, the phone drops what it held.
  v.end('ann', g.id);
  assert.equal(v.accessOf(g.id), null);
  await until('the gateway told to drop it', () => seen.some((x) => x.url === '/u/ann/grant' && x.body.drop === true && x.body.id === g.id), 5000);
  assert.equal(holding.has(lg.id), false);
  assert.ok(!onDisk(data).includes('AT-1') && !onDisk(data).includes(TOKEN), 'never on disk');
});

test('a device that does not refresh later in the approval: the access ends and the next call asks again', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'drive')!, reason: 'read files' });
  const lg = sl.getLoginGrant(g.linked!)!;
  await approveOn('ann', lg, 'phone');
  assert.equal(v.getGrant(g.id)!.state, 'active');
  // Nothing holds it (the phone was suspended): no answer in time.
  const { remintFor } = cs;
  const orig = sl.REMINT_MS;
  assert.equal(await Promise.race([remintFor(v.getGrant(g.id)!), new Promise((r) => setTimeout(() => r('waiting'), 50))]), 'waiting');
  sl.forgetMint(lg.id);
  await until('the approval ends', () => v.getGrant(g.id)!.state !== 'active', 5000);
  assert.ok(orig > 0);
});

test('a denial on the device denies the task request; closing the task request closes the key request', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, reason: 'read mail' });
  sl.denyLogin('ann', g.linked!);
  assert.equal(v.getGrant(g.id)!.state, 'denied');
  const g2 = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, mode: 'write', reason: 'send mail' });
  v.endTaskGrants(t.id);
  assert.equal(sl.getLoginGrant(g2.linked!)!.state, 'denied');
  // The phone apps read every `mint` in their list as the device's boxes, and one they cannot read drops the whole
  // list: a request that is over carries none, so an open one next to it still shows and approves.
  const g3 = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, reason: 'read again' });
  const view = sl.phoneView('ann').grants as unknown as { id: string; state: string; mint?: Record<string, unknown> | null }[];
  for (const id of [g.linked!, g2.linked!]) assert.equal(view.find((x) => x.id === id)!.mint, undefined, 'a denied request: no mint');
  const open = view.find((x) => x.id === g3.linked!)!;
  assert.equal(open.state, 'pending');
  assert.ok(cm.readMint(open.mint), 'the open one: the boxes the phone reads');
  for (const x of view) if (x.mint) for (const k of ['vault', 'item', 'name', 'box', 'keep']) assert.ok(k in x.mint, `every mint the phone gets has ${k}`);
});

test('the computer approves the same way; a rotated refresh token is sealed again on the device, in place, without history', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, reason: 'read mail' });
  const lg = sl.getLoginGrant(g.linked!)!;
  const before = cs.credItem('ann', 'gmail')!;
  provider.rotate = true;
  await approveOn('ann', lg, 'computer');
  provider.rotate = false;
  assert.equal(v.getGrant(g.id)!.state, 'active');
  const after = cs.credItem('ann', 'gmail')!;
  assert.equal(after.item.id, before.item.id, 'the same item');
  assert.equal(after.item.history, undefined, 'the old refresh token is not kept');
  // The phone opens the new one with its own copy (the computer may be off next time).
  const now = signinValue('ann', 'gmail', 'phone');
  assert.match(now.mint.refreshToken, /^RT-rotated-/);
  assert.equal(JSON.parse(now.files[0].content).refresh_token, now.mint.refreshToken, 'the token file too, for "Fills at once"');
  assert.ok(!onDisk(data).includes(now.mint.refreshToken), 'never in the clear on the server');
  v.end('ann', g.id);
});

test('a refresh that fails on the device ends the request with the reason; nothing is replaced', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, reason: 'read mail' });
  const lg = sl.getLoginGrant(g.linked!)!;
  const was = JSON.stringify(cs.credItem('ann', 'gmail')!.item.fields);
  provider.fail = 'invalid_grant';
  await assert.rejects(approveOn('ann', lg, 'phone'), /sign the connector in again/);
  provider.fail = '';
  sl.failLogin('ann', lg.id, 'invalid_grant: sign in again', 'phone');
  assert.equal(v.getGrant(g.id)!.state, 'ended');
  assert.equal(JSON.stringify(cs.credItem('ann', 'gmail')!.item.fields), was);
});

/** "Try again" on the phone (mobile.ts): the key request it shows then. */
async function tryAgain(login: string) {
  const { vaultRoute } = await import('./mobile.ts');
  const srv = http.createServer((req, res) => void vaultRoute({ person: 'ann', actor: { kind: 'person', person: 'ann' } }, req, res, 'POST', ['api', 'vault', 'logins', login, 'retry']));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const r = (await (await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}`, { method: 'POST' })).json()) as { grant?: { id: string }; error?: string };
  srv.close();
  return sl.getLoginGrant(r.grant?.id ?? assert.fail(r.error))!;
}

/** Ann's access in this chat. */
const accessIn = (taskId: string) => v.grantsOf('ann').find((g) => g.taskId === taskId && g.state === 'active');

test('Try again on the phone after a failure asks for the connector again, as often as it fails', async () => {
  const ask = (person = 'ann') => v.request({ person, taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'gmail')!, reason: 'read mail' });
  let t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  let login = sl.getLoginGrant(ask().linked!)!;
  for (let i = 0; i < 5; i++) {
    sl.failLogin('ann', login.id, 'no network', 'phone');
    login = await tryAgain(login.id);
  }
  await approveOn('ann', login, 'phone');
  assert.ok(accessIn(t.id), 'the chat has its access');
  v.endTaskGrants(t.id);
  // The agent asked again by itself before the tap: the tap is for that request, not for a teammate's in the same chat.
  t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const first = ask();
  sl.failLogin('ann', first.linked!, 'no network', 'phone');
  ask('cid');
  const own = ask();
  await approveOn('ann', await tryAgain(first.linked!), 'phone');
  assert.equal(accessIn(t.id)?.id, own.id);
  v.endTaskGrants(t.id);
});

test('back to "Fills at once" needs a device: it hands the sign-in over whole, then the kit has it in the clear', async () => {
  const lg = cs.unsealConnector(kp('ann'), 'gmail');
  assert.ok(cs.unsealing('ann', 'gmail'));
  assert.equal(lg.mint?.reveal, true);
  assert.equal(kits.ann.gmail.bundle, null, 'nothing before the approval');
  await approveOn('ann', lg, 'phone');
  await until('the kit has it back', () => kits.ann.gmail.level === 'free', 5000);
  assert.match(String(kits.ann.gmail.bundle!.mint && (kits.ann.gmail.bundle!.mint as { refreshToken: string }).refreshToken), /^RT-rotated-/, 'the newest refresh token');
  assert.equal(cs.credItem('ann', 'gmail'), null, 'the sealed item is gone');
  assert.equal(cs.sealOf('ann', 'gmail'), 'none');
  assert.equal(s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.level, 'free');
  assert.equal(s.serverSecret('ann', 'GMAIL_EXTRA_KEY'), 'gmail-extra-key-value');
  assert.ok(!v.kitAccountsOf('ann').some((a) => a.connector === 'gmail'));
  // And to "Asks you" again: sealed again.
  kits.ann.gmail.level = 'approval';
  v.setKitAsk('ann', 'gmail', true);
  assert.equal(await cs.sealConnector(kp('ann'), 'gmail'), 'sealed');
  assert.equal(s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.level, 'approval');
});

test('a sign-in sealed before (in the vault that asks): its next request moves it into "Connector sign-ins" on the device', async () => {
  // As the earlier way left it: the sign-in an item of "Keys (asks you)", whose key a device releases for API keys.
  const keys = s.secretsVault('ann', 'approval');
  const old = pw.putItem('ann', keys.slug, { kind: 'secret', title: 'drive sign-in', value: JSON.stringify(fresh(`${TOKEN}-old`)), secret: { name: 'drive', service: s.CRED_SERVICE } }, undefined, Date.now(), true);
  const was = cs.credItem('ann', 'drive')!;
  pw.deleteItem('ann', was.vault.slug, was.item.id, false);
  assert.equal(cs.credItem('ann', 'drive')!.item.id, old.id);
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'drive')!, reason: 'read files' });
  const lg = sl.getLoginGrant(g.linked!)!;
  assert.equal(lg.mint?.vault, keys.slug);
  assert.ok(lg.mint?.moveTo, 'it moves');
  assert.deepEqual(lg.vaults, [], 'its vault\'s key is not released for it');
  // A second chat asks for the same sign-in before the first approval moved it.
  const t2 = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g2 = v.request({ person: 'ann', taskId: t2.id, taskTitle: 'y', account: v.kitAccountsOf('ann').find((a) => a.connector === 'drive')!, reason: 'read more files' });
  assert.equal(sl.getLoginGrant(g2.linked!)!.mint?.vault, keys.slug);
  // A third chat's approval failed before the move: Try again asks for the sign-in where it is by then.
  const t3 = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g3 = v.request({ person: 'ann', taskId: t3.id, taskTitle: 'z', account: v.kitAccountsOf('ann').find((a) => a.connector === 'drive')!, reason: 'read files too' });
  sl.failLogin('ann', g3.linked!, 'no network', 'phone');
  await approveOn('ann', lg, 'computer');
  assert.equal(v.accessOf(g.id)!.cred!.minted!.accessToken.startsWith('AT-'), true);
  const now = cs.credItem('ann', 'drive')!;
  assert.equal(now.vault.level, 'never');
  assert.equal(now.item.id, lg.mint!.moveTo?.id ?? now.item.id);
  assert.equal(pw.itemsOf('ann', keys.slug).some((i: { id: string }) => i.id === old.id), false, 'the old item went');
  assert.equal(signinValue('ann', 'drive').mint.refreshToken, `${TOKEN}-old-refresh`);
  // The second request points where the sign-in is now (no move of its own), so the phone gets its boxes and approves.
  const lg2 = sl.getLoginGrant(g2.linked!)!;
  assert.deepEqual({ vault: lg2.mint?.vault, id: lg2.mint?.id, moveTo: lg2.mint?.moveTo }, { vault: now.vault.slug, id: now.item.id, moveTo: undefined });
  assert.ok(cm.readMint((sl.phoneView('ann').grants.find((x) => x.id === lg2.id) as unknown as { mint: unknown }).mint), 'the phone gets its boxes');
  await approveOn('ann', lg2, 'phone');
  assert.equal(v.accessOf(g2.id)!.cred!.minted!.accessToken.startsWith('AT-'), true);
  assert.equal(cs.credItem('ann', 'drive')!.item.id, now.item.id, 'still the one sign-in');
  await approveOn('ann', await tryAgain(g3.linked!), 'phone');
  assert.ok(accessIn(t3.id));
  v.end('ann', g.id);
  v.end('ann', g2.id);
  v.endTaskGrants(t3.id);
});

test('a sign-in sealed before it carried a mint part: the device builds it from the token file, mints and moves it', async () => {
  // As the seals before the device minted left it: no `mint`, only the kit's Google token file (with its client).
  const keys = s.secretsVault('ann', 'approval');
  const t0 = `${TOKEN}-nomint`;
  const bare = { v: 1, def: '5ea1ed00def00001', files: [{ env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'ann@example.com.json', content: JSON.stringify({ token: t0, refresh_token: `${t0}-refresh`, token_uri: TOKEN_URL, client_id: 'cid', client_secret: 'installed-app-secret', scopes: ['mail.read'] }) }] };
  const old = pw.putItem('ann', keys.slug, { kind: 'secret', title: 'drive sign-in', value: JSON.stringify(bare), secret: { name: 'drive', service: s.CRED_SERVICE } }, undefined, Date.now(), true);
  const was = cs.credItem('ann', 'drive')!;
  pw.deleteItem('ann', was.vault.slug, was.item.id, false);
  assert.equal(cs.credItem('ann', 'drive')!.item.id, old.id);
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'drive')!, reason: 'read files' });
  const lg = sl.getLoginGrant(g.linked!)!;
  assert.ok(lg.mint?.moveTo, 'it moves');
  const before = provider.refreshed.length;
  await approveOn('ann', lg, 'phone');
  assert.equal(v.accessOf(g.id)!.cred!.minted!.accessToken.startsWith('AT-'), true, 'approved with a minted token, not "nothing to refresh with"');
  assert.deepEqual(provider.refreshed.slice(before), [`${t0}-refresh`], 'refreshed with the token file\'s refresh token');
  const now = cs.credItem('ann', 'drive')!;
  assert.equal(now.vault.level, 'never');
  assert.equal(pw.itemsOf('ann', keys.slug).some((i: { id: string }) => i.id === old.id), false, 'the old item went');
  const sealedNow = signinValue('ann', 'drive');
  assert.equal(sealedNow.mint.kind, 'oauth');
  assert.equal(sealedNow.mint.refreshToken, `${t0}-refresh`);
  assert.equal(sealedNow.mint.account, 'ann@example.com');
  v.end('ann', g.id);
});

test('a device linked later opens it; a removed one does not; with none left it needs a new sign-in', async () => {
  // Bea starts with the computer only.
  sl.registerComputerKey('bea', { publicKey: macPub, host: 'Mac' });
  kits.bea = { notion: { bundle: fresh(`${TOKEN}-bea`), level: 'approval', keys: [] } };
  v.setKitAsk('bea', 'notion', true);
  assert.equal(await cs.sealConnector(kp('bea'), 'notion'), 'sealed');
  const it = cs.credItem('bea', 'notion')!;
  assert.deepEqual(cs.keepsOn('bea', it.vault), ['computer']);
  // The phone is linked: the computer seals its copies to the phone key (pwstore.ts macShareNeeds / setKeepPhone).
  sl.setPhoneKey('bea', phonePub, undefined);
  const need = pw.macShareNeeds('bea').find((x) => x.slug === it.vault.slug)!;
  const token = sealed.open(mac.getPrivateKey(), macPub, need.keepMac, sealed.aadFor('keep', 'bea', it.vault.slug));
  pw.setKeepPhone('bea', { [it.vault.slug]: { keep: sealed.seal(phonePub, token, sealed.aadFor('keep', 'bea', it.vault.slug)) } });
  assert.deepEqual(cs.keepsOn('bea', cs.credItem('bea', 'notion')!.vault), ['phone', 'computer']);
  // The phone approves a task.
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'bea' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'bea', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('bea')[0], reason: 'read pages' });
  await approveOn('bea', sl.getLoginGrant(g.linked!)!, 'phone');
  assert.equal(v.getGrant(g.id)!.state, 'active');
  v.end('bea', g.id);
  // A healthy seal reports signed in; a failed "Sign in again" (googlesignin.ts) shows on the row until one succeeds.
  const healthy = { connectors: [{ name: 'notion', kind: 'login', state: 'ok' as const, signedIn: true, level: 'approval' as const, sealed: true }] } as unknown as Parameters<typeof L.withSeal>[0];
  assert.equal(cs.sealOf('bea', 'notion'), 'sealed');
  assert.equal(L.summarize(L.withSeal(healthy, 'bea'), []).connectors[0].state, 'ok');
  L.noteSignin('bea', 'notion', 'Google did not finish the sign-in in time. Try again.');
  const failedRow = L.summarize(L.withSeal(healthy, 'bea'), []).connectors[0];
  assert.equal(failedRow.state, 'needs-login');
  assert.equal(failedRow.error, `${L.SIGNIN_FAILED}Google did not finish the sign-in in time. Try again.`);
  assert.equal(failedRow.sealed, true, 'its seal still works');
  L.noteSignin('bea', 'notion', null);
  assert.equal(L.summarize(L.withSeal(healthy, 'bea'), []).connectors[0].state, 'ok');
  // The computer is removed: its copies go, the phone still opens it.
  sl.removeMacKey('bea');
  assert.deepEqual(cs.keepsOn('bea', cs.credItem('bea', 'notion')!.vault), ['phone']);
  // The phone is replaced by another one (the old one is gone): nothing opens it any more.
  const other = createECDH('prime256v1');
  other.generateKeys();
  sl.setPhoneKey('bea', other.getPublicKey().toString('base64'), undefined, true);
  assert.equal(cs.sealOf('bea', 'notion'), 'locked');
  const status = { connectors: [{ name: 'notion', kind: 'login', state: 'ok' as const, signedIn: true, level: 'approval' as const, sealed: true }] } as unknown as Parameters<typeof L.withSeal>[0];
  const row = L.summarize(L.withSeal(status, 'bea'), []).connectors[0];
  assert.equal(row.state, 'needs-login');
  assert.equal(row.error, cs.LOCKED);
  assert.equal(row.canLogin, true);
  assert.throws(() => v.request({ person: 'bea', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('bea')[0], reason: 'read pages' }), /no longer linked/);
  // A new sign-in in the clear is sealed again to the device there is now (the old seal is replaced).
  kits.bea.notion.bundle = fresh(`${TOKEN}-bea-2`);
  assert.equal(await cs.sealWaiting(kp('bea'), [{ name: 'notion', level: 'approval', clear: true }]), true);
  assert.equal(cs.sealOf('bea', 'notion'), 'sealed');
});

test('a connector with keys only: its own keys are sealed with it (a shared one stays), and an approval brings them', async () => {
  s.putSecret('ann', { name: 'LINEAR_ONLY_KEY', value: 'lin-only-value' });
  s.putSecret('ann', { name: 'SHARED_KEY', value: 'shared-value' });
  kits.ann.linear = { bundle: null, level: 'approval', keys: ['LINEAR_ONLY_KEY', 'SHARED_KEY'], shared: ['SHARED_KEY'] };
  v.setKitAsk('ann', 'linear', true);
  assert.equal(await cs.sealWaiting(kp('ann'), [{ name: 'gmail', level: 'approval', sealed: true }, { name: 'drive', level: 'approval', sealed: true }, { name: 'linear', level: 'approval', clear: true }]), true);
  assert.equal(cs.sealOf('ann', 'linear'), 'sealed');
  assert.equal(kits.ann.linear.sealed, true, 'marked sealed in the kit');
  assert.equal(s.findSecret('ann', 'LINEAR_ONLY_KEY')!.vault.level, 'approval');
  assert.equal(s.findSecret('ann', 'SHARED_KEY')!.vault.level, 'free', 'a connector that does not ask uses it too');
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' } as Parameters<typeof store.createTask>[0]);
  const g = v.request({ person: 'ann', taskId: t.id, taskTitle: 'x', account: v.kitAccountsOf('ann').find((a) => a.connector === 'linear')!, reason: 'list issues' });
  const lg = sl.getLoginGrant(g.linked!)!;
  assert.deepEqual(lg.items.map((i) => i.title), ['LINEAR_ONLY_KEY']);
  assert.equal(lg.mint, undefined, 'an API key: nothing to mint');
  const slug = s.findSecret('ann', 'LINEAR_ONLY_KEY')!.vault.slug;
  await sl.approveLogin('ann', lg.id, { [slug]: release('ann', slug, 'phone') }, lg.rev);
  const cred = v.accessOf(g.id)!.cred!;
  assert.deepEqual(cred.keys, { LINEAR_ONLY_KEY: 'lin-only-value' });
  assert.equal(cred.def, 'def-linear', 'bound to the connector it was sealed for');
  v.end('ann', g.id);
});

test('an unseal that cannot write keeps it sealed', async () => {
  const real = kits.ann.gmail;
  const failing = { ...real };
  kits.ann.gmail = failing;
  cs._setIo({
    kit: async (p, args, stdin) => {
      if (args[0] === 'cred' && args[1] === 'import') throw new Error('changed since its sign-in was sealed');
      if (args[0] === 'level') return ((kits[p.id][args[1]].level = args[2]), '');
      throw new Error(`kit ${args.join(' ')} ${stdin ?? ''}`);
    },
  });
  const un = cs.unsealConnector(kp('ann'), 'gmail');
  await approveOn('ann', un, 'phone');
  await until('the unseal gave up', () => !cs.unsealing('ann', 'gmail') && failing.level === 'approval', 5000);
  assert.equal(cs.sealOf('ann', 'gmail'), 'sealed');
  assert.ok(cs.credItem('ann', 'gmail'));
  assert.equal(s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.level, 'approval');
});

test('a seal the kit no longer has (removed, level set in a terminal) is forgotten on the next read', async () => {
  assert.equal(cs.sealOf('ann', 'drive'), 'sealed');
  assert.equal(await cs.sealWaiting(kp('ann'), [{ name: 'gmail', level: 'approval', sealed: true }, { name: 'linear', level: 'approval', sealed: true }]), true);
  assert.equal(cs.sealOf('ann', 'drive'), 'none');
  assert.equal(cs.credItem('ann', 'drive'), null);
  assert.equal(cs.sealOf('ann', 'gmail'), 'sealed', 'the others stay');
});

test('a connector renamed while sealed stays sealed and signed in under its new name: the same vault item, renamed', async () => {
  const item = cs.credItem('ann', 'gmail')!.item.id;
  assert.equal(await cs.sealWaiting(kp('ann'), [{ name: 'gmail-work', level: 'approval', sealed: true, was: ['gmail'] }, { name: 'linear', level: 'approval', sealed: true }]), true);
  assert.equal(cs.sealOf('ann', 'gmail-work'), 'sealed');
  assert.equal(cs.credItem('ann', 'gmail-work')!.item.id, item, 'kept, not sealed again or deleted');
  assert.equal(cs.credItem('ann', 'gmail'), null);
  assert.equal(cs.sealOf('ann', 'gmail'), 'none');
  assert.equal(s.findSecret('ann', 'GMAIL_EXTRA_KEY')!.vault.level, 'approval', 'its keys stay at "Asks you"');
});

test('unsealable "Asks you" connector (e.g. github) approves on the computer (Touch ID) as well as the phone', async () => {
  v.syncKitAsks('ann', ['gmail', 'linear', 'github']);
  assert.equal(cs.sealOf('ann', 'github'), 'none');
  const acc = v.accountOfConnector('ann', 'github')!;
  const g = v.request({ person: 'ann', taskId: 't-gh-1', taskTitle: 'Open PR', account: acc, mode: 'read', reason: 'list PRs', minutes: 10 });
  assert.ok(g.linked, 'linked to a device-approvable secret grant instead of phone-only');
  const lg = sl.getLoginGrant(g.linked!)!;
  assert.equal(lg.kind, 'secret');
  const ask = sl.macAskOf(lg)!;
  assert.ok(ask, 'computer can open the vault release copy');
  assert.equal(ask.items[0].title, 'github (read only)');

  // Wrong token is rejected even though no secret item value is read.
  const failed = await sl.approveLogin('ann', lg.id, { [lg.vaults[0]]: 'not-the-real-vault-token-at-all' }, lg.rev);
  assert.equal(failed.state, 'ended');
  assert.equal(failed.endedBy, 'error');
  assert.deepEqual(v.connectorResults('ann', failed.id), [{ name: 'github', mode: 'read', state: 'ended' }]);
  assert.equal(v.getGrant(g.id)!.state, 'ended');
  assert.equal(v.getGrant(g.id)!.endedBy, 'error');

  // Real Mac Touch ID release token approves the grant and mints a gateway token without a sealed cred.
  const g2 = v.request({ person: 'ann', taskId: 't-gh-2', taskTitle: 'Open PR', account: acc, mode: 'write', reason: 'merge PR', minutes: 10 });
  const lg2 = sl.getLoginGrant(g2.linked!)!;
  assert.equal(sl.macAskOf(lg2)!.items[0].title, 'github (read and write)');
  await sl.approveLogin('ann', lg2.id, { [lg2.vaults[0]]: release('ann', lg2.vaults[0], 'computer') }, lg2.rev);
  assert.equal(v.getGrant(g2.id)!.state, 'active');
  const access = v.accessOf(g2.id)!;
  assert.ok(access.token);
  assert.equal(access.cred, undefined);
  assert.equal(sl.getLoginGrant(lg2.id)!.endedBy, 'used');

  // Denial on the device denies the task grant.
  const g3 = v.request({ person: 'ann', taskId: 't-gh-3', taskTitle: 'Open PR', account: acc, mode: 'read', reason: 'list PRs', minutes: 10 });
  sl.denyLogin('ann', g3.linked!, 'mac');
  assert.equal(v.getGrant(g3.id)!.state, 'denied');
});
