import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_ERROR, UNKNOWN_RESET_MS, accountProblem, autoSwitchOn, markLimited, markRejected, nextUsable, parseServerAccounts, pickFor, tidy, type ServerState } from './serveraccounts.ts';

const ENV = {
  TASKDESK_ACCOUNT_BOB_TOKEN: 't-bob',
  TASKDESK_ACCOUNT_ACME_TOKEN: 't-im',
  TASKDESK_ACCOUNT_ACME_EMAIL: 'claude@example.com',
  TASKDESK_ACCOUNT_ACME_PLAN: 'Team',
  TASKDESK_ACCOUNT_ALICE_MAX_TOKEN: 't-alice',
  TASKDESK_ACCOUNT_EMPTY_TOKEN: '  ',
  TASKDESK_ACCOUNT_AUTOSWITCH: 'on',
  CLAUDE_CODE_OAUTH_TOKEN: 't-old',
};
const state = (over: Partial<ServerState> = {}): ServerState => ({ active: null, limited: {}, rejected: {}, ...over });
const NOW = 1_800_000_000_000;

test('accounts come from TASKDESK_ACCOUNT_<LABEL>_TOKEN, sorted by label; empty tokens are skipped', () => {
  const a = parseServerAccounts(ENV);
  assert.deepEqual(
    a.map((x) => [x.label, x.id, x.email, x.plan, x.token]),
    [
      ['ACME', 'claude@example.com', 'claude@example.com', 'Team', 't-im'],
      ['ALICE_MAX', 'alice_max', 'alice_max', '', 't-alice'],
      ['BOB', 'bob', 'bob', '', 't-bob'],
    ],
  );
});

test('TASKDESK_ACCOUNTS sets the order; labels it does not name come after', () => {
  const a = parseServerAccounts({ ...ENV, TASKDESK_ACCOUNTS: 'bob, alice_max' });
  assert.deepEqual(a.map((x) => x.label), ['BOB', 'ALICE_MAX', 'ACME']);
});

test('labels are case-insensitive and TASKDESK_ACCOUNTS takes commas or spaces in any case', () => {
  const env = {
    TASKDESK_ACCOUNT_acme_TOKEN: 't-im',
    TASKDESK_ACCOUNT_Acme_EMAIL: 'team@example.com',
    TASKDESK_ACCOUNT_PERSONAL_TOKEN: 't-p',
    TASKDESK_ACCOUNT_bob_TOKEN: 't-bob',
    TASKDESK_ACCOUNT_BOB_PLAN: 'Max',
  };
  const spaced = parseServerAccounts({ ...env, TASKDESK_ACCOUNTS: 'BOB  acme\tPersonal' });
  assert.deepEqual(spaced.map((x) => [x.label, x.email, x.plan, x.token]), [
    ['BOB', 'bob', 'Max', 't-bob'],
    ['ACME', 'team@example.com', '', 't-im'],
    ['PERSONAL', 'personal', '', 't-p'],
  ]);
  const commas = parseServerAccounts({ ...env, TASKDESK_ACCOUNTS: 'personal,BOB, acme' });
  assert.deepEqual(commas.map((x) => x.label), ['PERSONAL', 'BOB', 'ACME']);
  // The same label twice in different case is one account.
  assert.equal(parseServerAccounts({ TASKDESK_ACCOUNT_BOB_TOKEN: 'a', TASKDESK_ACCOUNT_bob_TOKEN: 'b' }).length, 1);
});

test('without account tokens the single CLAUDE_CODE_OAUTH_TOKEN is the one account', () => {
  assert.deepEqual(parseServerAccounts({ CLAUDE_CODE_OAUTH_TOKEN: ' t-old ' }).map((x) => [x.id, x.token]), [['server token', 't-old']]);
  assert.deepEqual(parseServerAccounts({}), []);
});

test('auto-switch is on unless turned off', () => {
  assert.equal(autoSwitchOn({}), true);
  assert.equal(autoSwitchOn({ TASKDESK_ACCOUNT_AUTOSWITCH: 'off' }), false);
  assert.equal(autoSwitchOn({ TASKDESK_ACCOUNT_AUTOSWITCH: '0' }), false);
  assert.equal(autoSwitchOn({ TASKDESK_ACCOUNT_AUTOSWITCH: 'on' }), true);
});

