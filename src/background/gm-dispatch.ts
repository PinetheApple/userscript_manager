import type { IUserScriptMessageSender } from '../shared/browser-api';
import type { IGMCallResponse, TContentToSWMessage, TInjectionWorld, TScriptMessage } from '../shared/types';
import { handleGMCall } from './gm-handler';
import { validateGMCall } from './gm-call-validator';
import { getInjectionWorld } from './injection-registry';
import { getScript } from './script-registry';
import { findWorldToken } from './world-tokens';

type TGMCallMessage = Extract<TContentToSWMessage, { type: 'GM_CALL' }>;

const NOT_INJECTED_ERROR = 'ScriptFlow: this script was not injected into this page';
const WRONG_WORLD_ERROR = 'ScriptFlow: message did not come from this script\'s own world';

/** Pure check for USER_SCRIPT messages: the sender must be the script's own world and hold its token. */
export function checkUserScriptWorld(
  msg: TScriptMessage,
  senderWorldId: string | undefined,
  expectedToken: string | undefined
): string | null {
  if (senderWorldId !== undefined && senderWorldId !== msg.scriptId) return WRONG_WORLD_ERROR;
  // Chromium omits userScriptWorldId, so the token is the proof; no token on record means reject.
  if (!expectedToken || msg.worldToken !== expectedToken) return WRONG_WORLD_ERROR;
  return null;
}

/**
 * Returns null when `msg` really comes from the script it names, otherwise why not.
 * MAIN = page postMessage bridge (forgeable by the page), USER_SCRIPT = runtime messaging.
 */
export async function verifyScriptSender(
  msg: TScriptMessage,
  sender: IUserScriptMessageSender,
  world: TInjectionWorld
): Promise<string | null> {
  if (world === 'USER_SCRIPT') {
    return checkUserScriptWorld(msg, sender.userScriptWorldId, await findWorldToken(msg.scriptId));
  }
  const injectedWorld = await getInjectionWorld(sender.tab?.id, sender.documentId, msg.scriptId);
  return injectedWorld === 'MAIN' ? null : NOT_INJECTED_ERROR;
}

/** Authorizes and runs a GM_ call that arrived on `world`. */
export async function dispatchGMCall(
  msg: TGMCallMessage,
  sender: IUserScriptMessageSender,
  world: TInjectionWorld
): Promise<IGMCallResponse> {
  try {
    const result = await authorizeAndRun(msg, sender, world);
    return { requestId: msg.requestId, result };
  } catch (err) {
    return { requestId: msg.requestId, error: err instanceof Error ? err.message : String(err) };
  }
}

async function authorizeAndRun(
  msg: TGMCallMessage,
  sender: IUserScriptMessageSender,
  world: TInjectionWorld
): Promise<unknown> {
  const senderRejection = await verifyScriptSender(msg, sender, world);
  if (senderRejection) throw new Error(senderRejection);

  const frameUrl = sender.url ?? sender.tab?.url;
  const injectedWorld = await getInjectionWorld(sender.tab?.id, sender.documentId, msg.scriptId);
  const script = await getScript(msg.scriptId);
  const rejection = validateGMCall(script, {
    scriptId: msg.scriptId, method: msg.method, frameUrl, injectedIntoDocument: injectedWorld === world,
  });
  if (rejection || !script) throw new Error(rejection ?? NOT_INJECTED_ERROR);

  return handleGMCall(msg.method, msg.args, {
    scriptId: script.id,
    connects: script.connects ?? [],
    pageUrl: frameUrl,
  });
}
