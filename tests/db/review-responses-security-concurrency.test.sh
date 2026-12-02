#!/usr/bin/env bash
# G-002 (#153). Use only on the throwaway database created by tests/db/run.sh.
set -euo pipefail

db=$1
if [[ ! "$db" =~ ^reviewlens_test_[0-9]+$ ]]; then
  echo "Expected a throwaway ReviewLens test database" >&2
  exit 2
fi

psql_args=(--no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db")
export PGOPTIONS="${PGOPTIONS:-} -c statement_timeout=10000 -c idle_in_transaction_session_timeout=15000"
work_dir=$(mktemp -d)
writer_pid=""
challenger_pid=""
owner='62020001-0000-4000-8000-000000000001'
target='62020001-0000-4000-8000-000000000011'
other_target='62020001-0000-4000-8000-000000000012'
identity='{"placeId":"ChIJG002Race","businessName":"G002 race"}'

cleanup() {
  exec 9>&-
  for pid in "$writer_pid" "$challenger_pid"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  psql "${psql_args[@]}" -c "delete from auth.users where id = '$owner'" >/dev/null
  rm -f "$work_dir/input" "$work_dir/writer.log" "$work_dir/challenger.log"
  rmdir "$work_dir"
}
trap cleanup EXIT

psql "${psql_args[@]}" <<SQL
insert into auth.users(id) values ('$owner');
insert into public.analysis_targets(id, owner_id, name, platform, source_url, google_place_id)
values ('$target', '$owner', 'G002 race', 'google_maps',
  'https://www.google.com/maps/place/G002Race', 'ChIJG002Race'),
  ('$other_target', '$owner', 'G002 unrelated', 'google_maps',
  'https://www.google.com/maps/place/G002Other', 'ChIJG002Other');
set role service_role;
do \$\$ declare reserved jsonb; begin
  reserved := public.reserve_ingestion_attempt('$target', '$owner');
  perform public.bind_ingestion_job((reserved->'attempt'->>'id')::uuid, '$owner', 'g002-race-initial');
  perform public.finish_ingestion_attempt((reserved->'attempt'->>'id')::uuid, '$owner',
    '[{"text":"Original","rating":4,"source_review_id":"g002-retained"},
      {"text":"Unanswered","rating":3,"source_review_id":"g002-unanswered"}]'::jsonb,
    0, '$identity'::jsonb, null);
end \$\$;
reset role;
insert into public.reviews (analysis_target_id, source_review_id, review_text, rating)
values ('$other_target', 'g002-unrelated', 'Unrelated review', 5);
SQL

read_db() {
  psql "${psql_args[@]}" -Atc "$1"
}

as_owner() {
  psql "${psql_args[@]}" -At <<SQL
set role authenticated;
set request.jwt.claims to '{"sub":"$owner"}';
$1
SQL
}

retained=$(read_db "select id from public.reviews where analysis_target_id = '$target' and source_review_id = 'g002-retained'")
unanswered=$(read_db "select id from public.reviews where analysis_target_id = '$target' and source_review_id = 'g002-unanswered'")
unrelated=$(read_db "select id from public.reviews where analysis_target_id = '$other_target'")
[[ -n "$retained" && -n "$unanswered" && -n "$unrelated" ]]

insert_response() {
  printf "insert into public.review_responses (analysis_target_id, review_id, response_text) values ('%s', '%s', '%s');" "$1" "$2" "$3"
}

fail() {
  echo "$1" >&2
  for log in writer challenger; do
    if [[ -f "$work_dir/$log.log" ]]; then cat "$work_dir/$log.log" >&2; fi
  done
  exit 1
}

mkfifo "$work_dir/input"
exec 9<>"$work_dir/input"

start_writer() {
  psql "${psql_args[@]}" -At <"$work_dir/input" >"$work_dir/writer.log" 2>&1 &
  writer_pid=$!
  printf '%s\n' 'begin;' "set local application_name = 'g002_writer_$$';" "$1" "$2" \
    '\echo g002_writer_ready' >&9
  for ((poll = 0; poll < 100; poll++)); do
    if grep -qx g002_writer_ready "$work_dir/writer.log"; then return; fi
    if ! kill -0 "$writer_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  fail 'Writer did not reach the uncommitted checkpoint'
}

commit_writer() {
  printf '%s\n' 'commit;' '\q' >&9
  wait "$writer_pid" || fail 'Writer transaction failed'
  writer_pid=""
}

