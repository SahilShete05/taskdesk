import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vault-'));
const v = await import('./vault.ts');
const { allowed, vaultRoute } = await import('./mobile.ts');
const { callSummary } = await import('./vaultmcp.ts');

const TOKEN = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.fake-access-token';

function fresh(write = false) {
  v._reset();
  return v._addAccount('alice', 'microsoft', 'Someone@Live.de', { write }); // private-scan: allow sample consumer-mail address
}

test('accounts: one per address, each with its own connector name', () => {
  const a = fresh();
  assert.equal(a.email, 'someone@live.de'); // private-scan: allow sample consumer-mail address
  assert.equal(a.connector, 'microsoft-someone');
  assert.equal(v._addAccount('alice', 'microsoft', 'someone@live.de', { write: true }).id, a.id); // private-scan: allow sample consumer-mail address
  assert.equal(v.findAccount('alice', 'someone@live.de')?.write, true); // private-scan: allow sample consumer-mail address
  assert.equal(v._addAccount('alice', 'google', 'me@acme.example').connector, 'google-acme');
  assert.equal(v._addAccount('alice', 'google', 'x@gmail.com', { label: 'Privat' }).connector, 'google-privat'); // private-scan: allow sample consumer-mail address
  assert.throws(() => v._addAccount('alice', 'yahoo', 'x@y.z'));
  assert.equal(v.accountOfConnector('alice', 'google-acme')?.email, 'me@acme.example');
  assert.equal(v.accountOfConnector('bob', 'google-acme'), undefined);
});

test('a request waits for the phone; approve gives a time-boxed access, the token never leaves memory', async () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Steuer', account: acc, reason: 'Find the tax office letter', minutes: 15 });
  assert.equal(g.mode, 'read');
  const waiting = v.waitFor(g.id, 5000);
  v.approve('alice', g.id, TOKEN, 3600, 'Mail.Read');
  const after = await waiting;
  assert.equal(after?.state, 'active');
  assert.ok(after!.until! - Date.now() <= 15 * 60_000 + 50);
  assert.equal(v.accessOf(g.id)?.token, TOKEN);
  assert.ok(!fs.readFileSync(v._file, 'utf8').includes(TOKEN));
  assert.ok(!JSON.stringify(v.grantsOf('alice')).includes(TOKEN));
  assert.throws(() => v.end('bob', g.id));
  // Read covers read only; the grant is this task's only.
  assert.equal(v.activeGrant('t1', acc.id, 'read', 'alice')?.id, g.id);
  assert.equal(v.activeGrant('t1', acc.id, 'write', 'alice'), undefined);
  assert.equal(v.activeGrant('t2', acc.id, 'read', 'alice'), undefined);
  v.end('alice', g.id);
  assert.equal(v.accessOf(g.id), null);
});

test('write needs an account added with writing on', () => {
  const ro = fresh(false);
  assert.throws(() => v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: ro, mode: 'write', reason: 'send a mail' }), /may only be read/);
  const rw = fresh(true);
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: rw, mode: 'write', reason: 'send a mail' });
  v.approve('alice', g.id, TOKEN, 3600);
  assert.equal(v.activeGrant('t1', rw.id, 'read', 'alice')?.id, g.id);
  assert.equal(v.activeGrant('t1', rw.id, 'write', 'alice')?.id, g.id);
});

test('the access ends at the shorter of the request and the token lifetime', () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail', minutes: 60 });
  v.approve('alice', g.id, TOKEN, 600);
  assert.ok(g.until! - Date.now() <= 9 * 60_000 + 50);
  v.sweep(g.until! + 1);
  assert.equal(v.getGrant(g.id)?.state, 'ended');
});

test('a restart forgets every token: approved grants are over, open requests stay open', async () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail' });
  v.approve('alice', g.id, TOKEN, 3600);
  const open = v.request({ person: 'alice', taskId: 't2', taskTitle: 'y', account: acc, reason: 'read another mail' });
  const again = await import(`./vault.ts?again=${Date.now()}`);
  assert.equal(again.getGrant(g.id)?.state, 'ended');
  assert.equal(again.getGrant(g.id)?.endedBy, 'restart');
  assert.equal(again.getGrant(open.id)?.state, 'pending');
  // Approved after the restart: the access works as always.
  again.approve('alice', open.id, TOKEN, 3600);
  assert.equal(again.accessOf(open.id)?.token, TOKEN);
});

