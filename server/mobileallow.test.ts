// The phone's allowlist (mobile.ts `allowed`): the limit row may switch the account and start a re-login, and the
// AI providers page may add a Claude account and use its menu as on the web (check, cap, sharing, remove, order);
// nothing else of the accounts API (tokens, the terminal login, env imports).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { allowed } = await import('./mobile.ts');
const ok = (method: string, path: string) => allowed(method, path.split('/').filter(Boolean));

test('the phone may switch the account and sign one in again', () => {
  assert.equal(ok('GET', '/api/accounts'), true);
  assert.equal(ok('POST', '/api/accounts/switch'), true);
  assert.equal(ok('POST', '/api/accounts/acct-1/relogin'), true);
});

test('the phone may add a Claude account: start, state, code, cancel', () => {
  assert.equal(ok('POST', '/api/accounts/add'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1/code'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1/cancel'), true);
});

test("the phone may use a Claude account's menu: check again, usage cap, sharing, remove, the order", () => {
  assert.equal(ok('POST', '/api/accounts/order'), true);
  for (const what of ['check', 'cap', 'sharing', 'delete']) {
    assert.equal(ok('POST', `/api/accounts/acct-1/${what}`), true, what);
    assert.equal(ok('GET', `/api/accounts/acct-1/${what}`), false, `GET ${what}`);
  }
  // A single computer's accounts are named by their email (routes/accounts.ts removeAccountLocal).
  assert.equal(ok('POST', '/api/accounts/me%40example.com/delete'), true);
  assert.equal(ok('POST', '/api/providers/codex/sharing'), true);
  assert.equal(ok('GET', '/api/providers/codex/sharing'), false);
});

