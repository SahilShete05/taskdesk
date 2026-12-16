import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeLimitOffers, type FallbackProvider } from './limitOffers.ts';

const prov = (p: Partial<FallbackProvider> & { id: string; kind: FallbackProvider['kind']; name: string }): FallbackProvider => ({
  ready: true,
  status: 'Ready',
  ...p,
});

test('summarizeLimitOffers keeps provider order, credit flag, balance and remote-place filtering', () => {
  const now = 1_700_000_000_000;
  const providers: FallbackProvider[] = [
    prov({ id: 'claude', kind: 'claude', name: 'Claude' }),
    prov({ id: 'codex', kind: 'codex', name: 'OpenAI Codex', accountIds: ['codex', 'codex-2'], caps: { elsewhere: true } }),
    prov({ id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', status: 'Key works · $49.76 left', caps: { elsewhere: true } }),
    prov({ id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434', caps: { elsewhere: true } }),
    prov({ id: 'antigravity', kind: 'antigravity', name: 'Antigravity', limitedUntil: now + 60_000, caps: { elsewhere: true } }),
  ];
  assert.deepEqual(summarizeLimitOffers(providers, 'claude', ['openrouter', 'codex', 'ollama'], now, false), [
    { id: 'openrouter', name: 'OpenRouter', credit: true, balance: '$49.76 left' },
    { id: 'codex', name: 'OpenAI Codex', credit: false, balance: null },
    { id: 'ollama', name: 'Ollama', credit: false, balance: null },
  ]);
  // A task on one of an agent's accounts (`codex-2`) is never offered back to its agent (`codex`).
  assert.deepEqual(summarizeLimitOffers(providers, 'codex-2', ['codex', 'openrouter'], now, false), [
    { id: 'openrouter', name: 'OpenRouter', credit: true, balance: '$49.76 left' },
    { id: 'ollama', name: 'Ollama', credit: false, balance: null },
  ]);
  // Away place filters out providers bound to localhost.
  assert.deepEqual(summarizeLimitOffers(providers, 'claude', ['openrouter', 'ollama'], now, true), [
    { id: 'openrouter', name: 'OpenRouter', credit: true, balance: '$49.76 left' },
    { id: 'codex', name: 'OpenAI Codex', credit: false, balance: null },
  ]);
});
