/* Shared helpers for the countdown reels.
   Every scene draws one frame from a time t (seconds) with no hidden state,
   so render.js can step through frames at any speed and get the same video. */

const W = 1080, H = 1920;

const SHOW = {
    dates:     '28 & 29 JANUARY 2027',
    school:    "St Mary's Secondary School, Edenderry",
    url:       'smemammamia.com',
    qrUrl:     'https://www.smemammamia.com',
};

// ?cta=sale (default) before tickets open, ?cta=now once they are on sale
const CTA = new URLSearchParams(location.search).get('cta') === 'now'
    ? { line1: 'TICKETS ON SALE NOW', line2: 'Book your seats' }
    : { line1: 'TICKETS ON SALE', line2: '11am · Tuesday 1 December' };

const PAL = {
    pink: '#e0457f', pinkSoft: '#f7a8c8', cyan: '#2f93d4', cyanSoft: '#7cc4f0',
    yellow: '#ffc93c', lime: '#a6d96a', purple: '#a77bd1', white: '#ffffff',
    ink: '#1b6ca8', inkDeep: '#14527f', cream: '#f6efe0',
};

function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const prog = (t, a, b) => clamp((t - a) / (b - a));
const easeOut = k => 1 - Math.pow(1 - k, 3);
const easeIn = k => k * k * k;
const easeInOut = k => k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
const easeOutBack = k => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };
const easeOutElastic = k => k === 0 ? 0 : k === 1 ? 1 : Math.pow(2, -10 * k) * Math.sin((k * 10 - 0.75) * (2 * Math.PI) / 3) + 1;

function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

async function loadFonts() {
    const f1 = new FontFace('Fraunces', 'url(fonts/fraunces.woff2)', { weight: '100 900' });
    const f2 = new FontFace('Karla', 'url(fonts/karla.woff2)', { weight: '200 800' });
    await Promise.all([f1.load(), f2.load()]);
    document.fonts.add(f1); document.fonts.add(f2);
}

function setupCanvas() {
    const c = document.getElementById('c');
    c.width = W; c.height = H;
    return c.getContext('2d');
}

/* Text with letter-spacing, centred. */
function text(ctx, str, x, y, { font, fill = '#fff', spacing = 0, align = 'center', alpha = 1 } = {}) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.font = font;
    ctx.letterSpacing = spacing + 'px';
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = fill;
    // letter-spacing adds trailing space after the last glyph; nudge to keep centred
    ctx.fillText(str, align === 'center' ? x + spacing / 2 : x, y);
    ctx.restore();
}

/* Sample the opaque pixels of some drawing into a point list. */
function samplePoints(w, h, draw, step, seed) {
    const oc = document.createElement('canvas'); oc.width = w; oc.height = h;
    const o = oc.getContext('2d'); draw(o);
    const d = o.getImageData(0, 0, w, h).data;
    const pts = []; const r = mulberry32(seed);
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
        const jx = x + (r() - 0.5) * step * 0.5, jy = y + (r() - 0.5) * step * 0.5;
        const i = (Math.round(clamp(jy, 0, h - 1)) * w + Math.round(clamp(jx, 0, w - 1))) * 4;
        if (d[i + 3] > 140) pts.push({ x: jx, y: jy, r: r(), r2: r(), r3: r() });
    }
    return pts;
}

/* The show wordmark, stacked for a tall frame. */
function drawWordmark(ctx, cx, cy, scale, { fill, glow = null, musical = PAL.pink, sub = true } = {}) {
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(scale, scale);
    const g = fill || (() => {
        const gr = ctx.createLinearGradient(0, -260, 0, 160);
        gr.addColorStop(0, '#ffe08a'); gr.addColorStop(0.5, '#ffb3cf'); gr.addColorStop(1, '#e0457f');
        return gr;
    })();
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 40; }
    text(ctx, 'MAMMA', 0, -40, { font: '900 250px Fraunces', fill: g, spacing: -4 });
    text(ctx, 'MIA!', 0, 190, { font: '900 250px Fraunces', fill: g, spacing: -4 });
    ctx.shadowBlur = 0;
    if (sub) text(ctx, 'THE MUSICAL', 0, 280, { font: '600 54px Fraunces', fill: musical, spacing: 18 });
    ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}
