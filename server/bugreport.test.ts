// Bug reports to the Taskdesk team: masking, the technical trail, building, sending and the offer card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bugreport-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_REPORT_URL;

const br = await import('./bugreport.ts');
const store = await import('./store.ts');
const { saveSettings, getSettings } = await import('./settings.ts');

const ok = (status = 200, body: unknown = { ok: true }) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('mask: secrets, emails, phones, IPs, homes, tailnet hosts and known words', () => {
  // Fake values, put together at run time so secret scanners do not flag the test itself.
  const fake = ['sk', 'ant', 'api03', 'AbCdEf12345' + '67890abcdef1234'].join('-');
  const text = `ANTHROPIC_API_KEY=${fake} mail anna@example.com call +49 6221 1234567 from 192.0.2.10 in /home/td-alice/repo on box.tail1234.ts.net by Alice Example token: ${'abcdef'}123456`;  // private-scan: allow fake test values for the masking
  const m = br.mask(text, ['Alice Example', 'Alice']);
  assert.ok(!m.includes('sk-ant'), m);
  assert.ok(!m.includes('anna@example.com'));
  assert.ok(!m.includes('1234567'));
  assert.ok(!m.includes('192.0.2.10'));
  assert.ok(!m.includes('td-alice'));
  assert.ok(!m.includes('tail1234'));
  assert.ok(!m.includes('Alice'));
  assert.ok(!m.includes('abcdef123456'));
  // Code stays readable.
  assert.equal(br.mask('TypeError: x is undefined at server/runner.ts:120:5 (127.0.0.1)', []), 'TypeError: x is undefined at server/runner.ts:120:5 (127.0.0.1)');
  assert.equal(br.mask('Chrome/140.0.0.0 Safari', []), 'Chrome/140.0.0.0 Safari');  // private-scan: allow a browser version, not an address
  assert.equal(br.mask('http://192.0.2.7:80/x', []), 'http://[ip]:80/x');
});

test('mask: Windows and WSL home folders', () => {
  assert.equal(br.mask(String.raw`at C:\Users\td-alice\AppData\Local\x.js:12`, []), String.raw`at ~\AppData\Local\x.js:12`);
  assert.equal(br.mask(String.raw`d:\users\td-alice\repo`, []), String.raw`~\repo`);
  assert.equal(br.mask('C:/Users/td-alice/x.js', []), '~/x.js');
  assert.equal(br.mask(String.raw`{"path":"C:\\Users\\td-alice\\repo"}`, []), String.raw`{"path":"~\\repo"}`);
  assert.equal(br.mask(String.raw`C:\Documents and Settings\td-alice\x`, []), String.raw`~\x`);
  assert.equal(br.mask(String.raw`\\wsl.localhost\Ubuntu\home\td-alice\repo`, []), String.raw`~\repo`);
  assert.equal(br.mask(String.raw`\\wsl$\Ubuntu\home\td-alice\repo`, []), String.raw`~\repo`);
  // A name with spaces, when a folder follows it; else only its first word is known to be the name.
  assert.equal(br.mask(String.raw`Error at C:\Users\Alice Smith\proj\a.js:3`, []), String.raw`Error at ~\proj\a.js:3`);
  assert.equal(br.mask(String.raw`{"cwd":"C:\\Users\\Alice van Smith\\repo"}`, []), String.raw`{"cwd":"~\\repo"}`);
  assert.equal(br.mask('C:/Users/Alice Smith/x.js', []), '~/x.js');
  assert.equal(br.mask(String.raw`C:\Users\alice is not set`, []), '~ is not set');
  // Other Windows paths stay readable.
  assert.equal(br.mask(String.raw`C:\Program Files\Taskdesk\x.exe`, []), String.raw`C:\Program Files\Taskdesk\x.exe`);
  assert.equal(br.mask('C:\\Users\\ ', []), 'C:\\Users\\ ');
});

