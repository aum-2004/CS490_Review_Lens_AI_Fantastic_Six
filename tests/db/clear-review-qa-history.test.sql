-- S3-008: clearing Q&A history removes only that analysis's history (S3-BR-012), is limited to the
-- owner, and stops a question asked before the clear from being saved after it.

\set ON_ERROR_STOP on
\set QUIET on

begin;

insert into auth.users (id) values
  ('38000000-0000-4000-8000-000000000001'),
  ('38000000-0000-4000-8000-000000000002');

insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id)
values
  ('38000000-0000-4000-8000-000000000011', '38000000-0000-4000-8000-000000000001',
   'Clear target', 'google_maps', 'https://maps.google.com/?cid=3801', 'ChIJClear'),
  ('38000000-0000-4000-8000-000000000012', '38000000-0000-4000-8000-000000000001',
   'Other target', 'google_maps', 'https://maps.google.com/?cid=3802', null),
  ('38000000-0000-4000-8000-000000000013', '38000000-0000-4000-8000-000000000002',
   'Foreign target', 'google_maps', 'https://maps.google.com/?cid=3803', null);

insert into public.reviews (id, analysis_target_id, review_text, rating) values
  ('38000000-0000-4000-8000-000000000101', '38000000-0000-4000-8000-000000000011', 'Great bread', 5),
  ('38000000-0000-4000-8000-000000000102', '38000000-0000-4000-8000-000000000011', 'Slow service', 2),
  ('38000000-0000-4000-8000-000000000103', '38000000-0000-4000-8000-000000000012', 'Nice', 4);

insert into public.ingestion_attempts (analysis_target_id, owner_id, source_url, submitted_query,
  query_kind, provider_request_id, status, started_at, finished_at, saved_count, verified_identity,
  identity_basis)
values ('38000000-0000-4000-8000-000000000011', '38000000-0000-4000-8000-000000000001',
  'https://maps.google.com/?cid=3801', 'https://maps.google.com/?cid=3801', 'source_url', 'clear-job-1', 'succeeded',
  now() - interval '1 day', now() - interval '1 day', 2,
  '{"placeId":"ChIJClear","businessName":"Clear bakery"}', 'provider_resolved');

insert into public.review_qa_exchanges (analysis_target_id, question, outcome, answer,
  prompt_version, cited_review_ids)
values
  ('38000000-0000-4000-8000-000000000011', 'What do people like?', 'answered', 'Bread.', 'v1',
   array['38000000-0000-4000-8000-000000000101']::uuid[]),
  ('38000000-0000-4000-8000-000000000011', 'Is there parking?', 'insufficient_evidence',
   'Not enough information.', 'v1', '{}'),
  ('38000000-0000-4000-8000-000000000012', 'Other analysis question', 'out_of_scope', 'No.', 'v1',
   '{}'),
  ('38000000-0000-4000-8000-000000000013', 'Foreign question', 'out_of_scope', 'No.', 'v1', '{}');

-- Used paid questions (S2 quota): clearing history must not refund or remove them.
insert into public.review_question_reservations (owner_id, reserved_at) values
  ('38000000-0000-4000-8000-000000000001', now() - interval '1 hour'),
  ('38000000-0000-4000-8000-000000000001', now() - interval '30 minutes'),
  ('38000000-0000-4000-8000-000000000001', now() - interval '1 minute');

-- Privileges: browser roles read the generation through RLS and clear only through the RPC.
do $$
declare
  signature constant regprocedure := 'public.clear_review_qa_history(uuid)'::regprocedure;
  function_config text[];
  function_security_definer boolean;
