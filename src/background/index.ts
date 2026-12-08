import { storage, action, sidePanel, tabs, runtime, type IUserScriptMessageSender } from '../shared/browser-api';
import { STORAGE_KEYS } from '../shared/constants';
import { urlMatchesScript } from '../shared/url-matcher';
import type {
  IAppSettings, IUserScript, TViewMode, IConsoleEntry, TInjectionWorld, TScriptMessage,
} from '../shared/types';
import { getAllScripts, setScriptError, updateScript } from './script-registry';
import { dispatchGMCall, verifyScriptSender } from './gm-dispatch';
import { forgetTabInjections, trackInjection } from './injection-registry';
import { injectScript, selectInjectionWorld, type IInjectionTarget } from './injector';

let cachedViewMode: TViewMode = 'popup';

async function loadViewMode(): Promise<TViewMode> {
  const result = await storage.sync.get(STORAGE_KEYS.SETTINGS);
  const settings = result[STORAGE_KEYS.SETTINGS] as IAppSettings | undefined;
  return settings?.viewMode ?? 'popup';
}

async function setViewMode(mode: TViewMode): Promise<void> {
  const current = await storage.sync.get(STORAGE_KEYS.SETTINGS);
  const settings = (current[STORAGE_KEYS.SETTINGS] as IAppSettings | undefined) ?? { viewMode: 'popup' };
  await storage.sync.set({ [STORAGE_KEYS.SETTINGS]: { ...settings, viewMode: mode } });
  cachedViewMode = mode;
  await applyViewMode(mode);
}

async function applyViewMode(mode: TViewMode): Promise<void> {
  if (mode === 'popup') {
    await action.setPopup({ popup: 'shell.html' });
    await sidePanel.setOptions({ enabled: false });
  } else if (mode === 'sidebar') {
    await action.setPopup({ popup: '' });
    await sidePanel.setOptions({ enabled: true });
  } else {
    await action.setPopup({ popup: '' });
    await sidePanel.setOptions({ enabled: false });
  }
}

loadViewMode().then(mode => {
  cachedViewMode = mode;
  return applyViewMode(mode);
}).catch(console.error);

storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && STORAGE_KEYS.SETTINGS in changes) {
    const settings = changes[STORAGE_KEYS.SETTINGS].newValue as IAppSettings | undefined;
    if (settings?.viewMode) cachedViewMode = settings.viewMode;
  }
});

action.onClicked.addListener((tab) => {
  if (cachedViewMode === 'sidebar') {
    const windowId = tab.windowId;
    if (windowId != null) {
      sidePanel.open({ windowId }).catch(err => {
        console.error('[ScriptFlow] sidePanel.open error:', err);
      });
    }
  } else if (cachedViewMode === 'window') {
    tabs.create({ url: 'shell.html?view=window' }).catch(err => {
      console.error('[ScriptFlow] tabs.create error:', err);
    });
  }
});

// ── Message routing ────────────────────────────────────────────────────────────

type TSendResponse = (response?: unknown) => void;
type IExtensionMessageHandler = (msg: IExtensionMessage, sender: chrome.runtime.MessageSender) => Promise<unknown>;

interface IExtensionMessage {
  type: string;
  url?: string;
  mode?: TViewMode;
  id?: string;
  updates?: Partial<IUserScript>;
}

const SCRIPT_MESSAGE_TYPES: ReadonlySet<string> = new Set(['GM_CALL', 'SCRIPT_ERROR', 'CONSOLE_LOG']);

tabs.onRemoved.addListener(tabId => {
  forgetTabInjections(tabId).catch(console.error);
});

function isScriptMessage(msg: { type: string } | null): msg is TScriptMessage {
  return msg !== null && SCRIPT_MESSAGE_TYPES.has(msg.type) && typeof (msg as { scriptId?: unknown }).scriptId === 'string';
}

// Copies only the expected fields: the error object comes from script code and is stored in sf_scripts.
function toScriptError(error: { message?: unknown; stack?: unknown } | undefined): { message: string; stack?: string } {
  const stack = typeof error?.stack === 'string' ? error.stack : undefined;
  return { message: String(error?.message ?? 'Unknown error'), stack };
}

