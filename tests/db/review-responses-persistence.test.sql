-- S3-G-001 database tests: review responses persist securely within the owning analysis, with
-- database-enforced association, text, lifecycle and privileges, and survive the existing review
-- lifecycle (refresh, failed refresh, duplicate re-ingestion, Save As, analysis delete).
-- Run with `npm run test:db`. Everything is one transaction and rolls back.
--
-- User A: b6100000-0000-4000-8000-0000000000a1  targets a1 (refreshed, Save As source), a2 (deleted)
-- User B: b6100000-0000-4000-8000-0000000000b1  target b1
--
-- Review lifecycle RPCs run as the database owner, as in the S3-009/S3-010 tests (their service_role
-- grants are covered there). Every response read and write runs as an authenticated user through RLS,
-- except the section that proves the trigger also binds privileged roles.

\set ON_ERROR_STOP on
\set QUIET on

\set owner_a 'b6100000-0000-4000-8000-0000000000a1'
\set owner_b 'b6100000-0000-4000-8000-0000000000b1'
\set a1 'b6100000-0000-4000-8000-00000000a001'
\set a2 'b6100000-0000-4000-8000-00000000a002'
\set b1 'b6100000-0000-4000-8000-00000000b001'
\set r_a2 'b6100000-0000-4000-8000-0000000002a2'
\set r_b1 'b6100000-0000-4000-8000-0000000002b1'
\set r_a2_free 'b6100000-0000-4000-8000-0000000003a2'
\set identity '{"placeId":"ChIJResponseA1","businessName":"Response A1"}'

begin;

-- Fails the test unless the statement raises the given SQLSTATE. p_name, when given, must equal the
-- violated constraint (23xxx) or the message (P0001). Runs with the caller's role, so RLS applies.
create function pg_temp.expect_error(p_sql text, p_state text, p_label text, p_name text default null)
returns void language plpgsql as $$
declare
  got_state text;
  got_constraint text;
  got_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics got_state = returned_sqlstate, got_constraint = constraint_name,
      got_message = message_text;
    if got_state is distinct from p_state or (p_name is not null and p_name is distinct from
        case when got_state = 'P0001' then got_message else got_constraint end) then
      raise exception '%: expected % %, got % % (%)', p_label, p_state, coalesce(p_name, ''),
        got_state, coalesce(nullif(got_constraint, ''), ''), got_message;
    end if;
    return;
  end;
  raise exception '%: statement succeeded but should fail with %', p_label, p_state;
end
$$;

create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('test.' || p_name)::uuid
$$;

select pg_catalog.set_config('test.owner_a', :'owner_a', true), pg_catalog.set_config('test.owner_b', :'owner_b', true),
  pg_catalog.set_config('test.a1', :'a1', true), pg_catalog.set_config('test.a2', :'a2', true),
  pg_catalog.set_config('test.b1', :'b1', true), pg_catalog.set_config('test.r_a2', :'r_a2', true),
  pg_catalog.set_config('test.r_b1', :'r_b1', true), pg_catalog.set_config('test.r_a2_free', :'r_a2_free', true) \gset

-- ---------------------------------------------------------------------------------------------
-- Schema, privileges and policies
-- ---------------------------------------------------------------------------------------------
do $$
declare
  tbl constant regclass := 'public.review_responses'::regclass;
  col text;
  role_name text;
  fk record;
  trigger_function constant regprocedure := 'public.review_responses_maintain()'::regprocedure;
