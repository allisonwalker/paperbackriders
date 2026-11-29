import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { MemberRequiredError, requireMember, type MemberIdentity } from "@/lib/members";
import { safeReturnPath } from "@/lib/club-gate";
import { LoginPage } from "./login-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · Paperback Riders",
  description: "Riders log in here.",
};

type LoginSearch = {
  next?: string | string[];
};

export default async function Page({ searchParams }: { searchParams: Promise<LoginSearch> }) {
  await connection();
  const query = await searchParams;
  const next = safeReturnPath(Array.isArray(query.next) ? query.next[0] : query.next);

  let member: MemberIdentity | null = null;
  try {
    member = await requireMember();
  } catch (error) {
    if (!(error instanceof MemberRequiredError)) throw error;
  }

  if (member) {
    redirect(next);
  }

  return <LoginPage />;
}
