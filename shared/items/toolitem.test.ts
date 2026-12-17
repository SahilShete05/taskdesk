import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { TOOL_LABEL_KEYS, LABEL_MAX, toolItem, toolArgs, shellCore, parseInput, prettyServer, humanize, hostOf, baseName, tildify, labelText, type ToolLike, type ArgRow } from './toolitem.ts';
import { KIND_WORDS, MORE_KEY, SOURCE_KEY, argLine } from '../feed/toolgroup.ts';
import { DE } from '../../web/i18n/de.ts';

const item = (name: string, input: unknown, more: Partial<ToolLike> = {}) => toolItem({ name, input: typeof input === 'string' ? input : JSON.stringify(input, null, 2), ...more });
const label = (name: string, input: unknown, more: Partial<ToolLike> = {}) => item(name, input, more).label;
const noJson = (s: string) => assert.ok(!/[{}[\]]/.test(s) || !/"\w+"\s*:/.test(s), `no JSON in: ${s}`);

test('Claude Code tools: act, label, icon', () => {
  const rows: [string, unknown, string, string, string][] = [
    ['Bash', { command: 'npm test', description: 'Run the tests' }, 'command', 'Ran a command', 'terminal'],
    ['Read', { file_path: '/Users/alice/src/web/Chat.tsx' }, 'read', 'Read Chat.tsx', 'file'],
    ['Edit', { file_path: '/srv/app/server/runner.ts', old_string: 'a', new_string: 'b' }, 'edit', 'Edited runner.ts', 'pencil'],
    ['MultiEdit', { file_path: 'a/b.ts', edits: [{ old_string: 'a', new_string: 'b' }] }, 'edit', 'Edited b.ts', 'pencil'],
    ['Write', { file_path: '/tmp/notes.md', content: 'x' }, 'edit', 'Created notes.md', 'pencil'],
    ['NotebookEdit', { notebook_path: '/x/a.ipynb', new_source: 'x' }, 'edit', 'Edited a.ipynb', 'pencil'],
    ['Grep', { pattern: 'summarizeInput', path: 'server' }, 'search', 'Searched “summarizeInput”', 'search'],
    ['Glob', { pattern: '**/*.ts' }, 'search', 'Searched “**/*.ts”', 'search'],
    ['WebFetch', { url: 'https://www.example.com/docs?x=1', prompt: 'read' }, 'web', 'Opened example.com', 'globe'],
    ['WebSearch', { query: 'node test runner' }, 'web', 'Searched the web for “node test runner”', 'globe'],
    ['Agent', { description: 'Find the routes', prompt: '…', subagent_type: 'Explore' }, 'agent', 'Started a subagent: Find the routes', 'robot'],
    ['Task', { prompt: 'x' }, 'agent', 'Started a subagent', 'robot'],
    ['Skill', { skill: 'pdf' }, 'skill', 'Used the pdf skill', 'sparkle'],
    ['TodoWrite', { todos: [] }, 'plan', 'Updated the plan', 'list'],
    ['TaskCreate', { subject: 'Write the tests' }, 'plan', 'Added a step: Write the tests', 'list'],
    ['TaskUpdate', { taskId: '1', status: 'completed' }, 'plan', 'Updated the plan', 'list'],
    ['BashOutput', { bash_id: 'b1' }, 'command', 'Read the output of a command', 'terminal'],
    ['KillShell', { shell_id: 'b1' }, 'command', 'Stopped a command', 'terminal'],
    ['ToolSearch', { query: 'select:x' }, 'tool', 'Loaded tools', 'wrench'],
    ['SlashCommand', { command: '/review now' }, 'skill', 'Ran /review', 'sparkle'],
    ['LS', { path: '/Users/alice/src' }, 'read', 'Listed src', 'file'],
  ];
  for (const [name, input, act, text, icon] of rows) {
    const it = item(name, input);
    assert.equal(it.act, act, name);
    assert.equal(it.label, text, name);
    assert.equal(it.icon, icon, name);
    assert.equal(it.source, undefined, name);
  }
});

