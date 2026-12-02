import { Fragment, useId } from "react";
import type { CitationView } from "@/lib/qa/citations";
import { SupportingReviews } from "./SupportingReviews";

export function CitedAnswer({ view }: { view: CitationView }) {
  const prefix = useId();
  const reviewAnchor = (number: number) => `${prefix}-review-${number}`;

  return (
    <>
      <p className="max-w-prose whitespace-pre-wrap break-words">
        {view.parts.map((part, index) => (
          <Fragment key={index}>
            {typeof part === "string" ? (
              part
            ) : part.review ? (
              <a
                href={`#${reviewAnchor(part.number)}`}
                aria-label={`Go to supporting review ${part.number}`}
                className="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {part.label}
              </a>
            ) : (
              part.label
            )}
          </Fragment>
        ))}
      </p>
      <SupportingReviews citations={view.citations} reviewAnchor={reviewAnchor} />
    </>
  );
}
