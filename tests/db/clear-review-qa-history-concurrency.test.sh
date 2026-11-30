#!/usr/bin/env bash
# S3-008, real PostgreSQL sessions. Session A clears an analysis's Q&A history but has not committed.
# Session B saves the answer to a question that was asked before the clear (generation 0). B must
# wait for A's per-analysis history lock and then be refused, so the cleared history stays empty.
set -euo pipefail
psql_args=(--no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "${1:?throwaway database required}")
work_dir=$(mktemp -d)
session_a_pid=""
session_b_pid=""
owner='38800000-0000-4000-8000-0000000000a1'
target='38800000-0000-4000-8000-0000000000b1'
cleanup() {
  exec 9>&- || true
  for pid in "$session_a_pid" "$session_b_pid"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  psql "${psql_args[@]}" -c "delete from auth.users where id = '$owner'" >/dev/null
  rm -f "$work_dir/input" "$work_dir/a.log" "$work_dir/b.log"
  rmdir "$work_dir"
}
trap cleanup EXIT

psql "${psql_args[@]}" <<SQL
insert into auth.users(id) values ('$owner');
insert into public.analysis_targets(id, owner_id, name, platform, source_url) values
  ('$target', '$owner', 'Clear race', 'google_maps', 'https://www.google.com/maps/place/ClearRace');
insert into public.review_qa_exchanges(analysis_target_id, question, outcome, answer, prompt_version)
values ('$target', 'Old question', 'out_of_scope', 'No.', 'v1');
SQL

# Session A: an uncommitted clear.
mkfifo "$work_dir/input"
exec 9<>"$work_dir/input"
psql "${psql_args[@]}" <"$work_dir/input" >"$work_dir/a.log" 2>&1 &
session_a_pid=$!
printf '%s\n' \
  'begin;' \
  "set idle_in_transaction_session_timeout = '20s';" \
  'set role authenticated;' \
  "set request.jwt.claims to '{\"sub\":\"$owner\"}';" \
  "select public.clear_review_qa_history('$target');" \
  '\echo session_a_cleared' >&9
ready=false
for ((poll = 0; poll < 100; poll++)); do
  if grep -q '^session_a_cleared$' "$work_dir/a.log"; then ready=true; break; fi
  if ! kill -0 "$session_a_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ "$ready" != true ]]; then cat "$work_dir/a.log"; echo "session A did not clear"; exit 1; fi

# Session B: saves an answer to a question asked before the clear.
psql --no-psqlrc --quiet --dbname "$1" -At >"$work_dir/b.log" 2>&1 <<SQL &
set application_name = 'reviewlens_clear_history_session_b';
set statement_timeout = '15s';
set role authenticated;
set request.jwt.claims to '{"sub":"$owner"}';
select id from public.record_review_qa_exchange('$target', 'In-flight question', 'out_of_scope',
  'No.', 'v1', '{}', 0);
SQL
session_b_pid=$!
blocked=false
for ((poll = 0; poll < 100; poll++)); do
  if [[ $(psql "${psql_args[@]}" -Atc "select count(*) from pg_stat_activity where datname = current_database() and application_name = 'reviewlens_clear_history_session_b' and wait_event_type = 'Lock'") == 1 ]]; then
    blocked=true; break
  fi
  if ! kill -0 "$session_b_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
# Release A only after observing B's lock wait (or its erroneous completion).
printf '%s\n' 'commit;' '\q' >&9
exec 9>&-
wait "$session_a_pid"
session_a_pid=""
wait "$session_b_pid" || true
session_b_pid=""
if [[ "$blocked" != true ]]; then cat "$work_dir/b.log"; echo "the save did not wait for the in-flight clear"; exit 1; fi
if ! grep -q 'QA_HISTORY_CLEARED' "$work_dir/b.log"; then
  cat "$work_dir/b.log"; echo "the save was not refused after the clear"; exit 1
fi
if [[ $(psql "${psql_args[@]}" -Atc "select count(*) from public.review_qa_exchanges where analysis_target_id = '$target'") != 0 ]]; then
  echo "history is not empty after the clear"; exit 1
fi

echo 'ok - an answer to a question asked before a concurrent clear is not saved'
