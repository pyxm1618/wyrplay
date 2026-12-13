import { connection } from "next/server";

import { AdSenseSiteCode } from "@/components/advertising/adsense-site-code";
import { routeRegistry } from "@/config/routes.config";
import {
  LeaderboardPage,
  projectQuestionsForClient,
  type LeaderboardResult,
  type LeaderboardSnapshot,
} from "@/modules/would-you-rather";
import { getLeaderboardSnapshot } from "@/modules/would-you-rather/server";
import { isAdSenseRuntimeEnabled } from "@/platform/advertising/adsense-routes";
import { createLogger } from "@/platform/observability/logger";
import { summarizeErrorForLogging } from "@/platform/observability/redact";
import { currentSeoEnvironment } from "@/platform/seo/environment-policy";
import { metadataForRoute } from "@/platform/seo/metadata";
import "./leaderboard.css";

const logger = createLogger({ component: "leaderboards" });

function projectLeaderboardSnapshot(snapshot: LeaderboardSnapshot): LeaderboardSnapshot {
  const projectedQuestions = projectQuestionsForClient(
    snapshot.entries.map((entry) => entry.question),
  );
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry, index) => ({
      ...entry,
      question: projectedQuestions[index] ?? entry.question,
    })),
  };
}

export const metadata = metadataForRoute(routeRegistry, "/leaderboards", currentSeoEnvironment());

export default async function LeaderboardsRoute() {
  await connection();
  let result: LeaderboardResult;
  try {
    result = {
      status: "ready",
      snapshot: projectLeaderboardSnapshot(await getLeaderboardSnapshot()),
    };
  } catch (error) {
    logger.error("leaderboards_snapshot_load_failed", summarizeErrorForLogging(error));
    // The failure is handled by an explicit unavailable state and retry action.
    // Do not turn database failures into zero votes or expose database details.
    result = { status: "unavailable" };
  }
  return (
    <>
      {isAdSenseRuntimeEnabled() && <AdSenseSiteCode />}
      <LeaderboardPage result={result} />
    </>
  );
}