begin
  assert (select relrowsecurity from pg_catalog.pg_class where oid = tbl), 'RLS is not enabled';

  assert has_table_privilege('authenticated', tbl, 'SELECT')
    and has_table_privilege('authenticated', tbl, 'DELETE'), 'authenticated cannot read or delete';
  assert not has_table_privilege('authenticated', tbl, 'INSERT'), 'authenticated has table-wide INSERT';
  assert not has_table_privilege('authenticated', tbl, 'UPDATE'), 'authenticated has table-wide UPDATE';
  assert not has_table_privilege('authenticated', tbl, 'TRUNCATE, REFERENCES, TRIGGER'),
    'authenticated has TRUNCATE, REFERENCES or TRIGGER';
  foreach col in array array['analysis_target_id', 'review_id', 'response_text'] loop
    assert has_column_privilege('authenticated', tbl, col, 'INSERT'), format('cannot insert %s', col);
  end loop;
  foreach col in array array['id', 'status', 'created_at', 'updated_at'] loop
    assert not has_column_privilege('authenticated', tbl, col, 'INSERT'), format('can insert %s', col);
  end loop;
  foreach col in array array['response_text', 'status'] loop
    assert has_column_privilege('authenticated', tbl, col, 'UPDATE'), format('cannot update %s', col);
  end loop;
  foreach col in array array['id', 'analysis_target_id', 'review_id', 'created_at', 'updated_at'] loop
    assert not has_column_privilege('authenticated', tbl, col, 'UPDATE'), format('can update %s', col);
  end loop;

  foreach role_name in array array['anon', 'service_role'] loop
    assert not has_table_privilege(role_name, tbl, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
      format('%s has a table privilege', role_name);
    assert not has_any_column_privilege(role_name, tbl, 'SELECT, INSERT, UPDATE, REFERENCES'),
      format('%s has a column privilege', role_name);
  end loop;
  assert not exists (
    select 1 from pg_catalog.pg_class c, lateral pg_catalog.aclexplode(c.relacl) acl
    where c.oid = tbl and acl.grantee = 0
  ), 'PUBLIC has a privilege on review_responses';

  assert (select count(*) from pg_catalog.pg_policy where polrelid = tbl) = 4, 'expected four policies';
  assert not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = tbl and (not polpermissive or polroles <> array['authenticated'::regrole]::oid[])
  ), 'a policy applies to a role other than authenticated';

  select con.confdeltype, con.confrelid,
    (select array_agg(a.attname order by k.ord) from unnest(con.conkey) with ordinality k(attnum, ord)
      join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as local_cols,
    (select array_agg(a.attname order by k.ord) from unnest(con.confkey) with ordinality k(attnum, ord)
      join pg_catalog.pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as parent_cols
  into strict fk
  from pg_catalog.pg_constraint con
  where con.conrelid = tbl and con.conname = 'review_responses_review_same_target_fkey';
  assert fk.confrelid = 'public.reviews'::regclass and fk.confdeltype = 'c'
    and fk.local_cols = array['analysis_target_id', 'review_id']::name[]
    and fk.parent_cols = array['analysis_target_id', 'id']::name[],
    'same-target composite foreign key is missing or does not cascade';
  assert (select count(*) from pg_catalog.pg_constraint where conrelid = tbl and contype = 'f') = 1,
    'unexpected extra foreign key';
  assert (select array_agg(a.attname order by k.ord)
      from pg_catalog.pg_constraint con, unnest(con.conkey) with ordinality k(attnum, ord)
      join pg_catalog.pg_attribute a on a.attnum = k.attnum
      where con.conrelid = tbl and con.contype = 'u' and con.conname = 'review_responses_one_per_review_key'
        and a.attrelid = tbl) = array['analysis_target_id', 'review_id']::name[],
    'one-response-per-review key missing';
  assert exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.reviews'::regclass
    and contype = 'u' and conname = 'reviews_analysis_target_id_id_key'), 'parent key missing';
  assert (select column_default from information_schema.columns where table_schema = 'public'
    and table_name = 'review_responses' and column_name = 'status') = '''draft''::text',
    'status does not default to draft';

  assert not (select prosecdef from pg_catalog.pg_proc where oid = trigger_function),
    'trigger function must not be SECURITY DEFINER';
  assert (select proconfig from pg_catalog.pg_proc where oid = trigger_function) = array['search_path=""'],
    'trigger function search_path is not fixed';
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    assert not has_function_privilege(role_name, trigger_function, 'EXECUTE'),
      format('%s can execute the trigger function', role_name);
  end loop;

  -- The migration only added a key to reviews: browser roles still only read reviews.
  assert has_table_privilege('authenticated', 'public.reviews', 'SELECT')
    and not has_table_privilege('authenticated', 'public.reviews', 'INSERT, UPDATE, DELETE, TRUNCATE'),
    'review grants changed';
end
$$;
\echo 'ok - review_responses has RLS, least-privilege column grants, a same-target cascade key and an invoker trigger'

-- ---------------------------------------------------------------------------------------------
-- Fixtures: A1 is collected through the real ingestion lifecycle; A2 and B1 are seeded directly.
-- ---------------------------------------------------------------------------------------------
insert into auth.users (id) values (:'owner_a'), (:'owner_b');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  (:'a1', :'owner_a', 'Response A1', 'google_maps', 'https://www.google.com/maps/place/ResponseA1', 'ChIJResponseA1'),
  (:'a2', :'owner_a', 'Response A2', 'google_maps', 'https://www.google.com/maps/place/ResponseA2', null),
  (:'b1', :'owner_b', 'Response B1', 'google_maps', 'https://www.google.com/maps/place/ResponseB1', null);
insert into public.reviews (id, analysis_target_id, review_text, rating) values
  (:'r_a2', :'a2', 'Second analysis review', 4),
  (:'r_a2_free', :'a2', 'Unanswered second analysis review', 3),
  (:'r_b1', :'b1', 'Other account review', 2);

create temporary table seed (n integer primary key, provider jsonb) on commit drop;
insert into seed
select n, jsonb_build_object('text', 'Seed review ' || n, 'rating', 1 + n % 5,
  'source_review_id', 'g' || lpad(n::text, 3, '0'), 'reviewer_name', 'Reviewer ' || n,
  'review_date', timestamptz '2026-10-01 00:00:00+00' + n * interval '1 hour',
  'review_url', 'https://maps.example.com/review/' || n)
from generate_series(1, 4) n;

select (public.reserve_ingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as initial_attempt \gset
select (public.bind_ingestion_job(:'initial_attempt', :'owner_a', 'g001-job-initial')).id as bound \gset
select (public.finish_ingestion_attempt(:'initial_attempt', :'owner_a',
  (select jsonb_agg(provider order by n) from seed), 0, :'identity'::jsonb, null)).saved_count as initial_saved \gset

-- One review without a source id, through the owner review API (a later refresh adopts it).
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
select count(*) as idless_saved from public.insert_reviews(:'a1', jsonb_build_array(jsonb_build_object(
  'review_text', 'Idless review', 'rating', 3, 'reviewer_name', 'Idless Pat',
  'review_date', '2026-09-15T12:00:00Z'))) \gset
reset role;
reset request.jwt.claims;

select pg_catalog.set_config('test.r1', id::text, true) as r1 from public.reviews
  where analysis_target_id = :'a1' and source_review_id = 'g001' \gset
select pg_catalog.set_config('test.r2', id::text, true) as r2 from public.reviews
  where analysis_target_id = :'a1' and source_review_id = 'g002' \gset
select pg_catalog.set_config('test.r3', id::text, true) as r3 from public.reviews
  where analysis_target_id = :'a1' and source_review_id = 'g003' \gset
select pg_catalog.set_config('test.r4', id::text, true) as r4 from public.reviews
  where analysis_target_id = :'a1' and source_review_id = 'g004' \gset
select pg_catalog.set_config('test.r_idless', id::text, true) as r_idless from public.reviews
  where analysis_target_id = :'a1' and source_review_id is null \gset

do $$ begin
  assert (select count(*) from public.reviews where analysis_target_id = pg_temp.id('a1')) = 5,
    'A1 does not start with five reviews';
end $$;

-- ---------------------------------------------------------------------------------------------
-- [1] The owner creates a draft, reads it back, and changes status and text.
-- ---------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';

with created as (insert into public.review_responses (analysis_target_id, review_id, response_text)
  values (:'a1', :'r1', 'Thank you for visiting!') returning id)
select pg_catalog.set_config('test.resp1', id::text, true) as resp1 from created \gset

do $$
declare
  stored public.review_responses;
  before public.review_responses;
  after public.review_responses;
begin
  select * into strict stored from public.review_responses where id = pg_temp.id('resp1');
  assert stored.analysis_target_id = pg_temp.id('a1') and stored.review_id = pg_temp.id('r1')
    and stored.response_text = 'Thank you for visiting!' and stored.status = 'draft'
    and stored.created_at = stored.updated_at and stored.created_at <= pg_catalog.clock_timestamp(),
    'new response is not a stored draft with database timestamps';

  -- Status-only changes keep the text and move updated_at; created_at never moves.
  before := stored;
  perform pg_catalog.pg_sleep(0.002);
  update public.review_responses set status = 'ready_to_post' where id = before.id returning * into strict after;
  assert after.status = 'ready_to_post' and after.response_text = before.response_text
    and after.created_at = before.created_at and after.updated_at > before.updated_at,
    'status-only update did not keep text and move updated_at';

  before := after;
  perform pg_catalog.pg_sleep(0.002);
  update public.review_responses set status = 'manually_posted' where id = before.id returning * into strict after;
  assert after.status = 'manually_posted' and after.updated_at > before.updated_at,
    'ready_to_post -> manually_posted failed';

  -- Same-text saves (with or without restating the status) change nothing, not even updated_at.
  before := after;
  perform pg_catalog.pg_sleep(0.002);
  update public.review_responses set response_text = 'Thank you for visiting!' where id = before.id
    returning * into strict after;
  assert after.status = 'manually_posted' and after.updated_at = before.updated_at,
    'same-text update reset the status or moved updated_at';
  update public.review_responses set response_text = response_text, status = status where id = before.id
    returning * into strict after;
  assert after.status = 'manually_posted' and after.updated_at = before.updated_at,
    'no-op update moved updated_at';

  -- A text change returns the response to draft, even when the same statement asks for another status.
  perform pg_catalog.pg_sleep(0.002);
  update public.review_responses set response_text = 'Thank you for visiting us!' where id = before.id
    returning * into strict after;
  assert after.status = 'draft' and after.response_text = 'Thank you for visiting us!'
    and after.created_at = before.created_at and after.updated_at > before.updated_at,
    'text change did not reset to draft';
  update public.review_responses set status = 'ready_to_post' where id = before.id;
  update public.review_responses set response_text = 'Thanks for visiting us!', status = 'manually_posted'
    where id = before.id returning * into strict after;
  assert after.status = 'draft', 'a text change in the same statement kept a non-draft status';

  -- Any status can move to any other status (G-BR-007), including back to draft.
  update public.review_responses set status = 'manually_posted' where id = before.id;
  update public.review_responses set status = 'draft' where id = before.id returning * into strict after;
  assert after.status = 'draft', 'manually_posted -> draft failed';
  update public.review_responses set status = 'ready_to_post' where id = before.id returning * into strict after;
  assert after.status = 'ready_to_post' and after.response_text = 'Thanks for visiting us!',
    'final state of the lifecycle response is wrong';
end
$$;
\echo 'ok - drafts persist and read back; status-only updates work; text changes reset to draft; same-text saves are no-ops'

-- Valid canonical text is stored exactly as sent (each replaces the previous text of one response).
do $$
declare
  resp uuid;
  valid text;
  stored text;
begin
  insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.id('a1'), pg_temp.id('r2'), 'Thanks!') returning id into resp;
  foreach valid in array array[
    E'Thanks!\n\nWe hope to see you again.',               -- multi-line (LF)
    E'Item\tPrice',                                          -- tab inside
    'Merci beaucoup, à bientôt',                             -- precomposed (NFC) accents
    U&'\0928\092E\0938\094D\0924\0947',                     -- Devanagari with combining marks
    U&'\0634\0643\0631\0627\064B',                          -- Arabic (right-to-left) with a mark
    U&'Family \+01F468\200D\+01F469\200D\+01F467 \2764\FE0F', -- ZWJ emoji and variation selector
    pg_catalog.repeat('a', 4000),                            -- the limit
    pg_catalog.repeat(U&'\+01F600', 4000)                    -- the limit counts code points
  ] loop
    update public.review_responses set response_text = valid where id = resp;
    select response_text into strict stored from public.review_responses where id = resp;
    assert stored = valid, format('valid text was not stored exactly: %s', left(valid, 40));
  end loop;
  perform pg_catalog.set_config('test.resp2', resp::text, true);
end
$$;
\echo 'ok - multi-line, multilingual, emoji and maximum-length text is accepted unchanged'

-- ---------------------------------------------------------------------------------------------
-- [2] Invalid input is rejected and nothing is written.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  insert_sql constant text :=
    'insert into public.review_responses (analysis_target_id, review_id, response_text) values (%L, %L, %L)';
  update_sql constant text := 'update public.review_responses set response_text = %L where id = %L';
  bad record;
begin
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), pg_temp.id('r3'), null), '23502', 'null text');

  for bad in select * from (values
    ('',                                        'review_responses_text_visible',            'empty'),
    ('   ',                                     null,                                       'spaces only'),
    (E'\n\t',                                   null,                                       'line break and tab only'),
    (' Thanks',                                 'review_responses_text_trimmed',            'leading space'),
    (E'Thanks\n',                               'review_responses_text_trimmed',            'trailing line break'),
    (U&'Thanks\00A0',                           'review_responses_text_trimmed',            'trailing no-break space'),
    (U&'\FEFFThanks',                           null,                                       'leading byte order mark'),
    (U&'\200B',                                 null,                                       'zero-width space only'),
    (U&'\034F',                                 'review_responses_text_visible',            'combining grapheme joiner only'),
    (U&'\3164',                                 'review_responses_text_visible',            'Hangul filler only'),
    (U&'\FE0F',                                 'review_responses_text_visible',            'variation selector only'),
    (U&'\200D',                                 'review_responses_text_visible',            'zero-width joiner only'),
    (E'Thanks\r\nagain',                        'review_responses_text_allowed_characters', 'carriage return'),
    (E'Be\007ll',                               'review_responses_text_allowed_characters', 'bell control'),
    (E'Vertical\013tab',                        'review_responses_text_allowed_characters', 'vertical tab'),
    (U&'Next\0085line',                         'review_responses_text_allowed_characters', 'C1 control'),
    (U&'Thanks\202Eagain',                      'review_responses_text_allowed_characters', 'bidi override'),
    (U&'Soft\00ADhyphen',                       'review_responses_text_allowed_characters', 'soft hyphen'),
    (U&'Tag\+0E0041',                           'review_responses_text_allowed_characters', 'tag character'),
    (U&'Cafe\0301',                             'review_responses_text_nfc',                'decomposed (not NFC)'),
    (pg_catalog.repeat('a', 4001),              'review_responses_text_length',             'too long'),
    (pg_catalog.repeat(U&'\+01F600', 4001),     'review_responses_text_length',             'too many code points')
  ) as cases(response_text, constraint_name, label) loop
    perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), pg_temp.id('r3'), bad.response_text),
      '23514', 'insert ' || bad.label, bad.constraint_name);
    perform pg_temp.expect_error(format(update_sql, bad.response_text, pg_temp.id('resp1')),
      '23514', 'update ' || bad.label, bad.constraint_name);
  end loop;

  -- Status values are a closed set.
  perform pg_temp.expect_error(format('update public.review_responses set status = %L where id = %L',
    'posted', pg_temp.id('resp1')), '23514', 'unknown status', 'review_responses_status_known');
  perform pg_temp.expect_error(format('update public.review_responses set status = %L where id = %L',
    'DRAFT', pg_temp.id('resp1')), '23514', 'status case', 'review_responses_status_known');
  perform pg_temp.expect_error(format('update public.review_responses set status = null where id = %L',
    pg_temp.id('resp1')), '23502', 'null status');

  -- Direct inserts cannot choose a status (not even draft), an id, or timestamps.
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text, status) values (%L, %L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Hi', 'manually_posted'), '42501', 'insert with status');
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text, status) values (%L, %L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Hi', 'draft'), '42501', 'insert with explicit draft');
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (id, analysis_target_id, review_id, response_text) values (gen_random_uuid(), %L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Hi'), '42501', 'insert with id');
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text, created_at, updated_at) values (%L, %L, %L, now(), now())',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Hi'), '42501', 'insert with timestamps');

  -- Identity and timestamps cannot be updated.
  perform pg_temp.expect_error(format('update public.review_responses set review_id = %L where id = %L',
    pg_temp.id('r3'), pg_temp.id('resp1')), '42501', 'move to another review');
  perform pg_temp.expect_error(format('update public.review_responses set analysis_target_id = %L where id = %L',
    pg_temp.id('a2'), pg_temp.id('resp1')), '42501', 'move to another analysis');
  perform pg_temp.expect_error(format('update public.review_responses set id = gen_random_uuid() where id = %L',
    pg_temp.id('resp1')), '42501', 'change id');
  perform pg_temp.expect_error(format('update public.review_responses set created_at = now() where id = %L',
    pg_temp.id('resp1')), '42501', 'change created_at');
  perform pg_temp.expect_error(format('update public.review_responses set updated_at = now() where id = %L',
    pg_temp.id('resp1')), '42501', 'change updated_at');

  -- The review must exist in the same analysis; the analysis must be the caller's.
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), gen_random_uuid(), 'Hi'),
    '23503', 'missing review', 'review_responses_review_same_target_fkey');
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), pg_temp.id('r_a2'), 'Hi'),
    '23503', 'review of the owner''s other analysis', 'review_responses_review_same_target_fkey');
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a2'), pg_temp.id('r1'), 'Hi'),
    '23503', 'analysis mismatched with review', 'review_responses_review_same_target_fkey');
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), pg_temp.id('r_b1'), 'Hi'),
    '23503', 'another account''s review', 'review_responses_review_same_target_fkey');
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('b1'), pg_temp.id('r_b1'), 'Hi'),
    '42501', 'another account''s analysis');
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('b1'), pg_temp.id('r1'), 'Hi'),
    '42501', 'own review under another account''s analysis');
  perform pg_temp.expect_error(format(insert_sql, 'not-a-uuid', pg_temp.id('r3'), 'Hi'),
    '22P02', 'malformed analysis id');

  -- One response per review.
  perform pg_temp.expect_error(format(insert_sql, pg_temp.id('a1'), pg_temp.id('r1'), 'Second response'),
    '23505', 'duplicate response', 'review_responses_one_per_review_key');

  -- A multi-row write is atomic: one bad row stores nothing.
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text) values (%L, %L, %L), (%L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Fine', pg_temp.id('a1'), pg_temp.id('r4'), ' bad'),
    '23514', 'multi-row insert with one bad row', 'review_responses_text_trimmed');

  assert not exists (select 1 from public.review_responses where review_id in (pg_temp.id('r3'), pg_temp.id('r4'))),
    'a rejected write stored a response';
  assert (select (response_text, status) = ('Thanks for visiting us!', 'ready_to_post')
    from public.review_responses where id = pg_temp.id('resp1')), 'a rejected update changed the response';
  assert (select count(*) from public.review_responses) = 2, 'rejected writes changed the response count';
end
$$;
\echo 'ok - null, blank, invisible-only, unsafe, non-NFC, oversized, mismatched, foreign and duplicate writes are rejected atomically'

-- Responses on the owner's other analysis (A2) and on B1, for isolation and delete tests.
with created as (insert into public.review_responses (analysis_target_id, review_id, response_text)
  values (:'a2', :'r_a2', 'A2 reply') returning id)
select pg_catalog.set_config('test.resp_a2', id::text, true) as resp_a2 from created \gset
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000b1"}';
with created as (insert into public.review_responses (analysis_target_id, review_id, response_text)
  values (:'b1', :'r_b1', 'B1 reply') returning id)
select pg_catalog.set_config('test.resp_b1', id::text, true) as resp_b1 from created \gset

-- ---------------------------------------------------------------------------------------------
-- Isolation: another account can neither see nor change A's responses; anon has no access.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  touched integer;
begin
  assert (select count(*) from public.review_responses) = 1, 'B sees responses other than its own';
  assert not exists (select 1 from public.review_responses where id = pg_temp.id('resp1')), 'B can read A''s response';
  update public.review_responses set status = 'manually_posted', response_text = 'Hijacked'
    where id in (pg_temp.id('resp1'), pg_temp.id('resp_a2'));
  get diagnostics touched = row_count;
  assert touched = 0, 'B updated A''s response';
  delete from public.review_responses where id in (pg_temp.id('resp1'), pg_temp.id('resp_a2'));
  get diagnostics touched = row_count;
  assert touched = 0, 'B deleted A''s response';
  assert (select array_agg(status) from public.review_responses) = array['draft'],
    'B cannot read its own response';

  -- Without a WHERE clause only the UPDATE and DELETE policies filter rows (no SELECT policy), so
  -- these prove those policies on their own. Rolled back by the handler below.
  begin
    update public.review_responses set status = 'manually_posted';
    get diagnostics touched = row_count;
    assert touched = 1, 'an unfiltered update reached another account''s responses';
    delete from public.review_responses;
    get diagnostics touched = row_count;
    assert touched = 1, 'an unfiltered delete reached another account''s responses';
    raise exception using errcode = 'ZZ001';
  exception when sqlstate 'ZZ001' then null;
  end;
end
$$;

reset request.jwt.claims;
do $$ begin
  assert (select count(*) from public.review_responses) = 0, 'a session without a user reads responses';
end $$;

reset role;
set role anon;
do $$
begin
  perform pg_temp.expect_error('select 1 from public.review_responses', '42501', 'anon select');
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text) values (%L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r3'), 'Hi'), '42501', 'anon insert');
  perform pg_temp.expect_error('update public.review_responses set status = ''draft''', '42501', 'anon update');
  perform pg_temp.expect_error('delete from public.review_responses', '42501', 'anon delete');
  perform pg_temp.expect_error('truncate public.review_responses', '42501', 'anon truncate');
