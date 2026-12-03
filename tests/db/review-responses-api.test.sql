-- S3-G-003 database tests: the exact statements the review-response API sends through PostgREST,
-- run as an authenticated owner against the real S3-G-001 table, trigger and policies. The Jest
-- route tests use an in-memory fake; this file proves the facts that fake assumes:
--   * the timestamp text the API returns and puts in cursors (to_json of timestamptz in a UTC
--     session) keeps every fraction digit and compares equal when sent back as a filter value;
--   * the two keyset query shapes, continued from their own last rows with small limits, visit every
--     row exactly once in (created_at, id) order, with tied timestamps, and uuid order is text order;
--   * the SQLSTATEs the API maps: 23505 duplicate, 23503 review of another analysis or account,
--     42501 another account's analysis, 23514 text or status (status named in the message);
--   * a text change returns the stored draft row, the same text keeps the status, and an update or
--     delete of another analysis's response affects zero rows.
-- Run with `npm run test:db`. Everything is one transaction and rolls back.

\set ON_ERROR_STOP on
\set QUIET on

\set owner_a 'b6300000-0000-4000-8000-0000000000a1'
\set owner_b 'b6300000-0000-4000-8000-0000000000b1'
\set a1 'b6300000-0000-4000-8000-00000000a001'
\set a2 'b6300000-0000-4000-8000-00000000a002'
\set b1 'b6300000-0000-4000-8000-00000000b001'

begin;

-- Supabase's database time zone is UTC; PostgREST renders timestamptz with to_json in the session.
set local timezone = 'UTC';

create function pg_temp.expect_state(p_sql text, p_state text, p_label text, p_status_message boolean default null)
returns void language plpgsql as $$
declare
  got_state text;
  got_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics got_state = returned_sqlstate, got_message = message_text;
    if got_state is distinct from p_state then
      raise exception '%: expected %, got % (%)', p_label, p_state, got_state, got_message;
    end if;
    -- The API tells a status rejection from a text rejection by the word "status" in the message.
    if p_status_message is not null
      and (pg_catalog.lower(got_message) like '%status%') is distinct from p_status_message then
      raise exception '%: message % does not match status=%', p_label, got_message, p_status_message;
    end if;
    return;
  end;
  raise exception '%: statement succeeded but should fail with %', p_label, p_state;
end
$$;

insert into auth.users (id) values (:'owner_a'), (:'owner_b');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  (:'a1', :'owner_a', 'API A1', 'google_maps', 'https://www.google.com/maps/place/ApiA1', null),
  (:'a2', :'owner_a', 'API A2', 'google_maps', 'https://www.google.com/maps/place/ApiA2', null),
  (:'b1', :'owner_b', 'API B1', 'google_maps', 'https://www.google.com/maps/place/ApiB1', null);

-- 45 reviews on A1 (40 answered below, 5 free), one on A2, one on B1. Ids are spread across the
-- uuid space so that id order is not insertion order.
insert into public.reviews (id, analysis_target_id, review_text, rating)
select pg_catalog.md5('api-review-' || n)::uuid, :'a1', 'API review ' || n, 1 + n % 5
from pg_catalog.generate_series(1, 45) n;
insert into public.reviews (id, analysis_target_id, review_text, rating) values
  ('b6300000-0000-4000-8000-0000000002a2', :'a2', 'Second analysis review', 4),
  ('b6300000-0000-4000-8000-0000000002b1', :'b1', 'Other account review', 2);

-- Responses with chosen timestamps: runs of up to four equal timestamps, fractions with trailing
-- zeros, whole seconds and single microseconds. The trigger always stamps clock time, so these
-- fixture rows bypass it (CHECK constraints still apply); the API's own writes below use it.
set local session_replication_role = replica;
insert into public.review_responses (id, analysis_target_id, review_id, response_text, status, created_at, updated_at)
select pg_catalog.md5('api-response-' || n)::uuid, :'a1', pg_catalog.md5('api-review-' || n)::uuid,
  'Response ' || n, 'draft', ts, ts
from (
  select n, timestamptz '2026-12-02 10:00:00+00'
    + (n / 4) * interval '1 second'
    + (case n / 4 % 3 when 0 then interval '0' when 1 then interval '120 milliseconds' else interval '1 microsecond' end) as ts
  from pg_catalog.generate_series(1, 40) n
) seeded;
insert into public.review_responses (id, analysis_target_id, review_id, response_text, status, created_at, updated_at) values
  ('b6300000-0000-4000-8000-0000000003b1', :'b1', 'b6300000-0000-4000-8000-0000000002b1', 'B response', 'draft',
   timestamptz '2026-12-02 10:00:05+00', timestamptz '2026-12-02 10:00:05+00');
