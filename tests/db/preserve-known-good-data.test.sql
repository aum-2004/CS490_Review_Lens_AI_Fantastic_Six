-- S3-012 database tests: a failed refresh never destroys or changes the last known-good review
-- dataset (S3-BR-016). Run with `npm run test:db`. Everything rolls back.
--
-- Each failure goes through the real lifecycle RPCs as service_role (the app's ingestion admin
-- client). After every failure, pg_temp.assert_known_good checks that the target's reviews are
-- byte-for-byte identical (every column, including the generated fingerprint and updated_at, and
-- the physical row version, so even a no-op rewrite is caught), and that the summary, the last
-- successful collection, the target row, Q&A history, and another target's reviews are unchanged.
--
-- User F: c3120000-0000-4000-8000-0000000000f1  targets f1 (refreshed), f2 (same owner, untouched)

\set ON_ERROR_STOP on
\set QUIET on

begin;

insert into auth.users (id) values ('c3120000-0000-4000-8000-0000000000f1');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  ('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1', 'Known good F1',
   'google_maps', 'https://www.google.com/maps/place/KnownGoodF1', 'ChIJKnownGoodF1'),
  ('c3120000-0000-4000-8000-00000000f002', 'c3120000-0000-4000-8000-0000000000f1', 'Other F2',
   'google_maps', 'https://www.google.com/maps/place/OtherF2', 'ChIJOtherF2');

-- ---------------------------------------------------------------------------------------------
-- The last known-good dataset: a first collection, then a successful refresh (paid starts 1, 2)
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reserved jsonb;
begin
  reserved := public.reserve_ingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1', 'kg-initial');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[{"text":"Warm bread","rating":5,"source_review_id":"k1","reviewer_name":"Ana","review_date":"2026-10-01T10:00:00Z","review_url":"https://maps.google.com/review/k1","source_metadata":{"likes":2}},
      {"text":"Slow queue","rating":2,"source_review_id":"k2"},
      {"text":"Lovely staff","rating":4,"reviewer_name":"Bo","review_date":"2026-10-02T10:00:00Z"}]'::jsonb,
    0, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);

  reserved := public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1', 'kg-refresh-ok');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[{"text":"Warm bread, edited","rating":4,"source_review_id":"k1"},
      {"text":"Great coffee","rating":5,"source_review_id":"k3"}]'::jsonb,
    1, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
  perform set_config('test.good_attempt', reserved->'attempt'->>'id', true);
end $$;
reset role;

-- Q&A history and another target of the same owner, which no refresh of f1 may touch.
insert into public.review_qa_exchanges (analysis_target_id, question, outcome, answer, cited_review_ids, prompt_version)
select 'c3120000-0000-4000-8000-00000000f001', 'How is the bread?', 'answered', 'Warm, per one review.',
  array[review.id], 'test-v1'
from public.reviews review
where review.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001' and review.source_review_id = 'k1';
insert into public.reviews (analysis_target_id, review_text, rating, source_review_id) values
  ('c3120000-0000-4000-8000-00000000f002', 'Other target review', 3, 'k1');

