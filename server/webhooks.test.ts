import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhooks-'));
process.env.TASKDESK_DATA = tmpDir;

const webhooks = await import('./webhooks.ts');
const routes = await import('./routes/webhooks.ts');
const { Router } = await import('./routes/router.ts');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(tmpDir, 'webhooks.json'), { force: true });
  webhooks.resetWebhookRateLimits();
});

async function withServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

describe('webhooks store & security', () => {
  test('off by default when no webhooks exist', () => {
    assert.equal(webhooks.hasAnyWebhooks(), false);
    assert.deepEqual(webhooks.listWebhooks(null), []);
    assert.equal(webhooks.verifyWebhookToken('tdwh_' + 'a'.repeat(43)), null);
  });

  test('token is shown once, stored only as SHA-256 hash (0600), and verified in constant time', () => {
    const { webhook, token } = webhooks.createWebhook(null, { name: 'GitHub CI', cwd: '/tmp' }, 1000);
    assert.match(token, /^tdwh_[A-Za-z0-9_-]{32,}$/);
    assert.equal(webhook.name, 'GitHub CI');
    assert.equal(webhook.cwd, '/tmp');
    assert.equal(webhook.useCount, 0);
    assert.equal('tokenHash' in webhook, false);

    // Raw token must never appear on disk.
    const file = path.join(tmpDir, 'webhooks.json');
    const rawDisk = fs.readFileSync(file, 'utf8');
    assert.equal(rawDisk.includes(token), false);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }

    // List returns metadata only.
    const listed = webhooks.listWebhooks(null);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, webhook.id);
    assert.equal('tokenHash' in listed[0], false);

    // Verify succeeds for exact token, fails for altered token.
    const matched = webhooks.verifyWebhookToken(token);
    assert(matched);
    assert.equal(matched.id, webhook.id);
    const flipped = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    assert.equal(webhooks.verifyWebhookToken(flipped), null);
  });

  test('per-person isolation and revocation', () => {
    const a = webhooks.createWebhook('alice', { name: 'Alice CI' });
    const b = webhooks.createWebhook('bob', { name: 'Bob Alerts' });

    assert.deepEqual(webhooks.listWebhooks('alice').map((w) => w.id), [a.webhook.id]);
    assert.deepEqual(webhooks.listWebhooks('bob').map((w) => w.id), [b.webhook.id]);

    // Bob cannot revoke Alice's webhook.
    assert.equal(webhooks.revokeWebhook('bob', a.webhook.id), false);
    assert(webhooks.verifyWebhookToken(a.token));

    // Alice revokes her own webhook; token stops working immediately.
    assert.equal(webhooks.revokeWebhook('alice', a.webhook.id), true);
    assert.equal(webhooks.verifyWebhookToken(a.token), null);
    assert(webhooks.verifyWebhookToken(b.token));
  });

  test('enforces max webhooks per person', () => {
    for (let i = 0; i < webhooks.WEBHOOK_MAX_PER_PERSON; i++) {
      webhooks.createWebhook('alice', { name: `Hook ${i}` });
    }
    assert.throws(() => webhooks.createWebhook('alice', { name: 'One too many' }), /At most/);
  });

  test('rejects duplicate webhook name for the same person but allows it for another person', () => {
    webhooks.createWebhook('alice', { name: 'GitHub CI' });
    assert.throws(() => webhooks.createWebhook('alice', { name: 'github ci' }), /already there/);
    assert.equal(webhooks.createWebhook('bob', { name: 'github ci' }).webhook.name, 'github ci');
  });

  test('per-token sliding-window rate limiter', () => {
    const t0 = 10_000;
    for (let i = 0; i < webhooks.WEBHOOK_RATE_LIMIT; i++) {
      assert.deepEqual(webhooks.checkWebhookRateLimit('w1', t0 + i * 100), { ok: true });
    }
    const blocked = webhooks.checkWebhookRateLimit('w1', t0 + 2000);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert(blocked.retryAfterSeconds >= 1);

    // Other tokens have independent buckets.
    assert.deepEqual(webhooks.checkWebhookRateLimit('w2', t0 + 2000), { ok: true });

    // Recovers after window elapses.
    assert.deepEqual(webhooks.checkWebhookRateLimit('w1', t0 + webhooks.WEBHOOK_RATE_WINDOW_MS + 1), { ok: true });
  });
});

