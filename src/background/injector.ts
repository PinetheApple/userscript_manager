import { runtime, scripting, userScripts } from '../shared/browser-api';
import type { IUserScript, TInjectionWorld } from '../shared/types';
import { SERVICE_WORKER_GM_METHODS } from './gm-call-validator';
import { ensureWorldMessaging } from './user-script-worlds';
import { issueWorldToken } from './world-tokens';

const GM_PARAMS = [
  'GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_listValues',
  'GM_xmlhttpRequest', 'GM_addStyle', 'GM_info', 'console',
];

/** How the injected polyfill reaches the service worker. */
type TGMTransport = 'runtime' | 'postMessage';

type TUserScriptBody = (...args: unknown[]) => void;
type TGMCall = (method: string, args: unknown[]) => Promise<unknown>;
type TRelay = (method: string, args: unknown[]) => void;

interface IGMTransport {
  call: TGMCall;
  relay: TRelay;
}

interface ITransportConfig {
  scriptId: string;
  worldToken?: string;
}

interface IPolyfillConfig {
  scriptName: string;
  scriptVersion: string;
  grants: string[];
  remoteMethods: readonly string[];
  extensionVersion: string;
}

export interface IInjectionTarget {
  tabId: number;
  documentId?: string;
}

type TExecutionTarget = { tabId: number; documentIds?: string[] };

export function selectInjectionWorld(): TInjectionWorld {
  return userScripts.isAvailable() ? 'USER_SCRIPT' : 'MAIN';
}

export async function injectScript(
  target: IInjectionTarget,
  script: IUserScript,
  world: TInjectionWorld
): Promise<void> {
  const executionTarget: TExecutionTarget = {
    tabId: target.tabId,
    ...(target.documentId ? { documentIds: [target.documentId] } : {}),
  };
  // The USER_SCRIPT world ignores the page CSP, so pages that forbid eval (e.g. GitHub) still work.
  if (world === 'USER_SCRIPT') {
    await injectIntoUserScriptWorld(executionTarget, script);
    return;
  }
  await injectIntoMainWorld(executionTarget, script);
}

// A world of its own keeps other scripts from calling this script's GM functions or reading its token.
async function injectIntoUserScriptWorld(target: TExecutionTarget, script: IUserScript): Promise<void> {
  await ensureWorldMessaging(script.id);
  const worldToken = await issueWorldToken(script.id);
  const results = await userScripts.execute({
    target,
    world: 'USER_SCRIPT',
    worldId: script.id,
    js: [{ code: buildInjectionSource(script, 'runtime', worldToken) }],
  });
  const failure = results.find(result => result.error);
  if (failure?.error) throw new Error(failure.error);
}

async function injectIntoMainWorld(target: TExecutionTarget, script: IUserScript): Promise<void> {
  await scripting.executeScript({
    target,
    world: 'MAIN',
    func: evaluateInPage,
    args: [buildInjectionSource(script, 'postMessage'), script.id],
  });
}

function polyfillConfigFor(script: IUserScript): IPolyfillConfig {
  return {
    scriptName: script.name,
    scriptVersion: script.version,
    grants: script.grants,
    remoteMethods: SERVICE_WORKER_GM_METHODS,
    extensionVersion: runtime.getVersion(),
  };
}

// USER_SCRIPT code is inlined; the MAIN world compiles it in the page so a syntax error is reported per script.
function bodyFactorySource(script: IUserScript, transport: TGMTransport): string {
  if (transport === 'runtime') {
    return `function () { return function (${GM_PARAMS.join(', ')}) {\n${script.code}\n}; }`;
  }
  const params = GM_PARAMS.map(param => JSON.stringify(param)).join(', ');
  return `function () { return new Function(${params}, ${JSON.stringify(script.code)}); }`;
}

/** One self-contained source; the GM API lives in closures, never on a page-visible global. */
function buildInjectionSource(script: IUserScript, transport: TGMTransport, worldToken?: string): string {
  const transportConfig: ITransportConfig = { scriptId: script.id, worldToken };
  const createTransport = transport === 'runtime' ? createRuntimeTransport : createBridgeTransport;
  return [
    '(function () {',
    `const transport = (${createTransport})(${JSON.stringify(transportConfig)});`,
    `const gm = (${installGMPolyfill})(${JSON.stringify(polyfillConfigFor(script))}, transport.call);`,
    `(${runUserScript})(${bodyFactorySource(script, transport)}, gm, transport.relay, ${createScriptConsole});`,
    '})();',
  ].join('\n');
}