end
$$;
reset role;

set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
do $$ begin
  perform pg_temp.expect_error('truncate public.review_responses', '42501', 'authenticated truncate');
  -- No existence oracle: B's review now has a response, yet naming it under A's own analysis fails
  -- exactly like a missing review (not as a duplicate, and without waiting on B's row).
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text) values (%L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r_b1'), 'Hi'), '23503', 'answered review of another account',
    'review_responses_review_same_target_fkey');
  assert (select (response_text, status) = ('Thanks for visiting us!', 'ready_to_post')
    from public.review_responses where id = pg_temp.id('resp1')), 'another account changed A''s response';
  -- Counts come from the owner's persisted rows only (G-BR-015).
  assert (select array_agg(status || '=' || n order by status) from (
      select status, count(*) as n from public.review_responses
      where analysis_target_id = pg_temp.id('a1') group by status) counts)
    = array['draft=1', 'ready_to_post=1'], 'owner status counts are wrong';
end $$;
\echo 'ok - other accounts and anon cannot read, change, delete or truncate responses'

-- ---------------------------------------------------------------------------------------------
-- Privileged roles are bound by the same lifecycle (trigger), even though they bypass RLS.
-- ---------------------------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
do $$
declare
  stored public.review_responses;
begin
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text, status) values (%L, %L, %L, %L)',
    pg_temp.id('a1'), pg_temp.id('r4'), 'Hi', 'ready_to_post'), 'P0001', 'owner non-draft insert',
    'REVIEW_RESPONSE_MUST_START_DRAFT');

  insert into public.review_responses (analysis_target_id, review_id, response_text, created_at, updated_at)
    values (pg_temp.id('a1'), pg_temp.id('r4'), 'Owner insert', '2000-01-01', '2000-01-02') returning * into strict stored;
  assert stored.status = 'draft' and stored.created_at > '2026-01-01' and stored.updated_at = stored.created_at,
    'supplied timestamps were stored';

  update public.review_responses set updated_at = '2000-01-01' where id = stored.id returning * into strict stored;
  assert stored.updated_at = stored.created_at, 'a supplied updated_at was stored';

  perform pg_temp.expect_error(format('update public.review_responses set review_id = %L where id = %L',
    pg_temp.id('r3'), stored.id), 'P0001', 'owner moves review', 'REVIEW_RESPONSE_IDENTITY_IMMUTABLE');
  -- Even a consistent (analysis, review) pair that the foreign key would accept cannot be moved to.
  perform pg_temp.expect_error(format('update public.review_responses set analysis_target_id = %L, review_id = %L where id = %L',
    pg_temp.id('a2'), pg_temp.id('r_a2_free'), stored.id), 'P0001', 'owner rewrites association',
    'REVIEW_RESPONSE_IDENTITY_IMMUTABLE');
  perform pg_temp.expect_error(format('update public.review_responses set created_at = now() - interval ''1 day'' where id = %L',
    stored.id), 'P0001', 'owner changes created_at', 'REVIEW_RESPONSE_IDENTITY_IMMUTABLE');
  perform pg_temp.expect_error(format('update public.review_responses set id = gen_random_uuid() where id = %L',
    stored.id), 'P0001', 'owner changes id', 'REVIEW_RESPONSE_IDENTITY_IMMUTABLE');

  delete from public.review_responses where id = stored.id;
