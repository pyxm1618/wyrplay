import "server-only";

import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { db as defaultDb } from "@/platform/database/application-database";
import { wyrVotes } from "@/platform/database/wyr-schema";

import { QUESTIONS_DATABASE } from "../data/questions";
import { isKidsCollectionQuestion } from "../domain/filter-questions";
import { TEST_FIXTURE_QUESTIONS } from "../testing/test-fixtures";
import type { Question, VoteStats } from "../types";

export interface RecordVoteParams {
  readonly questionId: string;
  readonly option: "A" | "B";
  readonly anonymousVoterId: string;
}

export interface RecordAggregateVoteParams {
  readonly questionId: string;
  readonly option: "A" | "B";
  readonly submissionId?: string | undefined;
}

export class VoteStatsReadAfterWriteError extends Error {
  readonly questionId: string;
  readonly option: "A" | "B";

  constructor(questionId: string, option: "A" | "B", cause: unknown) {
    super("Vote was recorded, but updated statistics could not be read", { cause });
    this.name = "VoteStatsReadAfterWriteError";
    this.questionId = questionId;
    this.option = option;
  }
}

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function buildAggregateRecordToken(questionId: string, submissionId?: string): string {
  if (submissionId && UUID_V4_PATTERN.test(submissionId)) {
    const hash = createHash("sha256")
      .update(`${questionId}\0${submissionId.toLowerCase()}`)
      .digest("hex");
    return `aggregate:${hash}`;
  }
  return `aggregate:${crypto.randomUUID()}`;
}

export type ApplicationDb = typeof defaultDb;

export interface VotingServiceOptions {
  readonly db?: ApplicationDb;
  readonly questions?: readonly Question[];
}

async function resolveDb(overrideDb?: ApplicationDb): Promise<ApplicationDb> {
  if (overrideDb) return overrideDb;
  const { db } = await import("@/platform/database/application-database");
  return db;
}

export function isValidQuestion(
  questionId: string,
  questions: readonly Question[] = QUESTIONS_DATABASE,
): boolean {
  if (questions.some((q) => q.id === questionId)) return true;
  if (process.env.APP_ENV === "test") {
    return TEST_FIXTURE_QUESTIONS.some((q) => q.id === questionId);
  }
  return false;
}

function findQuestion(
  questionId: string,
  questions: readonly Question[] = QUESTIONS_DATABASE,
): Question | undefined {
  const found = questions.find((q) => q.id === questionId);
  if (found) return found;
  if (process.env.APP_ENV === "test") {
    return TEST_FIXTURE_QUESTIONS.find((q) => q.id === questionId);
  }
  return undefined;
}

export function isVotableQuestion(
  questionId: string,
  questions: readonly Question[] = QUESTIONS_DATABASE,
): boolean {
  return findQuestion(questionId, questions)?.reviewStatus === "approved";
}

/**
 * Privacy boundary for Kids-collection questions.
 *
 * Questions that can appear in the Kids collection must use aggregate-only
 * voting and must never be associated with a persistent voter identifier.
 */
export function usesAggregateOnlyVoting(
  questionId: string,
  questions: readonly Question[] = QUESTIONS_DATABASE,
): boolean {
  const question = findQuestion(questionId, questions);
  return question ? isKidsCollectionQuestion(question) : false;
}

export async function getQuestionVoteStats(
  questionId: string,
  anonymousVoterId?: string,
  options?: VotingServiceOptions,
): Promise<VoteStats> {
  const db = await resolveDb(options?.db);
  const questions = options?.questions ?? QUESTIONS_DATABASE;

  if (!isValidQuestion(questionId, questions)) {
    throw new Error(`Invalid question ID '${questionId}'`);
  }

  // 1. 查询真实 A/B 票数
  const counts = await db
    .select({
      option: wyrVotes.selectedOption,
      count: sql<number>`count(*)::int`,
    })
    .from(wyrVotes)
    .where(eq(wyrVotes.questionId, questionId))
    .groupBy(wyrVotes.selectedOption);

  let votesA = 0;
  let votesB = 0;
  for (const row of counts) {
    if (row.option === "A") votesA = Number(row.count);
    if (row.option === "B") votesB = Number(row.count);
  }

  const total = votesA + votesB;
  const percentageA = total === 0 ? 50 : Math.round((votesA / total) * 100);
  const percentageB = total === 0 ? 50 : 100 - percentageA;

  // 2. 查询当前匿名身份的投票选择
  let selectedOption: "A" | "B" | null = null;
  if (anonymousVoterId && anonymousVoterId.trim() !== "") {
    const userVote = await db
      .select({ option: wyrVotes.selectedOption })
      .from(wyrVotes)
      .where(
        and(eq(wyrVotes.questionId, questionId), eq(wyrVotes.anonymousVoterId, anonymousVoterId)),
      )
      .limit(1);

    if (userVote[0]?.option === "A" || userVote[0]?.option === "B") {
      selectedOption = userVote[0].option;
    }
  }

  return {
    hasVoted: selectedOption !== null,
    selectedOption,
    votesA,
    votesB,
    total,
    percentageA,
    percentageB,
  };
}