test('mask: URL passwords, prefixed secret names, Bearer/Basic auth, and quoted values', () => {
  // private-scan: allow fake test values for the masking
  assert.equal(br.mask('postgres://app:hunter2xyz@localhost:5432/app', []), 'postgres://app:[secret]@localhost:5432/app');
  assert.equal(br.mask('postgres://app:hunter2xyz@db.example.com:5432/app', []), 'postgres://app:[secret]@db.example.com:5432/app');
  assert.equal(br.mask('redis://:s3cr3tPass99@redis:6379', []), 'redis://:[secret]@redis:6379');
  assert.equal(br.mask('DB_PASSWORD=hunter2xyz PGPASSWORD=hunter2xyz SMTP_PASS=Mail2024pw CLIENT_SECRET=xyz987654', []), 'DB_PASSWORD=[secret] PGPASSWORD=[secret] SMTP_PASS=[secret] CLIENT_SECRET=[secret]');
  assert.equal(br.mask('Authorization: Bearer abc123def456ghi789', []), 'Authorization: Bearer [secret]');
  assert.equal(br.mask('Basic dXNlcjpwYXNz', []), 'Basic [secret]');
  assert.equal(br.mask('password: "correct horse battery staple"', []), 'password: "[secret]"');
  assert.equal(br.mask("password: 'correct horse battery staple'", []), "password: '[secret]'");
});

test('mask: secret flags with a space before the value, and curl -u (#2260)', () => {
  // private-scan: allow fake test values for the masking
  assert.equal(br.mask('mysql -u app --password hunter2xyz -e "select 1"', []), 'mysql -u app --password [secret] -e "select 1"');
  assert.equal(br.mask('gh auth login --with-token abc12345', []), 'gh auth login --with-token [secret]');
  const pw = ['s3cr3t', 'Pass99'].join(''); // made at run time: a literal trips the secret scan
  assert.equal(br.mask(`curl -fsS -u deploy:${pw} https://ci.example.com/api`, []), 'curl -fsS -u deploy:[secret] https://ci.example.com/api');
  for (const keep of ['--max-tokens 4096', '--password --verbose', 'docker run -u 1000:1000 img']) assert.equal(br.mask(keep, []), keep, keep);
});

test('mask: prefixed secret flags, keytool, gh secret set, .netrc and *_PWD (reported privately)', () => {
  // private-scan: allow fake test values for the masking
  const v = ['hu', 'nter', '2xyz'].join(''); // made at run time: a literal trips the secret scan
  for (const flag of ['--admin-password', '--master-user-password', '--db-password', '--registry-password', '--session-token', '--github-token', '--client-secret', '--api-key']) {
    assert.equal(br.mask(`tool ${flag} ${v} --next`, []), `tool ${flag} [secret] --next`, flag);
    assert.equal(br.mask(`tool ${flag} "${v} two"`, []), `tool ${flag} "[secret]"`, flag);
  }
  for (const flag of ['-storepass', '-keypass', '-srcstorepass', '-deststorepass']) assert.equal(br.mask(`keytool -importkeystore ${flag} ${v} -v`, []), `keytool -importkeystore ${flag} [secret] -v`, flag);
  assert.equal(br.mask(`gh secret set DEPLOY_KEY --body ${v} --repo o/r`, []), 'gh secret set DEPLOY_KEY --body [secret] --repo o/r');
  assert.equal(br.mask(`gh secret set DEPLOY_KEY -b "${v}"`, []), 'gh secret set DEPLOY_KEY -b "[secret]"');
  assert.equal(br.mask(`machine git.example.com login bob password ${v}`, []), 'machine git.example.com login bob password [secret]');
  assert.equal(br.mask(`machine git.example.com\n  login bob\n  password ${v}\n`, []), 'machine git.example.com\n  login bob\n  password [secret]\n');
  assert.equal(br.mask(`MYSQL_PWD=${v} mysql -u app`, []), 'MYSQL_PWD=[secret] mysql -u app');
  for (const keep of ['--max-tokens 5', '--token-count 5', '--tokens 5', '--admin-password --verbose', 'PWD=/srv/app OLDPWD=/srv']) assert.equal(br.mask(keep, []), keep, keep);
});