test('a limit on the active account makes the next usable one active; running sessions are not touched', () => {
  const a = parseServerAccounts(ENV);
  const s = state({ active: 'claude@example.com' });
  const next = markLimited(a, s, 'claude@example.com', NOW + 3_600_000, true, NOW);
  assert.equal(next?.id, 'alice_max');
  assert.equal(s.active, 'alice_max');
  assert.equal(s.limited['claude@example.com'], NOW + 3_600_000);
  // The next limit skips the limited first account and goes round to the third.
  assert.equal(markLimited(a, s, 'alice_max', NOW + 7_200_000, true, NOW)?.id, 'bob');
  // All limited: the active one stays, nothing to switch to.
  assert.equal(markLimited(a, s, 'bob', null, true, NOW), null);
  assert.equal(s.active, 'bob');
  assert.equal(s.limited.bob, NOW + UNKNOWN_RESET_MS);
});

test('a limit on an account that is not active (a session that started before a switch) does not switch', () => {
  const a = parseServerAccounts(ENV);
  const s = state({ active: 'bob' });
  assert.equal(markLimited(a, s, 'claude@example.com', NOW + 1000, true, NOW), null);
  assert.equal(s.active, 'bob');
  assert.ok(s.limited['claude@example.com']);
});

test('with auto-switch off a limit is noted but the account stays', () => {
  const a = parseServerAccounts(ENV);
  const s = state({ active: 'claude@example.com' });
  assert.equal(markLimited(a, s, 'claude@example.com', NOW + 1000, false, NOW), null);
  assert.equal(s.active, 'claude@example.com');
  assert.equal(pickFor(a, s, false, NOW)?.id, 'claude@example.com');
});

test('a new session skips a limited active account and comes back after the reset', () => {
  const a = parseServerAccounts(ENV);
  const s = state({ active: 'claude@example.com', limited: { 'claude@example.com': NOW + 1000 } });
  assert.equal(pickFor(a, s, true, NOW)?.id, 'alice_max');
  assert.equal(s.active, 'alice_max');
  // After the reset the limit is over (tidy drops it), and the active one stays where it is.
  const later = tidy(a, s, NOW + 2000);
  assert.deepEqual(later.limited, {});
  assert.equal(pickFor(a, later, true, NOW + 2000)?.id, 'alice_max');
  assert.equal(nextUsable(a, later, 'alice_max', NOW + 2000)?.id, 'bob');
});

test('a rejected token is skipped like a limit without an end', () => {
  const a = parseServerAccounts(ENV);
  const s = state({ active: 'bob' });
  assert.equal(markRejected(a, s, 'bob', true, NOW)?.id, 'claude@example.com');
  assert.equal(nextUsable(a, s, 'alice_max', NOW + 10 * 86_400_000)?.id, 'claude@example.com');
});

test('tidy drops accounts that are gone and falls back to the first one', () => {
  const a = parseServerAccounts(ENV);
  const s = tidy(a, state({ active: 'gone', limited: { gone: NOW + 1000, bob: NOW + 1000 }, rejected: { gone: 'hash' } }), NOW);
  assert.equal(s.active, 'claude@example.com');
  assert.deepEqual(Object.keys(s.limited), ['bob']);
  assert.deepEqual(s.rejected, {});
});

test('AUTH_ERROR matches what Claude Code says for a bad token, not ordinary text', () => {
  assert.match('OAuth token has expired. Please obtain a new token or refresh your existing token.', AUTH_ERROR);
  assert.match('Invalid API key · Please run /login', AUTH_ERROR);
  assert.match('Failed to authenticate: OAuth session expired and could not be refreshed', AUTH_ERROR);
  assert.match('Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs', AUTH_ERROR);
  assert.match('Failed to authenticate: this login reached its time limit · Sign in again to continue', AUTH_ERROR);
  assert.match('Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.', AUTH_ERROR);
  assert.match('API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', AUTH_ERROR);
  assert.doesNotMatch('Fixed the 401 handling in the login page.', AUTH_ERROR);
  assert.doesNotMatch('The job reached its time limit, so I split the login tests.', AUTH_ERROR);
});

