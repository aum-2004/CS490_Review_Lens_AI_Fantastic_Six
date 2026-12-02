-- S3-G-001: Persist review responses securely. Design: docs/s3-g-001-response-persistence.md.
--
-- One manually written response per persisted review (G-BR-004). A response belongs to exactly one
-- review of exactly one AnalysisTarget and inherits that target's owner, the same way reviews and
-- Q&A history do (G-BR-001/002/003). Nothing here generates, posts, or copies responses: they are
-- private workflow records (no AI, provider, or Google Business Profile involvement).
--
-- Invariants enforced by the database, whatever the caller:
--   * Same-target association: (analysis_target_id, review_id) is a composite foreign key to
--     reviews (analysis_target_id, id), so a response can never point at a review of another
--     analysis or account. Deleting the review (only possible through deleting its analysis)
--     cascades to the response (G-BR-010). Deleting a response never touches the review.
--   * One response per review: unique (analysis_target_id, review_id), equivalent to unique
--     review_id given the foreign key, and enforced by the index under concurrent inserts.
--   * Immutable identity: id, analysis_target_id, review_id and created_at never change.
--   * Lifecycle (G-BR-006/007): status is draft, ready_to_post, or manually_posted. Every new
--     response starts as draft. Changing the text returns it to draft; a status-only change or a
--     same-text save keeps the status. created_at and updated_at are database time.
--   * Text (G-BR-005): stored only in canonical form, see the response_text constraints below.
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

  -- G-BR-005 canonical text. The application normalizes first (CRLF/CR -> LF, NFC, trim) and then
  -- validates; the database rejects anything not already in that form, so direct API writes cannot
  -- store a variant. Length is in Unicode code points.
  constraint review_responses_text_length check (char_length(response_text) <= 4000),
  constraint review_responses_text_nfc check (response_text is nfc normalized),
  -- Same whitespace set as JavaScript String.prototype.trim (and the analysis-name rule).
  constraint review_responses_text_trimmed check (
    response_text = pg_catalog.btrim(response_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  ),
  -- The analysis-name unsafe set (controls and format characters other than ZWNJ/ZWJ), except
  -- that TAB and LF are allowed inside a multi-line response. CR is rejected: line breaks are LF.
  constraint review_responses_text_allowed_characters check (
    response_text !~ U&'[\0001-\0008\000B-\001F\007F-\009F\00AD\0600-\0605\061C\06DD\070F\0890-\0891\08E2\180E\200B\200E-\200F\202A-\202E\2060-\2064\2066-\206F\FEFF\FFF9-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0001\+0E0020-\+0E007F]'
  ),
  -- At least one character outside whitespace, Default_Ignorable_Code_Point and Cf (the same
  -- "not invisible-only" set as analysis names), so blank or invisible-only text is rejected.
  constraint review_responses_text_visible check (
    response_text ~ U&'[^\0009-\000D\0020\00A0\00AD\034F\0600-\0605\061C\06DD\070F\0890-\0891\08E2\115F-\1160\1680\17B4-\17B5\180B-\180F\2000-\200F\2028-\202F\205F-\206F\3000\3164\FE00-\FE0F\FEFF\FFA0\FFF0-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]'
  )
);

comment on table public.review_responses is
  'S3-G-001: manually written responses to persisted reviews, one per review. Ownership is '
  'inherited from the AnalysisTarget. Private workflow records: never generated or posted by ReviewLens.';
comment on column public.review_responses.status is
  'draft | ready_to_post | manually_posted. Every response starts as draft; a text change returns '
  'it to draft. manually_posted is the user''s own record, not an external posting.';
comment on column public.review_responses.updated_at is
  'Database time of the last change to response_text or status; unchanged by a no-op save.';

-- Lists, status filters and status counts within one analysis (G-BR-013, G-BR-015).
create index review_responses_target_status_idx
  on public.review_responses (analysis_target_id, status);

-- Lifecycle trigger. Invoker rights: it reads nothing and only checks/sets the row being written,
-- so it cannot widen access. Column grants already stop browser roles from writing the protected
-- columns; this also holds for the table owner and any privileged role.
create function public.review_responses_maintain()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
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
  'S3-G-001 lifecycle: new responses start as draft with database timestamps; identity is '
  'immutable; a text change resets status to draft; updated_at moves only when text or status change.';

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
