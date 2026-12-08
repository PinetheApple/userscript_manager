/**
 * @connect enforcement for GM_xmlhttpRequest (Tampermonkey convention).
 * A script with no @connect entries may reach any http(s) host.
 */

const ALLOWED_REQUEST_PROTOCOLS = ['http:', 'https:'];
const CONNECT_ANY_HOST = '*';
const CONNECT_PAGE_HOST = 'self';
const WILDCARD_SUBDOMAIN_PREFIX = '*.';
const SCHEME_SEPARATOR = '://';
const IP_LIKE_PATTERN = /^[0-9.]+$/;
const IPV6_SEPARATOR = ':';
const HOSTNAME_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const URL_PROBE_PREFIX = 'http://';

function stripIpv6Brackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function hostnameOf(url: string): string | undefined {
  try {
    return stripIpv6Brackets(new URL(url).hostname);
  } catch {
    return undefined;
  }
}

// Numeric-only labels never form a real domain, so anything digits-and-dots is treated as an IP.
function isIpLike(host: string): boolean {
  return IP_LIKE_PATTERN.test(host) || host.includes(IPV6_SEPARATOR);
}

/** True only for a complete IP literal already in the canonical form URL parsing gives it. */
function isCanonicalIp(host: string): boolean {
  const isV6 = host.includes(IPV6_SEPARATOR);
  const literal = isV6 ? `[${host}]` : host;
  return hostnameOf(`${URL_PROBE_PREFIX}${literal}`) === host;
}

function isWildcardEntry(entry: string): boolean {
  return entry.trim().startsWith(WILDCARD_SUBDOMAIN_PREFIX);
}

/** Reduces an @connect value to a bare lowercase host, "*" or "self". */
export function normalizeConnectEntry(entry: string): string {
  let host = entry.trim().toLowerCase();
  if (host.includes(SCHEME_SEPARATOR)) host = hostnameOf(host) ?? host;
  if (host.startsWith(WILDCARD_SUBDOMAIN_PREFIX)) host = host.slice(WILDCARD_SUBDOMAIN_PREFIX.length);
  return stripIpv6Brackets(host);
}

/** Invalid entries never match, so a malformed @connect line fails closed. */
export function hostMatchesConnect(requestHost: string, entry: string, pageHost?: string): boolean {
  if (validateConnectEntry(entry) !== null) return false;
  const host = stripIpv6Brackets(requestHost.toLowerCase());
  const rule = normalizeConnectEntry(entry);
  if (rule === CONNECT_ANY_HOST) return true;
  if (rule === CONNECT_PAGE_HOST) return pageHost !== undefined && host === pageHost;
  if (host === rule) return true;
  return !isIpLike(rule) && !isIpLike(host) && host.endsWith(`.${rule}`);
}

function parseRequestUrl(rawUrl: unknown, pageUrl?: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    throw new Error('GM_xmlhttpRequest: "url" is required');
  }
  try {
    return new URL(rawUrl, pageUrl);
  } catch {
    throw new Error(`GM_xmlhttpRequest: invalid url "${rawUrl}"`);
  }
}

/** Resolves the request URL against the page and throws if the scheme or @connect forbids it. */
export function authorizeRequestUrl(rawUrl: unknown, connects: string[], pageUrl?: string): URL {
  const url = parseRequestUrl(rawUrl, pageUrl);
  if (!ALLOWED_REQUEST_PROTOCOLS.includes(url.protocol)) {
    throw new Error(`GM_xmlhttpRequest: "${url.protocol}" URLs are not allowed; use http or https`);
  }
  if (connects.length === 0) return url;

  const pageHost = pageUrl ? hostnameOf(pageUrl) : undefined;
  if (connects.some(entry => hostMatchesConnect(url.hostname, entry, pageHost))) return url;
  throw new Error(
    `GM_xmlhttpRequest: host "${url.hostname}" is not allowed; add "// @connect ${url.hostname}" to the script`
  );
}

/** A redirect target is never checked against @connect, so restricted scripts get no redirects. */
export function redirectPolicyFor(connects: string[]): RequestRedirect {
  return connects.length > 0 ? 'error' : 'follow';
}

/** Returns null if valid, or an error message for the Metadata panel. */
export function validateConnectEntry(entry: string): string | null {
  if (!entry.trim()) return 'Host is required';
  if (isConnectRuleValid(normalizeConnectEntry(entry), isWildcardEntry(entry))) return null;
  return `Invalid host "${entry}". Use a hostname, a full IP, "localhost", "self" or "*"`;
}

// IPs match only exactly, so a wildcard on an IP (or on "*") is meaningless and rejected.
function isConnectRuleValid(rule: string, wildcard: boolean): boolean {
  if (rule === CONNECT_ANY_HOST || rule === CONNECT_PAGE_HOST) return !wildcard;
  if (isIpLike(rule)) return !wildcard && isCanonicalIp(rule);
  return HOSTNAME_PATTERN.test(rule);
}
