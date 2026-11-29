import type { Metadata } from "next";
import { Suspense } from "react";

import { NewAnalysisTargetLoading, ProtectedNewAnalysisTargetPage } from "./page-content";

export const metadata: Metadata = {
  title: "Create target | ReviewLens AI",
  description: "Create a Google Maps analysis target in ReviewLens AI.",
};

export default function NewAnalysisTargetPage() {
  return (
    <Suspense fallback={<NewAnalysisTargetLoading />}>
      <ProtectedNewAnalysisTargetPage />
    </Suspense>
  );
}
