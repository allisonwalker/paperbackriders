import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { MemberRequiredError } from "@/lib/members";
import { LoginPage } from "./login-page";

vi.mock("next/server", () => ({
  connection: vi.fn(async () => undefined),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("@/lib/members", async () => {
  const actual = await vi.importActual<typeof import("@/lib/members")>("@/lib/members");
  return {
    ...actual,
    requireMember: vi.fn(),
  };
});

import { redirect } from "next/navigation";
import { requireMember } from "@/lib/members";
import Page from "./page";

describe("login page view", () => {
  test("shows the club logo and Riders log in here without nav or club data", () => {
    const html = renderToStaticMarkup(<LoginPage />);

    expect(html).toContain('src="/paperback-riders-mark.jpg"');
    expect(html).toContain("Paperback");
    expect(html).toContain("Riders");
    expect(html).toContain("Riders log in here.");
    expect(html).not.toContain("Catalog");
    expect(html).not.toContain("Analytics");
    expect(html).not.toContain("public-nav");
    expect(html).not.toContain("<form");
  });

  test("the route stays on Node and does not query club tables", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain('export const runtime = "nodejs"');
    expect(source).toContain("safeReturnPath");
    expect(source).not.toMatch(/loadFeaturedPick|loadHistory|loadReadingTotals|loadMeetingPins|loadEditorPicks/);
    expect(source).not.toMatch(/PublicNav|from ["']@\/lib\/picks|from ["']@\/lib\/visits/);
  });
});

describe("login route gate", () => {
  beforeEach(() => {
    vi.mocked(redirect).mockClear();
    vi.mocked(requireMember).mockReset();
  });

  test("signed-in members honor a relative next path", async () => {
    vi.mocked(requireMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });

    await expect(Page({ searchParams: Promise.resolve({ next: "/analytics" }) })).rejects.toThrow(
      "REDIRECT:/analytics",
    );
    expect(redirect).toHaveBeenCalledWith("/analytics");
  });

  test("signed-in members drop an absolute next path and land on the catalog", async () => {
    vi.mocked(requireMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });

    await expect(
      Page({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) }),
    ).rejects.toThrow("REDIRECT:/");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  test("signed-out visitors see the login page", async () => {
    vi.mocked(requireMember).mockRejectedValue(new MemberRequiredError());

    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Riders log in here.");
    expect(redirect).not.toHaveBeenCalled();
  });
});
