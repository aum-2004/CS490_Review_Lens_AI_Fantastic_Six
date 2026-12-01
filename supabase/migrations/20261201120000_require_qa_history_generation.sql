-- S3-008 follow-up: every Q&A history save must carry the history generation it was asked under.
-- Design: docs/s3-008-clear-qa-history.md ("Removing the rollout fallback").
--
-- 20261130120000 made p_history_generation optional (default null, no check) only so the app and
-- that migration could be deployed in either order. The app now always sends the generation and
-- does not save when it could not read one, so the database no longer accepts a save without it:
-- the parameter has no default, and an explicit null is refused. Everything else is unchanged from
-- 20261130120000, including the lock order (analysis row, then history advisory lock, then rows).
--
-- Deploy order: with this migration first, the previous app build fails only the saves where it
-- could not read the generation (the answer is still shown, not saved); with the app first, the
-- function from 20261130120000 accepts the generation the app now always sends.

begin;

-- PostgreSQL cannot remove a parameter default with CREATE OR REPLACE, so the function is replaced.
drop function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint);

create function public.record_review_qa_exchange(
  p_target_id uuid,
  p_question text,
  p_outcome text,
  p_answer text,
  p_prompt_version text,
  p_cited_review_ids uuid[],
  p_history_generation bigint
)
returns table (id uuid, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  citations uuid[] := coalesce(p_cited_review_ids, '{}');
  history_count integer;
begin
  -- Missing user, missing analysis and another user's analysis are indistinguishable. The row lock
  -- comes before the history lock (lock order in 20261130120000).
  perform 1
  from public.analysis_targets target
  where target.id = p_target_id and target.owner_id = caller_id
  for key share;
  if caller_id is null or p_target_id is null or not found then
    raise exception 'Target unavailable' using errcode = 'P0002';
  end if;

  -- S3-008: without the generation, a save cannot be checked against a clear.
  if p_history_generation is null then
    raise exception 'History generation required' using errcode = '22004';
  end if;

  -- Citations must be unique and must all be reviews of this target (S3-BR-010, S3-BR-021).
  if (select count(distinct cited) from unnest(citations) as cited) <> cardinality(citations)
    or exists (
      select 1
      from unnest(citations) as cited(review_id)
      where not exists (
        select 1 from public.reviews review
        where review.id = cited.review_id and review.analysis_target_id = p_target_id
      )
    ) then
    raise exception 'Invalid citations' using errcode = '23514';
  end if;

  -- Serialize writers and clears per target so the cap and the clear check hold under concurrency.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('reviewlens:qa-history:' || p_target_id::text, 0)
  );

  -- S3-008: the question was asked before the history was cleared.
  if p_history_generation <> coalesce((
    select clears.generation
    from public.review_qa_history_clears clears
    where clears.analysis_target_id = p_target_id
  ), 0) then
    raise exception 'QA_HISTORY_CLEARED' using errcode = 'P0001';
  end if;

  select count(*) into history_count
  from public.review_qa_exchanges exchange
  where exchange.analysis_target_id = p_target_id;
  if history_count >= 200 then
    raise exception 'QA_HISTORY_FULL' using errcode = 'P0001';
  end if;

  -- Table constraints reject empty, oversized or contradictory values.
  return query
    insert into public.review_qa_exchanges as inserted (
      analysis_target_id, question, outcome, answer, prompt_version, cited_review_ids
    )
    values (p_target_id, p_question, p_outcome, p_answer, p_prompt_version, citations)
    returning inserted.id, inserted.created_at;
end
$$;

comment on function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint) is
  'Stores one Q&A exchange for a target owned by auth.uid(). Citations must be reviews of that '
  'target. p_history_generation is required: the save is refused if the history was cleared since '
  'that generation was read (S3-008). Like insert_reviews, it prevents direct table writes but '
  'cannot prove the text came from the model: an owner calling it directly can only write to their '
  'own analysis.';

revoke all on function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint)
  to authenticated;

commit;
