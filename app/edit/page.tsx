import type { Metadata } from "next";
import { connection } from "next/server";
import { requireClubMember } from "@/lib/club-gate";
import { clubCalendarDate, clubMonthStart, clubTimeZone } from "@/lib/club-date";
import { loadEditorMeeting } from "@/lib/meeting";
import { loadEditorPicks } from "@/lib/picks";
import { loadVenueName } from "@/lib/visit-records";
import { monthInputValue } from "@/lib/validation";
import { EditScreen } from "./edit-screen";
import { readEditorQuery } from "./editor-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Records · Paperback Riders",
  description: "Add or correct a month's pick for Paperback Riders.",
};

type EditSearch = {
  month?: string | string[];
  saved?: string | string[];
  deleted?: string | string[];
  meeting?: string | string[];
  venue?: string | string[];
  place?: string | string[];
  tab?: string | string[];
};

export default async function EditPage({ searchParams }: { searchParams: Promise<EditSearch> }) {
  await connection();
  const member = await requireClubMember("/edit");
  const query = await searchParams;
  const { selectedMonth, notice, tab } = readEditorQuery(query);
  const now = new Date();
  const timeZone = clubTimeZone();
  const currentMonth = clubMonthStart(now, timeZone);
  const [records, meeting, venue] = await Promise.all([
    loadEditorPicks(),
    loadEditorMeeting({ timeZone }),
    selectedMonth ? loadVenueName(selectedMonth) : Promise.resolve(null),
  ]);

  return (
    <EditScreen
      access={{ status: "signed-in", email: member.email }}
      records={records}
      selectedMonth={selectedMonth}
      notice={notice}
      defaultMonth={monthInputValue(currentMonth)}
      today={clubCalendarDate(now, timeZone)}
      currentMonth={currentMonth}
      meeting={meeting}
      venue={venue}
      tab={tab}
    />
  );
}
