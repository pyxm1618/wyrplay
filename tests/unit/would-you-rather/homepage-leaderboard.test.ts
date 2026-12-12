import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { unstableCacheSpy, getLeaderboardSnapshotMock } = vi.hoisted(() => ({
  unstableCacheSpy: vi.fn(<T extends (...args: unknown[]) => Promise<unknown>>(fn: T) => fn),
  getLeaderboardSnapshotMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  unstable_cache: unstableCacheSpy,
}));
vi.mock("@/modules/would-you-rather/server/leaderboard-service", () => ({
  getLeaderboardSnapshot: (...args: unknown[]) => getLeaderboardSnapshotMock(...args),
}));

import { QUESTIONS_DATABASE } from "@/modules/would-you-rather/data/questions";
import {
  loadHomepageLeaderboard,
  resetHomepageLeaderboardCircuitForTest,
} from "@/modules/would-you-rather/server/homepage-leaderboard";

describe("homepage leaderboard loader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    getLeaderboardSnapshotMock.mockReset();
    resetHomepageLeaderboardCircuitForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("registers unstable_cache once at module level and caches only top 3 projected entries", async () => {
    expect(unstableCacheSpy).toHaveBeenCalledTimes(1);

    const sampleQuestions = QUESTIONS_DATABASE.slice(0, 10).map((q) => ({
      ...q,
      reviewNotes: "internal-editorial-note",
    }));
    getLeaderboardSnapshotMock.mockResolvedValue({
      entries: sampleQuestions.map((question, index) => ({
        question,
        total: index + 1,
        month: index + 1,
        week: index + 1,
      })),
      totalVotes: 55,
      anonymousVoters: 40,
      monthVoters: 25,
      weekVoters: 10,
      generatedAt: "2026-10-01T12:00:00.000Z",
    });

    const result = await loadHomepageLeaderboard();
    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(result.snapshot.entries).toHaveLength(3);
      expect(result.snapshot.entries.map((entry) => entry.total)).toEqual([10, 9, 8]);
      for (const entry of result.snapshot.entries) {
        expect(entry.question.reviewNotes).toBeUndefined();
      }
      expect(result.snapshot.monthVoters).toBe(25);
      expect(result.snapshot.weekVoters).toBe(10);
    }
    // Still only registered once at module initialization.
    expect(unstableCacheSpy).toHaveBeenCalledTimes(1);
  });

  it("propagates errors out of cache callback, logs sanitized error, and opens a 5s circuit breaker", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      getLeaderboardSnapshotMock.mockRejectedValueOnce(
        Object.assign(
          new Error("Failed query: select * from wyr_votes params: SYNTHETIC_LB_SECRET_TOKEN"),
          { name: "DrizzleQueryError", code: "57014" },
        ),
      );

      const first = await loadHomepageLeaderboard();
      expect(first).toEqual({ status: "unavailable" });
      expect(getLeaderboardSnapshotMock).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalled();
      const logged = String(logSpy.mock.calls.at(-1)?.[0] ?? "");
      expect(logged).toContain("homepage_leaderboard_load_failed");
      expect(logged).toContain("DrizzleQueryError");
      expect(logged).toContain("57014");
      expect(logged).not.toContain("SYNTHETIC_LB_SECRET_TOKEN");
      expect(logged).not.toContain("Failed query");

      // Within the 5-second circuit window, do not hammer the database again.
      vi.advanceTimersByTime(3_000);
      const duringCircuit = await loadHomepageLeaderboard();
      expect(duringCircuit).toEqual({ status: "unavailable" });
      expect(getLeaderboardSnapshotMock).toHaveBeenCalledTimes(1);

      // After 5 seconds, allow probing recovery.
      vi.advanceTimersByTime(2_001);
      getLeaderboardSnapshotMock.mockResolvedValueOnce({
        entries: [],
        totalVotes: 0,
        anonymousVoters: 0,
        monthVoters: 0,
        weekVoters: 0,
        generatedAt: "2026-10-01T12:00:06.000Z",
      });
      const recovered = await loadHomepageLeaderboard();
      expect(recovered.status).toBe("ready");
      expect(getLeaderboardSnapshotMock).toHaveBeenCalledTimes(2);
    } finally {
      logSpy.mockRestore();
    }
  });
});
