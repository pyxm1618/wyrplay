import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
const services = vi.hoisted(() => ({
  isValidQuestion: vi.fn(() => true),
  isVotableQuestion: vi.fn(() => true),
  getQuestionVoteStats: vi.fn(),
  recordVote: vi.fn(),
  recordAggregateOnlyVote: vi.fn(),
  usesAggregateOnlyVoting: vi.fn(() => false),
}));
const envState = vi.hoisted(() => ({
  appOrigin: "http://localhost",
  appEnv: "test",
}));
const cookieState = vi.hoisted(() => ({
  get: vi.fn<(name: string) => { value: string } | undefined>(() => undefined),
}));
vi.mock("@/modules/would-you-rather/server", () => services);
vi.mock("@/platform/security/vote-request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/security/vote-request")>()),
  consumeVoteLimit: vi.fn(async () => null),
}));
vi.mock("@/platform/config/env", () => ({
  env: envState,
}));
vi.mock("next/headers", () => ({ cookies: async () => cookieState }));
import * as general from "@/app/api/wyr/vote/route";
import * as kids from "@/app/api/wyr/kids-vote/route";

const sampleStats = {
  hasVoted: false,
  selectedOption: null,
  votesA: 10,
  votesB: 5,
  total: 15,
  percentageA: 67,
  percentageB: 33,
};

beforeEach(() => {
  envState.appOrigin = "http://localhost";
  envState.appEnv = "test";
  cookieState.get.mockReset();
  cookieState.get.mockReturnValue(undefined);
  services.isValidQuestion.mockReset();
  services.isValidQuestion.mockReturnValue(true);
  services.isVotableQuestion.mockReset();
  services.isVotableQuestion.mockReturnValue(true);
  services.usesAggregateOnlyVoting.mockReset();
  services.usesAggregateOnlyVoting.mockReturnValue(false);
  services.getQuestionVoteStats.mockReset();
  services.recordVote.mockReset();
  services.recordAggregateOnlyVote.mockReset();
});

afterEach(() => vi.restoreAllMocks());

for (const [name, route, aggregate] of [
  ["general", general, false],
  ["Kids", kids, true],
] as const) {
  for (const method of ["GET", "POST"] as const) {
    it(`${name} ${method} hides unexpected driver errors and records structured server diagnostics`, async () => {
      services.usesAggregateOnlyVoting.mockReturnValue(aggregate);
      const internal = new Error("Invalid option: database driver private detail");
      services.getQuestionVoteStats.mockRejectedValue(internal);
      services.recordVote.mockRejectedValue(internal);
      services.recordAggregateOnlyVote.mockRejectedValue(internal);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const response = await route[method](
        new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-000001", {
          method,
          ...(method === "POST"
            ? {
                headers: { Origin: "http://localhost", "Content-Type": "application/json" },
                body: JSON.stringify({ questionId: "wyr-000001", option: "A" }),
              }
            : {}),
        }),
      );
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
      expect(await response.json()).toEqual({
        error: method === "GET" ? "Failed to load vote stats" : "Failed to record vote",
      });
      expect(log).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(log.mock.calls[0]?.[0] ?? "{}")) as {
        level?: string;
        component?: string;
      };
      expect(logged.level).toBe("error");
      expect(logged.component).toBe(name === "Kids" ? "api:wyr-kids-vote" : "api:wyr-vote");
      if (name === "Kids") {
        expect(response.headers.get("set-cookie")).toContain("wyr_vid=;");
        expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
      }
    });
  }
}

