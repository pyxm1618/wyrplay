import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
const services = vi.hoisted(() => {
  class MockVoteStatsReadAfterWriteError extends Error {
    readonly questionId: string;
    readonly option: "A" | "B";
    constructor(questionId: string, option: "A" | "B", cause: unknown) {
      super("Vote was recorded, but updated statistics could not be read", { cause });
      this.name = "VoteStatsReadAfterWriteError";
      this.questionId = questionId;
      this.option = option;
    }
  }
  return {
    isValidQuestion: vi.fn(() => true),
    isVotableQuestion: vi.fn(() => true),
    getQuestionVoteStats: vi.fn(),
    recordVote: vi.fn(),
    recordAggregateOnlyVote: vi.fn(),
    usesAggregateOnlyVoting: vi.fn(() => false),
    VoteStatsReadAfterWriteError: MockVoteStatsReadAfterWriteError,
  };
});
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

it("handles write-succeeded / stats-read-failed with 503 voteRecorded=true and preserves voter cookie on general route", async () => {
  const submissionId = "11111111-1111-4111-8111-111111111111";
  const dbCause = Object.assign(
    new Error(
      "Failed query: select count(*) from wyr_votes params: SYNTHETIC_VOTER_ID_A204, aggregate:SYNTHETIC_KIDS_TOK_A204",
    ),
    { name: "DrizzleQueryError", code: "57P01" },
  );

  const errorSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    services.recordVote.mockRejectedValueOnce(
      new services.VoteStatsReadAfterWriteError("wyr-000059", "B", dbCause),
    );
    const generalResponse = await general.POST(
      new NextRequest("http://localhost/api/wyr/vote", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "wyr-000059", option: "B", submissionId }),
      }),
    );
    expect(generalResponse.status).toBe(503);
    expect(generalResponse.headers.get("set-cookie")).toContain("wyr_vid=");
    const generalPayload = (await generalResponse.json()) as {
      voteRecorded?: boolean;
      code?: string;
      selectedOption?: string;
    };
    expect(generalPayload.voteRecorded).toBe(true);
    expect(generalPayload.code).toBe("vote_recorded_stats_unavailable");
    expect(generalPayload.selectedOption).toBe("B");

    services.usesAggregateOnlyVoting.mockReturnValue(true);
    services.recordAggregateOnlyVote.mockRejectedValueOnce(
      new services.VoteStatsReadAfterWriteError("wyr-000001", "A", dbCause),
    );
    const kidsResponse = await kids.POST(
      new NextRequest("http://localhost/api/wyr/kids-vote", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "wyr-000001", option: "A", submissionId }),
      }),
    );
    expect(kidsResponse.status).toBe(503);
    const kidsPayload = (await kidsResponse.json()) as {
      voteRecorded?: boolean;
      code?: string;
      selectedOption?: string;
    };
    expect(kidsPayload.voteRecorded).toBe(true);
    expect(kidsPayload.code).toBe("vote_recorded_stats_unavailable");
    expect(kidsPayload.selectedOption).toBe("A");

    // Verify synthetic DB error params never enter emitted log output (A2-04)
    const loggedText = errorSpy.mock.calls.flat().join("\n");
    expect(loggedText).toContain("vote_stats_after_write_failed");
    expect(loggedText).toContain("kids_vote_stats_after_write_failed");
    expect(loggedText).toContain("DrizzleQueryError");
    expect(loggedText).toContain("57P01");
    expect(loggedText).not.toContain("SYNTHETIC_VOTER_ID_A204");
    expect(loggedText).not.toContain("SYNTHETIC_KIDS_TOK_A204");
    expect(loggedText).not.toContain("Failed query");
  } finally {
    errorSpy.mockRestore();
  }
});

it("derives deterministic initial voterId for first-time general POST retries with the same submissionId and rejects malformed submissionId", async () => {
  const submissionId = "22222222-2222-4222-8222-222222222222";
  services.recordVote.mockResolvedValue({ ...sampleStats, hasVoted: true, selectedOption: "A" });

  const first = await general.POST(
    new NextRequest("http://localhost/api/wyr/vote", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000059", option: "A", submissionId }),
    }),
  );
  const second = await general.POST(
    new NextRequest("http://localhost/api/wyr/vote", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000059", option: "A", submissionId }),
    }),
  );
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  const firstVoterId = services.recordVote.mock.calls[0]?.[0]?.anonymousVoterId;
  const secondVoterId = services.recordVote.mock.calls[1]?.[0]?.anonymousVoterId;
  expect(firstVoterId).toBe(secondVoterId);
  expect(firstVoterId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );

  const badGeneral = await general.POST(
    new NextRequest("http://localhost/api/wyr/vote", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000059", option: "A", submissionId: "not-a-uuid" }),
    }),
  );
  expect(badGeneral.status).toBe(400);

  services.usesAggregateOnlyVoting.mockReturnValue(true);
  const badKids = await kids.POST(
    new NextRequest("http://localhost/api/wyr/kids-vote", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "wyr-000001", option: "A", submissionId: "not-a-uuid" }),
    }),
  );
  expect(badKids.status).toBe(400);
});

it("redacts synthetic sensitive query parameters from raw DB error logs on both vote endpoints", async () => {
  const sensitiveError = Object.assign(
    new Error(
      'Failed query: insert into "wyr_votes" params: SYNTHETIC_LEAK_VOTER_98765, aggregate:SYNTHETIC_LEAK_KIDS_54321',
    ),
    { name: "DrizzleQueryError", code: "08006" },
  );
  services.recordVote.mockRejectedValueOnce(sensitiveError);
  services.usesAggregateOnlyVoting.mockReturnValue(true);
  services.recordAggregateOnlyVote.mockRejectedValueOnce(sensitiveError);

  const errorSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    services.usesAggregateOnlyVoting.mockReturnValueOnce(false);
    const generalRes = await general.POST(
      new NextRequest("http://localhost/api/wyr/vote", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "wyr-000059", option: "A" }),
      }),
    );
    expect(generalRes.status).toBe(500);

    const kidsRes = await kids.POST(
      new NextRequest("http://localhost/api/wyr/kids-vote", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "wyr-000001", option: "A" }),
      }),
    );
    expect(kidsRes.status).toBe(500);

    const output = errorSpy.mock.calls.flat().join("\n");
    expect(output).toContain("DrizzleQueryError");
    expect(output).toContain("08006");
    expect(output).not.toContain("SYNTHETIC_LEAK_VOTER_98765");
    expect(output).not.toContain("SYNTHETIC_LEAK_KIDS_54321");
    expect(output).not.toContain("Failed query");
  } finally {
    errorSpy.mockRestore();
  }
});
