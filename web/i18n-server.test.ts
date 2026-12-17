import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DE_SERVER } from './i18n/de/server.ts';
import { serverTextIn, templateOf } from './i18n/server.ts';

const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');

test('every server text has German that keeps its placeholders', () => {
  for (const [en, de] of Object.entries(DE_SERVER)) {
    assert.ok(de.trim(), en);
    assert.equal(marks(de), marks(en), en);
  }
});

test('every template matches its own English and keeps the variable parts', () => {
  for (const key of Object.keys(DE_SERVER)) {
    const tpl = templateOf(key);
    if (!tpl) continue;
    // Values no key of the table knows, so nothing in them is translated again.
    const vals = Object.fromEntries(tpl.names.map((n, i) => [n, `Zq${i}x`]));
    const en = key.replace(/\{(\w+)\}/g, (_, n: string) => vals[n]);
    assert.equal(serverTextIn('en', en), en, `English unchanged: ${key}`);
    const de = serverTextIn('de', en);
    for (const v of Object.values(vals)) assert.ok(de.includes(v), `${key} → ${de} keeps ${v}`);
    // The most specific template wins, so the German is this key's own or one with more fixed text.
    if (DE_SERVER[key] !== key) assert.notEqual(de, en, `translated: ${key}`);
  }
});

test('English passes through unchanged, unknown text too', () => {
  for (const s of ['Archived', 'Moved to server-1: your computer went offline', 'Editing web/App.tsx', 'Something an agent wrote', '']) {
    assert.equal(serverTextIn('en', s), s);
  }
  assert.equal(serverTextIn('de', 'Something an agent wrote'), 'Something an agent wrote');
  assert.equal(serverTextIn('de', 'Moved to'), 'Moved to');
  // A task titled like an Object.prototype member is unknown text, not a table entry:
  // `in` walks the prototype chain and used to hand back the inherited function.
  for (const s of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) assert.equal(serverTextIn('de', s), s);
});

test('German: exact texts, templates and translated parts', () => {
  assert.equal(serverTextIn('de', 'Archived'), 'Archiviert');
  assert.equal(serverTextIn('de', 'Orchestrator failed: no answer'), 'Orchestrator fehlgeschlagen: no answer');
  assert.equal(serverTextIn('de', 'Moved to server-1'), 'Verschoben nach server-1');
  assert.equal(serverTextIn('de', 'Moved to server-1: your computer went offline'), 'Verschoben nach server-1: dein Computer ist offline gegangen');
  assert.equal(serverTextIn('de', 'Moved to server-1: Alice is closing the computer'), 'Verschoben nach server-1: Alice klappt den Computer zu');
  assert.equal(serverTextIn('de', 'Archived by the agent of'), 'Archiviert – vom Agenten von');
  assert.equal(serverTextIn('de', 'by Alice'), 'von Alice');
  assert.equal(serverTextIn('de', 'Account switched from a@example.com to b@example.com: usage limit'), 'Konto gewechselt von a@example.com zu b@example.com: Nutzungslimit');
  assert.equal(serverTextIn('de', 'Moved from Claude to OpenAI Codex (gpt-6): Claude is out of quota; back to Claude when it has room'), 'Von Claude zu OpenAI Codex (gpt-6) verschoben: Claude hat kein Kontingent mehr; zurück zu Claude, sobald dort Platz ist');
  assert.equal(serverTextIn('de', 'Asked for the computer (commands and files, a chat session): run a build'), 'Computer angefragt (Befehle und Dateien, eine Chat-Sitzung): run a build');
  assert.equal(serverTextIn('de', 'set the status to Doing'), 'hat den Status auf In Arbeit gesetzt');
  assert.equal(serverTextIn('de', 'Free up disk and memory on this server'), 'Speicherplatz und Arbeitsspeicher auf diesem Server freigeben');
  assert.equal(serverTextIn('de', 'Budget stays $40/month'), 'Budget bleibt bei $40/Monat');
  assert.equal(serverTextIn('de', 'Error: Claude rejected the token of this account.'), 'Fehler: Claude hat das Token dieses Kontos abgelehnt.');
  // Pushes that stayed English: a waiting decision stack, a key request, a connector request's body.
  assert.equal(serverTextIn('de', '2 decisions wait: PR round 2'), '2 Entscheidungen warten: PR round 2');
  assert.equal(serverTextIn('de', '1 decision waits: PR round 2'), '1 Entscheidung wartet: PR round 2');
  assert.equal(serverTextIn('de', 'Use api.stripe.com?'), 'api.stripe.com nutzen?');
  assert.equal(serverTextIn('de', 'Release: needs a fix · read only, 15 min'), 'Release: needs a fix · nur lesen, 15 Min.');
  assert.equal(serverTextIn('de', 'Release: needs a fix · read and write, 15 min'), 'Release: needs a fix · lesen und schreiben, 15 Min.');
  // The push of a text an agent put into the clipboard (server/clipsend.ts).
  assert.equal(serverTextIn('de', 'Copy: Wifi password'), 'Kopieren: Wifi password');
  assert.equal(serverTextIn('de', 'Tap Copy to put the text into your clipboard. hunt… (24 characters)'), 'Tippe auf „Kopieren“, um den Text in deine Zwischenablage zu legen. hunt… (24 Zeichen)');
  // The app's note of a login that broke (web/App.tsx): the reason is a server text of its own.
  assert.equal(serverTextIn('de', 'Login needs you: files: Not signed in · ⇧M'), 'Login braucht dich: files: Nicht angemeldet · ⇧M');
  assert.equal(serverTextIn('de', 'Login needs you: bank: Sign-in broken: invalid_grant (and 2 more) · ⇧M'), 'Login braucht dich: bank: Anmeldung kaputt: invalid_grant (und 2 weitere) · ⇧M');
  assert.equal(
    serverTextIn('de', 'Claude Code cannot run the model gemma4:e4b: Ollama does not have it. Download it (ollama pull gemma4:e4b) or pick another model: ⌘⇧M (⌘K → Model…).'),
    'Claude Code kann das Modell gemma4:e4b nicht ausführen: Ollama hat es nicht. Lade es herunter (ollama pull gemma4:e4b) oder wähle ein anderes Modell: ⌘⇧M (⌘K → Modell…).',
  );
  assert.equal(
    serverTextIn('de', 'Claude Code cannot run the model gemma4:e4b on Claude: it runs Claude models only. Pick a Claude model, or the same model on Ollama: ⌘⇧M (⌘K → Model…).'),
    'Claude Code kann das Modell gemma4:e4b nicht mit Claude ausführen: Claude führt nur Claude-Modelle aus. Wähle ein Claude-Modell oder dasselbe Modell bei Ollama: ⌘⇧M (⌘K → Modell…).',
  );
});

test('the server\'s and a device\'s default name in a server text is German as the server names them: "Max\' Server" after s, ß, x, z', () => {
  assert.equal(serverTextIn('de', "Max's server"), "Max' Server");
  assert.equal(serverTextIn('de', "Moved to Felix's server"), "Verschoben nach Felix' Server");
  assert.equal(serverTextIn('de', "Moved to Anna's server"), 'Verschoben nach Annas Server');
  assert.equal(serverTextIn('de', "New tasks run on Strauß's server"), "Neue Chats laufen auf Strauß' Server");
  // The devices are named with the same rule (server/devicename.ts).
  assert.equal(serverTextIn('de', "Moved to Alex's MacBook Pro"), "Verschoben nach Alex' MacBook Pro");
  assert.equal(serverTextIn('de', "Moved to Bea's Windows PC (2)"), 'Verschoben nach Beas Windows-PC (2)');
});