do $$ begin
  assert (select count(*) from public.reviews where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 4,
    'fixture: the known-good dataset should hold 4 reviews';
end $$;

-- ---------------------------------------------------------------------------------------------
-- Snapshot of everything a failed refresh must leave unchanged
-- ---------------------------------------------------------------------------------------------
create temporary table known_good_reviews on commit drop as
  select review.ctid::text as row_version, review.id, review::text as full_row
  from public.reviews review
  where review.analysis_target_id in ('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-00000000f002');

set request.jwt.claims to '{"sub":"c3120000-0000-4000-8000-0000000000f1"}';
create temporary table known_good_state on commit drop as select
  (select target::text from public.analysis_targets target
    where target.id = 'c3120000-0000-4000-8000-00000000f001') as target_row,
  (select pg_catalog.string_agg(exchange::text, '|' order by exchange.id) from public.review_qa_exchanges exchange
    where exchange.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') as qa_rows,
  (select row(attempt.id, attempt.finished_at, attempt.saved_count, attempt.skipped_count,
      attempt.verified_identity, attempt.identity_basis)::text
    from public.ingestion_attempts attempt
    where attempt.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001' and attempt.status = 'succeeded'
    order by attempt.started_at desc, attempt.id desc limit 1) as last_success,
  (select summary::text from public.get_review_summary('c3120000-0000-4000-8000-00000000f001') summary) as summary;
set request.jwt.claims to '';

do $$ begin
  assert (select last_success from known_good_state) like '(' || current_setting('test.good_attempt') || ',%',
    'fixture: the known-good baseline should be the successful refresh';
  assert (select summary from known_good_state) = '(4,3.7500000000000000)',
    'fixture: unexpected known-good summary';
end $$;

create function pg_temp.assert_known_good(label text) returns void language plpgsql as $$
declare current_summary text;
begin
  assert (select count(*) from public.reviews
    where analysis_target_id in ('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-00000000f002'))
    = (select count(*) from known_good_reviews), label || ': a review was added or removed';
  assert not exists (
    (select row_version, id, full_row from known_good_reviews)
    except
    (select review.ctid::text, review.id, review::text from public.reviews review
      where review.analysis_target_id in ('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-00000000f002'))
  ), label || ': a stored review was changed, rewritten, or removed';
  assert (select target::text from public.analysis_targets target
    where target.id = 'c3120000-0000-4000-8000-00000000f001') = (select target_row from known_good_state),
    label || ': the analysis target row changed';
  assert (select pg_catalog.string_agg(exchange::text, '|' order by exchange.id) from public.review_qa_exchanges exchange
    where exchange.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = (select qa_rows from known_good_state),
    label || ': Q&A history changed';
  assert (select row(attempt.id, attempt.finished_at, attempt.saved_count, attempt.skipped_count,
      attempt.verified_identity, attempt.identity_basis)::text
    from public.ingestion_attempts attempt
    where attempt.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001' and attempt.status = 'succeeded'
    order by attempt.started_at desc, attempt.id desc limit 1) = (select last_success from known_good_state),
    label || ': the last successful collection (the last-refreshed time and its counts) changed';
  -- The summary exactly as the workspace reads it (get_review_summary for the owner).
  perform pg_catalog.set_config('request.jwt.claims', '{"sub":"c3120000-0000-4000-8000-0000000000f1"}', true);
  select summary::text into current_summary
    from public.get_review_summary('c3120000-0000-4000-8000-00000000f001') summary;
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  assert current_summary = (select summary from known_good_state), label || ': the review summary changed';
end $$;

create function pg_temp.assert_attempt(attempt_id uuid, expected_status text, expected_error text, label text)
returns void language plpgsql as $$
declare attempt public.ingestion_attempts;
begin
  select * into strict attempt from public.ingestion_attempts where id = attempt_id;
  assert attempt.status = expected_status, label || ': attempt status is ' || attempt.status;
  assert attempt.error_code is not distinct from expected_error,
    label || ': attempt error code is ' || coalesce(attempt.error_code, 'null');
  assert attempt.attempt_kind = 'reingest', label || ': the attempt is no longer a refresh';
  assert attempt.analysis_target_id = 'c3120000-0000-4000-8000-00000000f001' and not attempt.is_save_as_copy,
    label || ': the attempt moved or became a copy row';
  assert attempt.saved_count = 0, label || ': a failed or unfinished attempt reports saved reviews';
  assert (attempt.finished_at is null) = (expected_status = 'processing'), label || ': wrong finish time';
  if expected_status = 'failed' then
    assert attempt.verified_identity is null and attempt.identity_basis is null,
      label || ': a failed attempt recorded a verified identity';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. An error DURING the merge rolls back every partial write (paid start 3)
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reserved jsonb;
begin
  reserved := public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1', 'kg-midmerge');
  perform set_config('test.midmerge', reserved->'attempt'->>'id', true);
end $$;
reset role;

-- Control: the valid prefix of the batch below DOES write (an update, an insert, and an adoption
-- of the id-less review). It is rolled back here on purpose. Without it, the next check could pass
-- because nothing was ever written, not because the failure rolled the writes back.
do $$
declare
  prefix constant jsonb := '[{"text":"Warm bread, edited again","rating":3,"source_review_id":"k1"},
    {"text":"Brand new pastry","rating":5,"source_review_id":"k9"},
    {"text":"Lovely staff","rating":4,"reviewer_name":"Bo","review_date":"2026-10-02T10:00:00Z","source_review_id":"k-bo"}]';
begin
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      prefix, 0, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
    assert (select count(*) from public.reviews where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 5,
      'control: the prefix did not insert';
    assert (select count(*) from known_good_reviews known
      join public.reviews review on review.id = known.id
      where review.ctid::text <> known.row_version) = 2, 'control: the prefix did not update and adopt';
    raise exception 'control rollback' using errcode = 'T3012';
  exception when sqlstate 'T3012' then null;
  end;
end $$;
do $$ begin perform pg_temp.assert_known_good('after the control rollback'); end $$;

-- The same batch with an invalid fourth row. finish_ingestion_attempt validates sizes and identity
-- up front but leaves per-row value rules to the reviews table, so this row fails inside
-- merge_target_reviews AFTER the first three rows were written. PostgREST runs the RPC as one
-- transaction; the subtransaction here rolls back the same way.
set role service_role;
do $$
begin
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      '[{"text":"Warm bread, edited again","rating":3,"source_review_id":"k1"},
        {"text":"Brand new pastry","rating":5,"source_review_id":"k9"},
        {"text":"Lovely staff","rating":4,"reviewer_name":"Bo","review_date":"2026-10-02T10:00:00Z","source_review_id":"k-bo"},
        {"text":"Impossible rating","rating":7,"source_review_id":"k10"},
        {"text":"After the bad row","rating":4,"source_review_id":"k11"}]'::jsonb,
      0, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
    raise exception 'a batch with an invalid row was completed';
  exception when check_violation then null;
  end;
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after an error mid-merge'); end $$;
-- A storage error is not a provider failure: the paid result can still be retrieved, so the attempt
-- stays processing (the next status check retries the whole completion). It holds the active-run
-- slot, so a second refresh cannot start meanwhile.
do $$ begin perform pg_temp.assert_attempt(current_setting('test.midmerge')::uuid, 'processing', null, 'after an error mid-merge'); end $$;
set role service_role;
do $$ begin
  begin
    perform public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
    raise exception 'a second refresh started while the first could still complete';
  exception when raise_exception then
    if sqlerrm <> 'REINGEST_IN_PROGRESS' then raise; end if;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------------------------
-- 2. Invalid completions are refused before any write
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reviews31 jsonb;
begin
  -- An identity that does not match the stored Place ID.
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      '[{"text":"Wrong business","rating":5,"source_review_id":"x1"}]'::jsonb, 0,
      '{"placeId":"ChIJSomewhereElse","businessName":"Elsewhere"}'::jsonb, null);
    raise exception 'a mismatched identity was completed';
  exception when raise_exception then
    if sqlerrm <> 'Identity mismatch' then raise; end if;
  end;
  -- A result over the 30-review request limit.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('text', 'Over limit ' || n, 'rating', 4,
    'source_review_id', 'over-' || n)) into reviews31 from pg_catalog.generate_series(1, 31) n;
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      reviews31, 0, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
    raise exception 'an over-limit result was completed';
  exception when invalid_parameter_value then
    if sqlerrm <> 'INGESTION_RESULT_LIMIT' then raise; end if;
  end;
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after refused completions'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.midmerge')::uuid, 'processing', null, 'after refused completions'); end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Recording the failure: a lookup failure is not recorded, a failed recording changes nothing,
--    and a recorded failure releases the active-run slot
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare attempt public.ingestion_attempts;
begin
  -- A transient lookup failure is not evidence that the paid job failed: nothing is recorded.
  attempt := public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[]'::jsonb, 0, null, 'PROVIDER_TIMEOUT');
  assert attempt.status = 'processing', 'a transient lookup failure ended the attempt';
  -- The recording step itself errors: reviews on a failure, then an invalid skipped count.
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      '[{"text":"Must not save","rating":2,"source_review_id":"k12"}]'::jsonb, 0, null, 'INGESTION_FAILED');
    raise exception 'a failure was recorded together with reviews';
  exception when raise_exception then
    if sqlerrm <> 'Failed attempt cannot save reviews' then raise; end if;
  end;
  begin
    perform public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      '[]'::jsonb, -1, null, 'INGESTION_FAILED');
    raise exception 'an invalid failure record was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Invalid completion' then raise; end if;
  end;
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after failed failure recordings'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.midmerge')::uuid, 'processing', null, 'after failed failure recordings'); end $$;

