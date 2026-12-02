\set ON_ERROR_STOP on

begin;

create function pg_temp.g002_id(n integer) returns uuid language sql immutable as $$
  select ('62020000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.g002_claim(n integer) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.g002_id(n))::text, true)
$$;

create function pg_temp.g002_expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'G-002 assertion failed: %', label;
  end if;
end
$$;

-- Invoker rights keep the SQL under the same role as a direct Data API request.
create function pg_temp.g002_reject(
  statement text, expected_state text, expected_constraint text default null
) returns void language plpgsql as $$
declare
  actual_state text;
  actual_constraint text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate, actual_constraint = constraint_name;
  end;
  if actual_state is distinct from expected_state
      or (expected_constraint is not null and actual_constraint is distinct from expected_constraint) then
    raise exception 'Expected SQLSTATE % / %, got % / % for %',
      expected_state, expected_constraint, actual_state, actual_constraint, statement;
  end if;
end
$$;

insert into auth.users (id) values (pg_temp.g002_id(1)), (pg_temp.g002_id(2));

insert into public.analysis_targets (id, owner_id, name, platform, source_url) values
  (pg_temp.g002_id(11), pg_temp.g002_id(1), 'G002 Alpha', 'google_maps', 'https://www.google.com/maps/place/Alpha'),
  (pg_temp.g002_id(12), pg_temp.g002_id(1), 'G002 Bravo', 'google_maps', 'https://www.google.com/maps/place/Bravo'),
  (pg_temp.g002_id(21), pg_temp.g002_id(2), 'G002 Charlie', 'google_maps', 'https://www.google.com/maps/place/Charlie');

insert into public.reviews (id, analysis_target_id, source_review_id, review_text, rating) values
  (pg_temp.g002_id(111), pg_temp.g002_id(11), 'g002-111', 'Alpha original', 5),
  (pg_temp.g002_id(112), pg_temp.g002_id(11), 'g002-112', 'Alpha unanswered', 4),
  (pg_temp.g002_id(121), pg_temp.g002_id(12), 'g002-121', 'Bravo original', 3),
  (pg_temp.g002_id(211), pg_temp.g002_id(21), 'g002-211', 'Charlie original', 2),
  (pg_temp.g002_id(212), pg_temp.g002_id(21), 'g002-212', 'Charlie unanswered', 1);

set local role authenticated;
select pg_temp.g002_claim(1);

do $$
declare
  initial public.review_responses%rowtype;
  posted public.review_responses%rowtype;
  current_row public.review_responses%rowtype;
begin
  insert into public.review_responses (analysis_target_id, review_id, response_text)
  values (pg_temp.g002_id(11), pg_temp.g002_id(111), U&'\00A0Thanks\3000')
  returning * into strict initial;
  perform pg_temp.g002_expect(
    initial.id is not null and initial.status = 'draft' and initial.response_text = 'Thanks'
      and initial.created_at is not null and initial.created_at = initial.updated_at,
    'owner insert generates identity, timestamps and a normalized draft'
  );

  update public.review_responses set status = 'ready_to_post' where id = initial.id
    returning * into strict current_row;
  perform pg_temp.g002_expect(current_row.status = 'ready_to_post', 'ready transition persists');
  update public.review_responses set status = 'manually_posted' where id = initial.id
    returning * into strict posted;
  perform pg_temp.g002_expect(posted.status = 'manually_posted', 'posted transition persists');
  update public.review_responses set response_text = U&'\FEFFThanks\3000' where id = initial.id
    returning * into strict current_row;
  perform pg_temp.g002_expect(
    current_row is not distinct from posted, 'same normalized text preserves status and timestamps'
  );
  update public.review_responses
    set response_text = U&'\+01F642\200Dthanks' || E'\r\n\tSecond line'
    where id = initial.id returning * into strict current_row;
  perform pg_temp.g002_expect(
    current_row.status = 'draft'
      and current_row.response_text = U&'\+01F642\200Dthanks' || E'\r\n\tSecond line'
      and current_row.created_at = initial.created_at and current_row.updated_at >= posted.updated_at,
    'changed text resets to draft and preserves internal Unicode and line breaks'
  );
end
$$;

insert into public.review_responses (analysis_target_id, review_id, response_text)
values (pg_temp.g002_id(12), pg_temp.g002_id(121), repeat(U&'\+01F642', 4000));

select pg_temp.g002_reject(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.g002_id(12), pg_temp.g002_id(112), 'Wrong target')$$,
  '23503', 'review_responses_review_same_target_fkey'
);
select pg_temp.g002_reject(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.g002_id(11), pg_temp.g002_id(111), 'Duplicate')$$,
  '23505', 'review_responses_one_per_review_key'
);