start_challenger() {
  psql "${psql_args[@]}" --set VERBOSITY=verbose >"$work_dir/challenger.log" 2>&1 <<SQL &
set application_name = 'g002_challenger_$$';
set role authenticated;
set request.jwt.claims to '{"sub":"$owner"}';
$1
SQL
  challenger_pid=$!
  for ((poll = 0; poll < 100; poll++)); do
    if [[ $(read_db "select count(*) from pg_stat_activity challenger
      join pg_stat_activity writer on writer.pid = any(pg_blocking_pids(challenger.pid))
      where challenger.application_name = 'g002_challenger_$$'
        and writer.application_name = 'g002_writer_$$'") == 1 ]]; then return; fi
    if ! kill -0 "$challenger_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  fail 'Challenger did not wait on the concurrent writer'
}

expect_challenger_rejected() {
  if wait "$challenger_pid"; then fail 'Challenger unexpectedly succeeded'; fi
  challenger_pid=""
  if ! grep -q "ERROR:.*$1:" "$work_dir/challenger.log" ||
      ! grep -q "$2" "$work_dir/challenger.log"; then
    fail "Challenger did not fail with SQLSTATE $1 and constraint $2"
  fi
}

owner_role="set local role authenticated; set local request.jwt.claims to '{\"sub\":\"$owner\"}';"
as_owner "$(insert_response "$other_target" "$unrelated" 'Unrelated response')" >/dev/null
start_writer "$owner_role" "$(insert_response "$target" "$retained" 'First writer')"
start_challenger "$(insert_response "$target" "$retained" 'Second writer')"
commit_writer
expect_challenger_rejected 23505 review_responses_one_per_review_key

winner=$(as_owner "select id from public.review_responses where review_id = '$retained' and response_text = 'First writer'")
[[ -n "$winner" ]] || fail 'First writer did not persist'
[[ $(read_db "select count(*) from public.review_responses where review_id = '$retained'") == 1 ]] ||
  fail 'Concurrent creates did not leave exactly one response'
echo 'ok - a concurrent duplicate create leaves only the first committed response'

refresh=$(read_db "select public.reserve_reingestion_attempt('$target', '$owner')->'attempt'->>'id'")
read_db "select (public.bind_ingestion_job('$refresh', '$owner', 'g002-race-refresh')).id" >/dev/null

# The provider completion runs as service_role using the real refresh RPC. The owner edits an
# existing response before promotion commits. The retained review must keep its ID and response.
start_writer 'set local role service_role;' \
  "select (public.finish_ingestion_attempt('$refresh', '$owner',
    '[{\"text\":\"Refreshed review\",\"rating\":5,\"source_review_id\":\"g002-retained\"},
      {\"text\":\"New review\",\"rating\":4,\"source_review_id\":\"g002-new\"}]'::jsonb,
    0, '$identity'::jsonb, null)).status;"
edited=$(as_owner "update public.review_responses set response_text = 'During refresh'
  where id = '$winner' returning id;")
[[ "$edited" == "$winner" ]] || fail 'Owner edit during refresh did not persist'
commit_writer
[[ $(as_owner "select rr.id || '|' || rr.response_text || '|' || r.review_text
  from public.review_responses rr join public.reviews r on r.id = rr.review_id
  where rr.analysis_target_id = '$target' and r.id = '$retained';") == "$winner|During refresh|Refreshed review" ]] ||
  fail 'Successful refresh lost or reassociated the retained response'
[[ $(read_db "select count(*) from public.review_responses where analysis_target_id = '$target'") == 1 ]] ||
  fail 'Refresh duplicated a response or attached it to a new review'
echo 'ok - a response edit survives concurrent refresh on the same retained review ID'

start_writer "$owner_role" "select public.delete_owned_analysis('$target');"
start_challenger "$(insert_response "$target" "$unanswered" 'Concurrent with deletion')"
commit_writer
expect_challenger_rejected 23503 review_responses_review_same_target_fkey
[[ $(read_db "select (select count(*) from public.analysis_targets where id = '$target') || '|'
  || (select count(*) from public.reviews where analysis_target_id = '$target') || '|'
  || (select count(*) from public.review_responses where analysis_target_id = '$target')") == '0|0|0' ]] ||
  fail 'Target deletion did not remove the complete review/response subtree'
[[ $(as_owner "select response_text from public.review_responses where analysis_target_id = '$other_target';") == 'Unrelated response' ]] ||
  fail 'Deleting one target changed an unrelated response'
echo 'ok - deletion racing a response create leaves no orphan and preserves unrelated responses'
