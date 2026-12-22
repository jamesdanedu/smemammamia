// Pay later: seats kept for somebody who has not paid yet.
//
// Mostly for accessible seating, where the team picks the seats with the
// person and the money follows. The booking is an ordinary hold
// (status 'held', payment_status 'unpaid') with payment_method 'pay_later'
// and a hold that lasts until the night is over, so the seats never slip back
// on sale by themselves: they go when staff cancel the booking.
//
// The person is emailed a link to pay.html. SumUp's payment page only lasts
// 30 minutes, so the link opens a fresh SumUp checkout each time it is used.
// Before a new one is opened the last one is checked and shut, so there is
// never more than one that can be paid, and sumup_checkout_id is always it.

import { sbSelect, sbUpdate, sbInsert } from './_supabase.js';
import { createCheckout, closeCheckout } from './_sumup.js';
import { sendEmail, emailConfigured, buildPaymentRequest } from './_email.js';
import { isRealAddress } from './_confirmations.js';

const enc = encodeURIComponent;

export const PAY_LATER = 'pay_later';

export const isPayLater = b => b?.status === 'held' && b?.payment_method === PAY_LATER;

/** When a pay-later hold runs out: the end of the night itself. */
export const holdEnd = date => new Date(`${date}T23:59:00Z`);

/** Minutes from now until then, for create_hold. Zero or less: the night is over. */
export const holdMinutes = date => Math.floor((holdEnd(date) - Date.now()) / 60000);

export const payUrl = (site, ref) => `${site}/pay.html?ref=${enc(ref)}`;

export async function loadBooking(ref) {
    const [b] = await sbSelect(
        `bookings?select=*,booking_seats(seat_id)&booking_reference=eq.${enc(ref)}&limit=1`
    );
    return b || null;
}

/**
 * Open a SumUp checkout for a pay-later booking.
 *   { ok: true, checkoutUrl }   send them there
 *   { ok: true, paid: true }    the last checkout was already paid
 *   { ok: false, status, error }
 * A failure never touches the booking: the seats stay kept.
 */
export async function openPayLaterCheckout(booking, baseUrl) {
    const ref = booking.booking_reference;
    const previous = booking.sumup_checkout_id;

    if (previous) {
        const state = await closeCheckout(previous);
        if (state === 'paid') return { ok: true, paid: true };
        if (state !== 'closed') {
            return { ok: false, status: 502, error: 'Could not start the payment just now. Please try again in a minute.' };
        }
    }

    const made = await createCheckout({
        reference: ref,
        // SumUp refuses a checkout_reference it has seen before
        checkoutReference: `${ref}-${Date.now().toString(36).toUpperCase()}`,
        amount: Number(booking.amount),
        quantity: booking.quantity,
        students: booking.student_quantity || 0,
        children: booking.child_quantity || 0,
        performanceDate: booking.performance_date,
        baseUrl
    });
    if (!made.ok) return made;

    // Only if nothing has changed since we looked: two tabs opened together,
    // or staff taking the money at the office at the same moment, leave one
    // winner. A checkout we could not record must not stay payable.
    let stored = [];
    try {
        stored = await sbUpdate('bookings',
            `booking_reference=eq.${enc(ref)}&status=eq.held&payment_method=eq.${PAY_LATER}` +
            `&sumup_checkout_id=${previous ? `eq.${enc(previous)}` : 'is.null'}`,
            { sumup_checkout_id: made.checkoutId });
    } catch (err) {
        console.error('could not store pay-later checkout for', ref, err.message);
    }
    if (!stored.length) {
        await closeCheckout(made.checkoutId);
        return { ok: false, status: 409, error: 'This booking has just changed. Please reload the page and try again.' };
    }
    return { ok: true, checkoutUrl: made.checkoutUrl };
}

/**
 * Email the payment link. Never throws. Logged in email_log as
 * 'payment-request' — not through record_email_result, which would mark the
 * ticket confirmation as sent.
 */
export async function sendPaymentRequest(booking, { url = '' } = {}) {
    if (!isPayLater(booking)) return { sent: false, skipped: 'booking is not waiting for payment' };
    if (!emailConfigured())   return { sent: false, skipped: 'email not configured' };
    if (!url)                 return { sent: false, skipped: 'site address unknown' };
    if (!isRealAddress(booking.customer_email)) return { sent: false, skipped: 'no email address on this booking' };

    let performanceLabel = null;
    try {
        const [perf] = await sbSelect(`performances?select=label&key=eq.${enc(booking.performance_date)}&limit=1`);
        performanceLabel = perf?.label || null;
    } catch { /* the template can work it out from the date */ }

    const log = row => sbInsert('email_log', [{
        booking_reference: booking.booking_reference, to_email: booking.customer_email, kind: 'payment-request', ...row
    }]).catch(e => console.error('could not log payment request', e.message));

    try {
        const sent = await sendEmail(buildPaymentRequest(booking, {
            performanceLabel, link: payUrl(url, booking.booking_reference)
        }));
        await log({ status: 'sent', provider: sent.provider, provider_id: sent.id });
        return { sent: true, provider: sent.provider };
    } catch (err) {
        console.error('payment request failed for', booking.booking_reference, err.message);
        await log({ status: 'failed', error: String(err.message).slice(0, 1000) });
        return { sent: false, error: err.message };
    }
}
