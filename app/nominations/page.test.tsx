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

describe("nominations route gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("confirms membership and does not query club tables", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain("requireClubMember(\"/nominations\")");
    expect(source).not.toMatch(/loadFeaturedPick|loadHistory|loadReadingTotals|loadMeetingPins|getDb/);
  });

  test("redirects to login when membership fails", async () => {
    vi.mocked(requireClubMember).mockImplementation(async () => {
      throw new Error("REDIRECT:/login?next=%2Fnominations");
    });
    await expect(Page()).rejects.toThrow("REDIRECT:/login?next=%2Fnominations");
  });
});
