import { describe, expect, test } from 'bun:test';
import { validateGMCall, type IGMCallCheck } from '../src/background/gm-call-validator';
import type { IUserScript } from '../src/shared/types';

function makeScript(overrides: Partial<IUserScript> = {}): IUserScript {
  return {
    id: 'script_1', name: 'Test', description: '', version: '1.0.0', author: '',
    enabled: true, code: '', matchPatterns: ['https://example.com/*'], excludePatterns: [],
    grants: ['GM_getValue', 'GM_xmlhttpRequest'], runAt: 'document-idle',
    lastError: null, createdAt: 0, updatedAt: 0,
    ...overrides,
  };
}

function makeCheck(overrides: Partial<IGMCallCheck> = {}): IGMCallCheck {
  return {
    scriptId: 'script_1', method: 'GM_getValue',
    frameUrl: 'https://example.com/page', injectedIntoDocument: false,
    ...overrides,
  };
}

describe('validateGMCall', () => {
  test('allows a granted call from a matching page', () => {
    expect(validateGMCall(makeScript(), makeCheck())).toBeNull();
  });

  test('rejects unknown and disabled scripts', () => {
    expect(validateGMCall(null, makeCheck())).toMatch(/unknown script/);
    expect(validateGMCall(makeScript({ enabled: false }), makeCheck())).toMatch(/disabled/);
  });

  test('rejects methods the script was not granted', () => {
    expect(validateGMCall(makeScript(), makeCheck({ method: 'GM_setValue' }))).toMatch(/@grant GM_setValue/);
    expect(validateGMCall(makeScript(), makeCheck({ method: 'toString' }))).toMatch(/not granted/);
  });

  test('rejects GM_addStyle, which never runs in the service worker', () => {
    const script = makeScript({ grants: ['GM_addStyle'] });
    expect(validateGMCall(script, makeCheck({ method: 'GM_addStyle' }))).toMatch(/not granted/);
  });

  test('rejects frames outside the match patterns or inside an exclude', () => {
    expect(validateGMCall(makeScript(), makeCheck({ frameUrl: 'https://evil.com/' }))).toMatch(/does not match/);
    expect(validateGMCall(makeScript(), makeCheck({ frameUrl: undefined }))).toMatch(/does not match/);
    const excluded = makeScript({ excludePatterns: ['https://example.com/private/*'] });
    expect(validateGMCall(excluded, makeCheck({ frameUrl: 'https://example.com/private/x' }))).toMatch(/does not match/);
  });

  test('accepts a document the script was injected into after an in-page route change', () => {
    const check = makeCheck({ frameUrl: 'https://example.com.evil/x', injectedIntoDocument: true });
    expect(validateGMCall(makeScript(), check)).toBeNull();
  });
});
