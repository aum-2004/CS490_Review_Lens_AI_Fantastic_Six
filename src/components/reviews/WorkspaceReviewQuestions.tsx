"use client";

import type { ComponentProps } from "react";
import { ClearQaHistory } from "./ClearQaHistory";
import { ReviewQuestions } from "./ReviewQuestions";

/**
 * The workspace's Q&A panel with S3-008's Clear button in S3-007's `historyActions` slot. A client
 * component, because the server-rendered workspace cannot pass a component as a prop.
 */
export function WorkspaceReviewQuestions(
  props: Omit<ComponentProps<typeof ReviewQuestions>, "historyActions">,
) {
  return <ReviewQuestions {...props} historyActions={ClearQaHistory} />;
}
