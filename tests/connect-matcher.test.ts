import { describe, expect, test } from 'bun:test';
import {
  authorizeRequestUrl, hostMatchesConnect, normalizeConnectEntry, redirectPolicyFor, validateConnectEntry,
} from '../src/shared/connect-matcher';

const PAGE = 'https://app.example.com/dashboard';

describe('hostMatchesConnect', () => {
  test('matches the exact host and its subdomains only', () => {
    expect(hostMatchesConnect('example.com', 'example.com')).toBe(true);
    expect(hostMatchesConnect('api.example.com', 'example.com')).toBe(true);
    expect(hostMatchesConnect('badexample.com', 'example.com')).toBe(false);
    expect(hostMatchesConnect('example.com.evil.net', 'example.com')).toBe(false);
  });

  test('supports localhost, IPv4 and IPv6 without subdomain matching on IPs', () => {
    expect(hostMatchesConnect('localhost', 'localhost')).toBe(true);
    expect(hostMatchesConnect('127.0.0.1', '127.0.0.1')).toBe(true);
    expect(hostMatchesConnect('[::1]', '::1')).toBe(true);
    expect(hostMatchesConnect('[::1]', '[::1]')).toBe(true);
    expect(hostMatchesConnect('10.127.0.0.1', '127.0.0.1')).toBe(false);
  });

  test('IP rules and IP hosts match only exactly, never as a suffix', () => {
    expect(hostMatchesConnect('10.0.0.1', '0.0.1')).toBe(false);
    expect(hostMatchesConnect('10.0.0.1', '0.1')).toBe(false);
    expect(hostMatchesConnect('192.168.1.1', '168.1.1')).toBe(false);
    expect(hostMatchesConnect('10.0.0.1', '10.0.0.1')).toBe(true);
    expect(hostMatchesConnect('1.example.com', 'example.com')).toBe(true);
  });

  test('invalid entries never match', () => {
    expect(hostMatchesConnect('anything.net', '*.*')).toBe(false);
    expect(hostMatchesConnect('10.0.0.1', '*.0.0.1')).toBe(false);
  });

  test('"*" allows any host and "self" means the page host', () => {
    expect(hostMatchesConnect('anything.net', '*')).toBe(true);
    expect(hostMatchesConnect('app.example.com', 'self', 'app.example.com')).toBe(true);
    expect(hostMatchesConnect('other.example.com', 'self', 'app.example.com')).toBe(false);
    expect(hostMatchesConnect('app.example.com', 'self')).toBe(false);
  });

  test('is case-insensitive', () => {
    expect(hostMatchesConnect('API.Example.COM', 'example.com')).toBe(true);
    expect(hostMatchesConnect('api.example.com', 'Example.COM')).toBe(true);
  });
});

describe('normalizeConnectEntry', () => {
  test('strips schemes, paths, wildcard prefixes and IPv6 brackets', () => {
    expect(normalizeConnectEntry('https://API.example.com/v1')).toBe('api.example.com');
    expect(normalizeConnectEntry('*.example.com')).toBe('example.com');
    expect(normalizeConnectEntry('[::1]')).toBe('::1');
  });
});

describe('authorizeRequestUrl', () => {
  test('allows any http(s) host when no @connect is declared', () => {
    expect(authorizeRequestUrl('http://localhost:8080/x', [], PAGE).href).toBe('http://localhost:8080/x');
    expect(authorizeRequestUrl('https://intranet.corp/', [], PAGE).hostname).toBe('intranet.corp');
  });

  test('rejects non-http(s) schemes even without @connect', () => {
    for (const url of ['file:///etc/passwd', 'chrome-extension://abc/page.html', 'data:text/plain,hi', 'ftp://x/']) {
      expect(() => authorizeRequestUrl(url, [], PAGE)).toThrow(/not allowed/);
    }
  });

  test('enforces declared @connect hosts', () => {
    const connects = ['api.example.com', 'localhost'];
    expect(authorizeRequestUrl('https://v2.api.example.com/a', connects, PAGE).hostname).toBe('v2.api.example.com');
    expect(authorizeRequestUrl('http://localhost:3000/', connects, PAGE).hostname).toBe('localhost');
    expect(() => authorizeRequestUrl('http://192.168.1.1/', connects, PAGE)).toThrow(/@connect 192.168.1.1/);
  });

  test('resolves relative URLs against the page and applies "self"', () => {
    expect(authorizeRequestUrl('/api/me', ['self'], PAGE).href).toBe('https://app.example.com/api/me');
    expect(() => authorizeRequestUrl('https://example.org/', ['self'], PAGE)).toThrow(/not allowed/);
  });

  test('rejects a missing or malformed url', () => {
    expect(() => authorizeRequestUrl(undefined, [], PAGE)).toThrow(/required/);
    expect(() => authorizeRequestUrl('http://', [], undefined)).toThrow(/invalid url/);
  });
});

describe('validateConnectEntry', () => {
  test('accepts hostnames, IPs, localhost, self and *', () => {
    for (const entry of ['example.com', '127.0.0.1', '::1', 'localhost', 'self', '*', '*.example.com']) {
      expect(validateConnectEntry(entry)).toBeNull();
    }
  });

  test('rejects wildcards on "*" or IPs and partial or out-of-range IPs', () => {
    for (const entry of ['*.*', '*.10.0.0.1', '0.0.1', '10.0', '256.1.1.1', '1.2.3.4.5', '*.self', ':::']) {
      expect(validateConnectEntry(entry)).not.toBeNull();
    }
  });

  test('rejects empty and malformed entries', () => {
    expect(validateConnectEntry('  ')).not.toBeNull();
    expect(validateConnectEntry('exa mple.com')).not.toBeNull();
    expect(validateConnectEntry('example.com/path')).not.toBeNull();
  });
});

describe('redirectPolicyFor', () => {
  test('refuses redirects when @connect restricts hosts', () => {
    expect(redirectPolicyFor(['api.example.com'])).toBe('error');
  });

  test('follows redirects for scripts without @connect', () => {
    expect(redirectPolicyFor([])).toBe('follow');
  });
});