test('shell wrappers are dropped: bash -lc, cd &&, env, sudo, timeout, set -e', () => {
  const cases: [string, string][] = [
    ["bash -lc 'npm test'", 'npm test'],
    ['/bin/zsh -lc "cd /work && pnpm typecheck"', 'pnpm typecheck'],
    ["cd '/a b' && npm run build", 'npm run build'],
    ['cd x; make', 'make'],
    ['env FOO=1 BAR="a b" node run.js', 'node run.js'],
    ['env -u TASKDESK_SOCKET TASKDESK_PORT=5271 node server/index.ts', 'node server/index.ts'],
    ['FOO=1 npm test', 'npm test'],
    ['sudo systemctl restart nginx', 'systemctl restart nginx'],
    ['sudo -u bob -E git pull', 'git pull'],
    ['timeout 60 npm test', 'npm test'],
    ['timeout -s KILL 5m ./run.sh', './run.sh'],
    ['set -euo pipefail; ./deploy.sh', './deploy.sh'],
    ['nice -n 10 time make -j4', 'make -j4'],
    ["/bin/bash -lc \"cd '/a' && set -e && sudo FOO=1 timeout 9 ls -la\"", 'ls -la'],
    ["bash -c 'echo '\\''hi'\\'''", "echo 'hi'"],
    ['# a comment\nnpm ci\nnpm test', 'npm ci'],
    ['git status | head -5', 'git status | head -5'],
  ];
  for (const [cmd, want] of cases) assert.equal(shellCore(cmd), want, cmd);
  assert.equal(label('Bash', { command: 'npm ci\nnpm test' }), 'Ran a command');
  assert.equal(label('Bash', { command: 'cat <<EOF > a.txt\nhello\nEOF' }), 'Ran a command');
  assert.equal(label('Bash', { command: '' }), 'Ran a command');
  assert.equal(label('Bash', { command: '   \n  ' }), 'Ran a command');
  assert.equal(label('Bash', {}), 'Ran a command');
  assert.equal(label('Bash', { command: ['git', 'status'] }), 'Ran a command', 'a command as a list');
  assert.equal(label('Bash', { command: 'cd /tmp/build-fix\nnpm ci\nnpm test' }), 'Ran a command');
  assert.equal(label('Bash', { command: 'export TOKEN="$(taskdesk secret get X)"\ncurl -s https://api.example.com/v1' }), 'Ran a command');
  assert.equal(label('Bash', { command: 'set -euo pipefail\ncd "/a b" && make' }), 'Ran a command');
  assert.equal(label('Bash', { command: 'cd /tmp/x' }), 'Ran a command');
});

test('Codex items: command, file changes, web search, MCP', () => {
  assert.equal(label('Bash', { command: "/bin/bash -lc 'cd /repo && cargo test'" }), 'Ran a command');
  assert.equal(label('Edit', [{ path: '/repo/src/a.rs', kind: 'update' }]), 'Edited a.rs');
  assert.equal(label('Edit', [{ path: 'new.md', kind: 'add' }]), 'Created new.md');
  assert.equal(label('Edit', [{ path: 'old.md', kind: 'delete' }]), 'Deleted old.md');
  assert.equal(label('Edit', [{ path: 'a', kind: 'update' }, { path: 'b', kind: 'add' }]), 'Edited 2 files');
  assert.equal(label('Edit', []), 'Edited a file');
  assert.equal(label('WebSearch', { query: 'rust async' }), 'Searched the web for “rust async”');
  const m = item('mcp__linear__list_issues', { query: 'bug' });
  assert.deepEqual([m.act, m.label, m.icon, m.source], ['tool', 'Used Linear: list issues', 'plug', { name: 'Linear' }]);
});

test('Antigravity / ACP tools: capitalised keys, the event file, unknown names by shape', () => {
  assert.equal(label('Bash', { command: 'echo hi' }), 'Ran a command');
  assert.equal(label('run_command', { CommandLine: 'ls -la', toolSummary: 'List' }), 'Ran a command');
  assert.equal(label('Write', { Path: '/w/notes.md', Content: 'x\n' }, { file: '/w/notes.md' }), 'Created notes.md');
  assert.equal(label('Edit', { Target: 'x', Replacement: 'y' }, { file: '/w/a.ts' }), 'Edited a.ts', 'the path is only on the event');
  assert.equal(label('view_file', { AbsolutePath: '/home/td-alice/p/b.py' }), 'Read b.py');
  assert.equal(label('list_dir', { DirectoryPath: '/home/td-alice/p' }), 'Listed p');
  assert.equal(label('grep_search', { Query: 'TODO', SearchPath: '/p' }), 'Searched “TODO”');
  assert.equal(label('read_url_content', { Url: 'https://docs.example.org/a' }), 'Opened docs.example.org');
  assert.equal(label('search_web', { query: 'x' }), 'Searched the web for “x”');
  assert.equal(label('mcp__linear__list_issues', { query: 'x' }), 'Used Linear: list issues');
  assert.equal(label('think', {}, { summary: 'Planning the change' }), 'Think: Planning the change', 'an ACP title as the detail');
  assert.equal(label('think', {}, { summary: '{"a":1}' }), 'Think', 'never a JSON summary');
});

