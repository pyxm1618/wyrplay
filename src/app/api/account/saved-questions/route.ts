import { NextRequest, NextResponse } from "next/server";
import { featuresConfig } from "@/config/features.config";
import { QUESTIONS_DATABASE, savedQuestionCommand } from "@/modules/would-you-rather";
import {
  changeSavedQuestions,
  listSavedQuestions,
  SavedQuestionValidationError,
} from "@/modules/would-you-rather/server";
import { getAccountContext } from "@/platform/auth/account-context";
import { env } from "@/platform/config/env";
import { db } from "@/platform/database/application-database";
import { createLogger } from "@/platform/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 300_000;
const privateHeaders = { "Cache-Control": "private, no-store" };
const logger = createLogger({ component: "api:account-saved-questions" });

async function readBoundedJsonBody(
  request: NextRequest,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_content_type" },
        { status: 415, headers: privateHeaders },
      ),
    };
  }

  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "request_too_large" },
        { status: 413, headers: privateHeaders },
      ),
    };
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_json" },
        { status: 400, headers: privateHeaders },
      ),
    };
  }

  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return {
          ok: false,
          response: NextResponse.json(
            { error: "request_too_large" },
            { status: 413, headers: privateHeaders },
          ),
        };
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_json" },
        { status: 400, headers: privateHeaders },
      ),
    };
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request: NextRequest) {
  if (!featuresConfig.auth.enabled) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: privateHeaders });
  }
  try {
    const account = await getAccountContext(request.headers);
    if (!account)
      return NextResponse.json(
        { error: "authentication_required" },
        { status: 401, headers: privateHeaders },
      );
    return NextResponse.json(
      { ids: await listSavedQuestions(db, account.user.id) },
      { headers: privateHeaders },
    );
  } catch (error: unknown) {
    logger.error("saved_questions_read_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json(
      { error: "saved_questions_unavailable" },
      { status: 500, headers: privateHeaders },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!featuresConfig.auth.enabled) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: privateHeaders });
  }
  if (request.headers.get("origin") !== env.appOrigin)
    return NextResponse.json({ error: "invalid_origin" }, { status: 403, headers: privateHeaders });
  try {
    const account = await getAccountContext(request.headers);
    if (!account)
      return NextResponse.json(
        { error: "authentication_required" },
        { status: 401, headers: privateHeaders },
      );

    const parsedBody = await readBoundedJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const command = savedQuestionCommand.safeParse(parsedBody.body);
    if (!command.success)
      return NextResponse.json(
        { error: "invalid_saved_question_command" },
        { status: 400, headers: privateHeaders },
      );
    const validated = command.data;
    if (
      validated.action === "save" &&
      !QUESTIONS_DATABASE.some((q) => q.id === validated.id && q.reviewStatus === "approved")
    )
      return NextResponse.json(
        { error: "question_unavailable" },
        { status: 400, headers: privateHeaders },
      );

    const ids = await changeSavedQuestions(
      db,
      { userId: account.user.id, subjectId: account.subject.id },
      command.data,
    );
    return NextResponse.json({ ids }, { headers: privateHeaders });
  } catch (error: unknown) {
    if (error instanceof SavedQuestionValidationError)
      return NextResponse.json({ error: error.message }, { status: 400, headers: privateHeaders });
    logger.error("saved_questions_mutation_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json(
      { error: "saved_questions_unavailable" },
      { status: 500, headers: privateHeaders },
    );
  }
}