// ---- Multiplayer registry ----
import { defaultOwnership, mayUse, normalizeCap, overCap, orderFor, pickForPerson, applyCheck, checkResult, mergeUsage, parseOAuthUsage, parseUnified, planHasNoFiveHour, shownUsage, regClearProblem, regMarkLimited, regMarkProblem, regTidy, syncFromEnv, cleanRegistry, accountIdOf, accountName, type Registry } from './serveraccounts.ts';

const PEOPLE = [
  { id: 'alice', admin: true },
  { id: 'bob', admin: false },
];
const MAP_ENV = { TASKDESK_ACCOUNT_ACME_OWNER: 'company', TASKDESK_ACCOUNT_personal_OWNER: 'alice' };

test('default owners: _OWNER from the env, else the person named like the label, else company (shared)', () => {
  assert.deepEqual(defaultOwnership('ACME', PEOPLE, MAP_ENV), { owner: 'company', sharedWith: ['*'] });
  assert.deepEqual(defaultOwnership('PERSONAL', PEOPLE, MAP_ENV), { owner: 'alice', sharedWith: [] });
  assert.deepEqual(defaultOwnership('BOB', PEOPLE, MAP_ENV), { owner: 'bob', sharedWith: [] });
  assert.deepEqual(defaultOwnership('SIDE', PEOPLE, MAP_ENV), { owner: 'company', sharedWith: ['*'] });
  assert.deepEqual(defaultOwnership('X', PEOPLE, { TASKDESK_ACCOUNT_X_OWNER: 'bob', TASKDESK_ACCOUNT_X_SHARED: 'alice, nobody' }), { owner: 'bob', sharedWith: ['alice'] });
  assert.deepEqual(defaultOwnership('X', PEOPLE, { TASKDESK_ACCOUNT_X_OWNER: 'company', TASKDESK_ACCOUNT_X_SHARED: 'bob' }), { owner: 'company', sharedWith: ['bob'] });
  // An owner that is not a person falls back to company (shared with everyone).
  assert.deepEqual(defaultOwnership('X', PEOPLE, { TASKDESK_ACCOUNT_X_OWNER: 'ghost' }), { owner: 'company', sharedWith: ['*'] });
});

const regOf = (): Registry =>
  cleanRegistry({
    accounts: [
      { id: 'acme', label: 'ACME', email: 'claude@example.com', owner: 'company', sharedWith: ['*'] },
      { id: 'personal', label: 'PERSONAL', email: 'alice@example.com', owner: 'alice', sharedWith: [] },
      { id: 'bob', label: 'BOB', email: 'bob@example.com', owner: 'bob', sharedWith: [] },
    ],
  });
const all = () => true;

test('who may use what', () => {
  const r = regOf();
  const [im, personal, bob] = r.accounts;
  assert.equal(mayUse(im, 'bob'), true);
  assert.equal(mayUse(personal, 'bob'), false);
  assert.equal(mayUse(bob, 'alice'), false);
  assert.equal(mayUse(bob, 'bob'), true);
});

test('loginFor rules: a usable pin first, then the order, only accounts the person may use', () => {
  const r = regOf();
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW)?.id, 'bob');
  assert.equal(pickForPerson(r, 'bob', ['BOB', 'claude@example.com'], 'acme', all, NOW)?.id, 'acme');
  // A pin the person may not use is ignored; so are such names in the order.
  assert.equal(pickForPerson(r, 'bob', ['personal', 'bob'], 'personal', all, NOW)?.id, 'bob');
  // Without an order: own accounts first, then shared ones.
  assert.equal(pickForPerson(r, 'alice', [], null, all, NOW)?.id, 'personal');
  assert.deepEqual(orderFor(r, 'bob', []).map((a) => a.id), ['bob', 'acme']);
  // No token: skipped.
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, (id) => id !== 'bob', NOW)?.id, 'acme');
});

test('the order only sets the priority: accounts left out of it are tried after it', () => {
  const r = regOf();
  // An order with only one name still ends with the other accounts the person may use.
  assert.deepEqual(orderFor(r, 'bob', ['acme']).map((a) => a.id), ['acme', 'bob']);
  // Every listed account limited: the next one that is not in the order takes the task (was: none).
  regMarkLimited(r, 'acme', NOW + 3600_000, NOW);
  assert.equal(pickForPerson(r, 'bob', ['acme'], null, all, NOW)?.id, 'bob');
  // Never an account the person may not use.
  assert.ok(!orderFor(r, 'bob', ['acme']).some((a) => a.id === 'personal'));
});

