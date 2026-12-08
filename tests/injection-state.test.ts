import { describe, expect, test } from 'bun:test';
import {
  MAX_TRACKED_DOCUMENTS_PER_TAB, findInjectionWorld, forgetTab, recordInjection, type TInjectionState,
} from '../src/background/injection-state';

const TAB = 7;

describe('injection state', () => {
  test('finds a script only in the tab and document it was injected into', () => {
    const state = recordInjection({}, TAB, 'doc-a', 'script_1', 'MAIN');
    expect(findInjectionWorld(state, TAB, 'doc-a', 'script_1')).toBe('MAIN');
    expect(findInjectionWorld(state, TAB, 'doc-b', 'script_1')).toBeUndefined();
    expect(findInjectionWorld(state, TAB + 1, 'doc-a', 'script_1')).toBeUndefined();
    expect(findInjectionWorld(state, TAB, 'doc-a', 'script_2')).toBeUndefined();
  });

  test('requires a tab and a document id', () => {
    const state = recordInjection({}, TAB, 'doc-a', 'script_1', 'MAIN');
    expect(findInjectionWorld(state, undefined, 'doc-a', 'script_1')).toBeUndefined();
    expect(findInjectionWorld(state, TAB, undefined, 'script_1')).toBeUndefined();
  });

  test('ignores inherited object keys used as script ids', () => {
    const state = recordInjection({}, TAB, 'doc-a', 'script_1', 'MAIN');
    expect(findInjectionWorld(state, TAB, 'doc-a', 'constructor')).toBeUndefined();
    expect(findInjectionWorld(state, TAB, 'doc-a', '__proto__')).toBeUndefined();
  });

  test('keeps only the most recent documents per tab', () => {
    let state: TInjectionState = {};
    for (let i = 0; i <= MAX_TRACKED_DOCUMENTS_PER_TAB; i++) {
      state = recordInjection(state, TAB, `doc-${i}`, 'script_1', 'MAIN');
    }
    expect(findInjectionWorld(state, TAB, 'doc-0', 'script_1')).toBeUndefined();
    expect(findInjectionWorld(state, TAB, `doc-${MAX_TRACKED_DOCUMENTS_PER_TAB}`, 'script_1')).toBe('MAIN');
  });

  test('forgets everything for a closed tab', () => {
    const state = forgetTab(recordInjection({}, TAB, 'doc-a', 'script_1', 'USER_SCRIPT'), TAB);
    expect(findInjectionWorld(state, TAB, 'doc-a', 'script_1')).toBeUndefined();
  });
});
