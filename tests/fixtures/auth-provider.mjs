// Local test double only. Never deploy or use as an authentication implementation.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

const user = {
  id: "00000000-0000-4000-8000-000000000009",
  email: "fixture@example.com",
  aud: "authenticated",
  role: "authenticated",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  identities: [],
  created_at: "2026-01-01T00:00:00Z",
};
const tokens = new Map();
const refreshTokens = new Map();
const users = [
  user,
  { ...user, id: "00000000-0000-4000-8000-000000000010", email: "fixture-b@example.com" },
  { ...user, id: "00000000-0000-4000-8000-000000000011", email: "empty-fixture@example.com" },
  { ...user, id: "00000000-0000-4000-8000-000000000012", email: "unavailable-fixture@example.com" },
  { ...user, id: "00000000-0000-4000-8000-000000000013", email: "creation-fixture@example.com" },
  { ...user, id: "00000000-0000-4000-8000-000000000014", email: "mobile-fixture@example.com" },
  { ...user, id: "00000000-0000-4000-8000-000000000015", email: "supporting-fixture@example.com" },
];
// Dedicated deletion owner: other browser scenarios retain their seeded datasets/counts.
users.push({
  ...user,
  id: "00000000-0000-4000-8000-000000000016",
  email: "deletion-fixture@example.com",
});
const supportingTargetId = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
const targetRows = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    owner_id: user.id,
    name: "A coffee shop",
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/A+Coffee",
    created_at: "2026-11-01T12:00:00Z",
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
    owner_id: user.id,
    name: "A bookstore",
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/A+Books",
    created_at: "2026-11-02T12:00:00Z",
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    owner_id: user.id,
    name: "A bakery",
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/A+Bakery",
    created_at: "2026-11-03T12:00:00Z",
  },
  {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
    owner_id: users[1].id,
    name: "B restaurant",
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/B+Restaurant",
    created_at: "2026-11-02T12:00:00Z",
  },
  {
    id: supportingTargetId,
    owner_id: users[6].id,
    name: "Evidence studio",
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/Evidence+Studio",
    created_at: "2026-11-03T12:00:00Z",
  },
];
targetRows.push({
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
  owner_id: "00000000-0000-4000-8000-000000000016",
  name: "Deletion fixture",
  platform: "google_maps",
  source_url: "https://www.google.com/maps/place/DeletionFixture",
  created_at: "2026-11-01T12:00:00Z",
});
// Dedicated Save As owner (S3-003): copies never change other accounts' target counts.
const saveAsOwnerId = "00000000-0000-4000-8000-000000000017";
users.push({ ...user, id: saveAsOwnerId, email: "save-as-fixture@example.com" });
targetRows.push({
  id: "f5000000-0000-4000-8000-000000000001",
  owner_id: saveAsOwnerId,
  name: "Save As bakery",
  platform: "google_maps",
  source_url: "https://www.google.com/maps/place/SaveAsBakery",
  created_at: "2026-11-04T12:00:00Z",
});
// Dedicated Clear history owner (S3-008): clearing never changes other scenarios' saved history.
const clearHistoryOwnerId = "00000000-0000-4000-8000-000000000018";
const clearHistoryTargetId = "c8000000-0000-4000-8000-000000000001";
users.push({ ...user, id: clearHistoryOwnerId, email: "clear-history-fixture@example.com" });
targetRows.push({
  id: clearHistoryTargetId,
  owner_id: clearHistoryOwnerId,
  name: "Clear history cafe",
  platform: "google_maps",
  source_url: "https://www.google.com/maps/place/ClearHistoryCafe",
  created_at: "2026-11-05T12:00:00Z",
});
const clearedHistoryTargets = new Set();
let failNextHistoryClear = false;
let saveAsSequence = 1;
const originalTargetNames = new Map(targetRows.map((row) => [row.id, row.name]));
// Dedicated owner/dataset so S3-014 never changes the existing accounts' review counts.
const supportingReviewRows = Array.from({ length: 7 }, (_, index) => ({
  id: `d1000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  analysis_target_id: supportingTargetId,
  review_text: `Evidence studio saved review ${index + 1}.`,
  rating: 4,
  reviewer_name: "Fixture reviewer",
  review_date: "2026-11-01T12:00:00Z",
  source_review_id: null,
  review_url: null,
  source_metadata: null,
  created_at: `2026-11-01T12:00:0${index}Z`,
}));
let refreshed = 0;
let sequence = 0;
let createdTargetSequence = 0;
let failNextLogout = false;
let failStatusReads = false;
const ingestionRows = targetRows
  .filter(
    (row) =>
      row.name !== "A coffee shop" &&
      row.name !== "Deletion fixture" &&
      row.owner_id !== saveAsOwnerId,
  )
  .map((target) => ({
    id: "ingestion-" + target.id,
    analysis_target_id: target.id,
    owner_id: target.owner_id,
    source_url: target.source_url,
    submitted_query: "ChIJSynthetic",
    query_kind: "place_id",
    expected_place_id: "ChIJSynthetic",
    provider_request_id: "synthetic-job-" + target.id,
    status:
      target.name === "A bakery" || target.id === supportingTargetId
        ? "succeeded"
        : target.name === "A bookstore"
          ? "failed"
          : "processing",
    started_at: "2026-11-06T12:00:00Z",
    finished_at: target.name === "B restaurant" ? null : "2026-11-06T12:01:00Z",
    saved_count:
      target.id === supportingTargetId
        ? supportingReviewRows.length
        : target.name === "A bakery"
          ? 1
          : 0,
    skipped_count: 0,
    error_code: target.name === "A bookstore" ? "PROVIDER_QUOTA" : null,
    identity_basis:
      target.name === "A bakery" || target.id === supportingTargetId ? "expected_place_id" : null,
    verified_identity:
      target.name === "A bakery" || target.id === supportingTargetId
        ? { placeId: "ChIJSynthetic", businessName: target.name }
        : null,
  }));
ingestionRows.push({
  id: "ingestion-f5000000-0000-4000-8000-000000000001",
  analysis_target_id: "f5000000-0000-4000-8000-000000000001",
  owner_id: saveAsOwnerId,
  source_url: "https://www.google.com/maps/place/SaveAsBakery",
  submitted_query: "https://www.google.com/maps/place/SaveAsBakery",
  query_kind: "source_url",
  expected_place_id: null,
  provider_request_id: "synthetic-job-save-as",
  status: "succeeded",
  started_at: "2026-11-06T12:00:00Z",
  finished_at: "2026-11-06T12:01:00Z",
  saved_count: 1,
  skipped_count: 0,
  error_code: null,
  identity_basis: "provider_resolved",
  verified_identity: { placeId: "ChIJSaveAs", businessName: "Save As Bakery Co" },
});

// Dedicated S3-012 owner: a first collection succeeded, then a refresh failed. Added after
// ingestionRows so the shared one-attempt-per-target rows above never include it; its attempts and
// reviews live in refreshFailure, which /fixture/refresh-failure/* resets or advances.
const refreshFailureOwnerId = "00000000-0000-4000-8000-000000000018";
const refreshFailureTargetId = "f1200000-0000-4000-8000-000000000001";
users.push({ ...user, id: refreshFailureOwnerId, email: "refresh-failure-fixture@example.com" });
targetRows.push({
  id: refreshFailureTargetId,
  owner_id: refreshFailureOwnerId,
  name: "Refresh failure bakery",
  platform: "google_maps",
  source_url: "https://www.google.com/maps/place/RefreshFailureBakery",
  created_at: "2026-11-05T12:00:00Z",
});
function refreshFailureAttempt(overrides) {
  return {
    id: "f1200000-0000-4000-8000-0000000000a1",
    analysis_target_id: refreshFailureTargetId,
    owner_id: refreshFailureOwnerId,
    source_url: "https://www.google.com/maps/place/RefreshFailureBakery",
    submitted_query: "ChIJSynthetic",
    query_kind: "place_id",
    expected_place_id: "ChIJSynthetic",
    provider_request_id: "synthetic-job-refresh-failure-1",
    status: "succeeded",
    started_at: "2026-11-20T12:00:00Z",
    finished_at: "2026-11-20T12:01:00Z",
    saved_count: 3,
    skipped_count: 0,
    error_code: null,
    identity_basis: "expected_place_id",
    verified_identity: { placeId: "ChIJSynthetic", businessName: "Refresh failure bakery" },
    attempt_kind: "initial",
    ...overrides,
  };
}
function refreshFailureReview(index, text, rating) {
  return {
    id: `f1200000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    analysis_target_id: refreshFailureTargetId,
    review_text: text,
    rating,
    reviewer_name: "Fixture reviewer",
    review_date: "2026-11-01T12:00:00Z",
    source_review_id: `refresh-failure-${index}`,
    review_url: null,
    source_metadata: null,
    created_at: `2026-11-20T12:00:0${index}Z`,
  };
}
function refreshFailureInitialState() {
  return {
    attempts: [
      refreshFailureAttempt({}),
      refreshFailureAttempt({
        id: "f1200000-0000-4000-8000-0000000000a2",
        provider_request_id: "synthetic-job-refresh-failure-2",
        status: "failed",
        started_at: "2026-11-27T09:00:00Z",
        finished_at: "2026-11-27T09:01:00Z",
        saved_count: 0,
        error_code: "NO_REVIEWS",
        identity_basis: null,
        verified_identity: null,
        attempt_kind: "reingest",
      }),
    ],
    reviews: [
      refreshFailureReview(1, "Known good sourdough review", 5),
      refreshFailureReview(2, "Known good espresso review", 4),
      refreshFailureReview(3, "Known good long queue review", 2),
    ],
  };
}
let refreshFailure = refreshFailureInitialState();
const refreshFailureLatest = () => refreshFailure.attempts.at(-1);

function session(lifetime = 3600, sessionUser = user) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: sessionUser.id,
      email: sessionUser.email,
      aud: "authenticated",
      role: "authenticated",
      iat: now,
      exp: now + lifetime,
      jti: String(++sequence),
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", "dummy-test-signing-secret")
    .update(`${header}.${payload}`)
    .digest("base64url");
  const token = `${header}.${payload}.${signature}`;
  const refresh = `dummy-refresh-${sequence}`;
  tokens.set(token, { expiry: now + lifetime, user: sessionUser });
  refreshTokens.set(refresh, sessionUser);
  return {
    access_token: token,
    refresh_token: refresh,
    token_type: "bearer",
    expires_in: lifetime,
    expires_at: now + lifetime,
    user: sessionUser,
  };
}

createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1:54329");
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  const send = (status, body) => {
    response.writeHead(status);
    response.end(JSON.stringify(body));
  };
  if (url.pathname === "/ready") return send(200, { ready: true });
  if (url.pathname === "/stats") return send(200, { refreshed });
  if (url.pathname === "/fixture/url-completion-on") {
    const target = targetRows[0];
    if (!ingestionRows.some((row) => row.analysis_target_id === target.id))
      ingestionRows.push({
        ...ingestionRows.find((row) => row.status === "succeeded"),
        id: "synthetic-url-attempt",
        analysis_target_id: target.id,
        owner_id: target.owner_id,
        source_url: target.source_url,
        submitted_query: target.source_url,
        query_kind: "source_url",
        expected_place_id: null,
        identity_basis: "provider_resolved",
        skipped_count: url.searchParams.get("partial") === "true" ? 2 : 0,
        verified_identity: { placeId: "ChIJSynthetic", businessName: "Provider coffee shop" },
      });
    return send(200, {});
  }
  if (url.pathname === "/fixture/url-completion-off") {
    const index = ingestionRows.findIndex((row) => row.id === "synthetic-url-attempt");
    if (index >= 0) ingestionRows.splice(index, 1);
    return send(200, {});
  }
  if (url.pathname === "/fixture/refresh-failure/reset") {
    refreshFailure = refreshFailureInitialState();
    return send(200, {});
  }
  // The persisted result of a successful retry: a new succeeded refresh merged one new review.
  if (url.pathname === "/fixture/refresh-failure/retry-succeeded") {
    if (refreshFailureLatest().status !== "succeeded") {
      refreshFailure.attempts.push(
        refreshFailureAttempt({
          id: "f1200000-0000-4000-8000-0000000000a3",
          provider_request_id: "synthetic-job-refresh-failure-3",
          started_at: "2026-11-28T09:00:00Z",
          finished_at: "2026-11-28T09:01:00Z",
          saved_count: 1,
          attempt_kind: "reingest",
        }),
      );
      refreshFailure.reviews.push(refreshFailureReview(4, "Newly collected croissant review", 4));
    }
    return send(200, {});
  }
  if (url.pathname === "/fail-status-reads") {
    failStatusReads = true;
    return send(200, {});
  }
  if (url.pathname === "/restore-status-reads") {
    failStatusReads = false;
    return send(200, {});
  }
  if (url.pathname === "/fail-next-logout") {
    failNextLogout = true;
    return send(200, { ready: true });
  }
  // Explicit test control: inject an expired session after login to exercise Proxy.
  if (url.pathname === "/expired-session") return send(200, session(-60));

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body;
  try {
    body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  } catch {
    return send(400, { code: "bad_json", message: "Invalid test request" });
  }

  const token = (request.headers.authorization || "").replace(/^Bearer /i, "");
  if (url.pathname === "/rest/v1/rpc/get_review_summary" && request.method === "POST") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    const target = targetRows.find(
      (row) => row.id === body.p_target_id && row.owner_id === identity.user.id,
    );
    if (!target) return send(404, { code: "P0002", message: "Target unavailable" });
    if (target.id === refreshFailureTargetId) {
      const ratings = refreshFailure.reviews.map((row) => row.rating);
      return send(200, [
        {
          review_count: ratings.length,
          average_rating: ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length,
        },
      ]);
    }
    // Match the single persisted rating-4 review returned below; new targets have no rows.
    const empty = target.id.startsWith("cccccccc-");
    if (target.id === supportingTargetId)
      return send(200, [{ review_count: supportingReviewRows.length, average_rating: 4 }]);
    return send(200, [{ review_count: empty ? 0 : 1, average_rating: empty ? null : 4 }]);
  }
  if (
    [
      "/rest/v1/latest_ingestion_attempts",
      "/rest/v1/ingestion_attempts",
      "/rest/v1/analysis_target_ingestion_status",
    ].includes(url.pathname) &&
    request.method === "GET"
  ) {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    if (failStatusReads) return send(500, { message: "private fixture status failure" });
    if (url.searchParams.get("owner_id") !== "eq." + identity.user.id) return send(400, {});
    const filter = url.searchParams.get("analysis_target_id");
    // S3-012 target: several attempts, so honor the status filter and newest-first order.
    if (
      filter === "eq." + refreshFailureTargetId &&
      url.pathname !== "/rest/v1/analysis_target_ingestion_status"
    ) {
      if (identity.user.id !== refreshFailureOwnerId) return send(200, null);
      const newestFirst = [...refreshFailure.attempts].reverse();
      const status = url.searchParams.get("status");
      return send(
        200,
        url.pathname === "/rest/v1/latest_ingestion_attempts"
          ? newestFirst[0]
          : (newestFirst.find((row) => !status || status === "eq." + row.status) ?? null),
      );
    }
    if (url.pathname === "/rest/v1/analysis_target_ingestion_status") {
      return send(
        200,
        targetRows
          .filter((target) => target.owner_id === identity.user.id && filter?.includes(target.id))
          .map((target) => {
            const attempt =
              target.id === refreshFailureTargetId
                ? refreshFailureLatest()
                : ingestionRows.find((row) => row.analysis_target_id === target.id);
            return {
              analysis_target_id: target.id,
              owner_id: target.owner_id,
              state: attempt?.status ?? "not_ingested",
              started_at: attempt?.started_at ?? null,
              finished_at: attempt?.finished_at ?? null,
              saved_count: attempt?.saved_count ?? 0,
              skipped_count: attempt?.skipped_count ?? 0,
              error_code: attempt?.error_code ?? null,
              identity_basis: attempt?.identity_basis ?? null,
              provider_business_name: attempt?.verified_identity?.businessName ?? null,
            };
          }),
      );
    }
    const rows = ingestionRows.filter(
      (row) =>
        row.owner_id === identity.user.id &&
        (filter?.startsWith("eq.")
          ? filter === "eq." + row.analysis_target_id
          : filter?.includes(row.analysis_target_id)) &&
        (!url.searchParams.has("provider_request_id") ||
          url.searchParams.get("provider_request_id") === "eq." + row.provider_request_id),
    );
    return send(200, filter?.startsWith("eq.") ? (rows[0] ?? null) : rows);
  }
  if (url.pathname === "/rest/v1/rpc/save_analysis_as" && request.method === "POST") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    // Models the RPC: its own ownership check, a new id, copied reviews and ingestion summary.
    const source = targetRows.find(
      (row) => row.id === body.p_source_target_id && row.owner_id === identity.user.id,
    );
    if (!source) return send(404, { code: "P0002", message: "Target unavailable" });
    if (Object.keys(body).sort().join(",") !== "p_name,p_source_target_id") return send(400, {});
    const copy = {
      ...source,
      id: `f5000000-0000-4000-8000-${String(++saveAsSequence).padStart(12, "0")}`,
      name: body.p_name,
      created_at: new Date(Date.UTC(2026, 10, 8, 12, 0, saveAsSequence)).toISOString(),
    };
    targetRows.push(copy);
    originalTargetNames.set(copy.id, originalTargetNames.get(source.id));
    const attempt = ingestionRows.find(
      (row) => row.analysis_target_id === source.id && row.status === "succeeded",
    );
    if (attempt)
      ingestionRows.push({
        ...attempt,
        id: "ingestion-" + copy.id,
        analysis_target_id: copy.id,
        provider_request_id: "save-as:" + copy.id,
      });
    return send(200, copy.id);
  }
  if (url.pathname === "/fixture/clear-history/reset") {
    clearedHistoryTargets.clear();
    failNextHistoryClear = false;
    return send(200, {});
  }
  if (url.pathname === "/fixture/clear-history/fail-next") {
    failNextHistoryClear = true;
    return send(200, {});
  }
  if (url.pathname === "/rest/v1/rpc/clear_review_qa_history" && request.method === "POST") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    if (failNextHistoryClear) {
      failNextHistoryClear = false;
      return send(500, { message: "private fixture clear failure" });
    }
    // Models the RPC's own ownership check; it removes only that target's history.
    const target = targetRows.find(
      (row) => row.id === body.p_target_id && row.owner_id === identity.user.id,
    );
    if (!target) return send(404, { code: "P0002", message: "Target unavailable" });
    const removed =
      target.id === clearHistoryTargetId && !clearedHistoryTargets.has(target.id) ? 2 : 0;
    clearedHistoryTargets.add(target.id);
    return send(200, removed);
  }
  if (url.pathname === "/rest/v1/rpc/delete_owned_analysis" && request.method === "POST") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    // Models the RPC's own ownership check, independent of the preceding target GET.
    const index = targetRows.findIndex(
      (row) => row.id === body.p_target_id && row.owner_id === identity.user.id,
    );
    if (index === -1) return send(200, false);
    targetRows.splice(index, 1);
    for (const attempt of ingestionRows) {
      if (attempt.analysis_target_id === body.p_target_id) attempt.analysis_target_id = null;
    }
    return send(200, true);
  }
  if (url.pathname === "/rest/v1/analysis_targets" && request.method === "POST") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) {
      return send(401, { message: "Fixture database requires identity" });
    }

    const expectedKeys = ["name", "owner_id", "platform", "source_url"];
    if (
      !body ||
      Array.isArray(body) ||
      typeof body !== "object" ||
      Object.keys(body).sort().join(",") !== expectedKeys.join(",") ||
      body.owner_id !== identity.user.id ||
      typeof body.name !== "string" ||
      body.platform !== "google_maps" ||
      typeof body.source_url !== "string"
    ) {
      return send(400, { message: "Fixture requires a constrained owner-scoped target insert" });
    }

    const createdIndex = ++createdTargetSequence;
    const row = {
      id: `cccccccc-cccc-4ccc-8ccc-${String(createdIndex).padStart(12, "0")}`,
      owner_id: identity.user.id,
      name: body.name,
      platform: body.platform,
      source_url: body.source_url,
      google_place_id: null,
      created_at: new Date(Date.UTC(2026, 10, 7, 12, 0, createdIndex)).toISOString(),
    };
    targetRows.push(row);
    return send(201, row);
  }
  if (url.pathname === "/rest/v1/analysis_targets" && request.method === "PATCH") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) {
      return send(401, { message: "Fixture database requires identity" });
    }
    if (
      url.searchParams.get("owner_id") !== "eq." + identity.user.id ||
      !body ||
      Object.keys(body).join(",") !== "name" ||
      typeof body.name !== "string"
    ) {
      return send(400, { message: "Fixture requires owner-scoped name-only update" });
    }
    const row = targetRows.find(
      (row) => row.owner_id === identity.user.id && "eq." + row.id === url.searchParams.get("id"),
    );
    if (!row) return send(200, null);
    row.name = body.name;
    return send(200, row);
  }
  if (url.pathname === "/rest/v1/analysis_targets" && request.method === "GET") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) {
      return send(401, { message: "Fixture database requires identity" });
    }
    // Assert application-level scoping as well as simulating database RLS.
    if (url.searchParams.get("owner_id") !== "eq." + identity.user.id) {
      return send(400, { message: "Fixture requires owner-scoped query" });
    }
    if (identity.user.email === "unavailable-fixture@example.com") {
      return send(500, { message: "private fixture database failure" });
    }
    const rows = targetRows
      .filter((row) => row.owner_id === identity.user.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    const targetFilter = url.searchParams.get("id");
    if (targetFilter) {
      const target = rows.find((row) => "eq." + row.id === targetFilter);
      return send(200, target ? { ...target, google_place_id: null } : null);
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    // Model the bounded single-query list contract through the real SDK.
    if (url.searchParams.get("limit") !== "200" || offset !== 0) {
      return send(400, { message: "Fixture requires bounded list query" });
    }
    const limit = 200;
    return send(200, rows.slice(offset, offset + limit));
  }
  if (url.pathname === "/rest/v1/review_qa_exchanges" && request.method === "GET") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    const target = targetRows.find(
      (row) =>
        "eq." + row.id === url.searchParams.get("analysis_target_id") &&
        row.owner_id === identity.user.id,
    );
    if (!target) return send(200, []);
    if (
      url.searchParams.get("order") !== "created_at.asc,id.asc" ||
      url.searchParams.get("limit") !== "200"
    )
      return send(400, {});
    const questions = clearedHistoryTargets.has(target.id)
      ? []
      : target.id === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"
        ? ["Bakery bread quality?", "Bakery queue length?"]
        : target.id === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
          ? ["Cafe espresso taste?"]
          : target.id === clearHistoryTargetId
            ? ["Clear history espresso?", "Clear history pastries?"]
            : [];
    return send(
      200,
      questions.map((question, index) => ({
        id: `e0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        question,
        outcome: "insufficient_evidence",
        answer: `Saved response: ${question}`,
        cited_review_ids: [],
        created_at: `2026-11-28T10:00:0${index}Z`,
      })),
    );
  }
  if (url.pathname === "/rest/v1/reviews" && request.method === "GET") {
    const identity = tokens.get(token);
    if (!identity || identity.expiry <= Math.floor(Date.now() / 1000)) return send(401, {});
    const target = targetRows.find(
      (row) =>
        "eq." + row.id === url.searchParams.get("analysis_target_id") &&
        row.owner_id === identity.user.id,
    );
    const exactCount = request.headers.prefer?.includes("count=exact");
    if (target?.id === refreshFailureTargetId) {
      const rows = refreshFailure.reviews;
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? rows.length);
      if (exactCount) response.setHeader("Content-Range", `0-${rows.length - 1}/${rows.length}`);
      return send(200, rows.slice(offset, offset + limit));
    }
    if (target?.id === supportingTargetId) {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? supportingReviewRows.length);
      if (exactCount) response.setHeader("Content-Range", `0-6/${supportingReviewRows.length}`);
      return send(200, supportingReviewRows.slice(offset, offset + limit));
    }
    if (exactCount)
      response.setHeader(
        "Content-Range",
        target && !target.id.startsWith("cccccccc-") ? "0-0/1" : "*/0",
      );
    if (!target) return send(200, []);
    // Newly created targets have no reviews until an ingestion actually persists them.
    if (target.id.startsWith("cccccccc-")) return send(200, []);
    if (url.searchParams.has("offset") && url.searchParams.get("offset") !== "0")
      return send(200, []);
    return send(200, [
      {
        id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
        analysis_target_id: target.id,
        review_text: "Saved review for " + originalTargetNames.get(target.id),
        rating: 4,
        reviewer_name: "Fixture reviewer",
        review_date: "2026-11-01T12:00:00Z",
        source_review_id: null,
        review_url: null,
        source_metadata: null,
        created_at: "2026-11-01T12:00:00Z",
      },
    ]);
  }
  if (url.pathname === "/auth/v1/token") {
    if (url.searchParams.get("grant_type") === "refresh_token") {
      const sessionUser = refreshTokens.get(body.refresh_token);
      if (!sessionUser)
        return send(400, { code: "refresh_token_not_found", message: "Invalid fixture refresh" });
      refreshTokens.delete(body.refresh_token);
      refreshed++;
      return send(200, session(3600, sessionUser));
    }
    const sessionUser = users.find((candidate) => candidate.email === body.email);
    if (sessionUser && body.password === "dummy-password")
      return send(200, session(3600, sessionUser));
    return send(400, { code: "invalid_credentials", message: "Fixture credentials rejected" });
  }
  if (url.pathname === "/auth/v1/user") {
    const identity = tokens.get(token);
    return identity && identity.expiry > Math.floor(Date.now() / 1000)
      ? send(200, identity.user)
      : send(401, { code: "bad_jwt", message: "Fixture token rejected" });
  }
  if (url.pathname === "/auth/v1/logout") {
    if (failNextLogout) {
      failNextLogout = false;
      return send(500, { message: "private fixture logout failure" });
    }
    const identity = tokens.get(token);
    tokens.delete(token);
    for (const [refresh, sessionUser] of refreshTokens) {
      if (sessionUser.id === identity?.user.id) refreshTokens.delete(refresh);
    }
    return send(200, {});
  }
  if (url.pathname === "/auth/v1/signup") return send(200, { ...user, email: body.email });
  return send(404, { message: "Unsupported fixture endpoint" });
}).listen(54329, "127.0.0.1");
