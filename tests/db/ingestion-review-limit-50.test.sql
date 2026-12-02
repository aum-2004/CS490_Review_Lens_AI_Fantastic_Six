-- Verify the independent database completion boundary for initial ingestion and reingestion.
-- Fifty reviews are accepted; 51 are rejected without partial insertion, and the still-processing
-- attempt can be retried with a valid complete result. Everything rolls back.

\set ON_ERROR_STOP on
\set QUIET on

begin;

insert into auth.users (id) values ('c3140000-0000-4000-8000-0000000000f1');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id)
values ('c3140000-0000-4000-8000-00000000f001', 'c3140000-0000-4000-8000-0000000000f1',
  'Review limit target', 'google_maps', 'https://www.google.com/maps/place/ReviewLimit', 'ChIJReviewLimit');

set role service_role;
do $$
declare
  reserved jsonb;
  attempt_id uuid;
  attempt public.ingestion_attempts;
  reviews_51 jsonb;
begin
  -- Initial ingestion: the 51-row completion is rejected atomically, then 50 complete.
  reserved := public.reserve_ingestion_attempt(
    'c3140000-0000-4000-8000-00000000f001', 'c3140000-0000-4000-8000-0000000000f1');
  attempt_id := (reserved->'attempt'->>'id')::uuid;
  perform public.bind_ingestion_job(attempt_id, 'c3140000-0000-4000-8000-0000000000f1', 'limit-initial');
  select jsonb_agg(jsonb_build_object(
    'text', 'Initial review ' || n, 'rating', 1 + n % 5, 'source_review_id', 'initial-' || n
  ) order by n) into reviews_51 from generate_series(1, 51) n;

  begin
    perform public.finish_ingestion_attempt(attempt_id, 'c3140000-0000-4000-8000-0000000000f1',
      reviews_51, 0, '{"placeId":"ChIJReviewLimit","businessName":"Review Limit"}'::jsonb, null);
    raise exception 'initial 51-review completion was accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'INGESTION_RESULT_LIMIT' then raise; end if;
  end;
  select * into attempt from public.ingestion_attempts where id = attempt_id;
  assert attempt.status = 'processing', 'rejected initial completion changed the attempt state';
  perform set_config('test.initial_review_limit_attempt', attempt_id::text, true);
end $$;
reset role;

do $$ begin
  assert not exists (select 1 from public.reviews
    where analysis_target_id = 'c3140000-0000-4000-8000-00000000f001'),
    'rejected initial completion inserted a partial batch';
end $$;

set role service_role;
do $$
declare
  attempt public.ingestion_attempts;
  reviews_50 jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'text', 'Initial review ' || n, 'rating', 1 + n % 5, 'source_review_id', 'initial-' || n
  ) order by n) into reviews_50 from generate_series(1, 50) n;
  attempt := public.finish_ingestion_attempt(current_setting('test.initial_review_limit_attempt')::uuid,
    'c3140000-0000-4000-8000-0000000000f1',
    reviews_50, 0, '{"placeId":"ChIJReviewLimit","businessName":"Review Limit"}'::jsonb, null);
  assert attempt.status = 'succeeded' and attempt.saved_count = 50,
    'initial completion did not accept and save exactly 50 reviews';
end $$;
reset role;

do $$ begin
  assert (select count(*) from public.reviews
    where analysis_target_id = 'c3140000-0000-4000-8000-00000000f001') = 50,
    'initial completion did not persist all 50 reviews';
end $$;

set role service_role;
do $$
declare
  reserved jsonb;
  attempt_id uuid;
  attempt public.ingestion_attempts;
  reviews_50 jsonb;
  reviews_51 jsonb;
begin
  -- Reingestion: the 51-row result cannot change the saved dataset; a 50-row refresh merges.
  reserved := public.reserve_reingestion_attempt(
    'c3140000-0000-4000-8000-00000000f001', 'c3140000-0000-4000-8000-0000000000f1');
  attempt_id := (reserved->'attempt'->>'id')::uuid;
  perform public.bind_ingestion_job(attempt_id, 'c3140000-0000-4000-8000-0000000000f1', 'limit-refresh');
  select jsonb_agg(jsonb_build_object(
    'text', 'Refresh review ' || n, 'rating', 1 + n % 5, 'source_review_id', 'refresh-' || n
  ) order by n) into reviews_50 from generate_series(1, 50) n;
  select jsonb_agg(jsonb_build_object(
    'text', 'Refresh review ' || n, 'rating', 1 + n % 5, 'source_review_id', 'refresh-' || n
  ) order by n) into reviews_51 from generate_series(1, 51) n;

  begin
    perform public.finish_ingestion_attempt(attempt_id, 'c3140000-0000-4000-8000-0000000000f1',
      reviews_51, 0, '{"placeId":"ChIJReviewLimit","businessName":"Review Limit"}'::jsonb, null);
    raise exception 'reingestion 51-review completion was accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'INGESTION_RESULT_LIMIT' then raise; end if;
  end;
  select * into attempt from public.ingestion_attempts where id = attempt_id;
  assert attempt.status = 'processing', 'rejected refresh changed the attempt state';
  perform set_config('test.refresh_review_limit_attempt', attempt_id::text, true);
end $$;
reset role;

do $$ begin
  assert (select count(*) from public.reviews
    where analysis_target_id = 'c3140000-0000-4000-8000-00000000f001') = 50,
    'rejected refresh changed the saved dataset';
  assert not exists (select 1 from public.reviews
    where analysis_target_id = 'c3140000-0000-4000-8000-00000000f001'
      and source_review_id like 'refresh-%'), 'rejected refresh inserted a partial batch';
end $$;

set role service_role;
do $$
declare
  attempt public.ingestion_attempts;
  reviews_50 jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'text', 'Refresh review ' || n, 'rating', 1 + n % 5, 'source_review_id', 'refresh-' || n
  ) order by n) into reviews_50 from generate_series(1, 50) n;
  attempt := public.finish_ingestion_attempt(current_setting('test.refresh_review_limit_attempt')::uuid,
    'c3140000-0000-4000-8000-0000000000f1',
    reviews_50, 0, '{"placeId":"ChIJReviewLimit","businessName":"Review Limit"}'::jsonb, null);
  assert attempt.status = 'succeeded' and attempt.saved_count = 50,
    'reingestion did not accept and save exactly 50 new reviews';
end $$;
reset role;

do $$ begin
  assert (select count(*) from public.reviews
    where analysis_target_id = 'c3140000-0000-4000-8000-00000000f001') = 100,
    'successful refresh did not preserve 50 old reviews and add 50 new reviews';
end $$;
reset role;

rollback;
