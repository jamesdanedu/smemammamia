#!/usr/bin/env bash
# ===========================================================================
#  Double-booking tests for the seat functions in schema-seating.sql.
#
#  Runs against a throwaway local Postgres — never the real Supabase project.
#
#      PGHOST=/path/to/socket PGPORT=5432 PGUSER=postgres tests/seat-holds.sh
#
#  It creates (and drops) a database called mm_seat_test, builds it from
#  schema.sql + schema-email.sql + schema-seating.sql, then checks:
#
#    1. many holds racing for the same seat — exactly one wins
#    2. two holds racing with one seat in common — all-or-nothing
#    3. an expired hold's seat is taken over by a new hold
#    4. the late payment on that expired hold is honoured and flagged
#    5. a late payment whose seats are still free gets them back
#    6. accessible seats refused to the public until released, allowed to staff
#    7. blocked seats refused to the public, allowed to staff
#    8. un-releasing an accessible seat somebody bought is refused
#    9. reseating clears a conflict; the primary key still refuses a duplicate
#   11. student ticket counts are stored and kept within the seat count
# ===========================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

DB=mm_seat_test
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -At)
PASS=0
FAIL=0

ok()   { PASS=$((PASS + 1)); echo "  ok    $1"; }
bad()  { FAIL=$((FAIL + 1)); echo "  FAIL  $1"; }
check() { # description, expected, actual
    if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 — expected [$2], got [$3]"; fi
}
q() { "${PSQL[@]}" -d "$DB" -c "$1"; }

# Supabase's roles, so the grants in the schema files have somewhere to go.
for role in anon authenticated service_role; do
    "${PSQL[@]}" -d postgres -c "do \$\$ begin create role $role; exception when duplicate_object then null; end \$\$;"
done

"${PSQL[@]}" -d postgres -c "drop database if exists $DB" -c "create database $DB"
for f in schema.sql schema-email.sql schema-seating.sql; do
    "${PSQL[@]}" -d "$DB" -f "$f" 2>/dev/null >/dev/null
done

NIGHT="'2027-01-28'"
RESTRICTED="array['J1','J2','J13','J14','J15','J16','J27','J28','K1','K2','K13','K14','K15','K16','K27','K28']"

# hold <ref> <seats sql array> [extra named args]
hold_sql() {
    echo "select booking_reference from public.create_hold(
            p_reference => '$1', p_date => $NIGHT, p_seats => $2, p_amount => 10,
            p_name => 'Test $1', p_email => 'test@example.com', p_phone => '',
            p_restricted => $RESTRICTED ${3:-})"
}

echo "1. many holds racing for the same seat"
for i in $(seq 1 25); do
    ( "${PSQL[@]}" -d "$DB" -c "$(hold_sql "MM-RACE$(printf '%02d' "$i")" "array['A1','A$(( (i % 13) + 2 ))']")" \
        >/dev/null 2>&1 && echo won || echo lost ) &
done > /tmp/mm_race.$$ ; wait
check "exactly one of 25 concurrent holds got A1" 1 "$(grep -c won /tmp/mm_race.$$)"
check "A1 has exactly one row" 1 "$(q "select count(*) from booking_seats where seat_id = 'A1'")"
check "losers left no booking behind" 1 "$(q "select count(*) from bookings where booking_reference like 'MM-RACE%'")"
check "every seat row belongs to a booking that exists" 0 \
      "$(q "select count(*) from booking_seats bs left join bookings b on b.id = bs.booking_id where b.id is null")"
rm -f /tmp/mm_race.$$

