// Shared sounds for "Sound when a task needs you" (web/sound.ts): anyone on this Taskdesk adds an audio file once and
// everyone here can pick it (on a shared server the whole team, on a Mac this Mac). Files in <data>/sounds/, the list
// in <data>/sounds/index.json. Who picked which sound stays on each device.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';
import { setAside } from './setaside.ts';

export const SOUND_MAX = 1_000_000;
export type Sound = { id: string; name: string; type: string; sha256?: string; by?: string; at: number };

// The audio types a browser plays, by the first bytes of the file (the upload's own content-type is not trusted).
export function audioType(b: Buffer): string | null {
  if (b.length < 12) return null;
  const ascii = (from: number, to: number) => b.subarray(from, to).toString('latin1');
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  return null;
}

/** A file name as a sound's name: without its extension, dashes and underscores as spaces. */
export function soundName(file: string): string {
  const base = path.basename(file).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[-_]+/g, ' ').replace(/[^\p{L}\p{N} .'!?()]+/gu, '').trim();
  return (base || 'My sound').slice(0, 40);
}

const dir = (data = DATA_DIR) => path.join(data, 'sounds');
const indexFile = (data?: string) => path.join(dir(data), 'index.json');
const fileOf = (id: string, data?: string) => path.join(dir(data), `${id}.bin`);
const ID = /^s-[a-z0-9]{4,24}$/;

export function listSounds(data?: string): Sound[] {
  let list: unknown;
  try {
    list = JSON.parse(fs.readFileSync(indexFile(data), 'utf8'));
    if (!Array.isArray(list)) throw new SyntaxError('not a list');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(indexFile(data), e);
    return [];
  }
  return list.filter((s) => s && ID.test(s.id));
}

function save(list: Sound[], data?: string) {
  fs.mkdirSync(dir(data), { recursive: true });
  const tmp = `${indexFile(data)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, indexFile(data));
}

export function addSound(bytes: Buffer, name: string, by: string | undefined, data?: string): Sound {
  if (bytes.length > SOUND_MAX) throw new Error(`That file is ${Math.round(bytes.length / 1000)} KB; a sound can be at most ${SOUND_MAX / 1000} KB.`);
  const type = audioType(bytes);
  if (!type) throw new Error('That file is not a sound this app can play (try MP3, WAV, M4A or OGG).');
  // The list first: when it does not read, nothing is written (no audio file without an entry).
  const list = listSounds(data);
  const cleanName = soundName(name);
  const sameName = list.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
  if (sameName) throw new Error(`A sound named "${sameName.name}" is already there.`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const hashOf = (s: Sound): string | null => {
    if (s.sha256) return s.sha256;
    try {
      return createHash('sha256').update(fs.readFileSync(fileOf(s.id, data))).digest('hex');
    } catch {
      return null;
    }
  };
  const sameHash = list.find((s) => hashOf(s) === sha256);
  if (sameHash) throw new Error(`This sound is already there as "${sameHash.name}".`);
  const sound: Sound = { id: `s-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: cleanName, type, sha256, at: Date.now(), ...(by ? { by } : {}) };
  fs.mkdirSync(dir(data), { recursive: true });
  fs.writeFileSync(fileOf(sound.id, data), bytes);
  save([...list, sound], data);
  return sound;
}

export function soundFile(id: string, data?: string): { file: string; type: string } | null {
  const s = listSounds(data).find((x) => x.id === id);
  return s && fs.existsSync(fileOf(id, data)) ? { file: fileOf(id, data), type: s.type } : null;
}

/** Remove a sound: the one who added it or an admin (`admin`). */
export function removeSound(id: string, who: { person?: string; admin: boolean }, data?: string) {
  const list = listSounds(data);
  const s = list.find((x) => x.id === id);
  if (!s) throw new Error('No such sound.');
  if (!who.admin && s.by !== who.person) throw new Error('Only the person who added this sound, or an admin, can remove it.');
  save(list.filter((x) => x.id !== id), data);
  fs.rmSync(fileOf(id, data), { force: true });
}
