import { describe, expect, test } from "vitest";
import {
  NO_RATINGS,
  averageToOneDecimal,
  formatAverage,
  ratingKey,
  scoreCountLabel,
  summarizeRatingRows,
  summaryFor,
} from "./rating-summary";

const pickId = "0c70be70-0000-4000-8000-000000000010";

describe("rating summary", () => {
  test("averages to one decimal from the integer total, rounding half up", () => {
    expect(averageToOneDecimal(13, 3)).toBe(4.3);
    expect(averageToOneDecimal(29, 20)).toBe(1.5);
    expect(averageToOneDecimal(5, 1)).toBe(5);
    expect(averageToOneDecimal(0, 0)).toBeNull();
  });

  test("always prints one decimal", () => {
    expect(formatAverage(4)).toBe("4.0");
    expect(formatAverage(4.3)).toBe("4.3");
    expect(formatAverage(1.5)).toBe("1.5");
  });

  test("says score or scores", () => {
    expect(scoreCountLabel(1)).toBe("1 score");
    expect(scoreCountLabel(0)).toBe("0 scores");
    expect(scoreCountLabel(12)).toBe("12 scores");
  });

  test("keys main and also separately, and keeps this member's own stars", () => {
    const summaries = summarizeRatingRows([
      { pickId, slot: "main", count: 3, sum: 13, viewerStars: 5 },
      { pickId, slot: "also", count: "2", sum: "7", viewerStars: null },
    ]);

    expect(summaries[ratingKey(pickId, "main")]).toEqual({ count: 3, average: 4.3, viewerStars: 5 });
    expect(summaries[ratingKey(pickId, "also")]).toEqual({ count: 2, average: 3.5, viewerStars: null });
  });

  test("a book with no rows reads as no scores and unscored, not as zero stars", () => {
    expect(summaryFor({}, pickId, "main")).toEqual(NO_RATINGS);
    expect(NO_RATINGS).toEqual({ count: 0, average: null, viewerStars: null });
  });

  test("refuses a row in an unknown slot or with an unreadable total", () => {
    expect(() => summarizeRatingRows([{ pickId, slot: "third", count: 1, sum: 3, viewerStars: null }])).toThrow(
      /unknown slot/,
    );
    expect(() => summarizeRatingRows([{ pickId, slot: "main", count: "x", sum: 3, viewerStars: null }])).toThrow(
      /unreadable/,
    );
  });
});
