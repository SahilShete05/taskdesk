// Email: the person talks to their Taskdesk agent by email (channels.ts is the chat). The agent gets a mailbox of its
// own (any provider with IMAP and SMTP and an app password: Gmail, iCloud, Fastmail, GMX, …), set up in Settings ›
// Email. Taskdesk watches its inbox over IMAP (IDLE), so nothing needs a public address, and answers over SMTP in the
// same thread. Only addresses on the allowlist reach the agent, and only when the receiving provider confirmed the
// sender (DMARC, or DKIM/SPF of the From domain, in its Authentication-Results header): a From line alone is easy to
// fake. A new address joins by sending a one-time code. Every other mail stays unread and unanswered; auto-replies,
// mailing lists and bounces are never answered (no mail loops).
//
// Data per person: <data>/channels/email/<person>/config.json (the address, the allowlist, where to answer, the last
// mail seen) and secret.json (the password and the servers), 0600 in a 0700 folder. Routes: routes/channels.ts.
import path from 'node:path';
import dns from 'node:dns/promises';
import { internalAddress } from './netaddr.ts';
import { quoteHeadAt } from '../kit/lib/quotehead.mjs';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import nodemailer from 'nodemailer';
import { readMediaFor } from './routes/media.ts';
import { addChannelApi } from './routes/channels.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { botTaken, claimCode, dropCodes, inOrder, inbound, keyOf, linkCode, ownWords, personOfKey, registerChannel, saveFile, say, store, type Channel } from './channels.ts';

type Server = { host: string; port: number; secure: boolean };
/**
 * `to`: the address that wrote last (answers go there); `thread`: the mail they go under; `sent`: the agent's last
 * mails (id and text), so a quote of one of them in a reply is left out (`splitMail`).
 */
type Config = {
  address: string | null;
  allow: string[];
  names?: Record<string, string>;
  to: string | null;
  thread: { id: string; refs: string[]; subject: string } | null;
  sent?: { id: string; text: string }[];
  uidValidity: string | null;
  lastUid: number;
};
/** `authserv`: the domains whose Authentication-Results headers count (the receiving provider's own, RFC 8601). */
type Secret = { user: string; password: string; imap: Server; smtp: Server; authserv?: string[] };
const files = store<Config, Secret>('email', () => ({ address: null, allow: [], to: null, thread: null, uidValidity: null, lastUid: 0 }));

export const emailAvailable = () => process.env.TASKDESK_EMAIL !== 'off' && process.env.TASKDESK_DEMO !== '1';
/** Tests only: the fake mail server has no TLS. */
const plainOk = () => process.env.TASKDESK_EMAIL_PLAIN === '1';

type State = 'off' | 'connecting' | 'connected' | 'error';
type Conn = { state: State; error?: string; stop: boolean; client?: ImapFlow };
const conns = new Map<string, Conn>();

const ADDRESS = /^[^\s@<>"]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
export const isAddress = (a: unknown): a is string => typeof a === 'string' && ADDRESS.test(a.trim());
const lower = (a: string) => a.trim().toLowerCase();
const domainOf = (a: string) => lower(a).split('@')[1] ?? '';
/** The last two labels of a host name (imap.example.org → example.org). */
const baseDomain = (h: string) => h.toLowerCase().split('.').slice(-2).join('.');

/** The servers of the common providers, so the person types only the address and the app password. */
const PRESETS: { domains: RegExp; imap: string; smtp: Server; authserv: string[] }[] = [
  { domains: /^(gmail|googlemail)\.com$/, imap: 'imap.gmail.com', smtp: { host: 'smtp.gmail.com', port: 465, secure: true }, authserv: ['google.com'] },
  { domains: /^(icloud|me|mac)\.com$/, imap: 'imap.mail.me.com', smtp: { host: 'smtp.mail.me.com', port: 587, secure: false }, authserv: ['icloud.com', 'apple.com', 'me.com'] },
  { domains: /^(fastmail\.(com|fm)|messagingengine\.com)$/, imap: 'imap.fastmail.com', smtp: { host: 'smtp.fastmail.com', port: 465, secure: true }, authserv: ['messagingengine.com', 'fastmail.com'] },
  { domains: /^(yahoo\.[a-z.]+|ymail\.com)$/, imap: 'imap.mail.yahoo.com', smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true }, authserv: ['yahoo.com', 'yahoo.net'] },
  { domains: /^gmx\.[a-z.]+$/, imap: 'imap.gmx.net', smtp: { host: 'mail.gmx.net', port: 587, secure: false }, authserv: ['gmx.net', 'gmx.de', 'gmx.com', 'web.de'] },
  { domains: /^web\.de$/, imap: 'imap.web.de', smtp: { host: 'smtp.web.de', port: 587, secure: false }, authserv: ['web.de', 'gmx.net'] },
];
/** Providers that switched off password sign-in for IMAP: say so instead of a failed login. */
const NO_PASSWORDS = /^(outlook|hotmail|live|msn)\.[a-z.]+$/;

