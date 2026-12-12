import "server-only";

import { unstable_cache } from "next/cache";
import { createLogger } from "@/platform/observability/logger";
import { summarizeErrorForLogging } from "@/platform/observability/redact";
import { projectQuestionsForClient } from "../data/questions";
import {
  rankLeaderboard,
  type LeaderboardResult,
  type LeaderboardSnapshot,
} from "../domain/leaderboard";
import { getLeaderboardSnapshot } from "./leaderboard-service";

const logger = createLogger({ component: "homepage-leaderboard" });
const FAILURE_CIRCUIT_MS = 5_000;
let circuitOpenUntil = 0;

/**
 * Module-level cached loader storing only the projected Top 3 trending entries
 * needed by the homepage. Errors propagate out of the cache callback so transient
 * database failures are never persisted into the 60-second incremental cache.
 */
const getCachedHomepageLeaderboard = unstable_cache(
  async (): Promise<LeaderboardSnapshot> => {
    const snapshot = await getLeaderboardSnapshot();
    const topEntries = rankLeaderboard(snapshot.entries, "all").slice(0, 3);
    const projectedQuestions = projectQuestionsForClient(topEntries.map((entry) => entry.question));

    return {
      entries: topEntries.map((entry, index) => ({
        question: projectedQuestions[index] ?? entry.question,
        total: entry.total,
        month: entry.month,
        week: entry.week,
      })),
      totalVotes: snapshot.totalVotes,
      anonymousVoters: snapshot.anonymousVoters,
      ...(snapshot.monthVoters !== undefined ? { monthVoters: snapshot.monthVoters } : {}),
      ...(snapshot.weekVoters !== undefined ? { weekVoters: snapshot.weekVoters } : {}),
      generatedAt: snapshot.generatedAt,
    };
  },
  ["homepage-leaderboard-top3-v1"],
  {
    revalidate: 60,
    tags: ["homepage-leaderboard"],
  },
);

/** @internal Test helper to reset the short in-process failure circuit breaker. */
export function resetHomepageLeaderboardCircuitForTest(): void {
  circuitOpenUntil = 0;
}

/**
 * Scoped homepage leaderboard loader with a 60-second TTL cache for healthy snapshots
 * and a short 5-second in-process circuit breaker for database outages.
 */
export async function loadHomepageLeaderboard(): Promise<LeaderboardResult> {
  if (process.env.APP_ENV === "test" && process.env.HOMEPAGE_LEADERBOARD_TEST_DELAY_MS) {
    const ms = parseInt(process.env.HOMEPAGE_LEADERBOARD_TEST_DELAY_MS, 10);
    if (!Number.isNaN(ms) && ms > 0) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
  }

  if (Date.now() < circuitOpenUntil) {
    return { status: "unavailable" };
  }

  try {
    const snapshot = await getCachedHomepageLeaderboard();
    circuitOpenUntil = 0;
    return { status: "ready", snapshot };
  } catch (error) {
    circuitOpenUntil = Date.now() + FAILURE_CIRCUIT_MS;
    logger.error("homepage_leaderboard_load_failed", summarizeErrorForLogging(error));
    return { status: "unavailable" };
  }
}
