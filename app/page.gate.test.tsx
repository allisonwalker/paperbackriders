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

vi.mock("@/lib/ratings", () => ({
  loadCatalogRatings: vi.fn(),
}));

import { renderToStaticMarkup } from "react-dom/server";
import { requireClubMember } from "@/lib/club-gate";
import { loadNextMeeting } from "@/lib/meeting";
import { loadFeaturedPick, loadHistory } from "@/lib/picks";
import { loadCatalogRatings } from "@/lib/ratings";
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
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadCatalogRatings("));
  });

  test("redirects to login before querying when membership fails", async () => {
    vi.mocked(requireClubMember).mockImplementation(async () => {
      throw new Error("REDIRECT:/login");
    });

    await expect(Page()).rejects.toThrow("REDIRECT:/login");
    expect(loadFeaturedPick).not.toHaveBeenCalled();
    expect(loadNextMeeting).not.toHaveBeenCalled();
    expect(loadHistory).not.toHaveBeenCalled();
    expect(loadCatalogRatings).not.toHaveBeenCalled();
  });

  test("loads scores for the session's member and shows a load error, not empty scores, when they fail", async () => {
    vi.mocked(requireClubMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });
    vi.mocked(loadFeaturedPick).mockResolvedValue({ status: "unselected" });
    vi.mocked(loadNextMeeting).mockResolvedValue({ status: "none" });
    vi.mocked(loadHistory).mockResolvedValue({ status: "ready", entries: [] });
    vi.mocked(loadCatalogRatings).mockResolvedValue({ status: "error" });

    const html = renderToStaticMarkup(await Page());

    expect(loadCatalogRatings).toHaveBeenCalledWith("user-1");
    expect(html).toContain("This page could not load.");
    expect(html).not.toContain("No scores yet");
  });
});
