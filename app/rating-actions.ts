"use server";

import { MemberRequiredError } from "@/lib/members";
import { saveRating } from "@/lib/rating-records";

export type RatingFormState = {
  status: "idle" | "saved" | "invalid" | "refused" | "forbidden" | "error";
  message?: string;
};

const SIGN_IN_REQUIRED = "You need to be signed in as a club member.";
const INVALID = "Choose from 1 to 5 stars.";
const REFUSED = "This book can't be scored yet.";
const SAVE_FAILED = "Your score could not be saved.";

/** The form carries the book and the stars only. Who is scoring comes from the session. */
export async function rateBook(_previous: RatingFormState, formData: FormData): Promise<RatingFormState> {
  try {
    const result = await saveRating({
      pickId: formData.get("pickId"),
      slot: formData.get("slot"),
      stars: formData.get("stars"),
    });
    if (result.status === "saved") {
      await publishRatingChange();
      return { status: "saved" };
    }
    if (result.status === "invalid") return { status: "invalid", message: INVALID };
    if (result.status === "refused") return { status: "refused", message: REFUSED };
    return { status: "error", message: SAVE_FAILED };
  } catch (error) {
    if (error instanceof MemberRequiredError) {
      return { status: "forbidden", message: SIGN_IN_REQUIRED };
    }
    throw error;
  }
}

async function publishRatingChange(): Promise<void> {
  try {
    const { refresh, revalidatePath } = await import("next/cache");
    revalidatePath("/");
    refresh();
  } catch {
    console.error("refreshing after a rating change failed");
  }
}
