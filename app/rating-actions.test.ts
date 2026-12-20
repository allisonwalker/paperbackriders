import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/rating-records", () => ({
  saveRating: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  refresh: vi.fn(),
}));

import { refresh, revalidatePath } from "next/cache";
import { MemberRequiredError } from "@/lib/members";
import { saveRating } from "@/lib/rating-records";
import { rateBook } from "./rating-actions";

const pickId = "0c70be70-0000-4000-8000-000000000010";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("rate a book action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("passes only the book and the stars; a submitted user id never reaches the write", async () => {
    vi.mocked(saveRating).mockResolvedValue({ status: "saved", pickId, slot: "main", stars: 4 });

    const state = await rateBook(
      { status: "idle" },
      form({ pickId, slot: "main", stars: "4", userId: "someone-else", email: "x@example.com" }),
    );

    expect(state).toEqual({ status: "saved" });
    expect(saveRating).toHaveBeenCalledTimes(1);
    expect(saveRating).toHaveBeenCalledWith({ pickId, slot: "main", stars: "4" });
    expect(revalidatePath).toHaveBeenCalledWith("/");
    expect(refresh).toHaveBeenCalled();
  });

  test("a signed-out or removed member is told to sign in, and nothing is refreshed", async () => {
    vi.mocked(saveRating).mockRejectedValue(new MemberRequiredError());

    const state = await rateBook({ status: "idle" }, form({ pickId, slot: "main", stars: "4" }));

    expect(state).toEqual({ status: "forbidden", message: "You need to be signed in as a club member." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("maps a refused, invalid, or failed save to a message without refreshing", async () => {
    vi.mocked(saveRating).mockResolvedValueOnce({ status: "refused" });
    vi.mocked(saveRating).mockResolvedValueOnce({ status: "invalid" });
    vi.mocked(saveRating).mockResolvedValueOnce({ status: "error" });

    const data = form({ pickId, slot: "main", stars: "4" });
    await expect(rateBook({ status: "idle" }, data)).resolves.toEqual({
      status: "refused",
      message: "This book can't be scored yet.",
    });
    await expect(rateBook({ status: "idle" }, data)).resolves.toEqual({
      status: "invalid",
      message: "Choose from 1 to 5 stars.",
    });
    await expect(rateBook({ status: "idle" }, data)).resolves.toEqual({
      status: "error",
      message: "Your score could not be saved.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("an unexpected failure is not swallowed", async () => {
    vi.mocked(saveRating).mockRejectedValue(new Error("boom"));

    await expect(rateBook({ status: "idle" }, form({ pickId, slot: "main", stars: "4" }))).rejects.toThrow("boom");
  });
});
