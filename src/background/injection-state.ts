import type { TInjectionWorld } from '../shared/types';

/**
 * Pure bookkeeping of which scripts the service worker injected into which
 * document, keyed by tabId. A few documents per tab are kept so pages
 * restored from the back/forward cache keep working.
 */

export const MAX_TRACKED_DOCUMENTS_PER_TAB = 3;

export interface IDocumentInjections {
  documentId: string;
  scripts: Record<string, TInjectionWorld>;
}

export type TInjectionState = Record<string, IDocumentInjections[]>;

export function recordInjection(
  state: TInjectionState,
  tabId: number,
  documentId: string,
  scriptId: string,
  world: TInjectionWorld
): TInjectionState {
  const documents = state[tabId] ?? [];
  const current = documents.find(doc => doc.documentId === documentId);
  const updated: IDocumentInjections = {
    documentId,
    scripts: { ...current?.scripts, [scriptId]: world },
  };
  const others = documents.filter(doc => doc.documentId !== documentId);
  return { ...state, [tabId]: [updated, ...others].slice(0, MAX_TRACKED_DOCUMENTS_PER_TAB) };
}

export function findInjectionWorld(
  state: TInjectionState,
  tabId: number | undefined,
  documentId: string | undefined,
  scriptId: string
): TInjectionWorld | undefined {
  if (tabId == null || !documentId) return undefined;
  const doc = state[tabId]?.find(entry => entry.documentId === documentId);
  if (!doc || !Object.hasOwn(doc.scripts, scriptId)) return undefined;
  return doc.scripts[scriptId];
}

export function forgetTab(state: TInjectionState, tabId: number): TInjectionState {
  const { [tabId]: _removed, ...rest } = state;
  return rest;
}