test('a limit switches only within the accounts the person may use, and ends at its reset', () => {
  const r = regOf();
  regMarkLimited(r, 'bob', NOW + 3600_000, NOW);
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], 'bob', all, NOW)?.id, 'acme');
  regMarkLimited(r, 'acme', null, NOW);
  assert.equal(r.accounts[0].limited, NOW + UNKNOWN_RESET_MS);
  // Alice's personal account is free, but Bob may not use it: none.
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme', 'personal'], null, all, NOW), null);
  assert.equal(pickForPerson(r, 'alice', ['acme', 'personal'], null, all, NOW)?.id, 'personal');
  regTidy(r, NOW + 2 * 3600_000);
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW + 2 * 3600_000)?.id, 'bob');
  r.accounts[2].rejected = NOW;
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW + 2 * 3600_000)?.id, 'acme');
});

test('first import: env accounts join the registry with their default owner; tokens only when the store has none', () => {
  const r: Registry = { accounts: [] };
  const env = { ...MAP_ENV, TASKDESK_ACCOUNT_ACME_TOKEN: 'sk-im', TASKDESK_ACCOUNT_PERSONAL_TOKEN: 'sk-p', TASKDESK_ACCOUNT_BOB_TOKEN: 'sk-t' };
  const s = syncFromEnv(r, parseServerAccounts(env), PEOPLE, (id) => id === 'bob', env);
  assert.equal(s.changed, true);
  assert.deepEqual(r.accounts.map((a) => [a.id, a.owner, a.sharedWith]), [
    ['acme', 'company', ['*']],
    ['bob', 'bob', []],
    ['personal', 'alice', []],
  ]);
  assert.deepEqual(s.imports.map((i) => i.id), ['acme', 'personal']);
  assert.ok(!JSON.stringify(r).includes('sk-'));
  // Again: nothing new; an owner the admin changed stays.
  r.accounts[1].owner = 'alice';
  r.accounts[2].envRetired = true;
  const again = syncFromEnv(r, parseServerAccounts(env), PEOPLE, () => false, env);
  assert.equal(again.changed, false);
  assert.deepEqual(again.imports.map((i) => i.id), ['acme', 'bob']);
  assert.equal(r.accounts[1].owner, 'alice');
  assert.equal(accountIdOf('ALICE_MAX'), 'alice-max');
});

test('the app shows an account by its email address once one is known, else by its label', () => {
  const r: Registry = { accounts: [] };
  const env = { ...MAP_ENV, TASKDESK_ACCOUNT_ACME_TOKEN: 'sk-im', TASKDESK_ACCOUNT_PERSONAL_TOKEN: 'sk-p' };
  syncFromEnv(r, parseServerAccounts(env), PEOPLE, () => true, env);
  assert.deepEqual(r.accounts.map(accountName), ['ACME', 'PERSONAL']);
  // An _EMAIL line added later is taken over; the id and owner stay.
  const later = { ...env, TASKDESK_ACCOUNT_PERSONAL_EMAIL: 'alice@example.com' };
  assert.equal(syncFromEnv(r, parseServerAccounts(later), PEOPLE, () => true, later).changed, true);
  assert.deepEqual(r.accounts.map((a) => [a.id, a.owner, accountName(a)]), [
    ['acme', 'company', 'ACME'],
    ['personal', 'alice', 'alice@example.com'],
  ]);
  // An address set in the registry is not replaced by the env.
  const other = { ...env, TASKDESK_ACCOUNT_PERSONAL_EMAIL: 'other@example.com' };
  assert.equal(syncFromEnv(r, parseServerAccounts(other), PEOPLE, () => true, other).changed, false);
  assert.equal(accountName(r.accounts[1]), 'alice@example.com');
});

