import type { Metadata } from "next";
import { connection } from "next/server";
import { logAuthFailure } from "@/lib/auth-policy";
import { inspectFirstPasswordToken, isPlausibleSetupToken } from "@/lib/first-password";
import { SetupPage, type SetupLinkState } from "./setup-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Set your password · Paperback Riders",
  description: "Riders log in here.",
  // The token is in this page's URL.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

type SetupSearch = {
  token?: string | string[];
};

/** Opening the link only checks the token. Mail scanners that follow it cannot use it up. */
export default async function Page({ searchParams }: { searchParams: Promise<SetupSearch> }) {
  await connection();
  const query = await searchParams;
  const token = Array.isArray(query.token) ? query.token[0] : query.token;

  let link: SetupLinkState = { status: "invalid" };
  if (isPlausibleSetupToken(token)) {
    try {
      link = (await inspectFirstPasswordToken(token)) === "valid" ? { status: "valid", token } : { status: "invalid" };
    } catch (error) {
      logAuthFailure(error);
      link = { status: "unavailable" };
    }
  }

  return <SetupPage link={link} />;
}
