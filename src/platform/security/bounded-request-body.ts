export type BoundedBytesResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly response: Response };

export type BoundedJsonResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly response: Response };

function payloadTooLargeResponse(): Response {
  return Response.json(
    { error: "payload_too_large" },
    { status: 413, headers: { "cache-control": "no-store" } },
  );
}

function invalidRequestResponse(): Response {
  return Response.json(
    { error: "invalid_request" },
    { status: 400, headers: { "cache-control": "no-store" } },
  );
}

/**
 * Reads a request body as bytes while enforcing a strict streaming byte cap.
 * Protects against oversized chunked transfer bodies that omit or forge Content-Length.
 */
export async function readBoundedBytes(
  request: Request,
  maxBytes: number,
): Promise<BoundedBytesResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes must be a non-negative safe integer");
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength.trim())) {
    const parsedLength = Number(declaredLength.trim());
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await request.body?.cancel("payload_too_large").catch(() => undefined);
      return { ok: false, response: payloadTooLargeResponse() };
    }
  }

  if (!request.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("payload_too_large").catch(() => undefined);
        return { ok: false, response: payloadTooLargeResponse() };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  if (chunks.length === 1) {
    return { ok: true, bytes: chunks[0]! };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

/**
 * Reads and parses a UTF-8 JSON request body within a strict streaming byte cap.
 * Returns 413 on size overflow and 400 on invalid UTF-8 or malformed JSON.
 */
export async function readBoundedJson(
  request: Request,
  maxBytes: number,
): Promise<BoundedJsonResult> {
  const result = await readBoundedBytes(request, maxBytes);
  if (!result.ok) {
    return result;
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: invalidRequestResponse() };
  }
}
