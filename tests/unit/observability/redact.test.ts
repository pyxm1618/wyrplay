import { describe, expect, it } from "vitest";

import { redactForLogging, summarizeErrorForLogging } from "@/platform/observability/redact";

describe("redactForLogging", () => {
  it("redacts sensitive keys recursively without mutating input", () => {
    const input = {
      requestId: "req_123",
      email: "person@example.com",
      headers: {
        cookie: "session=secret",
        authorization: "Bearer top-secret",
      },
      nested: [{ token: "magic-token", safe: "visible" }],
    };

    expect(redactForLogging(input)).toEqual({
      requestId: "req_123",
      email: "[REDACTED]",
      headers: {
        cookie: "[REDACTED]",
        authorization: "[REDACTED]",
      },
      nested: [{ token: "[REDACTED]", safe: "visible" }],
    });
    expect(input.email).toBe("person@example.com");
  });

  it("normalizes errors without retaining arbitrary secret fields", () => {
    const error = Object.assign(new Error("provider failed"), {
      apiKey: "sk-secret",
      response: { checkoutUrl: "https://provider.example/checkout?secret=value" },
    });

    expect(redactForLogging(error)).toEqual({
      name: "Error",
      message: "provider failed",
    });
  });

  it("handles cycles safely", () => {
    const value: Record<string, unknown> = { safe: "value" };
    value.self = value;

    expect(redactForLogging(value)).toEqual({ safe: "value", self: "[CIRCULAR]" });
  });
});

describe("summarizeErrorForLogging", () => {
  it("strips SQL query text, bind params, and synthetic voter tokens while preserving error type and safe code", () => {
    const pgCause = Object.assign(
      new Error('duplicate key value violates unique constraint "wyr_votes"'),
      { code: "23505" },
    );
    const drizzleLike = Object.assign(
      new Error(
        'Failed query: insert into "wyr_votes" values ($1, $2, $3)\nparams: SYNTHETIC_VOTER_UUID_9999, aggregate:SYNTHETIC_KIDS_TOKEN_42, wyr-000001',
        { cause: pgCause },
      ),
      { name: "DrizzleQueryError" },
    );

    const summary = summarizeErrorForLogging(drizzleLike);
    expect(summary).toEqual({ errorType: "DrizzleQueryError", errorCode: "23505" });
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("SYNTHETIC_VOTER_UUID_9999");
    expect(serialized).not.toContain("SYNTHETIC_KIDS_TOKEN_42");
    expect(serialized).not.toContain("Failed query");
    expect(serialized).not.toContain("wyr_votes");
  });

  it("drops unsafe or free-form error codes and handles non-Error throws", () => {
    const weird = Object.assign(new Error("raw secret message"), {
      name: "Custom Error With Spaces",
      code: "contains secret token value",
    });
    expect(summarizeErrorForLogging(weird)).toEqual({ errorType: "UnknownError" });
    expect(summarizeErrorForLogging("SYNTHETIC_RAW_STRING_SECRET")).toEqual({
      errorType: "UnknownError",
    });
  });
});