test('mask: a quoted value ends at its own quote, also in JSON in JSON', () => {
  // private-scan: allow fake test values for the masking
  const v = ['hu', 'nter', '2xyz'].join(''); // made at run time: a literal trips the secret scan
  assert.equal(br.mask(String.raw`{\"password\":\"${v}\",\"user\":\"app\"}`, []), String.raw`{\"password\":\"[secret]\",\"user\":\"app\"}`);
  assert.equal(br.mask(String.raw`{"password":"ab\"${v}"}`, []), '{"password":"[secret]"}');
  assert.equal(br.mask(String.raw`{\"token\":\"\"}`, []), String.raw`{\"token\":\"\"}`);
});

test('trailOf: a password in a command Codex ran, whose line quotes it once more and in pieces', () => {
  // private-scan: allow fake test values for the masking
  const v = ['hu', 'nter'].join(''); // made at run time: a literal trips the secret scan
  const steps = (summary: string) => br.trailOf([{ id: '1', at: 0, kind: 'tool', name: 'Bash', summary, isError: true }] as never, 40, (s) => br.mask(s, []))[0].replace('00:00:00 tool Bash FAILED: ', '');
  assert.equal(steps(String.raw`/bin/zsh -lc "curl -d '{\"password\":\"${v}"'$2xyz"}'"' localhost"`), `curl -d '{"password":"[secret]"}' localhost`);
  assert.equal(steps(String.raw`/bin/zsh -lc "mysql --password '${v}"'!2xyz'"' -e 1"`), `mysql --password '[secret]' -e 1`);
  // A long command is cut, here inside the value.
  assert.equal(steps(String.raw`/bin/bash -lc "curl -d '{\"password\":\"${v}2xy`), `curl -d '{"password":"[secret]"`);
});

test('mask before cut: a secret at the cut keeps no part of it', () => {
  // private-scan: allow fake test values for the masking
  const token = ['Zq', '7w', 'Xk', '9p', 'Lm', '3v'].join('');
  const head = 'Authorization: Bearer ';
  const summary = `${'x'.repeat(500 - head.length - 4)}${head}${token}`; // the 500-char cut falls 4 chars into the token
  const r = br.buildReport({ person: null, text: summary, summary, include: { system: false, errors: false, steps: false, screenshot: false } });
  assert.ok(!r.summary?.includes(token.slice(0, 4)), r.summary?.slice(-40));
  const evs = [{ id: '1', at: 0, kind: 'status', text: `${'y'.repeat(300 - head.length - 4)}${head}${token}` }] as never;
  assert.ok(!br.trailOf(evs, 40, (s) => br.mask(s, [])).join('\n').includes(token.slice(0, 4)));
});

test('trailOf: no chat text, failures and errors kept, repeats folded', () => {
  const at = Date.UTC(2026, 0, 1, 10, 0, 0);
  const evs = [
    { id: '1', at, kind: 'user', text: 'my secret plan', by: undefined },
    { id: '2', at, kind: 'assistant', text: 'private answer' },
    { id: '3', at, kind: 'tool', name: 'Read', summary: 'a' },
    { id: '4', at, kind: 'tool', name: 'Read', summary: 'b' },
    { id: '5', at, kind: 'tool', name: 'mcp__taskdesk__schedule', summary: 'bad cron', isError: true },
    { id: '6', at, kind: 'error', text: 'Claude Code process exited with code 1' },
  ] as never;
  const t = br.trailOf(evs);
  const all = t.join('\n');
  assert.ok(!all.includes('secret plan') && !all.includes('private answer'));
  assert.ok(all.includes('tool Read ×2'));
  assert.ok(all.includes('FAILED: bad cron'));
  assert.ok(all.includes('ERROR Claude Code process exited'));
});

