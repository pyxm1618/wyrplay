import { type NextRequest, NextResponse } from "next/server";

import {
  getQuestionVoteStats,
  isVotableQuestion,
  recordAggregateOnlyVote,
  usesAggregateOnlyVoting,
  VoteStatsReadAfterWriteError,
} from "@/modules/would-you-rather/server";
import { env } from "@/platform/config/env";
import { createLogger } from "@/platform/observability/logger";
import { summarizeErrorForLogging } from "@/platform/observability/redact";
import {
  consumeVoteLimit,
  parseVoteSubmissionId,
  validateVoteRequest,
} from "@/platform/security/vote-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LEGACY_VOTER_COOKIE_NAME = "wyr_vid";
const NO_STORE_HEADER = "private, no-store, no-cache, max-age=0";
const logger = createLogger({ component: "api:wyr-kids-vote" });

function isSecureCookie(): boolean {
  return env.appOrigin.startsWith("https://") || process.env.APP_ENV === "production";
}

function noStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", NO_STORE_HEADER);

  // Remove the pre-privacy-hardening root-scoped voter cookie if an existing
  // browser still has one. New general-audience voter cookies are scoped to
  // /api/wyr/vote and therefore are never sent to this Kids endpoint.
  response.cookies.set({
    name: LEGACY_VOTER_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: isSecureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  return response;
}

function noStoreFromResponse(response: Response): NextResponse {
  return noStore(
    new NextResponse(response.body, {
      status: response.status,
      headers: response.headers,
    }),
  );
}

export async function GET(request: NextRequest) {
  try {
    const questionId = new URL(request.url).searchParams.get("questionId");
    if (!questionId || questionId.trim() === "") {
      return noStore(
        NextResponse.json({ error: "Missing 'questionId' query parameter" }, { status: 400 }),
      );
    }
    if (!isVotableQuestion(questionId)) {
      return noStore(NextResponse.json({ error: "Invalid question ID" }, { status: 400 }));
    }

    if (!usesAggregateOnlyVoting(questionId)) {
      return noStore(
        NextResponse.json(
          { error: "Question does not use aggregate-only voting" },
          { status: 400 },
        ),
      );
    }

    return noStore(NextResponse.json(await getQuestionVoteStats(questionId)));
  } catch (error: unknown) {
    logger.error("kids_vote_stats_failed", {
      method: "GET",
      ...summarizeErrorForLogging(error),
    });
    return noStore(NextResponse.json({ error: "Failed to load vote stats" }, { status: 500 }));
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateVoteRequest(request);
    if (parsed instanceof Response) return noStoreFromResponse(parsed);
    const body = parsed.body;
    if (!body || typeof body !== "object") {
      return noStore(NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }));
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
      return noStore(
        NextResponse.json({ error: "Missing or invalid 'questionId'" }, { status: 400 }),
      );
    }
    if (option !== "A" && option !== "B") {
      return noStore(
        NextResponse.json({ error: "Invalid 'option', must be 'A' or 'B'" }, { status: 400 }),
      );
    }
    const submissionId = parseVoteSubmissionId(rawSubmissionId);
    if (submissionId === "invalid") {
      return noStore(
        NextResponse.json({ error: "Invalid 'submissionId', must be a UUID v4" }, { status: 400 }),
      );
    }
    if (!isVotableQuestion(questionId)) {
      return noStore(
        NextResponse.json({ error: "Question is not approved for voting" }, { status: 400 }),
      );
    }

    if (!usesAggregateOnlyVoting(questionId)) {
      return noStore(
        NextResponse.json(
          { error: "Question does not use aggregate-only voting" },
          { status: 400 },
        ),
      );
    }

    const limited = await consumeVoteLimit(request);
    if (limited) return noStoreFromResponse(limited);

    return noStore(
      NextResponse.json(
        await recordAggregateOnlyVote({
          questionId,
          option,
          ...(submissionId ? { submissionId } : {}),
        }),
      ),
    );
  } catch (error: unknown) {
    if (error instanceof VoteStatsReadAfterWriteError) {
      logger.error("kids_vote_stats_after_write_failed", {
        method: "POST",
        ...summarizeErrorForLogging(error.cause ?? error),
      });
      return noStore(
        NextResponse.json(
          {
            error:
              "Your vote was recorded, but updated results are temporarily unavailable. Refresh to check.",
            code: "vote_recorded_stats_unavailable",
            voteRecorded: true,
            selectedOption: error.option,
          },
          { status: 503 },
        ),
      );
    }
    logger.error("kids_vote_record_failed", {
      method: "POST",
      ...summarizeErrorForLogging(error),
    });
    return noStore(NextResponse.json({ error: "Failed to record vote" }, { status: 500 }));
  }
}
