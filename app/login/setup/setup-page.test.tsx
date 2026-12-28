import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SETUP_LINK_INVALID_MESSAGE, SETUP_REQUEST_UNAVAILABLE_MESSAGE } from "@/lib/first-password";

vi.mock("next/server", () => ({
  connection: vi.fn(async () => undefined),
}));

vi.mock("@/lib/first-password", async () => {
  const actual = await vi.importActual<typeof import("@/lib/first-password")>("@/lib/first-password");
  return { ...actual, inspectFirstPasswordToken: vi.fn() };
});

import { inspectFirstPasswordToken } from "@/lib/first-password";
import Page, { metadata } from "./page";

const TOKEN = "A".repeat(43);

async function render(token?: string | string[]) {
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ token }) }));
}

describe("first-password setup page", () => {
  beforeEach(() => {
    vi.mocked(inspectFirstPasswordToken).mockReset();
  });

  test("a valid link shows password, then first and last name, with the token carried in the form", async () => {
    vi.mocked(inspectFirstPasswordToken).mockResolvedValue("valid");
    const html = await render(TOKEN);

    expect(html).toContain("Set your password.");
    expect(html).toContain(`name="token" value="${TOKEN}"`);
    const password = html.indexOf('name="password"');
    const first = html.indexOf('name="firstName"');
    const last = html.indexOf('name="lastName"');
    expect(password).toBeGreaterThan(-1);
    expect(first).toBeGreaterThan(password);
    expect(last).toBeGreaterThan(first);
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('minLength="8"');
    expect(html).not.toContain("public-nav");
  });

  test("an unknown, used, or expired link shows the invalid message and no form", async () => {
    vi.mocked(inspectFirstPasswordToken).mockResolvedValue("invalid");
    const html = await render(TOKEN);
    expect(html).toContain(SETUP_LINK_INVALID_MESSAGE);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("<form");
  });

  test("a missing or malformed token is invalid without a database lookup", async () => {
    for (const token of [undefined, "", "short", [TOKEN, TOKEN].map((t) => `${t}!`)]) {
      const html = await render(token);
      expect(html).toContain(SETUP_LINK_INVALID_MESSAGE);
    }
    expect(inspectFirstPasswordToken).not.toHaveBeenCalled();
  });

  test("a storage failure says links are unavailable rather than invalid", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(inspectFirstPasswordToken).mockRejectedValue(new Error("connect ECONNREFUSED"));
    const html = await render(TOKEN);
    expect(html).toContain(SETUP_REQUEST_UNAVAILABLE_MESSAGE);
    expect(html).not.toContain(SETUP_LINK_INVALID_MESSAGE);
    errors.mockRestore();
  });

  test("the page sends no referrer, is not indexed, and does not query club data", () => {
    expect(metadata.referrer).toBe("no-referrer");
    expect(metadata.robots).toMatchObject({ index: false });

    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain('export const runtime = "nodejs"');
    expect(source).not.toMatch(/requireClubMember|PublicNav|from ["']@\/lib\/(picks|visits|reading)/);
  });
});