end
$$;
\echo 'ok - the trigger forces draft inserts, database timestamps and immutable identity for privileged roles too'

-- ---------------------------------------------------------------------------------------------
-- [3] Deleting a response keeps its review; deleting an analysis removes only its responses.
-- ---------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
do $$
declare
  touched integer;
begin
  delete from public.review_responses where id = pg_temp.id('resp2');
  get diagnostics touched = row_count;
  assert touched = 1, 'owner could not delete a response';
  assert exists (select 1 from public.reviews where id = pg_temp.id('r2')), 'deleting a response deleted its review';
  assert (select count(*) from public.reviews where analysis_target_id = pg_temp.id('a1')) = 5,
    'deleting a response changed the review dataset';

  assert public.delete_owned_analysis(pg_temp.id('a2')), 'owner could not delete A2';
end
$$;
reset role;
reset request.jwt.claims;
do $$ begin
  assert not exists (select 1 from public.review_responses where id = pg_temp.id('resp_a2')
    or analysis_target_id = pg_temp.id('a2')), 'deleting an analysis left its responses';
  assert exists (select 1 from public.review_responses where id = pg_temp.id('resp1'))
    and exists (select 1 from public.review_responses where id = pg_temp.id('resp_b1')),
    'deleting one analysis removed another analysis''s responses';