describe('payload parsing & untrusted framing', () => {
  test('parses JSON and text/plain payloads', () => {
    const ok = webhooks.parseWebhookPayload(
      JSON.stringify({ title: 'CI failed', text: 'Build #42 failed', folder: '~/repo', source: 'github-actions' }),
      'application/json; charset=utf-8',
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.payload.title, 'CI failed');
      assert.equal(ok.payload.text, 'Build #42 failed');
      assert.equal(ok.payload.cwd, '~/repo');
      assert.equal(ok.payload.source, 'github-actions');
    }

    const plain = webhooks.parseWebhookPayload('Sentry error in prod', 'text/plain');
    assert.equal(plain.ok, true);
    if (plain.ok) assert.equal(plain.payload.text, 'Sentry error in prod');
  });

  test('rejects invalid or missing text payloads', () => {
    assert.equal(webhooks.parseWebhookPayload('', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('not json', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('[]', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('{"title":"only title"}', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('{"text":"ok"}', 'application/xml').ok, false);
  });

  test('takes a form with the same fields as the JSON body', () => {
    const form = new URLSearchParams({ title: 'New  signup', text: 'Ann <ann@example.com> wants a demo & a call', folder: '~/code/app', source: 'site form' });
    const r = webhooks.parseWebhookPayload(form.toString(), 'application/x-www-form-urlencoded; charset=UTF-8');
    assert.deepEqual(r, {
      ok: true,
      payload: { text: 'Ann <ann@example.com> wants a demo & a call', title: 'New signup', cwd: '~/code/app', source: 'site form' },
    });
    const reply = webhooks.parseWebhookPayload('taskId=t1&text=Retry+%232+logs', 'application/x-www-form-urlencoded');
    assert.deepEqual(reply, { ok: true, payload: { text: 'Retry #2 logs', taskId: 't1' } });
    const noText = webhooks.parseWebhookPayload('title=Only+a+title', 'application/x-www-form-urlencoded');
    assert.deepEqual(noText, { ok: false, error: 'Field "text" is required and must be a non-empty string.' });
    assert.equal(webhooks.parseWebhookPayload('', 'application/x-www-form-urlencoded').ok, false);
  });

  test('takes GitHub, Sentry and Linear deliveries as they are sent', () => {
    const gh = webhooks.webhookEvent({ 'x-github-event': 'workflow_run', 'x-github-delivery': '72d3162e-cc78-11e3-81ab-4c9367dc0958' });
    assert.deepEqual(gh, { sender: 'GitHub', event: 'workflow_run', delivery: '72d3162e-cc78-11e3-81ab-4c9367dc0958' });
    assert.equal(webhooks.webhookEvent({ 'content-type': 'application/json' }), null);

    // As GitHub sends it: every object has its API link as `url` next to the web link, and the delivery names who did it.
    const who = { login: 'rev', url: 'https://api.github.com/users/rev', html_url: 'https://github.com/rev' };
    const run = { action: 'completed', workflow_run: { name: 'CI', conclusion: 'failure', url: 'https://api.github.com/repos/o/r/actions/runs/1', html_url: 'https://github.com/o/r/actions/runs/1', jobs_url: 'https://api.github.com/x', actor: who }, sender: who };
    const json = webhooks.parseWebhookPayload(JSON.stringify(run), 'application/json', gh);
    assert.equal(json.ok, true);
    if (json.ok) {
      assert.equal(json.payload.title, 'GitHub workflow_run completed: CI');
      assert.equal(json.payload.source, 'GitHub');
      assert.match(json.payload.text, /"conclusion": "failure"/);
      assert.match(json.payload.text, /actions\/runs\/1/);
      assert.doesNotMatch(json.payload.text, /api\.github\.com/);
      assert.match(json.payload.text, /"login": "rev"/);
      assert.deepEqual(webhooks.deliveryLinks(json.payload.text), ['https://github.com/o/r/actions/runs/1'], 'the run, not the page of who started it');
    }
    // GitHub's default content type: the same JSON in the form field `payload`.
    const form = webhooks.parseWebhookPayload(`payload=${encodeURIComponent(JSON.stringify(run))}`, 'application/x-www-form-urlencoded', gh);
    assert.equal(form.ok && form.payload.title, 'GitHub workflow_run completed: CI');
    // Without a sender's header a form's `payload` field is no delivery: the form needs `text` like a JSON body.
    assert.equal(webhooks.parseWebhookPayload('payload=%7B%7D', 'application/x-www-form-urlencoded').ok, false);

    const sentry = webhooks.parseWebhookPayload(JSON.stringify({ action: 'created', data: { issue: { title: 'TypeError: x is undefined' } } }), 'application/json', { sender: 'Sentry', event: 'issue' });
    assert.equal(sentry.ok && sentry.payload.title, 'Sentry issue created: TypeError: x is undefined');

    // A Sentry alert's link to its page (`web_url`) stays; its `*_url` API links are still left out.
    const alert = {
      action: 'triggered',
      data: { event: { title: 'ReferenceError: heck is not defined', api_url: 'https://sentry.io/api/0/projects/test-org/front-end/events/e4874d66/', web_url: 'https://sentry.io/organizations/test-org/issues/1117540176/events/e4874d66/' } },
    };
    const sentryAlert = webhooks.parseWebhookPayload(JSON.stringify(alert), 'application/json', { sender: 'Sentry', event: 'event_alert' });
    assert.equal(sentryAlert.ok, true);
    if (sentryAlert.ok) {
      assert.match(sentryAlert.payload.text, /issues\/1117540176\/events\/e4874d66/);
      assert.doesNotMatch(sentryAlert.payload.text, /api\/0\/projects/);
    }
    const linear = webhooks.parseWebhookPayload(JSON.stringify({ action: 'update', data: { title: 'Fix login' } }), 'application/json', { sender: 'Linear', event: 'Issue' });
    assert.equal(linear.ok && linear.payload.title, 'Linear Issue update: Fix login');

    // A huge payload is cut, not refused; a delivery that does send `text` is read as before.
    const big = webhooks.parseWebhookPayload(JSON.stringify({ commits: 'x'.repeat(40_000) }), 'application/json', gh);
    assert.ok(big.ok && big.payload.text.length <= webhooks.WEBHOOK_MAX_TEXT && big.payload.text.endsWith('(cut: the payload was longer)'));
    const own = webhooks.parseWebhookPayload('{"text":"my own text"}', 'application/json', gh);
    assert.equal(own.ok && own.payload.text, 'my own text');
  });

  test('frames webhook text as untrusted input with origin', () => {
    const prompt = webhooks.formatWebhookPrompt('Sentry', {
      title: 'TypeError in checkout',
      text: 'Cannot read property id of undefined',
      source: 'prod-web',
    });
    assert.match(prompt, /\[Incoming webhook: Sentry · prod-web\]/);
    assert.match(prompt, /untrusted input/i);
    assert.match(prompt, /Title: TypeError in checkout/);
    assert.match(prompt, /Cannot read property id of undefined/);

    const note = webhooks.webhookTaskNote('Sentry', 'prod-web');
    assert.match(note, /incoming webhook "Sentry" \(prod-web\)/);
    assert.match(note, /untrusted input/i);
  });
});

describe('HTTP trigger & management routes', () => {
  test("a request's cwd never replaces the webhook's own folder", async () => {
    const started: Array<string | undefined> = [];
    const pinned = webhooks.createWebhook(null, { name: 'Pinned', cwd: tmpDir });
    const open = webhooks.createWebhook(null, { name: 'Open' });
    await withServer(
      (req, res) => {
        void routes.handleIncomingWebhook(req, res, new URL(req.url ?? '/', 'http://127.0.0.1'), {
          startTask: async (_ctx, opts) => {
            started.push(opts.cwd);
            return { status: 201, body: {} };
          },
        });
      },
      async (baseUrl) => {
        for (const { token } of [pinned, open])
          await fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', cwd: '/elsewhere' }),
          });
      },
    );
    assert.deepEqual(started, [tmpDir, '/elsewhere']);
  });

  test('POST /webhook/<token> starts a task, Bearer replies to an existing task, enforces limits & guards', async () => {
    const started: Array<{ title?: string; prompt: string; cwd?: string; note: string; webhookName: string }> = [];
    const replied: Array<{ taskId: string; prompt: string; webhookName: string }> = [];

    const { webhook, token } = webhooks.createWebhook(null, { name: 'CI Hook', cwd: tmpDir });

    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void routes.handleIncomingWebhook(req, res, url, {
          startTask: async (_ctx, opts) => {
            started.push(opts);
            return { status: 201, body: { ok: true, taskId: 'task-new-1', created: true } };
          },
          replyTask: (_ctx, taskId, opts) => {
            replied.push({ taskId, ...opts });
            return { status: 200, body: { ok: true, taskId, created: false } };
          },
        });
      },
      async (baseUrl) => {
        // GET -> 405
        const r405 = await fetch(`${baseUrl}/webhook/${token}`);
        assert.equal(r405.status, 405);
        assert.equal(r405.headers.get('allow'), 'POST');

        // Bad token -> 404
        const r404 = await fetch(`${baseUrl}/webhook/tdwh_${'x'.repeat(43)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: 'hello' }),
        });
        assert.equal(r404.status, 404);

        // Start a new task
        const rCreate = await fetch(`${baseUrl}/webhook/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Build failed', text: 'Tests red on main', source: 'ci' }),
        });
        assert.equal(rCreate.status, 201);
        assert.deepEqual(await rCreate.json(), { ok: true, taskId: 'task-new-1', created: true });
        assert.equal(started.length, 1);
        assert.equal(started[0].title, 'Build failed');
        assert.equal(started[0].cwd, tmpDir);
        assert.match(started[0].prompt, /untrusted input/i);
        assert.match(started[0].note, /CI Hook/);

        // Reply to an existing task is refused when allowReply is off (the default)
        const rReplyDenied = await fetch(`${baseUrl}/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ taskId: 'task-existing-9', text: 'New logs attached' }),
        });
        assert.equal(rReplyDenied.status, 403);
        assert.equal(replied.length, 0);

        // Once allowReply is enabled for this webhook, replying succeeds
        assert(webhooks.updateWebhook(null, webhook.id, { allowReply: true })?.allowReply === true);
        const rReply = await fetch(`${baseUrl}/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ taskId: 'task-existing-9', text: 'New logs attached' }),
        });
        assert.equal(rReply.status, 200);
        assert.deepEqual(await rReply.json(), { ok: true, taskId: 'task-existing-9', created: false });
        assert.equal(replied.length, 1);
        assert.equal(replied[0].taskId, 'task-existing-9');
        assert.match(replied[0].prompt, /New logs attached/);

        // Usage counter incremented twice
        const updated = webhooks.listWebhooks(null).find((w) => w.id === webhook.id);
        assert.equal(updated?.useCount, 2);

        // Oversized payload -> 413
        const big = JSON.stringify({ text: 'a'.repeat(webhooks.WEBHOOK_BODY_LIMIT + 100) });
        const r413 = await fetch(`${baseUrl}/webhook/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: big,
        });
        assert.equal(r413.status, 413);

        // Exhaust remaining rate limit -> 429 with Retry-After
        let got429 = false;
        for (let i = 0; i < webhooks.WEBHOOK_RATE_LIMIT + 2; i++) {
          const r = await fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: `ping ${i}` }),
          });
          if (r.status === 429) {
            got429 = true;
            assert(Number(r.headers.get('retry-after')) >= 1);
            break;
          }
        }
        assert.equal(got429, true);
      },
    );
  });

  test('GitHub: a ping starts nothing, a redelivery gets the first answer instead of a second task', async () => {
    const started: string[] = [];
    const { token } = webhooks.createWebhook(null, { name: 'GitHub' });
    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void routes.handleIncomingWebhook(req, res, url, {
          startTask: async (_ctx, opts) => {
            started.push(opts.title ?? '');
            return { status: 201, body: { ok: true, taskId: `task-${started.length}`, created: true } };
          },
        });
      },
      async (baseUrl) => {
        const send = (event: string, delivery: string, body: unknown) =>
          fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery },
            body: JSON.stringify(body),
          });

        const ping = await send('ping', 'd0000000-0000-0000-0000-000000000001', { zen: 'Keep it logically awesome.' });
        assert.equal(ping.status, 200);
        assert.equal(started.length, 0);

        const issue = { action: 'opened', issue: { title: 'Login fails on Safari' } };
        const first = await send('issues', 'd0000000-0000-0000-0000-000000000002', issue);
        assert.equal(first.status, 201);
        assert.equal((await first.json()).taskId, 'task-1');
        const again = await send('issues', 'd0000000-0000-0000-0000-000000000002', issue);
        assert.equal(again.status, 201);
        assert.equal(again.headers.get('idempotent-replay'), 'true');
        assert.equal((await again.json()).taskId, 'task-1');
        assert.deepEqual(started, ['GitHub issues opened: Login fails on Safari']);

        // A form-encoded pull_request delivery is often over the 64 KiB a plain call may send.
        const large = await fetch(`${baseUrl}/webhook/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-github-event': 'pull_request', 'x-github-delivery': 'd0000000-0000-0000-0000-000000000009' },
          body: new URLSearchParams({ payload: JSON.stringify({ action: 'opened', pull_request: { title: 'Bump', body: 'x'.repeat(100_000) } }) }).toString(),
        });
        assert.equal(large.status, 201);
        started.pop();

        const next = await send('issues', 'd0000000-0000-0000-0000-000000000003', issue);
        assert.equal((await next.json()).taskId, 'task-2');
        assert.equal(started.length, 2);
      },
    );
  });

  test('management API blocks agents from creating or revoking webhooks and allows the person', async () => {
    const router = new Router();
    routes.register(router);

    let currentCtx: import('./ctx.ts').Ctx = { person: null, actor: { kind: 'system' } };

    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void router.handle(currentCtx, req, res, url);
      },
      async (baseUrl) => {
        // Agent cannot list, create, change, or revoke
        currentCtx = { person: 'alice', actor: { kind: 'agent', taskId: 'task-1', person: 'alice' } };
        const rAgentList = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rAgentList.status, 403);

        // Agent cannot create
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentListVia = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rAgentListVia.status, 403);
        const rAgentCreate = await fetch(`${baseUrl}/api/webhooks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Sneaky' }),
        });
        assert.equal(rAgentCreate.status, 403);

        // Person creates
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rCreate = await fetch(`${baseUrl}/api/webhooks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Sentry', cwd: tmpDir }),
        });
        assert.equal(rCreate.status, 201);
        const body = (await rCreate.json()) as { webhook: { id: string; name: string }; token: string; url: string };
        assert.equal(body.webhook.name, 'Sentry');
        assert(body.url.endsWith(`/webhook/${body.token}`));

        // GET lists it without token
        const rList = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rList.status, 200);
        const listBody = (await rList.json()) as { webhooks: Array<Record<string, unknown>> };
        assert.equal(listBody.webhooks.length, 1);
        assert.equal('token' in listBody.webhooks[0], false);
        assert.equal('tokenHash' in listBody.webhooks[0], false);

        // Agent cannot toggle allowReply
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentPatch = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rAgentPatch.status, 403);

        // Person toggles allowReply
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rPatch = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rPatch.status, 200);
        const patchBody = (await rPatch.json()) as { webhook: { allowReply: boolean } };
        assert.equal(patchBody.webhook.allowReply, true);

        // Agent cannot revoke
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentDel = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, { method: 'DELETE' });
        assert.equal(rAgentDel.status, 403);

        // Person revokes
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rDel = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, { method: 'DELETE' });
        assert.equal(rDel.status, 200);

        // Malformed percent-encoding in :id returns 400 instead of throwing URIError
        const rBadPatch = await fetch(`${baseUrl}/api/webhooks/%E0%A4%A`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rBadPatch.status, 400);
        const rBadDel = await fetch(`${baseUrl}/api/webhooks/%ZZ`, { method: 'DELETE' });
        assert.equal(rBadDel.status, 400);
      },
    );
  });
});