test('browser MCP tools: navigate, click with uid or text, fill without the value, screenshots', () => {
  const b = (tool: string, input: unknown) => item(`mcp__chrome-devtools__${tool}`, input);
  assert.deepEqual([b('navigate_page', { url: 'https://example.com/a', type: 'url' }).label, b('navigate_page', { url: 'x' }).act], ['Opened example.com', 'browser']);
  assert.equal(b('navigate_page', { type: 'back' }).label, 'Went back');
  assert.equal(b('navigate_page', { type: 'reload' }).label, 'Reloaded the page');
  assert.equal(b('new_page', { url: 'http://localhost:5271/x' }).label, 'Opened localhost:5271');
  assert.equal(b('click', { uid: '3_12' }).label, 'Clicked in the page', 'a uid is no name: only the opened step shows it');
  assert.equal(b('click', { uid: '3_12', dblClick: true }).icon, 'cursor');
  assert.equal(item('mcp__browser__click', { element: 'Bisheriges Finanzamt', ref: 'e12' }).label, 'Clicked “Bisheriges Finanzamt”');
  assert.equal(b('fill', { uid: '1_4', value: 'hunter2' }).label, 'Typed in the page');
  assert.ok(!b('fill', { uid: '1_4', value: 'hunter2' }).label.includes('hunter2'), 'never the typed value');
  assert.equal(b('fill_form', { elements: [{ uid: '1', value: 'x' }] }).label, 'Typed in the page');
  assert.equal(b('take_screenshot', { fullPage: true }).label, 'Took a screenshot');
  assert.equal(b('take_snapshot', {}).label, 'Read the page');
  assert.equal(b('press_key', { key: 'Control+A' }).label, 'Pressed Control+A');
  assert.equal(b('evaluate_script', { function: '() => 1' }).label, 'Ran a script in the page');
  assert.equal(b('list_pages', {}).label, 'Listed the tabs');
  assert.equal(b('wait_for', { text: 'Saved' }).label, 'Waited for “Saved”');
  assert.equal(b('upload_file', { uid: '1', filePath: '/Users/alice/a.pdf' }).label, 'Uploaded a.pdf');
  assert.equal(b('lighthouse_audit', {}).label, 'Used the browser: lighthouse audit');
  assert.deepEqual(b('click', {}).source, { name: 'Chrome' });
  assert.equal(item('mcp__browser_mac__navigate_page', { url: 'https://example.com' }).label, 'Opened example.com');
  assert.equal(item('mcp__claude-in-chrome__navigate', { url: 'example.com', tabId: 1 }).label, 'Opened example.com');
  assert.equal(item('mcp__playwright__browser_click', { element: 'Sign in', ref: 'e3' }).label, 'Clicked “Sign in”');
});

test('browser MCP tools: back and forward of Claude in Chrome and Playwright, no "browser browser"', () => {
  assert.equal(item('mcp__claude-in-chrome__navigate', { url: 'back', tabId: 1 }).label, 'Went back');
  assert.equal(item('mcp__claude-in-chrome__navigate', { url: 'forward', tabId: 1 }).label, 'Went forward');
  assert.equal(item('mcp__claude-in-chrome__navigate', { url: 'https://back.example.com', tabId: 1 }).label, 'Opened back.example.com');
  assert.equal(item('mcp__playwright__browser_navigate_back', {}).label, 'Went back');
  assert.equal(item('mcp__playwright__browser_navigate_forward', {}).label, 'Went forward');
  assert.equal(item('mcp__playwright__browser_tabs', { action: 'list' }).label, 'Used the browser: tabs');
  assert.equal(item('mcp__chrome-devtools__lighthouse_audit', {}).label, 'Used the browser: lighthouse audit');
});

