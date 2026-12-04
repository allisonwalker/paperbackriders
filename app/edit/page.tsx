import type { Metadata } from "next";
import { connection } from "next/server";
import { isRecordKeeperEmail } from "@/lib/auth-policy";
import { requireClubMember } from "@/lib/club-gate";
import { clubCalendarDate, clubMonthStart, clubTimeZone } from "@/lib/club-date";
import { loadEditorMeeting } from "@/lib/meeting";
import { listMembers, type MemberRow } from "@/lib/member-records";
import { loadEditorPicks } from "@/lib/picks";
import { loadVenueName } from "@/lib/visit-records";
import { monthInputValue } from "@/lib/validation";
import { EditScreen } from "./edit-screen";
import { readEditorQuery, visibleEditorTab } from "./editor-query";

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
  member?: string | string[];
  tab?: string | string[];
};

export default async function EditPage({ searchParams }: { searchParams: Promise<EditSearch> }) {
  await connection();
  const member = await requireClubMember("/edit");
  const query = await searchParams;
  const { selectedMonth, notice, tab: requestedTab } = readEditorQuery(query);
  const canManageMembers = isRecordKeeperEmail(member.email, process.env.RECORD_KEEPER_EMAIL);
  const tab = visibleEditorTab(requestedTab, canManageMembers);
  const now = new Date();
  const timeZone = clubTimeZone();
  const currentMonth = clubMonthStart(now, timeZone);
  const [records, meeting, venue, memberList] = await Promise.all([
    loadEditorPicks(),
    loadEditorMeeting({ timeZone }),
    selectedMonth ? loadVenueName(selectedMonth) : Promise.resolve(null),
    canManageMembers ? loadAdminMemberList() : Promise.resolve(null),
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
      memberList={memberList}
    />
  );
}

async function loadAdminMemberList(): Promise<MemberRow[] | "error"> {
  const result = await listMembers();
  if (result.status === "ready") return result.members;
  return "error";
}
