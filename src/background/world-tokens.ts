import { storage } from '../shared/browser-api';
import { STORAGE_KEYS } from '../shared/constants';

/**
 * One secret per script, embedded only in that script's own USER_SCRIPT world.
 * Chromium's MessageSender does not say which world sent a message, so the token is the proof.
 * Kept in storage.session, which content scripts and user scripts cannot read.
 */

type TWorldTokens = Record<string, string>;

async function readTokens(): Promise<TWorldTokens> {
  const result = await storage.session.get(STORAGE_KEYS.WORLD_TOKENS);
  return (result[STORAGE_KEYS.WORLD_TOKENS] as TWorldTokens | undefined) ?? {};
}

// Serializes read-modify-write so concurrent injections cannot drop each other's token.
let issuing: Promise<unknown> = Promise.resolve();

/** The token to embed when injecting the script; created on first use. */
export function issueWorldToken(scriptId: string): Promise<string> {
  const next = issuing.then(() => createTokenIfMissing(scriptId));
  issuing = next.catch(() => undefined);
  return next;
}

async function createTokenIfMissing(scriptId: string): Promise<string> {
  const tokens = await readTokens();
  if (Object.hasOwn(tokens, scriptId)) return tokens[scriptId];
  const token = crypto.randomUUID();
  await storage.session.set({ [STORAGE_KEYS.WORLD_TOKENS]: { ...tokens, [scriptId]: token } });
  return token;
}

/** Never creates a token: a script that was not injected has nothing to prove. */
export async function findWorldToken(scriptId: string): Promise<string | undefined> {
  const tokens = await readTokens();
  return Object.hasOwn(tokens, scriptId) ? tokens[scriptId] : undefined;
}
