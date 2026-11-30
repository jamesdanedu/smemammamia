-- ===========================================================================
--  MAMMA MIA! — visitor counts for the admin Visitors tab
--
--  Run this AFTER schema.sql, in the Supabase SQL Editor. Safe to re-run.
--
--  No cookies and no IP addresses. Each page view is one row: which page,
--  which site sent the visitor, any utm_ tags on the link, and phone / tablet /
--  desktop. `visitor` is a keyed hash of the day, the IP address and the
--  browser, made in api/track.js. It changes every day, so the same person
--  counts once a day and cannot be followed from one day to the next, and it
--  cannot be turned back into an address.
-- ===========================================================================

create table if not exists public.page_views (
    id             bigint generated always as identity primary key,
    created_at     timestamptz not null default now(),
    path           text        not null,
    referrer_host  text,
    utm_source     text,
    utm_medium     text,
    utm_campaign   text,
    device         text        check (device in ('mobile', 'tablet', 'desktop')),
    visitor        text        not null
);

create index if not exists page_views_time_idx on public.page_views (created_at desc);

alter table public.page_views enable row level security;
revoke all on public.page_views from anon, authenticated;

-- ---------------------------------------------------------------------------
-- The whole Visitors tab in one call, counted in Irish time.
--
--   p_days  1 = today only, 7 = today and the six days before, and so on.
--
-- A "visitor" is one person on one day, so a range's visitors are the daily
-- counts added up: someone who comes back on three days counts three times.
-- ---------------------------------------------------------------------------
create or replace function public.analytics_report(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_days   integer     := least(greatest(coalesce(p_days, 7), 1), 400);
    v_today  date        := (now() at time zone 'Europe/Dublin')::date;
    v_from   date        := v_today - (v_days - 1);
    v_since  timestamptz := v_from::timestamp at time zone 'Europe/Dublin';
    v_out    jsonb;
begin
    with v as (
        select pv.*,
               (pv.created_at at time zone 'Europe/Dublin')::date as day
          from public.page_views pv
         where pv.created_at >= least(v_since, now() - interval '48 hours')
    ),
    r as (select * from v where created_at >= v_since),
    checkouts as (
        -- Card checkouts opened in the range. Staff "card payment (online)"
        -- bookings go through the same checkout, so they are in here too.
        select status, payment_status
          from public.bookings
         where sumup_checkout_id is not null
           and created_at >= v_since
    )
    select jsonb_build_object(
        'from',  v_from,
        'to',    v_today,
        'days',  v_days,
        'totals', (select jsonb_build_object(
                      'views',    count(*),
                      'visitors', count(distinct (day, visitor)))
                     from r),
        'today',  (select jsonb_build_object(
                      'views',    count(*),
                      'visitors', count(distinct visitor))
                     from v where day = v_today),
        'byDay', (select coalesce(jsonb_agg(jsonb_build_object(
                      'day', d.day::date, 'views', coalesce(c.views, 0), 'visitors', coalesce(c.visitors, 0))
                      order by d.day), '[]'::jsonb)
                    from generate_series(v_from, v_today, interval '1 day') as d(day)
                    left join (select day, count(*) as views, count(distinct visitor) as visitors
                                 from r group by day) c on c.day = d.day::date),
        'byHour', (select coalesce(jsonb_agg(jsonb_build_object(
                      'hour', to_char(h.hour, 'YYYY-MM-DD"T"HH24:00'),
                      'views', coalesce(c.views, 0), 'visitors', coalesce(c.visitors, 0))
                      order by h.hour), '[]'::jsonb)
                     from generate_series(
                              date_trunc('hour', (now() at time zone 'Europe/Dublin') - interval '47 hours'),
                              date_trunc('hour',  now() at time zone 'Europe/Dublin'),
                              interval '1 hour') as h(hour)
                     left join (select date_trunc('hour', created_at at time zone 'Europe/Dublin') as hour,
                                       count(*) as views, count(distinct visitor) as visitors
                                  from v where created_at >= now() - interval '48 hours'
                                 group by 1) c on c.hour = h.hour),
        'pages', (select coalesce(jsonb_agg(jsonb_build_object(
                      'path', path, 'views', views, 'visitors', visitors)
                      order by visitors desc, views desc), '[]'::jsonb) from (
                      select path, count(*) as views, count(distinct (day, visitor)) as visitors
                        from r group by path
                       order by 3 desc, 2 desc limit 20) t),
        'referrers', (select coalesce(jsonb_agg(jsonb_build_object(
                      'host', referrer_host, 'views', views, 'visitors', visitors)
                      order by visitors desc, views desc), '[]'::jsonb) from (
                      select referrer_host, count(*) as views, count(distinct (day, visitor)) as visitors
                        from r group by referrer_host
                       order by 3 desc, 2 desc limit 20) t),
        'campaigns', (select coalesce(jsonb_agg(jsonb_build_object(
                      'source', utm_source, 'medium', utm_medium, 'campaign', utm_campaign,
                      'views', views, 'visitors', visitors)
                      order by visitors desc, views desc), '[]'::jsonb) from (
                      select utm_source, utm_medium, utm_campaign,
                             count(*) as views, count(distinct (day, visitor)) as visitors
                        from r
                       where utm_source is not null or utm_medium is not null or utm_campaign is not null
                       group by utm_source, utm_medium, utm_campaign
                       order by 5 desc, 4 desc limit 20) t),
        'devices', (select coalesce(jsonb_agg(jsonb_build_object(
                      'device', device, 'visitors', visitors)
                      order by visitors desc), '[]'::jsonb) from (
                      select coalesce(device, 'unknown') as device,
                             count(distinct (day, visitor)) as visitors
                        from r group by 1) t),
        'funnel', jsonb_build_object(
            'visitors',  (select count(distinct (day, visitor)) from r),
            'booking',   (select count(distinct (day, visitor)) from r where path = '/booking.html'),
            'checkouts', (select count(*) from checkouts),
            'paid',      (select count(*) from checkouts
                           where status = 'confirmed' and payment_status = 'paid')
        )
    ) into v_out;

    return v_out;
end;
$$;

revoke all on function public.analytics_report(integer) from public, anon, authenticated;