end $$;
\echo 'ok - deleting a response keeps the review; deleting an analysis removes only its responses'

-- ---------------------------------------------------------------------------------------------
-- [4] Refresh: retained review ids keep their responses; new reviews have none; a failed refresh
-- and a duplicate re-ingestion change nothing.
-- ---------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
with created as (insert into public.review_responses (analysis_target_id, review_id, response_text)
  values (:'a1', :'r_idless', 'Thanks, Pat') returning id)
select pg_catalog.set_config('test.resp_idless', id::text, true) as resp_idless from created \gset
reset role;
reset request.jwt.claims;

create temporary table responses_before on commit drop as
  select id, ctid as row_version, analysis_target_id, review_id, response_text, status, created_at, updated_at
  from public.review_responses;
create temporary table reviews_before on commit drop as
  select id, source_review_id from public.reviews where analysis_target_id = :'a1';

select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh1 \gset
select (public.bind_ingestion_job(:'refresh1', :'owner_a', 'g001-job-refresh1')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh1', :'owner_a', jsonb_build_array(
    -- g001 edited at the source (updated in place), then repeated in the same batch.
    (select provider || jsonb_build_object('text', 'Seed review 1, edited', 'rating', 2) from seed where n = 1),
    (select provider from seed where n = 2),
    -- The id-less review now arrives with a source id: the stored row adopts it.
    jsonb_build_object('text', 'Idless review, edited', 'rating', 3, 'source_review_id', 'g005',
      'reviewer_name', 'Idless Pat', 'review_date', '2026-09-15T12:00:00Z'),
    jsonb_build_object('text', 'Brand new review', 'rating', 5, 'source_review_id', 'g006',
      'reviewer_name', 'Newcomer', 'review_date', '2026-11-20T00:00:00Z'),
    (select provider || jsonb_build_object('text', 'Seed review 1, edited', 'rating', 2) from seed where n = 1)
  ), 0, :'identity'::jsonb, null)).saved_count as refresh1_saved \gset