export async function recordVote(
  params: RecordVoteParams,
  options?: VotingServiceOptions,
): Promise<VoteStats> {
  const db = await resolveDb(options?.db);
  const { questionId, option, anonymousVoterId } = params;

  if (option !== "A" && option !== "B") {
    throw new Error(`Invalid option '${option}', must be 'A' or 'B'`);
  }

  if (!anonymousVoterId || anonymousVoterId.trim() === "") {
    throw new Error("Anonymous voter ID is required");
  }

  const questions = options?.questions ?? QUESTIONS_DATABASE;

  if (!isValidQuestion(questionId, questions)) {
    throw new Error(`Invalid question ID '${questionId}'`);
  }

  if (!isVotableQuestion(questionId, questions)) {
    throw new Error(`Question '${questionId}' is not approved for voting`);
  }

  if (usesAggregateOnlyVoting(questionId, questions)) {
    throw new Error(`Question '${questionId}' requires aggregate-only voting`);
  }

  const now = new Date();

  // 保证原子性 Upsert: 首次插入、改选更新、重投幂等保持
  await db
    .insert(wyrVotes)
    .values({
      id: crypto.randomUUID(),
      questionId,
      anonymousVoterId,
      selectedOption: option,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [wyrVotes.questionId, wyrVotes.anonymousVoterId],
      set: {
        selectedOption: option,
        updatedAt: now,
      },
    });

  // 写入成功后直接复用已知 option，仅执行单次聚合查询，省去多余个人投票回查
  try {
    const stats = await getQuestionVoteStats(questionId, undefined, options);
    return {
      ...stats,
      hasVoted: true,
      selectedOption: option,
    };
  } catch (error) {
    throw new VoteStatsReadAfterWriteError(questionId, option, error);
  }
}

/**
 * Records a Kids-collection vote without retaining a persistent voter identity.
 *
 * The database row receives a server-generated per-vote record token that is
 * never returned to the browser and is never reused to recognize a person or
 * browser over time. When a transient per-submission idempotency UUID is
 * supplied for retry recovery of the same click, the token is deterministically
 * scoped to (questionId, submissionId) so retrying an uncertain submission
 * never double-counts.
 */
export async function recordAggregateOnlyVote(
  params: RecordAggregateVoteParams,
  options?: VotingServiceOptions,
): Promise<VoteStats> {
  const db = await resolveDb(options?.db);
  const { questionId, option, submissionId } = params;

  if (option !== "A" && option !== "B") {
    throw new Error(`Invalid option '${option}', must be 'A' or 'B'`);
  }

  const questions = options?.questions ?? QUESTIONS_DATABASE;

  if (!isValidQuestion(questionId, questions)) {
    throw new Error(`Invalid question ID '${questionId}'`);
  }

  if (!isVotableQuestion(questionId, questions)) {
    throw new Error(`Question '${questionId}' is not approved for voting`);
  }

  if (!usesAggregateOnlyVoting(questionId, questions)) {
    throw new Error(`Question '${questionId}' does not use aggregate-only voting`);
  }

  const now = new Date();
  const recordToken = buildAggregateRecordToken(questionId, submissionId);

  await db
    .insert(wyrVotes)
    .values({
      id: crypto.randomUUID(),
      questionId,
      // Per-vote/per-submission aggregate storage token, never a reusable child/browser ID.
      anonymousVoterId: recordToken,
      selectedOption: option,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: [wyrVotes.questionId, wyrVotes.anonymousVoterId],
    });

  try {
    const stats = await getQuestionVoteStats(questionId, undefined, options);
    return {
      ...stats,
      hasVoted: true,
      selectedOption: option,
    };
  } catch (error) {
    throw new VoteStatsReadAfterWriteError(questionId, option, error);
  }
}

/** Public aggregate summaries for one Finder page; no voter identity lookup. */
export async function getQuestionVoteStatsBatch(
  questionIds: readonly string[],
  options?: VotingServiceOptions,
): Promise<Record<string, VoteStats>> {
  const questions = options?.questions ?? QUESTIONS_DATABASE;
  if (
    questionIds.length < 1 ||
    questionIds.length > 10 ||
    new Set(questionIds).size !== questionIds.length ||
    questionIds.some((id) => !isVotableQuestion(id, questions))
  ) {
    throw new Error("Invalid vote statistics question IDs");
  }
  const db = await resolveDb(options?.db);
  const counts = await db
    .select({
      questionId: wyrVotes.questionId,
      option: wyrVotes.selectedOption,
      count: sql<number>`count(*)::int`,
    })
    .from(wyrVotes)
    .where(inArray(wyrVotes.questionId, [...questionIds]))
    .groupBy(wyrVotes.questionId, wyrVotes.selectedOption);
  const result: Record<string, VoteStats> = {};
  for (const id of questionIds) {
    const votesA = Number(
      counts.find((row) => row.questionId === id && row.option === "A")?.count ?? 0,
    );
    const votesB = Number(
      counts.find((row) => row.questionId === id && row.option === "B")?.count ?? 0,
    );
    const total = votesA + votesB;
    const percentageA = total === 0 ? 50 : Math.round((votesA / total) * 100);
    result[id] = {
      votesA,
      votesB,
      total,
      percentageA,
      percentageB: 100 - percentageA,
      hasVoted: false,
      selectedOption: null,
    };
  }
  return result;
}
