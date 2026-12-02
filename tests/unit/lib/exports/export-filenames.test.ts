import { exportFilename } from "@/lib/exports/export-filenames";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("exportFilename", () => {
  it("uses the analysis name and export-specific suffix", () => {
    expect(exportFilename("Blue Bottle Mint Plaza", ID, "reviews-csv")).toBe(
      "blue-bottle-mint-plaza-reviews.csv",
    );
    expect(exportFilename("Blue Bottle Mint Plaza", ID, "analysis-markdown")).toBe(
      "blue-bottle-mint-plaza-analysis.md",
    );
  });

  it.each([
    [" A  Blue---Bottle ", "a-blue-bottle-reviews.csv"],
    ["Blue/Bottle\\Mint: Plaza?", "blue-bottle-mint-plaza-reviews.csv"],
    ["Café São Paulo", "cafe-sao-paulo-reviews.csv"],
    ["東京", `analysis-target-${ID}-reviews.csv`],
    ["CON", "analysis-target-con-reviews.csv"],
    ["", `analysis-target-${ID}-reviews.csv`],
    ["../secret/../../reviews", "secret-reviews-reviews.csv"],
    ["name\r\nContent-Disposition: evil", "name-content-disposition-evil-reviews.csv"],
  ])("sanitizes %s", (name, expected) => {
    expect(exportFilename(name, ID, "reviews-csv")).toBe(expected);
  });

  it("keeps long filenames bounded while preserving the suffix and extension", () => {
    const filename = exportFilename("cafe ".repeat(100), ID, "analysis-markdown");
    expect(filename.length).toBeLessThanOrEqual(180);
    expect(filename.endsWith("-analysis.md")).toBe(true);
  });

  it("uses a safe deterministic fallback when the name has no meaningful ASCII characters", () => {
    expect(exportFilename("💥\u0000\r\n", "../../TARGET-123", "analysis-markdown")).toBe(
      "analysis-target-target-123-analysis.md",
    );
  });
});