test('cua_mac: run_steps with element tokens, click, type_text, apps', () => {
  const c = (tool: string, input: unknown) => item(`mcp__cua_mac__${tool}`, input);
  const steps = { steps: [{ tool: 'click', args: { pid: 1, window_id: 2, element_token: 's4:12' } }, { tool: 'type_text', args: { text: 'secret', element_token: 's4:13' } }, { tool: 'press_key', args: { key: 'return' } }], observe: {} };
  const r = c('run_steps', steps);
  assert.equal(r.act, 'computer');
  assert.equal(r.icon, 'monitor');
  assert.equal(r.label, 'Clicked in a window and 2 more steps');
  assert.equal(r.labelKey, '{sub} and {n} more steps');
  assert.deepEqual(r.labelSub, { key: 'Clicked in a window' });
  noJson(r.label);
  const named = c('run_steps', { steps: [{ tool: 'press_key', args: { key: 'tab' } }, { tool: 'click', args: { element_token: 's1:4', label: 'Bisheriges Finanzamt' } }] });
  assert.equal(named.label, 'Clicked “Bisheriges Finanzamt” and 1 more step', 'the named click says most');
  assert.equal(c('run_steps', { steps: [{ tool: 'click', args: { element_token: 's1:4', title: 'OK' } }] }).label, 'Clicked “OK”', 'one step: that step');
  assert.equal(c('run_steps', { steps: [] }).label, 'Used the computer', 'no steps: never "1 steps"');
  assert.equal(c('click', { pid: 1, window_id: 2, element_token: 's1:4' }).label, 'Clicked in a window', 'a token is not a name');
  assert.equal(c('click', { app: 'Google Chrome', x: 1, y: 2 }).label, 'Clicked in Google Chrome');
  assert.equal(c('type_text', { text: 'hello', pid: 1 }).label, 'Typed in a window', 'the typed text is not a field name');
  assert.equal(c('set_value', { value: 'x', label: 'Name' }).label, 'Typed in “Name”');
  assert.equal(c('launch_app', { name: 'Notes' }).label, 'Opened Notes');
  assert.equal(c('launch_app', { bundle_id: 'com.apple.Safari' }).label, 'Opened Safari');
  assert.equal(c('get_window_state', { pid: 1, window_id: 2, query: 'Save' }).label, 'Read the window');
  assert.equal(c('screenshot', {}).label, 'Took a screenshot');
  assert.equal(c('list_windows', { app: 'Chrome' }).label, 'Listed windows');
  assert.equal(c('browser_click', { pid: 1, window_id: 2, text: 'Weiter' }).label, 'Clicked “Weiter”');
  assert.equal(c('browser_click', { pid: 1 }).act, 'browser');
  assert.equal(c('get_guide', { topic: 'drag' }).label, 'Used the computer: get guide');
  assert.deepEqual(c('click', {}).source, { name: 'Computer' });
});

test('typing never shows what was typed unless it names the field', () => {
  // `text` of type_text is what is typed: a field name is only the field's own label.
  for (const [tool, input] of [['mcp__cua_mac__type_text', { text: 'p4ssw0rd!', pid: 1 }], ['mcp__chrome-devtools__fill', { uid: '1', value: 'p4ssw0rd!' }], ['mcp__browser__type', { element: 'Password', ref: 'e1', text: 'p4ssw0rd!' }]] as const) {
    const it = item(tool, input);
    assert.ok(it.label.startsWith('Typed in') && !it.label.includes('p4ssw0rd'), it.label);
  }
  assert.equal(item('mcp__browser__type', { element: 'Password', ref: 'e1', text: 'p4ssw0rd!' }).label, 'Typed in “Password”');
});

test("Taskdesk's own tools by meaning", () => {
  const t = (tool: string, input: unknown = {}) => item(`mcp__taskdesk__${tool}`, input);
  assert.equal(t('ask_user', { question: 'x' }).label, 'Asked you');
  assert.equal(t('report_done', { summary: 'x' }).label, 'Reported done');
  assert.equal(t('memory_save', { text: 'x' }).label, 'Saved a memory');
  assert.equal(t('api', { method: 'post', path: '/api/issues?task=self' }).label, 'Called Taskdesk: POST /api/issues');
  assert.equal(t('api', { path: '/api/tasks/self' }).label, 'Called Taskdesk: GET /api/tasks/self');
  assert.equal(t('run_on_mac', { command: 'brew update' }).label, 'Ran a command on the computer');
  assert.equal(t('run_on_mac', { command: 'brew update' }).act, 'command');
  assert.equal(t('share_port', { port: 5173 }).label, 'Shared port 5173');
  assert.equal(t('brand_new_tool', {}).label, 'Used Taskdesk: brand new tool');
  assert.equal(t('ask_user').source, undefined, 'Taskdesk itself is no integration');
  assert.equal(item('mcp_taskdesk_report_done', {}).label, 'Reported done', 'the Antigravity name');
  assert.equal(item('ask_user', {}).label, 'Asked you', 'a bare name');
});

