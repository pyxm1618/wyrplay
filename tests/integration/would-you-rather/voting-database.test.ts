import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.APP_ENV ??= "test";
  process.env.APP_ORIGIN ??= "http://localhost:3000";
  process.env.DATABASE_URL ??=
    process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/creat_web_test";
  process.env.TEST_DATABASE_URL ??= process.env.DATABASE_URL;
});

vi.mock("server-only", () => ({}));
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";

import { createDatabaseClient } from "@/platform/database/client";
import { wyrVotes } from "@/platform/database/schema";
import {
  getQuestionVoteStats,
  getQuestionVoteStatsBatch,
  recordAggregateOnlyVote,
  recordVote,
  usesAggregateOnlyVoting,
} from "@/modules/would-you-rather/server/voting-service";
import { resolveVoterCookie } from "@/platform/security/vote-request";
import { TEST_FIXTURE_QUESTIONS } from "../../../tests/fixtures/test-questions";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

const database = createDatabaseClient(databaseUrl);

beforeAll(async () => {
  await database.db.execute(sql.raw("DROP SCHEMA IF EXISTS public CASCADE"));
  await database.db.execute(sql.raw("DROP SCHEMA IF EXISTS drizzle CASCADE"));
  await database.db.execute(sql.raw("CREATE SCHEMA public"));
  await migrate(database.db, {
    migrationsFolder: "drizzle",
    migrationsSchema: "drizzle",
    migrationsTable: "__drizzle_migrations",
  });
});

afterAll(async () => {
  await database.close();
});

