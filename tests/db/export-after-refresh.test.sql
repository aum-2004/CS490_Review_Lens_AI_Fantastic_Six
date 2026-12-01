-- S3-010 x S3-017 database test: after a successful refresh, the CSV export's read returns the
-- promoted current dataset, with each retained, updated, and new review exactly once. Run with
-- `npm run test:db` (from the repository root, for the shared fixture). Everything rolls back.
--
-- The refreshes run through the real S3-009 RPCs and the S3-011 merge (finish_ingestion_attempt).
-- The export is read the way GET .../reviews/export reads it: supabase-review-store listReviews
-- through the owner's RLS session (same columns, target filter, (created_at, id) order, 1,000-row
-- pages until an empty page). tests/unit/app/api/analysis-targets/
-- reviews-export-after-refresh.test.ts runs the real route and CSV builder over the same expected
-- rows (tests/fixtures/export-after-refresh.json).
--
-- User A: c3102222-0000-4000-8000-0000000000a1  targets a1 (refreshed), a2 (same source ids)
-- User B: c3102222-0000-4000-8000-0000000000b1  target b1 (same source ids, another account)

\set ON_ERROR_STOP on
\set QUIET on
\set fixture `cat tests/fixtures/export-after-refresh.json`

\set owner_a 'c3102222-0000-4000-8000-0000000000a1'
\set owner_b 'c3102222-0000-4000-8000-0000000000b1'
\set a1 'c3102222-0000-4000-8000-00000000a001'
\set a2 'c3102222-0000-4000-8000-00000000a002'
\set b1 'c3102222-0000-4000-8000-00000000b001'
\set identity '{"placeId":"ChIJExportA1","businessName":"Export A1"}'

begin;
-- psql variables are not expanded inside DO bodies, so the fixture travels as a setting.
set test.fixture to :'fixture';
select pg_catalog.set_config('test.a1', :'a1', true), pg_catalog.set_config('test.a2', :'a2', true),
  pg_catalog.set_config('test.b1', :'b1', true) \gset

insert into auth.users (id) values (:'owner_a'), (:'owner_b');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  (:'a1', :'owner_a', 'Export A1', 'google_maps', 'https://www.google.com/maps/place/ExportA1', 'ChIJExportA1'),
  (:'a2', :'owner_a', 'Export A2', 'google_maps', 'https://www.google.com/maps/place/ExportA2', 'ChIJExportA2'),
  (:'b1', :'owner_b', 'Export B1', 'google_maps', 'https://www.google.com/maps/place/ExportB1', 'ChIJExportB1');

-- The export's read (supabase-review-store listReviews): one page of the owner's view.
create function pg_temp.export_page(p_target uuid, p_from integer)
returns table (id uuid, analysis_target_id uuid, review_text text, rating numeric,
  source_review_id text, reviewer_name text, review_date timestamptz, review_url text,
  source_metadata jsonb, created_at timestamptz)
language sql stable as $$
  select r.id, r.analysis_target_id, r.review_text, r.rating, r.source_review_id, r.reviewer_name,
    r.review_date, r.review_url, r.source_metadata, r.created_at
  from public.reviews r
  where r.analysis_target_id = p_target
  order by r.created_at asc, r.id asc
  offset p_from limit 1000
$$;

-- Each export, as the owner would receive it, in export order.
create temporary table exports (label text, ord bigint, id uuid, review_text text, rating numeric,
  source_review_id text, reviewer_name text, review_date timestamptz, review_url text,
  primary key (label, ord)) on commit drop;
create temporary table export_pages (label text primary key, next_page_rows bigint, summary_count bigint)
  on commit drop;
grant insert, select on exports, export_pages to authenticated;

-- Expected export rows from the shared fixture, as typed rows.
create temporary view expected as
  select set_name, e.rating, e.text, e."reviewDate"::timestamptz as review_date, e."reviewerName",
    e."sourceReviewId", e."reviewUrl"
  from (values ('before'), ('after')) as s(set_name),
    jsonb_to_recordset(current_setting('test.fixture')::jsonb
      -> case s.set_name when 'before' then 'exportBefore' else 'exportAfter' end)
      as e(rating numeric, text text, "reviewDate" text, "reviewerName" text, "sourceReviewId" text,
        "reviewUrl" text);

-- Records one complete export of a target under `label`, as the calling role sees it: the first
-- page in order, the size of the next page (the store stops at an empty page), and the summary.
create function pg_temp.record_export(p_label text, p_target uuid) returns void
language sql as $$
  insert into exports
    select p_label, p.ordinality, p.id, p.review_text, p.rating, p.source_review_id, p.reviewer_name,
      p.review_date, p.review_url
    from pg_temp.export_page(p_target, 0) with ordinality p;
  insert into export_pages
    select p_label,
      (select count(*) from pg_temp.export_page(p_target,
        (select count(*)::int from exports e where e.label = p_label))),
      (select s.review_count from public.get_review_summary(p_target) s);