set role service_role;
do $$
declare attempt public.ingestion_attempts;
begin
  attempt := public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[]'::jsonb, 3, null, 'INGESTION_FAILED');
  assert attempt.status = 'failed' and attempt.error_code = 'INGESTION_FAILED', 'the provider failure was not recorded';
  -- Replaying the recording (a retried request) returns the terminal row unchanged.
  attempt := public.finish_ingestion_attempt(current_setting('test.midmerge')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[{"text":"Late replay","rating":5,"source_review_id":"k13"}]'::jsonb, 0,
    '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
  assert attempt.status = 'failed', 'a replay turned the failed attempt into a success';
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after a recorded refresh failure'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.midmerge')::uuid, 'failed', 'INGESTION_FAILED', 'after a recorded refresh failure'); end $$;

-- Attempt status and dataset are separate: the latest attempt is the failed refresh, while the
-- target's current dataset is still the one the last success produced.
do $$ begin
  assert (select status from public.latest_ingestion_attempts
    where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 'failed', 'the latest attempt is not the failed refresh';
  assert (select state from public.analysis_target_ingestion_status
    where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 'failed', 'the status view does not report the failed refresh';
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. The slot is released: an empty provider result on the next refresh is a failure (paid start 4)
-- ---------------------------------------------------------------------------------------------
set role service_role;
do $$
declare reserved jsonb; attempt public.ingestion_attempts;
begin
  reserved := public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  assert (reserved->>'created')::boolean and reserved->'attempt'->>'attempt_kind' = 'reingest',
    'a recorded failure did not release the active-run slot';
  perform set_config('test.empty', reserved->'attempt'->>'id', true);
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1', 'kg-empty');
  -- An empty "success" is refused: it can never stand in for the dataset.
  begin
    perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
      '[]'::jsonb, 0, '{"placeId":"ChIJKnownGoodF1","businessName":"Known Good F1"}'::jsonb, null);
    raise exception 'an empty result was completed as a success';
  exception when raise_exception then
    if sqlerrm <> 'Missing verified completion' then raise; end if;
  end;
  -- The app records it as NO_REVIEWS (here: two unusable records were skipped).
  attempt := public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[]'::jsonb, 2, null, 'NO_REVIEWS');
  assert attempt.skipped_count = 2, 'the failed attempt lost its skipped count';
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after an empty provider result'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.empty')::uuid, 'failed', 'NO_REVIEWS', 'after an empty provider result'); end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Save As after failed refreshes copies the known-good dataset and is not charged
-- ---------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claims to '{"sub":"c3120000-0000-4000-8000-0000000000f1"}';
do $$
declare copy_id uuid; n integer;
begin
  for n in 1..2 loop
    copy_id := public.save_analysis_as('c3120000-0000-4000-8000-00000000f001', 'Known good copy ' || n);
    assert (select pg_catalog.array_agg(review_text order by review_text) from public.reviews where analysis_target_id = copy_id)
      = (select pg_catalog.array_agg(review_text order by review_text) from public.reviews
          where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001'),
      'Save As did not copy the known-good dataset';
    assert (select status from public.latest_ingestion_attempts where analysis_target_id = copy_id) = 'succeeded',
      'the copy inherited the failed refresh';
  end loop;
end $$;
reset role;
set request.jwt.claims to '';
do $$ begin perform pg_temp.assert_known_good('after Save As'); end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. A provider rejection at start is recorded (paid start 5); failed refreshes are charged, Save
--    As copies are not
-- ---------------------------------------------------------------------------------------------
do $$ begin
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3120000-0000-4000-8000-0000000000f1'
      and started_at > pg_catalog.clock_timestamp() - interval '24 hours') = 6,
    'fixture: four paid attempts and two copies should be inside the window';
