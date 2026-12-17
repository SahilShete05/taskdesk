// POST /api/chat/send with files (channels.ts `sendText`), on a shared server: a file the messenger cannot send is an
// error for the agent, and nothing goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chm-'));
const data = path.join(dir, 'data');
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob')] }));

const { reloadPeople } = await import('./people.ts');
reloadPeople();
const ch = await import('./channels.ts');
const { whatsappChannel } = await import('./whatsapp.ts');
const { emailChannel } = await import('./email.ts');

const sent: string[][] = [];
ch.registerChannel({
  id: 'telegram', label: 'Fake', available: () => true, live: () => true, linked: () => true, format: (md) => md, maxLen: 4000,
  async send(_p, msg) {
    sent.push(msg.media);
  },
});

const uploads = (who: string) => path.join(data, 'uploads', 'people', who);
const file = (name: string, { folder = uploads('ann'), size = 1, mode = 0o644 } = {}) => {
  const f = path.join(folder, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(f, '');
  fs.truncateSync(f, size);
  fs.chmodSync(f, mode);
  return f;
};
const log = () => {
  const d = path.join(data, 'whatsapp', 'ann', 'chat');
  return fs.existsSync(d) ? fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('') : '';
};

test('a file that can go out goes out', async () => {
  const ok = file('ok.png');
  assert.deepEqual(await ch.sendText('ann', 'The chart', [ok]), { ok: true });
  assert.deepEqual(sent, [[ok]]);
  assert.match(log(), /\[sent ok\.png\]/);
});

test('a file the messenger cannot send is an error, and nothing is sent or logged', async () => {
  sent.length = 0;
  const before = log();
  const bad: [media: unknown, says: RegExp, via?: typeof emailChannel][] = [
    [[file('chart.png', { folder: path.join(dir, 'project') })], /Fake cannot send ".*chart\.png".*\.png\/.*\.webp files.* 100 MB .*~\/ui-walkthroughs or ~\/\.taskdesk\/uploads/],
    [[file('good.png'), path.join(uploads('ann'), 'missing.png')], /cannot send "[^"]*missing\.png"/],
    [[file('bobs.png', { folder: uploads('bob') })], /bobs\.png/],
    [null, /media: a list/],
    [[file('walk.webm')], /WhatsApp cannot send ".*walk\.webm".*\.png\/\.jpg\/\.jpeg\/\.webp\/\.mp4 files/, whatsappChannel],
    [[file('big.mp4', { size: 20_000_001 })], /Email cannot send ".*big\.mp4".*20 MB/, emailChannel],
  ];
  // root reads every file: this one only means something for a normal user.
  if (process.getuid?.() !== 0) bad.push([[file('locked.png', { mode: 0 })], /locked\.png.*chmod g\+r/]);
  for (const [media, says, via] of bad)
    await assert.rejects(via ? ch.say('ann', 'The chart', media as string[], { strict: true, via }) : ch.sendText('ann', 'The chart', media), says, JSON.stringify(media));
  assert.deepEqual(sent, []);
  assert.equal(log(), before);
});
