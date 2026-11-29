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

vi.mock("@/lib/meeting", () => ({
  loadNextMeeting: vi.fn(),
}));

vi.mock("@/lib/picks", () => ({
  loadFeaturedPick: vi.fn(),
  loadHistory: vi.fn(),
}));

import { requireClubMember } from "@/lib/club-gate";
import { loadNextMeeting } from "@/lib/meeting";
import { loadFeaturedPick, loadHistory } from "@/lib/picks";
import Page from "./page";

describe("catalog route gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("confirms membership before any catalog query", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain("requireClubMember");
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadFeaturedPick"));
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadNextMeeting"));
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadHistory"));
  });

  test("redirects to login before querying when membership fails", async () => {
    vi.mocked(requireClubMember).mockImplementation(async () => {
      throw new Error("REDIRECT:/login");
    });

    await expect(Page()).rejects.toThrow("REDIRECT:/login");
    expect(loadFeaturedPick).not.toHaveBeenCalled();
    expect(loadNextMeeting).not.toHaveBeenCalled();
    expect(loadHistory).not.toHaveBeenCalled();
  });
});
