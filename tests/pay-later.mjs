// Offline tests for pay-later bookings: the real API handlers, with Supabase,
// SumUp and Resend faked out. No keys, network or database needed.
//
//     node tests/pay-later.mjs

Object.assign(process.env, {
    SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'k', ADMIN_PASSWORD: 'pw',
    SUMUP_API_KEY: 's', SUMUP_MERCHANT_CODE: 'M', RESEND_API_KEY: 'r',
    EMAIL_FROM: 'Box Office <box@example.com>', SITE_URL: 'https://site.test'
});
delete process.env.BREVO_API_KEY;
console.log = (log => (...a) => { if (/^( {2}(ok|FAIL)|\d+ passed)/.test(a[0])) log(...a); })(console.log);
console.error = () => {};

/* ---- fakes ---- */
const NIGHT = '2099-01-28';
let bookings, checkouts, mails, emailLog, nextId, sumupDown = false, beforeStore = null;
const reset = () => { bookings = []; checkouts = {}; mails = []; emailLog = []; nextId = 1; sumupDown = false; beforeStore = null; };

const match = (row, params) => [...params].every(([k, v]) => {
    if (['select', 'order', 'limit', 'offset'].includes(k)) return true;
    const [, op, arg] = /^(not\.is|eq|is|lt|gt|in|or)\.?(.*)$/.exec(v) || [];
    if (op === 'eq') return String(row[k]) === arg;
    if (op === 'is') return row[k] == null;
    if (op === 'not.is') return row[k] != null;
    if (op === 'lt') return row[k] < arg;
    if (op === 'gt') return row[k] > arg;
    throw new Error('fake database: ' + k + '=' + v);
});
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input), method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null;
    if (url.host === 'api.resend.com') { mails.push(body); return reply({ id: 'mail' }); }
    if (url.host === 'api.sumup.com') {
        if (sumupDown) return reply({}, 500);
        const id = url.pathname.split('/checkouts/')[1];
        if (method === 'POST') {
            if (Object.values(checkouts).some(c => c.checkout_reference === body.checkout_reference)) return reply({ error_code: 'DUPLICATED_CHECKOUT' }, 409);
            const c = { ...body, id: 'co' + nextId++, status: 'PENDING' };
            c.hosted_checkout_url = 'https://pay.sumup.test/' + c.id;
            checkouts[c.id] = c;
            return reply(c, 201);
        }
        if (!id) return reply(Object.values(checkouts).filter(c => c.checkout_reference === url.searchParams.get('checkout_reference')));
        const c = checkouts[id];
        if (!c) return reply({}, 404);
        if (method === 'DELETE') { if (c.status !== 'PENDING') return reply({}, 409); c.status = 'EXPIRED'; }
        return reply(c);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    const find = ref => bookings.find(b => b.booking_reference === ref);
    if (table === 'rpc/create_hold') {
        const b = {
            id: 'b' + nextId++, booking_reference: body.p_reference, performance_date: body.p_date, quantity: body.p_seats.length,
            amount: body.p_amount, customer_name: body.p_name, customer_email: body.p_email, status: body.p_confirm ? 'confirmed' : 'held',
            held_until: body.p_confirm ? null : new Date(Date.now() + body.p_hold_minutes * 60000).toISOString(),
            payment_status: body.p_payment_status, payment_method: body.p_payment_method, sumup_checkout_id: null, confirmation_sent_at: null,
            booking_seats: body.p_seats.map(seat_id => ({ seat_id })), booking_students: [], created_at: new Date().toISOString()
        };
        bookings.push(b);
        return reply(b);
    }
    if (table === 'rpc/confirm_paid_booking') return reply(Object.assign(find(body.p_reference), { status: 'confirmed', payment_status: 'paid', payment_method: 'sumup', held_until: null }));
    if (table === 'rpc/claim_confirmation_email') return reply(find(body.p_reference));
    if (table === 'rpc/record_email_result') { find(body.p_reference).confirmation_sent_at = 'now'; return reply(null); }
    if (table === 'rpc/release_booking_seats') return reply(0);
    if (table === 'email_log') { emailLog.push(...body); return reply(body); }
    if (table === 'bookings') {
        if (method === 'PATCH' && beforeStore) { beforeStore(); beforeStore = null; }
        const rows = bookings.filter(b => match(b, url.searchParams));
        if (method === 'PATCH') rows.forEach(b => Object.assign(b, body));
        return reply(rows);
    }
    return reply([]);
};

const handlers = {};
for (const n of ['admin', 'pay-booking', 'verify-payment']) handlers[n] = (await import(`../api/${n}.js`)).default;
const { runReconcile } = await import('../api/reconcile.js');

const call = (name, body) => new Promise(resolve => {
    const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, ...d }); }, end() { resolve({}); } };
    handlers[name]({ method: 'POST', headers: { host: 'site.test' }, body }, res);
});
const admin = (action, extra) => call('admin', { password: 'pw', action, ...extra });
const book = (payment = 'pay_later', extra = {}) => admin('staff-booking', {
    performanceDate: NIGHT, seats: ['J1', 'J2'], customerName: 'Test Person', customerEmail: 'test@example.com', payment, ...extra
});

let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name); } };

