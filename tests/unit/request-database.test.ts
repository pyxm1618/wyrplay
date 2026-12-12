import { describe, expect, it, vi } from "vitest";

const clients: { db: { id: number }; close: ReturnType<typeof vi.fn> }[] = [];
vi.mock("@/platform/database/client", () => ({
  createDatabaseClient: vi.fn(() => {
    const client = { db: { id: clients.length }, close: vi.fn().mockResolvedValue(undefined) };
    clients.push(client);
    return client;
  }),
}));

import { getRequestDatabase, withRequestDatabase } from "@/platform/database/request-database";

async function request(read: () => Promise<void>) {
  const pending: Promise<unknown>[] = [];
  const response = await withRequestDatabase(
    "postgres://local/hyperdrive",
    async () => {
      await read();
      return new Response("streamed");
    },
    (promise) => pending.push(promise),
  );
  await response.text();
  await Promise.all(pending);
}

describe("Workers request-scoped database", () => {
  it("reuses a client within a request, isolates concurrent requests and closes both", async () => {
    let release: () => void = () => undefined;
    const firstReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first: unknown;
    let second: unknown;
    await Promise.all([
      request(async () => {
        first = getRequestDatabase();
        release();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(getRequestDatabase()).toBe(first);
      }),
      request(async () => {
        await firstReady;
        second = getRequestDatabase();
        expect(second).not.toBe(first);
      }),
    ]);
    expect(clients.slice(-2).every((client) => client.close.mock.calls.length === 1)).toBe(true);
    expect(getRequestDatabase()).toBeUndefined();
  });

  it("keeps the client open until the response stream and background work finish", async () => {
    const pending: Promise<unknown>[] = [];
    let finish: () => void = () => undefined;
    const background = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const response = await withRequestDatabase(
      "postgres://local/hyperdrive",
      async (waitUntil) => {
        getRequestDatabase();
        waitUntil(background);
        return new Response("body");
      },
      (promise) => pending.push(promise),
    );
    const client = clients.at(-1)!;
    expect(client.close).not.toHaveBeenCalled();
    await response.text();
    expect(client.close).not.toHaveBeenCalled();
    finish();
    await Promise.all(pending);
    expect(client.close).toHaveBeenCalledOnce();
  });

  it("drains background tasks scheduled while earlier background work is still running", async () => {
    const pending: Promise<unknown>[] = [];
    let finishSecond: () => void = () => undefined;
    const secondTask = new Promise<void>((resolve) => {
      finishSecond = resolve;
    });

    const response = await withRequestDatabase(
      "postgres://local/hyperdrive",
      async (waitUntil) => {
        getRequestDatabase();
        waitUntil(
          Promise.resolve().then(() => {
            waitUntil(secondTask);
          }),
        );
        return new Response("body");
      },
      (promise) => pending.push(promise),
    );
    const client = clients.at(-1)!;
    await response.text();
    await Promise.resolve();
    expect(client.close).not.toHaveBeenCalled();
    finishSecond();
    await Promise.all(pending);
    expect(client.close).toHaveBeenCalledOnce();
  });

  it("closes the request client when rendering fails without masking the original error if close throws", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await expect(
        withRequestDatabase(
          "postgres://local/hyperdrive",
          async () => {
            getRequestDatabase();
            clients.at(-1)!.close.mockRejectedValueOnce(
              Object.assign(new Error("socket failed for postgres://user:SYNTHETIC_DB_PASS@host"), {
                name: "PostgresError",
                code: "08006",
              }),
            );
            throw new Error("render failed");
          },
          () => undefined,
        ),
      ).rejects.toThrow("render failed");
      expect(clients.at(-1)!.close).toHaveBeenCalledOnce();
      expect(logSpy).toHaveBeenCalled();
      const logged = String(logSpy.mock.calls.at(-1)?.[0] ?? "");
      expect(logged).toContain("request_database_close_failed");
      expect(logged).toContain("PostgresError");
      expect(logged).toContain("08006");
      expect(logged).not.toContain("SYNTHETIC_DB_PASS");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("handles client stream cancellation cleanly without unhandled rejections or error logs", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const pending: Promise<unknown>[] = [];
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("chunk-1"));
        },
      });
      const response = await withRequestDatabase(
        "postgres://local/hyperdrive",
        async () => {
          getRequestDatabase();
          return new Response(stream);
        },
        (promise) => pending.push(promise),
      );
      const client = clients.at(-1)!;
      const reader = response.body!.getReader();
      await reader.read();
      await reader.cancel(new DOMException("Client disconnected", "AbortError"));
      await expect(Promise.all(pending)).resolves.toBeDefined();
      expect(client.close).toHaveBeenCalledOnce();
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
    }
  });

  it("logs sanitized errors on genuine upstream stream failure and still closes the client", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const pending: Promise<unknown>[] = [];
      const stream = new ReadableStream<Uint8Array>({
        pull() {
          throw new Error("upstream stream failure");
        },
      });
      const response = await withRequestDatabase(
        "postgres://local/hyperdrive",
        async () => {
          getRequestDatabase();
          return new Response(stream);
        },
        (promise) => pending.push(promise),
      );
      const client = clients.at(-1)!;
      await expect(response.text()).rejects.toThrow();
      await expect(Promise.all(pending)).resolves.toBeDefined();
      expect(client.close).toHaveBeenCalledOnce();
      const logged = String(logSpy.mock.calls.at(-1)?.[0] ?? "");
      expect(logged).toContain("request_database_stream_failed");
    } finally {
      logSpy.mockRestore();
    }
  });
});
