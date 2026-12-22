// POST /api/pay-booking  { bookingRef }               what is owed, for pay.html
// POST /api/pay-booking  { bookingRef, start: true }  opens a SumUp checkout
//
// Only for bookings staff made as "pay later" (see _paylater.js). The amount
// comes from the booking, never from the browser. Whether it was paid is
// settled by /api/verify-payment, like every other online payment.

import { applyCors, requireMethod, readBody, supabaseConfigured } from './_supabase.js';
import { loadBooking, isPayLater, openPayLaterCheckout } from './_paylater.js';
import { baseUrlFor } from './_sumup.js';
import { cleanSeats, describeSeats } from '../seating.js';

export default async function handler(req, res) {
    if (applyCors(req, res)) return;
    if (!requireMethod(req, res, 'POST')) return;

    const { bookingRef, start } = readBody(req);
    if (!/^MM-[A-Z0-9]{6}$/.test(String(bookingRef || ''))) {
        return res.status(400).json({ error: 'That payment link is not complete. Please use the link in your email.' });
    }
    if (!supabaseConfigured()) return res.status(503).json({ error: 'Booking system not configured' });

    try {
        const b = await loadBooking(bookingRef);
        if (!b) return res.status(404).json({ error: 'We could not find that booking.' });
        if (b.status === 'confirmed') return res.status(200).json({ state: 'confirmed' });
        if (!isPayLater(b) || new Date(b.held_until) <= new Date()) {
            return res.status(200).json({ state: 'closed' });
        }

        if (start === true) {
            const opened = await openPayLaterCheckout(b, baseUrlFor(req));
            if (!opened.ok) return res.status(opened.status).json({ error: opened.error });
            if (opened.paid) return res.status(200).json({ state: 'confirmed' });
            return res.status(200).json({ state: 'open', checkoutUrl: opened.checkoutUrl });
        }

        return res.status(200).json({
            state: 'open',
            booking: {
                reference: b.booking_reference,
                customerName: b.customer_name,
                performanceDate: b.performance_date,
                quantity: b.quantity,
                studentTickets: b.student_quantity || 0,
                childTickets: b.child_quantity || 0,
                amount: Number(b.amount),
                seatsLabel: describeSeats(cleanSeats((b.booking_seats || []).map(s => s.seat_id)))
            }
        });
    } catch (err) {
        console.error('pay-booking error:', err);
        return res.status(500).json({ error: 'Something went wrong. Please try again in a minute.' });
    }
}