test('the rest of the accounts API stays off the phone', () => {
  for (const [m, p] of [
    ['GET', '/api/accounts/switch'],
    ['GET', '/api/accounts/acct-1/relogin'],
    ['POST', '/api/accounts'],
    ['POST', '/api/accounts/login'],
    ['GET', '/api/accounts/add'],
    ['GET', '/api/accounts/add/x'],
    ['POST', '/api/accounts/add/x/other'],
    ['POST', '/api/accounts/add/x/code/y'],
    ['POST', '/api/accounts/acct-1/env-removed'],
    ['POST', '/api/accounts/switch/x'],
    ['POST', '/api/accounts/acct-1/relogin/x'],
    ['POST', '/api/accounts/acct-1/cap/x'],
    ['GET', '/api/accounts/order'],
    ['POST', '/api/account'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may set its own Working chip and language', () => {
  assert.equal(ok('POST', '/api/settings/lean'), false, 'Lean mode is gone: it is the only mode');
  assert.equal(ok('POST', '/api/settings/working-chip'), true);
  assert.equal(ok('GET', '/api/settings/working-chip'), false);
  assert.equal(ok('POST', '/api/settings/chat-steps'), true, 'Steps in the chat from the phones');
  assert.equal(ok('POST', '/api/settings/language'), true);
  assert.equal(ok('POST', '/api/settings/name'), true);
  assert.equal(ok('POST', '/api/settings/names-in-app-language'), true);
  assert.equal(ok('GET', '/api/settings/name'), false);
  assert.equal(ok('POST', '/api/settings'), false);
  assert.equal(ok('POST', '/api/settings/other'), false);
});

test('the phone reads and changes the personal switches, dictation choices and profile picture through lean routes', () => {
  assert.equal(ok('GET', '/api/settings/personal'), true);
  assert.equal(ok('POST', '/api/settings/personal'), true);
  assert.equal(ok('DELETE', '/api/settings/personal'), false);
  assert.equal(ok('POST', '/api/settings/personal/x'), false);
  // Settings › App › Agents may use the clipboard: read through /personal, changed through its own route.
  assert.equal(ok('POST', '/api/settings/clipboard'), true);
  assert.equal(ok('GET', '/api/settings/clipboard'), false);
  assert.equal(ok('GET', '/api/speech/prefs'), true);
  assert.equal(ok('POST', '/api/speech/prefs'), true);
  for (const p of ['/api/speech/machine', '/api/speech/learn', '/api/speech/openrouter-models', '/api/speech/prefs/x', '/api/speech/models/x/download', '/api/speech/models/x/cancel', '/api/speech/models/x/delete', '/api/speech/models/x', '/api/speech/models/x/use/y', '/api/speech/key/x', '/api/speech/test/x']) {
    assert.equal(ok('GET', p), false, `GET ${p}`);
    assert.equal(ok('POST', p), false, `POST ${p}`);
  }
  assert.equal(ok('GET', '/api/profile-picture'), true);
  assert.equal(ok('POST', '/api/profile-picture'), true);
  assert.equal(ok('DELETE', '/api/profile-picture'), false);
});

test('Settings › Voice on the phone: the status, using a local model, the cloud key and a test recording, as on the web', () => {
  assert.equal(ok('GET', '/api/speech'), true);
  assert.equal(ok('POST', '/api/speech'), false);
  assert.equal(ok('POST', '/api/speech/models/parakeet-v3/use'), true);
  assert.equal(ok('GET', '/api/speech/models/parakeet-v3/use'), false);
  assert.equal(ok('POST', '/api/speech/key'), true);
  assert.equal(ok('GET', '/api/speech/key'), false);
  assert.equal(ok('POST', '/api/speech/test'), true);
  assert.equal(ok('GET', '/api/speech/test'), false);
});

test('the phone may read and save the favourite models, not the other settings', () => {
  assert.equal(ok('GET', '/api/settings/favorites'), true);
  assert.equal(ok('POST', '/api/settings/favorites'), true);
  assert.equal(ok('DELETE', '/api/settings/favorites'), false);
  assert.equal(ok('GET', '/api/settings'), false);
});

test('the phone reports its time zone through the dedicated write route', () => {
  assert.equal(ok('POST', '/api/settings/time-zone'), true);
  assert.equal(ok('GET', '/api/settings/time-zone'), false);
  assert.equal(ok('POST', '/api/settings/time-zone/other'), false);
});

test('the phone reads the Bots list and templates, and prepares a hiring brief', () => {
  assert.equal(ok('GET', '/api/bots'), true);
  assert.equal(ok('POST', '/api/bots'), false);
  assert.equal(ok('GET', '/api/bots/x'), false);
  assert.equal(ok('GET', '/api/bots/templates'), true);
  assert.equal(ok('POST', '/api/bots/templates'), false);
  assert.equal(ok('POST', '/api/bots/brief'), true);
  assert.equal(ok('GET', '/api/bots/brief'), false);
  assert.equal(ok('POST', '/api/bots/brief/x'), false);
});

test('the phone manages a Bot: settings, End Bot, rename, its routines', () => {
  for (const a of ['bot', 'rename', 'pause-job', 'resume-job', 'run-job', 'schedule-title', 'unschedule', 'work']) {
    assert.equal(ok('POST', `/api/tasks/t1/${a}`), true, a);
    assert.equal(ok('GET', `/api/tasks/t1/${a}`), false, a);
    assert.equal(ok('POST', `/api/tasks/t1/${a}/x`), false, a);
  }
  for (const a of ['name-job', 'command', 'terminal']) assert.equal(ok('POST', `/api/tasks/t1/${a}`), false, a);
});

test('the phone starts a task that waits for room and says the computer closes', () => {
  assert.equal(ok('POST', '/api/tasks/t1/start-now'), true);
  assert.equal(ok('GET', '/api/tasks/t1/start-now'), false);
  assert.equal(ok('POST', '/api/mac/closing'), true);
});

test('Your computer on the phone: every computer, Make default, Forget, and asking the computer about its guard', () => {
  assert.equal(ok('GET', '/api/mac'), true);
  assert.equal(ok('POST', '/api/mac/primary'), true);
  assert.equal(ok('POST', '/api/mac/unpair'), true);
  // These only ask the computer: it switches its guard or forgets the phone after its own Touch ID (macguard.ts).
  assert.equal(ok('POST', '/api/mac/guard'), true);
  assert.equal(ok('POST', '/api/mac/guard/forget'), true);
  for (const [m, p] of [
    ['GET', '/api/mac/primary'],
    ['GET', '/api/mac/unpair'],
    ['GET', '/api/mac/guard'],
    ['GET', '/api/mac/guard/forget'],
    ['POST', '/api/mac/guard/off'],
    ['POST', '/api/mac/guard/forget/x'],
    ['POST', '/api/mac/rename'],
    ['POST', '/api/mac/unpair/x'],
  ]) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone reads providers, adds one (the route lets only an admin add more than a default) and sets a key', () => {
  assert.equal(ok('GET', '/api/providers'), true);
  assert.equal(ok('POST', '/api/providers'), true);
  // A single computer: the key goes into its Keychain (providers.ts setLocalKey). A single-user server (the CI's server
  // mode run) takes keys only in its env file, so there it stays off the phone.
  assert.equal(ok('POST', '/api/providers/openrouter/key'), process.env.TASKDESK_MODE !== 'server');
  for (const [m, p] of [
    ['POST', '/api/providers/openrouter/refresh'],
    ['GET', '/api/providers/openrouter/open-models'],
    ['POST', '/api/providers/openrouter/authorize'],
    ['POST', '/api/providers/catalog'],
    ['GET', '/api/providers/openrouter/delete'],
    ['GET', '/api/providers/codex/login'],
    ['POST', '/api/providers/codex/login/t1'],
    ['GET', '/api/providers/codex/login/t1/code'],
    ['POST', '/api/providers/codex/login/t1/other'],
    ['POST', '/api/providers/codex/login/t1/code/x'],
    ['POST', '/api/providers/codex/status'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test("the phone uses a provider's menu and Add provider as the web: the list, edit, remove, email, order, sign-in", () => {
  // The routes decide who may: Edit and Remove an admin only on a shared server (routes/accounts.ts editsProviders).
  for (const [m, p] of [
    ['GET', '/api/providers/catalog'],
    ['GET', '/api/providers/codex/status'],
    ['POST', '/api/providers/openrouter'],
    ['POST', '/api/providers/openrouter/delete'],
    ['POST', '/api/providers/codex/email'],
    ['POST', '/api/providers/codex/account-order'],
    // Codex or Antigravity without a terminal: start it, follow its page and code, send the code Google shows.
    ['POST', '/api/providers/antigravity/login'],
    ['GET', '/api/providers/antigravity/login/t1'],
    ['POST', '/api/providers/antigravity/login/t1/code'],
  ] as const) assert.equal(ok(m, p), true, `${m} ${p}`);
});

test('the phone reads the models and sets the model of a task, nothing more', () => {
  assert.equal(ok('GET', '/api/models'), true);
  assert.equal(ok('POST', '/api/models'), false);
  assert.equal(ok('GET', '/api/models/x'), false);
  assert.equal(ok('POST', '/api/tasks/t1/model'), true);
  assert.equal(ok('POST', '/api/tasks/t1/traits'), true);
  assert.equal(ok('GET', '/api/tasks/t1/traits'), false);
  assert.equal(ok('POST', '/api/tasks/t1/context'), true);
});

test('phone history, side chats, commands and handover are exact per-chat POST actions', () => {
  for (const action of ['delete', 'rewind-preview', 'rewind', 'fork', 'side', 'context', 'slash', 'handover']) {
    const path = '/api/tasks/t1/' + action;
    assert.equal(ok('POST', path), true, action);
    for (const method of ['GET', 'DELETE', 'PUT']) assert.equal(ok(method, path), false, method + ' ' + action);
    assert.equal(ok('POST', path + '/other'), false);
    assert.equal(ok('POST', '/api/tasks/' + action), false);
    assert.equal(ok('POST', '/api/other/t1/' + action), false);
  }
});

test('the phone may read the Usage page and pick a Claude account\'s plan (the route checks who may)', () => {
  assert.equal(ok('GET', '/api/usage'), true);
  assert.equal(ok('POST', '/api/usage'), false);
  assert.equal(ok('POST', '/api/usage/plan'), true);
  assert.equal(ok('GET', '/api/usage/plan'), false);
  assert.equal(ok('POST', '/api/usage/plan/x'), false);
});

test('the phone may turn a task\'s priority on and off', () => {
  assert.equal(ok('POST', '/api/tasks/t1/priority'), true);
  assert.equal(ok('GET', '/api/tasks/t1/priority'), false);
});

test('the phone may compact a task (the iPhone\'s Compact session)', () => {
  assert.equal(ok('POST', '/api/tasks/abc12345/compact'), true);
});

test('the phone reads, adds and changes issues, manages groups and imports (Settings › To-dos), edits tags, deletes and restores', () => {
  assert.equal(ok('GET', '/api/issues'), true);
  assert.equal(ok('POST', '/api/issues'), true);
  assert.equal(ok('GET', '/api/issues/TAS-2'), true);
  assert.equal(ok('POST', '/api/issues/TAS-2'), true);
  for (const [m, p] of [
    ['POST', '/api/issues/groups'],
    ['POST', '/api/issues/groups/g1'],
    ['DELETE', '/api/issues/groups/g1'],
    ['DELETE', '/api/issues/TAS-2'],
    ['POST', '/api/issues/labels'],
    ['DELETE', '/api/issues/labels/bug'],
    ['POST', '/api/issues/restore'],
    ['GET', '/api/issues/import'],
    ['GET', '/api/issues/import/linear'],
    ['POST', '/api/issues/import/linear'],
    ['GET', '/api/issues/import/github'],
    ['POST', '/api/issues/import/github'],
    ['POST', '/api/issues/import/csv'],
  ]) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['GET', '/api/issues/groups'],
    ['GET', '/api/issues/import/csv'],
    ['POST', '/api/issues/import/jira'],
    ['GET', '/api/issues/restore'],
    ['DELETE', '/api/issues/restore'],
    ['DELETE', '/api/issues/labels'],
    ['POST', '/api/issues/labels/bug'],
    ['DELETE', '/api/issues/labels/bug/extra'],
    ['DELETE', '/api/issues/TAS-2/extra'],
    ['GET', '/api/issues/TAS-2/extra'],
  ]) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may cancel a voice message that transcribes and transcribe one again (#1254)', () => {
  assert.equal(ok('POST', '/api/tasks/t1/voice-cancel'), true);
  assert.equal(ok('POST', '/api/tasks/t1/voice-retry'), true);
  assert.equal(ok('GET', '/api/tasks/t1/voice-cancel'), false);
  assert.equal(ok('POST', '/api/tasks/t1/voice-cancel/x'), false);
});

test('the phone may upload a recording and wait for its text (dictation), nothing else of /api/voice', () => {
  assert.equal(ok('POST', '/api/voice'), true);
  assert.equal(ok('GET', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677/text'), true);
  assert.equal(ok('GET', '/api/voice'), false);
  assert.equal(ok('POST', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677/text'), false);
  assert.equal(ok('GET', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677'), false);
});

test('the phone may read its dictation status (its speech languages), and post audio and clean-ups', () => {
  assert.equal(ok('GET', '/api/dictate'), true);
  assert.equal(ok('POST', '/api/dictate'), true);
  assert.equal(ok('POST', '/api/dictate/cleanup'), true);
  assert.equal(ok('GET', '/api/dictate/cleanup'), false);
  assert.equal(ok('DELETE', '/api/dictate'), false);
});

test('phone builds in the stores can still reach their core routes', () => {
  for (const [method, path] of [
    ['GET', '/api/me'],
    ['GET', '/api/folders'],
    ['GET', '/api/models'],
    ['GET', '/api/track'],
    ['GET', '/api/server-update'],
    ['POST', '/api/tasks'],
    ['POST', '/api/tasks/task-1/seen'],
    ['POST', '/api/voice'],
    ['POST', '/api/upload'],
  ]) assert.equal(ok(method, path), true, `${method} ${path}`);
});

test('the phone may read the brief of a Connect, list, search, add and remove connectors and set them per folder, nothing else of the connectors API', () => {
  for (const [m, p] of [
    ['GET', '/api/connectors'],
    ['POST', '/api/connectors'],
    ['GET', '/api/connectors/prompt'],
    ['GET', '/api/connectors/list'],
    ['GET', '/api/connectors/search'],
    ['POST', '/api/connectors/add'],
    ['POST', '/api/connectors/remove'],
  ]) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['POST', '/api/connectors/prompt'],
    ['DELETE', '/api/connectors'],
    ['GET', '/api/connectors/add'],
    ['POST', '/api/connectors/list'],
    ['GET', '/api/connectors/remove'],
    ['GET', '/api/connectors/keys'],
    ['POST', '/api/connectors/keys'],
    ['POST', '/api/connectors/login'],
    ['GET', '/api/connectors/status'],
    ['GET', '/api/connectors/prompt/x'],
    ['POST', '/api/connectors/add/x'],
  ]) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings parity: the phone reads and changes what the web shows on AI providers, Passwords, Your computer and Environments', () => {
  // AI providers › Preferred AI model.
  assert.equal(ok('POST', '/api/use'), true);
  assert.equal(ok('GET', '/api/use'), false);
  assert.equal(ok('POST', '/api/use/x'), false);
  // Passwords and keys: the vault list, a new vault, import (preview first), copy a connected vault in.
  assert.equal(ok('GET', '/api/passwords'), true);
  // A vault's page: Rename and Delete vault (an item's archive, restore and delete for good go through /api/vault/passwords).
  // Move to a protected vault…: the suggestions and move-many (a single move is sealed again on the phone itself).
  for (const p of ['vault', 'preview', 'import', 'copy', 'stop-sync', 'rename', 'delete-vault', 'move-many']) assert.equal(ok('POST', `/api/passwords/${p}`), true, p);
  for (const p of ['reveal', 'code', 'item', 'delete-item', 'restore-item', 'level', 'move', 'generate']) assert.equal(ok('POST', `/api/passwords/${p}`), false, p);
  assert.equal(ok('GET', '/api/passwords/work/suggestions'), true);
  assert.equal(ok('POST', '/api/passwords/work/suggestions'), false);
  assert.equal(ok('GET', '/api/passwords/rename'), false);
  assert.equal(ok('GET', '/api/passwords/work/items'), false);
  assert.equal(ok('POST', '/api/passwords'), false);
  // Your computer › Your Chrome and Import from your computer.
  assert.equal(ok('GET', '/api/chromebridge'), true);
  assert.equal(ok('POST', '/api/chromebridge/reload'), true);
  assert.equal(ok('POST', '/api/chromebridge/rotate'), true);
  // A connect code and Developer install / Update & reload on the person's own computer; the .zip and the tabs stay off.
  assert.equal(ok('POST', '/api/chromebridge/code'), true);
  assert.equal(ok('POST', '/api/chromebridge/install'), true);
  assert.equal(ok('GET', '/api/chromebridge/install'), false);
  assert.equal(ok('GET', '/api/chromebridge/download'), false);
  assert.equal(ok('POST', '/api/chromebridge/download'), false);
  assert.equal(ok('GET', '/api/chromebridge/tabs'), false);
  assert.equal(ok('POST', '/api/chromebridge/tabs/1/share'), false);
  assert.equal(ok('POST', '/api/chromebridge/install/x'), false);
  // Open on my computer: the extension's Chrome Web Store page in Chrome on the person's computer (a POST only).
  assert.equal(ok('POST', '/api/chromebridge/open-store'), true);
  assert.equal(ok('GET', '/api/chromebridge/open-store'), false);
  assert.equal(ok('POST', '/api/chromebridge/open-store/x'), false);
  // Agent browser › Taskdesk Chrome: state, sites, cookie names, open, send, share; never its settings.
  assert.equal(ok('GET', '/api/macbrowser'), true);
  assert.equal(ok('GET', '/api/macbrowser/sites'), true);
  assert.equal(ok('GET', '/api/macbrowser/preview'), true);
  for (const p of ['open', 'send', 'share']) assert.equal(ok('POST', `/api/macbrowser/${p}`), true, p);
  assert.equal(ok('POST', '/api/macbrowser/settings'), false);
  assert.equal(ok('POST', '/api/macbrowser'), false);
  assert.equal(ok('GET', '/api/macbrowser/send'), false);
  assert.equal(ok('POST', '/api/macbrowser/sites'), false);
  assert.equal(ok('POST', '/api/macbrowser/send/x'), false);
  assert.equal(ok('GET', '/api/import-computer'), true);
  assert.equal(ok('POST', '/api/import-computer/scan'), true);
  assert.equal(ok('POST', '/api/import-computer/run'), true);
  for (const p of ['open', 'signin', 'claude']) assert.equal(ok('POST', `/api/import-computer/${p}`), false, p);
  assert.equal(ok('POST', '/api/import-computer/claude/code'), false);
  // Environments › Shared links: the list and Stop.
  assert.equal(ok('GET', '/api/mesh/shares'), true);
  assert.equal(ok('DELETE', '/api/mesh/shares/s1'), true);
  assert.equal(ok('POST', '/api/mesh/shares'), true);
  assert.equal(ok('GET', '/api/mesh/shares/s1'), false);
  assert.equal(ok('DELETE', '/api/mesh/shares'), false);
  assert.equal(ok('GET', '/api/mesh/join'), false);
});

test('Settings › Memory on the phone: the notes, one note, save, forget, restore and the import; nothing else', () => {
  for (const [m, p] of [
    ['GET', '/api/memory'],
    ['GET', '/api/memory/notes/user_role'],
    ['POST', '/api/memory/notes'],
    ['DELETE', '/api/memory/notes/user_role'],
    ['POST', '/api/memory/notes/user_role/restore'],
    ['POST', '/api/memory/import'],
  ] as const) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['POST', '/api/memory'],
    ['GET', '/api/memory/day'],
    ['GET', '/api/memory/search'],
    ['POST', '/api/memory/reindex'],
    ['GET', '/api/memory/notes'],
    ['POST', '/api/memory/notes/user_role'],
    ['GET', '/api/memory/notes/user_role/restore'],
    ['POST', '/api/memory/notes/user_role/other'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings › Messenger apps on the phone: WhatsApp and the other messengers set up, link and allow; no sending', () => {
  for (const [m, p] of [
    ['GET', '/api/chat'],
    ['GET', '/api/whatsapp'],
    ['GET', '/api/whatsapp/status'],
    ['POST', '/api/whatsapp/link'],
    ['POST', '/api/whatsapp/unlink'],
    ['POST', '/api/whatsapp/allow'],
    ['POST', '/api/whatsapp/invite'],
    ['GET', '/api/channels/telegram'],
    ['POST', '/api/channels/telegram/setup'],
    ['POST', '/api/channels/slack/link'],
    ['POST', '/api/channels/discord/allow'],
    ['POST', '/api/channels/email/unlink'],
  ] as const) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['POST', '/api/chat/send'],
    ['POST', '/api/chat/react'],
    ['POST', '/api/chat/new'],
    ['POST', '/api/whatsapp/send'],
    ['POST', '/api/whatsapp/react'],
    ['POST', '/api/whatsapp/new'],
    ['POST', '/api/whatsapp'],
    ['GET', '/api/whatsapp/link'],
    ['POST', '/api/channels/telegram'],
    ['GET', '/api/channels/telegram/setup'],
    ['POST', '/api/channels/telegram/other'],
    ['GET', '/api/channels'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings › Passwords and keys › Keys on the phone: the list, changes and Show/Copy like the web (the route keeps reveal to the own keys that fill at once)', () => {
  for (const [m, p] of [
    ['GET', '/api/secrets'],
    ['GET', '/api/secrets/needs'],
    ['POST', '/api/secrets/set'],
    ['POST', '/api/secrets/delete'],
    ['POST', '/api/secrets/level'],
    ['POST', '/api/secrets/check'],
    ['POST', '/api/secrets/title'],
    ['POST', '/api/secrets/reveal'],
  ] as const) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['GET', '/api/secrets/reveal'],
    ['POST', '/api/secrets/reveal/x'],
    ['POST', '/api/secrets'],
    ['GET', '/api/secrets/set'],
    ['POST', '/api/secrets/set/x'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings › Webhooks, Agent browser and Team on the phone', () => {
  for (const [m, p] of [
    ['GET', '/api/webhooks'],
    ['POST', '/api/webhooks'],
    ['PATCH', '/api/webhooks/w1'],
    ['DELETE', '/api/webhooks/w1'],
    ['GET', '/api/browser/routes'],
    ['POST', '/api/browser/routes'],
    ['GET', '/api/browser/sensitive'],
    ['POST', '/api/browser/sensitive'],
    ['GET', '/api/browser/home-ip'],
    ['POST', '/api/browser/home-ip'],
    ['GET', '/api/people-admin'],
    ['POST', '/api/people-admin'],
    ['POST', '/api/people-admin/x'],
    ['DELETE', '/api/people-admin/x'],
    ['POST', '/api/people-admin/x/invite'],
  ] as const) assert.equal(ok(m, p), true, `${m} ${p}`);
  for (const [m, p] of [
    ['POST', '/api/webhooks/w1'],
    ['GET', '/api/webhooks/w1'],
    ['DELETE', '/api/webhooks'],
    ['PATCH', '/api/webhooks/w1/x'],
    ['DELETE', '/api/browser/routes'],
    ['DELETE', '/api/browser/home-ip'],
    ['POST', '/api/browser/default/import'],
    ['POST', '/api/browser/routes/x'],
    ['DELETE', '/api/people-admin'],
    ['GET', '/api/people-admin/x'],
    ['DELETE', '/api/people-admin/x/y'],
    ['POST', '/api/people-admin/x/y'],
    ['GET', '/api/people-admin/x/invite'],
    ['POST', '/api/people/x'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings › Maintenance parity: the phone reads every device version and picks a paired computer’s channel', () => {
  assert.equal(ok('GET', '/api/devices'), true);
  assert.equal(ok('POST', '/api/devices'), false);
  // A desktop app's own report stays on the desktop app.
  assert.equal(ok('POST', '/api/devices/seen'), false);
  assert.equal(ok('POST', '/api/mac/update-channel'), true);
  assert.equal(ok('GET', '/api/mac/update-channel'), false);
  // The server's own channel stays POST /api/server-update; a computer's local route is not the phone's.
  assert.equal(ok('POST', '/api/update-channel'), false);
});

test('Settings › Environments: Load (read only) and the pairing link (GET only); the rest of /api/system and /api/mobile stays off', () => {
  assert.equal(allowed('GET', ['api', 'system', 'history']), true);
  assert.equal(allowed('GET', ['api', 'mobile', 'pair']), true);
  for (const [m, p] of [['POST', 'system/history'], ['GET', 'system'], ['POST', 'system/fix'], ['GET', 'system/history/x'], ['POST', 'mobile/pair'], ['POST', 'mobile/token'], ['GET', 'mobile/token'], ['GET', 'mobile/pair/x']] as const) {
    assert.equal(allowed(m, ['api', ...p.split('/')]), false, `${m} ${p}`);
  }
});

test('Settings parity: Passwords and keys on the phone connects Bitwarden or KeePassXC, gives the phone a computer\'s vaults and removes a computer', () => {
  assert.equal(ok('POST', '/api/site-logins/vault'), true);
  assert.equal(ok('POST', '/api/site-logins/computer/share'), true);
  assert.equal(ok('POST', '/api/site-logins/mac/remove'), true);
  // The rest stays the web's (or goes through /api/vault on the phone): reading the page, the setup of a computer,
  // the index, requests and the Mac's dialog.
  for (const p of ['remove', 'index', 'phone-token', 'ask-mac', 'ask-phone', 'deny', 'sync']) assert.equal(ok('POST', `/api/site-logins/${p}`), false, p);
  assert.equal(ok('GET', '/api/site-logins'), false);
  assert.equal(ok('GET', '/api/site-logins/vault'), false);
  assert.equal(ok('POST', '/api/site-logins/mac/approve'), false);
  assert.equal(ok('POST', '/api/site-logins/computer/other'), false);
});

test('an export file for Import may be as large as the import route reads; other bodies stay small', async () => {
  const { bodyLimitOf } = await import('./mobile.ts');
  assert.equal(bodyLimitOf('/api/passwords/import'), 45 * 1024 * 1024);
  assert.equal(bodyLimitOf('/api/passwords/preview'), 45 * 1024 * 1024);
  assert.equal(bodyLimitOf('/api/passwords/vault'), 1024 * 1024);
  assert.equal(bodyLimitOf('/api/site-logins/vault'), 1024 * 1024);
  assert.equal(bodyLimitOf('/api/upload'), 50 * 1024 * 1024);
});

test('Settings parity: the phone sets a connected computer up for the vaults', () => {
  assert.equal(ok('POST', '/api/site-logins/computer'), true);
  assert.equal(ok('GET', '/api/site-logins/computer'), false);
});

test('the phone may sign a Microsoft account in again with a code: start it, read its code; nothing else of it', () => {
  assert.equal(ok('POST', '/api/logins/device'), true);
  assert.equal(ok('GET', '/api/logins/device/ab12cd34'), true);
  for (const [m, p] of [
    ['GET', '/api/logins/device'],
    ['POST', '/api/logins/device/ab12cd34'],
    ['DELETE', '/api/logins/device/ab12cd34'],
    ['GET', '/api/logins/login/ab12cd34'],
    ['GET', '/api/logins/device/ab12cd34/x'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may check a connector and set its level (the route refuses agents); nothing else of logins', () => {
  assert.equal(ok('POST', '/api/logins/check'), true);
  assert.equal(ok('POST', '/api/logins/level'), true);
  for (const [m, p] of [
    ['GET', '/api/logins/level'],
    ['GET', '/api/logins/check'],
    ['POST', '/api/logins/level/x'],
    ['POST', '/api/logins/finish'],
    ['GET', '/api/logins/redirect'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Settings › Maintenance › Your computers: the phone starts Update now on a paired computer', () => {
  assert.equal(ok('POST', '/api/mac/update'), true);
  assert.equal(ok('GET', '/api/mac/update'), false);
  assert.equal(ok('POST', '/api/mac/update/x'), false);
});

test('Settings parity: Settings › GitHub on the phone reads and changes the GitHub App and signs out (the routes refuse agents)', () => {
  assert.equal(ok('GET', '/api/github/app'), true);
  assert.equal(ok('POST', '/api/github/app'), true);
  assert.equal(ok('POST', '/api/github/logout'), true);
  for (const [m, p] of [
    ['GET', '/api/github/logout'],
    ['DELETE', '/api/github/app'],
    ['POST', '/api/github/app/x'],
    ['POST', '/api/github/logout/x'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('Inbox on a phone uses only the person’s actions and the keyed outbox', () => {
  const cases: Record<string, string[]> = {
    GET: ['', '/search', '/connectors', '/calendar', '/threads/a', '/threads/a/mail', '/threads/a/labels', '/threads/a/slack', '/outbox'],
    POST: ['/open', '/auto', '/rules', '/sync', '/sources', '/sources/a', '/sources/a/study', '/threads/a',
      '/threads/a/research', '/threads/a/session', '/threads/a/gmail', '/threads/a/slack', '/outbox', '/outbox/settings', '/outbox/send-123/cancel'],
    DELETE: ['/sources/a'],
  };
  const denied = ['/threads', '/threads/a/send', '/threads/a/sent', '/compose', '/sources/a/style',
    '/threads/a/session/extra', '/threads/a%2Fb', '/outbox/send-123/restore', '/unknown'];
  for (const suffix of [...Object.values(cases).flat(), ...denied]) {
    for (const method of [...Object.keys(cases), 'PUT', 'PATCH']) {
      assert.equal(ok(method, '/api/inbox' + suffix), cases[method]?.includes(suffix) ?? false, method + ' ' + suffix);
    }
  }
});

test('chat parity: Linear issues are read-only and task chat actions pass the phone allowlist', () => {
  assert.equal(ok('GET', '/api/tasks/abc/linear'), true);
  assert.equal(ok('POST', '/api/tasks/abc/linear'), false);
  assert.equal(ok('GET', '/api/tasks/abc/linear/extra'), false);
  assert.equal(ok('POST', '/api/tasks/abc/route-mode'), true);
  assert.equal(ok('POST', '/api/tasks/abc/pin'), true);
  assert.equal(ok('POST', '/api/tasks/abc/model'), true);
  assert.equal(ok('POST', '/api/tasks/abc/reply'), true);
  assert.equal(ok('GET', '/api/providers'), true);
});

test('Message actions parity: the phone may react to a message, take back a queued one, and read a tool step input as JSON', () => {
  assert.equal(ok('POST', '/api/tasks/t1/react'), true);
  assert.equal(ok('GET', '/api/tasks/t1/react'), false);
  assert.equal(ok('POST', '/api/tasks/t1/cancel-queued'), true);
  assert.equal(ok('GET', '/api/tasks/t1/events/e1/input'), true);
  assert.equal(ok('POST', '/api/tasks/t1/events/e1/input'), false);
  assert.equal(ok('GET', '/api/tasks/t1/events/e1/other'), false);
  assert.equal(ok('GET', '/api/tasks/t1/events/e1'), false);
});

test('chat details are read-only, schedule editing excludes gates, and only a task phone terminal opens', () => {
  for (const method of ['GET', 'POST']) {
    const reads = ['info', 'files', 'changes', 'linear', 'published', 'panel'];
    const writes = ['schedule-time', 'unschedule', 'brief', 'phone-terminal', 'phone-terminal-read', 'phone-terminal-input'];
    for (const action of [...reads, ...writes, 'command', 'terminal', 'name-job', 'file', 'open-claude', 'publish']) {
      const url = '/api/tasks/t1/' + action;
      assert.equal(ok(method, url), (method === 'GET' ? reads : writes).includes(action), method + ' ' + url);
      assert.equal(ok(method, url + '/extra'), false);
      assert.equal(ok('DELETE', url), false);
    }
    assert.equal(ok(method, '/api/terminal'), false);
  }
  assert.equal(ok('GET', '/api/folders/sub'), true);
  assert.equal(ok('POST', '/api/folders/sub'), false);
  assert.equal(ok('GET', '/api/folders/sub/extra'), false);
});