// Every script message is checked against its sender first, so pages cannot forge errors or console output.
async function routeScriptMessage(
  msg: TScriptMessage,
  sender: IUserScriptMessageSender,
  world: TInjectionWorld
): Promise<unknown> {
  if (msg.type === 'GM_CALL') return dispatchGMCall(msg, sender, world);

  const rejection = await verifyScriptSender(msg, sender, world);
  if (rejection) return { error: rejection };
  if (msg.type === 'SCRIPT_ERROR') await setScriptError(msg.scriptId, toScriptError(msg.error));
  else await broadcastConsoleEntry(msg);
  return { ok: true };
}

// Messages a running user script sends; `world` is the channel they arrived on.
function handleScriptMessage(
  msg: { type: string } | null,
  sender: IUserScriptMessageSender,
  sendResponse: TSendResponse,
  world: TInjectionWorld
): boolean {
  if (!isScriptMessage(msg)) return false;
  routeScriptMessage(msg, sender, world)
    .then(sendResponse)
    .catch(err => sendResponse({ error: String(err) }));
  return true;
}

runtime.onUserScriptMessage.addListener((message, sender, sendResponse) =>
  handleScriptMessage(message as { type: string } | null, sender, sendResponse, 'USER_SCRIPT')
);

const EXTENSION_MESSAGE_HANDLERS: Record<string, IExtensionMessageHandler> = {
  GET_SCRIPTS_FOR_URL: (msg, sender) => handleGetScriptsForURL(msg.url ?? '', sender),
  SET_VIEW_MODE: async msg => {
    await setViewMode(msg.mode ?? 'popup');
    return { ok: true };
  },
  GET_VIEW_MODE: async () => ({ mode: cachedViewMode }),
  GET_ALL_SCRIPTS: async () => ({ scripts: await getAllScripts() }),
  UPDATE_SCRIPT: async msg => ({ script: await updateScript(msg.id ?? '', msg.updates ?? {}) }),
};

runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const msg = message as IExtensionMessage | null;
  const handler = msg && Object.hasOwn(EXTENSION_MESSAGE_HANDLERS, msg.type) ? EXTENSION_MESSAGE_HANDLERS[msg.type] : undefined;
  // Script messages here come through the page postMessage bridge (MAIN-world fallback).
  if (!msg || !handler) return handleScriptMessage(msg, sender, sendResponse, 'MAIN');
  handler(msg, sender)
    .then(sendResponse)
    .catch(err => sendResponse({ error: String(err) }));
  return true;
});

async function handleGetScriptsForURL(
  url: string,
  sender: chrome.runtime.MessageSender
): Promise<{ scripts: IUserScript[] }> {
  const tabId = sender.tab?.id;
  if (tabId == null) return { scripts: [] };

  const allScripts = await getAllScripts();
  const matching = allScripts.filter(
    s => s.enabled && urlMatchesScript(url, s.matchPatterns, s.excludePatterns)
  );
  const world = selectInjectionWorld();

  for (const script of matching) {
    await injectMatchingScript({ tabId, documentId: sender.documentId }, script, world);
  }

  return { scripts: matching };
}

async function injectMatchingScript(
  target: IInjectionTarget,
  script: IUserScript,
  world: TInjectionWorld
): Promise<void> {
  try {
    // Recorded first: the script can make GM calls before the injection promise settles.
    if (target.documentId) await trackInjection(target.tabId, target.documentId, script.id, world);
    await injectScript(target, script, world);
  } catch (err) {
    console.error(`[ScriptFlow] Failed to inject "${script.name}":`, err);
    await setScriptError(script.id, {
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
  }
}

async function broadcastConsoleEntry(msg: { scriptId: string; args: unknown[] }): Promise<void> {
  const allScripts = await getAllScripts();
  const script = allScripts.find(s => s.id === msg.scriptId);

  // args[0] is the type ('log' | 'error'), rest are the logged values
  const [type, ...logArgs] = msg.args as [string, ...unknown[]];

  const entry: IConsoleEntry = {
    id: `${msg.scriptId}_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    type: type === 'error' ? 'error' : 'log',
    scriptId: msg.scriptId,
    scriptName: script?.name ?? msg.scriptId,
    args: logArgs,
    timestamp: Date.now(),
  };

  // Broadcast to all open extension pages (editor, popup, sidepanel)
  chrome.runtime.sendMessage({ type: 'CONSOLE_ENTRY', entry }).catch(() => {
    // No listeners open — ignore
  });
}