export function serversFor(address: string, body: Record<string, unknown> = {}): { imap: Server; smtp: Server; authserv: string[] } {
  const d = domainOf(address);
  const num = (v: unknown, dflt: number) => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 65536 ? Number(v) : dflt);
  const host = (v: unknown) => (typeof v === 'string' && /^[a-z0-9.-]{1,253}$/i.test(v.trim()) ? v.trim() : '');
  // "host:port" in a host field: the port too.
  for (const k of ['imap', 'smtp'] as const) {
    const m = typeof body[`${k}Host`] === 'string' ? /^([^:\s]+):(\d{1,5})$/.exec((body[`${k}Host`] as string).trim()) : null;
    if (m) body = { ...body, [`${k}Host`]: m[1], [`${k}Port`]: m[2] };
  }
  if (host(body.imapHost) && host(body.smtpHost)) {
    const sp = num(body.smtpPort, 465);
    // Another provider: its own Authentication-Results headers carry its domain (as given, a known provider's
    // when the IMAP server is one of theirs, e.g. a Google Workspace domain on imap.gmail.com, else the IMAP server's).
    const given = typeof body.authserv === 'string' && /^[a-z0-9.-]{3,253}$/i.test(body.authserv.trim()) ? body.authserv.trim().toLowerCase() : '';
    const known = PRESETS.find((x) => x.imap === host(body.imapHost).toLowerCase());
    const authserv = given ? [given] : known ? known.authserv : [baseDomain(host(body.imapHost))];
    return { imap: { host: host(body.imapHost), port: num(body.imapPort, 993), secure: num(body.imapPort, 993) !== 143 }, smtp: { host: host(body.smtpHost), port: sp, secure: sp === 465 }, authserv };
  }
  if (NO_PASSWORDS.test(d)) throw new Error('Outlook and Hotmail no longer allow app passwords for mail programs. Use a mailbox at another provider (Gmail, iCloud, Fastmail, GMX, …).');
  const p = PRESETS.find((x) => x.domains.test(d));
  if (!p) throw new Error(`Taskdesk does not know the mail servers of ${d}. Add the IMAP and SMTP server (your provider's help pages name them).`);
  return { imap: { host: p.imap, port: 993, secure: true }, smtp: p.smtp, authserv: p.authserv };
}

// ---------- text ----------

