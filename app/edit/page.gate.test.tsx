import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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

vi.mock("@/lib/member-records", () => ({
  listMembers: vi.fn(),
}));

import { requireClubMember } from "@/lib/club-gate";
import { loadEditorMeeting } from "@/lib/meeting";
import { listMembers } from "@/lib/member-records";
import { loadEditorPicks } from "@/lib/picks";
import { loadVenueName } from "@/lib/visit-records";
import EditPage from "./page";

describe("edit route gate", () => {
  const previousAllowlist = process.env.RECORD_KEEPER_EMAIL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RECORD_KEEPER_EMAIL = "keeper@example.com";
    vi.mocked(loadEditorPicks).mockResolvedValue({ status: "ready", picks: [] });
    vi.mocked(loadEditorMeeting).mockResolvedValue({ status: "empty" });
    vi.mocked(loadVenueName).mockResolvedValue({
      status: "ready",
      enteredName: null,
      placeLabel: null,
    });
    vi.mocked(listMembers).mockResolvedValue({ status: "ready", members: [] });
  });

  afterEach(() => {
    if (previousAllowlist === undefined) delete process.env.RECORD_KEEPER_EMAIL;
    else process.env.RECORD_KEEPER_EMAIL = previousAllowlist;
  });

  test("confirms membership before editor queries and does not use readEditAccess", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain("requireClubMember");
    expect(source.indexOf("requireClubMember")).toBeLessThan(source.indexOf("loadEditorPicks"));
    expect(source).not.toContain("readEditAccess");
    expect(source).not.toContain("SignInForm");
  });

  test("loads the membership email list only on the admin path via listMembers", () => {
    const page = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(page).toContain("listMembers");
    expect(page).toContain("canManageMembers");
    expect(page).toContain("isRecordKeeperEmail");
    expect(page).not.toMatch(/from ["']@\/lib\/db\/schema["']/);
    expect(page).toContain('canManageMembers ? loadAdminMemberList() : Promise.resolve(null)');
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
    expect(listMembers).not.toHaveBeenCalled();
  });

  test("does not query the email list for a non-admin member, even on tab=members", async () => {
    vi.mocked(requireClubMember).mockResolvedValue({
      email: "member@example.com",
      userId: "user-1",
    });

    await EditPage({ searchParams: Promise.resolve({ tab: "members" }) });

    expect(listMembers).not.toHaveBeenCalled();
    expect(loadEditorPicks).toHaveBeenCalled();
  });

  test("non-admin /edit props stay on picks and never attach membership emails", async () => {
    vi.mocked(requireClubMember).mockResolvedValue({
      email: "member@example.com",
      userId: "user-1",
    });
    vi.mocked(listMembers).mockResolvedValue({
      status: "ready",
      members: [
        { email: "keeper@example.com", active: true },
        { email: "rider@example.com", active: true },
      ],
    });

    const element = await EditPage({ searchParams: Promise.resolve({ tab: "members" }) });

    expect(listMembers).not.toHaveBeenCalled();
    expect(element.props.tab).toBe("picks");
    expect(element.props.memberList).toBeNull();
    expect(element.props.access).toEqual({ status: "signed-in", email: "member@example.com" });
    expect(element.props.records).toEqual({ status: "ready", picks: [] });
    expect(element.props.meeting).toEqual({ status: "empty" });

    const attached = JSON.stringify(element.props);
    expect(attached).toContain("member@example.com");
    expect(attached).not.toContain("rider@example.com");
    expect(attached).not.toContain("keeper@example.com");
    expect(attached).not.toContain('"active"');
  });

  test("queries the email list for the admin through listMembers", async () => {
    vi.mocked(requireClubMember).mockResolvedValue({
      email: "keeper@example.com",
      userId: "admin-1",
    });
    vi.mocked(listMembers).mockResolvedValue({
      status: "ready",
      members: [{ email: "rider@example.com", active: true }],
    });

    const element = await EditPage({ searchParams: Promise.resolve({}) });

    expect(listMembers).toHaveBeenCalledTimes(1);
    expect(element.props.memberList).toEqual([{ email: "rider@example.com", active: true }]);
  });
});