test('buildReport: parts can be left out; preview hides the image bytes', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.addEvent(t.id, { kind: 'error', text: 'Boom at /home/td-bob/x' });
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]).toString('base64');
  const full = br.buildReport({ person: null, text: 'It broke', task: store.getTask(t.id), screenshot: png, client: { platform: 'web', version: '1' } });
  assert.equal(full.schema, 'taskdesk.bug-report/1');
  assert.equal(full.task?.error, 'Boom at ~/x');
  assert.ok(full.app && full.system && full.client);
  assert.ok(full.screenshot?.startsWith('data:image/png'));
  assert.match(String(br.previewOf(full).screenshot), /^\[image, /);
  const bare = br.buildReport({ person: null, text: 'x', task: store.getTask(t.id), include: { system: false, errors: false, steps: false, screenshot: false }, screenshot: png });
  assert.equal(bare.app, undefined);
  assert.equal(bare.task, undefined);
  assert.equal(bare.screenshot, undefined);
  assert.equal(br.screenshotOf('data:image/png;base64,AAAA'), null, 'not a PNG');
});

test('buildReport: the phone\'s performance lines go after its errors, marked, only with errors', () => {
  const perf = ['day 2026-12-10T00:00:00Z – 2026-12-11T00:00:00Z: scroll hitches 4.2 ms/s, no hangs', 'hang 2026-12-11T08:00:00Z 1200 ms: Taskdesk +0x1a2b < SwiftUI +0x99', ...Array.from({ length: 8 }, (_, i) => `hang ${i}`)];
  const r = br.buildReport({ person: null, text: 'Slow', clientErrors: ['GET /api/tasks: offline'], clientPerf: perf });
  const client = r.errors?.client ?? [];
  assert.equal(client.at(-7), 'GET /api/tasks: offline');
  assert.equal(client.filter((l) => l.startsWith('perf: ')).length, 6, 'at most six lines');
  assert.equal(client.at(-1), 'perf: hang 7');
  const off = br.buildReport({ person: null, text: 'Slow', clientPerf: perf, include: { errors: false } });
  assert.equal(off.errors, undefined);
});

test('deliver: sent, refused on 400, kept on anything else', async () => {
  const a = await br.sendReport({ person: null, text: 'one' }, ok());
  assert.equal(a.status, 'sent');
  const b = await br.sendReport({ person: null, text: 'two' }, ok(400, { ok: false, error: 'invalid' }));
  assert.equal(b.status, 'refused');
  const c = await br.sendReport({ person: null, text: 'three' }, ok(503, { ok: false, error: 'paused' }));
  assert.equal(c.status, 'kept');
  const d = await br.sendReport({ person: null, text: 'four' }, async () => {
    throw new Error('offline');
  });
  assert.equal(d.status, 'kept');
  // Hourly retry sends the kept ones.
  await br.retryKept(Date.now() + 3600_000, ok());
  assert.equal(br.getStored(c.id)?.status, 'sent');
  assert.equal(br.getStored(b.id)?.status, 'refused');
  assert.deepEqual(br.reportsOf(null).map((r) => r.text).sort(), ['four', 'one', 'three', 'two']);
});

test('reportUrl: default, off, custom', () => {
  assert.equal(br.reportUrl({}), br.DEFAULT_REPORT_URL);
  assert.equal(br.reportUrl({ TASKDESK_REPORT_URL: 'off' }), null);
  assert.equal(br.reportUrl({ TASKDESK_REPORT_URL: 'https://reports.example.com/in' }), 'https://reports.example.com/in');
});

