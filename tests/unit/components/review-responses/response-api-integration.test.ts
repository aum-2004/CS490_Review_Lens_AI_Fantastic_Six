/** @jest-environment node */

// G-005 compatibility: the real G-004 client and G-005 controller call G-003's actual handlers.
// Only authenticated-session lookup and database transport are replaced, using G-003's existing
// test double. This is not a substitute for the separate SQL/RLS suite or real PostgREST testing.
import { NextRequest } from "next/server";
import * as listRoute from "@/app/api/analysis-targets/[targetId]/review-responses/route";
import * as itemRoute from "@/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthenticatedUser } from "@/services/auth/auth-service";
import { createReviewResponse, loadReviewResponses } from "@/lib/api/review-responses";
import { ResponseController } from "@/components/review-responses/response-controller";
import {
  createFakeResponseDatabase,
  pgTimestamp,
} from "../../app/api/analysis-targets/[targetId]/review-responses/fake-response-database";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";

jest.mock("@/services/auth/auth-service", () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  connection: jest.fn().mockResolvedValue(undefined),
}));

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const REVIEW = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const reviews: ReviewDisplay[] = [
  { id: REVIEW, text: "Synthetic review", rating: 4, reviewerName: null, reviewDate: null },
];
let userId: string | null;
let db: ReturnType<typeof createFakeResponseDatabase>;
let controller: ResponseController;
let fetchSpy: jest.SpyInstance;

function database(responseCount = 0) {
  return createFakeResponseDatabase(
    () => userId,
    {
      targets: [TARGET, OTHER_TARGET].map((id) => ({
        id,
        owner_id: USER_A,
        name: "Synthetic target",
        platform: "google_maps",
        source_url: "https://www.google.com/maps/place/Synthetic",
        google_place_id: null,
        created_at: "2026-12-02T00:00:00Z",
      })),
      reviews: [
        REVIEW,
        ...Array.from(
          { length: responseCount },
          (_, n) => `cccccccc-cccc-4ccc-8ccc-${String(n + 1).padStart(12, "0")}`,
        ),
      ].map((id) => ({ id, analysis_target_id: TARGET, review_text: "Synthetic review" })),
      responses: Array.from({ length: responseCount }, (_, n) => ({
        id: `dddddddd-dddd-4ddd-8ddd-${String(n + 1).padStart(12, "0")}`,
        analysis_target_id: TARGET,
        review_id: `cccccccc-cccc-4ccc-8ccc-${String(n + 1).padStart(12, "0")}`,
        response_text: `Synthetic reply ${n}`,
        status: "draft",
        created_at: pgTimestamp(n),
        updated_at: pgTimestamp(n),
      })),
    },
    { maxRows: 3 },
  );
}

beforeEach(() => {
  userId = USER_A;
  db = database();
  controller = new ResponseController(TARGET);
  jest
    .mocked(getAuthenticatedUser)
    .mockImplementation(async () => (userId ? { id: userId, email: null } : null));
  jest.mocked(createSupabaseServerClient).mockImplementation(async () => db.client as never);
  fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const parts = url.pathname.split("/");
    const targetId = parts[3];
    const responseId = parts[5];
    const headers = new Headers(init?.headers);
    headers.set("origin", "http://localhost");
    const request = new NextRequest(url, { ...init, signal: init?.signal ?? undefined, headers });
    const params = Promise.resolve({ targetId, ...(responseId ? { responseId } : {}) });
    if (request.method === "GET") return listRoute.GET(request, { params } as never);
    if (request.method === "POST") return listRoute.POST(request, { params } as never);
    if (request.method === "PATCH") return itemRoute.PATCH(request, { params } as never);
    if (request.method === "DELETE") return itemRoute.DELETE(request, { params } as never);
    throw new Error("Unexpected method in local integration test");
  });
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  controller.stop();
  jest.restoreAllMocks();
});

async function start(currentReviews = reviews) {
  controller.setReviews(currentReviews);
  await new Promise<void>((resolve) => {
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().loadState !== "loading") {
        unsubscribe();
        resolve();
      }
    });
    controller.start();
  });
}

it("runs create, status, text reset, reload and delete through the published API and existing client", async () => {
  await start();
  expect(controller.getSnapshot().loadState).toBe("ready");
  await controller.save(REVIEW, "  Thanks for visiting!\n");
  expect(controller.getSnapshot().responses[0]).toMatchObject({
    responseText: "Thanks for visiting!",
    status: "draft",
  });
  await controller.changeStatus(REVIEW, "manually_posted");
  expect(controller.getSnapshot().responses[0].status).toBe("manually_posted");
  await controller.save(REVIEW, "New wording");
  expect(controller.getSnapshot().responses[0]).toMatchObject({
    responseText: "New wording",
    status: "draft",
  });
  await controller.changeStatus(REVIEW, "ready_to_post");
  await controller.save(REVIEW, " New wording ");
  expect(controller.getSnapshot().responses[0].status).toBe("ready_to_post");
  const persisted = controller.getSnapshot().responses;
  controller.stop();
  controller = new ResponseController(TARGET);
  await start();
  expect(controller.getSnapshot().responses).toEqual(persisted);
  await controller.remove(REVIEW);
  expect(controller.getSnapshot().responses).toEqual([]);
  expect(db.tables.reviews).toHaveLength(1);
});

it("maps a real duplicate 409 and recovers the persisted row without replacing it", async () => {
  await start();
  await createReviewResponse(TARGET, {
    reviewId: REVIEW,
    responseText: "Saved in another session",
  });
  await expect(controller.save(REVIEW, "Unsaved local draft")).rejects.toMatchObject({
    code: "RESPONSE_EXISTS",
    status: 409,
  });
  expect(controller.getSnapshot().responses[0].responseText).toBe("Saved in another session");
});

it("collects every HTTP page through the client despite short database result caps", async () => {
  db = database(1007);
  const responses = await loadReviewResponses(TARGET);
  expect(responses).toHaveLength(1007);
  expect(fetchSpy).toHaveBeenCalledTimes(11);
  expect(responses[1006].responseText).toBe("Synthetic reply 1006");
});

it("keeps another owned analysis empty and maps foreign-target access to the safe 404", async () => {
  await start();
  await controller.save(REVIEW, "Private synthetic reply");
  expect(await loadReviewResponses(OTHER_TARGET)).toEqual([]);
  userId = USER_B;
  await expect(loadReviewResponses(TARGET)).rejects.toMatchObject({
    code: "TARGET_NOT_FOUND",
    status: 404,
  });
  await controller.retry();
  expect(controller.getSnapshot().loadState).toBe("error");
  expect(controller.getSnapshot().responses).toEqual([]);
  expect(controller.getSnapshot().selectedReviewId).toBeNull();
});

it("maps actual session expiry to authentication-required and clears controller data", async () => {
  await start();
  await controller.save(REVIEW, "Private synthetic reply");
  userId = null;
  await controller.retry();
  expect(controller.getSnapshot()).toMatchObject({
    responses: [],
    authenticationRequired: true,
    loadState: "error",
  });
});
