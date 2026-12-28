"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getAuth } from "@/lib/auth";
import {
  completeFirstPasswordSetup,
  requestFirstPasswordLink,
  type SetupFormState,
  type SetupRequestState,
} from "@/lib/first-password";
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

export async function requestSetupLinkAction(
  _previous: SetupRequestState,
  formData: FormData,
): Promise<SetupRequestState> {
  return requestFirstPasswordLink(
    { email: formData.get("email") },
    { incomingHeaders: await headers(), defer: (task) => after(task) },
  );
}

export async function completeSetupAction(
  _previous: SetupFormState,
  formData: FormData,
): Promise<SetupFormState> {
  const incomingHeaders = await headers();
  const cookieStore = await cookies();
  const outcome = await completeFirstPasswordSetup(
    {
      token: formData.get("token"),
      password: formData.get("password"),
      firstName: formData.get("firstName"),
      lastName: formData.get("lastName"),
    },
    {
      signInNewMember: async (email, password) => {
        const signIn = await submitPasswordSignIn(
          { email, password, next: "/" },
          { authHandler: (request) => getAuth().handler(request), incomingHeaders, cookieStore },
        );
        return signIn.status === "signed-in";
      },
    },
  );

  if (outcome.status === "completed") {
    redirect(outcome.next);
  }

  return outcome;
}