test('offerReport: a card once per error, not for limits, not when off; Send carries the note', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  assert.equal(br.offerReport(t.id, 'error', 'You have hit your usage limit').ok, false);
  assert.equal(br.offerReport(t.id, 'error', 'Kiro is not installed on this server (sudo /opt/taskdesk-deploy/scripts/install-acp-agent.sh kiro)').ok, false, 'a setup step, not a bug');
  assert.equal(br.offerReport(t.id, 'error', 'TypeError: cannot read properties of undefined').ok, true);
  const card = store.getEvents(t.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'bug') as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
  assert.ok(card);
  assert.equal(br.offerReport(t.id, 'error', 'TypeError: cannot read properties of undefined').ok, false, 'a card is open');
  assert.equal(card.options[0].reply, 'bug-github', 'GitHub is the first, preferred option');
  assert.ok(card.options.some((o) => o.reply === 'bug-send'));
  const id = (card.proposal as { report: string }).report;
  const gh = await br.answerOffer(t.id, id, 'bug-github', '');
  assert.equal(gh.close, false, 'the route starts the task and closes the card');
  assert.equal(gh.body.open, 'github');
  assert.equal(br.getStored(id)?.status, 'offered');
  const look = await br.answerOffer(t.id, id, 'bug-look', '');
  assert.equal(look.close, false);
  assert.equal(look.body.open, 'report');
  const sent = await br.answerOffer(t.id, id, 'bug-send', 'It happened after I clicked Archive', { platform: 'ios' }, ok());
  assert.equal(sent.close, true);
  const s = br.getStored(id)!;
  assert.equal(s.status, 'sent');
  assert.equal(s.report.text, 'It happened after I clicked Archive');
  assert.equal(s.report.source, 'error');
  assert.equal(s.report.client?.platform, 'ios');

  const t2 = store.createTask({ prompt: 'y', cwd: dir, model: 'opus' });
  assert.equal(br.offerReport(t2.id, 'orchestrator', 'The schedule tool failed with an internal error').ok, true);
  const c2 = store.getEvents(t2.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'bug') as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
  await br.answerOffer(t2.id, (c2.proposal as { report: string }).report, 'bug-never', '');
  assert.equal(getSettings(null).bugOffers, false);
  const t3 = store.createTask({ prompt: 'z', cwd: dir, model: 'opus' });
  assert.equal(br.offerReport(t3.id, 'error', 'Another crash').ok, false);
  saveSettings({ bugOffers: true }, null);
});

test('githubReportPrompt: the repo, the guide, the masked report, a card before posting', async () => {
  const { githubReportPrompt } = await import('./prompts.ts');
  const p = githubReportPrompt({ n: 'Alice', repo: 'taskdeskdev/taskdesk', kind: 'bug', note: 'It broke\nafter Archive', report: '{"x":1}', fromTask: 'abc123' });
  assert.match(p, /taskdeskdev\/taskdesk/);
  assert.match(p, /CONTRIBUTING\.md/);
  assert.match(p, /> It broke\n> after Archive/);
  assert.match(p, /taskdesk github login/);
  assert.match(p, /before you post/);
  assert.doesNotMatch(p, /git commit -s/);
  assert.match(p, /Do not fork, edit code, or open a pull request/);
  assert.match(githubReportPrompt({ n: 'A', repo: 'r/r', kind: 'idea', note: '', report: '{}' }), /feature request/);
  assert.equal(br.reportRepo({}), 'taskdeskdev/taskdesk');
  assert.equal(br.reportRepo({ TASKDESK_REPORT_REPO: 'me/fork' }), 'me/fork');
});