test('accountProblem: what Claude Code ends a failed turn with when the account cannot be used, not task errors', () => {
  const org = 'Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead, or ask your admin to enable access';
  assert.deepEqual(accountProblem([org, 'Claude Code process exited with code 1']), { reason: 'Your organization has disabled Claude subscription access for Claude Code', auth: false });
  assert.deepEqual(accountProblem(['Done.', 'OAuth token has expired. Please obtain a new token or refresh your existing token.']), {
    reason: 'OAuth token has expired. Please obtain a new token or refresh your existing token.',
    auth: true,
  });
  assert.equal(accountProblem(['API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token revoked"}}'])?.auth, true);
  assert.equal(accountProblem(['API Error: 403 {"type":"error","error":{"type":"permission_error","message":"OAuth authentication is currently not allowed for this organization."}}'])?.auth, true);
  assert.match(accountProblem(['Credit balance is too low'])!.reason, /Credit balance/);
  assert.ok(accountProblem(['API Error: 402 payment required']));
  assert.ok(accountProblem(['Your account has been suspended.']));
  // No or a lost login: the token itself.
  assert.equal(accountProblem(['Not logged in · Please run /login'])?.auth, true);
  // Task errors and the agent's own words never mark an account.
  assert.equal(accountProblem(['Claude Code process exited with code 1']), null);
  assert.equal(accountProblem(['I fixed the 401 handling: Your organization has disabled… was the old text.', 'Claude Code process exited with code 1']), null);
  assert.equal(accountProblem(['API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}']), null);
  assert.equal(accountProblem(['API Error: 529 Overloaded']), null, 'overloaded is Claude\'s, not the account\'s');
  assert.equal(accountProblem([`Your organization has disabled Claude subscription access ${'x'.repeat(700)}`]), null, 'only a short message');
});

test('an account with a problem is skipped until a turn on it works or it is checked again', () => {
  const r = regOf();
  regMarkProblem(r, 'bob', 'Your organization has disabled Claude subscription access for Claude Code', NOW);
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], 'bob', all, NOW)?.id, 'acme', 'also when pinned');
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW + 30 * 86400_000)?.id, 'acme', 'no end by time');
  r.accounts[2].rejected = NOW;
  assert.equal(regClearProblem(r, 'bob'), true);
  assert.equal(r.accounts[2].problem, null);
  assert.equal(r.accounts[2].rejected, null);
  assert.equal(regClearProblem(r, 'bob'), false, 'nothing to clear');
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW)?.id, 'bob');
  // Kept across a restart (the registry file).
  regMarkProblem(r, 'acme', 'Credit balance is too low', NOW);
  assert.deepEqual(cleanRegistry(JSON.parse(JSON.stringify(r))).accounts[0].problem, { reason: 'Credit balance is too low', at: NOW });
});

