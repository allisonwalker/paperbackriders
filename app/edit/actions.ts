"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { logAuthFailure } from "@/lib/auth-policy";

export async function signOutRecordKeeper(): Promise<void> {
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch (error) {
    logAuthFailure(error);
  }
  redirect("/edit");
}