test('an open request never runs out; it closes when its task is archived, deleted or handed over', () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail' });
  v.sweep(Date.now() + 12 * 3600_000);
  assert.equal(v.getGrant(g.id)?.state, 'pending');
  assert.equal(v.pendingGrant('t1', acc.id, 'read', 'alice')?.id, g.id);
  const other = v.request({ person: 'alice', taskId: 't2', taskTitle: 'y', account: acc, reason: 'read another mail' });
  assert.equal(v.endTaskGrants('t1'), 1);
  assert.equal(v.getGrant(g.id)?.state, 'expired');
  assert.equal(v.getGrant(g.id)?.endedBy, 'task');
  assert.throws(() => v.approve('alice', g.id, TOKEN, 3600), /expired already/);
  assert.equal(v.getGrant(other.id)?.state, 'pending');
});

test('providers: sign-in scopes per mode, personal Microsoft accounts on the consumers authority', () => {
  const [ms, g] = v.providers({ TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'abc', TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com' });
  assert.match(ms.tokenUrl, /\/consumers\//);
  assert.ok(ms.signIn.read.includes('offline_access') && ms.signIn.read.includes('Files.Read') && !ms.signIn.read.includes('ReadWrite'));
  assert.ok(ms.signIn.write.includes('Mail.Send'));
  assert.equal(g.redirectUri, 'com.googleusercontent.apps.123-abc:/oauthredirect');
  assert.ok(g.access.read.includes('drive.readonly') && !g.access.read.includes('auth/drive '));
  // Apps Script and Gmail settings only with writing (the phones check read-only tokens against their own read list).
  for (const s of ['script.projects', 'script.scriptapp', 'gmail.settings.basic']) {
    assert.ok(g.access.write.includes(`auth/${s}`) && g.signIn.write.includes(`auth/${s}`), s);
    assert.ok(!g.access.read.includes('auth/script') && !g.signIn.read.includes(`auth/${s}`), s);
  }
  assert.deepEqual(v.providers({ TASKDESK_CLOUD_CLIENTS: 'off' }), []);
});

test("providers: the Cloud's Google client from the operator's file, the server's own wins, off turns it off", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gclient-'));
  const file = path.join(dir, 'google.json');
  const shipped = '100-phone.apps.googleusercontent.com';
  fs.writeFileSync(file, JSON.stringify({ phone: shipped }));
  // A self-hosted server (no operator file): no Google without a client of its own.
  assert.deepEqual(v.providers({ TASKDESK_OAUTH_DIR: path.join(dir, 'nope') }), []);
  const on = { TASKDESK_OAUTH_DIR: dir };
  const [g] = v.providers(on);
  assert.equal(g.id, 'google');
  assert.equal(g.clientId, shipped);
  assert.equal(g.redirectUri, 'com.googleusercontent.apps.100-phone:/oauthredirect');
  assert.equal(v.providers(on, 'android')[0].clientId, shipped);
  assert.equal(v.providers({ ...on, TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-own.apps.googleusercontent.com' })[0].clientId, '123-own.apps.googleusercontent.com');
  assert.deepEqual(v.providers({ ...on, TASKDESK_VAULT_GOOGLE_CLIENT_ID: 'off' }), []);
  assert.deepEqual(v.providers({ ...on, TASKDESK_GOOGLE_CLIENT: 'off' }), []);
  assert.deepEqual(v.providers({ ...on, TASKDESK_CLOUD_CLIENTS: 'off' }), []);
});

test("providers: the Cloud's Microsoft app from the operator's file, the server's own wins, off turns it off", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msclient-'));
  const app = '00000000-0000-4000-8000-000000000001';
  fs.writeFileSync(path.join(dir, 'microsoft.json'), JSON.stringify({ phone: app }));
  assert.deepEqual(v.providers({ TASKDESK_OAUTH_DIR: path.join(dir, 'nope') }), []);
  const on = { TASKDESK_OAUTH_DIR: dir, TASKDESK_APNS_TOPIC: 'com.example.ios' };
  const [ms] = v.providers(on);
  assert.equal(ms.id, 'microsoft');
  assert.equal(ms.clientId, app);
  assert.equal(ms.redirectUri, 'msauth.com.example.ios://auth');
  assert.equal(v.providers(on, 'android')[0].redirectUri, 'msauth.dev.taskdesk.mobile://auth');
  assert.equal(v.providers({ ...on, TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'own' })[0].clientId, 'own');
  assert.deepEqual(v.providers({ ...on, TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'off' }), []);
  assert.deepEqual(v.providers({ ...on, TASKDESK_MICROSOFT_CLIENT: 'off' }), []);
  assert.deepEqual(v.providers({ ...on, TASKDESK_CLOUD_CLIENTS: 'off' }), []);
});

test('providers: the Android app gets its own redirects', () => {
  const env = { TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'abc', TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-ios.apps.googleusercontent.com', TASKDESK_APNS_TOPIC: 'com.example.ios' };
  const [ms, g] = v.providers(env, 'android');
  assert.equal(ms.redirectUri, 'msauth.dev.taskdesk.mobile://auth');
  assert.equal(g.redirectUri, 'com.googleusercontent.apps.123-ios:/oauthredirect');
  const [ms2, g2] = v.providers({ ...env, TASKDESK_ANDROID_PACKAGE: 'com.example.android', TASKDESK_VAULT_GOOGLE_ANDROID_CLIENT_ID: '456-and.apps.googleusercontent.com' }, 'android');
  assert.equal(ms2.redirectUri, 'msauth.com.example.android://auth');
  assert.equal(g2.clientId, '456-and.apps.googleusercontent.com');
  assert.equal(g2.redirectUri, 'com.googleusercontent.apps.456-and:/oauthredirect');
  assert.equal(v.providers(env)[0].redirectUri, 'msauth.com.example.ios://auth');
});

test('call summary for the phone: tool and its first arguments, no account noise', () => {
  assert.equal(callSummary('search_drive_files', { user_google_email: 'x@y', query: 'Steuer 2025', page_size: 10 }), 'search_drive_files (query: Steuer 2025, page_size: 10)');
  // Short enough for a Touch ID sheet: a list says how many, a long value is cut.
  assert.equal(callSummary('batch_modify_gmail_message_labels', { thread_ids: ['a', 'b', 'c', 'd'], remove_label_ids: ['INBOX'] }), 'batch_modify_gmail_message_labels (thread_ids: 4 items, remove_label_ids: ["INBOX"])');
  assert.equal(callSummary('send', { body: 'x'.repeat(80) }), `send (body: ${'x'.repeat(39)}…)`);
});

test('calls from before connectors come out in the new form (tool, ok/error)', async () => {
  fs.writeFileSync(v._file, JSON.stringify({ accounts: {}, grants: [{ id: 'grant_old', person: 'alice', taskId: 't', taskTitle: 'x', account: 'a', access: 'read', reason: 'r', minutes: 5, createdAt: 1, state: 'ended', calls: [{ at: 2, path: 'v1.0/me/messages', status: 200, bytes: 9 }, { at: 3, path: 'v1.0/me/x', status: 401, bytes: 1 }] }] }));
  const again = await import(`./vault.ts?old=${Date.now()}`);
  const g = again.getGrant('grant_old');
  assert.equal(g?.mode, 'read');
  assert.deepEqual(g?.calls, [{ at: 2, tool: 'v1.0/me/messages', status: 'ok' }, { at: 3, tool: 'v1.0/me/x', status: 'error' }]);
});

test('approve exists only on the phone listener, not in the app API allowlist', async () => {
  assert.equal(allowed('POST', ['api', 'vault', 'grants', 'x', 'approve']), false);
  v._reset();
  const g = v.request({ person: '', taskId: 't1', taskTitle: 'x', account: v._addAccount('', 'microsoft', 'a@b.example'), reason: 'read one mail' });
  const res = await new Promise<{ status: number; body: string }>((resolve) => {
    const srv = http.createServer((req, r) => vaultRoute({ person: null, actor: { kind: 'system' } }, req, r, 'POST', ['api', 'vault', 'grants', g.id, 'approve']));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method: 'POST', host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => {
          srv.close();
          resolve({ status: r.statusCode ?? 0, body: b });
        });
      });
      req.end(JSON.stringify({ accessToken: TOKEN, expiresIn: 3600 }));
    });
  });
  assert.equal(res.status, 200);
  assert.ok(!res.body.includes(TOKEN));
  assert.equal(v.getGrant(g.id)?.state, 'active');
});

