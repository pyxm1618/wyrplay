import { z } from "zod";

import { featuresConfig } from "@/config/features.config";
import {
  AuthenticationRequiredError,
  FreshAuthenticationRequiredError,
  requireFreshAccountSession,
} from "@/platform/auth/fresh-account-session";
import { enqueueRefundRequest } from "@/platform/commerce/application/commerce-commands";
import { getCommerceRuntime } from "@/platform/commerce/commerce-runtime";
import { parseDisplayAmount } from "@/platform/commerce/domain/money";
import { env } from "@/platform/config/env";
import { readBoundedJson } from "@/platform/security/bounded-request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REFUND_BODY_BYTES = 32 * 1024;

const bodySchema = z.object({
  paymentId: z.uuid(),
  amount: z.string().regex(/^\d+(?:\.\d+)?$/),
  currency: z.string().trim().length(3),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(request: Request): Promise<Response> {
  if (!featuresConfig.commerce.enabled) return new Response("Not Found", { status: 404 });
  if (request.headers.get("origin") !== env.appOrigin)
    return Response.json({ error: "invalid_origin" }, { status: 403 });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return Response.json({ error: "invalid_content_type" }, { status: 415 });
  let account;
  try {
    account = await requireFreshAccountSession(request.headers);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return Response.json({ error: "authentication_required" }, { status: 401 });
    if (error instanceof FreshAuthenticationRequiredError)
      return Response.json({ error: "fresh_authentication_required" }, { status: 403 });
    throw error;
  }
  const body = await readBoundedJson(request, MAX_REFUND_BODY_BYTES);
  if (!body.ok) return body.response;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return Response.json({ error: "invalid_request" }, { status: 400 });
  const commerce = await getCommerceRuntime();
  if (!commerce) return new Response("Not Found", { status: 404 });
  try {
    const refund = await enqueueRefundRequest(commerce.database, {
      subjectId: account.subject.id,
      paymentId: parsed.data.paymentId,
      environment: commerce.environment,
      amount: parseDisplayAmount(parsed.data.amount, parsed.data.currency),
      reason: parsed.data.reason,
      idempotencyKey: request.headers.get("idempotency-key") ?? "",
    });
    return Response.json(
      { refundId: refund.id, status: refund.status },
      { status: 202, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("not found"))
      return Response.json({ error: "payment_not_found" }, { status: 404 });
    if (
      message.includes("refund") ||
      message.includes("idempotency") ||
      message.includes("refundable")
    )
      return Response.json({ error: "invalid_refund_request" }, { status: 409 });
    return Response.json({ error: "refund_unavailable" }, { status: 503 });
  }
}