/* ---- booking and paying online ---- */
reset();
let r = await book();
let b = bookings[0], ref = b.booking_reference;
check('pay later keeps the seats until the night', r.payLater && b.status === 'held' && b.held_until.startsWith(NIGHT));
check('and emails the payment link, not tickets', mails.length === 1 && mails[0].text.includes(`https://site.test/pay.html?ref=${ref}`) && !b.confirmation_sent_at);
check('the link is logged', emailLog[0]?.kind === 'payment-request');

r = await call('pay-booking', { bookingRef: ref });
check('pay page shows what is owed', r.state === 'open' && r.booking.amount === 30 && !Object.keys(checkouts).length);
r = await call('pay-booking', { bookingRef: ref, start: true });
const first = b.sumup_checkout_id;
check('paying opens a SumUp checkout for the full amount', r.checkoutUrl.endsWith(first) && checkouts[first].amount === 30);
await call('pay-booking', { bookingRef: ref, start: true });
const second = b.sumup_checkout_id;
check('using the link again closes the old checkout first', second !== first && checkouts[first].status === 'EXPIRED' && checkouts[second].status === 'PENDING');

r = await call('verify-payment', { bookingRef: ref });
check('not paid yet: success page is told to offer payment', r.paid === false && r.payLater === true && !r.booking.tickets.length);

b.created_at = new Date(Date.now() - 5 * 86400000).toISOString();
await runReconcile('https://site.test');
check('the reconciler does not expire it', b.status === 'held');

checkouts[second].status = 'PAID';
r = await call('pay-booking', { bookingRef: ref, start: true });
check('already paid: no second checkout', r.state === 'confirmed' && Object.keys(checkouts).length === 2);
r = await admin('cancel', { bookingRef: ref });
check('staff cannot cancel it once it is paid online', r.code === 409 && b.status === 'held');
r = await admin('mark-paid', { bookingRef: ref, payment: 'cash' });
check('or take cash as well', r.code === 409 && b.status === 'held');
await runReconcile('https://site.test');
check('the reconciler confirms it and sends the tickets', b.status === 'confirmed' && b.payment_method === 'sumup' && b.confirmation_sent_at && mails.length === 2);

/* ---- verify confirms it too ---- */
reset(); await book(); b = bookings[0]; ref = b.booking_reference;
await call('pay-booking', { bookingRef: ref, start: true });
checkouts[b.sumup_checkout_id].status = 'PAID';
r = await call('verify-payment', { bookingRef: ref });
check('the success page confirms a payment', r.paid && b.status === 'confirmed' && r.booking.tickets.length === 2);

/* ---- when things go wrong ---- */
reset(); await book(); b = bookings[0]; ref = b.booking_reference;
await call('pay-booking', { bookingRef: ref, start: true });
sumupDown = true;
r = await call('pay-booking', { bookingRef: ref, start: true });
check('SumUp down: an error, and the seats stay kept', r.code === 502 && b.status === 'held');
r = await admin('mark-paid', { bookingRef: ref, payment: 'cash' });
check('SumUp down: cash is not recorded over a live checkout', r.code === 409 && b.status === 'held');
sumupDown = false;
beforeStore = () => { b.sumup_checkout_id = 'other'; };
r = await call('pay-booking', { bookingRef: ref, start: true });
check('two tabs at once: the loser\'s checkout is closed', r.code === 409 && Object.values(checkouts).every(c => c.status === 'EXPIRED'));

/* ---- paid at the office ---- */
reset(); await book(); b = bookings[0]; ref = b.booking_reference;
await call('pay-booking', { bookingRef: ref, start: true });
r = await admin('mark-paid', { bookingRef: ref, payment: 'card_door' });
check('paid at the office: confirmed, tickets sent, checkout closed',
    b.status === 'confirmed' && b.payment_status === 'paid' && b.payment_method === 'card_door' && r.email.sent && checkouts[b.sumup_checkout_id].status === 'EXPIRED');

/* ---- recorded as paid, but was not ---- */
for (const how of ['cash', 'comp']) {
    reset(); await book(how); b = bookings[0]; ref = b.booking_reference; mails = [];
    r = await admin('mark-unpaid', { bookingRef: ref });
    check(`${how} marked not paid: owes the full price, nothing emailed`, b.status === 'held' && b.payment_method === 'pay_later' && b.amount === 30 && !b.confirmation_sent_at && !mails.length);
    r = await admin('payment-link', { bookingRef: ref });
    check('  and can be sent the link', r.ok && mails.length === 1);
}
b.status = 'confirmed'; b.payment_method = 'sumup';
r = await admin('mark-unpaid', { bookingRef: ref });
check('a booking paid online cannot be marked not paid', r.code === 409);

/* ---- everything else is unchanged ---- */
reset(); r = await book('card_online'); b = bookings[0];
check('online staff payments still use the booking reference', r.pending && checkouts[b.sumup_checkout_id].checkout_reference === b.booking_reference && b.payment_method === 'sumup');
r = await call('pay-booking', { bookingRef: b.booking_reference, start: true });
check('and cannot be paid through the pay-later link', r.state === 'closed');
checkouts[b.sumup_checkout_id].status = 'PAID';
r = await call('verify-payment', { bookingRef: b.booking_reference });
check('and are still found and confirmed', r.paid && b.status === 'confirmed');
reset(); sumupDown = true; r = await book('card_online');
check('a checkout that fails to open still gives the seats back', r.code === 502 && bookings[0].status === 'cancelled');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
