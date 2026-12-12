import { type NextRequest, NextResponse } from "next/server";
import { getQuestionVoteStatsBatch, isVotableQuestion } from "@/modules/would-you-rather/server";
import { createLogger } from "@/platform/observability/logger";
import { summarizeErrorForLogging } from "@/platform/observability/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADER = "private, no-store, no-cache, max-age=0";
const logger = createLogger({ component: "api:wyr-vote-stats" });

function applyNoStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", NO_STORE_HEADER);
  return response;
}

export async function GET(request: NextRequest) {
  const questionIds = new URL(request.url).searchParams.getAll("questionId");
  if (
    questionIds.length < 1 ||
    questionIds.length > 10 ||
    new Set(questionIds).size !== questionIds.length ||
    questionIds.some((id) => !isVotableQuestion(id))
  ) {
    return applyNoStore(
      NextResponse.json({ error: "Provide 1–10 distinct approved question IDs" }, { status: 400 }),
    );
  }
  try {
    return applyNoStore(NextResponse.json(await getQuestionVoteStatsBatch(questionIds)));
  } catch (error: unknown) {
    logger.error("vote_stats_batch_failed", summarizeErrorForLogging(error));
    return applyNoStore(NextResponse.json({ error: "Failed to load vote stats" }, { status: 500 }));
  }
}