test('unknown tools: never JSON, nested input, words of the name', () => {
  const nested = item('frobnicate_widget', { config: { deep: [1, 2, { a: 'b' }] }, flag: true });
  assert.equal(nested.label, 'Frobnicate widget');
  assert.equal(nested.act, 'tool');
  assert.equal(label('getEvents', { title: 'Standup' }), 'Get events: Standup');
  assert.equal(label('mcp__google-work__get_events', { calendar: 'primary' }), 'Used Google: get events');
  assert.equal(label('mcp__hubspot__hubspot-search-objects', {}), 'Used HubSpot: search objects', 'the server name is not said twice');
  assert.equal(label('mcp__claude_ai_Linear__create_issue', { title: 'x' }), 'Used Linear: create issue');
  assert.equal(label('mcp__my_crm__x', {}), 'Used My crm: x');
  assert.equal(label('', {}), 'Tool');
  assert.equal(label('Unknown', ''), 'Unknown');
  assert.equal(label('Unknown', 'not json at all'), 'Unknown');
  assert.equal(label('Unknown', 'null'), 'Unknown');
  assert.equal(label('Unknown', '[1,2,3]'), 'Unknown');
  assert.equal(label('do_thing', { command: 'make' }), 'Ran a command', 'input with a command is a command');
  assert.equal(label('do_thing', { file_path: '/a/b.txt', content: 'x' }), 'Edited b.txt', 'a path with content is an edit');
  assert.equal(label('do_thing', { file_path: '/a/b.txt' }), 'Read b.txt', 'a path alone is a read');
  assert.equal(label('do_thing', { pattern: 'foo' }), 'Searched “foo”');
  assert.equal(label('do_thing', { url: 'https://example.com/x' }), 'Opened example.com');
});

test('cut and huge input: labels stay short, a cut stored input still gives its fields', () => {
  const huge = 'x'.repeat(10000);
  const it = item('Agent', { description: huge });
  assert.ok(it.label.length <= LABEL_MAX, `${it.label.length}`);
  assert.ok(it.label.endsWith('…'));
  // Stored inputs are JSON cut at 4000 characters (runner.ts): not valid JSON any more.
  const cutJson = JSON.stringify({ command: 'npm test', description: 'Tests', big: huge }, null, 2).slice(0, 4000);
  assert.equal(label('Bash', cutJson), 'Ran a command');
  assert.equal(label('Read', JSON.stringify({ file_path: '/a/b.ts', other: huge }).slice(0, 50)), 'Read b.ts');
  assert.equal(label('Grep', '{"pattern": "a\\"b\\u00e9", "path": "x'), 'Searched “a"bé”');
  for (const name of ['Edit', 'Write', 'mcp__x__y', 'zzz']) assert.ok(item(name, { content: huge, file_path: huge }).label.length <= LABEL_MAX, name);
});

test('unicode: emoji and umlauts are never cut in half', () => {
  const it = item('Bash', { command: `echo ${'😀'.repeat(200)}` });
  assert.ok(it.label.length <= LABEL_MAX * 2);
  assert.ok(!/[\ud800-\udbff]$/.test(it.label.replace(/…$/, '')), 'no lone high surrogate');
  assert.equal(label('Read', { file_path: '/Users/zoë/Größe.md' }), 'Read Größe.md');
  assert.equal(label('Grep', { pattern: 'Straße|日本' }), 'Searched “Straße|日本”');
});

test('failed and running tools keep their label (the result does not change it)', () => {
  const base = { name: 'Bash', input: JSON.stringify({ command: 'false' }) };
  assert.equal(toolItem({ ...base }).label, 'Ran a command');
  assert.equal(toolItem({ ...base, summary: 'false' }).label, 'Ran a command');
});

