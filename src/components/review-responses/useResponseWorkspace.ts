"use client";

import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import { ResponseController } from "./response-controller";

export function useResponseWorkspace(userId: string, targetId: string, reviews: ReviewDisplay[]) {
  const router = useRouter();
  // Neither a same-target review refresh nor browser/manager filtering changes the owner of state.
  // A new account/target gets a fresh empty snapshot even before layout effects run.
  const controller = useMemo(() => {
    void userId;
    return new ResponseController(targetId);
  }, [userId, targetId]);
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useLayoutEffect(() => {
    controller.setReviews(reviews);
  }, [controller, reviews]);
  useLayoutEffect(() => {
    controller.start();
    return controller.stop;
  }, [controller]);
  useEffect(() => {
    if (snapshot.authenticationRequired) {
      router.replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
    }
  }, [router, snapshot.authenticationRequired, targetId]);
  return { controller, snapshot };
}
