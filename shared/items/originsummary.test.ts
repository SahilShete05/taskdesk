import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { automationSummary, errorSummary } from './originsummary.ts';

const { cases, errorCases } = JSON.parse(readFileSync(new URL('./originsummary.cases.json', import.meta.url), 'utf8')) as {
  cases: { text: string; summary: string }[];
  errorCases: { text: string; summary: string }[];
};

test('automationSummary: every case of originsummary.cases.json (the phone apps run the same)', () => {
  assert.ok(cases.length >= 7);
  for (const c of cases) assert.equal(automationSummary(c.text), c.summary, JSON.stringify(c.text));
});

test('errorSummary: every errorCase of originsummary.cases.json (the phone apps run the same)', () => {
  assert.ok(errorCases.length >= 7);
  for (const c of errorCases) assert.equal(errorSummary(c.text), c.summary, JSON.stringify(c.text));
});