test('every label is one line, never JSON, never a raw mcp id, at most LABEL_MAX', () => {
  const names = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'TodoWrite', 'TaskCreate', 'mcp__a__b', 'mcp__cua_mac__run_steps', 'mcp__chrome-devtools__click', 'mcp__taskdesk__api', 'weird.tool/name', 'run_command'];
  const inputs: unknown[] = [{}, '', '{', '{"a":', { a: { b: { c: [1] } } }, { command: 'a\nb\nc' }, { file_path: '' }, { steps: 'x' }, { steps: [null, 1, 'x'] }, [null], 'x'.repeat(5000)];
  for (const n of names)
    for (const i of inputs) {
      const it = item(n, i);
      assert.ok(it.label && !it.label.includes('\n'), `${n} ${JSON.stringify(i).slice(0, 40)}: ${it.label}`);
      assert.ok(!it.label.includes('mcp__'), it.label);
      assert.ok(Array.from(it.label).length <= LABEL_MAX, it.label);
      noJson(it.label);
      assert.ok((TOOL_LABEL_KEYS as readonly string[]).includes(it.labelKey), `${n}: unknown key ${it.labelKey}`);
      assert.equal(labelText({ key: it.labelKey, vars: it.labelVars, sub: it.labelSub } as never).slice(0, 10), it.label.slice(0, 10));
    }
});

test('helpers: tildify, baseName, hostOf, prettyServer, humanize, parseInput', () => {
  assert.equal(tildify('/Users/alice/a'), '~/a');
  assert.equal(tildify('/home/td-alice/a'), '~/a');
  assert.equal(tildify('/root/a'), '~/a');
  assert.equal(tildify('/rootless/a'), '/rootless/a');
  assert.equal(baseName('/a/b/'), 'b');
  assert.equal(baseName('C:\\x\\y.txt'), 'y.txt');
  assert.equal(baseName(''), '');
  assert.equal(hostOf('https://www.example.com/a'), 'example.com');
  assert.equal(hostOf('example.com/a'), 'example.com');
  assert.equal(hostOf('file:///Users/alice/a.html'), 'a.html');
  assert.equal(hostOf('about:blank'), 'about:blank');
  assert.equal(hostOf('::not a url::'), '::not a url::');
  assert.equal(prettyServer('chrome-devtools'), 'Chrome');
  assert.equal(prettyServer('slack-acme'), 'Slack');
  assert.equal(prettyServer('claude_ai_Notion'), 'Notion');
  assert.equal(prettyServer('MyServer'), 'My Server');
  assert.equal(humanize('getEventTypes'), 'get event types');
  assert.deepEqual(parseInput('{"a":1}'), { a: 1 });
  assert.deepEqual(parseInput({ a: 1 }), { a: 1 });
  assert.deepEqual(parseInput('nope'), {});
  assert.deepEqual(parseInput(undefined), {});
  assert.deepEqual(parseInput('"str"'), {});
});

test('toolArgs: command apart, key/value lines, nested values as indented lines (never JSON), empties out, paths as ~', () => {
  const a = toolArgs({ name: 'Bash', input: JSON.stringify({ command: 'npm test', description: 'Run tests', timeout: 60000, run_in_background: false }) });
  assert.equal(a.command, 'npm test');
  assert.deepEqual(a.args, [{ k: 'description', v: 'Run tests' }, { k: 'timeout', v: '60000' }, { k: 'run_in_background', v: 'false' }]);
  const n = toolArgs({ name: 'x', input: JSON.stringify({ file_path: '/Users/alice/a.ts', opts: { a: [1, 2] }, tags: ['a', 'b'], empty: '', none: null, list: [null, 'z'] }) });
  assert.deepEqual(n.args, [{ k: 'file_path', v: '~/a.ts' }, { k: 'opts', v: '' }, { k: 'a', v: '1, 2', d: 1 }, { k: 'tags', v: 'a, b' }, { k: 'list', v: 'z' }]);
  assert.equal(n.command, undefined);
  const codex = toolArgs({ name: 'Edit', input: JSON.stringify([{ path: '/repo/a.ts', kind: 'update' }]) });
  assert.deepEqual(codex.args, [{ k: 'update', v: '/repo/a.ts' }]);
  const big = toolArgs({ name: 'x', input: JSON.stringify({ blob: { x: 'y'.repeat(2000) } }) });
  assert.ok(big.args[1].v.length <= 600 && big.args[1].v.endsWith('…'));
  const many = toolArgs({ name: 'x', input: JSON.stringify(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]))) });
  assert.equal(many.args.length, 61, 'at most 60 lines, then one "…"');
  assert.deepEqual(many.args.at(-1), { k: '…', v: '' });
  const wide = toolArgs({ name: 'mcp__cua_mac__run_steps', input: JSON.stringify({ steps: Array.from({ length: 100 }, () => ({ tool: 'press_key', args: { key: 'tab' } })) }) });
  assert.ok(wide.args.length <= 61 && wide.args.at(-1)!.k === '…');
  for (const r of [...n.args, ...big.args, ...many.args]) assert.ok(!/^[[{]/.test(r.v), `no JSON: ${r.v}`);
  assert.deepEqual(toolArgs({ name: 'x', input: '{}' }), { args: [] });
  assert.deepEqual(toolArgs({ name: 'x', input: JSON.stringify({ observe: {}, a: [], b: { c: '' } }) }), { args: [] }, 'only empty values: no lines');
  assert.deepEqual(toolArgs({ name: 'x', input: '' }), { args: [] });
  assert.equal(toolArgs({ name: 'x', input: 'plain words' }).raw, 'plain words');
  assert.deepEqual(toolArgs({ name: 'Bash', input: '{"command": "ls -la", "descr' }).command, 'ls -la', 'a cut input keeps its command');
  const odd = toolArgs({ name: 'mcp__cua_mac__run_steps', input: JSON.stringify({ steps: [{ tool: 'weird_thing', args: { x: { y: 1 } } }] }) });
  assert.equal(odd.args[1].v, 'Used the computer: weird thing', 'an unknown sub-step still reads as words');
});