select pg_catalog.set_config('test.refresh1_saved', :'refresh1_saved', true) \gset

do $$ begin
  assert current_setting('test.refresh1_saved')::int = 1, 'refresh did not save exactly one new review';
  assert (select review_text from public.reviews where id = pg_temp.id('r1')) = 'Seed review 1, edited'
    and (select source_review_id from public.reviews where id = pg_temp.id('r_idless')) = 'g005',
    'refresh did not update in place and adopt the id-less review';
  assert not exists (select id from reviews_before except select id from public.reviews),
    'refresh deleted a review';
  assert (select count(*) from public.reviews where analysis_target_id = pg_temp.id('a1')) = 6,
    'refresh did not add exactly one review';
  assert not exists (
    (select id, row_version, analysis_target_id, review_id, response_text, status, created_at, updated_at from responses_before)
    except
    (select id, ctid, analysis_target_id, review_id, response_text, status, created_at, updated_at from public.review_responses)
  ) and (select count(*) from public.review_responses) = (select count(*) from responses_before),
    'refresh changed, moved or removed a response';
  assert not exists (
    select 1 from public.reviews review join public.review_responses response on response.review_id = review.id
    where review.analysis_target_id = pg_temp.id('a1') and review.source_review_id = 'g006'
  ), 'a new review arrived with a response';
