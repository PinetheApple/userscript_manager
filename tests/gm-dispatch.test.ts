import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { IUserScript, TInjectionWorld } from '../src/shared/types';

const SCRIPT_ID = 'script_1';
const TOKEN = 'token-of-script-1';
const PAGE_URL = 'https://example.com/page';

const script: IUserScript = {
  id: SCRIPT_ID, name: 'Test', description: '', version: '1.0.0', author: '', enabled: true,
  code: '', matchPatterns: ['https://example.com/*'], excludePatterns: [], grants: ['GM_getValue'],
  connects: ['api.example.com'], runAt: 'document-idle', lastError: null, createdAt: 0, updatedAt: 0,
};

let injectedWorld: TInjectionWorld | undefined;
const handleGMCall = mock(async () => 'stored-value');

mock.module('../src/background/injection-registry', () => ({ getInjectionWorld: async () => injectedWorld }));
mock.module('../src/background/script-registry', () => ({ getScript: async (id: string) => (id === SCRIPT_ID ? script : null) }));
mock.module('../src/background/world-tokens', () => ({ findWorldToken: async (id: string) => (id === SCRIPT_ID ? TOKEN : undefined) }));
mock.module('../src/background/gm-handler', () => ({ handleGMCall }));

const { dispatchGMCall, verifyScriptSender } = await import('../src/background/gm-dispatch');

function gmCall(overrides: Record<string, unknown> = {}) {
  return { type: 'GM_CALL' as const, requestId: 'r1', scriptId: SCRIPT_ID, method: 'GM_getValue' as const, args: ['k'], ...overrides };
}

function sender(overrides: Record<string, unknown> = {}) {
  return { tab: { id: 1 } as chrome.tabs.Tab, documentId: 'doc-1', url: PAGE_URL, ...overrides };
}

beforeEach(() => {
  injectedWorld = 'USER_SCRIPT';
  handleGMCall.mockClear();
});

describe('dispatchGMCall', () => {
  test('rejects a forged MAIN-world call for a script injected into the USER_SCRIPT world', async () => {
    const response = await dispatchGMCall(gmCall(), sender(), 'MAIN');
    expect(response.error).toMatch(/not injected/);
    expect(handleGMCall).not.toHaveBeenCalled();
  });

  test('rejects a MAIN-world call for a script never injected into the document', async () => {
    injectedWorld = undefined;
    expect((await dispatchGMCall(gmCall(), sender(), 'MAIN')).error).toMatch(/not injected/);
  });

  test('rejects a call from another script\'s world', async () => {
    const response = await dispatchGMCall(gmCall({ worldToken: TOKEN }), sender({ userScriptWorldId: 'script_2' }), 'USER_SCRIPT');
    expect(response.error).toMatch(/own world/);
    expect(handleGMCall).not.toHaveBeenCalled();
  });

  test('rejects a call without the script\'s token when the browser omits the world id', async () => {
    for (const worldToken of [undefined, 'guessed']) {
      expect((await dispatchGMCall(gmCall({ worldToken }), sender(), 'USER_SCRIPT')).error).toMatch(/own world/);
    }
    expect(handleGMCall).not.toHaveBeenCalled();
  });

  test('accepts a granted call from the script\'s own world', async () => {
    const response = await dispatchGMCall(gmCall({ worldToken: TOKEN }), sender({ userScriptWorldId: SCRIPT_ID }), 'USER_SCRIPT');
    expect(response).toEqual({ requestId: 'r1', result: 'stored-value' });
    expect(handleGMCall).toHaveBeenCalledWith('GM_getValue', ['k'], { scriptId: SCRIPT_ID, connects: ['api.example.com'], pageUrl: PAGE_URL });
  });

  test('accepts a granted call proven by token alone (Chromium sends no world id)', async () => {
    expect((await dispatchGMCall(gmCall({ worldToken: TOKEN }), sender(), 'USER_SCRIPT')).result).toBe('stored-value');
  });

  test('rejects an ungranted method even from the script\'s own world', async () => {
    const response = await dispatchGMCall(gmCall({ method: 'GM_setValue', worldToken: TOKEN }), sender(), 'USER_SCRIPT');
    expect(response.error).toMatch(/not granted/);
  });
});

describe('verifyScriptSender', () => {
  test('rejects forged SCRIPT_ERROR and CONSOLE_LOG from the page bridge', async () => {
    const error = { type: 'SCRIPT_ERROR' as const, scriptId: SCRIPT_ID, error: { message: 'x', timestamp: 0 } };
    const log = { type: 'CONSOLE_LOG' as const, scriptId: SCRIPT_ID, args: ['log', 'spam'] };
    expect(await verifyScriptSender(error, sender(), 'MAIN')).toMatch(/not injected/);
    expect(await verifyScriptSender(log, sender(), 'MAIN')).toMatch(/not injected/);
  });

  test('accepts MAIN-world messages for a script injected into that world', async () => {
    injectedWorld = 'MAIN';
    const log = { type: 'CONSOLE_LOG' as const, scriptId: SCRIPT_ID, args: ['log'] };
    expect(await verifyScriptSender(log, sender(), 'MAIN')).toBeNull();
  });
});