test('checks: the unified rate-limit headers and what a refusal means for the account', () => {
  const hdr = (o: Record<string, string>) => (k: string) => o[k] ?? null;
  const T = 1_800_100_000; // a day after NOW
  const u = parseUnified(hdr({ 'anthropic-ratelimit-unified-status': 'allowed_warning', 'anthropic-ratelimit-unified-7d-utilization': '0.95', 'anthropic-ratelimit-unified-7d-reset': String(T) }), NOW);
  assert.deepEqual(u.usage, { fiveHour: null, sevenDay: { pct: 95, resetsAt: T * 1000 }, at: NOW, from: 'probe', noFiveHour: true }, 'weekly window only: no 5-hour limit reported');
  assert.equal(parseUnified(hdr({}), NOW).usage, null);
  assert.equal(checkResult(200, hdr({}), '{}', NOW).kind, 'ok');
  assert.deepEqual(checkResult(403, hdr({}), '{"type":"error","error":{"type":"permission_error","message":"OAuth authentication is currently not allowed for this organization."}}', NOW), {
    kind: 'problem',
    reason: 'OAuth authentication is currently not allowed for this organization.',
    auth: false,
  });
  assert.equal((checkResult(401, hdr({}), '{"error":{"message":"OAuth token has been revoked"}}', NOW) as { auth: boolean }).auth, true);
  assert.equal(checkResult(400, hdr({}), '{"error":{"message":"Your credit balance is too low"}}', NOW).kind, 'problem');
  assert.equal(checkResult(500, hdr({}), 'oops', NOW).kind, 'unknown');
  // A refused weekly claim that extra usage pays for (company accounts): the account works.
  const paid = { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-7d-utilization': '0.01', 'anthropic-ratelimit-unified-overage-status': 'allowed' };
  assert.equal(checkResult(200, hdr(paid), '{}', NOW).kind, 'ok');
  assert.equal(checkResult(200, hdr({ ...paid, 'anthropic-ratelimit-unified-overage-status': 'rejected' }), '{}', NOW).kind, 'limited');
  assert.equal(checkResult(529, hdr({}), '{"error":{"message":"Overloaded"}}', NOW).kind, 'unknown');
  assert.equal(checkResult(429, hdr({}), '', NOW).kind, 'unknown', 'a plain 429 (too many requests) says nothing about the account');
  const lim = checkResult(429, hdr({ 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': String(T) }), '', NOW);
  assert.deepEqual(lim, { kind: 'limited', usage: { fiveHour: null, sevenDay: null, at: NOW, from: 'probe' }, resetsAt: T * 1000 });

  const r = regOf();
  const a = r.accounts[2];
  applyCheck(a, lim, NOW);
  assert.equal(a.limited, T * 1000);
  // After the reset a check that works makes it usable again and keeps the problem-free state.
  a.problem = { reason: 'x', at: NOW };
  applyCheck(a, { kind: 'ok', usage: { fiveHour: { pct: 3, resetsAt: null }, sevenDay: null, at: NOW + 1, from: 'probe' } }, NOW + 1);
  assert.equal(a.limited, null);
  assert.equal(a.problem, null);
  assert.equal(a.usage?.fiveHour?.pct, 3);
  // A window the new numbers lack keeps its value until its reset.
  const m = mergeUsage({ fiveHour: null, sevenDay: { pct: 50, resetsAt: NOW + 10 }, at: NOW }, { fiveHour: { pct: 1, resetsAt: null }, sevenDay: null, at: NOW + 1 });
  assert.equal(m.sevenDay?.pct, 50);
  assert.equal(mergeUsage({ fiveHour: null, sevenDay: { pct: 50, resetsAt: NOW + 10 }, at: NOW }, { fiveHour: null, sevenDay: null, at: NOW + 20 }).sevenDay, null);
});

test('no 5-hour limit: reported by Claude (weekly headers only) or by the plan; never a made-up 0 %', () => {
  const hdr = (o: Record<string, string>) => (k: string) => o[k.replace('anthropic-ratelimit-unified-', '')] ?? null;
  const T = 1_800_100_000;
  // With a 5-hour window (Max, Team): both windows, no flag.
  const max = parseUnified(hdr({ status: 'allowed', '5h-status': 'allowed', '5h-utilization': '0.12', '5h-reset': String(T), '7d-status': 'allowed', '7d-utilization': '0.4', '7d-reset': String(T) }), NOW);
  assert.deepEqual(max.usage, { fiveHour: { pct: 12, resetsAt: T * 1000 }, sevenDay: { pct: 40, resetsAt: T * 1000 }, at: NOW, from: 'probe' });
  // A 5-hour status without numbers still is a 5-hour limit.
  assert.equal(parseUnified(hdr({ status: 'allowed', '5h-status': 'allowed', '7d-utilization': '0.4' }), NOW).usage?.noFiveHour, undefined);
  // Only the weekly window (also on a Pro/Max-priced account right after use): flagged, no 5-hour number.
  const weekly = parseUnified(hdr({ status: 'allowed', '7d-status': 'allowed', '7d-utilization': '0.0', '7d-reset': String(T), 'representative-claim': 'seven_day' }), NOW);
  assert.equal(weekly.usage?.noFiveHour, true);
  assert.equal(weekly.usage?.fiveHour, null);
  assert.equal(weekly.usage?.sevenDay?.pct, 0);
  // Refused at the weekly limit: nothing is said about a 5-hour limit.
  assert.equal(parseUnified(hdr({ status: 'rejected', reset: String(T), '7d-status': 'rejected', '7d-utilization': '1.0', '7d-reset': String(T) }), NOW).usage?.noFiveHour, undefined);
  // No window at all (only the overall status): nothing is known about the windows.
  assert.equal(parseUnified(hdr({ status: 'rejected', reset: String(T) }), NOW).usage?.noFiveHour, undefined);

  // Merging: a made-up 0 % from an earlier version, or an old 5-hour window, is dropped once Claude reports none.
  const madeUp = { fiveHour: { pct: 0, resetsAt: null }, sevenDay: { pct: 50, resetsAt: NOW + 86400_000 }, at: NOW };
  const m1 = mergeUsage(madeUp, weekly.usage!, NOW + 1);
  assert.equal(m1.fiveHour, null);
  assert.equal(m1.noFiveHour, true);
  // Numbers that do not say (the usage endpoint, an overall status) keep the flag.
  const m2 = mergeUsage(m1, { fiveHour: null, sevenDay: { pct: 60, resetsAt: null }, at: NOW + 2 });
  assert.equal(m2.noFiveHour, true);
  assert.equal(m2.sevenDay?.pct, 60);
  // A 5-hour window clears it.
  const m3 = mergeUsage(m2, max.usage!, NOW + 3);
  assert.equal(m3.noFiveHour, undefined);
  assert.equal(m3.fiveHour?.pct, 12);

  // Shown: as Claude reports it, and an Ultra plan always without a 5-hour bar.
  assert.equal(shownUsage(m1, '').noFiveHour, true);
  assert.equal(shownUsage(max.usage!, 'Max').noFiveHour, undefined);
  const ultra = shownUsage(max.usage!, 'Claude Ultra');
  assert.equal(ultra.noFiveHour, true);
  assert.equal(ultra.fiveHour, null);
  assert.equal(planHasNoFiveHour('ultra'), true);
  assert.equal(planHasNoFiveHour('Max 20x'), false);

  // The account switch does not care: a weekly-only account with room is picked like any other.
  const r = regOf();
  const a = r.accounts.find((x) => x.id === 'bob')!;
  applyCheck(a, { kind: 'ok', usage: weekly.usage }, NOW);
  assert.equal(a.limited, null);
  assert.equal(a.problem, null);
  assert.equal(pickForPerson(r, 'bob', ['bob'], null, () => true, NOW)?.id, 'bob');
});

test('a plan set in the env later labels the account', () => {
  const r: Registry = { accounts: [] };
  const env = { label: 'BOB', id: 'bob', email: 'bob@example.com', org: '', plan: '', token: 't' };
  syncFromEnv(r, [env], [{ id: 'bob', admin: true }], () => true, {});
  assert.equal(r.accounts[0].plan, '');
  const { changed } = syncFromEnv(r, [{ ...env, plan: 'Ultra' }], [{ id: 'bob', admin: true }], () => true, {});
  assert.ok(changed);
  assert.equal(r.accounts[0].plan, 'Ultra');
});

test('an account removed in the app is not imported from the env again; the list survives a reload', () => {
  const env = { TASKDESK_ACCOUNT_SIDE_TOKEN: 'sk-ant-oat01-side', TASKDESK_ACCOUNT_SIDE_EMAIL: 'side@example.com' } as NodeJS.ProcessEnv;
  const r: Registry = { accounts: [], removed: ['side'] };
  const s = syncFromEnv(r, parseServerAccounts(env), [], () => false, env);
  assert.equal(r.accounts.length, 0);
  assert.deepEqual(s.imports, []);
  assert.deepEqual(cleanRegistry(JSON.parse(JSON.stringify(r))).removed, ['side']);
  assert.equal(cleanRegistry({ accounts: [] }).removed, undefined);
});

test('usage cap: the app sends whole percents 1-99 per window; empty, 0 or 100 = none', () => {
  assert.deepEqual(normalizeCap({ fiveHour: '80', sevenDay: 90.4 }), { fiveHour: 80, sevenDay: 90 });
  assert.deepEqual(normalizeCap({ fiveHour: null, sevenDay: 85 }), { sevenDay: 85 });
  assert.equal(normalizeCap({ fiveHour: '', sevenDay: 100 }), null);
  assert.equal(normalizeCap({ fiveHour: 0 }), null);
  assert.equal(normalizeCap(null), null);
  assert.throws(() => normalizeCap({ fiveHour: 120 }));
  assert.throws(() => normalizeCap({ sevenDay: 'lots' }));
});

test('usage cap: past it the account is skipped until that window resets; with every account past its cap none is picked', () => {
  const r = regOf();
  const [acme, , bob] = r.accounts;
  const w = (pct: number, h: number | null) => ({ pct, resetsAt: h === null ? null : NOW + h * 3600_000 });
  bob.cap = { fiveHour: 80, sevenDay: 90 };
  bob.usage = { fiveHour: w(79, 2), sevenDay: w(50, 50), at: NOW };
  assert.equal(overCap(bob, NOW), null);
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW)?.id, 'bob');
  // 5-hour window at its cap: the next account takes the tasks.
  bob.usage = { fiveHour: w(80, 2), sevenDay: w(50, 50), at: NOW };
  assert.deepEqual(overCap(bob, NOW), { window: 'fiveHour', pct: 80, cap: 80, resetsAt: NOW + 2 * 3600_000 });
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], 'bob', all, NOW)?.id, 'acme');
  // Both windows past their caps: the later reset decides.
  bob.usage = { fiveHour: w(85, 2), sevenDay: w(95, 50), at: NOW };
  assert.equal(overCap(bob, NOW)?.window, 'sevenDay');
  // After the reset the old number does not count.
  bob.usage = { fiveHour: w(85, 2), sevenDay: w(50, 50), at: NOW };
  assert.equal(overCap(bob, NOW + 3 * 3600_000), null);
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW + 3 * 3600_000)?.id, 'bob');
  // A window without a cap is used up to the limit.
  bob.cap = { sevenDay: 90 };
  assert.equal(overCap(bob, NOW), null);
  // Every account past its cap: no account, so the tasks wait (runner: NO_ACCOUNT).
  bob.cap = { fiveHour: 80 };
  acme.cap = { sevenDay: 60 };
  acme.usage = { fiveHour: null, sevenDay: w(61, null), at: NOW };
  assert.equal(pickForPerson(r, 'bob', ['bob', 'acme'], null, all, NOW), null);
});

