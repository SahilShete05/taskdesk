// The accounts of one agent (Codex, Antigravity), drawn exactly like the Claude accounts: one card per account in its
// vendor section, no card of the agent above them: its logo, the account's email, its state, its plan as the subtitle
// ("ChatGPT Plus"), usage bars and a ⋯ menu (move up or down, use first, account email, sign in again, remove, and what
// the page adds: sharing on a shared server, choose a model, add an account). A click puts the account first, like a
// click on a Claude account. Across every agent exactly one account reads "In use": the one new tasks take (inuse.ts). The same rows on the Models
// page (ModelsPage.tsx) and in ⇧A on a computer (AccountSwitch in dialogs.tsx). One provider per agent:
// server/routes/accounts.ts foldAccounts; the rules in provideraccount.ts.
import type { ComponentProps, ReactNode } from 'react';
import { logoKey, signsIn, type ProviderStatus } from './api.ts';
import { Logo } from './Logo.tsx';
import { Badge, Button, Shimmer } from './ui.tsx';
import { I } from './icons.tsx';
import { LimitBars, resetText } from './dialogs.tsx';
import { ProviderCard } from './ProviderCard.tsx';
import { type Item } from './RowMenu.tsx';
import { providerLimit, providerWins } from './vendors.ts';
import { accountLabel, capHit, firstInOrder, movedOrder } from './provideraccount.ts';
import { capText } from './CapForm.tsx';
import { rowInUse, type InUse } from './inuse.ts';
import { useT } from './i18n.ts';

/** Kinds whose sign-ins are accounts of one agent (server/providers.ts accountOf). */
export const ACCOUNT_KINDS = new Set(['codex', 'antigravity']);

/** Whether a provider shows as account rows (ProviderAccounts) instead of a provider card: Codex and Antigravity
 *  signed in with a subscription, one account or several, and Grok Build on its plan. An API key instead of a sign-in keeps its provider card. */
export const showsAccounts = (p: { kind: string; accounts?: unknown[]; status?: string; key?: string; ready?: boolean; subscription?: boolean }) =>
  (ACCOUNT_KINDS.has(p.kind) && ((p.accounts?.length ?? 0) > 1 || !/API key/i.test(p.status ?? ''))) ||
  // An ACP agent signed in with a plan (Grok Build with SuperGrok or X Premium): one account row, like Claude's.
  (p.kind === 'acp' && !!p.subscription);

/** The heading button's text: "Add a Codex account", "Add an Antigravity account". */
export const addAccountLabel = (kind: string, tr: (s: string) => string) => (kind === 'antigravity' ? tr('Add an Antigravity account') : tr('Add a Codex account'));

