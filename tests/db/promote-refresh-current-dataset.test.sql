-- S3-010 database tests: a successful refresh becomes the current dataset (S3-BR-015) and the review
-- summary represents the accumulated current dataset (S3-BR-019). Run with `npm run test:db`.
-- Everything rolls back. No migration is under test here: these pin the behavior of the S3-009
-- refresh RPCs, the S3-011 merge, and get_review_summary together.
--
-- User A: c3100000-0000-4000-8000-0000000000a1  targets a1 (refreshed), a2 (same source ids)
-- User B: c3100000-0000-4000-8000-0000000000b1  target b1 (same source ids, another account)
--
-- Lifecycle RPCs run as the database owner (the S3-009 and S3-011 tests cover their service_role
-- grants); seeding through insert_reviews and every summary read run as the owning user.
-- Everything is one transaction, so writes are detected by ctid (each UPDATE makes a new row
-- version) and updated_at (clock time of the change).

\set ON_ERROR_STOP on
\set QUIET on

\set owner_a 'c3100000-0000-4000-8000-0000000000a1'
\set owner_b 'c3100000-0000-4000-8000-0000000000b1'
\set a1 'c3100000-0000-4000-8000-00000000a001'
\set a2 'c3100000-0000-4000-8000-00000000a002'
\set b1 'c3100000-0000-4000-8000-00000000b001'
\set identity '{"placeId":"ChIJPromoteA1","businessName":"Promote A1"}'

begin;

insert into auth.users (id) values (:'owner_a'), (:'owner_b');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  (:'a1', :'owner_a', 'Promote A1', 'google_maps', 'https://www.google.com/maps/place/PromoteA1', 'ChIJPromoteA1'),
  (:'a2', :'owner_a', 'Promote A2', 'google_maps', 'https://www.google.com/maps/place/PromoteA2', 'ChIJPromoteA2'),
  (:'b1', :'owner_b', 'Promote B1', 'google_maps', 'https://www.google.com/maps/place/PromoteB1', 'ChIJPromoteB1');
select pg_catalog.set_config('test.a1', :'a1', true), pg_catalog.set_config('test.a2', :'a2', true),
  pg_catalog.set_config('test.b1', :'b1', true) \gset

-- Seed review n (provider field names, as finish_ingestion_attempt receives them). The same n
-- always renders the same JSON, so a repeated review is identical to the stored one.
create temporary table seed (n integer primary key, provider jsonb, api jsonb) on commit drop;
insert into seed
select n,
  jsonb_build_object('text', 'Seed review ' || n, 'rating', 1 + n % 5,
    'source_review_id', 's' || lpad(n::text, 3, '0'), 'reviewer_name', 'Reviewer ' || n,
    'review_date', timestamptz '2026-10-01 00:00:00+00' + n * interval '1 hour',
    'review_url', 'https://maps.example.com/review/' || n, 'source_metadata', jsonb_build_object('seed', n)),
  jsonb_build_object('review_text', 'Seed review ' || n, 'rating', 1 + n % 5,
    'source_review_id', 's' || lpad(n::text, 3, '0'), 'reviewer_name', 'Reviewer ' || n,
    'review_date', timestamptz '2026-10-01 00:00:00+00' + n * interval '1 hour',
    'review_url', 'https://maps.example.com/review/' || n, 'source_metadata', jsonb_build_object('seed', n))