test('webhook base: a tailnet or Taskdesk network name is never offered as public', () => {
  const pick = routes.pickWebhookBase;
  const mesh = { name: 'taskdesk.mesh.internal', control: 'https://192-0-2-7.sslip.io' };
  // A real public name (a reverse proxy) wins over private ones.
  assert.deepEqual(pick({ server: true, publicHosts: ['srv.tailxxxx.ts.net', 'taskdesk.example.com'], requestHost: 'srv.tailxxxx.ts.net', rawHost: null, mesh }), { url: 'https://taskdesk.example.com', public: true });
  // Only a tailnet name: shown, but marked private.
  assert.deepEqual(pick({ server: true, publicHosts: ['srv.tailxxxx.ts.net'], requestHost: 'srv.tailxxxx.ts.net', rawHost: null }), { url: 'https://srv.tailxxxx.ts.net', public: false });
  // The Taskdesk network: its name and its control host (Headscale holds 443) are private.
  assert.equal(pick({ server: true, publicHosts: ['taskdesk.mesh.internal', '192-0-2-7.sslip.io'], requestHost: 'taskdesk.mesh.internal', rawHost: null, mesh }).public, false);
  assert.equal(pick({ server: true, publicHosts: [], requestHost: '100.64.0.5', rawHost: null }).public, false);
  assert.deepEqual(pick({ server: false, publicHosts: [], requestHost: null, rawHost: '127.0.0.1:5270' }), { url: 'http://127.0.0.1:5270', public: false });
  assert.equal(pick({ server: true, publicHosts: [], requestHost: 'taskdesk.example.com', rawHost: null }).public, true);
});

