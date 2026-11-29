import type { Metadata } from "next";
import { connection } from "next/server";
import { requireClubMember } from "@/lib/club-gate";
import { PublicMasthead } from "../public-masthead";
import { PublicNav } from "../public-nav";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Nominations · Paperback Riders",
  description: "Books the club has nominated to read next.",
};

export default async function Page() {
  await connection();
  await requireClubMember("/nominations");

  return (
    <>
      <PublicMasthead />
      <main>
        <PublicNav current="catalog" />
        <section aria-label="Nominations">
          <h2>Nominations</h2>
        </section>
      </main>
    </>
  );
}