echo "2. two holds with one seat in common, the first one slow to commit"
# Session one takes B1-B3 and sits on its transaction for two seconds.
( "${PSQL[@]}" -d "$DB" -c "begin; $(hold_sql MM-SLOW01 "array['B1','B2','B3']"); select pg_sleep(2); commit;" >/dev/null ) &
sleep 0.5
# Session two wants B3-B5. It must wait for the lock, then be told B3 went.
OUT=$("${PSQL[@]}" -d "$DB" -c "$(hold_sql MM-SLOW02 "array['B3','B4','B5']")" 2>&1 || true)
wait
check "second hold told exactly which seat went" "SEAT_TAKEN:B3" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"
check "second hold took none of its seats (all or nothing)" 0 \
      "$(q "select count(*) from booking_seats where seat_id in ('B4','B5')")"
check "second hold left no booking" 0 "$(q "select count(*) from bookings where booking_reference = 'MM-SLOW02'")"
check "first hold has all three" 3 \
      "$(q "select count(*) from booking_seats bs join bookings b on b.id = bs.booking_id where b.booking_reference = 'MM-SLOW01'")"

echo "3. an expired hold is taken over"
q "$(hold_sql MM-OLD001 "array['C5','C6']")" >/dev/null
OUT=$(q "$(hold_sql MM-NEW001 "array['C6','C7']")" 2>&1 || true)
check "a live hold blocks the seat" "SEAT_TAKEN:C6" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"
q "update bookings set held_until = now() - interval '1 minute', sumup_checkout_id = 'chk_old' where booking_reference = 'MM-OLD001'"
check "the map no longer shows the expired seats" 0 "$(q "select count(*) from taken_seats where seat_id in ('C5','C6')")"
check "a new hold takes the expired seat" "MM-NEW001" "$(q "$(hold_sql MM-NEW001 "array['C6','C7']")")"
check "the expired hold's rows were swept" 0 \
      "$(q "select count(*) from booking_seats bs join bookings b on b.id = bs.booking_id where b.booking_reference = 'MM-OLD001'")"

echo "4. the expired hold's payment lands late"
q "select 1 from confirm_paid_booking('MM-OLD001', 'txn_1')" >/dev/null
check "the booking is confirmed — the money is honoured" "confirmed|paid|true" \
      "$(q "select status || '|' || payment_status || '|' || seat_conflict from bookings where booking_reference = 'MM-OLD001'")"
check "it was given no seats behind anyone's back" 0 \
      "$(q "select count(*) from booking_seats bs join bookings b on b.id = bs.booking_id where b.booking_reference = 'MM-OLD001'")"
check "C5 (still free) was not half-given either" 0 "$(q "select count(*) from booking_seats where seat_id = 'C5'")"
check "the new hold kept C6" "MM-NEW001" "$(q "select booking_reference from taken_seats where seat_id = 'C6'")"
q "select 1 from confirm_paid_booking('MM-OLD001', 'txn_1')" >/dev/null
check "confirming twice changes nothing" 1 "$(q "select count(*) from bookings where booking_reference = 'MM-OLD001' and seat_conflict")"

echo "5. a late payment whose seats are still free"
q "$(hold_sql MM-LATE01 "array['D1','D2']")" >/dev/null
q "update bookings set held_until = now() - interval '20 minutes' where booking_reference = 'MM-LATE01'"
q "select release_stale_seats($NIGHT)" >/dev/null
q "select 1 from confirm_paid_booking('MM-LATE01', 'txn_2')" >/dev/null
check "it gets its own seats back, no conflict" "D1,D2|false" \
      "$(q "select string_agg(bs.seat_id, ',' order by bs.seat_id) || '|' || bool_or(b.seat_conflict)
            from bookings b join booking_seats bs on bs.booking_id = b.id where b.booking_reference = 'MM-LATE01'")"