$$;

-- ---------------------------------------------------------------------------------------------
-- First collection on A1; the same source ids on A2 (same owner) and B1 (another account).
-- ---------------------------------------------------------------------------------------------
select (public.reserve_ingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as initial_attempt \gset
select (public.bind_ingestion_job(:'initial_attempt', :'owner_a', 'export-job-initial')).id as bound \gset
select (public.finish_ingestion_attempt(:'initial_attempt', :'owner_a',
  (:'fixture'::jsonb)->'initial', 0, :'identity'::jsonb, null)).saved_count as initial_saved \gset

set role authenticated;
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000a1"}';
select count(*) as a2_seeded from public.insert_reviews(:'a2', (
  select jsonb_agg(jsonb_build_object('review_text', 'A2 copy of ' || (r->>'text'), 'rating', r->'rating',
    'source_review_id', r->'source_review_id', 'reviewer_name', r->'reviewer_name', 'review_date', r->'review_date'))
  from jsonb_array_elements((:'fixture'::jsonb)->'initial') r)) \gset
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000b1"}';
select count(*) as b1_seeded from public.insert_reviews(:'b1', (
  select jsonb_agg(jsonb_build_object('review_text', 'B1 copy of ' || (r->>'text'), 'rating', r->'rating',
    'source_review_id', r->'source_review_id', 'reviewer_name', r->'reviewer_name', 'review_date', r->'review_date'))
  from jsonb_array_elements((:'fixture'::jsonb)->'initial') r)) \gset
reset role;
reset request.jwt.claims;


set role authenticated;
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000a1"}';
select pg_temp.record_export('before', :'a1') is null as recorded \gset
reset role;
reset request.jwt.claims;

-- Row versions of A1 after the first collection, and every row of A2 and B1.
create temporary table a1_before on commit drop as
  select id, ctid as row_version, source_review_id, reviewer_name, created_at, updated_at
  from public.reviews where analysis_target_id = :'a1';
create temporary table others_before on commit drop as
  select id, ctid as row_version, analysis_target_id, review_text, rating, source_review_id,
    reviewer_name, review_date, review_url, updated_at
  from public.reviews where analysis_target_id in (:'a2'::uuid, :'b1'::uuid);

-- ---------------------------------------------------------------------------------------------
-- Two successful refreshes (one repeats a review within its batch, the second repeats reviews
-- across refreshes), then a failed refresh.
-- ---------------------------------------------------------------------------------------------
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh1 \gset
select (public.bind_ingestion_job(:'refresh1', :'owner_a', 'export-job-refresh1')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh1', :'owner_a',
  (:'fixture'::jsonb)->'refreshes'->0, 0, :'identity'::jsonb, null)).saved_count as refresh1_saved \gset
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh2 \gset
select (public.bind_ingestion_job(:'refresh2', :'owner_a', 'export-job-refresh2')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh2', :'owner_a',
  (:'fixture'::jsonb)->'refreshes'->1, 0, :'identity'::jsonb, null)).saved_count as refresh2_saved \gset
select pg_catalog.set_config('test.saved', :'initial_saved' || ',' || :'refresh1_saved' || ',' || :'refresh2_saved', true) \gset

set role authenticated;
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000a1"}';
select pg_temp.record_export('after', :'a1') is null as recorded \gset
reset role;
reset request.jwt.claims;