test('toolargs.cases.json: the server makes each case\'s rows, and the lines read as the case says', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./toolargs.cases.json', import.meta.url), 'utf8')) as { cases: { name: string; tool: { name: string; input: unknown }; rows: ArgRow[]; en: string[] }[] };
  assert.ok(cases.length >= 6);
  const en = (k: string, v?: Record<string, string | number>) => k.replace(/\{(\w+)\}/g, (m, x: string) => (v && x in v ? String(v[x]) : m));
  for (const c of cases) {
    assert.deepEqual(toolArgs({ name: c.tool.name, input: JSON.stringify(c.tool.input) }).args, c.rows, c.name);
    assert.deepEqual(c.rows.map((r) => argLine(r, en)), c.en, c.name);
    for (const r of c.rows) if (r.label) assert.ok((TOOL_LABEL_KEYS as readonly string[]).includes(r.label.key), `${c.name}: ${r.label.key} is a label key`);
  }
});

test('every label key and group word has German on the web, iOS and Android', () => {
  const keys = [...TOOL_LABEL_KEYS, ...Object.values(KIND_WORDS).flat(), MORE_KEY, SOURCE_KEY, 'Copy the input as JSON', 'Running…'];
  const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
  const phone = (dir: string, prefix: string) => Object.assign({}, ...readdirSync(new URL(`../../${dir}`, import.meta.url)).filter((f) => f.startsWith(prefix)).map((f) => JSON.parse(readFileSync(new URL(`../../${dir}/${f}`, import.meta.url), 'utf8')))) as Record<string, string>;
  const dicts: [string, Record<string, string>][] = [['web', DE], ['ios', phone('ios/Taskdesk/i18n', 'i18n-de-')], ['android', phone('android/app/src/main/assets/i18n', 'de-')]];
  for (const [where, dict] of dicts)
    for (const k of keys) {
      assert.ok(k in dict, `${where}: ${k}`);
      assert.equal(marks(dict[k]), marks(k), `${where}: ${k}`);
      assert.equal(dict[k], DE[k], `${where}: the web's German for ${k}`);
    }
});

