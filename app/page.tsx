import { connection } from "next/server";
import { requireClubMember } from "@/lib/club-gate";
import { loadNextMeeting } from "@/lib/meeting";
import { loadFeaturedPick, loadHistory, type HistoryState } from "@/lib/picks";
import { loadCatalogRatings } from "@/lib/ratings";
import { PublicPage } from "./public-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function Page() {
  await connection();
  const member = await requireClubMember("/");
  const featured = await loadFeaturedPick();
  if (featured.status === "error") {
    return <PublicPage featured={featured} meeting={{ status: "none" }} history={failedHistory} ratings={{}} />;
  }

  const meeting = await loadNextMeeting();
  if (meeting.status === "error") {
    return <PublicPage featured={{ status: "error" }} meeting={{ status: "none" }} history={failedHistory} ratings={{}} />;
  }

  const [history, ratings] = await Promise.all([
    loadHistory({ markedMonth: featured.status === "ready" ? featured.month : null }),
    loadCatalogRatings(member.userId),
  ]);
  if (history.status === "error" || ratings.status === "error") {
    return <PublicPage featured={{ status: "error" }} meeting={{ status: "none" }} history={failedHistory} ratings={{}} />;
  }

  return <PublicPage featured={featured} meeting={meeting} history={history} ratings={ratings.summaries} />;
}

const failedHistory: HistoryState = { status: "error" };
