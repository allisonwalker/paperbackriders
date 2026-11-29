import type { Metadata } from "next";
import { connection } from "next/server";
import { requireClubMember } from "@/lib/club-gate";
import { PublicMasthead } from "../../../public-masthead";
import { PublicNav } from "../../../public-nav";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Book · Paperback Riders",
  description: "A book the club has read.",
};

type BookParams = {
  pickId: string;
  slot: string;
};

export default async function Page({ params }: { params: Promise<BookParams> }) {
  await connection();
  const { pickId, slot } = await params;
  await requireClubMember(`/books/${encodeURIComponent(pickId)}/${encodeURIComponent(slot)}`);

  return (
    <>
      <PublicMasthead />
      <main>
        <PublicNav current="catalog" />
        <section aria-label="Book">
          <h2>Book</h2>
        </section>
      </main>
    </>
  );
}