test('POST /api/settings/bug-offers reaches the reports route and toggles bugOffers', async () => {
  const { callApi } = await import('./tools.ts');
  const { LOCAL_CTX } = await import('./ctx.ts');
  const off = await callApi(LOCAL_CTX, 'POST', '/api/settings/bug-offers', { on: false });
  assert.equal(off.status, 200);
  assert.deepEqual(off.body, { on: false });
  assert.equal(getSettings(null).bugOffers, false);

  const on = await callApi(LOCAL_CTX, 'POST', '/api/settings/bug-offers', { on: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { on: true });
  assert.equal(getSettings(null).bugOffers, true);

  const bad = await callApi(LOCAL_CTX, 'POST', '/api/settings/bug-offers', { on: 'no' });
  assert.equal(bad.status, 400);

  const byAgent = await callApi({ ...LOCAL_CTX, via: 'task-1' }, 'POST', '/api/settings/bug-offers', { on: false });
  assert.equal(byAgent.status, 403);
});

test('githubReportPrompt: reports stop at the issue or comment', async () => {
  const { githubReportPrompt } = await import('./prompts.ts');
  for (const p of [
    githubReportPrompt({ n: 'Alice', repo: 'r/r', kind: 'bug', note: '', report: '{}' }),
    githubReportPrompt({ n: 'Alice', repo: 'r/r', kind: 'bug', note: '', report: '{}', approved: { title: 'T', body: 'B' } }),
  ]) {
    assert.doesNotMatch(p, /gh repo fork|git worktree|Fixes #/);
    assert.match(p, /no card asking whether to check back on it later/);
    assert.match(p, /Do not fork, edit code, or open a pull request/);
  }
});

test('issueOf and prefilledIssueUrl: a long first line or body is never cut through an emoji (the address would throw)', () => {
  const i = br.issueOf({ kind: 'bug', text: `${'x'.repeat(118)}😀 and the rest of the line` });
  assert.equal(i.title, `${'x'.repeat(118)}…`);
  assert.doesNotThrow(() => br.prefilledIssueUrl('o/r', i));
  // Cut to fit the address: the cut lands right after the first half of an emoji.
  const url = br.prefilledIssueUrl('o/r', { title: 't', body: `${'😀'.repeat(3000)}` });
  assert.ok(url.length <= 7000 + 200);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(decodeURIComponent(url)));
  // A report kept from before with half an emoji in it still gives an address.
  assert.doesNotThrow(() => br.prefilledIssueUrl('o/r', { title: 'a\uD83D', body: 'b\uD83D' }));
});

test('buildReport: the text and summary cut at their limits never end in half an emoji', () => {
  const r = br.buildReport({ person: null, text: `${'a'.repeat(br.TEXT_MAX - 1)}😀`, summary: `${'s'.repeat(499)}😀`, include: { system: false, errors: false, steps: false, screenshot: false } });
  assert.equal(r.text, 'a'.repeat(br.TEXT_MAX - 1));
  assert.equal(r.summary, 's'.repeat(499));
});

test('issueOf: the report as a GitHub issue, and the prefilled new-issue address stays short', () => {
  const r = { kind: 'bug', text: 'The card did not close.\nSecond line.', summary: 'TypeError: x', app: { version: '0.5.0', commit: 'abc', mode: 'server' }, system: { os: 'linux', release: '6.8', arch: 'x64', node: 'v22' }, client: { platform: 'web' }, task: { steps: ['10:00 message', '10:01 tool Bash'], error: 'boom' }, errors: { service: ['line 1'] } };
  const i = br.issueOf(r);
  assert.equal(i.title, 'The card did not close.');
  for (const part of ['### What happened', 'Second line.', '### Error', 'TypeError: x', '- Taskdesk 0.5.0 (abc), server', '- linux 6.8 x64, Node v22', '- Client: web', '10:01 tool Bash', 'Last error: boom', '### Error lines', 'line 1'])
    assert.ok(i.body.includes(part), part);
  assert.equal(br.issueOf({ kind: 'idea', text: '' , summary: '' }).title, 'Idea');
  const url = br.prefilledIssueUrl('taskdeskdev/taskdesk', i);
  assert.ok(url.startsWith('https://github.com/taskdeskdev/taskdesk/issues/new?title=The%20card%20did%20not%20close.&body='));
  assert.equal(new URL(url).searchParams.get('body'), i.body);
  const long = br.prefilledIssueUrl('r/r', { title: 't', body: 'x'.repeat(20000) });
  assert.ok(long.length <= 7000 + 200, 'cut to fit');
  assert.match(decodeURIComponent(long), /cut: the rest did not fit/);
});