/** One POST to the phone listener's vault route. */
function phonePost(parts: string[], body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, r) => vaultRoute({ person: null, actor: { kind: 'system' } }, req, r, 'POST', parts));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method: 'POST', host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => {
          srv.close();
          resolve({ status: r.statusCode ?? 0, json: JSON.parse(b || '{}') });
        });
      });
      req.end(JSON.stringify(body));
    });
  });
}

test('a failed approval on the phone ends the request with why (not denied); Try again asks once more', async () => {
  assert.equal(allowed('POST', ['api', 'vault', 'grants', 'x', 'fail']), false);
  assert.equal(allowed('POST', ['api', 'vault', 'logins', 'x', 'fail']), false);
  v._reset();
  const g = v.request({ person: '', taskId: 't1', taskTitle: 'x', account: v._addAccount('', 'microsoft', 'a@b.example'), reason: 'read one mail' });
  const waiting = v.waitFor(g.id, 5000);
  const res = await phonePost(['api', 'vault', 'grants', g.id, 'fail'], { error: 'invalid_grant: AADSTS70008 the refresh token has expired' });
  assert.equal(res.status, 200);
  assert.equal(res.json.retry, false);
  const after = await waiting;
  assert.equal(after?.state, 'ended');
  assert.equal(after?.endedBy, 'error');
  assert.match(after?.error ?? '', /sign in again on the phone/);
  // A deny afterwards changes nothing.
  assert.equal(v.deny('', g.id).state, 'ended');
  const again = await phonePost(['api', 'vault', 'grants', g.id, 'retry'], {});
  const id = (again.json.grant as { id: string }).id;
  assert.notEqual(id, g.id);
  assert.equal(v.getGrant(id)?.state, 'pending');
  assert.equal(v.getGrant(id)?.retryOf, g.id);
  assert.equal((await phonePost(['api', 'vault', 'grants', g.id, 'retry'], {})).json.grant && v.grantsOf('').filter((x) => x.retryOf === g.id).length, 1);
  // A request that was denied cannot be "tried again" from the phone.
  v.deny('', id);
  assert.equal((await phonePost(['api', 'vault', 'grants', id, 'retry'], {})).status, 400);
});