end $$;
set role service_role;
do $$
declare reserved jsonb;
begin
  -- Six rows in the window, four of them paid: the fifth paid start is allowed.
  reserved := public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  assert (reserved->>'created')::boolean, 'Save As copies were charged to the refresh budget';
  perform set_config('test.rejected', reserved->'attempt'->>'id', true);
  -- Unbound: the provider rejected the submission (beginIngestion records it without a job id).
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, 'c3120000-0000-4000-8000-0000000000f1',
    '[]'::jsonb, 0, null, 'PROVIDER_REJECTED');
  -- The sixth is refused: each failed refresh used a paid start.
  begin
    perform public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
    raise exception 'failed refreshes were refunded';
  exception when raise_exception then
    if sqlerrm <> 'INGESTION_START_LIMIT' then raise; end if;
  end;
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after a provider rejection and the budget refusal'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.rejected')::uuid, 'failed', 'PROVIDER_REJECTED', 'after a provider rejection'); end $$;
do $$ begin
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3120000-0000-4000-8000-0000000000f1' and attempt_kind = 'reingest' and status = 'failed') = 3,
    'the failed refreshes were not all recorded';
  assert (select count(*) from public.ingestion_attempts
    where owner_id = 'c3120000-0000-4000-8000-0000000000f1' and not is_save_as_copy) = 5,
    'the refused refresh created an attempt';