set local session_replication_role = origin;

set role authenticated;
select pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', :'owner_a')::text, true) as claims \gset

-- ---------------------------------------------------------------------------------------------
-- Timestamp text and keyset order
-- ---------------------------------------------------------------------------------------------
do $$
declare
  bad integer;
begin
  -- The API's accepted form: UTC, at most six fraction digits, trailing zeros dropped.
  select pg_catalog.count(*) into bad from public.review_responses r
  where (pg_catalog.to_json(r.created_at) #>> '{}')
    !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?\+00:00$';
  if bad <> 0 then raise exception 'timestamp text: % rows in an unexpected form', bad; end if;
  if (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01.120000+00') #>> '{}') <> '2026-12-02T10:00:01.12+00:00'
    or (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01.000001+00') #>> '{}') <> '2026-12-02T10:00:01.000001+00:00'
    or (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01+00') #>> '{}') <> '2026-12-02T10:00:01+00:00' then
    raise exception 'timestamp text: fraction formatting changed';
  end if;

  -- Sent back as an eq filter, the text finds exactly the rows with that timestamp.
  select pg_catalog.count(*) into bad from public.review_responses r
  where (select pg_catalog.count(*) from public.review_responses s
         where s.created_at = (pg_catalog.to_json(r.created_at) #>> '{}')::timestamptz)
     <> (select pg_catalog.count(*) from public.review_responses s where s.created_at = r.created_at);
  if bad <> 0 then raise exception 'timestamp round trip: % rows', bad; end if;

  -- The server compares lowercase uuid text; PostgreSQL orders uuid by bytes. They must agree.
  if (select pg_catalog.array_agg(id order by id) from public.review_responses)
     is distinct from (select pg_catalog.array_agg(id order by id::text) from public.review_responses) then
    raise exception 'uuid order differs from text order';
  end if;

  -- RLS: A sees only A's rows; B's row at a shared timestamp is never part of A's keyset.
  if (select pg_catalog.count(*) from public.review_responses) <> 40 then
    raise exception 'A should see exactly A1''s 40 responses';
  end if;
end
$$;

-- Walks the list the way the API does, with at most p_limit rows per query (a short-page
-- PostgREST cap), and returns the ids in visiting order. Timestamps travel as text, as in cursors.
create function pg_temp.keyset_walk(p_target uuid, p_limit integer)
returns uuid[] language plpgsql as $$
declare
  visited uuid[] := '{}';
  pos_at text;
  pos_id uuid;
  equal_from uuid;
  batch record;
  got integer;
begin
  -- Initial query: the target, ordered by (created_at, id).
  for batch in
    select r.id, pg_catalog.to_json(r.created_at) #>> '{}' as at from public.review_responses r
    where r.analysis_target_id = p_target order by r.created_at, r.id limit p_limit
  loop
    visited := visited || batch.id; pos_at := batch.at; pos_id := batch.id;
  end loop;
  if pos_at is null then return visited; end if;

  loop
    -- Shape 1: the same timestamp, a greater id, continued from its own last id until empty.
    equal_from := pos_id;
    loop
      got := 0;
      for batch in
        select r.id from public.review_responses r
        where r.analysis_target_id = p_target and r.created_at = pos_at::timestamptz and r.id > equal_from
        order by r.id limit p_limit
      loop
        visited := visited || batch.id; equal_from := batch.id; got := got + 1;
      end loop;
      exit when got = 0;
    end loop;
    -- Shape 2: a greater timestamp. Only an empty result ends the list.
    got := 0;
    for batch in
      select r.id, pg_catalog.to_json(r.created_at) #>> '{}' as at from public.review_responses r
      where r.analysis_target_id = p_target and r.created_at > pos_at::timestamptz
      order by r.created_at, r.id limit p_limit
    loop
      visited := visited || batch.id; pos_at := batch.at; pos_id := batch.id; got := got + 1;
    end loop;
    exit when got = 0;
  end loop;
  return visited;
end
$$;

do $$
declare
  expected uuid[];
  lim integer;
begin
  select pg_catalog.array_agg(id order by created_at, id) into expected
  from public.review_responses where analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';
  foreach lim in array array[1, 2, 3, 5, 101] loop
    if pg_temp.keyset_walk('b6300000-0000-4000-8000-00000000a001', lim) is distinct from expected then
      raise exception 'keyset walk with limit % did not visit every row once in order', lim;
    end if;
  end loop;
  if pg_temp.keyset_walk('b6300000-0000-4000-8000-00000000b001', 3) <> '{}' then
    raise exception 'A must not see B''s responses through the keyset queries';
  end if;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Mutations, as PostgREST runs them for the API
-- ---------------------------------------------------------------------------------------------
do $$
declare
  free_review constant uuid := pg_catalog.md5('api-review-41')::uuid;
  created public.review_responses;
  changed public.review_responses;
  affected integer;
begin
  -- POST: only the three insertable columns; the stored row comes back as a draft, trimmed.
  insert into public.review_responses (analysis_target_id, review_id, response_text)
  values ('b6300000-0000-4000-8000-00000000a001', free_review, E'  Thank you!\n')
  returning * into created;
  if created.status <> 'draft' or created.response_text <> 'Thank you!' or created.created_at <> created.updated_at then
    raise exception 'create: unexpected stored row';
  end if;

  -- PATCH status: kept text, new status.
  update public.review_responses set status = 'ready_to_post'
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'
  returning * into changed;
  if changed.status <> 'ready_to_post' or changed.response_text <> 'Thank you!' then
    raise exception 'status change: unexpected row';
  end if;

  -- PATCH the same normalized text: status and updated_at unchanged.
  created := changed;
  update public.review_responses set response_text = ' Thank you! '
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'
  returning * into changed;
  if changed.status <> 'ready_to_post' or changed.updated_at <> created.updated_at then
    raise exception 'same text: status or updated_at changed';
  end if;

  -- PATCH new text: the returned row is already back to draft.
  update public.review_responses set response_text = 'Thanks again'
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'
  returning * into changed;
  if changed.status <> 'draft' or changed.response_text <> 'Thanks again' or changed.updated_at <= created.updated_at then
    raise exception 'text change: expected the draft row';
  end if;

  -- PATCH / DELETE of a response scoped to another analysis id, or of B's response: zero rows.
  update public.review_responses set status = 'manually_posted'
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a002';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'update with the wrong analysis changed a row'; end if;
  update public.review_responses set status = 'manually_posted'
  where id = 'b6300000-0000-4000-8000-0000000003b1' and analysis_target_id = 'b6300000-0000-4000-8000-00000000b001';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'A updated B''s response'; end if;
  delete from public.review_responses
  where id = 'b6300000-0000-4000-8000-0000000003b1' and analysis_target_id = 'b6300000-0000-4000-8000-00000000b001';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'A deleted B''s response'; end if;

  -- DELETE: the first delete returns the id, the second affects nothing; the review stays.
  delete from public.review_responses
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'delete: expected one row'; end if;
  delete from public.review_responses
  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'second delete: expected zero rows'; end if;
  if not exists (select 1 from public.reviews where id = free_review) then
    raise exception 'delete removed the review';
  end if;
end
$$;

-- The SQLSTATEs the API maps to its safe errors.
select pg_temp.expect_state(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values ('b6300000-0000-4000-8000-00000000a001', md5('api-review-1')::uuid, 'Second')$$,
  '23505', 'duplicate response → RESPONSE_EXISTS');
select pg_temp.expect_state(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values ('b6300000-0000-4000-8000-00000000a001', 'b6300000-0000-4000-8000-0000000002a2', 'Hi')$$,
  '23503', 'review of another analysis → REVIEW_NOT_FOUND');
select pg_temp.expect_state(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values ('b6300000-0000-4000-8000-00000000a001', 'b6300000-0000-4000-8000-0000000002b1', 'Hi')$$,
  '23503', 'review of another account → REVIEW_NOT_FOUND');
select pg_temp.expect_state(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values ('b6300000-0000-4000-8000-00000000b001', 'b6300000-0000-4000-8000-0000000002b1', 'Hi')$$,
  '42501', 'another account''s analysis → TARGET_NOT_FOUND');
select pg_temp.expect_state(
  $$update public.review_responses set response_text = E' ​ '
    where id = md5('api-response-1')::uuid$$,
  '23514', 'invalid text → INVALID_RESPONSE_TEXT', false);
select pg_temp.expect_state(
  $$update public.review_responses set status = 'none' where id = md5('api-response-1')::uuid$$,
  '23514', 'invalid status → INVALID_RESPONSE_STATUS', true);
select pg_temp.expect_state(
  $$update public.review_responses set response_text = 'Changed', status = 'posted'
    where id = md5('api-response-1')::uuid$$,
  '23514', 'combined text and invalid status → INVALID_RESPONSE_STATUS', true);

reset role;
rollback;

\echo 'review-responses-api.test.sql: all checks passed'