test('toolMode: Apps Script and Gmail filter tools of Google need writing, also the read-only ones', async () => {
  const { toolMode } = await import('./vaultmcp.ts');
  const g = { provider: 'google' as const };
  assert.equal(toolMode(g, 'search_gmail_messages', true), 'read');
  assert.equal(toolMode(g, 'get_script_project', true), 'write');
  assert.equal(toolMode(g, 'list_script_deployments', true), 'write');
  assert.equal(toolMode(g, 'list_gmail_filters', true), 'write');
  assert.equal(toolMode(g, 'send_gmail_message', false), 'write');
  assert.equal(toolMode({ provider: 'microsoft' }, 'list-mail-rules', true), 'read');
});

test('a client an admin saved before still mints for phone-held accounts (env > saved > cloud); nothing saves a new one', async () => {
  v._reset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gclient-saved-'));
  const cloudId = '100-cloud.apps.googleusercontent.com';
  const savedId = '200-saved.apps.googleusercontent.com';
  const envId = '300-env.apps.googleusercontent.com';
  fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ phone: cloudId }));
  const noCloud = { TASKDESK_OAUTH_DIR: path.join(dir, 'nope'), TASKDESK_APNS_TOPIC: 'com.example.ios' };
  const withCloud = { TASKDESK_OAUTH_DIR: dir, TASKDESK_APNS_TOPIC: 'com.example.ios' };
  assert.deepEqual(v.providers(noCloud), []);
  assert.equal(v.providers(withCloud)[0]?.clientId, cloudId);
  // vault.json from before (an admin's saved client): read after a restart, beats the Cloud's, env still wins.
  fs.writeFileSync(v._file, JSON.stringify({ accounts: {}, grants: [], clients: { google: savedId } }));
  const again = await import(`./vault.ts?clients=${Date.now()}`);
  assert.equal(again.providers(noCloud)[0]?.clientId, savedId);
  assert.equal(again.providers(withCloud)[0]?.clientId, savedId);
  assert.equal(again.providers({ ...withCloud, TASKDESK_VAULT_GOOGLE_CLIENT_ID: envId })[0]?.clientId, envId);
  assert.deepEqual(again.providers({ ...noCloud, TASKDESK_VAULT_GOOGLE_CLIENT_ID: 'off' }), []);
  assert.equal('setVaultClient' in again, false, 'no way to save a new one');
  fs.rmSync(v._file, { force: true });
});