end $$;

-- A duplicate of an answered review through the owner review API adds no row and keeps its response.
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
select count(*) as duplicate_changed from public.insert_reviews(:'a1', jsonb_build_array(jsonb_build_object(
  'review_text', 'Seed review 1, edited', 'rating', 2, 'source_review_id', 'g001'))) \gset
reset role;
reset request.jwt.claims;

-- A failed refresh writes nothing.
select (public.reserve_reingestion_attempt(:'a1', :'owner_a')->'attempt'->>'id') as refresh2 \gset
select (public.bind_ingestion_job(:'refresh2', :'owner_a', 'g001-job-refresh2')).id as bound \gset
select (public.finish_ingestion_attempt(:'refresh2', :'owner_a', '[]'::jsonb, 0, null, 'NO_REVIEWS')).status
  as refresh2_status \gset
select pg_catalog.set_config('test.refresh2_status', :'refresh2_status', true),
  pg_catalog.set_config('test.duplicate_changed', :'duplicate_changed', true) \gset

do $$ begin
  assert current_setting('test.duplicate_changed')::int = 0, 'a duplicate review changed stored rows';
  assert current_setting('test.refresh2_status') = 'failed', 'the second refresh did not fail';
  assert (select count(*) from public.reviews where analysis_target_id = pg_temp.id('a1')) = 6,
    'a duplicate or failed refresh changed the review dataset';
  assert not exists (
    (select id, row_version, review_id, response_text, status, updated_at from responses_before)
    except (select id, ctid, review_id, response_text, status, updated_at from public.review_responses)
  ) and (select count(*) from public.review_responses) = (select count(*) from responses_before),
    'a duplicate or failed refresh changed a response';
