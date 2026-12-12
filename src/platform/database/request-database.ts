import { AsyncLocalStorage } from "node:async_hooks";

import { createLogger } from "../observability/logger";
import { summarizeErrorForLogging } from "../observability/redact";
import { createDatabaseClient } from "./client";

type RequestDatabase = {
  url: string;
  client?: ReturnType<typeof createDatabaseClient> | undefined;
};
const storageKey = Symbol.for("wyrplay.request-database");
const runtime = globalThis as typeof globalThis & {
  [storageKey]?: AsyncLocalStorage<RequestDatabase>;
};
// Next.js and the Worker entrypoint are bundled separately; share only the context
// carrier, never a database client or socket, between those bundles.
const storage = (runtime[storageKey] ??= new AsyncLocalStorage<RequestDatabase>());
const logger = createLogger({ component: "request-database" });

function isClientStreamCancellation(error: unknown): boolean {
  if (error === undefined || error === null) return true;
  if (error instanceof Error) {
    if (error.name === "AbortError") return true;
    if (/\b(?:abort(?:ed)?|cancel(?:led|ed)?)\b/i.test(error.message)) return true;
  }
  return false;
}

export function getRequestDatabase() {
  const request = storage.getStore();
  if (!request) return undefined;
  request.client ??= createDatabaseClient(request.url, { hyperdrive: true });
  return request.client.db;
}

export async function withRequestDatabase(
  url: string,
  render: (waitUntil: (promise: Promise<unknown>) => void) => Promise<Response>,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (!url) throw new Error("Hyperdrive connection string is required");
  const request: RequestDatabase = { url };
  return storage.run(request, async () => {
    const background: Promise<unknown>[] = [];
    const close = async () => {
      while (background.length > 0) {
        const batch = background.splice(0, background.length);
        await Promise.allSettled(batch);
      }
      const client = request.client;
      request.client = undefined;
      if (!client) return;
      try {
        await client.close();
      } catch (closeError) {
        logger.error("request_database_close_failed", summarizeErrorForLogging(closeError));
      }
    };
    try {
      const response = await render((promise) => {
        background.push(promise);
        waitUntil(promise);
      });
      if (!response.body) {
        waitUntil(close());
        return response;
      }
      const stream = new TransformStream<Uint8Array, Uint8Array>();
      // Preserve backpressure and streaming. Keep sockets alive for streamed SSR
      // and pending cache revalidation, then close them in the same request scope.
      waitUntil(
        response.body
          .pipeTo(stream.writable)
          .catch((streamError: unknown) => {
            if (!isClientStreamCancellation(streamError)) {
              logger.error("request_database_stream_failed", summarizeErrorForLogging(streamError));
            }
          })
          .finally(close),
      );
      return new Response(stream.readable, response);
    } catch (error) {
      await close();
      throw error;
    }
  });
}