test('level: "Never for agents" ends open requests and accesses and takes the connector from tasks; "Asks you" brings it back', async () => {
  const acc = fresh();
  const { protectedConnectors } = await import('./vaultmcp.ts');
  const open = v.request({ person: 'alice', taskId: 't-off', taskTitle: 'Mail', account: acc, reason: 'Read', minutes: 15 });
  const on = v.request({ person: 'alice', taskId: 't-on', taskTitle: 'Mail', account: acc, reason: 'Read', minutes: 15 });
  v.approve('alice', on.id, TOKEN, 3600, 'Mail.Read');
  assert.deepEqual(protectedConnectors('alice').map((c) => c.name), ['microsoft-someone']);
  v.setAccountLevel('alice', 'microsoft-someone', 'never');
  assert.equal(v.getGrant(open.id)?.state, 'expired');
  assert.equal(v.getGrant(on.id)?.state, 'ended');
  assert.equal(v.getGrant(on.id)?.endedBy, 'off');
  assert.equal(v.accessOf(on.id), null);
  assert.deepEqual(protectedConnectors('alice'), []);
  // Fills at once is no level for it: the sign-in lives on the phone.
  assert.throws(() => v.setAccountLevel('alice', 'microsoft-someone', 'free' as 'never'), /phone/);
  assert.throws(() => v.setAccountLevel('bob', 'microsoft-someone', 'never'), /No such connector/);
  v.setAccountLevel('alice', 'microsoft-someone', 'approval');
  assert.equal(v.accountOfConnector('alice', 'microsoft-someone')?.off, undefined);
  assert.deepEqual(protectedConnectors('alice').map((c) => c.name), ['microsoft-someone']);
});

