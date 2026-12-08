import { describe, expect, test } from 'bun:test';
import { parseMetadata, serializeMetadata, withConnects } from '../src/shared/metadata-parser';
import type { IUserScript } from '../src/shared/types';

const HEADER = `// ==UserScript==
// @name         Demo
// @match        https://example.com/*
// @grant        GM_xmlhttpRequest
// @connect      api.example.com
// @connect      localhost
// ==/UserScript==`;

describe('@connect metadata', () => {
  test('parses every @connect line', () => {
    expect(parseMetadata(HEADER).connects).toEqual(['api.example.com', 'localhost']);
  });

  test('defaults to no @connect entries', () => {
    expect(parseMetadata('// ==UserScript==\n// @name X\n// ==/UserScript==').connects).toEqual([]);
  });

  test('round-trips through serializeMetadata', () => {
    const meta = parseMetadata(HEADER);
    expect(parseMetadata(serializeMetadata(meta))).toEqual(meta);
  });
});

describe('withConnects', () => {
  const stored = {
    id: 'script_1', name: 'Demo', description: '', version: '1.0.0', author: '', enabled: true,
    code: HEADER, matchPatterns: [], excludePatterns: [], grants: ['GM_xmlhttpRequest'],
    runAt: 'document-idle', lastError: null, createdAt: 0, updatedAt: 0,
  } satisfies IUserScript;

  test('backfills connects from the header of a script stored before @connect support', () => {
    expect(withConnects(stored).connects).toEqual(['api.example.com', 'localhost']);
  });

  test('keeps an existing connects list, even an empty one', () => {
    expect(withConnects({ ...stored, connects: [] }).connects).toEqual([]);
    expect(withConnects({ ...stored, connects: ['other.com'] }).connects).toEqual(['other.com']);
  });
});