select set_config('g002.alpha_snapshot', (
  select jsonb_agg(to_jsonb(r) order by review_id)::text from public.review_responses r
), true);

select pg_temp.g002_claim(2);
insert into public.review_responses (analysis_target_id, review_id, response_text)
values (pg_temp.g002_id(21), pg_temp.g002_id(211), 'Charlie reply');
select pg_temp.g002_expect(
  (select array_agg(review_id) = array[pg_temp.g002_id(211)] from public.review_responses),
  'B sees only B response'
);

do $$
declare
  affected integer;
  foreign_review integer;
begin
  update public.review_responses set response_text = 'B changed A'
    where review_id = pg_temp.g002_id(111);
  get diagnostics affected = row_count;
  perform pg_temp.g002_expect(affected = 0, 'B cannot change A text');

  update public.review_responses set status = 'manually_posted' where review_id = pg_temp.g002_id(111);
  get diagnostics affected = row_count;
  perform pg_temp.g002_expect(affected = 0, 'B cannot change A status');

  delete from public.review_responses where review_id = pg_temp.g002_id(111);
  get diagnostics affected = row_count;
  perform pg_temp.g002_expect(affected = 0, 'B cannot delete A response');

  foreach foreign_review in array array[111, 112, 999] loop
    perform pg_temp.g002_reject(
      format('insert into public.review_responses (analysis_target_id, review_id, response_text)
        values (pg_temp.g002_id(21), pg_temp.g002_id(%s), %L)', foreign_review, 'Wrong association'),
      '23503', 'review_responses_review_same_target_fkey'
    );
  end loop;
end
$$;

select pg_temp.g002_reject(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.g002_id(11), pg_temp.g002_id(112), 'B under A')$$, '42501'
);

do $$
declare
  forbidden text;
  invalid_text text;
  expected_constraint text;
begin
  foreach forbidden in array array[
    'id = pg_temp.g002_id(999)', 'analysis_target_id = pg_temp.g002_id(11)',
    'review_id = pg_temp.g002_id(212)', 'created_at = now()', 'updated_at = now()'
  ] loop
    perform pg_temp.g002_reject(
      'update public.review_responses set ' || forbidden || ' where review_id = pg_temp.g002_id(211)',
      '42501'
    );
  end loop;

  foreach forbidden in array array[
    'id|pg_temp.g002_id(999)', 'status|''manually_posted''', 'created_at|now()', 'updated_at|now()'
  ] loop
    perform pg_temp.g002_reject(format(
      'insert into public.review_responses (analysis_target_id, review_id, response_text, %I)
        values (pg_temp.g002_id(21), pg_temp.g002_id(212), %L, %s)',
      split_part(forbidden, '|', 1), 'Forged insert', split_part(forbidden, '|', 2)
    ), '42501');
  end loop;

  for invalid_text, expected_constraint in values
    (E' \t\n', 'review_responses_text_length'),
    (U&'\200B\200C\200D\2060', 'review_responses_text_visible'),
    (U&'\000Bvalid', 'review_responses_text_allowed_characters'),
    (repeat(U&'\+01F642', 4001), 'review_responses_text_length')
  loop
    perform pg_temp.g002_reject(format(
      'insert into public.review_responses (analysis_target_id, review_id, response_text)
        values (pg_temp.g002_id(21), pg_temp.g002_id(212), %L)', invalid_text
    ), '23514', expected_constraint);
    perform pg_temp.g002_reject(format(
      'update public.review_responses set response_text = %L where review_id = pg_temp.g002_id(211)',
      invalid_text
    ), '23514', expected_constraint);
  end loop;
