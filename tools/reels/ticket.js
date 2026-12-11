/* The paper ticket shared by the reels: a crest side and a show side, each a
   main part plus a tear-off stub. Needs common.js, and the page must set the
   globals ctx and crest, then call makeTickets() once the fonts are loaded. */
const tk = {};
function makeTickets() {
    tk.crest = makePiece(TMAIN, 'crest', false); tk.crestStub = makePiece(TW - TMAIN, 'crest', true);
    tk.show = makePiece(TMAIN, 'show', false); tk.showStub = makePiece(TW - TMAIN, 'show', true);
}

const TW = 940, TH = 450, TMAIN = 700;      // stub is the last 240 px
function paper(o, w, h, base) {
    o.fillStyle = base; o.fillRect(0, 0, w, h);
    const r = mulberry32(w + h);
    for (let i = 0; i < 2500; i++) { o.fillStyle = `rgba(120,90,40,${r() * 0.05})`; o.fillRect(r() * w, r() * h, 2, 2); }
}
function makePiece(w, side, isStub) {
    const c = document.createElement('canvas'); c.width = w; c.height = TH;
    const o = c.getContext('2d');
    o.save(); roundRect(o, 0, 0, w, TH, 26); o.clip();
    paper(o, w, TH, PAL.cream);
    o.strokeStyle = PAL.ink; o.lineWidth = 4; o.setLineDash([]);
    roundRect(o, 16, 16, w - 32, TH - 32, 16); o.stroke();
    o.lineWidth = 1.5; roundRect(o, 26, 26, w - 52, TH - 52, 12); o.stroke();
    const T = (s, x, y, f, col, sp = 0, al = 'center') => { o.font = f; o.fillStyle = col; o.letterSpacing = sp + 'px'; o.textAlign = al; o.fillText(s, x + (al === 'center' ? sp / 2 : 0), y); };
    if (!isStub && side === 'crest') {
        const ch = 250, cw = ch * crest.width / crest.height;
        o.drawImage(crest, 56, (TH - ch) / 2, cw, ch);
        const x1 = 56 + cw + 24, x2 = TMAIN - 44, tx = (x1 + x2) / 2, mw = x2 - x1;
        const F = (s, y, wt, px, fam, col, sp = 0) => {       // shrink to fit the column
            o.font = `${wt} ${px}px ${fam}`; o.letterSpacing = sp + 'px';
            const k = Math.min(1, mw / o.measureText(s).width);
            T(s, tx, y, `${wt} ${Math.floor(px * k)}px ${fam}`, col, sp * k);
        };
        F("ST MARY'S", 140, 800, 34, 'Karla', PAL.ink, 5);
        F('SECONDARY SCHOOL', 180, 800, 26, 'Karla', PAL.ink, 3);
        F('EDENDERRY', 258, 900, 64, 'Fraunces', PAL.inkDeep);
        F('proudly presents', 314, 400, 34, 'Fraunces', PAL.pink);
        F('Nº 2027 · 000001', 372, 700, 20, 'Karla', '#8a7b5e', 4);
    } else if (!isStub) {
        const g = o.createLinearGradient(0, 90, 0, 250);
        g.addColorStop(0, PAL.cyan); g.addColorStop(0.5, PAL.ink); g.addColorStop(1, PAL.inkDeep);
        o.font = '900 120px Fraunces';
        const s = Math.min(1, (TMAIN - 90) / o.measureText('MAMMA MIA!').width);
        o.save(); o.translate(TMAIN / 2, 205); o.scale(s, s);
        T('MAMMA MIA!', 0, 0, '900 120px Fraunces', g, -1); o.restore();
        T('THE MUSICAL', TMAIN / 2, 265, '600 30px Fraunces', PAL.pink, 12);
        o.fillStyle = '#cbdae3'; o.fillRect(TMAIN / 2 - 200, 292, 400, 3);
        T(SHOW.dates, TMAIN / 2, 345, '800 34px Karla', PAL.inkDeep, 3);
        T("St Mary's Secondary School, Edenderry", TMAIN / 2, 390, '600 24px Karla', '#5a6d7a', 1);
    } else {
        o.save(); o.translate(w / 2 + 8, TH / 2); o.rotate(-Math.PI / 2);
        T('ADMIT ONE', 0, -38, '800 40px Karla', side === 'crest' ? PAL.ink : PAL.pink, 8);
        T(side === 'crest' ? 'ST MARY’S · EDENDERRY' : '28 & 29 JAN 2027', 0, 6, '700 22px Karla', '#5a6d7a', 4);
        T('Nº 000001', 0, 46, '700 20px Karla', '#8a7b5e', 4);
        o.restore();
    }
    o.restore();
    // half-moon notches and the perforation on the joining edge
    o.globalCompositeOperation = 'destination-out';
    const ex = isStub ? 0 : w;
    o.beginPath(); o.arc(ex, 0, 24, 0, Math.PI * 2); o.arc(ex, TH, 24, 0, Math.PI * 2); o.fill();
    o.globalCompositeOperation = 'source-over';
    o.fillStyle = 'rgba(90,70,40,0.55)';
    for (let y = 34; y < TH - 30; y += 18) o.fillRect(isStub ? 0 : w - 3, y, 3, 9);
    return c;
}
function drawTicket(cx, cy, rot, scale, sx, side, tear) {
    // sx: horizontal squash for the card flip; tear: 0..1 stub falling away
    const m = tk[side], s = tk[side + 'Stub'];
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot); ctx.scale(scale * sx, scale);
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
    const left = -TW / 2;
    ctx.drawImage(m, left - Math.max(0, tear) * 40, -TH / 2);
    if (tear < 1) {
        ctx.save();
        const fall = Math.max(0, tear);
        ctx.translate(left + TMAIN + fall * 160, -TH / 2 + 1400 * fall * fall);
        ctx.rotate(fall * 1.1);
        ctx.globalAlpha = 1 - easeIn(fall);
        ctx.drawImage(s, 0, 0);
        ctx.restore();
    }
    ctx.restore();
}
