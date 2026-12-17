import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTheme, themeOf } from './theme.ts';

describe('theme', () => {
  it('normalizes unknown values to system', () => {
    assert.equal(themeOf('light'), 'light');
    assert.equal(themeOf('dark'), 'dark');
    assert.equal(themeOf('system'), 'system');
    assert.equal(themeOf(null), 'system');
    assert.equal(themeOf(undefined), 'system');
    assert.equal(themeOf('auto'), 'system');
    assert.equal(themeOf(42), 'system');
  });

  it('resolves system against the OS dark flag and honors explicit choices', () => {
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('light', false), 'light');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme('dark', true), 'dark');
  });
});
