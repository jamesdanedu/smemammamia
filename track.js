/* Visitor counts for the admin Visitors tab — see api/track.js.
   One small request per page. No cookies, nothing stored in the browser.
   Skipped for browsers that ask not to be tracked (Global Privacy Control or
   Do Not Track) and for automated browsers. */
(function () {
    'use strict';
    try {
        if (navigator.webdriver) return;
        if (navigator.globalPrivacyControl || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
        if (document.visibilityState === 'prerender') return;

        var q = new URLSearchParams(location.search);
        var body = JSON.stringify({
            path: location.pathname,
            referrer: document.referrer || '',
            utm_source: q.get('utm_source'),
            utm_medium: q.get('utm_medium'),
            utm_campaign: q.get('utm_campaign')
        });

        if (navigator.sendBeacon && navigator.sendBeacon('/api/track', body)) return;
        fetch('/api/track', { method: 'POST', body: body, keepalive: true }).catch(function () {});
    } catch (e) { /* counting must never break a page */ }
})();
