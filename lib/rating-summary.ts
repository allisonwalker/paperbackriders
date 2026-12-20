import type { BookSlot } from "./db/schema";

/**
 * Per-book score facts for the catalog. Computed from rating rows at render;
 * nothing here is stored. No database import, so client components can use it.
 */

export const STAR_VALUES = [1, 2, 3, 4, 5] as const;

export type RatingSummary = {
  count: number;
  /** Rounded to one decimal. `null` when nobody has scored the book. */
  average: number | null;
  /** The signed-in member's own score, or `null` when they have no row. */
  viewerStars: number | null;
};

export type RatingSummaries = Record<string, RatingSummary>;

export type RatingAggregateRow = {
  pickId: string;
  slot: string;
  count: number | string;
  sum: number | string | null;
  viewerStars: number | string | null;
};

export const NO_RATINGS: RatingSummary = { count: 0, average: null, viewerStars: null };

export function ratingKey(pickId: string, slot: BookSlot): string {
  return `${pickId}:${slot}`;
}

export function summaryFor(summaries: RatingSummaries, pickId: string, slot: BookSlot): RatingSummary {
  return summaries[ratingKey(pickId, slot)] ?? NO_RATINGS;
}

export function summarizeRatingRows(rows: readonly RatingAggregateRow[]): RatingSummaries {
  const summaries: RatingSummaries = {};
  for (const row of rows) {
    if (row.slot !== "main" && row.slot !== "also") {
      throw new Error(`Pick ${row.pickId} has a rating in an unknown slot`);
    }
    const count = Number(row.count);
    const sum = Number(row.sum ?? 0);
    if (!Number.isInteger(count) || count < 0 || !Number.isInteger(sum)) {
      throw new Error(`Pick ${row.pickId} has an unreadable rating total`);
    }
    summaries[ratingKey(row.pickId, row.slot)] = {
      count,
      average: averageToOneDecimal(sum, count),
      viewerStars: starsOrNull(row.viewerStars),
    };
  }
  return summaries;
}

/** Rounds half up from the integer sum, so 29 stars over 20 scores reads 1.5, not 1.4. */
export function averageToOneDecimal(sum: number, count: number): number | null {
  if (count === 0) return null;
  return Math.round((sum * 10) / count) / 10;
}

export function formatAverage(average: number): string {
  return average.toFixed(1);
}

export function scoreCountLabel(count: number): string {
  return count === 1 ? "1 score" : `${count} scores`;
}

export function starLabel(stars: number): string {
  return stars === 1 ? "1 star" : `${stars} stars`;
}

function starsOrNull(value: number | string | null): number | null {
  if (value == null) return null;
  const stars = Number(value);
  return Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null;
}
