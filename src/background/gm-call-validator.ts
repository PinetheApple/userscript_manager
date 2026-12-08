import { urlMatchesScript } from '../shared/url-matcher';
import type { IUserScript, TGrantType } from '../shared/types';

/** GM_ methods that run in the service worker; GM_addStyle and GM_info stay in the page. */
export const SERVICE_WORKER_GM_METHODS: readonly TGrantType[] = [
  'GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_listValues', 'GM_xmlhttpRequest',
];

export interface IGMCallCheck {
  scriptId: string;
  method: string;
  frameUrl: string | undefined;
  /** The SW injected this script into the sender's current document. */
  injectedIntoDocument: boolean;
}

function isGrantedMethod(script: IUserScript, method: string): method is TGrantType {
  const grantable = SERVICE_WORKER_GM_METHODS as readonly string[];
  return grantable.includes(method) && script.grants.includes(method as TGrantType);
}

// Injection into this document proves the URL matched; SPA route changes may move it off the pattern since.
function runsOnFrame(script: IUserScript, check: IGMCallCheck): boolean {
  if (check.injectedIntoDocument) return true;
  if (!check.frameUrl) return false;
  return urlMatchesScript(check.frameUrl, script.matchPatterns, script.excludePatterns);
}

/** Returns null when the call is allowed, otherwise the reason it is rejected. */
export function validateGMCall(script: IUserScript | null, check: IGMCallCheck): string | null {
  if (!script) return `ScriptFlow: unknown script "${check.scriptId}"`;
  if (!script.enabled) return `ScriptFlow: script "${script.name}" is disabled`;
  if (!isGrantedMethod(script, check.method)) {
    return `ScriptFlow: ${check.method} is not granted to "${script.name}"; add "// @grant ${check.method}"`;
  }
  if (!runsOnFrame(script, check)) {
    return `ScriptFlow: "${script.name}" does not match this page`;
  }
  return null;
}