describe("WYR Real Anonymous Voting Database Integration", () => {
  const testQuestionId = "test-002";
  const votingOptions = { db: database.db, questions: TEST_FIXTURE_QUESTIONS };
  const voter1 = `voter-${crypto.randomUUID()}`;
  const voter2 = `voter-${crypto.randomUUID()}`;

  it("handles Voter 1 first vote for Option A (A=1, B=0, Total=1)", async () => {
    const stats = await recordVote(
      {
        questionId: testQuestionId,
        option: "A",
        anonymousVoterId: voter1,
      },
      votingOptions,
    );

    expect(stats.hasVoted).toBe(true);
    expect(stats.selectedOption).toBe("A");
    expect(stats.votesA).toBe(1);
    expect(stats.votesB).toBe(0);
    expect(stats.total).toBe(1);
    expect(stats.percentageA).toBe(100);
    expect(stats.percentageB).toBe(0);

    // 验证数据库真实物理行
    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, testQuestionId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.anonymousVoterId).toBe(voter1);
    expect(rows[0]?.selectedOption).toBe("A");
  });

  it("handles Voter 2 first vote for Option B (A=1, B=1, Total=2)", async () => {
    const stats = await recordVote(
      {
        questionId: testQuestionId,
        option: "B",
        anonymousVoterId: voter2,
      },
      votingOptions,
    );

    expect(stats.hasVoted).toBe(true);
    expect(stats.selectedOption).toBe("B");
    expect(stats.votesA).toBe(1);
    expect(stats.votesB).toBe(1);
    expect(stats.total).toBe(2);
    expect(stats.percentageA).toBe(50);
    expect(stats.percentageB).toBe(50);

    // 验证两个独立身份在数据库中各有一条记录
    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, testQuestionId));
    expect(rows).toHaveLength(2);
  });

  it("handles Voter 1 changing choice from A to B (A=0, B=2, Total=2)", async () => {
    const stats = await recordVote(
      {
        questionId: testQuestionId,
        option: "B",
        anonymousVoterId: voter1,
      },
      votingOptions,
    );

    expect(stats.hasVoted).toBe(true);
    expect(stats.selectedOption).toBe("B");
    expect(stats.votesA).toBe(0);
    expect(stats.votesB).toBe(2);
    expect(stats.total).toBe(2);
    expect(stats.percentageA).toBe(0);
    expect(stats.percentageB).toBe(100);

    // 验证数据库总行数仍然为 2，没有增加新行，voter1 记录被更新
    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, testQuestionId));
    expect(rows).toHaveLength(2);

    const voter1Row = rows.find((r) => r.anonymousVoterId === voter1);
    expect(voter1Row?.selectedOption).toBe("B");
  });

  it("is idempotent when Voter 1 re-submits the identical choice B (A=0, B=2, Total=2)", async () => {
    const stats = await recordVote(
      {
        questionId: testQuestionId,
        option: "B",
        anonymousVoterId: voter1,
      },
      votingOptions,
    );

    expect(stats.votesA).toBe(0);
    expect(stats.votesB).toBe(2);
    expect(stats.total).toBe(2);

    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, testQuestionId));
    expect(rows).toHaveLength(2);
  });

  it("handles Voter 1 switching back from B to A (A=1, B=1, Total=2)", async () => {
    const stats = await recordVote(
      {
        questionId: testQuestionId,
        option: "A",
        anonymousVoterId: voter1,
      },
      votingOptions,
    );

    expect(stats.selectedOption).toBe("A");
    expect(stats.votesA).toBe(1);
    expect(stats.votesB).toBe(1);
    expect(stats.total).toBe(2);
  });

  it("handles concurrent submissions safely without duplicates", async () => {
    const concurrentVoters = Array.from({ length: 5 }, () => `concurrent-${crypto.randomUUID()}`);

    await Promise.all(
      concurrentVoters.map((vId, idx) =>
        recordVote(
          {
            questionId: testQuestionId,
            option: idx % 2 === 0 ? "A" : "B",
            anonymousVoterId: vId,
          },
          votingOptions,
        ),
      ),
    );

    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, testQuestionId));
    expect(rows).toHaveLength(2 + 5);
  });

  it("reads isolated vote stats for an unvoted user", async () => {
    const freshVoter = `fresh-${crypto.randomUUID()}`;
    const stats = await getQuestionVoteStats(testQuestionId, freshVoter, votingOptions);

    expect(stats.hasVoted).toBe(false);
    expect(stats.selectedOption).toBeNull();
    expect(stats.total).toBe(7);
  });

  it("rejects invalid options and prevents invalid database writes", async () => {
    await expect(
      recordVote(
        {
          questionId: testQuestionId,
          option: "C" as unknown as "A",
          anonymousVoterId: voter1,
        },
        votingOptions,
      ),
    ).rejects.toThrow("Invalid option");
  });

  it("rejects non-existent questions", async () => {
    await expect(
      recordVote(
        {
          questionId: "wyr-non-existent-9999",
          option: "A",
          anonymousVoterId: voter1,
        },
        votingOptions,
      ),
    ).rejects.toThrow("Invalid question ID");
  });

  it("strictly rejects voting on unreviewed questions (P0-2 rule)", async () => {
    // 针对显式标记为未审校的题目必须拒绝投票
    const mockUnreviewed = [
      {
        ...TEST_FIXTURE_QUESTIONS[0]!,
        id: "mock-unreviewed-vote-test",
        reviewStatus: "unreviewed" as const,
      },
    ];
    await expect(
      recordVote(
        {
          questionId: "mock-unreviewed-vote-test",
          option: "A",
          anonymousVoterId: voter1,
        },
        { db: database.db, questions: mockUnreviewed },
      ),
    ).rejects.toThrow(/not approved for voting/i);
  });

  it("successfully votes and tracks a general-audience formal question against default questions", async () => {
    const formalVoter = `voter-formal-${crypto.randomUUID()}`;
    const questionId = "wyr-000059";
    expect(usesAggregateOnlyVoting(questionId)).toBe(false);

    const stats = await recordVote(
      {
        questionId,
        option: "B",
        anonymousVoterId: formalVoter,
      },
      { db: database.db },
    );
    expect(stats.hasVoted).toBe(true);
    expect(stats.selectedOption).toBe("B");
    expect(stats.votesB).toBeGreaterThanOrEqual(1);

    const queried = await getQuestionVoteStats(questionId, formalVoter, { db: database.db });
    expect(queried.hasVoted).toBe(true);
    expect(queried.selectedOption).toBe("B");
  });

  it("rejects persistent voting via recordVote for Kids-collection questions", async () => {
    const params = {
      questionId: "test-001",
      option: "A" as const,
      anonymousVoterId: "general-kids-safe-voter",
    };
    await expect(recordVote(params, votingOptions)).rejects.toThrow(
      /requires aggregate-only voting/i,
    );
  });

  it("uses aggregate-only voting for Kids questions without a reusable voter identifier", async () => {
    const questionId = "test-001";
    expect(usesAggregateOnlyVoting(questionId, TEST_FIXTURE_QUESTIONS)).toBe(true);

    const before = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, questionId));

    const stats = await recordAggregateOnlyVote(
      {
        questionId,
        option: "A",
      },
      votingOptions,
    );

    expect(stats.hasVoted).toBe(true);
    expect(stats.selectedOption).toBe("A");

    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, questionId));

    expect(rows).toHaveLength(before.length + 1);
    const inserted = rows.find((row) => !before.some((oldRow) => oldRow.id === row.id));
    expect(inserted?.anonymousVoterId).toMatch(/^aggregate:/);
    expect(inserted?.anonymousVoterId).not.toContain("persistent-kids-voter");

    const reloaded = await getQuestionVoteStats(questionId, "persistent-kids-voter", votingOptions);
    expect(reloaded.hasVoted).toBe(false);
    expect(reloaded.selectedOption).toBeNull();
  });

  it("enforces single-submission idempotency for Kids aggregate votes without cross-question linkage", async () => {
    const questionId = "test-001";
    const submissionId = "33333333-3333-4333-8333-333333333333";

    const before = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, questionId));

    const first = await recordAggregateOnlyVote(
      { questionId, option: "B", submissionId },
      votingOptions,
    );
    const retry = await recordAggregateOnlyVote(
      { questionId, option: "B", submissionId },
      votingOptions,
    );

    expect(retry.total).toBe(first.total);
    expect(retry.votesB).toBe(first.votesB);

    const after = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, questionId));
    expect(after).toHaveLength(before.length + 1);

    const inserted = after.find((row) => !before.some((oldRow) => oldRow.id === row.id));
    expect(inserted?.anonymousVoterId).toMatch(/^aggregate:[0-9a-f]{64}$/);
    expect(inserted?.anonymousVoterId).not.toContain(submissionId);
  });

  it("keeps a single voter identity and single DB row across cookieless initial retry and subsequent A->B switch", async () => {
    const questionId = "wyr-000060";
    expect(usesAggregateOnlyVoting(questionId)).toBe(false);
    const submissionId = "44444444-4444-4444-8444-444444444444";

    // Attempt 1 (no Cookie yet) writes A, then imagine response was lost before Set-Cookie reached browser
    const firstIdentity = resolveVoterCookie(undefined, submissionId);
    expect(firstIdentity.isNew).toBe(true);
    const firstWrite = await recordVote(
      { questionId, option: "A", anonymousVoterId: firstIdentity.voterId },
      { db: database.db },
    );

    // Attempt 2 (still no Cookie, retrying same submissionId) derives identical voterId -> zero duplicate row
    const retryIdentity = resolveVoterCookie(undefined, submissionId);
    expect(retryIdentity.voterId).toBe(firstIdentity.voterId);
    const retryWrite = await recordVote(
      { questionId, option: "A", anonymousVoterId: retryIdentity.voterId },
      { db: database.db },
    );
    expect(retryWrite.total).toBe(firstWrite.total);
    expect(retryWrite.votesA).toBe(firstWrite.votesA);

    // Attempt 3 (now browser holds Cookie) switches A -> B -> updates the single existing row
    const cookieIdentity = resolveVoterCookie(retryIdentity.voterId);
    expect(cookieIdentity.isNew).toBe(false);
    expect(cookieIdentity.voterId).toBe(firstIdentity.voterId);
    const switched = await recordVote(
      { questionId, option: "B", anonymousVoterId: cookieIdentity.voterId },
      { db: database.db },
    );
    expect(switched.total).toBe(firstWrite.total);
    expect(switched.selectedOption).toBe("B");

    const rows = await database.db
      .select()
      .from(wyrVotes)
      .where(eq(wyrVotes.questionId, questionId));
    expect(rows.filter((row) => row.anonymousVoterId === firstIdentity.voterId)).toHaveLength(1);
  });
});

it("reads mixed Kids and General summaries with one grouped query and no identities", async () => {
  const ids = ["test-001", "test-002", "test-003"];
  const options = { db: database.db, questions: TEST_FIXTURE_QUESTIONS };
  const expected = await Promise.all(ids.map((id) => getQuestionVoteStats(id, undefined, options)));
  const query = vi.spyOn(database.db, "select");
  const result = await getQuestionVoteStatsBatch(ids, options);
  expect(query).toHaveBeenCalledTimes(1);
  query.mockRestore();
  expect(ids.map((id) => result[id])).toEqual(expected);
  await expect(getQuestionVoteStatsBatch([], options)).rejects.toThrow("Invalid");
  await expect(getQuestionVoteStatsBatch(Array(11).fill(ids[0]), options)).rejects.toThrow(
    "Invalid",
  );
  await expect(getQuestionVoteStatsBatch([ids[0]!, ids[0]!], options)).rejects.toThrow("Invalid");
  await expect(getQuestionVoteStatsBatch(["unknown"], options)).rejects.toThrow("Invalid");
});
