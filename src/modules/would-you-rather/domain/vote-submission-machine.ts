export type VoteOption = "A" | "B";

export type VoteSubmissionState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "in_flight";
      readonly questionId: string;
      readonly option: VoteOption;
      readonly submissionId: string;
      readonly requestId: number;
      /**
       * True when an earlier attempt for this exact logical submission ended in an
       * uncertain state (network failure, 5xx, or unreadable response). A subsequent
       * 4xx/429 rejection only proves the retry itself did not write—never that the
       * earlier uncertain attempt failed to write.
       */
      readonly priorAttemptUncertain: boolean;
    }
  | {
      readonly phase: "uncertain";
      readonly questionId: string;
      readonly option: VoteOption;
      readonly submissionId: string;
      readonly message: string;
    }
  | {
      readonly phase: "not_submitted";
      readonly questionId: string;
      readonly option: VoteOption;
      readonly message: string;
    }
  | {
      readonly phase: "recorded_stats_unavailable";
      readonly questionId: string;
      readonly option: VoteOption;
      readonly message: string;
    }
  | {
      readonly phase: "committed";
      readonly questionId: string;
      readonly option: VoteOption;
    };

export type VoteRequestOutcome =
  | { readonly kind: "committed" }
  | {
      readonly kind: "recorded_stats_unavailable";
      readonly selectedOption: VoteOption;
      readonly message: string;
    }
  | { readonly kind: "http_4xx"; readonly message: string }
  | { readonly kind: "uncertain"; readonly message: string };

export const INITIAL_VOTE_SUBMISSION_STATE: VoteSubmissionState = { phase: "idle" };

/** Returns the logical submission state scoped to the active question, resetting on switch. */
export function scopeSubmissionToQuestion(
  state: VoteSubmissionState,
  questionId: string | undefined,
): VoteSubmissionState {
  if (!questionId || state.phase === "idle") return INITIAL_VOTE_SUBMISSION_STATE;
  return state.questionId === questionId ? state : INITIAL_VOTE_SUBMISSION_STATE;
}

export interface BeginVoteSubmissionInput {
  readonly questionId: string;
  readonly option: VoteOption;
  readonly requestId: number;
  readonly aggregateOnly: boolean;
  readonly hasConfirmedVote: boolean;
  readonly createSubmissionId: () => string;
}

export type BeginVoteSubmissionResult =
  | {
      readonly accepted: true;
      readonly nextState: Extract<VoteSubmissionState, { readonly phase: "in_flight" }>;
      readonly submissionId: string;
    }
  | {
      readonly accepted: false;
      readonly nextState: VoteSubmissionState;
    };

/**
 * Transitions the logical vote submission state when the user initiates or retries a vote.
 *
 * Guarantees:
 * - Never permits concurrent overlapping submissions for the same question.
 * - Blocks switching to the other option while ANY logical submission (Kids or general)
 *   is in the `uncertain` phase, preventing a second voterId or duplicate vote from being
 *   minted before the unresolved submission safely settles.
 * - Preserves the original `submissionId` and marks `priorAttemptUncertain: true` whenever
 *   retrying an `uncertain` submission.
 * - Allows switching or fresh retry after a confirmed `not_submitted` (first-attempt 4xx)
 *   rejection, and allows normal A/B switching on general questions once confirmed.
 */
export function beginVoteSubmission(
  current: VoteSubmissionState,
  input: BeginVoteSubmissionInput,
): BeginVoteSubmissionResult {
  const scoped = scopeSubmissionToQuestion(current, input.questionId);

  if (scoped.phase === "in_flight") {
    return { accepted: false, nextState: scoped };
  }

  if (
    input.aggregateOnly &&
    (input.hasConfirmedVote ||
      scoped.phase === "recorded_stats_unavailable" ||
      scoped.phase === "committed")
  ) {
    return { accepted: false, nextState: scoped };
  }

  if (scoped.phase === "uncertain") {
    // Must settle the unresolved logical submission first before allowing option switching.
    if (scoped.option !== input.option) {
      return { accepted: false, nextState: scoped };
    }
    const nextState: Extract<VoteSubmissionState, { readonly phase: "in_flight" }> = {
      phase: "in_flight",
      questionId: input.questionId,
      option: scoped.option,
      submissionId: scoped.submissionId,
      requestId: input.requestId,
      priorAttemptUncertain: true,
    };
    return { accepted: true, nextState, submissionId: scoped.submissionId };
  }

  const submissionId = input.createSubmissionId();
  const nextState: Extract<VoteSubmissionState, { readonly phase: "in_flight" }> = {
    phase: "in_flight",
    questionId: input.questionId,
    option: input.option,
    submissionId,
    requestId: input.requestId,
    priorAttemptUncertain: false,
  };
  return { accepted: true, nextState, submissionId };
}

/**
 * Applies a single HTTP/network attempt outcome to the logical submission state.
 *
 * Guarantees:
 * - Strictly ignores stale responses whose `requestId` does not match the active in-flight request.
 * - Never downgrades an already-uncertain logical submission (`priorAttemptUncertain === true`)
 *   to `not_submitted` or discards its `submissionId` when a retry gets 429/4xx.
 */
export function resolveVoteSubmission(
  current: VoteSubmissionState,
  requestId: number,
  outcome: VoteRequestOutcome,
): { readonly applied: boolean; readonly nextState: VoteSubmissionState } {
  if (current.phase !== "in_flight" || current.requestId !== requestId) {
    return { applied: false, nextState: current };
  }

  if (outcome.kind === "committed") {
    return {
      applied: true,
      nextState: {
        phase: "committed",
        questionId: current.questionId,
        option: current.option,
      },
    };
  }

  if (outcome.kind === "recorded_stats_unavailable") {
    return {
      applied: true,
      nextState: {
        phase: "recorded_stats_unavailable",
        questionId: current.questionId,
        option: outcome.selectedOption,
        message: outcome.message,
      },
    };
  }

  if (outcome.kind === "http_4xx") {
    if (current.priorAttemptUncertain) {
      // A retry rejected with 429/4xx does not prove the earlier uncertain attempt did not write.
      return {
        applied: true,
        nextState: {
          phase: "uncertain",
          questionId: current.questionId,
          option: current.option,
          submissionId: current.submissionId,
          message: outcome.message,
        },
      };
    }
    return {
      applied: true,
      nextState: {
        phase: "not_submitted",
        questionId: current.questionId,
        option: current.option,
        message: outcome.message,
      },
    };
  }

  return {
    applied: true,
    nextState: {
      phase: "uncertain",
      questionId: current.questionId,
      option: current.option,
      submissionId: current.submissionId,
      message: outcome.message,
    },
  };
}
