-- S3-G-001 (#152): Persist review responses securely.
-- Contract: docs/s3-feature-g-business-response-manager.md (S3-G-000, #151).
-- Design and test vectors: docs/s3-g-001-response-persistence.md.
--
-- One manually written response per persisted review (G-BR-004). A response belongs to exactly one
-- review of exactly one AnalysisTarget and inherits that target's owner, the same way reviews and
-- Q&A history do (G-BR-001/002/003). Nothing here generates, posts, or copies responses.
--
-- Invariants enforced by the database, whatever the caller (including direct Data API writes):
--   * Same-target association: (analysis_target_id, review_id) is a composite foreign key to
--     reviews (analysis_target_id, id) ON DELETE CASCADE, so a response can never point at a review
--     of another analysis or account, and deleting an analysis removes its responses (G-BR-010).
--     Deleting a response never touches the review.
--   * One response per review: unique (analysis_target_id, review_id). Because of the foreign key
--     this is exactly "review_id is globally unique"; see the key's comment for why the key is
--     composite (approved deviation, security review of #159).
--   * Immutable identity: id, analysis_target_id, review_id and created_at never change.
--   * Lifecycle (G-BR-006/007): draft, ready_to_post or manually_posted. New responses start as
--     draft. A change to the normalized text resets the status to draft; a status-only change or a
--     same-normalized-text save keeps it. created_at and updated_at are database time.
--   * Text (G-BR-005): the shared ordered rules, applied by the trigger below; the CHECK
--     constraints re-assert the same rules on the stored value.
--
-- Browser access is direct table access under RLS (no SECURITY DEFINER function): authenticated
-- may SELECT, INSERT only (analysis_target_id, review_id, response_text), UPDATE only
-- (response_text, status), and DELETE. anon, PUBLIC and service_role get nothing.
--
-- S3-011 note: the one-time duplicate cleanup in 20261126120000 refuses to run when a multi-column
-- foreign key references reviews. It has already run everywhere this file runs (versions apply in
-- order), and merge_target_reviews never deletes reviews, so this does not affect refresh or replay
-- of that migration. A future migration that deletes or merges review rows must handle
-- review_responses explicitly (one response per review means two responses cannot be re-pointed
-- to one surviving review).

begin;

-- Parent key for the composite foreign key. reviews.id is already the primary key, so this pair is
-- unique for every existing row and the constraint cannot fail on pre-existing data.
alter table public.reviews
  add constraint reviews_analysis_target_id_id_key unique (analysis_target_id, id);

create table public.review_responses (
  id uuid primary key default gen_random_uuid(),
  analysis_target_id uuid not null,
  review_id uuid not null,
  response_text text not null,
  status text not null default 'draft',
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),

  -- One response per review (G-BR-004). The foreign key ties every review_id to its one analysis,
  -- so (analysis_target_id, review_id) is unique exactly when review_id is. A key on review_id
  -- alone would be checked before the foreign key and report "duplicate" for another account's
  -- answered review, revealing that it exists; this key can only conflict within the caller's
  -- own analysis. It also indexes the foreign-key columns for cascades.
  constraint review_responses_one_per_review_key unique (analysis_target_id, review_id),
  constraint review_responses_review_same_target_fkey
    foreign key (analysis_target_id, review_id)
    references public.reviews (analysis_target_id, id)
    on delete cascade,

  constraint review_responses_status_known check (
    status in ('draft', 'ready_to_post', 'manually_posted')
  ),
  constraint review_responses_timestamps_ordered check (updated_at >= created_at),

  -- G-BR-005 on the stored (normalized) value. The trigger normalizes and reports these same
  -- constraint names in the contract's order; the checks keep the invariant even if the trigger
  -- does not fire (for example session_replication_role = replica).
  -- Step 2: no control in U+0001..U+001F other than TAB, LF and CR; nothing in U+007F..U+009F.
  constraint review_responses_text_allowed_characters check (
    response_text !~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]'
  ),
  -- Step 3: stored text is trimmed of the shared whitespace set (the same set as below).
  constraint review_responses_text_trimmed check (
    response_text = pg_catalog.btrim(response_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  ),
  -- Step 4: 1..4,000 Unicode code points.
  constraint review_responses_text_length check (
    pg_catalog.char_length(response_text) between 1 and 4000
  ),
  -- Step 5: at least one code point outside the whitespace set plus U+200B, U+200C, U+200D,
  -- U+2060 and U+FEFF. Those invisibles are kept when visible content is present.
  constraint review_responses_text_visible check (
    response_text ~ U&'[^\0009-\000D\0020\00A0\1680\2000-\200D\2028\2029\202F\205F\2060\3000\FEFF]'
  )
);

comment on table public.review_responses is
  'S3-G-001: manually written responses to persisted reviews, one per review. Ownership is '
  'inherited from the AnalysisTarget. Private workflow records: never generated or posted by ReviewLens.';
comment on column public.review_responses.response_text is
  'Normalized response text (G-BR-005): leading/trailing shared whitespace removed, nothing else '
  'changed (no NFC, no internal whitespace changes).';
comment on column public.review_responses.status is
  'draft | ready_to_post | manually_posted. Every response starts as draft; a normalized text change '
  'returns it to draft. manually_posted is user-reported only, never externally verified (G-BR-013).';
comment on column public.review_responses.updated_at is
  'Database time of the last change to response_text or status; unchanged by a no-op save.';

-- Target listing in stable (created_at, id) keyset order for S3-G-003 cursor pagination.
create index review_responses_target_created_id_idx
  on public.review_responses (analysis_target_id, created_at, id);

-- Lifecycle and text trigger. Invoker rights: it reads no other table and only checks or sets the
-- row being written, so it cannot widen access. Column grants already stop browser roles from
-- writing the protected columns; this also holds for the table owner and any privileged role.
create function public.review_responses_maintain()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- G-BR-005, in the contract's order. Step 1 (a string): NULL is left to the NOT NULL constraint.
  -- NUL and unpaired surrogates cannot exist in PostgreSQL text; the API rejects them (S3-G-003).
  if new.response_text is not null then
    -- Step 2, before trimming: VT and FF stay invalid even at the start or end.
    if new.response_text ~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]' then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_allowed_characters',
          schema = 'public', table = 'review_responses';
    end if;
    -- Step 3: the only normalization is trimming the shared whitespace set.
    new.response_text := pg_catalog.btrim(new.response_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    -- Step 4: 1..4,000 code points after normalization.
    if pg_catalog.char_length(new.response_text) not between 1 and 4000 then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_length',
          schema = 'public', table = 'review_responses';
    end if;
    -- Step 5: not only whitespace and format invisibles.
    if new.response_text !~ U&'[^\0009-\000D\0020\00A0\1680\2000-\200D\2028\2029\202F\205F\2060\3000\FEFF]' then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_visible',
          schema = 'public', table = 'review_responses';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'draft' then
      raise exception 'REVIEW_RESPONSE_MUST_START_DRAFT' using errcode = 'P0001';
    end if;
    new.created_at := pg_catalog.clock_timestamp();
    new.updated_at := new.created_at;
    return new;
  end if;

  if (new.id, new.analysis_target_id, new.review_id, new.created_at)
    is distinct from (old.id, old.analysis_target_id, old.review_id, old.created_at) then
    raise exception 'REVIEW_RESPONSE_IDENTITY_IMMUTABLE' using errcode = 'P0001';
  end if;

  -- Validate the status the caller supplied before the text-change reset below overwrites it, so a
  -- combined text + null/unknown status update is rejected instead of being stored as draft. Same
  -- SQLSTATEs and constraint name as the NOT NULL and CHECK constraints that would otherwise fire.
  if new.status is null then
    raise exception 'REVIEW_RESPONSE_STATUS_INVALID'
      using errcode = '23502', column = 'status', schema = 'public', table = 'review_responses';
  end if;
  if new.status not in ('draft', 'ready_to_post', 'manually_posted') then
    raise exception 'REVIEW_RESPONSE_STATUS_INVALID'
      using errcode = '23514', constraint = 'review_responses_status_known',
        schema = 'public', table = 'review_responses';
  end if;

  -- Compares normalized new text with the stored (already normalized) text.
  if new.response_text is distinct from old.response_text then
    new.status := 'draft';
  end if;

  if (new.response_text, new.status) is distinct from (old.response_text, old.status) then
    -- GREATEST is SQL syntax, not a function, so it is not schema-qualified.
    new.updated_at := greatest(pg_catalog.clock_timestamp(), old.updated_at);
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end
$$;

comment on function public.review_responses_maintain() is
  'S3-G-001: applies the G-BR-005 ordered text rules (trim-only normalization); new responses start '
  'as draft with database timestamps; identity is immutable; a normalized text change resets status '
  'to draft; updated_at moves only when text or status change.';

revoke all on function public.review_responses_maintain() from public, anon, authenticated, service_role;

create trigger review_responses_maintain
  before insert or update on public.review_responses
  for each row execute function public.review_responses_maintain();

alter table public.review_responses enable row level security;

-- Supabase grants new tables ALL to anon, authenticated and service_role by default. Revoke every
-- inherited privilege (including TRUNCATE, REFERENCES, TRIGGER, which RLS does not govern), then
-- grant authenticated only what the Response Manager needs. Column grants are the write boundary.
revoke all on table public.review_responses from public, anon, authenticated, service_role;
grant select, delete on table public.review_responses to authenticated;
grant insert (analysis_target_id, review_id, response_text)
  on table public.review_responses to authenticated;
grant update (response_text, status) on table public.review_responses to authenticated;

create policy review_responses_select_own
  on public.review_responses
  for select
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

create policy review_responses_insert_own
  on public.review_responses
  for insert
  to authenticated
  with check (
    status = 'draft'
    and exists (
      select 1 from public.analysis_targets t
      where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
    )
  );

create policy review_responses_update_own
  on public.review_responses
  for update
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

create policy review_responses_delete_own
  on public.review_responses
  for delete
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

commit;
