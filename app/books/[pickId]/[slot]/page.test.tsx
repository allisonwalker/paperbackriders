import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("next/server", () => ({
  connection: vi.fn(async () => undefined),
}));

vi.mock("@/lib/club-gate", async () => {
  const actual = await vi.importActual<typeof import("@/lib/club-gate")>("@/lib/club-gate");
  return {
    ...actual,
    requireClubMember: vi.fn(),
  };
});

import { requireClubMember } from "@/lib/club-gate";
import Page from "./page";

describe("book route gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("confirms membership before rendering and does not query club tables", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain("requireClubMember");
    expect(source).not.toMatch(/loadFeaturedPick|loadHistory|loadReadingTotals|loadMeetingPins|getDb/);
  });

  test("redirects to login with the book path when membership fails", async () => {
    vi.mocked(requireClubMember).mockImplementation(async (returnTo) => {
      throw new Error(`REDIRECT:/login?next=${encodeURIComponent(returnTo)}`);
    });

    await expect(Page({ params: Promise.resolve({ pickId: "pick-1", slot: "main" }) })).rejects.toThrow(
      "REDIRECT:/login?next=%2Fbooks%2Fpick-1%2Fmain",
    );
  });
});
