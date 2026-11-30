-- S3-009 after S3-003 (#140): Save As copy rows made no provider request and must not use the
-- refresh budget, while every real paid attempt (failed and detached ones included) still counts.
-- Run with `npm run test:db`. Everything rolls back.
--
-- User D: c3090000-0000-4000-8000-0000000000d1  target d1 (one paid collection, four Save As copies)
-- User E: c3090000-0000-4000-8000-0000000000e1  targets e1, e2 (paid, failed, and detached attempts)

\set ON_ERROR_STOP on
\set QUIET on

begin;

insert into auth.users (id) values
  ('c3090000-0000-4000-8000-0000000000d1'),
  ('c3090000-0000-4000-8000-0000000000e1');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  ('c3090000-0000-4000-8000-00000000d001', 'c3090000-0000-4000-8000-0000000000d1', 'Copies D1',
   'google_maps', 'https://www.google.com/maps/place/CopiesD1', 'ChIJCopiesD1'),
  ('c3090000-0000-4000-8000-00000000e001', 'c3090000-0000-4000-8000-0000000000e1', 'Paid E1',
   'google_maps', 'https://www.google.com/maps/place/PaidE1', 'ChIJPaidE1'),
  ('c3090000-0000-4000-8000-00000000e002', 'c3090000-0000-4000-8000-0000000000e1', 'Paid E2',
   'google_maps', 'https://www.google.com/maps/place/PaidE2', 'ChIJPaidE2');

-- ---------------------------------------------------------------------------------------------
-- Shawn's reproduction: one paid collection + four Save As copies, then a refresh
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reserved jsonb;
begin
  reserved := public.reserve_ingestion_attempt('c3090000-0000-4000-8000-00000000d001', 'c3090000-0000-4000-8000-0000000000d1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000d1', 'copies-job-1');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000d1',
    '[{"text":"Copied review","rating":5,"source_review_id":"d1"}]'::jsonb, 0,
    '{"placeId":"ChIJCopiesD1","businessName":"Copies D1"}'::jsonb, null);
end $$;
reset role;

-- Save As runs as the signed-in owner, through the real RPC.
set role authenticated;
set request.jwt.claims to '{"sub":"c3090000-0000-4000-8000-0000000000d1"}';
do $$
declare n integer;
begin
  for n in 1..4 loop
    perform public.save_analysis_as('c3090000-0000-4000-8000-00000000d001', 'Copy ' || n);
  end loop;
end $$;
reset role;
set request.jwt.claims to '';

do $$ begin
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3090000-0000-4000-8000-0000000000d1' and is_save_as_copy) = 4,
    'Save As did not create its four copy rows';
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3090000-0000-4000-8000-0000000000d1'
      and started_at > pg_catalog.clock_timestamp() - interval '24 hours') = 5,
    'the copies are not inside the 24-hour window, so this would not reproduce the defect';
end $$;

set role service_role;
do $$
declare reserved jsonb;
begin
  -- Five rows in the window, but only one paid start: the refresh must be allowed.
  reserved := public.reserve_reingestion_attempt('c3090000-0000-4000-8000-00000000d001', 'c3090000-0000-4000-8000-0000000000d1');
  assert (reserved->>'created')::boolean, 'Save As copies blocked a refresh';
  assert reserved->'attempt'->>'attempt_kind' = 'reingest', 'the refresh was not recorded as one';
end $$;
reset role;

-- ---------------------------------------------------------------------------------------------
-- Real paid attempts still count: successes, failed refreshes, and detached (deleted) attempts
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reserved jsonb; n integer;
begin
  -- 1: paid success on e1.
  reserved := public.reserve_ingestion_attempt('c3090000-0000-4000-8000-00000000e001', 'c3090000-0000-4000-8000-0000000000e1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1', 'paid-job-1');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1',
    '[{"text":"Paid review","rating":4,"source_review_id":"e1"}]'::jsonb, 0,
    '{"placeId":"ChIJPaidE1","businessName":"Paid E1"}'::jsonb, null);
  -- 2, 3: failed refreshes on e1 (each still charged).
  for n in 2..3 loop
    reserved := public.reserve_reingestion_attempt('c3090000-0000-4000-8000-00000000e001', 'c3090000-0000-4000-8000-0000000000e1');
    perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1',
      '[]'::jsonb, 0, null, 'PROVIDER_REJECTED');
  end loop;
  -- 4: paid success on e2, which is deleted below (its attempt is kept as a detached audit row).
  reserved := public.reserve_ingestion_attempt('c3090000-0000-4000-8000-00000000e002', 'c3090000-0000-4000-8000-0000000000e1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1', 'paid-job-4');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1',
    '[{"text":"Deleted target review","rating":3,"source_review_id":"e2"}]'::jsonb, 0,
    '{"placeId":"ChIJPaidE2","businessName":"Paid E2"}'::jsonb, null);
end $$;
reset role;

set role authenticated;
set request.jwt.claims to '{"sub":"c3090000-0000-4000-8000-0000000000e1"}';
do $$ begin
  assert public.delete_owned_analysis('c3090000-0000-4000-8000-00000000e002'), 'delete failed';
  -- A free Save As copy of e1 must not change the count either way.
  perform public.save_analysis_as('c3090000-0000-4000-8000-00000000e001', 'E1 copy');
end $$;
reset role;
set request.jwt.claims to '';

do $$ begin
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3090000-0000-4000-8000-0000000000e1' and analysis_target_id is null
      and not is_save_as_copy) = 1, 'the deleted target''s paid attempt was not kept as a detached row';
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3090000-0000-4000-8000-0000000000e1' and status = 'failed') = 2,
    'the failed refreshes were not recorded';
end $$;

set role service_role;
do $$
declare reserved jsonb;
begin
  -- 5: four paid attempts so far (success, two failures, one detached): the fifth is allowed.
  reserved := public.reserve_reingestion_attempt('c3090000-0000-4000-8000-00000000e001', 'c3090000-0000-4000-8000-0000000000e1');
  assert (reserved->>'created')::boolean, 'the fifth paid slot was not available';
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3090000-0000-4000-8000-0000000000e1',
    '[]'::jsonb, 0, null, 'PROVIDER_REJECTED');
  -- 6: refused. Had failed or detached attempts been excluded, this would still be allowed.
  begin
    perform public.reserve_reingestion_attempt('c3090000-0000-4000-8000-00000000e001', 'c3090000-0000-4000-8000-0000000000e1');
    raise exception 'a sixth paid refresh was allowed';
  exception when raise_exception then
    if sqlerrm <> 'INGESTION_START_LIMIT' then raise; end if;
  end;
end $$;
reset role;

do $$ begin
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3090000-0000-4000-8000-0000000000e1' and not is_save_as_copy) = 5,
    'the budget allowed more than five paid attempts';
end $$;

rollback;
\echo 'ok - S3-009 refresh budget: Save As copies are free; paid, failed, and detached attempts count'
