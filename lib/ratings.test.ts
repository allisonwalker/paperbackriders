import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { ratingKey } from "./rating-summary";
import { loadCatalogRatings } from "./ratings";

const pickId = "0c70be70-0000-4000-8000-000000000010";

describe("catalog ratings read", () => {
  test("summarizes the rows for the signed-in member", async () => {
    const loadRows = vi.fn(async () => [{ pickId, slot: "main", count: 2, sum: 9, viewerStars: 4 }]);

    const state = await loadCatalogRatings("user-1", { loadRows });

    expect(loadRows).toHaveBeenCalledWith("user-1");
    expect(state).toEqual({
      status: "ready",
      summaries: { [ratingKey(pickId, "main")]: { count: 2, average: 4.5, viewerStars: 4 } },
    });
  });

  test("a failed query is an error, not an empty set of scores, and the log leaves out the database URL", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const state = await loadCatalogRatings("user-1", {
        loadRows: async () => {
          throw new Error("connect failed for postgres://secret@host/db");
        },
      });

      expect(state).toEqual({ status: "error" });
      expect(JSON.stringify(log.mock.calls)).not.toContain("postgres://");
    } finally {
      log.mockRestore();
    }
  });

  test("averages and counts are computed in one grouped query, never stored", () => {
    const source = readFileSync(new URL("./ratings.ts", import.meta.url), "utf8");

    expect(source).toContain(".groupBy(ratings.pickId, ratings.slot)");
    expect(source).toContain("count(*)");
    expect(source).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });
});