begin
  assert has_table_privilege('authenticated', 'public.review_qa_history_clears', 'SELECT'),
    'authenticated cannot read the history generation';
  assert not has_table_privilege('authenticated', 'public.review_qa_history_clears',
    'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
    'authenticated can write the history generation directly';
  assert not has_table_privilege('anon', 'public.review_qa_history_clears',
    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
    'anon has a privilege on the history generation';
  assert (select relrowsecurity from pg_class
          where oid = 'public.review_qa_history_clears'::regclass),
    'RLS is not enabled on the history generation';
  assert not has_table_privilege('authenticated', 'public.review_qa_exchanges', 'DELETE'),
    'authenticated can delete history directly';

  select procedure.prosecdef, procedure.proconfig
  into strict function_security_definer, function_config
  from pg_catalog.pg_proc procedure where procedure.oid = signature;
  assert function_security_definer, 'clear RPC must be SECURITY DEFINER';
  assert function_config = array['search_path=""'], 'clear RPC search_path is not fixed';
  assert has_function_privilege('authenticated', signature, 'EXECUTE'),
    'authenticated cannot clear history';
  assert not has_function_privilege('anon', signature, 'EXECUTE'), 'anon can clear history';
  assert not exists (
    select 1
    from pg_catalog.pg_proc procedure,
      lateral pg_catalog.aclexplode(coalesce(procedure.proacl, acldefault('f', procedure.proowner))) acl
    where procedure.oid = signature and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ), 'PUBLIC can clear history';
  -- Only the new signature of the save RPC exists.
  assert (select count(*) from pg_catalog.pg_proc
          where proname = 'record_review_qa_exchange'
            and pronamespace = 'public'::regnamespace) = 1,
    'the old record_review_qa_exchange signature still exists';
end
$$;

-- Anonymous callers cannot clear history.
set role anon;
do $$
begin
  perform public.clear_review_qa_history('38000000-0000-4000-8000-000000000011');
  assert false, 'anon cleared history';
exception when insufficient_privilege then null;
end
$$;

-- No signed-in user, a missing analysis and another user's analysis get the same denial.
set role authenticated;
set request.jwt.claims to '';
do $$
begin
  perform public.clear_review_qa_history('38000000-0000-4000-8000-000000000011');
  assert false, 'history cleared without a user';
exception when no_data_found then null;
end
$$;

set request.jwt.claims to '{"sub":"38000000-0000-4000-8000-000000000002"}';
do $$
begin
  begin
    perform public.clear_review_qa_history('38000000-0000-4000-8000-000000000011');
    assert false, 'another user cleared the owner''s history';
  exception when no_data_found then null;
  end;
  begin
    perform public.clear_review_qa_history('38000000-0000-4000-8000-000000000999');
    assert false, 'a missing analysis was cleared';
  exception when no_data_found then null;
  end;
  begin
    perform public.clear_review_qa_history(null);
    assert false, 'a null analysis was cleared';
  exception when no_data_found then null;
  end;
end
$$;

reset role;
do $$
begin
  assert (select count(*) from public.review_qa_exchanges
          where analysis_target_id = '38000000-0000-4000-8000-000000000011') = 2,
    'a denied clear removed history';
  assert not exists (select 1 from public.review_qa_history_clears), 'a denied clear was recorded';
end
$$;

-- The owner has no generation row before any clear, then clears.
set role authenticated;
set request.jwt.claims to '{"sub":"38000000-0000-4000-8000-000000000001"}';
do $$
begin
  assert not exists (
    select 1 from public.review_qa_history_clears
    where analysis_target_id = '38000000-0000-4000-8000-000000000011'
  ), 'a never-cleared analysis has a generation row';
  assert public.clear_review_qa_history('38000000-0000-4000-8000-000000000011') = 2,
    'clear did not report the removed exchanges';
  assert not exists (
    select 1 from public.review_qa_exchanges
    where analysis_target_id = '38000000-0000-4000-8000-000000000011'
  ), 'history survived the clear';
  assert (
    select generation from public.review_qa_history_clears
    where analysis_target_id = '38000000-0000-4000-8000-000000000011'
  ) = 1, 'the owner cannot read the new generation';
end
$$;

-- Another user cannot see the owner's generation.
set request.jwt.claims to '{"sub":"38000000-0000-4000-8000-000000000002"}';
do $$
begin
  assert not exists (select 1 from public.review_qa_history_clears), 'generation leaked';
end
$$;

-- S3-BR-012: the analysis, its source URL, its reviews and its ingestion summary are untouched, and
-- other analyses keep their history.
reset role;
do $$
begin
  assert exists (
    select 1 from public.analysis_targets
    where id = '38000000-0000-4000-8000-000000000011' and name = 'Clear target'
      and source_url = 'https://maps.google.com/?cid=3801' and google_place_id = 'ChIJClear'
  ), 'the clear changed the analysis';
  assert (select count(*) from public.reviews
          where analysis_target_id = '38000000-0000-4000-8000-000000000011') = 2,
    'the clear removed reviews';
  assert exists (
    select 1 from public.ingestion_attempts
    where analysis_target_id = '38000000-0000-4000-8000-000000000011' and status = 'succeeded'
      and saved_count = 2 and verified_identity->>'businessName' = 'Clear bakery'
  ), 'the clear changed the ingestion summary';
  assert (select count(*) from public.review_qa_exchanges
          where analysis_target_id = '38000000-0000-4000-8000-000000000012') = 1,
    'the clear removed another analysis''s history';
  assert (select count(*) from public.review_qa_exchanges
          where analysis_target_id = '38000000-0000-4000-8000-000000000013') = 1,
    'the clear removed another user''s history';
  assert (select count(*) from public.review_question_reservations
          where owner_id = '38000000-0000-4000-8000-000000000001') = 3,
    'the clear changed the owner''s used Q&A quota';
end
$$;

-- In-flight question: asked at generation 0, answered after the clear. The save is refused.
set role authenticated;
set request.jwt.claims to '{"sub":"38000000-0000-4000-8000-000000000001"}';
do $$
begin
  perform public.record_review_qa_exchange(
    '38000000-0000-4000-8000-000000000011', 'Asked before the clear', 'out_of_scope', 'No.', 'v1',
    '{}', 0);
  assert false, 'an answer to a question asked before the clear was saved';
exception when raise_exception then
  assert sqlerrm = 'QA_HISTORY_CLEARED', 'unexpected error for a stale generation';
end
$$;

-- A question asked after the clear (current generation) is saved. A save without a generation
-- (null, or the six-argument call of the build before S3-008) is refused: it cannot be checked
-- against a clear (20261201120000).
do $$
begin
  perform public.record_review_qa_exchange(
    '38000000-0000-4000-8000-000000000011', 'Asked after the clear', 'answered', 'Bread.', 'v1',
    array['38000000-0000-4000-8000-000000000101']::uuid[], 1);
  begin
    perform public.record_review_qa_exchange(
      '38000000-0000-4000-8000-000000000011', 'Null generation', 'out_of_scope', 'No.', 'v1',
      '{}', null);
    assert false, 'a save with a null generation was accepted';
  exception when null_value_not_allowed then
    assert sqlerrm = 'History generation required', 'unexpected error for a null generation';
  end;
  begin
    perform public.record_review_qa_exchange(
      '38000000-0000-4000-8000-000000000011', 'No generation', 'out_of_scope', 'No.', 'v1', '{}');
    assert false, 'a save without a generation was accepted';
  exception when undefined_function then null;
  end;
  assert (
    select array_agg(question order by created_at, id) from public.review_qa_exchanges
    where analysis_target_id = '38000000-0000-4000-8000-000000000011'
  ) = array['Asked after the clear'], 'new history is wrong';
end
$$;

-- Clearing an empty history still advances the generation, so a question asked before it is not
-- saved afterwards. Generations are per analysis.
do $$
begin
  assert public.clear_review_qa_history('38000000-0000-4000-8000-000000000012') = 1,
    'clear of the other analysis failed';
  assert public.clear_review_qa_history('38000000-0000-4000-8000-000000000012') = 0,
    'clearing an empty history reported removed exchanges';
  assert (
    select generation from public.review_qa_history_clears
    where analysis_target_id = '38000000-0000-4000-8000-000000000012'
  ) = 2, 'clearing an empty history did not advance the generation';
  begin
    perform public.record_review_qa_exchange(
      '38000000-0000-4000-8000-000000000012', 'Asked between clears', 'out_of_scope', 'No.', 'v1',
      '{}', 1);
    assert false, 'an answer from before the second clear was saved';
  exception when raise_exception then
    assert sqlerrm = 'QA_HISTORY_CLEARED', 'unexpected error for a stale generation';
  end;
  perform public.record_review_qa_exchange(
    '38000000-0000-4000-8000-000000000011', 'Still generation 1', 'out_of_scope', 'No.', 'v1',
    '{}', 1);
end
$$;

-- The owner cannot forge the generation or delete history without the RPC.
do $$
begin
  begin
    update public.review_qa_history_clears set generation = 1
    where analysis_target_id = '38000000-0000-4000-8000-000000000012';
    assert false, 'the owner updated the generation directly';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.review_qa_exchanges
    where analysis_target_id = '38000000-0000-4000-8000-000000000011';
    assert false, 'the owner deleted history without the RPC';
  exception when insufficient_privilege then null;
  end;
end
$$;

-- Deleting the analysis removes its generation row (S3-005).
do $$
begin
  assert public.delete_owned_analysis('38000000-0000-4000-8000-000000000012'),
    'owner could not delete the analysis';
end
$$;
reset role;
do $$
begin
  assert not exists (
    select 1 from public.review_qa_history_clears
    where analysis_target_id = '38000000-0000-4000-8000-000000000012'
  ), 'the generation survived analysis deletion';
end
$$;

rollback;