test('"Asks you" for a kit connector: an account of its own, an approval without a token, gone with its level', async () => {
  v._reset();
  assert.deepEqual(v.allAccountsOf('alice'), []);
  v.setKitAsk('alice', 'linear', true);
  v.setKitAsk('alice', 'Bad Name', true);
  const [acc] = v.allAccountsOf('alice');
  assert.equal(v.allAccountsOf('alice').length, 1);
  assert.deepEqual({ id: acc.id, kind: acc.kind, connector: acc.connector, write: acc.write }, { id: 'kit_linear', kind: 'connector', connector: 'linear', write: true });
  assert.equal(v.accountLabel(acc), 'linear');
  assert.equal(v.accountOfConnector('alice', 'linear')?.id, 'kit_linear');
  assert.equal(v.accountOfConnector('bob', 'linear'), undefined);
  // The phone only says yes: the server makes the grant's own token (no provider token, nothing minted).
  const read = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Issues', account: acc, reason: 'List my issues', minutes: 15 });
  assert.equal(read.mode, 'read');
  v.approve('alice', read.id, undefined, undefined);
  assert.equal(v.getGrant(read.id)?.state, 'active');
  const access = v.accessOf(read.id);
  assert.match(access!.token, /^[0-9a-f]{48}$/);
  assert.equal(access!.scope, undefined);
  assert.ok(!fs.readFileSync(v._file, 'utf8').includes(access!.token));
  // Read covers read only, for this task only.
  assert.equal(v.activeGrant('t1', acc.id, 'read', 'alice')?.id, read.id);
  assert.equal(v.activeGrant('t1', acc.id, 'write', 'alice'), undefined);
  assert.equal(v.activeGrant('t2', acc.id, 'read', 'alice'), undefined);
  const write = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Issues', account: acc, mode: 'write', reason: 'Close one issue', minutes: 15 });
  v.approve('alice', write.id, undefined, undefined);
  assert.equal(v.activeGrant('t1', acc.id, 'write', 'alice')?.id, write.id);
  // The task's end ends its grants.
  assert.equal(v.endTaskGrants('t1'), 2);
  assert.equal(v.accessOf(read.id), null);
  // Another level ends open requests and accesses ("level"), and a late approval is refused.
  const open = v.request({ person: 'alice', taskId: 't3', taskTitle: 'x', account: acc, reason: 'Read' });
  const on = v.request({ person: 'alice', taskId: 't4', taskTitle: 'y', account: acc, reason: 'Read' });
  v.approve('alice', on.id, undefined, undefined);
  v.setKitAsk('alice', 'linear', false);
  assert.equal(v.getGrant(open.id)?.state, 'expired');
  assert.equal(v.getGrant(open.id)?.endedBy, 'level');
  assert.equal(v.getGrant(on.id)?.state, 'ended');
  assert.equal(v.getGrant(on.id)?.endedBy, 'level');
  assert.equal(v.accessOf(on.id), null);
  assert.deepEqual(v.allAccountsOf('alice'), []);
  v.setKitAsk('alice', 'linear', true);
  const late = v.request({ person: 'alice', taskId: 't5', taskTitle: 'z', account: acc, reason: 'Read' });
  v.syncKitAsks('alice', []);
  assert.throws(() => v.approve('alice', late.id, undefined, undefined), /expired already/);
  // A protected account with the same connector name wins (no second row).
  v.setKitAsk('alice', 'microsoft-someone', true);
  v._addAccount('alice', 'microsoft', 'someone@live.de'); // private-scan: allow sample consumer-mail address
  assert.deepEqual(v.allAccountsOf('alice').map((a) => a.kind ?? a.provider), ['microsoft']);
});

test('"Asks you" for a kit connector: a restart ends its accesses, open requests stay; the kit list syncs it', async () => {
  v._reset();
  v.syncKitAsks('alice', ['notion', 'linear']);
  assert.deepEqual(v.kitAccountsOf('alice').map((a) => a.connector), ['linear', 'notion']);
  const acc = v.accountOfConnector('alice', 'notion')!;
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read a page' });
  v.approve('alice', g.id, undefined, undefined);
  const open = v.request({ person: 'alice', taskId: 't2', taskTitle: 'y', account: acc, reason: 'read another page' });
  const again = await import(`./vault.ts?kitagain=${Date.now()}`);
  assert.equal(again.getGrant(g.id)?.endedBy, 'restart');
  assert.equal(again.getGrant(open.id)?.state, 'pending');
  assert.deepEqual(again.kitAccountsOf('alice').map((a: { connector: string }) => a.connector), ['linear', 'notion']);
  again.approve('alice', open.id, undefined, undefined);
  assert.equal(again.getGrant(open.id)?.state, 'active');
});

test('an old request approved after 200 newer ones stays live, and can be ended', () => {
  const a = fresh();
  const ask = (taskId: string) => v.request({ person: 'alice', taskId, taskTitle: 'x', account: a, reason: 'read one mail' });
  const old = ask('t-old');
  for (let i = 0; i < 210; i++) v.deny('alice', ask(`t${i}`).id);
  v.approve('alice', old.id, TOKEN, 3600);
  assert.equal(v.activeGrant('t-old', a.id, 'read', 'alice')?.id, old.id);
  assert.equal(v.accessOf(old.id)?.token, TOKEN);
  // The phone lists it, so the person can end it; of the others only the last 20.
  assert.equal(v.grantsOf('alice').filter((g) => g.state === 'active')[0]?.id, old.id);
  assert.equal(v.grantsOf('alice').length, 21);
  assert.equal(v.endTaskGrants('t-old'), 1);
  assert.equal(v.accessOf(old.id), null);
  // Ended, it is as old as it is: the next save drops it.
  ask('t-new');
  assert.equal(v.getGrant(old.id), undefined);
});