/** Markdown as a plain-text mail: kept as it reads; links as "label (url)", images as their address. */
export function toEmail(md: string): string {
  return md
    .replace(/\r/g, '')
    .replace(/!\[[^\]]*\]\(([^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// What reaches the agent is never cut, only marked (#1953): the person's own words first, then the rest of the mail
// (a quoted mail, a forwarded one, a signature, a P.S. below it) as one marked block. Only a quote of a mail this
// agent sent in the same thread is left out: the agent wrote it and has it already. Commands and link codes read the
// own words alone.

/**
 * "On Mon, 7 Dec 2026 at 22:01, Taskdesk <…> wrote:" (may wrap onto the next line), German "Am … schrieb …:": how many lines.
 * Other languages by the header's shape, right above the quote: "El lun, 7 dic 2026 a las 22:01, Taskdesk (<…>) escribió:",
 * "Le lun. 7 déc. 2026 à 22:01, Taskdesk <…> a écrit :", "În lun., 7 dec. 2026 la 22:01, Taskdesk <…> a" / "scris:".
 */
function attribAt(lines: string[], i: number): number {
  const l = lines[i] ?? '';
  const n = lines[i + 1] ?? '';
  if (/^On .{4,200} wrote:\s*$/.test(l) || /^Am .{4,200} schrieb .{0,200}:\s*$/.test(l)) return 1;
  if (/^On .{4,200}$/.test(l) && /^[^>].{0,200}wrote:\s*$/.test(n)) return 2;
  if (/^Am .{4,200}$/.test(l) && /^[^>].{0,200}schrieb.{0,200}:\s*$/.test(n)) return 2;
  return quoteHeadAt(lines, i);
}
/** A line below which the mail is no longer the person's message: a signature ("-- "), an earlier or forwarded mail. */
const SIG = /^-- ?$/;
/** In any language a phrase between dashes is one too: "-----Mensaje original-----", "---------- Mesaj redirecționat ---------". */
const SEPARATOR = /^(-{2,}\s*(Original Message|Ursprüngliche Nachricht|Forwarded message|Weitergeleitete Nachricht)\s*-{2,}|-{4,}\s*\p{L}[^-]{0,60}?\s*-{4,}|_{10,}|Begin forwarded message:|Anfang der weitergeleiteten Nachricht:)\s*$/iu;
const isQuote = (l: string) => /^>/.test(l);
/** "Sent from my iPhone" and the like, that mail apps add at the end. */
const SENT_FROM = /^(sent from (my )?|von meinem |gesendet von |get outlook for )/i;
/** Outlook's header fields of a quoted or forwarded mail, in any language by their shape: a short label and ":" ("From:", "Asunto:", "De :"). */
const FIELD = /^\p{L}[\p{L} ]{0,20}\s?:\s/u;
/** Whitespace and line wrapping do not count, nor the <…> a mail app puts around links. */
const norm = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
const tidy = (lines: string[]) => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

/**
 * The rest of a mail without a quote of one of `sent` (the agent's own mails this mail answers): from the quote's
 * first line (an attribution, a separator or a "> " line) to its end, its older quotes included. The quoted text must
 * be one of them exactly, with "> " prefixes, wrapping and whitespace not counted. Anything else stays.
 */
function dropOwnQuote(rest: string[], sent: string[]): string[] {
  if (!sent.length) return rest;
  const q = rest.findIndex((l, i) => SEPARATOR.test(l) || attribAt(rest, i) > 0 || isQuote(l));
  if (q < 0) return rest;
  let i = q;
  while (i < rest.length) {
    const a = attribAt(rest, i);
    if (a) i += a;
    else if (SEPARATOR.test(rest[i]) || FIELD.test(rest[i]) || !rest[i].trim()) i++;
    else break;
  }
  const quoted = isQuote(rest[i] ?? '');
  const body: string[] = [];
  let end = rest.length;
  for (let j = i; j < rest.length; j++) {
    const l = rest[j];
    if (quoted) {
      if (!isQuote(l)) {
        if (!l.trim()) continue;
        end = j;
        break;
      }
      const inner = l.replace(/^> ?/, '');
      // An older mail quoted inside ours: part of the same quote, to the end of the "> " lines.
      if (isQuote(inner) || attribAt([inner, (rest[j + 1] ?? '').replace(/^> ?/, '')], 0)) {
        while (j < rest.length && (isQuote(rest[j]) || !rest[j].trim())) j++;
        end = j;
        break;
      }
      body.push(inner);
    } else {
      // Outlook quotes without "> ": an older mail below starts with its own separator or From line.
      if (SEPARATOR.test(l) || /^(from|von):\s/i.test(l)) break;
      body.push(l);
    }
  }
  const text = norm(body.join('\n'));
  if (!text || !sent.some((s) => norm(s) === text)) return rest;
  return [...rest.slice(0, q), ...rest.slice(end)];
}

/**
 * A mail split into what the person typed and the rest; nothing is dropped but a quote of the agent's own mail.
 * `text`: the person's words for the agent, inline quotes kept where they answer them; `own`: the same without any
 * quote (for commands and link codes); `rest`: everything below (a quoted or forwarded mail, a signature, a P.S.
 * after it, "Sent from my iPhone"). `sent`: the texts of the agent's mails this one answers.
 */
export function splitMail(mail: string, sent: string[] = []): { text: string; own: string; rest: string } {
  const lines = mail.replace(/\r/g, '').split('\n');
  const hard = lines.findIndex((l) => SIG.test(l) || SEPARATOR.test(l));
  const head = hard < 0 ? lines : lines.slice(0, hard);
  const tail = hard < 0 ? [] : lines.slice(hard);
  // The person's text ends with its last typed line: quotes and attributions below it belong to the rest, the ones
  // between typed lines (an inline reply, a "Nachtrag:" below a quote) stay with the text.
  const typed = (i: number) => !!head[i].trim() && !isQuote(head[i]) && !attribAt(head, i) && !(i > 0 && attribAt(head, i - 1) === 2);
  let last = -1;
  for (let i = 0; i < head.length; i++) if (typed(i)) last = i;
  let body = head.slice(0, last + 1);
  const below = head.slice(last + 1);
  // "Sent from my iPhone" at the end of the text: the mail app's, not the person's.
  let trailer: string[] = [];
  for (let k = body.length - 1; k > 0; k--) {
    if (!body[k].trim()) continue;
    if (!SENT_FROM.test(body[k].trim())) break;
    trailer = body.slice(k);
    body = body.slice(0, k);
  }
  const attribs = new Set<number>();
  body.forEach((_l, i) => {
    const a = attribAt(body, i);
    for (let k = 0; k < a; k++) attribs.add(i + k);
  });
  return {
    text: tidy(body),
    own: tidy(body.filter((l, i) => !isQuote(l) && !attribs.has(i))),
    rest: tidy(dropOwnQuote([...trailer, ...below, ...tail], sent)),
  };
}

/** How much of the rest the agent gets: a long forwarded thread is cut at the end, and says so. */
const REST_MAX = 8000;

/** The message for the agent: the person's words, then the rest of the mail as one marked block. */
export function withRest(text: string, rest: string): string {
  if (!rest) return text;
  const r = rest.length > REST_MAX ? `${rest.slice(0, REST_MAX)}\n… (${rest.length - REST_MAX} more characters)` : rest;
  return `${text ? `${text}\n\n` : ''}[The rest of the mail, below what they wrote: quoted or forwarded text, signature]\n${r}\n[End of the rest of the mail]`;
}

/** A sign-off line ("Best regards," "Mit freundlichen Grüßen", "LG"), English and German, alone on its line. */
const SIGNOFF = /^((with |many |warm |kind |best |warmest |kindest )?(regards|wishes)|best|cheers|thanks( again| a lot)?|thank you|many thanks|all the best|sincerely( yours)?|yours( sincerely| truly)?|take care|(mit )?(freundlichen|besten|herzlichen|lieben|vielen|sonnigen) gr(ü|ue)(ß|ss)en|(viele|beste|liebe|herzliche|schöne) gr(ü|ue)(ß|ss)e|gr(ü|ue)(ß|ss)e|gruß|lg|vg|mfg|bg|danke( dir| euch| schön)?|vielen dank|beste|bis (bald|dann|später))[\s,.!]*$/i;
const COMMAND = /^\/?(new|neu|stop|help|start)$/i;

/**
 * A command when it is the whole of the person's words ("stop"), also with a sign-off and a name below it
 * ("stop / Thanks / Ada"): "/stop". Anything more is a message.
 */
export function commandOf(own: string): string | null {
  const lines = own.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !COMMAND.test(lines[0])) return null;
  const after = lines.slice(1);
  if (after.length && !(after.length <= 3 && SIGNOFF.test(after[0]) && after.every((l) => l.length <= 40))) return null;
  return `/${lines[0].replace(/^\//, '').toLowerCase()}`;
}

/** A header without its RFC 5322 comments, "(…)", which the sender can partly fill. */
const noComments = (h: string) => {
  let t = h;
  for (let k = 0; k < 10 && /\([^()]*\)/.test(t); k++) t = t.replace(/\([^()]*\)/g, ' ');
  return t.replace(/\s+/g, ' ').trim().toLowerCase();
};

/**
 * Whether the receiving provider confirmed that this mail comes from the From address's domain. Only the
 * Authentication-Results headers of the provider itself count: their authserv-id (the part before the first ";") is
 * one of `trusted` or a host under it (RFC 8601 says a provider removes such headers that come from outside). Each
 * result counts only with the properties of its own clause: dmarc=pass for header.from, dkim=pass for header.d/i,
 * spf=pass for smtp.mailfrom, each for the From domain or a domain under it.
 * Of those, only the topmost counts (`headers` are in mail order, top first): the provider adds its verdict above
 * the headers the mail came with, so one below it that names the provider was written by the sender.
 */
export function senderVerified(headers: string[], from: string, trusted: string[]): boolean {
  const d = domainOf(from);
  if (!d || !trusted.length) return false;
  const under = (x: string, base: string) => x === base || x.endsWith(`.${base}`);
  const sameOrSub = (x: string) => x.includes('.') && d.includes('.') && (under(x, d) || under(d, x));
  for (const raw of headers) {
    const [id, ...clauses] = noComments(raw).split(';').map((c) => c.trim());
    const authserv = id.split(' ')[0];
    if (!trusted.some((t) => under(authserv, t))) continue;
    for (const c of clauses) {
      // The whole value up to the next space (a quoted one without its quotes), its domain after the last "@": a value
      // with anything else in it (header.d=example.com_x.evil.test) is no domain, never its first part, and an empty
      // one (''), so a header.d that is no domain does not fall back to header.i.
      const prop = (k: string) => {
        const v = new RegExp(`(?:^|\\s)${k.replace('.', '\\.')}=("[^"]*"|\\S+)(?=\\s|$)`).exec(c)?.[1];
        if (v === undefined) return undefined;
        const dom = v.replace(/^"(.*)"$/, '$1').replace(/^.*@/, '');
        return /^[a-z0-9.-]+$/.test(dom) ? dom : '';
      };
      if (/^dmarc=pass\b/.test(c) && sameOrSub(prop('header.from') ?? '')) return true;
      if (/^dkim=pass\b/.test(c) && sameOrSub(prop('header.d') ?? prop('header.i') ?? '')) return true;
      if (/^spf=pass\b/.test(c) && sameOrSub(prop('smtp.mailfrom') ?? '')) return true;
    }
    // Checks on first trusted header did not confirm the sender. headers further down cannot overrule it.
    return false;
  }
  return false;
}

/** Mail no person wrote: auto-replies, lists, bounces. Never answered, so two robots cannot mail each other forever. */
export function isAutomatic(mail: Pick<ParsedMail, 'headers'>, from: string): boolean {
  const h = (k: string) => String(mail.headers.get(k) ?? '').toLowerCase();
  if (h('auto-submitted') && h('auto-submitted') !== 'no') return true;
  if (/^(bulk|list|junk|auto_reply)$/.test(h('precedence'))) return true;
  if (h('list-id') || h('list-unsubscribe') || h('x-autoreply') || h('x-autorespond') || mail.headers.has('x-auto-response-suppress') && /all|oof|autoreply/.test(h('x-auto-response-suppress'))) return true;
  return /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(from);
}

// ---------- state ----------

export type EmailStatus = { available: boolean; state: State; bot: string | null; allow: string[]; names: Record<string, string>; linked: boolean; error?: string; code?: string; link?: string; until?: number };

const isLinked = (person: string | null) => !!files.secret(person) && files.read(person).allow.length > 0;

export function emailStatus(person: string | null): EmailStatus {
  const cfg = files.read(person);
  const c = conns.get(keyOf(person));
  return { available: emailAvailable(), state: c?.state ?? 'off', bot: cfg.address, allow: cfg.allow, names: Object.fromEntries(cfg.allow.map((a) => [a, cfg.names?.[a] ?? ''])), linked: isLinked(person), ...(c?.error ? { error: c.error } : {}) };
}

const live = (person: string | null) => conns.get(keyOf(person))?.state === 'connected' && isLinked(person) && !!files.read(person).to;

/** An address on this machine, a private network, link-local or the tailnet (100.64.0.0/10): never a mail server. */
export { internalAddress };

/** The server's address, looked up once and checked, so the connection goes where the check looked. */
async function addressOf(host: string): Promise<string> {
  if (plainOk()) return host;
  const all = await dns.lookup(host, { all: true }).catch(() => {
    throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  });
  if (!all.length || all.some((a) => internalAddress(a.address))) throw Object.assign(new Error('internal address'), { code: 'EINTERNAL' });
  return all[0].address;
}

const imapClient = async (sec: Secret) => {
  const ip = await addressOf(sec.imap.host);
  // Without TLS from the start, STARTTLS is required: a server (or someone in between) that does not offer it gets no password.
  const tls = plainOk() ? { tls: { rejectUnauthorized: false }, doSTARTTLS: false } : { servername: sec.imap.host, ...(sec.imap.secure ? {} : { doSTARTTLS: true }) };
  return new ImapFlow({ host: ip, port: sec.imap.port, secure: sec.imap.secure && !plainOk(), auth: { user: sec.user, pass: sec.password }, logger: false, emitLogs: false, ...tls } as ConstructorParameters<typeof ImapFlow>[0]);
};
const smtpClient = async (sec: Secret) => {
  const ip = await addressOf(sec.smtp.host);
  return nodemailer.createTransport({ host: ip, port: sec.smtp.port, secure: sec.smtp.secure && !plainOk(), requireTLS: !sec.smtp.secure && !plainOk(), ignoreTLS: plainOk(), ...(plainOk() ? {} : { tls: { servername: sec.smtp.host } }), auth: { user: sec.user, pass: sec.password } });
};

/** Plain words for a failed sign-in (never the password, never the server's whole answer). */
function why(e: unknown, what: 'IMAP' | 'SMTP'): Error {
  const err = e as Error & { authenticationFailed?: boolean; responseCode?: number; code?: string };
  if (err.authenticationFailed || err.responseCode === 535 || err.code === 'EAUTH') return new Error(`The mailbox refused the password (${what}). Use an app password: your provider makes one in its security settings.`);
  if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ESOCKET') return new Error(`Taskdesk cannot reach the ${what} server (${err.code}). Check its name and port.`);
  if (err.code === 'EINTERNAL') return new Error(`The ${what} server is on this server's own network. Use your provider's mail server.`);
  if (/tls|ssl|certificate|starttls/i.test(err.message)) return new Error(`The ${what} server offers no safe connection (TLS). Check the server name and port.`);
  // Never the server's own words: they could tell about other services.
  return new Error(`The ${what} server did not accept the connection. Check the address, the app password, the server name and the port.`);
}

/** Saves the mailbox (both servers checked first) and starts watching it. The person only. */
export async function setMailbox(person: string | null, body: Record<string, unknown>): Promise<EmailStatus> {
  if (!emailAvailable()) throw new Error('Email is off on this server (TASKDESK_EMAIL=off).');
  if (!isAddress(body.address)) throw new Error('Type the agent mailbox address, like agent@example.com.');
  const address = lower(body.address);
  const password = typeof body.password === 'string' ? body.password.replace(/\s+/g, '') : '';
  if (password.length < 4 || password.length > 200) throw new Error('Paste the app password of that mailbox.');
  const { imap, smtp, authserv } = serversFor(address, body);
  const user = typeof body.user === 'string' && body.user.trim() ? body.user.trim() : address;
  const sec: Secret = { user, password, imap, smtp, authserv };
  if (botTaken(files, person, (c) => c.address === address)) throw new Error('Someone else on this server connected this mailbox already. Use a mailbox of your own.');
  let c: ImapFlow | null = null;
  try {
    c = await imapClient(sec);
    c.on('error', () => {});
    await c.connect();
  } catch (e) {
    throw why(e, 'IMAP');
  } finally {
    await c?.logout().catch(() => {});
  }
  try {
    await (await smtpClient(sec)).verify();
  } catch (e) {
    throw why(e, 'SMTP');
  }
  stop(person);
  files.setSecret(person, sec);
  const was = files.read(person);
  // A new mailbox starts fresh: its old mail is never read as messages.
  files.write(person, { address, ...(was.address === address ? {} : { uidValidity: null, lastUid: 0, thread: null, to: null, sent: [] }) });
  void connect(person);
  await waitUp(person);
  return emailStatus(person);
}

/** A one-time code: the person mails it to the agent's address from the address that may write from then on. */
export function emailLink(person: string | null): EmailStatus {
  const cfg = files.read(person);
  if (!cfg.address || !files.secret(person)) throw new Error('Add the mailbox first.');
  const { code, until } = linkCode(person, 'email');
  return { ...emailStatus(person), code, until, link: `mailto:${cfg.address}?subject=${encodeURIComponent(code)}` };
}

/** Who may write (addresses); the person only. */
export function setEmailAllow(person: string | null, ids: unknown): EmailStatus {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x ?? '').trim());
  if (list.some((x) => !isAddress(x))) throw new Error('Type email addresses, like you@example.com.');
  files.write(person, { allow: [...new Set(list.map(lower))] });
  return emailStatus(person);
}

/** Forgets the mailbox and stops. */
export function emailUnlink(person: string | null): EmailStatus {
  stop(person);
  files.setSecret(person, null);
  files.write(person, { address: null, allow: [], names: {}, to: null, thread: null, sent: [], uidValidity: null, lastUid: 0 });
  dropCodes(person, 'email');
  conns.delete(keyOf(person));
  return emailStatus(person);
}

function stop(person: string | null) {
  const c = conns.get(keyOf(person));
  if (!c) return;
  c.stop = true;
  void c.client?.logout().catch(() => c.client?.close());
}

async function waitUp(person: string | null) {
  for (let i = 0; i < 60; i++) {
    const s = conns.get(keyOf(person))?.state;
    if (s === 'connected' || s === 'error') return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

// ---------- the watch ----------

const MAX_MAIL = 30_000_000;

async function connect(person: string | null) {
  const key = keyOf(person);
  const sec = files.secret(person);
  if (!sec) return;
  const conn: Conn = { state: 'connecting', stop: false };
  conns.set(key, conn);
  let tries = 0;
  while (!conn.stop) {
    let client: ImapFlow | null = null;
    try {
      client = await imapClient(sec);
      conn.client = client;
      const c = client;
      await new Promise<void>((resolve, reject) => {
        c.on('close', () => resolve());
        c.on('error', (e: Error) => reject(e));
        void (async () => {
          const client = c;
          await client.connect();
          const box = await client.mailboxOpen('INBOX');
          const cfg = files.read(person);
          const validity = String(box.uidValidity);
          // First run, or the server renumbered the mailbox: start after what is there now.
          if (cfg.uidValidity !== validity) files.write(person, { uidValidity: validity, lastUid: Math.max(0, Number(box.uidNext) - 1) });
          conn.state = 'connected';
          conn.error = undefined;
          tries = 0;
          console.log(`[email] ${key}: watching ${cfg.address}`);
          const pull = () => inOrder(`email:${key}`, () => fetchNew(person, client)).catch((e) => console.error(`[email] ${key}: ${(e as Error).message}`));
          client.on('exists', () => void pull());
          await pull();
          // IDLE ends now and then (servers drop it after ~30 min): a NOOP every 5 min keeps the line checked.
          // A server without IDLE only tells about new mail at a command: then every 30 s.
          const every = client.capabilities.has('IDLE') ? 5 * 60_000 : 30_000;
          while (!conn.stop && client.usable) {
            await new Promise((r) => setTimeout(r, Number(process.env.TASKDESK_EMAIL_POLL_MS) || every).unref());
            if (client.usable) await client.noop().catch(() => {});
            if (client.usable) await pull();
          }
        })().catch(reject);
      });
    } catch (e) {
      if (conn.stop) break;
      const err = e as Error & { authenticationFailed?: boolean };
      if (err.authenticationFailed) {
        conn.state = 'error';
        conn.error = 'The mailbox refused the password. Add it again (an app password).';
        console.error(`[email] ${key}: password refused`);
        return;
      }
      conn.error = undefined;
    } finally {
      client?.close();
    }
    if (conn.stop) break;
    conn.state = 'connecting';
    tries++;
    await new Promise((r) => setTimeout(r, Math.min(60_000, 1000 * 2 ** Math.min(tries, 6))));
  }
  conn.state = 'off';
}

async function fetchNew(person: string | null, client: ImapFlow) {
  const cfg = files.read(person);
  if (!client.usable) return;
  const uids: number[] = [];
  const big = new Set<number>();
  for await (const m of client.fetch({ uid: `${cfg.lastUid + 1}:*` }, { uid: true, size: true }, { uid: true })) {
    if (m.uid <= cfg.lastUid) continue;
    uids.push(m.uid);
    if ((m.size ?? 0) > MAX_MAIL) big.add(m.uid);
  }
  for (const uid of uids.sort((a, b) => a - b)) {
    // Too big: skipped before it is downloaded.
    if (big.has(uid)) {
      files.write(person, { lastUid: uid });
      continue;
    }
    const msg = await client.fetchOne(String(uid), { source: true, size: true }, { uid: true });
    files.write(person, { lastUid: uid });
    if (!msg || !msg.source || (msg.size ?? 0) > MAX_MAIL) continue;
    const mail = await simpleParser(msg.source);
    await onMail(person, mail).catch((e) => console.error(`[email] ${keyOf(person)}: ${(e as Error).message}`));
  }
}

/** The person this mail writes as: an allowed, confirmed sender, or one joining now with a code. */
function allowed(person: string | null, mail: ParsedMail, from: string, text: string): 'yes' | 'joined' | 'no' {
  const cfg = files.read(person);
  if (from === cfg.address) return 'no';
  const results = ([] as unknown[]).concat(mail.headers.get('authentication-results') ?? []).filter((x): x is string => typeof x === 'string');
  const sec = files.secret(person);
  if (!senderVerified(results, from, sec?.authserv ?? (sec ? serversFor(cfg.address ?? '', {}).authserv : []))) return 'no';
  const name = mail.from?.value[0]?.name ?? '';
  if (cfg.allow.includes(from)) {
    if (name && cfg.names?.[from] !== name) files.write(person, { names: { ...cfg.names, [from]: name } });
    return 'yes';
  }
  if (claimCode('email', person, text)) {
    files.write(person, { allow: [...cfg.allow, from], names: { ...cfg.names, [from]: name } });
    return 'joined';
  }
  return 'no';
}

async function onMail(person: string | null, mail: ParsedMail) {
  const key = keyOf(person);
  // Exactly one sender: a mail with two From addresses (or two From lines) is not answered.
  const froms = mail.headerLines.filter((l) => l.key === 'from').length;
  if (froms !== 1 || mail.from?.value.length !== 1) return;
  const from = lower(mail.from.value[0].address ?? '');
  if (!from || isAutomatic(mail, from)) return;
  const subject = (mail.subject ?? '').trim();
  // The agent's own mails this one answers (by In-Reply-To and References): a quote of them is left out.
  const answers = new Set([mail.inReplyTo ?? '', ...([] as string[]).concat(mail.references ?? [])].filter(Boolean));
  const sent = (files.read(person).sent ?? []).filter((s) => answers.has(s.id)).map((s) => s.text);
  const parts = splitMail(mail.text ?? '', sent);
  const who = allowed(person, mail, from, `${subject}\n${parts.own}`);
  if (who === 'no') {
    console.log(`[email] ${key}: ignored a mail from a sender not on the allowlist or not confirmed by the provider`);
    return;
  }
  const id = mail.messageId ?? '';
  const refs = [...([] as string[]).concat(mail.references ?? []), ...(id ? [id] : [])].slice(-20);
  files.write(person, { to: from, thread: id ? { id, refs, subject: subject.replace(/^((re|aw|fwd?|wg)\s*:\s*)+/i, '') || 'Taskdesk' } : files.read(person).thread });
  if (who === 'joined') return say(person, ownWords(person, 'Linked. This mail thread is your Taskdesk agent now: write or reply to start. "help" lists the commands.'), [], { via: emailChannel });
  // A new thread's subject is part of what the person says; a reply's "Re: …" is not.
  const fresh = !mail.inReplyTo && subject && !/^TD-[0-9A-F]{8}$/i.test(subject);
  const command = commandOf(parts.own) ?? (fresh && !parts.own ? commandOf(subject) : null);
  const said = parts.text ? (fresh ? `${subject}\n\n${parts.text}` : parts.text) : fresh ? subject : '';
  const text = command ?? withRest(said, parts.rest);
  const got: string[] = [];
  let audio: Buffer | undefined;
  for (const a of mail.attachments ?? []) {
    if (a.related || a.size > 25_000_000) continue;
    if (!audio && /^audio\//.test(a.contentType)) audio = a.content;
    else got.push(saveFile(a.content, a.filename ?? `mail-${Date.now()}`, 'em', person));
  }
  if (!text && !audio && !got.length) return;
  await inbound(person, 'email', { text, audio, files: got, native: { id } });
}

// ---------- the adapter ----------

/** The largest file that goes out with a mail. */
const ATTACHMENT_MAX = 20_000_000;

export const emailChannel: Channel = {
  id: 'email',
  label: 'Email',
  available: emailAvailable,
  live,
  linked: isLinked,
  format: toEmail,
  maxLen: 60_000,
  mediaMax: ATTACHMENT_MAX,
  commands: '"new" (as the whole mail) starts a fresh chat, "stop" stops what I am doing, "help" shows this',
  async send(person, msg) {
    const sec = files.secret(person);
    const cfg = files.read(person);
    if (!sec || !cfg.to || !cfg.address) return;
    // A card's text lists its choices already, numbered, with the hint in the person's language (no buttons here). Only a
    // card the agent's mail right before already asked comes without them (`repeatsAsk`): they go above its hint.
    // Compared as the mail shows them (`toEmail`), put in as written, so an image's label stays.
    const choices = msg.choices ?? [];
    let text = msg.parts.join('\n\n');
    if (choices.length && !choices.every((c, n) => text.includes(`${n + 1}. ${toEmail(c.label)}`))) text = `${choices.map((c, n) => `${n + 1}. ${c.label}`).join('\n')}\n\n${text}`;
    const attachments = msg.media.map((f) => readAttachment(person, f)).filter((a): a is { filename: string; content: Buffer } => !!a);
    const t = cfg.thread;
    const info = await (await smtpClient(sec)).sendMail({
      from: cfg.address,
      to: cfg.to,
      subject: t ? `Re: ${t.subject}` : 'Your Taskdesk agent',
      text,
      attachments,
      // Answers stay in one thread; and they are marked as sent by a program, so the person's auto-reply stays quiet.
      ...(t ? { inReplyTo: t.id, references: t.refs } : {}),
      headers: { 'Auto-Submitted': 'auto-replied' },
    });
    if (!info.messageId) return;
    // Kept so a reply that quotes this mail does not hand the agent its own words again.
    const sent = [...(files.read(person).sent ?? []), { id: info.messageId, text: text.slice(0, 20_000) }].slice(-10);
    files.write(person, { sent, ...(t ? { thread: { ...t, refs: [...t.refs, info.messageId].slice(-20) } } : {}) });
  },
};
registerChannel(emailChannel);

/** An outgoing attachment of `person`'s chat, read once and checked on what was opened (`readMediaFor`), so a file
 *  swapped for a link after the check cannot go out instead (nodemailer would open the path again later). */
function readAttachment(person: string | null, f: string): { filename: string; content: Buffer } | null {
  const content = readMediaFor(person, f, ATTACHMENT_MAX);
  return content ? { filename: path.basename(f), content } : null;
}

/** Watches every saved mailbox (after a restart). */
export function startEmail() {
  if (!emailAvailable()) return;
  for (const k of files.people()) {
    const p = personOfKey(k);
    if (p === null || !isMultiplayer() || getPerson(p)) void connect(p);
  }
}

addChannelApi('email', {
  available: emailAvailable,
  status: emailStatus,
  setup: (person, body) => setMailbox(person, body),
  link: emailLink,
  allow: setEmailAllow,
  unlink: emailUnlink,
});
