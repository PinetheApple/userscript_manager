import { userScripts } from '../shared/browser-api';
import { getAllScripts } from './script-registry';

/**
 * Each script runs in its own USER_SCRIPT world (worldId = script id). Chromium only
 * exposes messaging in a world configured for it and caps configured worlds per extension.
 */

const configured = new Map<string, Promise<void>>();

/** Memoized per worker lifetime; a failed attempt is retried on the next injection. */
export function ensureWorldMessaging(worldId: string): Promise<void> {
  let pending = configured.get(worldId);
  if (!pending) {
    pending = configureWorldMessaging(worldId).catch(err => {
      configured.delete(worldId);
      throw err;
    });
    configured.set(worldId, pending);
  }
  return pending;
}

// Chrome checks the world cap before seeing that nothing changes, so skip worlds already set up.
async function configureWorldMessaging(worldId: string): Promise<void> {
  const worlds = await userScripts.getWorldConfigurations();
  if (worlds.some(world => world.worldId === worldId && world.messaging)) return;
  try {
    await userScripts.configureWorld({ worldId, messaging: true });
  } catch (err) {
    if (await pruneStaleWorlds(worlds) === 0) throw err;
    await userScripts.configureWorld({ worldId, messaging: true });
  }
}

/** Frees the configuration of worlds whose script no longer exists; returns how many. */
async function pruneStaleWorlds(worlds: Array<{ worldId?: string }>): Promise<number> {
  const liveIds = new Set((await getAllScripts()).map(script => script.id));
  const stale = worlds
    .map(world => world.worldId)
    .filter((id): id is string => Boolean(id) && !liveIds.has(id as string));
  await Promise.all(stale.map(id => userScripts.resetWorldConfiguration(id)));
  return stale.length;
}
