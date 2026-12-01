/**
 * S3-010 (S3-BR-015, S3-BR-019): one wording for "the current dataset" on every surface that shows
 * it (review summary, review browser). The current dataset is every persisted review of the
 * target: the deduplicated union of all collections and refreshes so far. Client-safe; the
 * returned strings are rendered as React text, so a target name is never interpreted as markup.
 */
export function currentDatasetDefinition(targetName: string): string {
  return `It is the deduplicated union of every review collected for ${targetName} so far.`;
}

export function reviewCountLabel(count: number): string {
  return `${count} ${count === 1 ? "review" : "reviews"}`;
}