// Shapes seen in real chats (QA with real histories): each gave an empty, raw or wrong label before.
test('real shapes: steps as { tool: args }, wrapped calls, subagent messages, background tasks, action tools', () => {
  // cua's run_steps with each step as its tool's name holding the arguments: never "Used the computer:".
  const steps = item('mcp__cua_mac__run_steps', { steps: [{ click: { element_token: 's1:11' } }], observe: { pid: 1, window_id: 2 } });
  assert.equal(steps.label, 'Clicked in a window');
  assert.equal(label('mcp__cua_mac__run_steps', { steps: [{ click: { element_token: 's1:1', label: 'OK' } }, { press_key: { key: 'return' } }] }), 'Clicked “OK” and 1 more step');
  assert.deepEqual(toolArgs({ name: 'mcp__cua_mac__run_steps', input: JSON.stringify({ steps: [{ click: { element_token: 's1:1' } }, { type_text: { text: 'hi' } }] }) }).args.map((r) => r.v), ['', 'Clicked in a window', 'Typed “hi”']);
  // The connector gateway's call_tool is the inner tool.
  assert.equal(label('mcp__connectors__call_tool', { server: 'cua_mac', tool: 'list_apps', arguments: {}, toolSummary: 'List apps' }), 'Listed windows');
  assert.equal(label('mcp__connectors__call_tool', { server: 'browser', tool: 'navigate_page', arguments: { url: 'https://example.com/x' } }), 'Opened example.com');
  assert.equal(item('mcp__connectors__call_tool', { server: 'linear', tool: 'save_issue', arguments: { title: 'x' } }).source?.name, 'Linear');
  assert.equal(label('mcp__connectors__call_tool', { server: 'taskdesk', tool: 'report_done', arguments: { summary: 'x' } }), 'Reported done');
  assert.equal(label('mcp__connectors__call_tool', { server: 'taskdesk', toolSummary: 'x' }), 'Used Taskdesk', 'no tool named: the integration, never "Used Taskdesk:"');
  assert.equal(label('mcp__connectors__call_tool', { server: 'browser' }), 'Opened a page');
  // A model's use_tool and its variant names.
  assert.equal(label('use_tool', { variant: 'UseTool', tool_name: 'taskdesk__report_done', tool_input: { summary: 'x' } }), 'Reported done');
  assert.equal(label('todo_write', { variant: 'TodoWrite', todos: [{ content: 'a' }] }), 'Updated the plan');
  assert.equal(label('get_command_or_subagent_output', { variant: 'TaskOutput', task_ids: ['call-1'] }), 'Read the output of a command');
  // Claude Code's messages to a subagent and its background task tools.
  const msg = item('SendMessage', { to: 'a1b2', summary: 'Resume after restart', message: 'Check where you stopped' });
  assert.deepEqual([msg.act, msg.label, msg.icon], ['agent', 'Messaged a subagent: Resume after restart', 'robot'], 'never "Edited a file"');
  assert.equal(label('SendMessage', { to: 'a1b2', message: 'x' }), 'Messaged a subagent');
  assert.equal(label('TaskStop', {}), 'Stopped a command');
  assert.equal(label('TaskOutput', { task_id: 'b1' }), 'Read the output of a command');
  // A browser tool with one name for every action.
  const cc = (input: unknown) => label('mcp__claude-in-chrome__computer', input);
  assert.equal(cc({ action: 'screenshot', tabId: 1 }), 'Took a screenshot');
  assert.equal(cc({ action: 'left_click', coordinate: [1, 2], tabId: 1 }), 'Clicked in the page');
  assert.equal(cc({ action: 'type', text: 'secret', tabId: 1 }), 'Typed in the page', 'never the typed text');
  assert.equal(cc({ action: 'key', text: 'Enter', tabId: 1 }), 'Pressed Enter');
  assert.equal(cc({ action: 'scroll', tabId: 1 }), 'Scrolled');
  assert.equal(cc({ action: 'left_click_drag', tabId: 1 }), 'Dragged');
  // Name forms: a "_mcp" tail, the Mac browser's "mac_" head.
  assert.equal(label('mcp__claude-in-chrome__tabs_create_mcp', {}), 'Opened a page');
  assert.equal(label('mcp__claude-in-chrome__tabs_close_mcp', { tabId: 1 }), 'Closed a tab');
  assert.equal(label('mcp__browser__mac_list_pages', {}), 'Listed the tabs');
  assert.equal(label('mcp__browser__mac_close_page', { pageId: 1 }), 'Closed a tab');
  // A list of files to upload.
  assert.equal(label('mcp__browser__upload_file', { uid: '1', filePaths: ['/tmp/a.mp4', '/tmp/b.mp4'] }), 'Uploaded a.mp4');
  // A summary that only names the tool is no detail; the action is.
  assert.equal(label('manage_task', { Action: 'status', TaskId: 'x/task-6' }, { summary: 'Run manage_task' }), 'Manage task: status');
  assert.equal(label('some_tool', { description: '   ' }, { summary: 'some_tool' }), 'Some tool', 'a blank detail: no trailing colon');
});
