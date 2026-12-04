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
  loadEditorMeeting: vi.fn(),
}));

vi.mock("@/lib/picks", () => ({
  loadEditorPicks: vi.fn(),
}));

vi.mock("@/lib/visit-records", () => ({
  loadVenueName: vi.fn(),
}));

import { requireClubMember } from "@/lib/club-gate";
import { loadEditorMeeting } from "@/lib/meeting";
import { loadEditorPicks } from "@/lib/picks";
import { loadVenueName } from "@/lib/visit-records";
import EditPage from "./page";

describe("edit route gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("confirms membership before editor queries and does not use readEditAccess", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain("requireClubMember");
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadEditorPicks"));
    expect(source).not.toContain("readEditAccess");
    expect(source).not.toContain("SignInForm");
  });

  test("does not load the membership email list into the page response", () => {
    const page = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    const screen = readFileSync(path.join(import.meta.dirname, "edit-screen.tsx"), "utf8");
    expect(page).not.toMatch(/requireAdmin|from ["']@\/lib\/db\/schema["']|members\b/);
    expect(page).not.toContain("loadMembers");
    expect(screen).not.toMatch(/requireAdmin|members\.email|email list/i);
    expect(screen).not.toContain("loadMembers");
  });

  test("redirects to login before querying when membership fails", async () => {
    vi.mocked(requireClubMember).mockImplementation(async () => {
      throw new Error("REDIRECT:/login?next=%2Fedit");
    });

    await expect(EditPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "REDIRECT:/login?next=%2Fedit",
    );
    expect(loadEditorPicks).not.toHaveBeenCalled();
    expect(loadEditorMeeting).not.toHaveBeenCalled();
    expect(loadVenueName).not.toHaveBeenCalled();
  });
});