end $$;
\echo 'ok - refresh, duplicate re-ingestion and failed refresh keep responses on retained review ids; new reviews have none'

-- ---------------------------------------------------------------------------------------------
-- [5] Save As copies reviews with new ids and no responses; the copy and source stay independent.
-- ---------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
select pg_catalog.set_config('test.copy', public.save_analysis_as(:'a1', 'Response A1 copy')::text, true)
  as copy \gset

do $$
declare
  copy_r1 uuid;
  copy_response uuid;
begin
  assert (select count(*) from public.reviews where analysis_target_id = pg_temp.id('copy')) = 6,
    'Save As did not copy every review';
  assert not exists (
    select id from public.reviews where analysis_target_id = pg_temp.id('copy')
    intersect select id from public.reviews where analysis_target_id = pg_temp.id('a1')
  ), 'Save As reused review ids';
  assert not exists (select 1 from public.review_responses where analysis_target_id = pg_temp.id('copy')),
    'Save As copied responses';

  -- A response on the copy is independent of the source's response to the same source review.
  select id into strict copy_r1 from public.reviews
    where analysis_target_id = pg_temp.id('copy') and source_review_id = 'g001';
  insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.id('copy'), copy_r1, 'Copy reply') returning id into copy_response;
  update public.review_responses set status = 'manually_posted' where id = copy_response;
  perform pg_temp.expect_error(format(
    'insert into public.review_responses (analysis_target_id, review_id, response_text) values (%L, %L, %L)',
    pg_temp.id('copy'), pg_temp.id('r1'), 'Hi'), '23503', 'copy pointing at a source review',
    'review_responses_review_same_target_fkey');

  assert public.delete_owned_analysis(pg_temp.id('copy')), 'owner could not delete the copy';
end
$$;
reset role;
reset request.jwt.claims;

do $$ begin
  assert not exists (select 1 from public.review_responses where analysis_target_id = pg_temp.id('copy')),
    'deleting the copy left its responses';
  assert not exists (
    (select id, row_version, review_id, response_text, status, updated_at from responses_before)
    except (select id, ctid, review_id, response_text, status, updated_at from public.review_responses)
  ) and (select count(*) from public.review_responses) = (select count(*) from responses_before),
    'Save As, the copy''s response or deleting the copy changed the source''s responses';
end $$;
\echo 'ok - Save As copies no responses; copy responses are independent and deleted with the copy'

rollback;
