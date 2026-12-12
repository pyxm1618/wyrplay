import { describe, expect, it } from "vitest";
import {
  beginVoteSubmission,
  INITIAL_VOTE_SUBMISSION_STATE,
  resolveVoteSubmission,
  scopeSubmissionToQuestion,
} from "@/modules/would-you-rather/domain/vote-submission-machine";

function makeIdGenerator() {
  let seq = 0;
  return () => {
    seq += 1;
    const hex = String(seq).padStart(12, "0");
    return `11111111-1111-4111-8111-${hex}`;
  };
}

describe("vote submission finite state machine (A2-01-R1 & A2-01-R2)", () => {
  it("A2-01-R1: preserves original submissionId and uncertain state across 500 -> 429 -> network -> 200 recovery", () => {
    const nextId = makeIdGenerator();
    let state = INITIAL_VOTE_SUBMISSION_STATE;

    // Attempt 1: initial click on A -> HTTP 500 (uncertain)
    const t1 = beginVoteSubmission(state, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 1,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t1.accepted).toBe(true);
    if (!t1.accepted) throw new Error("expected accepted");
    const originalSubmissionId = t1.submissionId;
    expect(t1.nextState.priorAttemptUncertain).toBe(false);

    const r1 = resolveVoteSubmission(t1.nextState, 1, {
      kind: "uncertain",
      message: "HTTP 500",
    });
    expect(r1.applied).toBe(true);
    expect(r1.nextState).toEqual({
      phase: "uncertain",
      questionId: "wyr-000001",
      option: "A",
      submissionId: originalSubmissionId,
      message: "HTTP 500",
    });
    state = r1.nextState;

    // Attempt 2: retry on A -> HTTP 429 rate-limited; MUST NOT downgrade to not_submitted or drop submissionId
    const t2 = beginVoteSubmission(state, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 2,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t2.accepted).toBe(true);
    if (!t2.accepted) throw new Error("expected accepted");
    expect(t2.submissionId).toBe(originalSubmissionId);
    expect(t2.nextState.priorAttemptUncertain).toBe(true);

    const r2 = resolveVoteSubmission(t2.nextState, 2, {
      kind: "http_4xx",
      message: "Too many votes too quickly. Please wait 5 seconds and try again.",
    });
    expect(r2.applied).toBe(true);
    expect(r2.nextState).toEqual({
      phase: "uncertain",
      questionId: "wyr-000001",
      option: "A",
      submissionId: originalSubmissionId,
      message: "Too many votes too quickly. Please wait 5 seconds and try again.",
    });
    state = r2.nextState;

    // Switching to B while still uncertain must remain blocked even after the 429
    const switchBlocked = beginVoteSubmission(state, {
      questionId: "wyr-000001",
      option: "B",
      requestId: 3,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(switchBlocked.accepted).toBe(false);

    // Attempt 3: another network error still retains the exact same submissionId
    const t3 = beginVoteSubmission(state, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 3,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t3.accepted).toBe(true);
    if (!t3.accepted) throw new Error("expected accepted");
    expect(t3.submissionId).toBe(originalSubmissionId);
    const r3 = resolveVoteSubmission(t3.nextState, 3, {
      kind: "uncertain",
      message: "Network error",
    });
    state = r3.nextState;
    expect(state.phase).toBe("uncertain");
    if (state.phase === "uncertain") {
      expect(state.submissionId).toBe(originalSubmissionId);
    }

    // Attempt 4: retry succeeds -> settles logical submission to committed (locking Kids immediately)
    const t4 = beginVoteSubmission(state, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 4,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t4.accepted).toBe(true);
    if (!t4.accepted) throw new Error("expected accepted");
    expect(t4.submissionId).toBe(originalSubmissionId);
    const r4 = resolveVoteSubmission(t4.nextState, 4, { kind: "committed" });
    expect(r4.applied).toBe(true);
    expect(r4.nextState).toEqual({
      phase: "committed",
      questionId: "wyr-000001",
      option: "A",
    });

    // Even before React re-renders hasConfirmedVote=true, a rapid second Kids attempt is blocked
    const duplicateKids = beginVoteSubmission(r4.nextState, {
      questionId: "wyr-000001",
      option: "B",
      requestId: 5,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(duplicateKids.accepted).toBe(false);
  });

  it("A2-01-R1: first-attempt definite 4xx rejection transitions to not_submitted and allows switching or fresh retry", () => {
    const nextId = makeIdGenerator();
    const t1 = beginVoteSubmission(INITIAL_VOTE_SUBMISSION_STATE, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 1,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t1.accepted) throw new Error("expected accepted");

    const r1 = resolveVoteSubmission(t1.nextState, 1, {
      kind: "http_4xx",
      message: "Vote rate limit exceeded",
    });
    expect(r1.nextState).toEqual({
      phase: "not_submitted",
      questionId: "wyr-000001",
      option: "A",
      message: "Vote rate limit exceeded",
    });

    // User can legally switch to B and receives a brand-new submissionId
    const t2 = beginVoteSubmission(r1.nextState, {
      questionId: "wyr-000001",
      option: "B",
      requestId: 2,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t2.accepted).toBe(true);
    if (!t2.accepted) throw new Error("expected accepted");
    expect(t2.submissionId).not.toBe(t1.submissionId);
    expect(t2.nextState.priorAttemptUncertain).toBe(false);
  });

  it("A2-01-R2: blocks option switching during an uncertain general-audience vote until settled, then permits A/B switching", () => {
    const nextId = makeIdGenerator();
    const t1 = beginVoteSubmission(INITIAL_VOTE_SUBMISSION_STATE, {
      questionId: "wyr-000059",
      option: "A",
      requestId: 1,
      aggregateOnly: false,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t1.accepted) throw new Error("expected accepted");
    const firstSubmissionId = t1.submissionId;

    // Network loss before receiving Set-Cookie -> uncertain
    const r1 = resolveVoteSubmission(t1.nextState, 1, {
      kind: "uncertain",
      message: "Network failure",
    });
    expect(r1.nextState.phase).toBe("uncertain");

    // Attempting to switch to B before settling must be rejected (prevents minting a 2nd voterId)
    const blockedSwitch = beginVoteSubmission(r1.nextState, {
      questionId: "wyr-000059",
      option: "B",
      requestId: 2,
      aggregateOnly: false,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(blockedSwitch.accepted).toBe(false);

    // Retry A reuses exact same submissionId -> server derives same voterId and settles
    const t2 = beginVoteSubmission(r1.nextState, {
      questionId: "wyr-000059",
      option: "A",
      requestId: 2,
      aggregateOnly: false,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(t2.accepted).toBe(true);
    if (!t2.accepted) throw new Error("expected accepted");
    expect(t2.submissionId).toBe(firstSubmissionId);

    const r2 = resolveVoteSubmission(t2.nextState, 2, { kind: "committed" });
    expect(r2.nextState).toEqual({
      phase: "committed",
      questionId: "wyr-000059",
      option: "A",
    });

    // Once committed, normal general-audience switching A -> B is permitted
    const t3 = beginVoteSubmission(r2.nextState, {
      questionId: "wyr-000059",
      option: "B",
      requestId: 3,
      aggregateOnly: false,
      hasConfirmedVote: true,
      createSubmissionId: nextId,
    });
    expect(t3.accepted).toBe(true);
    if (!t3.accepted) throw new Error("expected accepted");
    expect(t3.nextState.option).toBe("B");
  });

  it("ignores stale responses from superseded requestIds and prevents them from clearing new pending state", () => {
    const nextId = makeIdGenerator();
    const t1 = beginVoteSubmission(INITIAL_VOTE_SUBMISSION_STATE, {
      questionId: "wyr-000059",
      option: "A",
      requestId: 10,
      aggregateOnly: false,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t1.accepted) throw new Error("expected accepted");

    // Simulate question switch and new submission (requestId 11)
    const switched = scopeSubmissionToQuestion(t1.nextState, "wyr-000060");
    expect(switched).toEqual(INITIAL_VOTE_SUBMISSION_STATE);

    const t2 = beginVoteSubmission(switched, {
      questionId: "wyr-000060",
      option: "B",
      requestId: 11,
      aggregateOnly: false,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t2.accepted) throw new Error("expected accepted");

    // Stale 4xx / 500 / 200 from requestId 10 must be completely ignored
    for (const staleOutcome of [
      { kind: "http_4xx" as const, message: "late 429" },
      { kind: "uncertain" as const, message: "late 500" },
      { kind: "committed" as const },
    ]) {
      const ignored = resolveVoteSubmission(t2.nextState, 10, staleOutcome);
      expect(ignored.applied).toBe(false);
      expect(ignored.nextState).toBe(t2.nextState);
    }
  });

  it("handles 503 recorded_stats_unavailable cleanly without permitting a second Kids vote", () => {
    const nextId = makeIdGenerator();
    const t1 = beginVoteSubmission(INITIAL_VOTE_SUBMISSION_STATE, {
      questionId: "wyr-000001",
      option: "A",
      requestId: 1,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t1.accepted) throw new Error("expected accepted");

    const r1 = resolveVoteSubmission(t1.nextState, 1, {
      kind: "recorded_stats_unavailable",
      selectedOption: "A",
      message: "Your vote was recorded, but updated results are temporarily unavailable.",
    });
    expect(r1.nextState.phase).toBe("recorded_stats_unavailable");

    // Any further Kids vote attempt while in recorded_stats_unavailable must be rejected
    const secondAttempt = beginVoteSubmission(r1.nextState, {
      questionId: "wyr-000001",
      option: "B",
      requestId: 2,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(secondAttempt.accepted).toBe(false);
  });

  it("handles mixed 429(initial) -> switch B -> 500 -> 403 -> 429 -> 503(voteRecorded) without losing B submissionId", () => {
    const nextId = makeIdGenerator();

    // 1. Initial 429 on A -> definite not_submitted
    const t1 = beginVoteSubmission(INITIAL_VOTE_SUBMISSION_STATE, {
      questionId: "wyr-000002",
      option: "A",
      requestId: 1,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t1.accepted) throw new Error("expected accepted");
    const r1 = resolveVoteSubmission(t1.nextState, 1, { kind: "http_4xx", message: "429" });
    expect(r1.nextState.phase).toBe("not_submitted");

    // 2. Switch to B -> fresh submissionId, hits 500 (uncertain)
    const t2 = beginVoteSubmission(r1.nextState, {
      questionId: "wyr-000002",
      option: "B",
      requestId: 2,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t2.accepted) throw new Error("expected accepted");
    expect(t2.submissionId).not.toBe(t1.submissionId);
    const subB = t2.submissionId;

    // Concurrent request while in_flight must be rejected
    const concurrent = beginVoteSubmission(t2.nextState, {
      questionId: "wyr-000002",
      option: "A",
      requestId: 3,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    expect(concurrent.accepted).toBe(false);

    const r2 = resolveVoteSubmission(t2.nextState, 2, { kind: "uncertain", message: "500" });
    expect(r2.nextState.phase).toBe("uncertain");

    // 3. Retry B gets 403 -> stays uncertain with exact same subB
    const t3 = beginVoteSubmission(r2.nextState, {
      questionId: "wyr-000002",
      option: "B",
      requestId: 3,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t3.accepted) throw new Error("expected accepted");
    expect(t3.submissionId).toBe(subB);
    const r3 = resolveVoteSubmission(t3.nextState, 3, { kind: "http_4xx", message: "403" });
    expect(r3.nextState).toEqual({
      phase: "uncertain",
      questionId: "wyr-000002",
      option: "B",
      submissionId: subB,
      message: "403",
    });

    // 4. Retry B gets 429 -> still stays uncertain with exact same subB
    const t4 = beginVoteSubmission(r3.nextState, {
      questionId: "wyr-000002",
      option: "B",
      requestId: 4,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t4.accepted) throw new Error("expected accepted");
    expect(t4.submissionId).toBe(subB);
    const r4 = resolveVoteSubmission(t4.nextState, 4, { kind: "http_4xx", message: "429" });
    expect(r4.nextState.phase).toBe("uncertain");

    // 5. Retry B gets 503 voteRecorded: true -> settles write as recorded_stats_unavailable
    const t5 = beginVoteSubmission(r4.nextState, {
      questionId: "wyr-000002",
      option: "B",
      requestId: 5,
      aggregateOnly: true,
      hasConfirmedVote: false,
      createSubmissionId: nextId,
    });
    if (!t5.accepted) throw new Error("expected accepted");
    expect(t5.submissionId).toBe(subB);
    const r5 = resolveVoteSubmission(t5.nextState, 5, {
      kind: "recorded_stats_unavailable",
      selectedOption: "B",
      message: "Your vote was recorded",
    });
    expect(r5.nextState.phase).toBe("recorded_stats_unavailable");
  });
});