// ── Serialized into the page ───────────────────────────────────────────────────
// Each function below is injected via toString(): it may only use its own parameters and globals.

function evaluateInPage(source: string, scriptId: string) {
  try {
    new Function(source)();
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    console.error('[ScriptFlow]', error);
    const report = { message: error.message, stack: error.stack, timestamp: Date.now() };
    window.postMessage({ source: '__SF_MAIN__', requestId: '', scriptId, method: '__SF_ERROR__', args: [report] }, '*');
  }
}

function createRuntimeTransport(config: ITransportConfig): IGMTransport {
  const { scriptId, worldToken } = config;

  async function call(method: string, args: unknown[]): Promise<unknown> {
    const message = { type: 'GM_CALL', requestId: '', scriptId, method, args, worldToken };
    const response = await chrome.runtime.sendMessage(message) as { result?: unknown; error?: string } | undefined;
    if (response?.error) throw new Error(response.error);
    return response?.result;
  }

  function relay(method: string, args: unknown[]) {
    const message = method === '__SF_ERROR__'
      ? { type: 'SCRIPT_ERROR', scriptId, error: args[0], worldToken }
      : { type: 'CONSOLE_LOG', scriptId, args, worldToken };
    chrome.runtime.sendMessage(message).catch(() => {});
  }

  return { call, relay };
}

function createBridgeTransport(config: ITransportConfig): IGMTransport {
  const { scriptId } = config;
  const pending = new Map<string, [(value: unknown) => void, (error: Error) => void]>();

  function post(method: string, args: unknown[], requestId = '') {
    window.postMessage({ source: '__SF_MAIN__', requestId, scriptId, method, args }, '*');
  }

  function onResponse(event: MessageEvent) {
    if (event.source !== window || event.data?.source !== '__SF_ISOLATED__') return;
    const entry = pending.get(event.data.requestId);
    if (!entry) return;
    pending.delete(event.data.requestId);
    if (event.data.error) entry[1](new Error(event.data.error));
    else entry[0](event.data.result);
  }

  function call(method: string, args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const requestId = `${scriptId}_${method}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      pending.set(requestId, [resolve, reject]);
      post(method, args, requestId);
    });
  }

  window.addEventListener('message', onResponse);
  return { call, relay: post };
}

function installGMPolyfill(config: IPolyfillConfig, call: TGMCall): Record<string, unknown> {
  const api: Record<string, unknown> = {
    GM_info: {
      script: { name: config.scriptName, version: config.scriptVersion },
      scriptHandler: 'ScriptFlow',
      version: config.extensionVersion,
    },
  };
  for (const method of config.remoteMethods) {
    if (config.grants.includes(method)) api[method] = (...args: unknown[]) => call(method, args);
  }
  if (config.grants.includes('GM_addStyle')) {
    api.GM_addStyle = (css: string) => {
      const el = document.createElement('style');
      el.textContent = css;
      document.head.appendChild(el);
    };
  }
  return api;
}

// Captures the real console now, so a relay installed by another script is never called.
function createScriptConsole(relay: TRelay) {
  const log = console.log.bind(console);
  const warn = console.warn.bind(console);
  const error = console.error.bind(console);
  const post = (type: 'log' | 'error', args: unknown[]) => relay('__SF_CONSOLE__', [type, ...args]);
  return {
    log: (...args: unknown[]) => { log(...args); post('log', args); },
    warn: (...args: unknown[]) => { warn(...args); post('log', args); },
    error: (...args: unknown[]) => { error(...args); post('error', args); },
  };
}

function runUserScript(
  createBody: () => TUserScriptBody,
  gm: Record<string, unknown>,
  relay: TRelay,
  createConsole: (relay: TRelay) => unknown
) {
  const nativeError = console.error.bind(console);
  try {
    const body = createBody();
    body(
      gm.GM_getValue, gm.GM_setValue, gm.GM_deleteValue, gm.GM_listValues,
      gm.GM_xmlhttpRequest, gm.GM_addStyle, gm.GM_info, createConsole(relay)
    );
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    nativeError('[ScriptFlow]', error);
    relay('__SF_ERROR__', [{ message: error.message, stack: error.stack, timestamp: Date.now() }]);
  }
}