export function ProviderAccounts({
  provider,
  checking = [],
  canRemove,
  onOrder,
  onSignIn,
  onRemove,
  onEmail,
  items,
  more,
  card,
  inUse,
  onUse,
}: {
  provider: ProviderStatus;
  /** The one account across every agent that new tasks take (inuse.ts): only that row reads "In use". Undefined (an
   *  older server): the agent's first account with room. */
  inUse?: InUse | null;
  /** "Use for new chats" (a click, the menu): temporary manual pick across all providers until its limit. */
  onUse?: (a: ProviderStatus) => void;
  /** Accounts whose sign-in just finished and whose status is on the way. */
  checking?: string[];
  canRemove: boolean;
  /** Saves the new order of the account ids (POST /api/providers/<agent>/account-order). */
  onOrder: (order: string[]) => void;
  onSignIn?: (a: ProviderStatus) => void;
  onRemove: (a: ProviderStatus) => void;
  onEmail?: (a: ProviderStatus) => void;
  /** More menu items of an account (sharing, a grant to use first). */
  items?: (a: ProviderStatus) => Item[];
  /** Forms under an account (sharing, its email). */
  more?: (a: ProviderStatus) => ReactNode;
  /** What the page adds to an account's card: its number and keys under the keyboard (⇧A). */
  card?: (a: ProviderStatus, i: number) => Partial<ComponentProps<typeof ProviderCard>>;
}) {
  const tr = useT();
  // One sign-in only: that one row, like a single Claude account.
  const list = provider.accounts?.length ? provider.accounts : [provider];
  const ids = list.map((a) => a.id);
  // The account a new task takes (inuse.ts); an older server: the agent's first ready one with room.
  const first = list.find((a) => a.ready && !providerLimit(a) && !capHit(a));
  const isInUse = (a: ProviderStatus) => rowInUse(inUse, { id: a.id }, a === first);
  const use = (a: ProviderStatus, i: number) => (onUse ? onUse(a) : i > 0 ? onOrder(firstInOrder(ids, ids, a.id)) : undefined);
  return (
    <>
      {list.map((a, i) => {
        const limit = a.ready ? providerLimit(a) : null;
        const capped = a.ready && !limit ? capHit(a) : null;
        const isChecking = !a.ready && checking.includes(a.id);
        const canSignIn = !!(onSignIn && a.loginCommand && signsIn(a));
        const menu: Item[] = [
          ...(list.length > 1
            ? [
                { label: tr('Move up'), icon: '↑', disabled: i === 0, run: () => onOrder(movedOrder(ids, a.id, -1)) },
                { label: tr('Move down'), icon: '↓', disabled: i === list.length - 1, run: () => onOrder(movedOrder(ids, a.id, 1)) },
              ]
            : []),
          ...(a.ready && !limit && !capped && !isInUse(a) && (onUse || i > 0) ? [{ label: tr('Use for new chats'), run: () => use(a, i) }] : []),
          ...(onEmail && !a.emailReported && !a.sharedFrom ? [{ label: a.email ? tr('Account: {email}', { email: a.email }) : tr('Account email'), run: () => onEmail(a) }] : []),
          ...(canSignIn ? [{ label: a.ready ? tr('Sign in again') : a.signIn ? tr('Sign in with {with}', { with: a.signIn }) : tr('Sign in'), run: () => onSignIn!(a) }] : []),
          ...(items?.(a) ?? []),
          ...(canRemove ? [{ label: tr('Remove'), danger: true, confirm: true, run: () => onRemove(a) }] : []),
        ];
        return (
          <ProviderCard
            key={a.id}
            current={isInUse(a)}
            onPick={a.ready && !limit && !capped && !isInUse(a) && (onUse || i > 0) ? () => use(a, i) : undefined}
            logo={<Logo kind={logoKey(provider)} />}
            name={accountLabel(a)}
            badges={<>{
              isChecking ? (
                <Badge><Shimmer>{tr('Checking…')}</Shimmer></Badge>
              ) : !a.ready ? (
                <Badge tone="bad">{/^not signed in/i.test(a.status) ? tr('Not signed in') : tr('Not ready')}</Badge>
              ) : limit ? (
                <Badge tone="bad">{limit.resetsAt ? tr('Limited · {reset}', { reset: resetText(limit.resetsAt) }) : tr('Limited')}</Badge>
              ) : capped ? (
                <Badge tone="bad">{capped.until ? tr('At its cap · {reset}', { reset: resetText(capped.until) }) : tr('At its cap')}</Badge>
              ) : isInUse(a) ? (
                <Badge tone="now">{tr('In use')}</Badge>
              ) : (
                <Badge tone="ok">{tr('Ready')}</Badge>
              )
            }
            {/* In use but out of room right now: new tasks still start here and wait (inuse.ts). */}
            {!isChecking && isInUse(a) && (!a.ready || !!limit || !!capped) && <Badge tone="now">{tr('In use')}</Badge>}</>}
            sub={[a.plan, a.cap && capText(a.cap) ? tr('Usage cap ({cap})', { cap: capText(a.cap) }) : ''].filter(Boolean).join(' · ') || undefined}
            note={
              !a.ready && !isChecking ? (
                canSignIn ? (
                  <Button size="sm" variant="outline" className="pcard-warn pcard-signin" icon={<I.warn />} onClick={() => onSignIn!(a)} tip={a.status}>
                    {tr('Sign in again')}
                  </Button>
                ) : (
                  <span className="pcard-warn" data-tip={a.status} aria-label={a.status}>
                    <I.warn />
                    <span>{a.status.split(':')[0]}</span>
                  </span>
                )
              ) : undefined
            }
            noteBad={!a.ready && !isChecking}
            bars={a.ready ? <LimitBars checkedAt={a.checkedAt} wins={providerWins(a.usage)} /> : undefined}
            items={menu}
            {...card?.(a, i)}
          >
            {more?.(a)}
          </ProviderCard>
        );
      })}
    </>
  );
}
