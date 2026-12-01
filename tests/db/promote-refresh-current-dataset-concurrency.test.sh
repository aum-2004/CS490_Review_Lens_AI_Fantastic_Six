#!/usr/bin/env bash
# S3-010, real PostgreSQL sessions. Session A completes a refresh (merge + promotion of the attempt
# to succeeded) but has not committed, so it still holds the per-target review-merge lock. Session B
# reads what the workspace shows (get_review_summary, the reviews, the attempt status) as the owner.
# B must not wait, and must see the previous dataset with the refresh still processing: never new
# reviews with an old summary or the reverse. After A commits, B sees the merged dataset, the
# accumulated summary, and the succeeded refresh together.
set -euo pipefail
psql_args=(--no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "${1:?throwaway database required}")
work_dir=$(mktemp -d)
session_a_pid=""
owner='c3101111-0000-4000-8000-0000000000a1'
target='c3101111-0000-4000-8000-00000000a001'
identity='{"placeId":"ChIJPromoteRace","businessName":"Promote race"}'
cleanup() {
  exec 9>&- || true
  if [[ -n "$session_a_pid" ]]; then kill "$session_a_pid" 2>/dev/null || true; wait "$session_a_pid" 2>/dev/null || true; fi
  psql "${psql_args[@]}" -c "delete from auth.users where id = '$owner'" >/dev/null
  rm -f "$work_dir/input" "$work_dir/a.log"
  rmdir "$work_dir"
}
trap cleanup EXIT

psql "${psql_args[@]}" <<SQL
insert into auth.users(id) values ('$owner');
insert into public.analysis_targets(id, owner_id, name, platform, source_url, google_place_id)
values ('$target', '$owner', 'Promote race', 'google_maps',
  'https://www.google.com/maps/place/PromoteRace', 'ChIJPromoteRace');
set role service_role;
do \$\$ declare reserved jsonb; begin
  reserved := public.reserve_ingestion_attempt('$target', '$owner');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, '$owner', 'promote-race-initial');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, '$owner',
    '[{"text":"Original one","rating":4,"source_review_id":"p1"},
      {"text":"Original two","rating":4,"source_review_id":"p2"},
      {"text":"Original three","rating":1,"source_review_id":"p3"}]'::jsonb, 0, '$identity'::jsonb, null);
end \$\$;
SQL
refresh=$(psql "${psql_args[@]}" -Atc "select public.reserve_reingestion_attempt('$target', '$owner')->'attempt'->>'id'")
psql "${psql_args[@]}" -Atc "select (public.bind_ingestion_job('$refresh', '$owner', 'promote-race-refresh')).id" >/dev/null

# What the owner's workspace reads, in ONE statement (one snapshot) so the parts can be compared:
# summary count | stored rows | summary average = row average | review texts | refresh status.
read_as_owner() {
  psql "${psql_args[@]}" -At <<SQL
set statement_timeout = '5s';
set role authenticated;
set request.jwt.claims to '{"sub":"$owner"}';
select s.review_count || '|' || (select count(*) from public.reviews r where r.analysis_target_id = '$target')
  || '|' || (s.average_rating = (select avg(r.rating) from public.reviews r where r.analysis_target_id = '$target'))
  || '|' || (select string_agg(r.review_text, ',' order by r.source_review_id) from public.reviews r
    where r.analysis_target_id = '$target')
  || '|' || (select a.status from public.ingestion_attempts a where a.id = '$refresh')
from public.get_review_summary('$target') s;
SQL
}
merge_lock_holders() {
  psql "${psql_args[@]}" -Atc "select count(*) from pg_catalog.pg_locks l
    join pg_catalog.pg_stat_activity a on a.pid = l.pid
    where a.application_name = 'reviewlens_promote_session_a' and l.locktype = 'advisory' and l.granted
      and ((l.classid::bigint << 32) | l.objid::bigint)
        = pg_catalog.hashtextextended('reviewlens:review-merge:' || '$target', 0)"
}

mkfifo "$work_dir/input"
exec 9<>"$work_dir/input"
psql "${psql_args[@]}" <"$work_dir/input" >"$work_dir/a.log" 2>&1 &
session_a_pid=$!
printf '%s\n' \
  '\pset tuples_only on' \
  '\pset format unaligned' \
  'begin;' \
  "set idle_in_transaction_session_timeout = '20s';" \
  "set application_name = 'reviewlens_promote_session_a';" \
  'set role service_role;' \
  "select (public.finish_ingestion_attempt('$refresh', '$owner', '[{\"text\":\"Edited one\",\"rating\":2,\"source_review_id\":\"p1\"},{\"text\":\"New four\",\"rating\":5,\"source_review_id\":\"p4\"},{\"text\":\"New five\",\"rating\":5,\"source_review_id\":\"p5\"}]'::jsonb, 0, '$identity'::jsonb, null)).saved_count;" \
  '\echo refresh_finished_uncommitted' >&9
ready=false
for ((poll = 0; poll < 100; poll++)); do
  if grep -q '^refresh_finished_uncommitted$' "$work_dir/a.log"; then ready=true; break; fi
  if ! kill -0 "$session_a_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ "$ready" != true ]]; then cat "$work_dir/a.log"; echo 'Refresh completion did not run'; exit 1; fi

# The uncommitted merge holds the per-target review-merge lock (serializing other writers) ...
if [[ $(merge_lock_holders) != 1 ]]; then echo 'The uncommitted refresh does not hold the review-merge lock'; exit 1; fi
# ... yet the owner's read neither waits (statement_timeout) nor sees any part of the refresh.
during=$(read_as_owner)
expected_during='3|3|true|Original one,Original two,Original three|processing'
if [[ "$during" != "$expected_during" ]]; then
  echo "Read during the uncommitted refresh saw: $during (expected $expected_during)"; exit 1
fi

printf '%s\n' 'commit;' '\q' >&9
wait "$session_a_pid"
session_a_pid=""
if ! grep -q '^2$' "$work_dir/a.log"; then cat "$work_dir/a.log"; echo 'The refresh did not save exactly 2 new reviews'; exit 1; fi
if [[ $(merge_lock_holders) != 0 ]]; then echo 'The review-merge lock outlived the transaction'; exit 1; fi

after=$(read_as_owner)
expected_after='5|5|true|Edited one,Original two,Original three,New four,New five|succeeded'
if [[ "$after" != "$expected_after" ]]; then
  echo "Read after the refresh committed saw: $after (expected $expected_after)"; exit 1
fi
echo 'ok - a refresh is promoted atomically: readers see the old or the accumulated dataset, never a mix'