from generate_series(1, 90) n;
grant select on seed to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Seed 100 reviews on A1: a 30-review first collection (below the current provider limit), then 60 reviews with
-- ids and 10 without through the owner review API. Same source ids on A2 and B1 for isolation.
-- ---------------------------------------------------------------------------------------------
select (public.reserve_ingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as initial_attempt \gset
select (public.bind_ingestion_job(:'initial_attempt', :'owner_a', 'promote-job-initial')).id as bound \gset
select (public.finish_ingestion_attempt(:'initial_attempt', :'owner_a',
  (select jsonb_agg(provider order by n) from seed where n <= 30), 0, :'identity'::jsonb, null)).saved_count
  as initial_saved \gset

set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
select count(*) as api_changed from public.insert_reviews(:'a1',
  (select jsonb_agg(api order by n) from seed where n between 31 and 90)
  || (select jsonb_agg(jsonb_build_object('review_text', 'Idless review ' || k, 'rating', 4,
        'reviewer_name', 'Idless ' || k, 'review_date', timestamptz '2026-09-01 00:00:00+00' + k * interval '1 day')
      order by k) from generate_series(1, 10) k)) \gset
select count(*) as a2_seeded from public.insert_reviews(:'a2',
  (select jsonb_agg(api || jsonb_build_object('review_text', 'A2 review ' || n) order by n) from seed where n <= 10)) \gset
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000b1"}';
select count(*) as b1_seeded from public.insert_reviews(:'b1',
  (select jsonb_agg(api || jsonb_build_object('review_text', 'B1 review ' || n) order by n) from seed where n <= 10)) \gset
reset role;
reset request.jwt.claims;

select pg_catalog.set_config('test.initial_saved', :'initial_saved', true),
  pg_catalog.set_config('test.api_changed', :'api_changed', true) \gset
do $$ begin
  assert current_setting('test.initial_saved')::int = 30, 'first collection did not save 30 reviews';
  assert current_setting('test.api_changed')::int = 70, 'owner API seed did not add 70 reviews';
  assert (select count(*) from public.reviews where analysis_target_id = current_setting('test.a1')::uuid) = 100,
    'A1 does not start with 100 reviews';
end $$;

-- Every row of the other target and account, to prove later that no refresh touched them.
create temporary table untouched on commit drop as
  select id, ctid as row_version, analysis_target_id, source_review_id, review_text, rating,
    reviewer_name, review_date, review_url, source_metadata, created_at, updated_at
  from public.reviews where analysis_target_id in (:'a2'::uuid, :'b1'::uuid);
create temporary table original on commit drop as
  select id, ctid as row_version, source_review_id, review_text, rating, reviewer_name, review_date,
    review_url, source_metadata, created_at, updated_at
  from public.reviews where analysis_target_id = :'a1';

-- The summary the owner sees, read the way the workspace reads it (RLS session, get_review_summary).
create temporary table summary_reads (label text primary key, review_count bigint, average_rating numeric)
  on commit drop;
grant insert, select on summary_reads to authenticated;
set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'seed', * from public.get_review_summary(:'a1');
insert into summary_reads select 'a2 before', * from public.get_review_summary(:'a2');
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000b1"}';
insert into summary_reads select 'b1 before', * from public.get_review_summary(:'b1');
reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------------------------
-- [4a] A refresh in progress changes nothing the owner sees.
-- ---------------------------------------------------------------------------------------------
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh1 \gset
select (public.bind_ingestion_job(:'refresh1', :'owner_a', 'promote-job-refresh1')).id as bound \gset
set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'refresh1 running', * from public.get_review_summary(:'a1');
reset role;
reset request.jwt.claims;
do $$ begin
  assert (select review_count from summary_reads where label = 'refresh1 running') = 100
    and (select average_rating from summary_reads where label = 'refresh1 running')
      = (select average_rating from summary_reads where label = 'seed'),
    'a running refresh changed the summary';
  assert not exists (
    (select id, row_version, updated_at from original)
    except (select id, ctid, updated_at from public.reviews where analysis_target_id = current_setting('test.a1')::uuid)
  ), 'a running refresh changed a stored review';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [1] + [2] + [3] A partial refresh: 20 already-saved reviews (edited, null optional fields,
-- unchanged), one review without a source id edited (fingerprint match), and 5 new reviews.
-- ---------------------------------------------------------------------------------------------
create temporary table refresh1_batch (ord integer primary key, item jsonb) on commit drop;
insert into refresh1_batch
  -- s001..s004: text and rating edited at the source.
  select n, provider || jsonb_build_object('text', 'Edited review ' || n, 'rating', 1 + (n + 2) % 5)
  from seed where n between 1 and 4
  -- s005: text edited, and every optional field missing or null: nothing stored may be erased.
  union all select 5, jsonb_build_object('text', 'Edited review 5', 'rating', 1 + 5 % 5,
    'source_review_id', 's005', 'reviewer_name', null, 'review_url', null)
  -- s006: only the URL and metadata changed.
  union all select 6, provider || jsonb_build_object('review_url', 'https://maps.example.com/review/6?v=2',
    'source_metadata', jsonb_build_object('seed', 6, 'refreshed', true)) from seed where n = 6
  -- s007: same text and rating, optional fields omitted: nothing differs, so nothing is written.
  union all select 7, jsonb_build_object('text', 'Seed review 7', 'rating', 1 + 7 % 5, 'source_review_id', 's007')
  -- s008..s020: identical to what is stored.
  union all select n, provider from seed where n between 8 and 20
  -- No source id, author-time tier (same reviewer and time): edited text matches the stored row.
  union all select 21, jsonb_build_object('text', 'Idless review 1, edited', 'rating', 2,
    'reviewer_name', 'Idless 1', 'review_date', timestamptz '2026-09-01 00:00:00+00' + interval '1 day')
  -- Five reviews the dataset has never seen.
  union all select 21 + k, jsonb_build_object('text', 'New review ' || k, 'rating', 5,
    'source_review_id', 'n' || lpad(k::text, 3, '0'), 'reviewer_name', 'Newcomer ' || k,
    'review_date', timestamptz '2026-11-20 00:00:00+00' + k * interval '1 hour')
  from generate_series(1, 5) k;

select (public.finish_ingestion_attempt(:'refresh1', :'owner_a',
  (select jsonb_agg(item order by ord) from refresh1_batch), 1, :'identity'::jsonb, null)).saved_count
  as refresh1_saved \gset
select pg_catalog.set_config('test.refresh1', :'refresh1', true),
  pg_catalog.set_config('test.refresh1_saved', :'refresh1_saved', true) \gset

set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'refresh1', * from public.get_review_summary(:'a1');
reset role;
reset request.jwt.claims;

do $$
declare a1 uuid := current_setting('test.a1')::uuid;
begin
  -- [1] The dataset and the summary are the accumulated union, not the refresh's own batch.
  assert (select count(*) from refresh1_batch) = 26, 'fixture: refresh batch is not 26 reviews';
  assert current_setting('test.refresh1_saved')::int = 5, 'saved_count must count only the 5 new reviews';
  assert (select count(*) from public.reviews where analysis_target_id = a1) = 105,
    'the dataset is not 100 persisted + 5 new';
  assert (select count(*) from original o join public.reviews r using (id)) = 100,
    'a previously persisted review was removed';
  assert (select review_count from summary_reads where label = 'refresh1') = 105,
    'the summary does not show the accumulated 105 reviews';
  assert (select average_rating from summary_reads where label = 'refresh1')
    = (select avg(rating) from public.reviews where analysis_target_id = a1),
    'the summary average is not over the accumulated dataset';
  assert (select status from public.ingestion_attempts where id = current_setting('test.refresh1')::uuid) = 'succeeded'
    and (select id from public.ingestion_attempts where analysis_target_id = a1 and status = 'succeeded'
      order by started_at desc, id desc limit 1) = current_setting('test.refresh1')::uuid,
    'the successful refresh is not the last successful attempt';

  -- Reviews absent from the partial response (s021..s090, id-less 2..10) are current and untouched.
  assert (select count(*) from original o join public.reviews r using (id)
    where (o.source_review_id between 's021' and 's090' or (o.source_review_id is null and o.reviewer_name <> 'Idless 1'))
      and r.ctid = o.row_version and r.updated_at = o.updated_at) = 79,
    'a review absent from the partial response was changed or removed';

  -- [2] Same stable identity, changed fields: updated in place; id and created_at kept.
  assert (select count(*) from original o join public.reviews r using (id)
    where o.source_review_id in ('s001', 's002', 's003', 's004')
      and r.review_text = 'Edited review ' || ltrim(substr(o.source_review_id, 2), '0')
      and r.rating = 1 + (ltrim(substr(o.source_review_id, 2), '0')::int + 2) % 5
      and r.created_at = o.created_at and r.analysis_target_id = a1
      and r.updated_at > o.updated_at) = 4,
    'an edited review was not reconciled in place';
  assert (select count(*) from public.reviews where analysis_target_id = a1
    and source_review_id in ('s001', 's002', 's003', 's004', 's005', 's006', 's007')) = 7,
    'a refreshed review was duplicated';
  -- An incoming null or missing value never erases a stored one.
  assert (select r.review_text = 'Edited review 5' and r.reviewer_name = 'Reviewer 5'
      and r.review_url = 'https://maps.example.com/review/5' and r.review_date = o.review_date
      and r.source_metadata = '{"seed": 5}'::jsonb and r.id = o.id and r.created_at = o.created_at
    from original o join public.reviews r using (id) where o.source_review_id = 's005'),
    'a null or missing incoming field erased stored data';
  assert (select r.review_url = 'https://maps.example.com/review/6?v=2'
      and r.source_metadata = '{"seed": 6, "refreshed": true}'::jsonb and r.review_text = 'Seed review 6'
    from public.reviews r where analysis_target_id = a1 and source_review_id = 's006'),
    'changed URL and metadata were not refreshed';
  -- Unchanged reviews (s007 with omitted fields, s008..s020 identical) are not written at all.
  assert (select count(*) from original o join public.reviews r using (id)
    where o.source_review_id between 's007' and 's020'
      and r.ctid = o.row_version and r.updated_at = o.updated_at and r.reviewer_name = o.reviewer_name) = 14,
    'an unchanged review was rewritten or its updated_at moved';

  -- [3] Without a source id the S3-011 fingerprint (reviewer + time) matched the stored row.
  assert (select r.review_text = 'Idless review 1, edited' and r.rating = 2 and r.source_review_id is null
      and r.created_at = o.created_at and r.updated_at > o.updated_at
    from original o join public.reviews r using (id) where o.reviewer_name = 'Idless 1'),
    'a review without a source id was not reconciled by fingerprint';
  assert (select count(*) from public.reviews where analysis_target_id = a1 and source_review_id is null) = 10,
    'a review without a source id was duplicated';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [5] The same batch again changes nothing: no row is written and the summary is the same.
-- ---------------------------------------------------------------------------------------------
create temporary table after_refresh1 on commit drop as
  select id, ctid as row_version, updated_at from public.reviews where analysis_target_id = :'a1';
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh2 \gset
select (public.bind_ingestion_job(:'refresh2', :'owner_a', 'promote-job-refresh2')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh2', :'owner_a',
  (select jsonb_agg(item order by ord) from refresh1_batch), 0, :'identity'::jsonb, null)).saved_count
  as refresh2_saved \gset