echo "6. accessible seats"
OUT=$(q "$(hold_sql MM-ACC001 "array['J1','J3']")" 2>&1 || true)
check "the public cannot hold an accessible seat" "SEAT_RESTRICTED:J1" "$(grep -o 'SEAT_RESTRICTED:[A-Z0-9,]*' <<<"$OUT")"
check "and nothing was held" 0 "$(q "select count(*) from booking_seats where seat_id in ('J1','J3')")"
q "select set_accessible_release($NIGHT, array['J1'], true)" >/dev/null
check "once released, the public can" "MM-ACC001" "$(q "$(hold_sql MM-ACC001 "array['J1','J3']")")"
check "staff can use an unreleased one" "MM-ACC002" \
      "$(q "$(hold_sql MM-ACC002 "array['K1','K2']" ", p_staff => true, p_confirm => true, p_payment_status => 'comp', p_payment_method => 'comp'")")"
check "a staff booking can be confirmed at once, as a comp" "confirmed|comp|0.00" \
      "$(q "update bookings set amount = 0 where booking_reference = 'MM-ACC002' returning status || '|' || payment_status || '|' || amount")"
OUT=$(q "$(hold_sql MM-ACC003 "array['A20']" ", p_confirm => true")" 2>&1 || true)
check "the public path cannot confirm without paying" "NOT_ALLOWED" "$(grep -o 'NOT_ALLOWED' <<<"$OUT")"

echo "7. blocked seats"
q "select set_seat_blocks($NIGHT, array['T14','T15'], true, 'Sound desk')" >/dev/null
OUT=$(q "$(hold_sql MM-BLK001 "array['T15','T16']")" 2>&1 || true)
check "the public cannot hold a blocked seat" "SEAT_TAKEN:T15" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"
check "staff can" "MM-BLK002" "$(q "$(hold_sql MM-BLK002 "array['T14']" ", p_staff => true")")"
OUT=$(q "select set_seat_blocks($NIGHT, array['A1'], true)" 2>&1 || true)
check "a sold seat cannot be blocked" "SEAT_TAKEN:A1" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"

echo "8. taking a released seat back"
OUT=$(q "select set_accessible_release($NIGHT, array['J1'], false)" 2>&1 || true)
check "refused while somebody holds it" "SEAT_TAKEN:J1" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"
q "select set_accessible_release($NIGHT, array['J27'], true)" >/dev/null
check "allowed when nobody has it" 1 "$(q "select set_accessible_release($NIGHT, array['J27'], false)")"

echo "9. reseating, and the primary key as the last line"
q "select 1 from reseat_booking('MM-OLD001', array['E1','E2'])" >/dev/null
check "a conflicted booking is reseated and cleared" "E1,E2|false" \
      "$(q "select string_agg(bs.seat_id, ',' order by bs.seat_id) || '|' || bool_or(b.seat_conflict)
            from bookings b join booking_seats bs on bs.booking_id = b.id where b.booking_reference = 'MM-OLD001'")"