test('usage endpoint: model limits (Fable) with their cap, extra usage, and what a probe keeps', () => {
  const NOW2 = Date.parse('2026-12-10T12:00:00Z');
  const R = '2026-12-14T09:00:00Z';
  const body = {
    five_hour: { utilization: 12, resets_at: R },
    seven_day: { utilization: 40, resets_at: R },
    limits: [
      { kind: 'weekly', percent_precise: 40 },
      { kind: 'weekly_scoped', scope: { model: { id: 'fable', display_name: 'Fable' } }, percent_precise: 30.04, resets_at: R },
      { kind: 'weekly_scoped', scope: { model: { id: 'other' } }, percent_precise: 5 },
    ],
    weekly_scoped_shares: [
      { kind: 'weekly_scoped', scope: { model: { id: 'other', display_name: 'Other' } }, allowance_percent_of_weekly: 20 },
      { kind: 'weekly_scoped', scope: { model: { id: 'fable', display_name: 'Fable' } }, allowance_percent_of_weekly: 50 },
    ],
    extra_usage: { is_enabled: true, disabled_reason: null, used_credits: 1250, monthly_limit: 5000 },
    spend: { can_purchase_credits: true, can_toggle: false },
  };
  const u = parseOAuthUsage(body, NOW2)!;
  assert.deepEqual(u.scoped, [{ label: 'Fable', pct: 30, resetsAt: Date.parse(R), capPct: 50 }], 'the cap is matched by scope, not by position; a row without a name is skipped');
  assert.deepEqual(u.extra, { enabled: true, reason: null, usedMinor: 1250, limitMinor: 5000, currency: null, canBuy: true, canToggle: false });
  assert.equal(u.fiveHour?.pct, 12);
  assert.equal(parseOAuthUsage({}, NOW2), null);
  assert.equal(parseOAuthUsage({ five_hour: { utilization: 1 } }, NOW2)?.scoped, undefined, 'no model limits: no field, never a made-up 0 %');

  // A setup-token account: the headers say only whether extra usage is on.
  const hdr = (o: Record<string, string>) => (k: string) => o[k.replace('anthropic-ratelimit-unified-', '')] ?? null;
  const p = parseUnified(hdr({ status: 'allowed', '7d-utilization': '0.5', 'overage-status': 'rejected', 'overage-disabled-reason': 'org_level_disabled' }), NOW2).usage!;
  assert.deepEqual(p.extra, { enabled: false, reason: 'org_level_disabled', usedMinor: null, limitMinor: null, currency: null, canBuy: null, canToggle: null });
  assert.equal(p.scoped, undefined);

  // A probe after a usage answer keeps the model limits until their reset and the amounts of extra usage.
  const m = mergeUsage(u, { ...p, extra: { ...p.extra!, enabled: true } }, NOW2);
  assert.deepEqual(m.scoped, u.scoped);
  assert.equal(m.extra?.usedMinor, 1250);
  assert.equal(m.extra?.enabled, true);
  assert.equal(mergeUsage(u, p, Date.parse(R) + 1).scoped, undefined, 'gone after its reset');
});
