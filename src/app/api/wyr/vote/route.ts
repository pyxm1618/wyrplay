import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import {
  getQuestionVoteStats,
  isVotableQuestion,
  recordVote,
  usesAggregateOnlyVoting,
  VoteStatsReadAfterWriteError,
} from "@/modules/would-you-rather/server";
import { env } from "@/platform/config/env";
import { createLogger } from "@/platform/observability/logger";
import { summarizeErrorForLogging } from "@/platform/observability/redact";
import {
  consumeVoteLimit,
  parseVoteSubmissionId,
  resolveVoterCookie,
  validateVoteRequest,
} from "@/platform/security/vote-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VOTER_COOKIE_NAME = "wyr_vid";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
const NO_STORE_HEADER = "private, no-store, no-cache, max-age=0";
const logger = createLogger({ component: "api:wyr-vote" });

function isSecureCookie(): boolean {
  return env.appOrigin.startsWith("https://") || process.env.APP_ENV === "production";
}

function resolveVoterId(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
  submissionId?: string,
): {
  voterId: string;
  isNew: boolean;
} {
  return resolveVoterCookie(cookieStore.get(VOTER_COOKIE_NAME)?.value, submissionId);
}

function resolveExistingVoterId(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
): string | undefined {
  const existing = cookieStore.get(VOTER_COOKIE_NAME)?.value;
  if (!existing) return undefined;
  const resolved = resolveVoterCookie(existing);
  return resolved.isNew ? undefined : resolved.voterId;
}

function applyNoStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", NO_STORE_HEADER);
  return response;
}

function applyVoterCookie(response: NextResponse, voterId: string, isNew: boolean): NextResponse {
  if (isNew) {
    response.cookies.set({
      name: VOTER_COOKIE_NAME,
      value: voterId,
      httpOnly: true,
      secure: isSecureCookie(),
      sameSite: "lax",
      path: "/api/wyr/vote",
      maxAge: ONE_YEAR_SECONDS,
    });
  }
  // 个人投票状态严禁共享缓存
  return applyNoStore(response);
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const questionId = searchParams.get("questionId");

    if (!questionId || questionId.trim() === "") {
      return applyNoStore(
        NextResponse.json({ error: "Missing 'questionId' query parameter" }, { status: 400 }),
      );
    }

    if (!isVotableQuestion(questionId)) {
      return applyNoStore(NextResponse.json({ error: "Invalid question ID" }, { status: 400 }));
    }

    // 只读 GET 严禁为新访客签发持久 Cookie；对 Kids 题目亦绝不读取持久 Cookie
    const existingVoterId = usesAggregateOnlyVoting(questionId)
      ? undefined
      : resolveExistingVoterId(await cookies());

    const stats = await getQuestionVoteStats(questionId, existingVoterId);
    return applyNoStore(NextResponse.json(stats));
  } catch (err: unknown) {
    logger.error("vote_stats_failed", {
      method: "GET",
      ...summarizeErrorForLogging(err),
    });
    return applyNoStore(NextResponse.json({ error: "Failed to load vote stats" }, { status: 500 }));
  }
}

export async function POST(request: NextRequest) {
  let pendingCookie: { voterId: string; isNew: boolean } | null = null;
  try {
    const parsed = await validateVoteRequest(request);
    if (parsed instanceof Response) return applyNoStore(parsed);
    const body = parsed.body;
    if (!body || typeof body !== "object") {
      return applyNoStore(NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }));
    }

    const {
      questionId,
      option,
      submissionId: rawSubmissionId,
    } = body as {
      questionId?: unknown;
      option?: unknown;
      submissionId?: unknown;
    };

    if (typeof questionId !== "string" || questionId.trim() === "") {
      return applyNoStore(
        NextResponse.json({ error: "Missing or invalid 'questionId'" }, { status: 400 }),
      );
    }

    if (option !== "A" && option !== "B") {
      return applyNoStore(
        NextResponse.json({ error: "Invalid 'option', must be 'A' or 'B'" }, { status: 400 }),
      );
    }

    const submissionId = parseVoteSubmissionId(rawSubmissionId);
    if (submissionId === "invalid") {
      return applyNoStore(
        NextResponse.json({ error: "Invalid 'submissionId', must be a UUID v4" }, { status: 400 }),
      );
    }

    if (!isVotableQuestion(questionId)) {
      return applyNoStore(
        NextResponse.json({ error: "Question is not approved for voting" }, { status: 400 }),
      );
    }

    // 服务端强制执行 Kids 题目隐私边界：绝不为 Kids 题目创建或读取持久 voter Cookie
    if (usesAggregateOnlyVoting(questionId)) {
      return applyNoStore(
        NextResponse.json(
          { error: "Question requires aggregate-only voting via /api/wyr/kids-vote" },
          { status: 400 },
        ),
      );
    }

    const limited = await consumeVoteLimit(request);
    if (limited) return applyNoStore(limited);

    const cookieStore = await cookies();
    const { voterId, isNew } = resolveVoterId(cookieStore, submissionId);
    pendingCookie = { voterId, isNew };

    const stats = await recordVote({
      questionId,
      option,
      anonymousVoterId: voterId,
    });

    const response = NextResponse.json(stats);
    return applyVoterCookie(response, voterId, isNew);
  } catch (err: unknown) {
    if (err instanceof VoteStatsReadAfterWriteError) {
      logger.error("vote_stats_after_write_failed", {
        method: "POST",
        ...summarizeErrorForLogging(err.cause ?? err),
      });
      const response = NextResponse.json(
        {
          error:
            "Your vote was recorded, but updated results are temporarily unavailable. Refresh to check.",
          code: "vote_recorded_stats_unavailable",
          voteRecorded: true,
          selectedOption: err.option,
        },
        { status: 503 },
      );
      return pendingCookie
        ? applyVoterCookie(response, pendingCookie.voterId, pendingCookie.isNew)
        : applyNoStore(response);
    }
    logger.error("vote_record_failed", {
      method: "POST",
      ...summarizeErrorForLogging(err),
    });
    return applyNoStore(NextResponse.json({ error: "Failed to record vote" }, { status: 500 }));
  }
}
