// A person's devices as people see them (Settings › Environments, the place pickers, the phone apps): "<name>'s <model>",
// like the server's "<name>'s server" (servername.ts): "Alex's MacBook Pro", "Alex's iPhone 17", "Alex's Pixel 7 Pro"
// (German "Alex' MacBook Pro", "Beas iPhone 17"). The model comes from the name the device gave itself: a computer's
// host name ("Alexs-MacBook-Pro-2.fritz.box", the network's "alexs-macbook-pro-2-fritz-box"), the phone apps' network
// name ("iphone-18-3" from the hardware model iPhone18,3, ios MeshNet.hostname; "android-pixel-7-pro", android
// MeshNode.hostname). Two devices with the same label are numbered like macOS does: "Alex's iPhone 17", "Alex's iPhone 17 (2)".
// Computed when read, never stored; matching (sameComputer, placeOfDevice) keeps using the raw names.
import { cleanName, getPerson, isMultiplayer } from './people.ts';
import { NOT_A_NAME } from './servername.ts';
// The possessive and the device words are shared with the translator (an activity row about the device says the same).
import { DEVICE_WORDS as WORDS, possessive } from '../web/i18n/server.ts';
import { getSettings, type Language } from './settings.ts';

/** The hardware model of an iPhone (uname's machine, "iPhone18,3") as Apple sells it. Unknown ones are "iPhone". */
const IPHONES: Record<string, string> = {
  '10,1': '8', '10,4': '8', '10,2': '8 Plus', '10,5': '8 Plus', '10,3': 'X', '10,6': 'X',
  '11,2': 'XS', '11,4': 'XS Max', '11,6': 'XS Max', '11,8': 'XR',
  '12,1': '11', '12,3': '11 Pro', '12,5': '11 Pro Max', '12,8': 'SE',
  '13,1': '12 mini', '13,2': '12', '13,3': '12 Pro', '13,4': '12 Pro Max',
  '14,4': '13 mini', '14,5': '13', '14,2': '13 Pro', '14,3': '13 Pro Max', '14,6': 'SE', '14,7': '14', '14,8': '14 Plus',
  '15,2': '14 Pro', '15,3': '14 Pro Max', '15,4': '15', '15,5': '15 Plus',
  '16,1': '15 Pro', '16,2': '15 Pro Max',
  '17,1': '16 Pro', '17,2': '16 Pro Max', '17,3': '16', '17,4': '16 Plus', '17,5': '16e',
  '18,1': '17 Pro', '18,2': '17 Pro Max', '18,3': '17', '18,4': 'Air',
};

const MACS: [RegExp, string][] = [
  [/(^|-)macbook-pro(-|$)/, 'MacBook Pro'],
  [/(^|-)macbook-air(-|$)/, 'MacBook Air'],
  [/(^|-)macbook(-|$)/, 'MacBook'],
  [/(^|-)mac-?mini(-|$)/, 'Mac mini'],
  [/(^|-)mac-?studio(-|$)/, 'Mac Studio'],
  [/(^|-)mac-pro(-|$)/, 'Mac Pro'],
  [/(^|-)imac(-|$)/, 'iMac'],
];

/** "pixel-7-pro" → "Pixel 7 Pro", "sm-s918b" → "SM S918B": words with digits and short ones in capitals. */
const prettyModel = (slug: string) =>
  slug
    .split('-')
    .filter(Boolean)
    .map((w) => (/\d/.test(w) || w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');

export type DeviceHint = { name: string; kind?: 'phone' | 'computer' | 'server'; platform?: string | null };

/** The model a device's own name says: "MacBook Pro", "iPhone 17", "Pixel 7 Pro", else a word for its kind. Pure. */
export function deviceModel(d: DeviceHint, lang: Language = 'en'): string {
  const w = WORDS[lang] ?? WORDS.en;
  let slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  // A phone whose name was taken got the network's random suffix ("iphone-18-3-k2x9a1bq"): it says nothing of the model.
  if (/^(iphone|ipad|android)(-|$)/.test(slug)) slug = slug.replace(/-(?=[a-z0-9]{8}$)(?=.*\d)(?=.*[a-z])[a-z0-9]{8}$/, '');
  const iphone = /^iphone-(\d+)-(\d+)(?:-\d+)?$/.exec(slug); // "-2": the network made the name unique
  if (iphone) {
    const model = IPHONES[`${iphone[1]},${iphone[2]}`];
    return model ? `iPhone ${model}` : w.iphone;
  }
  if (/^iphone(-|$)/.test(slug)) return w.iphone;
  if (/^ipad(-|$)/.test(slug)) return w.ipad;
  const android = /^android(?:-(.+))?$/.exec(slug);
  if (android) return android[1] ? prettyModel(android[1]) : w.android;
  for (const [re, model] of MACS) if (re.test(slug)) return model;
  if (d.platform === 'windows' || /^(desktop|laptop)-[a-z0-9]+$/.test(slug)) return w.windows;
  if (d.platform === 'linux') return w.linux;
  return w.computer;
}

/** The name the person gave in the welcome tour or Settings › Profile; null for none or a login name ("root"). */
export function personName(person: string | null): string | null {
  let name = '';
  try {
    name = (isMultiplayer() && person ? getPerson(person)?.name : '') || getSettings(person).name;
  } catch {
    name = '';
  }
  const clean = cleanName(name);
  return clean && !NOT_A_NAME.has(clean.toLowerCase()) ? clean : null;
}

/** "Alex's MacBook Pro" / "Alex' MacBook Pro"; "Your MacBook Pro" / "Dein MacBook Pro" without a name. Pure. */
export function deviceLabel(d: DeviceHint, owner: string | null, lang: Language = 'en'): string {
  const model = deviceModel(d, lang);
  if (owner) return `${possessive(owner, lang)} ${model}`;
  return `${(WORDS[lang] ?? WORDS.en).your} ${model}`;
}

/**
 * Labels for a list of one person's devices, in the list's order. Two with the same label are numbered: the first keeps
 * the plain label, the next get " (2)", " (3)", … The ones marked `first` (the computer that is a place, so the place
 * and its row in My devices read the same) are counted before the others. A server device keeps its own name. Pure.
 */
export function deviceLabels(list: (DeviceHint & { first?: boolean })[], owner: string | null, lang: Language = 'en'): string[] {
  const labels = list.map((d) => (d.kind === 'server' ? d.name : deviceLabel(d, owner, lang)));
  const order = list.map((_, i) => i).sort((a, b) => Number(!!list[b].first) - Number(!!list[a].first) || a - b);
  const seen = new Map<string, number>();
  const out = [...labels];
  for (const i of order) {
    if (list[i].kind === 'server') continue;
    const n = (seen.get(labels[i]) ?? 0) + 1;
    seen.set(labels[i], n);
    if (n > 1) out[i] = `${labels[i]} (${n})`;
  }
  return out;
}