select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh3 \gset
select (public.bind_ingestion_job(:'refresh3', :'owner_a', 'export-job-refresh3')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh3', :'owner_a', '[]'::jsonb, 2, null, 'NO_REVIEWS')).status
  as refresh3_status \gset
select pg_catalog.set_config('test.refresh3_status', :'refresh3_status', true) \gset

set role authenticated;
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000a1"}';
select pg_temp.record_export('after_failure', :'a1') is null as recorded \gset
-- Another account reading A1 the same way sees nothing (RLS); the route already denies it first.
set request.jwt.claims to '{"sub":"c3102222-0000-4000-8000-0000000000b1"}';
select count(*) as foreign_rows from public.reviews where analysis_target_id = :'a1' \gset
reset role;
reset request.jwt.claims;
select pg_catalog.set_config('test.foreign_rows', :'foreign_rows', true) \gset

do $$
declare
  fixture jsonb := current_setting('test.fixture')::jsonb;
  identity_key text;
begin
  -- The export before the refresh is exactly the first collection.
  assert (select count(*) from exports where label = 'before') = 5
    and not exists (
      (select rating, review_text, review_date, reviewer_name, source_review_id, review_url
        from exports where label = 'before')
      except (select rating, text, review_date, "reviewerName", "sourceReviewId", "reviewUrl"
        from expected where set_name = 'before')),
    'the export before the refresh is not the first collection';

  -- [exactly once] Every review of the current dataset appears once: no duplicates, none missing.
  assert (select count(*) from exports where label = 'after') = jsonb_array_length(fixture->'exportAfter'),
    'the export does not have one row per review of the current dataset';
  assert (select count(distinct coalesce(source_review_id, reviewer_name || '|' || review_date)) from exports
    where label = 'after') = (select count(*) from exports where label = 'after'),
    'a review appears more than once in the export';
  assert (select count(distinct id) from exports where label = 'after') = (select count(*) from exports where label = 'after'),
    'a stored review is exported twice';
  assert (select count(*) from export_pages where label = 'after' and next_page_rows = 0) = 1,
    'the export read did not end with an empty page';

  -- [values] The export equals the expected current dataset, both ways: updated reviews carry the
  -- new values, new reviews are present, retained reviews are unchanged.
  assert not exists (
      (select rating, text, review_date, "reviewerName", "sourceReviewId", "reviewUrl"
        from expected where set_name = 'after')
      except (select rating, review_text, review_date, reviewer_name, source_review_id, review_url
        from exports where label = 'after')),
    'an updated, retained, or new review is missing from the export or has stale values';
  assert not exists (
      (select rating, review_text, review_date, reviewer_name, source_review_id, review_url
        from exports where label = 'after')
      except (select rating, text, review_date, "reviewerName", "sourceReviewId", "reviewUrl"
        from expected where set_name = 'after')),
    'the export contains a row that is not in the current dataset';
  assert not exists (select 1 from exports e, jsonb_array_elements_text(fixture->'staleValues') stale(v)
    where e.label = 'after' and (e.review_text = stale.v or e.review_url = stale.v)),
    'the export still shows a value the refresh replaced';

  -- [identity] Updated and retained reviews are the same stored rows (same id); new rows are new.
  assert (select count(*) from exports e join a1_before b using (id) where e.label = 'after') = 5,
    'an updated or retained review lost its row (new id) in the export';
  foreach identity_key in array array(select jsonb_array_elements_text(fixture->'retained')) loop
    assert (select r.ctid = b.row_version and r.updated_at = b.updated_at
      from a1_before b join public.reviews r using (id) where b.source_review_id = identity_key),
      format('retained review %s was rewritten', identity_key);
  end loop;
  assert (select count(*) from a1_before b join public.reviews r using (id)
    where coalesce(b.source_review_id, b.reviewer_name) in ('exp-e3', 'exp-e4', 'Eve')
      and r.updated_at > b.updated_at and r.created_at = b.created_at) = 3,
    'an updated review was not reconciled in place';

  -- The merge reported 5, 2, then 1 new reviews (saved_count counts only new rows).
  assert current_setting('test.saved') = '5,2,1', 'the collections did not save 5, 2, then 1 new reviews';

  -- [summary] The export has as many rows as the persisted dataset and the summary.
  assert (select summary_count from export_pages where label = 'after') = (select count(*) from exports where label = 'after')
    and (select count(*) from public.reviews where analysis_target_id = current_setting('test.a1')::uuid) = 8,
    'the export row count does not match the summary and the stored dataset';

  -- [failed refresh] The export after a failed refresh is identical: same rows, values, and order.
  assert current_setting('test.refresh3_status') = 'failed', 'the third refresh did not fail';
  assert not exists (
      (select ord, id, rating, review_text, review_date, reviewer_name, source_review_id, review_url
        from exports where label = 'after')
      except (select ord, id, rating, review_text, review_date, reviewer_name, source_review_id, review_url
        from exports where label = 'after_failure'))
    and (select count(*) from exports where label = 'after_failure') = 8
    and (select summary_count from export_pages where label = 'after_failure') = 8,
    'a failed refresh changed the export';

  -- [scope] Only A1's reviews; A2 and B1 (same source ids) are untouched and never exported.
  assert not exists (select 1 from exports where review_text like 'A2 copy%' or review_text like 'B1 copy%'),
    'another target''s or account''s review appeared in the export';
  assert not exists (
      (select * from others_before)
      except (select id, ctid, analysis_target_id, review_text, rating, source_review_id, reviewer_name,
        review_date, review_url, updated_at from public.reviews
        where analysis_target_id in (current_setting('test.a2')::uuid, current_setting('test.b1')::uuid)))
    and (select count(*) from others_before) = 10,
    'a refresh of A1 changed another target''s or account''s reviews';
  assert current_setting('test.foreign_rows')::int = 0, 'another account can read A1''s reviews';
end $$;

\echo 'ok - the export after a refresh has each retained, updated, and new review exactly once'

rollback;
