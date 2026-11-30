// POST /api/track  { path, referrer, utm_source, utm_medium, utm_campaign }
//
// One row in page_views per page a person opens, sent by track.js. Read back
// on the admin Visitors tab (schema-analytics.sql).
//
// Nothing here identifies anyone. No cookie is set and the IP address is not
// stored: `visitor` is an HMAC of today's date (Irish time), the IP address and
// the browser string, keyed with a server secret. It is the same all day for
// one person, so they count once a day, and different tomorrow, so nobody
// can be followed across days.
//
// Always answers 204, even when it records nothing, so a page never waits on it.

import crypto from 'node:crypto';
import { readBody, sbInsert, supabaseConfigured } from './_supabase.js';

/* The public pages. Anything else (admin, the door scanner, made-up paths)
   is not recorded. */
export const TRACKED_PAGES = new Set([
    '/index.html', '/about.html', '/booking.html', '/cast.html', '/contact.html',
    '/games.html', '/photos.html', '/quiz.html', '/seating.html', '/success.html',
    '/wall.html'
]);

const BOT_RE = /bot|crawl|spider|slurp|preview|fetch|monitor|lighthouse|headless|phantom|python|curl|wget|httpclient|facebookexternalhit|whatsapp|embedly|pingdom|uptime/i;

const clip = (v, n) => {
    const s = String(v ?? '').trim().slice(0, n);
    return s || null;
};

export function cleanPath(v) {
    let p = String(v || '').split(/[?#]/)[0].toLowerCase();
    if (p === '/' || p === '') p = '/index.html';
    if (!p.endsWith('.html')) p += '.html';
    return TRACKED_PAGES.has(p) ? p : null;
}

/** The site that sent the visitor, or null for a direct visit or our own pages. */
export function referrerHost(referrer, ownHost) {
    try {
        const host = new URL(String(referrer || '')).hostname.toLowerCase().replace(/^www\./, '');
        if (!host) return null;
        const own = String(ownHost || '').toLowerCase().split(':')[0].replace(/^www\./, '');
        if (own && host === own) return null;
        // Facebook and Instagram send people through l.facebook.com, lm.facebook.com, m.facebook.com…
        if (/(^|\.)facebook\.com$/.test(host)) return 'facebook.com';
        if (/(^|\.)instagram\.com$/.test(host)) return 'instagram.com';
        if (/^(t\.co|x\.com|twitter\.com)$/.test(host)) return 'x.com';
        if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google';
        return host.slice(0, 100);
    } catch {
        return null;
    }
}

export function deviceOf(ua) {
    const s = String(ua || '');
    if (/ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(s)) return 'tablet';
    if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(s)) return 'mobile';
    return 'desktop';
}

function dublinDate(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(now);
}

export function visitorId(ip, ua, secret, now = new Date()) {
    return crypto.createHmac('sha256', secret)
        .update(`${dublinDate(now)}|${ip}|${ua}`)
        .digest('hex')
        .slice(0, 20);
}

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(204).end();

    try {
        // Previews and local runs share the database; only the live site counts.
        if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return res.status(204).end();
        if (!supabaseConfigured()) return res.status(204).end();

        const ua = String(req.headers['user-agent'] || '');
        if (!ua || BOT_RE.test(ua)) return res.status(204).end();

        const body = readBody(req);
        const path = cleanPath(body.path);
        if (!path) return res.status(204).end();

        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '')
            .split(',')[0].trim();
        const secret = process.env.ANALYTICS_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;

        await sbInsert('page_views', [{
            path,
            referrer_host: referrerHost(body.referrer, req.headers.host),
            utm_source:   clip(body.utm_source, 60)?.toLowerCase() ?? null,
            utm_medium:   clip(body.utm_medium, 60)?.toLowerCase() ?? null,
            utm_campaign: clip(body.utm_campaign, 80)?.toLowerCase() ?? null,
            device: deviceOf(ua),
            visitor: visitorId(ip, ua, secret)
        }]);
    } catch (err) {
        // A missing table (schema-analytics.sql not run yet) lands here too.
        console.error('track:', err.message);
    }
    return res.status(204).end();
}