for (const [name, route] of [
  ["general", general],
  ["Kids", kids],
] as const) {
  for (const [headers, body, expected] of [
    [{ Origin: "https://evil.test", "Content-Type": "application/json" }, "{}", 403],
    [{ Origin: "http://localhost", "Content-Type": "text/plain" }, "{}", 415],
    [{ Origin: "http://localhost", "Content-Type": "application/json" }, "x".repeat(4097), 413],
  ] as const) {
    it(`${name} rejects invalid request before any vote service (${expected})`, async () => {
      const response = await route.POST(
        new NextRequest("http://localhost/api/wyr/vote", { method: "POST", headers, body }),
      );
      expect(response.status).toBe(expected);
      expect(response.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
      if (name === "Kids") {
        expect(response.headers.get("set-cookie")).toContain("wyr_vid=;");
      }
      expect(services.recordVote).not.toHaveBeenCalled();
      expect(services.recordAggregateOnlyVote).not.toHaveBeenCalled();
    });
  }
}

it("GET /api/wyr/vote rejects non-votable questions with no-store and no cookie", async () => {
  services.isVotableQuestion.mockReturnValue(false);
  const response = await general.GET(
    new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-unreviewed"),
  );
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(services.getQuestionVoteStats).not.toHaveBeenCalled();
});

it("GET /api/wyr/vote never mints a persistent cookie for new or invalid-cookie visitors", async () => {
  services.getQuestionVoteStats.mockResolvedValue(sampleStats);

  // New visitor without cookie
  const fresh = await general.GET(
    new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-000059"),
  );
  expect(fresh.status).toBe(200);
  expect(fresh.headers.get("set-cookie")).toBeNull();
  expect(fresh.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
  expect(services.getQuestionVoteStats).toHaveBeenLastCalledWith("wyr-000059", undefined);

  // Visitor with malformed cookie value
  cookieState.get.mockReturnValue({ value: "not-a-valid-uuid" });
  const malformed = await general.GET(
    new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-000059"),
  );
  expect(malformed.status).toBe(200);
  expect(malformed.headers.get("set-cookie")).toBeNull();
  expect(services.getQuestionVoteStats).toHaveBeenLastCalledWith("wyr-000059", undefined);

  // Returning visitor with valid UUID cookie
  const existingUuid = "12345678-1234-4234-8234-123456789012";
  cookieState.get.mockReturnValue({ value: existingUuid });
  const returning = await general.GET(
    new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-000059"),
  );
  expect(returning.status).toBe(200);
  expect(returning.headers.get("set-cookie")).toBeNull();
  expect(services.getQuestionVoteStats).toHaveBeenLastCalledWith("wyr-000059", existingUuid);

  // Kids question never reads persistent cookie even if one exists
  services.usesAggregateOnlyVoting.mockReturnValue(true);
  cookieState.get.mockClear();
  const kidsRead = await general.GET(
    new NextRequest("http://localhost/api/wyr/vote?questionId=wyr-000001"),
  );
  expect(kidsRead.status).toBe(200);
  expect(kidsRead.headers.get("set-cookie")).toBeNull();
  expect(cookieState.get).not.toHaveBeenCalled();
  expect(services.getQuestionVoteStats).toHaveBeenLastCalledWith("wyr-000001", undefined);
});

it("GET /api/wyr/kids-vote rejects non-votable questions with no-store and legacy cookie cleanup", async () => {
  services.isVotableQuestion.mockReturnValue(false);
  const response = await kids.GET(
    new NextRequest("http://localhost/api/wyr/kids-vote?questionId=wyr-retired"),
  );
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
  expect(response.headers.get("set-cookie")).toContain("wyr_vid=;");
  expect(services.getQuestionVoteStats).not.toHaveBeenCalled();
});

it("POST /api/wyr/vote rejects Kids-collection questions without reading or minting wyr_vid", async () => {
  services.usesAggregateOnlyVoting.mockReturnValue(true);
  const response = await general.POST(
    new NextRequest("http://localhost/api/wyr/vote", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000001", option: "A" }),
    }),
  );
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("private, no-store, no-cache, max-age=0");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(cookieState.get).not.toHaveBeenCalled();
  expect(services.recordVote).not.toHaveBeenCalled();
  const payload = (await response.json()) as { error?: string };
  expect(payload.error).toContain("aggregate-only");
});

it("sets Secure attribute on staging HTTPS origins even when APP_ENV is not production", async () => {
  envState.appOrigin = "https://staging.wyrplay.com";
  envState.appEnv = "staging";
  services.recordVote.mockResolvedValue({ ...sampleStats, hasVoted: true, selectedOption: "A" });
  services.recordAggregateOnlyVote.mockResolvedValue({
    ...sampleStats,
    hasVoted: true,
    selectedOption: "A",
  });

  const generalResponse = await general.POST(
    new NextRequest("https://staging.wyrplay.com/api/wyr/vote", {
      method: "POST",
      headers: { Origin: "https://staging.wyrplay.com", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000059", option: "A" }),
    }),
  );
  expect(generalResponse.status).toBe(200);
  expect(generalResponse.headers.get("set-cookie")).toContain("Secure");

  services.usesAggregateOnlyVoting.mockReturnValue(true);
  const kidsResponse = await kids.POST(
    new NextRequest("https://staging.wyrplay.com/api/wyr/kids-vote", {
      method: "POST",
      headers: { Origin: "https://staging.wyrplay.com", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000001", option: "A" }),
    }),
  );
  expect(kidsResponse.status).toBe(200);
  expect(kidsResponse.headers.get("set-cookie")).toContain("Secure");
});