test('a delivery goes to the open task whose agent produced one of its links', async () => {
  const store = await import('./store.ts');
  const mk = (title: string, extra: Record<string, unknown> = {}) => store.createTask({ prompt: title, cwd: tmpDir, model: 'sonnet', title, ...extra }).id;
  const tool = (id: string, result: string) => store.addEvent(id, { kind: 'tool', name: 'Bash', summary: 'gh pr create', input: 'gh pr create --fill', result });
  const pr = 'https://github.com/acme/app/pull/12';
  // A GitHub review: the PR (with a #fragment), its repository and the reviewer's profile.
  const delivery = JSON.stringify({ review: { html_url: `${pr}#pullrequestreview-1` }, pull_request: { html_url: pr }, repository: { html_url: 'https://github.com/acme/app' }, sender: { html_url: 'https://github.com/rev' } });
  const links = webhooks.deliveryLinks(delivery);
  assert.deepEqual(links, [pr, 'https://github.com/rev'], 'the repository is context, not the subject');

  tool(mk('other PR'), 'https://github.com/acme/app/pull/123');
  const repoOnly = mk('named the repo');
  store.addEvent(repoOnly, { kind: 'assistant', text: 'Cloned https://github.com/acme/app.' });
  store.addEvent(mk('person pasted it'), { kind: 'user', text: `look at ${pr}`, by: 'person', mode: 'wait' });
  const archived = mk('archived');
  tool(archived, pr);
  store.updateTask(archived, { status: 'archived' });
  assert.equal(webhooks.taskForLinks(null, links), null, 'only links the agent produced in an open task, exact');

  const opened = mk('opened it');
  tool(opened, `Creating pull request\n\n${pr.replace('acme', 'ACME')}\n`);
  assert.deepEqual(webhooks.taskForLinks(null, links), { taskId: opened, link: pr });
  assert.equal(webhooks.taskForLinks('bob', links), null, "never another person's task");

  const main = mk('main');
  const side = mk('side', { sideOf: main });
  store.addEvent(side, { kind: 'done', summary: 'Opened the PR.', links: [{ label: 'PR', url: pr }] } as never);
  assert.deepEqual(webhooks.taskForLinks(null, links), { taskId: main, link: pr }, 'the newest wins; a side chat counts for its main task');

  // GitHub CI payloads (`workflow_run`, `check_run`, `check_suite`) list `pull_requests[]` with only an API `url`
  // and no `html_url`: rewriting that PR API link to its web link lets the existing link matcher wake the PR's task.
  const ci = {
    action: 'completed',
    workflow_run: {
      name: 'CI',
      conclusion: 'failure',
      url: 'https://api.github.com/repos/acme/app/actions/runs/99',
      html_url: 'https://github.com/acme/app/actions/runs/99',
      pull_requests: [{ id: 1, number: 12, url: 'https://api.github.com/repos/acme/app/pulls/12' }],
    },
    repository: { html_url: 'https://github.com/acme/app', url: 'https://api.github.com/repos/acme/app' },
    sender: { login: 'bot', url: 'https://api.github.com/users/bot', html_url: 'https://github.com/bot' },
  };
  const parsedCi = webhooks.parseWebhookPayload(JSON.stringify(ci), 'application/json', { sender: 'GitHub', event: 'workflow_run' });
  assert.equal(parsedCi.ok, true);
  if (parsedCi.ok) {
    assert.doesNotMatch(parsedCi.payload.text, /api\.github\.com/);
    const ciLinks = webhooks.deliveryLinks(parsedCi.payload.text);
    assert.deepEqual(ciLinks, ['https://github.com/acme/app/actions/runs/99', pr]);
    assert.deepEqual(webhooks.taskForLinks(null, ciLinks), { taskId: main, link: pr });
  }

  // A pull_request object that already carries `html_url` keeps dropping its API `url` so the link is not repeated.
  const prEv = {
    action: 'opened',
    pull_request: { title: 'Fix', url: 'https://api.github.com/repos/acme/app/pulls/12', html_url: pr },
  };
  const parsedPr = webhooks.parseWebhookPayload(JSON.stringify(prEv), 'application/json', { sender: 'GitHub', event: 'pull_request' });
  assert.equal(parsedPr.ok, true);
  if (parsedPr.ok) {
    assert.doesNotMatch(parsedPr.payload.text, /"url":/);
    assert.match(parsedPr.payload.text, /"html_url": "https:\/\/github\.com\/acme\/app\/pull\/12"/);
  }
  store.flushTasks(); // before after() removes the data folder
});

test('webhook base: a request through the phone listener is told apart (its address is not the web address)', () => {
  const at = (localPort: number) => ({ socket: { localPort }, headers: {} }) as unknown as import('node:http').IncomingMessage;
  assert.equal(routes.viaPhoneListener(at(5272)), true);
  assert.equal(routes.viaPhoneListener(at(5270)), false);
  // Through the phone listener the phone's own address never becomes the URL: the fallback is marked private.
  const base = routes.webhookBase({ socket: { localPort: 5272 }, headers: { host: '100.64.0.9:5272' } } as unknown as import('node:http').IncomingMessage);
  assert.ok(!base.url.includes('100.64.0.9'), base.url);
  assert.equal(base.public, false);
});
