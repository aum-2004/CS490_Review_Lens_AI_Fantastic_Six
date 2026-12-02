-- S3-008: Clear the Q&A history of an analysis. Design: docs/s3-008-clear-qa-history.md.
--
-- S3-BR-012: clearing deletes only the analysis's review_qa_exchanges rows. The AnalysisTarget,
-- its source URL, its reviews and its ingestion summary are other tables and are not touched.
--
-- A question can still be in flight when history is cleared: the model answers after the clear and
-- the route then saves the exchange, so the cleared history would come back with one old question.
-- To prevent that, each analysis has a history generation. Clearing increments it. The questions
-- route reads the generation before asking the model and passes it when saving; the save is
-- refused if a clear happened in between. Clears and saves of one analysis take the same advisory
-- lock, so neither can interleave with the other.
--
-- Lock order, the same in clear and save: the analysis row (FOR KEY SHARE), then the per-analysis
-- history advisory lock, then history rows. Deleting the analysis (delete_owned_analysis, S3-005)
-- locks the analysis row first and then cascades to history rows. Taking the analysis row first
-- here means a clear or save either finishes before the delete starts, or waits for it and then
-- finds the analysis gone (P0002). Without it, a clear holding history row locks could wait for the
-- analysis row (foreign key check on review_qa_history_clears) while the delete waits for those
-- history rows: a deadlock.

begin;

create table public.review_qa_history_clears (
  analysis_target_id uuid primary key references public.analysis_targets (id) on delete cascade,
  generation bigint not null,
  cleared_at timestamptz not null default clock_timestamp(),
  constraint review_qa_history_clears_generation_positive check (generation > 0)
);

comment on table public.review_qa_history_clears is
  'S3-008: how many times an analysis''s Q&A history was cleared (no row means never). Written only '
  'through clear_review_qa_history.';

alter table public.review_qa_history_clears enable row level security;

-- Browser roles may read the generation of their own analyses; every write goes through the
-- function below.
revoke all on table public.review_qa_history_clears from public, anon, authenticated;
grant select on table public.review_qa_history_clears to authenticated;

create policy review_qa_history_clears_select_own
  on public.review_qa_history_clears
  for select
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_qa_history_clears.analysis_target_id and t.owner_id = (select auth.uid())
  ));

create function public.clear_review_qa_history(p_target_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  removed integer;
begin
  -- Missing user, missing analysis and another user's analysis are indistinguishable. The row lock
  -- comes before the history lock (see the lock order at the top of this file).
  perform 1
  from public.analysis_targets target
  where target.id = p_target_id and target.owner_id = caller_id
  for key share;
  if caller_id is null or p_target_id is null or not found then
    raise exception 'Target unavailable' using errcode = 'P0002';
  end if;

  -- The same lock record_review_qa_exchange takes, so a save either commits before the clear (and
  -- is deleted) or runs after it (and sees the new generation).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('reviewlens:qa-history:' || p_target_id::text, 0)
  );

  delete from public.review_qa_exchanges exchange
  where exchange.analysis_target_id = p_target_id;
  get diagnostics removed = row_count;

  -- Incremented even when there was nothing to delete: a question asked before this clear must
  -- not start a new history afterwards.
  insert into public.review_qa_history_clears as clears (analysis_target_id, generation)
  values (p_target_id, 1)
  on conflict (analysis_target_id) do update
    set generation = clears.generation + 1, cleared_at = clock_timestamp();

  return removed;
end
$$;

comment on function public.clear_review_qa_history(uuid) is
  'S3-008: deletes the Q&A history of an analysis owned by auth.uid() and returns how many exchanges '
  'were removed. Nothing else about the analysis changes.';

revoke all on function public.clear_review_qa_history(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.clear_review_qa_history(uuid) to authenticated;

-- Same as 20261128120000, plus p_history_generation and the analysis row lock (lock order above). It defaults to null (no check) so the
-- previous app build, which does not send it, keeps saving history during a rollout.
drop function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[]);

create function public.record_review_qa_exchange(
  p_target_id uuid,
  p_question text,
  p_outcome text,
  p_answer text,
  p_prompt_version text,
  p_cited_review_ids uuid[],
  p_history_generation bigint default null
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
  -- comes before the history lock (see the lock order at the top of this file).
  perform 1
  from public.analysis_targets target
  where target.id = p_target_id and target.owner_id = caller_id
  for key share;
  if caller_id is null or p_target_id is null or not found then
    raise exception 'Target unavailable' using errcode = 'P0002';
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
  if p_history_generation is not null and p_history_generation <> coalesce((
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
  'target. With p_history_generation, refuses the save if the history was cleared since that '
  'generation was read (S3-008). Like insert_reviews, it prevents direct table writes but cannot '
  'prove the text came from the model: an owner calling it directly can only write to their own '
  'analysis.';

revoke all on function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.record_review_qa_exchange(uuid, text, text, text, text, uuid[], bigint)
  to authenticated;

commit;