select pg_catalog.set_config('test.refresh2', :'refresh2', true),
  pg_catalog.set_config('test.refresh2_saved', :'refresh2_saved', true) \gset
set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'refresh2', * from public.get_review_summary(:'a1');
reset role;
reset request.jwt.claims;
do $$ begin
  assert current_setting('test.refresh2_saved')::int = 0, 'a repeated batch counted reviews as new';
  assert (select status from public.ingestion_attempts where id = current_setting('test.refresh2')::uuid) = 'succeeded',
    'an all-duplicate refresh did not succeed';
  assert (select count(*) from public.reviews where analysis_target_id = current_setting('test.a1')::uuid) = 105
    and not exists (
      (select id, row_version, updated_at from after_refresh1)
      except (select id, ctid, updated_at from public.reviews where analysis_target_id = current_setting('test.a1')::uuid)
    ), 'repeating the same batch changed the dataset';
  assert (select (review_count, average_rating) from summary_reads where label = 'refresh2')
    = (select (review_count, average_rating) from summary_reads where label = 'refresh1'),
    'repeating the same batch changed the summary';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [4b] A refresh that fails, including one throttled down to no reviews, leaves the dataset and the
-- summary exactly as they were.
-- ---------------------------------------------------------------------------------------------
create temporary table before_failure on commit drop as
  select id, ctid as row_version, source_review_id, review_text, rating, reviewer_name, review_date,
    review_url, source_metadata, created_at, updated_at
  from public.reviews where analysis_target_id = :'a1';
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as failed_refresh \gset
select (public.bind_ingestion_job(:'failed_refresh', :'owner_a', 'promote-job-failed')).id as bound \gset
select pg_catalog.set_config('test.failed_refresh', :'failed_refresh', true),
  pg_catalog.set_config('test.owner_a', :'owner_a', true) \gset
