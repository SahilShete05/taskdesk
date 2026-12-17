// A provider's own sign-in (Codex with ChatGPT, Antigravity with Google) for an app that shows no terminal: the phone
// apps' Settings › AI providers (Sign in, Sign in again, and right after Add provider). The server runs the same sign-in
// command as the web (POST /api/providers/<id>/login, in a terminal no app needs to show) and the apps read from its
// output what the web's TourSignIn reads: the provider's page, Codex's one-time code, and whether Antigravity waits for
// the code Google shows at the end (sent back with POST …/login/<id>/code). Only the provider's own sign-in page counts
// as the address (signinoncomputer.ts `linkFromTerminal`), so a line in the output never sends the person elsewhere.
// Pure; tests providersignin.test.ts.
import { linkFromTerminal } from './signinoncomputer.ts';
import { plainTail } from './terminal.ts';
import { tourSignIn } from '../web/tourSignIn.ts';

export type ProviderSignIn = {
  /** The provider's sign-in page, once printed; null before (or for a kind without one). */
  url: string | null;
  /** Codex's one-time code, typed on its page. */
  code: string | null;
  /** Antigravity: the sign-in waits for the code Google's page shows (POST …/code). */
  pasteCode: boolean;
  /** Antigravity: Google asks to verify the account in a browser before retrying. */
  verify?: boolean;
  done: boolean;
  ok: boolean;
  /** Why it failed: the last line it printed. */
  error?: string;
};

/** A code the person pastes: printable, no spaces, not too long (it is typed into the sign-in's terminal). */
export const PASTE_CODE = /^[\x21-\x7e]{1,512}$/;

/** The kinds whose sign-in the apps can follow without a terminal. */
export const followsSignIn = (kind: string): kind is 'codex' | 'antigravity' => kind === 'codex' || kind === 'antigravity';

function lastLine(output: string): string | undefined {
  const l = plainTail(output, 4000)
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith('[exited with code') && !x.startsWith('$ '))
    .pop();
  return l ? l.slice(0, 300) : undefined;
}

export function providerSignInOf(kind: string, output: string, exitCode: number | null): ProviderSignIn {
  const parsed = followsSignIn(kind) ? tourSignIn(output, kind) : null;
  const link = followsSignIn(kind) ? linkFromTerminal(kind, output) : null;
  const done = exitCode !== null;
  const ok = exitCode === 0;
  const verify = kind === 'antigravity' && !ok && !!link && !!parsed?.verify;
  // Once it ended, nothing waits for a code any more.
  const pasteCode = !done && kind === 'antigravity' && !!link && !!parsed?.pasteCode;
  const error = done && !ok && !verify ? lastLine(output) : undefined;
  return { url: link?.url ?? null, code: kind === 'codex' ? (link?.code ?? null) : null, pasteCode, ...(verify ? { verify: true } : {}), done, ok, ...(error ? { error } : {}) };
}
