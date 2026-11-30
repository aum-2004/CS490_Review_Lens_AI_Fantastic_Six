-- S3-009 follow-up after S3-003 (#140). Design: docs/s3-009-reingest-existing-analysis.md.
--
-- 20261128180000_save_analysis_as made Save As copy rows (is_save_as_copy) free: they made no
-- provider request, and reserve_ingestion_attempt stopped counting them. reserve_reingestion_attempt
-- (20261127120000) still counted them, so one paid collection plus four Save As copies refused a
-- refresh with INGESTION_START_LIMIT. This replaces the function with the same body plus that one
-- exclusion. Signature, SECURITY DEFINER, empty search_path, and grants are unchanged.

create or replace function public.reserve_reingestion_attempt(p_target_id uuid, p_owner_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target public.analysis_targets; attempt public.ingestion_attempts;
begin
  -- Ownership first, under the same target lock that serializes reserve_ingestion_attempt, so a
  -- create and a refresh (or two refreshes) for one target can never both pass the checks below.
  select * into target from public.analysis_targets
    where id = p_target_id and owner_id = p_owner_id for update;
  if not found then raise exception 'Target unavailable' using errcode = 'P0002'; end if;

  -- One active run per target. Unlike a create request, a refresh is never answered with the
  -- running attempt: it is rejected so the caller knows nothing new was started.
  select * into attempt from public.ingestion_attempts
    where analysis_target_id = p_target_id
      and (status = 'processing' or error_code in ('SUBMISSION_UNCERTAIN', 'RESULT_WINDOW_EXPIRED'))
    order by started_at desc, id desc limit 1;
  if found then
    if attempt.status = 'processing' then
      raise exception 'REINGEST_IN_PROGRESS' using errcode = 'P0001';
    end if;
    raise exception 'REINGEST_BLOCKED' using errcode = 'P0001';
  end if;

  -- A refresh needs an existing dataset; the first collection uses reserve_ingestion_attempt.
  -- Detached audit rows (analysis_target_id null after an S3-005 delete) never match.
  if not exists (
    select 1 from public.ingestion_attempts
    where analysis_target_id = p_target_id and owner_id = p_owner_id and status = 'succeeded'
  ) then
    raise exception 'REINGEST_UNAVAILABLE' using errcode = 'P0001';
  end if;

  -- The same paid-start budget as reserve_ingestion_attempt (20261128180000): same lock key, same
  -- window, same limit. A refresh is a paid start like any other. Save As copy rows made no
  -- provider request, so they are not counted; every real attempt is (failed ones, and ones
  -- detached by an S3-005 delete, included).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('reviewlens:paid-start:' || p_owner_id::text, 0));
  if (select count(*) from public.ingestion_attempts where owner_id = p_owner_id
      and not is_save_as_copy
      and started_at > pg_catalog.clock_timestamp() - interval '24 hours') >= 5 then
    raise exception 'INGESTION_START_LIMIT' using errcode = 'P0001';
  end if;

  -- Source is copied from storage, never from the caller. ingestion_one_processing_per_target
  -- remains the atomic backstop for the active-run rule.
  insert into public.ingestion_attempts(analysis_target_id, owner_id, source_url, submitted_query,
    query_kind, expected_place_id, attempt_kind)
  values (target.id, target.owner_id, target.source_url,
    coalesce(pg_catalog.btrim(target.google_place_id), target.source_url),
    case when target.google_place_id is null then 'source_url' else 'place_id' end,
    pg_catalog.btrim(target.google_place_id), 'reingest')
  returning * into attempt;
  return pg_catalog.jsonb_build_object('attempt', pg_catalog.to_jsonb(attempt), 'created', true);
end $$;

comment on function public.reserve_reingestion_attempt(uuid, uuid) is
  'S3-009 refresh reservation: a new attempt for an owned target with a successful dataset. '
  'Rejects an active run or billing hold, and counts toward the owner''s paid-start budget '
  '(Save As copy rows excluded, as in reserve_ingestion_attempt).';

revoke all on function public.reserve_reingestion_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_reingestion_attempt(uuid, uuid) to service_role;