do $$ begin
  -- A "successful" completion with nothing in it cannot promote anything: it is refused.
  begin
    perform public.finish_ingestion_attempt(current_setting('test.failed_refresh')::uuid,
      current_setting('test.owner_a')::uuid, '[]'::jsonb, 0,
      '{"placeId":"ChIJPromoteA1","businessName":"Promote A1"}'::jsonb, null);
    raise exception 'an empty batch completed as a success';
  exception when raise_exception then
    if sqlerrm <> 'Missing verified completion' then raise; end if;
  end;
end $$;
select (public.finish_ingestion_attempt(:'failed_refresh', :'owner_a', '[]'::jsonb, 3, null, 'NO_REVIEWS')).status
  as failed_status \gset
select pg_catalog.set_config('test.failed_status', :'failed_status', true) \gset
set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'after failure', * from public.get_review_summary(:'a1');
reset role;
reset request.jwt.claims;
do $$ begin
  assert current_setting('test.failed_status') = 'failed', 'the refresh did not fail';
  assert not exists (
    (select * from before_failure)
    except (select id, ctid, source_review_id, review_text, rating, reviewer_name, review_date,
      review_url, source_metadata, created_at, updated_at
      from public.reviews where analysis_target_id = current_setting('test.a1')::uuid)
  ) and (select count(*) from public.reviews where analysis_target_id = current_setting('test.a1')::uuid) = 105,
    'a failed refresh changed the dataset';
  assert (select (review_count, average_rating) from summary_reads where label = 'after failure')
    = (select (review_count, average_rating) from summary_reads where label = 'refresh2'),
    'a failed refresh changed the summary';
  assert (select id from public.ingestion_attempts
    where analysis_target_id = current_setting('test.a1')::uuid and status = 'succeeded'
    order by started_at desc, id desc limit 1) = current_setting('test.refresh2')::uuid,
    'a failed refresh replaced the last successful attempt';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [5] A later refresh keeps accumulating. A review repeated within one batch takes its last
