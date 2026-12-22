// Opening a SumUp hosted checkout for a booking that is already holding its
// seats. Used by the public booking page (/api/create-checkout) and by staff
// taking a card payment online from admin Add booking — one way of doing it,
// so both are paid, verified and rescued exactly alike.
//
// The booking reference is the SumUp checkout_reference: verify-payment and
// the reconciler look the payment up by it.

import { sbUpdate, sbRpc } from './_supabase.js';
import { ticketWords } from './_show.js';

/**
 * Returns { ok: true, checkoutId, checkoutUrl } or { ok: false, status, error }.
 *
 * On failure the hold is cancelled and its seats go straight back on sale —
 * nobody can pay for a checkout that does not exist, so there is nothing to
 * wait for.
 */
export async function openCheckout(details) {
    const { reference } = details;
    const made = await createCheckout({ ...details, checkoutReference: reference });
    if (!made.ok) {
        await giveUp(reference, made.why);
        return made;
    }

    await sbUpdate('bookings', `booking_reference=eq.${reference}`, {
        sumup_checkout_id: made.checkoutId,
        payment_method: 'sumup'
    }).catch(e => console.error('could not store checkout id', e));

    return made;
}

/**
 * Create the hosted checkout and nothing else: the booking is not touched,
 * whatever happens. `why` on a failure is a note for staff.
 */
export async function createCheckout({ reference, checkoutReference, amount, quantity, students = 0, children = 0, performanceDate, baseUrl }) {
    const SUMUP_API_KEY       = process.env.SUMUP_API_KEY;
    const SUMUP_MERCHANT_CODE = process.env.SUMUP_MERCHANT_CODE;
    const fail = (status, error, why) => ({ ok: false, status, error, why });

    if (!SUMUP_API_KEY || !SUMUP_MERCHANT_CODE) {
        console.error('Missing SumUp credentials');
        return fail(503, 'Payment system not configured', 'SumUp is not configured');
    }

    try {
        const payload = {
            checkout_reference: checkoutReference,
            amount,
            currency: 'EUR',
            merchant_code: SUMUP_MERCHANT_CODE,
            description: `Mamma Mia! — ${ticketWords(quantity, students, children)} (${performanceDate})`,
            // Where SumUp sends the customer once they are done paying.
            redirect_url: `${baseUrl}/success.html?ref=${reference}`,
            // Without this, SumUp builds an API-only checkout for its card
            // widget and returns no payment page — there is no URL to send
            // anyone to, and checkout.sumup.com answers 404.
            hosted_checkout: { enabled: true },
            payment_type: 'ecom'
        };

        const response = await fetch('https://api.sumup.com/v0.1/checkouts', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${SUMUP_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });

        const text = await response.text();
        console.log('SumUp checkout response', response.status, text);

        if (!response.ok) {
            console.error('SumUp checkout error', response.status, text);
            return fail(502, 'Could not start the payment. Please try again.', 'SumUp checkout could not be created');
        }

        let checkout;
        try {
            checkout = JSON.parse(text);
        } catch {
            checkout = null;
        }

        if (!checkout || !checkout.id) {
            console.error('SumUp returned no checkout id', text);
            return fail(502, 'Could not start the payment. Please try again.', 'SumUp returned no checkout id');
        }

        // The payment page URL only ever comes from SumUp. There is no URL to
        // guess at: a checkout created without hosted_checkout.enabled has no
        // page behind it, so anything we made up here would 404.
        const checkoutUrl = checkout.hosted_checkout_url;

        if (!checkoutUrl) {
            console.error('SumUp created a checkout with no hosted_checkout_url', text);
            return fail(502, 'Could not open the payment page. Please try again.', 'SumUp returned no hosted checkout URL');
        }

        return { ok: true, checkoutId: checkout.id, checkoutUrl };

    } catch (err) {
        console.error('SumUp checkout threw:', err);
        return fail(500, 'Something went wrong starting the payment.', 'Checkout creation threw');
    }
}

/** One checkout by its SumUp id. Null if SumUp has no such checkout; throws if it cannot be asked. */
async function getCheckout(id) {
    const response = await fetch(`https://api.sumup.com/v0.1/checkouts/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${process.env.SUMUP_API_KEY}` }
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`SumUp answered ${response.status}`);
    return response.json();
}

/**
 * Make sure a checkout can no longer be paid.
 *   'paid'     too late, it already was
 *   'closed'   it cannot be paid now
 *   'unknown'  SumUp could not say, so do not open another or take the money
 */
export async function closeCheckout(id) {
    const settled = c => !c || c.status === 'EXPIRED' ? 'closed' : c.status === 'PAID' ? 'paid' : null;
    try {
        const before = settled(await getCheckout(id));
        if (before) return before;

        const response = await fetch(`https://api.sumup.com/v0.1/checkouts/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${process.env.SUMUP_API_KEY}` }
        });
        if (response.ok) return 'closed';

        // SumUp will not deactivate a checkout that has been processed: it
        // was paid while we were asking, or the card was declined.
        const now = await getCheckout(id);
        return settled(now) || (now.status === 'FAILED' ? 'closed' : 'unknown');
    } catch (err) {
        console.error('could not close SumUp checkout', id, err.message);
        return 'unknown';
    }
}

/**
 * Has this booking been paid online? Throws if SumUp cannot be asked.
 * Returns { paid: checkout or null, status }.
 *
 * An ordinary checkout is found by the booking reference. A pay-later one has
 * a reference of its own (each visit opens a new checkout), so it is found by
 * the id on the booking.
 */
export async function findPayment(booking) {
    if (booking.payment_method === 'pay_later') {
        if (!booking.sumup_checkout_id) return { paid: null, status: 'NOT_FOUND' };
        const checkout = await getCheckout(booking.sumup_checkout_id);
        return { paid: checkout?.status === 'PAID' ? checkout : null, status: checkout?.status || 'NOT_FOUND' };
    }

    const response = await fetch(
        `https://api.sumup.com/v0.1/checkouts?checkout_reference=${encodeURIComponent(booking.booking_reference)}`,
        { headers: { Authorization: `Bearer ${process.env.SUMUP_API_KEY}` } }
    );
    if (!response.ok) throw new Error(`SumUp answered ${response.status}: ${await response.text()}`);
    const checkouts = await response.json();
    const list = Array.isArray(checkouts) ? checkouts : [];
    return { paid: list.find(c => c.status === 'PAID') || null, status: list[0]?.status || 'NOT_FOUND' };
}

/**
 * Cancel a hold whose checkout never got off the ground and hand its seats
 * straight back. The hold would expire on its own and release_stale_seats
 * would sweep them, but a seat that nobody is paying for should not sit
 * greyed out on the map while somebody is looking at it.
 */
async function giveUp(reference, why) {
    await sbUpdate('bookings', `booking_reference=eq.${reference}`, {
        status: 'cancelled', held_until: null, notes: why
    }).catch(() => {});
    try {
        await sbRpc('release_booking_seats', { p_reference: reference });
    } catch (err) {
        console.error('could not release seats for', reference, err.message);
    }
}

/** This site's own address, for SumUp to send the customer back to. */
export function baseUrlFor(req) {
    const host     = req.headers['x-forwarded-host'] || req.headers.host;
    const protocol = String(host || '').includes('localhost') ? 'http' : 'https';
    return `${protocol}://${host}`;
}
