// ==UserScript==
// @name         GitHub PR default sort
// @description  Open repo pull request lists sorted by recently updated unless a sort is already chosen
// @version      1.1.0
// @match        https://github.com/*
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';

  const DEFAULT_SORT = 'sort:updated-desc';
  const DEFAULT_QUERY = 'is:pr is:open';
  const PULLS_PATH = /^\/[^/]+\/[^/]+\/pulls\/?$/;
  const HAS_SORT = /(^|\s)sort:/;

  const pullsListPath = (href) => {
    try {
      const url = new URL(href, location.origin);
      if (url.origin !== location.origin || !PULLS_PATH.test(url.pathname)) return null;
      return url.pathname.replace(/\/$/, '');
    } catch {
      return null;
    }
  };

  // Changing sort/filters within the list must not be overridden, e.g. picking
  // "Newest" drops the sort: qualifier because it is GitHub's own default.
  const isSameList = (from, to) => {
    const fromPath = pullsListPath(from);
    return fromPath !== null && fromPath === pullsListPath(to);
  };

  let previousUrl = document.referrer;

  const withDefaultSort = (href) => {
    const url = new URL(href, location.origin);
    if (url.origin !== location.origin || !PULLS_PATH.test(url.pathname)) return null;

    const query = url.searchParams.get('q') ?? DEFAULT_QUERY;
    if (HAS_SORT.test(query)) return null;

    url.searchParams.set('q', `${query} ${DEFAULT_SORT}`.trim());
    return url.href;
  };

  const redirectIfNeeded = () => {
    const cameFromSameList = isSameList(previousUrl, location.href);
    previousUrl = location.href;
    if (cameFromSameList) return;

    const target = withDefaultSort(location.href);
    if (target) location.replace(target);
  };

  // Rewrite links before GitHub's client-side router reads them.
  const rewriteLink = (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link || isSameList(location.href, link.href)) return;
    const target = withDefaultSort(link.href);
    if (target) link.href = target;
  };

  redirectIfNeeded();
  window.addEventListener('mousedown', rewriteLink, true);
  window.addEventListener('click', rewriteLink, true);
  document.addEventListener('turbo:load', redirectIfNeeded);
  window.navigation?.addEventListener('navigatesuccess', redirectIfNeeded);
})();
