import { sql } from "drizzle-orm";
import { getDb } from "./db/client";
import { ratings } from "./db/schema";
import { summarizeRatingRows, type RatingAggregateRow, type RatingSummaries } from "./rating-summary";

/**
 * Reads for scores. Writes stay in rating-records.ts so a read cannot write.
 * The caller has already confirmed the member; `viewerUserId` comes from that session.
 */

export type RatingsState = { status: "error" } | { status: "ready"; summaries: RatingSummaries };

export async function loadCatalogRatings(
  viewerUserId: string,
  options?: { loadRows?: (viewerUserId: string) => Promise<RatingAggregateRow[]> },
): Promise<RatingsState> {
  try {
    const rows = await (options?.loadRows ?? loadAggregateRows)(viewerUserId);
    return { status: "ready", summaries: summarizeRatingRows(rows) };
  } catch (error) {
    logRatingsFailure(error);
    return { status: "error" };
  }
}

/** One row per scored book slot: how many scored it, their star total, and this member's own stars. */
async function loadAggregateRows(viewerUserId: string): Promise<RatingAggregateRow[]> {
  return getDb()
    .select({
      pickId: ratings.pickId,
      slot: ratings.slot,
      count: sql<number>`count(*)::int`,
      sum: sql<number>`sum(${ratings.stars})::int`,
      viewerStars: sql<number | null>`max(${ratings.stars}) filter (where ${ratings.userId} = ${viewerUserId})`,
    })
    .from(ratings)
    .groupBy(ratings.pickId, ratings.slot);
}

function logRatingsFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : "Unknown error";
  const pickId = /Pick ([0-9a-f-]+)/i.exec(message)?.[1];
  const exposesSecret = /postgres(ql)?:\/\//i.test(message) || message.includes("DATABASE_URL");
  if (exposesSecret) {
    console.error("ratings query failed", pickId ? { pickId } : "");
    return;
  }
  console.error("ratings query failed", pickId ? { pickId, message } : message);
}
