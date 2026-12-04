"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { submitPasswordSignIn, type LoginFormState } from "./sign-in";

export async function signInWithPasswordAction(
  _previous: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const outcome = await submitPasswordSignIn(
    {
      email: formData.get("email"),
      password: formData.get("password"),
      next: formData.get("next"),
    },
    {
      authHandler: (request) => getAuth().handler(request),
      incomingHeaders: await headers(),
      cookieStore: await cookies(),
    },
  );

  if (outcome.status === "signed-in") {
    redirect(outcome.next);
  }

  return outcome;
}
