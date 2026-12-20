import { beforeEach, describe, expect, test, vi } from "vitest";
import { MemberRequiredError } from "./members";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("./members", async () => {
  const actual = await vi.importActual<typeof import("./members")>("./members");
  return {
    ...actual,
    requireMember: vi.fn(),
  };
});

import { redirect } from "next/navigation";
import { requireMember } from "./members";
import { loginHref, requireClubMember, safeReturnPath } from "./club-gate";

beforeEach(() => {
  vi.mocked(redirect).mockClear();
  vi.mocked(requireMember).mockReset();
});

describe("safeReturnPath", () => {
  test("keeps a relative path on this site", () => {
    expect(safeReturnPath("/")).toBe("/");
    expect(safeReturnPath("/analytics")).toBe("/analytics");
    expect(safeReturnPath("/edit?tab=meeting")).toBe("/edit?tab=meeting");
    expect(safeReturnPath("/books/pick-1/main")).toBe("/books/pick-1/main");
    expect(safeReturnPath("  /nominations  ")).toBe("/nominations");
  });

  test("drops absolute URLs and protocol-relative paths", () => {
    expect(safeReturnPath("https://evil.example/phish")).toBe("/");
    expect(safeReturnPath("http://evil.example")).toBe("/");
    expect(safeReturnPath("//evil.example/phish")).toBe("/");
    expect(safeReturnPath("/\\evil.example")).toBe("/");
    expect(safeReturnPath("analytics")).toBe("/");
    expect(safeReturnPath("")).toBe("/");
    expect(safeReturnPath(null)).toBe("/");
    expect(safeReturnPath(["/analytics"])).toBe("/");
  });
});

describe("loginHref", () => {
  test("omits next when the return path is the catalog", () => {
    expect(loginHref("/")).toBe("/login");
    expect(loginHref(null)).toBe("/login");
  });

  test("encodes a relative return path", () => {
    expect(loginHref("/analytics")).toBe("/login?next=%2Fanalytics");
    expect(loginHref("https://evil.example")).toBe("/login");
  });
});

describe("requireClubMember", () => {
  test("returns the member when membership is current", async () => {
    vi.mocked(requireMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });
    await expect(requireClubMember("/analytics")).resolves.toEqual({
      email: "member@example.com",
      userId: "user-1",
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  test("redirects to login with a safe return path when membership fails", async () => {
    vi.mocked(requireMember).mockRejectedValue(new MemberRequiredError());
    await expect(requireClubMember("/edit")).rejects.toThrow("REDIRECT:/login?next=%2Fedit");
    expect(redirect).toHaveBeenCalledWith("/login?next=%2Fedit");
  });

  test("drops an absolute return path when redirecting to login", async () => {
    vi.mocked(requireMember).mockRejectedValue(new MemberRequiredError());
    await expect(requireClubMember("https://evil.example")).rejects.toThrow("REDIRECT:/login");
    expect(redirect).toHaveBeenCalledWith("/login");
  });
});
