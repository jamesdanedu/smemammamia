// Quick preview stills: node still.js <page.html> <outdir> t1 t2 ... (cta from $CTA)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const [pg, dir, ...ts] = process.argv.slice(2); const ROOT = __dirname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || '' }); fs.createReadStream(f).pipe(res); });
(async () => { await new Promise(r => server.listen(0, r));
    const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
    p.on('pageerror', e => console.error('PAGE ERROR', e)); p.on('console', m => console.log('console:', m.text()));
    await p.goto(`http://localhost:${server.address().port}/${pg}?cta=${process.env.CTA || 'sale'}`);
    await p.evaluate(() => window.ready);
    for (const t of ts) { await p.evaluate(t => window.renderFrame(t), +t);
        await p.screenshot({ path: `${dir}/${path.basename(pg, '.html')}-${t}.jpg`, type: 'jpeg', quality: 80 }); }
    await b.close(); server.close(); })();