OUT=$(q "select reseat_booking('MM-LATE01', array['E2','E3'])" 2>&1 || true)
check "reseating onto somebody else's seat is refused" "SEAT_TAKEN:E2" "$(grep -o 'SEAT_TAKEN:[A-Z0-9,]*' <<<"$OUT")"
OUT=$(q "insert into booking_seats (performance_date, seat_id, booking_id)
         select $NIGHT, 'E1', id from bookings where booking_reference = 'MM-LATE01'" 2>&1 || true)
check "a duplicate seat row is impossible, whatever the code does" "duplicate key" "$(grep -o 'duplicate key' <<<"$OUT")"

echo "10. a cancelled booking stays cancelled when its payment is checked again"
q "$(hold_sql MM-CAN001 "array['G20','G21']")" >/dev/null
q "update bookings set status = 'cancelled', held_until = null where booking_reference = 'MM-CAN001'"
q "select release_booking_seats('MM-CAN001')" >/dev/null
q "$(hold_sql MM-CAN002 "array['G21']")" >/dev/null
q "select 1 from confirm_paid_booking('MM-CAN001', 'txn_3')" >/dev/null
check "confirm_paid_booking leaves a cancelled booking cancelled" "cancelled" \
      "$(q "select status from bookings where booking_reference = 'MM-CAN001'")"
check "and does not take back the seat sold since" "MM-CAN002" "$(q "select booking_reference from taken_seats where seat_id = 'G21'")"

echo "11. student tickets"
STU() { echo ", p_student_quantity => $1, p_students => '$2'::jsonb"; }
AMY='[{"email":"amy@stmarysedenderry.ie","name":"Amy C"}]'
q "$(hold_sql MM-STU001 "array['H1','H2','H3']" "$(STU 1 "$AMY")")" >/dev/null
check "a hold records how many are student tickets" 1 \
      "$(q "select student_quantity from bookings where booking_reference = 'MM-STU001'")"
check "and whose they are" "amy@stmarysedenderry.ie|Amy C" \
      "$(q "select email || '|' || student_name from booking_students bs join bookings b on b.id = bs.booking_id where b.booking_reference = 'MM-STU001'")"
q "$(hold_sql MM-STU002 "array['H5']")" >/dev/null
check "no student count means none" 0 "$(q "select student_quantity from bookings where booking_reference = 'MM-STU002'")"
OUT=$(q "$(hold_sql MM-STU003 "array['H7','H8']" ", p_student_quantity => 3")" 2>&1 || true)
check "more student tickets than seats is refused" "BAD_STUDENT_QUANTITY" "$(grep -o 'BAD_STUDENT_QUANTITY' <<<"$OUT")"
check "and holds nothing" 0 "$(q "select count(*) from booking_seats where seat_id in ('H7','H8')")"
OUT=$(q "$(hold_sql MM-STU004 "array['H9']" ", p_student_quantity => 1")" 2>&1 || true)
check "the public cannot have a student ticket without a school address" "STUDENT_NOT_VERIFIED" "$(grep -o 'STUDENT_NOT_VERIFIED' <<<"$OUT")"
OUT=$(q "$(hold_sql MM-STU005 "array['H10']" "$(STU 1 '[{"email":"AMY@stmarysedenderry.ie","name":"x"}]')")" 2>&1 || true)
check "an address on a live hold cannot be used again, any case" "STUDENT_USED" "$(grep -o 'STUDENT_USED' <<<"$OUT")"
OUT=$(q "$(hold_sql MM-STU006 "array['H11','H12']" "$(STU 2 '[{"email":"bo@stmarysedenderry.ie","name":"B"},{"email":"bo@stmarysedenderry.ie","name":"B"}]')")" 2>&1 || true)
check "the same address twice in one booking is refused" "STUDENT_DUPLICATE" "$(grep -o 'STUDENT_DUPLICATE' <<<"$OUT")"
q "update bookings set held_until = now() - interval '1 minute' where booking_reference = 'MM-STU001'"
q "$(hold_sql MM-STU007 "array['H13']" "$(STU 1 "$AMY")")" >/dev/null
check "once the hold dies the address is free again" 1 \
      "$(q "select count(*) from bookings where booking_reference = 'MM-STU007'")"
q "update bookings set status = 'confirmed', held_until = null where booking_reference = 'MM-STU007'"
OUT=$(q "$(hold_sql MM-STU008 "array['H14']" "$(STU 1 "$AMY")")" 2>&1 || true)
check "an address on a confirmed booking cannot be used again" "STUDENT_USED" "$(grep -o 'STUDENT_USED' <<<"$OUT")"
q "$(hold_sql MM-STU009 "array['H15','H16']" ", p_student_quantity => 2, p_staff => true")" >/dev/null
check "staff can sell student tickets without addresses" 2 \
      "$(q "select student_quantity from bookings where booking_reference = 'MM-STU009'")"

echo "11b. child tickets"
q "$(hold_sql MM-CHD001 "array['L3','L4','L5']" "$(STU 1 '[{"email":"cara@stmarysedenderry.ie","name":"Cara"}]'), p_child_quantity => 2")" >/dev/null
check "a hold records SME Student and Child counts" "1|2" \
      "$(q "select student_quantity || '|' || child_quantity from bookings where booking_reference = 'MM-CHD001'")"
OUT=$(q "$(hold_sql MM-CHD002 "array['L7','L8']" "$(STU 1 '[{"email":"dee@stmarysedenderry.ie","name":"Dee"}]'), p_child_quantity => 2")" 2>&1 || true)
check "SME Student + Child more than the seats is refused" "BAD_CHILD_QUANTITY" "$(grep -o 'BAD_CHILD_QUANTITY' <<<"$OUT")"
check "and holds nothing" 0 "$(q "select count(*) from booking_seats where seat_id in ('L7','L8')")"
q "$(hold_sql MM-CHD003 "array['L10']" ", p_child_quantity => 1")" >/dev/null
check "a Child ticket needs no code" 1 "$(q "select child_quantity from bookings where booking_reference = 'MM-CHD003'")"

echo "11c. pay later"
q "$(hold_sql MM-PAY001 "array['P20','P21']" ", p_staff => true, p_hold_minutes => 60000, p_payment_method => 'pay_later'")" >/dev/null
OUT=$(q "$(hold_sql MM-PAY002 "array['P20']" ", p_staff => true")" 2>&1 || true)
check "a pay-later hold keeps its seats" "SEAT_TAKEN:P20" "$(grep -o 'SEAT_TAKEN:P20' <<<"$OUT")"
q "select confirm_paid_booking('MM-PAY001', 'tx')" >/dev/null
check "and is confirmed as an online payment, seats and all" "confirmed|paid|sumup|2" \
      "$(q "select status || '|' || payment_status || '|' || payment_method || '|' || (select count(*) from booking_seats bs where bs.booking_id = b.id) from bookings b where booking_reference = 'MM-PAY001'")"
q "update bookings set status = 'held', held_until = now() + interval '30 days', payment_status = 'unpaid', payment_method = 'pay_later' where booking_reference = 'MM-PAY001'"
OUT=$(q "$(hold_sql MM-PAY003 "array['P21']" ", p_staff => true")" 2>&1 || true)
check "a booking marked not paid keeps its seats" "SEAT_TAKEN:P21" "$(grep -o 'SEAT_TAKEN:P21' <<<"$OUT")"

echo "12. door check-in"
BID=$(q "select id from bookings where booking_reference = 'MM-STU007'")
check "the first scan lets the ticket in" t "$(q "select first_scan from check_in_ticket('$BID', 1, $NIGHT, 'iPad 1')")"
check "a second scan says it is already in, and where" "false|iPad 1" \
      "$(q "select first_scan::text || '|' || scanned_by from check_in_ticket('$BID', 1, $NIGHT, 'iPad 2')")"
for i in 1 2 3 4 5 6 7 8; do
    ( "${PSQL[@]}" -d "$DB" -c "select first_scan from check_in_ticket('$BID', 2, $NIGHT, 'race')" ) &
done > /tmp/mm_scan.$$ ; wait
check "eight iPads scanning one ticket at once: exactly one lets it in" 1 "$(grep -c '^t$' /tmp/mm_scan.$$)"
rm -f /tmp/mm_scan.$$

echo "13. the anon key can call nothing"
check "anon cannot check a ticket in" f "$(q "select has_function_privilege('anon', 'public.check_in_ticket(uuid, integer, date, text)', 'execute')")"
check "anon cannot create a hold" f \
      "$(q "select has_function_privilege('anon', 'public.create_hold(text, date, text[], numeric, text, text, text, text, integer, text, text, text[], boolean, boolean, text, text, text, uuid, integer, jsonb, integer)', 'execute')")"
check "anon cannot confirm a payment" f "$(q "select has_function_privilege('anon', 'public.confirm_paid_booking(text, text)', 'execute')")"
check "service_role can" t "$(q "select has_function_privilege('service_role', 'public.confirm_paid_booking(text, text)', 'execute')")"

"${PSQL[@]}" -d postgres -c "drop database if exists $DB"

echo
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
