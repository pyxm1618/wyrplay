import { describe, expect, it, vi } from "vitest";

import { readBoundedBytes, readBoundedJson } from "@/platform/security/bounded-request-body";

function createChunkedRequest(
  chunks: Uint8Array[],
  options: { headers?: Record<string, string>; onCancel?: (reason: unknown) => void } = {},
): Request {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[index++];
      if (next) {
        controller.enqueue(next);
      } else {
        controller.close();
      }
    },
    cancel(reason) {
      options.onCancel?.(reason);
    },
  });

  return new Request("https://www.wyrplay.com/api/test", {
    method: "POST",
    headers: options.headers,
    body: stream,
    // Required by undici/Node fetch when streaming a Request body.
    duplex: "half",
  } as RequestInit);
}

describe("bounded request body reader", () => {
  it("reads chunked payloads up to and including the exact byte limit", async () => {
    const encoder = new TextEncoder();
    const request = createChunkedRequest([encoder.encode('{"ok":'), encoder.encode("true}")]);
    const result = await readBoundedJson(request, 11);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ ok: true });
    }
  });

  it("cancels oversized chunked streams immediately and returns 413", async () => {
    const onCancel = vi.fn();
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(64).fill(97));
      },
      cancel(reason) {
        onCancel(reason);
      },
    });
    const request = new Request("https://www.wyrplay.com/api/test", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);

    const result = await readBoundedBytes(request, 100);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(413);
      expect(await result.response.json()).toEqual({ error: "payload_too_large" });
    }
    expect(onCancel).toHaveBeenCalledOnce();
    // Should stop as soon as total exceeds 100 bytes (2 chunks of 64 = 128).
    expect(pulls).toBeLessThanOrEqual(3);
  });

  it("rejects requests whose declared Content-Length exceeds maxBytes before reading", async () => {
    const onCancel = vi.fn();
    const request = createChunkedRequest([new Uint8Array(10)], {
      headers: { "content-length": "999999" },
      onCancel,
    });
    const result = await readBoundedBytes(request, 128);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(413);
    }
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("rejects spoofed small Content-Length headers when actual stream exceeds maxBytes", async () => {
    const onCancel = vi.fn();
    const request = createChunkedRequest([new Uint8Array(80), new Uint8Array(80)], {
      headers: { "content-length": "10" },
      onCancel,
    });
    const result = await readBoundedBytes(request, 100);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(413);
    }
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("returns 400 invalid_request for malformed JSON within the byte limit", async () => {
    const request = new Request("https://www.wyrplay.com/api/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not-json",
    });
    const result = await readBoundedJson(request, 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      expect(await result.response.json()).toEqual({ error: "invalid_request" });
    }
  });

  it("returns empty bytes for bodyless requests", async () => {
    const request = new Request("https://www.wyrplay.com/api/test", { method: "POST" });
    const result = await readBoundedBytes(request, 128);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.bytes.byteLength).toBe(0);
    }
  });
});
