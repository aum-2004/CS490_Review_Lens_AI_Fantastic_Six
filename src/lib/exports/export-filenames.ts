/** Export filename kinds are deliberately closed so callers cannot provide a suffix or extension. */
export type ExportType = "reviews-csv" | "analysis-markdown";

const EXPORTS: Record<ExportType, { suffix: string; extension: string }> = {
  "reviews-csv": { suffix: "reviews", extension: ".csv" },
  "analysis-markdown": { suffix: "analysis", extension: ".md" },
};
const MAX_FILENAME_LENGTH = 180;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * Create a portable attachment filename from persisted analysis data.
 * NFKD compatibility decomposition followed by removal of combining marks maps common accented
 * Latin names (e.g. café -> cafe); remaining non-ASCII letters are safely omitted. Names without
 * any ASCII letters or digits use a stable target-ID fallback. The target ID is itself reduced to
 * safe ASCII characters, so neither field can add path or header syntax.
 */
export function exportFilename(analysisName: string, targetId: string, type: ExportType): string {
  const { suffix, extension } = EXPORTS[type];
  const normalized = analysisName.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const slug = normalized
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const safeId =
    targetId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "unknown";
  let base = slug || `analysis-target-${safeId}`;
  // Keep the basename safe on Windows even for the rare case where the generated stem is reserved.
  if (WINDOWS_RESERVED.test(base)) base = `analysis-target-${base}`;

  const tail = `-${suffix}${extension}`;
  const stem = base.slice(0, Math.max(1, MAX_FILENAME_LENGTH - tail.length)).replace(/-+$/g, "");
  return `${stem || "analysis"}${tail}`;
}