end
$$;

select pg_temp.g002_reject(
  $$update public.review_responses set response_text = 'Changed', status = 'published'
    where review_id = pg_temp.g002_id(211)$$, '23514', 'review_responses_status_known'
);
select pg_temp.g002_reject('truncate public.review_responses', '42501');
select pg_temp.g002_expect(
  not has_table_privilege('public.review_responses', 'REFERENCES')
    and not has_any_column_privilege('public.review_responses', 'REFERENCES')
    and not has_table_privilege('public.review_responses', 'TRIGGER')
    and not has_function_privilege('public.review_responses_maintain()', 'EXECUTE'),
  'authenticated lacks unnecessary object privileges'
);
select pg_temp.g002_expect(
  (select count(*) = 1 and min(response_text) = 'Charlie reply' and min(status) = 'draft'
    from public.review_responses),
  'B has exactly its unchanged response after rejected writes'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{}', true);
select pg_temp.g002_reject('select * from public.review_responses', '42501');
select pg_temp.g002_reject(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.g002_id(21), pg_temp.g002_id(212), 'Anonymous')$$, '42501'
);
select pg_temp.g002_reject($$update public.review_responses set status = 'draft'$$, '42501');
select pg_temp.g002_reject('delete from public.review_responses', '42501');
select pg_temp.g002_reject('truncate public.review_responses', '42501');

reset role;
set local role service_role;
select pg_temp.g002_reject('select * from public.review_responses', '42501');
select pg_temp.g002_reject('truncate public.review_responses', '42501');

reset role;
set local role authenticated;
do $$
declare
  affected integer;
begin
  perform pg_temp.g002_expect(
    (select count(*) = 0 from public.review_responses), 'authenticated without sub sees no responses'
  );
  update public.review_responses set response_text = 'Missing sub';
  get diagnostics affected = row_count;
  perform pg_temp.g002_expect(affected = 0, 'authenticated without sub cannot update');
  delete from public.review_responses;
  get diagnostics affected = row_count;
  perform pg_temp.g002_expect(affected = 0, 'authenticated without sub cannot delete');
end
$$;
select pg_temp.g002_reject(
  $$insert into public.review_responses (analysis_target_id, review_id, response_text)
    values (pg_temp.g002_id(21), pg_temp.g002_id(212), 'Missing sub')$$, '42501'
);

select pg_temp.g002_claim(1);
select pg_temp.g002_expect(
  (select jsonb_agg(to_jsonb(r) order by review_id)::text = current_setting('g002.alpha_snapshot')
    from public.review_responses r),
  'both A responses remain unchanged and B response is invisible to A'
);
select pg_temp.g002_expect(
  (select char_length(response_text) = 4000 from public.review_responses where review_id = pg_temp.g002_id(121)),
  '4000 Unicode code points persist'
);

do $$
declare
  removed uuid;
begin
  delete from public.review_responses where review_id = pg_temp.g002_id(111)
    returning review_id into strict removed;
  perform pg_temp.g002_expect(
    (select review_text = 'Alpha original' from public.reviews where id = removed),
    'deleting a response preserves the original review'
  );
  perform pg_temp.g002_expect(
    not exists (select 1 from public.review_responses where review_id = removed),
    'owner response deletion persists'
  );
end
$$;

reset role;
rollback;
\echo G-002 direct-role security tests passed