-- occurrence; the id-less reviews it repeats unchanged are not written.
-- ---------------------------------------------------------------------------------------------
create temporary table before_refresh3 on commit drop as
  select id, ctid as row_version, updated_at, source_review_id, reviewer_name
  from public.reviews where analysis_target_id = :'a1';
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh3 \gset
select (public.bind_ingestion_job(:'refresh3', :'owner_a', 'promote-job-refresh3')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh3', :'owner_a', jsonb_build_array(
    (select provider || '{"text":"Interim edit 10"}'::jsonb from seed where n = 10),
    jsonb_build_object('text', 'Idless review 2', 'rating', 4, 'reviewer_name', 'Idless 2',
      'review_date', timestamptz '2026-09-01 00:00:00+00' + interval '2 days'),
    jsonb_build_object('text', 'Second refresh new 1', 'rating', 3, 'source_review_id', 'm001'),
    jsonb_build_object('text', 'Second refresh new 2', 'rating', 4, 'source_review_id', 'm002'),
    (select provider || '{"text":"Final edit 10","rating":1}'::jsonb from seed where n = 10)
  ), 0, :'identity'::jsonb, null)).saved_count as refresh3_saved \gset
select pg_catalog.set_config('test.refresh3_saved', :'refresh3_saved', true) \gset
set role authenticated;
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'refresh3', * from public.get_review_summary(:'a1');
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000a1"}';
insert into summary_reads select 'a2 after', * from public.get_review_summary(:'a2');
set request.jwt.claims to '{"sub":"c3100000-0000-4000-8000-0000000000b1"}';
insert into summary_reads select 'b1 after', * from public.get_review_summary(:'b1');
reset role;
reset request.jwt.claims;
do $$
declare a1 uuid := current_setting('test.a1')::uuid;
begin
  assert current_setting('test.refresh3_saved')::int = 2, 'the second refresh did not add exactly 2 reviews';
  assert (select count(*) from public.reviews where analysis_target_id = a1) = 107
    and (select review_count from summary_reads where label = 'refresh3') = 107,
    'successive refreshes did not accumulate to 107 reviews';
  assert (select average_rating from summary_reads where label = 'refresh3')
    = (select avg(rating) from public.reviews where analysis_target_id = a1),
    'the summary average is not over the accumulated dataset';
  assert (select r.review_text = 'Final edit 10' and r.rating = 1 and r.id = b.id
    from before_refresh3 b join public.reviews r using (id) where b.source_review_id = 's010'),
    'the last occurrence in a batch did not win';
  assert (select count(*) from public.reviews where analysis_target_id = a1 and source_review_id = 's010') = 1,
    'a review repeated within a batch was duplicated';
  assert (select r.ctid = b.row_version and r.updated_at = b.updated_at
    from before_refresh3 b join public.reviews r using (id) where b.reviewer_name = 'Idless 2'),
    'an unchanged review without a source id was rewritten';
  -- Everything not in this batch, including all of refresh1's work, is still current.
  assert (select count(*) from before_refresh3 b join public.reviews r using (id)
    where b.source_review_id is distinct from 's010' and r.ctid = b.row_version) = 104,
    'a review absent from the second refresh was changed';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [6] Other targets and accounts, holding the same source ids, were never touched.
-- ---------------------------------------------------------------------------------------------
do $$ begin
  assert (select count(*) from untouched) = 20, 'fixture: expected 10 reviews each on A2 and B1';
  assert not exists (
    (select * from untouched)
    except (select id, ctid, analysis_target_id, source_review_id, review_text, rating, reviewer_name,
      review_date, review_url, source_metadata, created_at, updated_at
      from public.reviews where analysis_target_id in (current_setting('test.a2')::uuid, current_setting('test.b1')::uuid))
  ) and (select count(*) from public.reviews
    where analysis_target_id in (current_setting('test.a2')::uuid, current_setting('test.b1')::uuid)) = 20,
    'a refresh of A1 changed another target''s or account''s reviews';
  assert (select (review_count, average_rating) from summary_reads where label = 'a2 after')
      = (select (review_count, average_rating) from summary_reads where label = 'a2 before')
    and (select (review_count, average_rating) from summary_reads where label = 'b1 after')
      = (select (review_count, average_rating) from summary_reads where label = 'b1 before')
    and (select review_count from summary_reads where label = 'a2 after') = 10,
    'a refresh of A1 changed another target''s summary';
end $$;

\echo 'ok - S3-010 a successful refresh is the accumulated current dataset; failures change nothing'

rollback;