end $$;

-- ---------------------------------------------------------------------------------------------
-- 7. The failure recording itself never lands: the unbound attempt becomes a billing hold, and
--    the dataset is still untouched and readable by the owner
-- ---------------------------------------------------------------------------------------------
update public.ingestion_attempts set started_at = started_at - interval '25 hours'
  where owner_id = 'c3120000-0000-4000-8000-0000000000f1';
set role service_role;
do $$
declare reserved jsonb; expired public.ingestion_attempts;
begin
  reserved := public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
  perform set_config('test.unrecorded', reserved->'attempt'->>'id', true);
end $$;
reset role;
-- Admin fixture: no failure was recorded and the binding window passed (S1-023 expiry).
update public.ingestion_attempts set started_at = pg_catalog.clock_timestamp() - interval '2 minutes'
  where id = current_setting('test.unrecorded')::uuid;
set role service_role;
do $$
declare expired public.ingestion_attempts;
begin
  expired := public.expire_unbound_ingestion_attempt(current_setting('test.unrecorded')::uuid, 'c3120000-0000-4000-8000-0000000000f1');
  assert expired.status = 'failed' and expired.error_code = 'SUBMISSION_UNCERTAIN', 'the unrecorded start did not expire';
  begin
    perform public.reserve_reingestion_attempt('c3120000-0000-4000-8000-00000000f001', 'c3120000-0000-4000-8000-0000000000f1');
    raise exception 'a refresh started over a billing hold';
  exception when raise_exception then
    if sqlerrm <> 'REINGEST_BLOCKED' then raise; end if;
  end;
end $$;
reset role;
do $$ begin perform pg_temp.assert_known_good('after an unrecorded start failure'); end $$;
do $$ begin perform pg_temp.assert_attempt(current_setting('test.unrecorded')::uuid, 'failed', 'SUBMISSION_UNCERTAIN', 'after an unrecorded start failure'); end $$;

-- The owner still reads the whole known-good dataset under RLS (the review browser, Q&A context and
-- export all read these rows), and the summary RPC returns the known-good figures.
set role authenticated;
set request.jwt.claims to '{"sub":"c3120000-0000-4000-8000-0000000000f1"}';
do $$ begin
  assert (select count(*) from public.reviews where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 4,
    'the owner cannot read the known-good reviews after failed refreshes';
  assert (select summary::text from public.get_review_summary('c3120000-0000-4000-8000-00000000f001') summary)
    = '(4,3.7500000000000000)', 'the owner summary changed after failed refreshes';
  assert (select count(*) from public.review_qa_exchanges where analysis_target_id = 'c3120000-0000-4000-8000-00000000f001') = 1,
    'the owner lost Q&A history after failed refreshes';
end $$;
reset role;
set request.jwt.claims to '';

rollback;
\echo 'ok - S3-012 failed refreshes: dataset, summary, last success, target, and Q&A unchanged; mid-merge errors roll back; slot and budget'
