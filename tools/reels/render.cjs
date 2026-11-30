// Render a reel page to MP4: node render.js <page.html> <out.mp4> [cta] [audio.wav] [fromSec toSec]
// Frames are drawn by the page's renderFrame(t) and piped straight into ffmpeg.
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');

const [page_, out, cta = 'sale', audio, from, to] = process.argv.slice(2);
const FPS = 30, ROOT = __dirname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };

const server = http.createServer((req, res) => {
    const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
});

(async () => {
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => { console.error('PAGE ERROR', e); process.exit(1); });
    await page.goto(`http://localhost:${port}/${page_}?cta=${cta}`);
    await page.evaluate(() => window.ready);
    const dur = await page.evaluate(() => window.DURATION);
    const sfx = await page.evaluate(() => window.SFX || null);
    if (sfx) fs.writeFileSync(out.replace(/\.mp4$/, '.sfx.json'), JSON.stringify(sfx));

    const f0 = Math.round((from ? +from : 0) * FPS), f1 = Math.round((to ? +to : dur) * FPS);
    const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-'];
    if (audio) args.push('-ss', String(f0 / FPS), '-i', audio, '-c:a', 'aac', '-b:a', '192k', '-shortest');
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);
    const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });

    const t0 = Date.now();
    for (let f = f0; f < f1; f++) {
        await page.evaluate(t => window.renderFrame(t), f / FPS);
        const buf = await page.screenshot({ type: 'jpeg', quality: 93 });
        if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
        if (f % 60 === 0) process.stdout.write(`\r${out}: ${f}/${f1} frames`);
    }
    ff.stdin.end();
    await new Promise(r => ff.on('close', r));
    console.log(`\r${out}: ${f1 - f0} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    await browser.close(); server.close();
})();
