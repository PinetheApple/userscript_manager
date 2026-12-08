import { storage } from '../shared/browser-api';
import { STORAGE_KEYS } from '../shared/constants';
import type { TInjectionWorld } from '../shared/types';
import { findInjectionWorld, forgetTab, recordInjection, type TInjectionState } from './injection-state';

// Mirrored to storage.session so the record survives service-worker restarts.
let state: TInjectionState = {};
let loaded: Promise<void> | null = null;

function ensureLoaded(): Promise<void> {
  loaded ??= storage.session.get(STORAGE_KEYS.INJECTED_SCRIPTS).then(result => {
    state = (result[STORAGE_KEYS.INJECTED_SCRIPTS] as TInjectionState | undefined) ?? {};
  });
  return loaded;
}

function persist(): Promise<void> {
  return storage.session.set({ [STORAGE_KEYS.INJECTED_SCRIPTS]: state });
}

export async function trackInjection(
  tabId: number,
  documentId: string,
  scriptId: string,
  world: TInjectionWorld
): Promise<void> {
  await ensureLoaded();
  state = recordInjection(state, tabId, documentId, scriptId, world);
  await persist();
}

export async function getInjectionWorld(
  tabId: number | undefined,
  documentId: string | undefined,
  scriptId: string
): Promise<TInjectionWorld | undefined> {
  await ensureLoaded();
  return findInjectionWorld(state, tabId, documentId, scriptId);
}

export async function forgetTabInjections(tabId: number): Promise<void> {
  await ensureLoaded();
  state = forgetTab(state, tabId);
  await persist();
}
