"use server";

import { redirect } from "next/navigation";
import {
  addMember,
  deactivateMember,
  type AddMemberResult,
  type DeactivateMemberResult,
} from "@/lib/member-records";
import { AdminRequiredError, MemberRequiredError } from "@/lib/members";

export type AddMemberFormState = {
  status: "idle" | "invalid" | "forbidden" | "error";
  message?: string;
};

export type DeactivateMemberFormState = {
  status: "idle" | "invalid" | "forbidden" | "refused" | "missing" | "error";
  message?: string;
};

const ADMIN_REQUIRED = "Only the club admin can change the email list.";
const SAVE_FAILED = "That email could not be saved.";
const REMOVE_FAILED = "That email could not be removed.";

export async function addMemberAction(
  _previous: AddMemberFormState,
  formData: FormData,
): Promise<AddMemberFormState> {
  const outcome = await runAdd(formData.get("email"));
  if (
    outcome.status === "added" ||
    outcome.status === "reactivated" ||
    outcome.status === "already-active"
  ) {
    await publishMemberChange();
    redirect("/edit?tab=members&member=1");
  }
  return outcome;
}

export async function deactivateMemberAction(
  _previous: DeactivateMemberFormState,
  formData: FormData,
): Promise<DeactivateMemberFormState> {
  const outcome = await runDeactivate(formData.get("email"));
  if (outcome.status === "deactivated" || outcome.status === "already-inactive") {
    await publishMemberChange();
    redirect("/edit?tab=members&member=removed");
  }
  return outcome;
}

async function runAdd(rawEmail: FormDataEntryValue | null): Promise<
  | Extract<AddMemberResult, { status: "added" | "reactivated" | "already-active" }>
  | AddMemberFormState
> {
  try {
    const result = await addMember(rawEmail);
    if (result.status === "added" || result.status === "reactivated" || result.status === "already-active") {
      return result;
    }
    if (result.status === "invalid") return { status: "invalid", message: result.message };
    return { status: "error", message: SAVE_FAILED };
  } catch (error) {
    if (error instanceof AdminRequiredError || error instanceof MemberRequiredError) {
      return { status: "forbidden", message: ADMIN_REQUIRED };
    }
    throw error;
  }
}

async function runDeactivate(rawEmail: FormDataEntryValue | null): Promise<
  | Extract<DeactivateMemberResult, { status: "deactivated" | "already-inactive" }>
  | DeactivateMemberFormState
> {
  try {
    const result = await deactivateMember(rawEmail);
    if (result.status === "deactivated" || result.status === "already-inactive") {
      return result;
    }
    if (result.status === "refused") return { status: "refused", message: result.message };
    if (result.status === "missing") return { status: "missing", message: result.message };
    if (result.status === "invalid") return { status: "invalid", message: result.message };
    return { status: "error", message: REMOVE_FAILED };
  } catch (error) {
    if (error instanceof AdminRequiredError || error instanceof MemberRequiredError) {
      return { status: "forbidden", message: ADMIN_REQUIRED };
    }
    throw error;
  }
}

async function publishMemberChange(): Promise<void> {
  try {
    const { refresh, revalidatePath } = await import("next/cache");
    revalidatePath("/edit");
    refresh();
  } catch {
    console.error("refreshing after a membership change failed");
  }
}
