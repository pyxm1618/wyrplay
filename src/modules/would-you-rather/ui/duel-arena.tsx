"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isKidsCollectionQuestion } from "../domain/filter-questions";
import { parseVoteStats } from "../domain/finder";
import type { Question, VoteStats } from "../types";
import { Arrow, ChoiceFrame, HomeArt } from "./home-art";
import { PlayHeading, OptionPanels } from "./play/art";
import { KidsChoicePanels } from "./kids/art";
import { getQuestionVisual } from "../data/question-visuals";

type FailedVoteAction =
  | { readonly type: "read" }
  | {
      readonly type: "vote";
      readonly option: "A" | "B";
      readonly state: "not_submitted" | "uncertain";
    };

interface PendingSubmission {
  readonly questionId: string;
  readonly option: "A" | "B";
  readonly submissionId: string;
}

function createTransientSubmissionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function formatRateLimitMessage(response: Response): string {
  const retryAfterRaw = response.headers.get("Retry-After");
  const retryAfterSeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : Number.NaN;
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return `Too many votes too quickly. Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"} and try again.`;
  }
  return "Too many votes too quickly. Please wait a moment and try again.";
}

function isNetworkFailureMessage(message: string): boolean {
  return /failed to fetch|networkerror|network request failed|load failed/i.test(message);
}

export interface DuelArenaProps {
  readonly appearance?: "default" | "illustrated-play" | "illustrated-home" | "illustrated-kids";
  readonly headingAs?: "h1" | "h2";
  readonly keyboardEnabled?: boolean;
  readonly question: Question | undefined;
  readonly nextQuestionId?: string | undefined;
  readonly currentIndex: number;
  readonly totalQuestions: number;
  readonly categoryBadge?: string;
  readonly hasActiveFilters?: boolean;
  readonly onNext: () => void;
  readonly onRandom: () => void;
  readonly presenterButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onOpenPresenter?: (() => void) | undefined;
}

export function DuelArena({
  appearance = "default",
  headingAs = "h1",
  keyboardEnabled = true,
  question,
  nextQuestionId,
  currentIndex,
  totalQuestions,
  categoryBadge = "Live Dilemma Arena",
  hasActiveFilters = false,
  onNext,
  onRandom,
  onOpenPresenter,
  presenterButtonRef,
}: DuelArenaProps) {
  const [voteStats, setVoteStats] = useState<VoteStats | null>(null);
  const [loadedQuestionId, setLoadedQuestionId] = useState<string | null>(null);
  const [submittingQuestionId, setSubmittingQuestionId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorQuestionId, setErrorQuestionId] = useState<string | null>(null);
  const [failedAction, setFailedAction] = useState<FailedVoteAction | null>(null);
  const [recordedWithoutStats, setRecordedWithoutStats] = useState<{
    readonly questionId: string;
    readonly option: "A" | "B";
  } | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);
  const activeRequestIdRef = useRef(0);
  const pendingSubmissionRef = useRef<PendingSubmission | null>(null);
  const recordedWithoutStatsRef = useRef<{
    readonly questionId: string;
    readonly option: "A" | "B";
  } | null>(null);
  const arenaRef = useRef<HTMLElement | null>(null);

  // 单张轻量预取下一题优化插画（动态对齐当前已渲染插画的真实尺寸参数，防止不同 DPR/viewport 导致缓存未命中与重复下载）
  useEffect(() => {
    if (!nextQuestionId || typeof window === "undefined") return;
    const nextVisual = getQuestionVisual(nextQuestionId);
    if (!nextVisual) return;

    let targetWidth = 640;
    const currentImg = document.querySelector(".question-visual-img") as HTMLImageElement | null;
    if (currentImg?.currentSrc) {
      const match = currentImg.currentSrc.match(/[?&]w=(\d+)/);
      if (match?.[1]) {
        targetWidth = Number.parseInt(match[1], 10);
      }
    }

    const nextOptimizedUrl = `/_next/image?url=${encodeURIComponent(nextVisual.src)}&w=${targetWidth}&q=75`;
    if (document.querySelector(`link[rel="prefetch"][href="${nextOptimizedUrl}"]`)) return;

    const link = document.createElement("link");
    link.rel = "prefetch";
    link.as = "image";
    link.href = nextOptimizedUrl;
    document.head.appendChild(link);
    return () => link.remove();
  }, [nextQuestionId]);
  const voteReadControllerRef = useRef<AbortController | null>(null);

  const currentQuestionId = question?.id;
  const isSubmitting = submittingQuestionId !== null && submittingQuestionId === currentQuestionId;
  const aggregateOnly =
    appearance === "illustrated-kids" || Boolean(question && isKidsCollectionQuestion(question));
  const voteEndpoint = aggregateOnly ? "/api/wyr/kids-vote" : "/api/wyr/vote";
  useEffect(() => {
    // Switching questions discards any transient in-memory submission token.
    if (pendingSubmissionRef.current?.questionId !== currentQuestionId) {
      pendingSubmissionRef.current = null;
    }
    if (recordedWithoutStatsRef.current?.questionId !== currentQuestionId) {
      recordedWithoutStatsRef.current = null;
    }
  }, [currentQuestionId]);

  // 1. 读取当前题目的投票状态 (标准异步 fetch，带 AbortController 与 ignore 清理函数)
  useEffect(() => {
    if (!currentQuestionId) return;

    let ignore = false;
    const voteRevision = ++activeRequestIdRef.current;
    const controller = new AbortController();
    voteReadControllerRef.current = controller;

    fetch(`${voteEndpoint}?questionId=${encodeURIComponent(currentQuestionId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => {
        if (res.status === 429) {
          throw new Error(formatRateLimitMessage(res));
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: Failed to fetch vote statistics`);
        }
        return res.json() as Promise<unknown>;
      })
      .then((data) => {
        if (!ignore && voteRevision === activeRequestIdRef.current) {
          const parsed = parseVoteStats(data);
          // Do not let an anonymous aggregate GET erase an unresolved uncertain submission
          // or forget a confirmed vote whose stats read had failed.
          const confirmedOption =
            recordedWithoutStatsRef.current?.questionId === currentQuestionId
              ? recordedWithoutStatsRef.current.option
              : null;
          setVoteStats(
            confirmedOption && !parsed.hasVoted
              ? { ...parsed, hasVoted: true, selectedOption: confirmedOption }
              : parsed,
          );
          setLoadedQuestionId(currentQuestionId);
          setSubmittingQuestionId(null);
          if (pendingSubmissionRef.current?.questionId !== currentQuestionId) {
            setErrorMessage(null);
            setErrorQuestionId(null);
            setFailedAction(null);
            if (confirmedOption) {
              recordedWithoutStatsRef.current = null;
              setRecordedWithoutStats(null);
            }
          }
        }
      })
      .catch((err: unknown) => {
        if (
          !ignore &&
          voteRevision === activeRequestIdRef.current &&
          (err as { name?: string })?.name !== "AbortError"
        ) {
          setSubmittingQuestionId(null);
          setErrorQuestionId(currentQuestionId);
          setFailedAction({ type: "read" });
          const rawMessage = err instanceof Error ? err.message : "";
          setErrorMessage(
            rawMessage.startsWith("Too many votes")
              ? rawMessage
              : "Voting is unavailable. You can still browse questions or try again.",
          );
        }
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [currentQuestionId, refreshCount, voteEndpoint]);

  // 2. 提交投票或改选 (鼠标与键盘走完全一致的逻辑；支持单次提交级幂等恢复)
  const handleVote = useCallback(
    async (option: "A" | "B") => {
      const confirmedRecordedForCurrent = recordedWithoutStats?.questionId === currentQuestionId;
      const aggregateVoteAlreadySubmitted =
        aggregateOnly &&
        ((loadedQuestionId === currentQuestionId && Boolean(voteStats?.hasVoted)) ||
          confirmedRecordedForCurrent);
      const pendingForCurrent =
        pendingSubmissionRef.current?.questionId === currentQuestionId
          ? pendingSubmissionRef.current
          : null;
      // While an aggregate submission outcome is uncertain, only allow idempotent retry of that
      // exact submission rather than submitting a second vote for the other option.
      if (aggregateOnly && pendingForCurrent && pendingForCurrent.option !== option) return;
      if (!currentQuestionId || isSubmitting || aggregateVoteAlreadySubmitted) return;

      // Reuse the transient per-submission token only when retrying the exact uncertain submission.
      const submissionId =
        pendingForCurrent && pendingForCurrent.option === option
          ? pendingForCurrent.submissionId
          : createTransientSubmissionId();
      pendingSubmissionRef.current = {
        questionId: currentQuestionId,
        option,
        submissionId,
      };

      // A pending first read can set a different anonymous cookie after a quick vote.
      voteReadControllerRef.current?.abort();
      setSubmittingQuestionId(currentQuestionId);
      setErrorMessage(null);
      setFailedAction(null);
      const requestId = ++activeRequestIdRef.current;

      let res: Response;
      try {
        res = await fetch(voteEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ questionId: currentQuestionId, option, submissionId }),
        });
      } catch (err: unknown) {
        if (requestId === activeRequestIdRef.current) {
          setSubmittingQuestionId(null);
          setErrorQuestionId(currentQuestionId);
          setFailedAction({ type: "vote", option, state: "uncertain" });
          const rawMsg = err instanceof Error ? err.message : "";
          setErrorMessage(
            !rawMsg || isNetworkFailureMessage(rawMsg)
              ? "Could not confirm whether your vote was saved. Retry safely to confirm without double-counting."
              : rawMsg,
          );
        }
        return;
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: unknown;
          code?: unknown;
          voteRecorded?: unknown;
          selectedOption?: unknown;
        };

        // Server explicitly confirmed the write succeeded, but reading updated stats failed.
        if (errData.voteRecorded === true) {
          if (requestId === activeRequestIdRef.current) {
            pendingSubmissionRef.current = null;
            const committedOption =
              errData.selectedOption === "A" || errData.selectedOption === "B"
                ? errData.selectedOption
                : option;
            const committed = {
              questionId: currentQuestionId,
              option: committedOption,
            };
            recordedWithoutStatsRef.current = committed;
            setRecordedWithoutStats(committed);
            setSubmittingQuestionId(null);
            setErrorQuestionId(currentQuestionId);
            setFailedAction({ type: "read" });
            setErrorMessage(
              typeof errData.error === "string" && errData.error.trim().length > 0
                ? errData.error
                : "Your vote was recorded, but updated results are temporarily unavailable. Refresh to check.",
            );
          }
          return;
        }

        let message: string;
        if (res.status === 429) {
          message = formatRateLimitMessage(res);
        } else {
          message =
            typeof errData.error === "string" && errData.error.trim().length > 0
              ? errData.error
              : `HTTP ${res.status}: Could not record vote`;
        }

        // 4xx indicates the server rejected the request before recording a vote (confirmed not submitted).
        // 5xx indicates an uncertain outcome (the write may have succeeded before the error).
        const isDefiniteNotSubmitted = res.status >= 400 && res.status < 500;
        if (isDefiniteNotSubmitted) {
          pendingSubmissionRef.current = null;
        }

        if (requestId === activeRequestIdRef.current) {
          setSubmittingQuestionId(null);
          setErrorQuestionId(currentQuestionId);
          setFailedAction({
            type: "vote",
            option,
            state: isDefiniteNotSubmitted ? "not_submitted" : "uncertain",
          });
          setErrorMessage(message);
        }
        return;
      }

      try {
        const data: unknown = await res.json();
        const parsed = parseVoteStats(data);
        if (requestId === activeRequestIdRef.current) {
          pendingSubmissionRef.current = null;
          recordedWithoutStatsRef.current = null;
          setRecordedWithoutStats(null);
          setVoteStats(parsed);
          setLoadedQuestionId(currentQuestionId);
          setSubmittingQuestionId(null);
          setErrorMessage(null);
          setErrorQuestionId(null);
          setFailedAction(null);
        }
      } catch {
        if (requestId === activeRequestIdRef.current) {
          setSubmittingQuestionId(null);
          setErrorQuestionId(currentQuestionId);
          setFailedAction({ type: "vote", option, state: "uncertain" });
          setErrorMessage(
            "Could not confirm whether your vote was saved. Retry safely to confirm without double-counting.",
          );
        }
      }
    },
    [
      aggregateOnly,
      currentQuestionId,
      isSubmitting,
      loadedQuestionId,
      recordedWithoutStats,
      voteEndpoint,
      voteStats,
    ],
  );

  // 3. 键盘快捷键监听 (A / B / 左右箭头选择与改选)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!keyboardEnabled) return;
      const target = e.target as HTMLElement | null;
      if (appearance === "illustrated-kids") {
        if (
          !document.getElementById("play")?.contains(target) ||
          target?.closest("a,summary") ||
          (target?.closest("button") && !target.closest(".kids-choice"))
        )
          return;
      } else if (!arenaRef.current?.contains(target)) {
        return;
      }
      if (document.querySelector(".presenter-page")) return;
      const openDialogs = document.querySelectorAll("dialog[open]");
      if (openDialogs.length > 0) {
        const ownDialog = (arenaRef.current ?? document.getElementById("play"))?.closest(
          "dialog[open]",
        );
        if (Array.from(openDialogs).some((dialog) => dialog !== ownDialog)) {
          return;
        }
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }

      // 不拦截带修饰键的浏览器快捷键
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "a" || e.key === "A" || e.key === "ArrowLeft") {
        e.preventDefault();
        void handleVote("A");
      } else if (e.key === "b" || e.key === "B" || e.key === "ArrowRight") {
        e.preventDefault();
        void handleVote("B");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleVote, keyboardEnabled, appearance]);

  if (!question) {
    if (appearance === "illustrated-kids")
      return (
        <p className="kids-empty" role="status">
          No kids questions match this age. Try another age group.
        </p>
      );
    return (
      <section id="play" className="mx-auto w-full max-w-5xl px-4 py-16 text-center sm:px-6">
        <div className="rounded-2xl border border-dashed border-border bg-surface p-12">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <svg className="size-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <p className="text-lg font-semibold text-foreground">
            {hasActiveFilters
              ? "No dilemma matches your active filters"
              : "Dilemmas are Currently Under Editorial Review"}
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            {hasActiveFilters
              ? "Try adjusting your search keywords or resetting category filters below."
              : "Our editorial process is reviewing dilemmas for verified age ratings and suitability. The interactive arena will open once dilemmas are approved."}
          </p>
        </div>
      </section>
    );
  }

  const currentStats = loadedQuestionId === currentQuestionId ? voteStats : null;
  const currentErrorMessage = errorQuestionId === currentQuestionId ? errorMessage : null;
  const currentFailedAction = errorQuestionId === currentQuestionId ? failedAction : null;
  const confirmedOption =
    recordedWithoutStats && recordedWithoutStats.questionId === currentQuestionId
      ? recordedWithoutStats.option
      : null;
  const hasVoted = Boolean(currentStats?.hasVoted) || confirmedOption !== null;
  const userPick = currentStats?.selectedOption ?? confirmedOption ?? null;
  const isStatsAfterWriteReadError =
    confirmedOption !== null && currentFailedAction?.type === "read";
  const isUncertainSubmission =
    currentFailedAction?.type === "vote" && currentFailedAction.state === "uncertain";
  const retryButtonLabel = isStatsAfterWriteReadError ? "Refresh results" : "Retry";

  const handleRetry = () => {
    if (currentFailedAction?.type === "vote") {
      // Both confirmed not_submitted and uncertain outcomes retry through handleVote:
      // uncertain submissions reuse the transient per-submission idempotency UUID so
      // the server never double-counts if the initial write already succeeded.
      void handleVote(currentFailedAction.option);
      return;
    }
    setErrorMessage(null);
    setErrorQuestionId(null);
    setFailedAction(null);
    setRefreshCount((count) => count + 1);
  };

  if (appearance === "illustrated-kids")
    return (
      <div className="kids-vote-arena">
        <KidsChoicePanels
          questionId={question.id}
          a={question.optionA}
          b={question.optionB}
          selected={userPick}
          busy={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
          onChoose={(option) => void handleVote(option)}
        />
        <p role="status" className="kids-example-status">
          {isSubmitting
            ? "Recording your choice…"
            : hasVoted && currentStats
              ? `Thanks for voting! A: ${currentStats.percentageA}% · ${currentStats.votesA} votes | B: ${currentStats.percentageB}% · ${currentStats.votesB} votes. Only totals are saved, not your identity.`
              : "Choose A or B to add to the totals. No personal voting history is saved."}
        </p>
        {currentErrorMessage && (
          <p className="kids-vote-error" role="alert">
            {currentErrorMessage}{" "}
            <button type="button" onClick={handleRetry}>
              {retryButtonLabel}
            </button>
          </p>
        )}
      </div>
    );

  if (appearance === "illustrated-home") {
    const percentageA = currentStats?.percentageA;
    const percentageB = currentStats?.percentageB;
    const totalVotes = currentStats?.total;

    return (
      <section
        ref={arenaRef}
        id="play"
        tabIndex={-1}
        className="home-hero-arena"
        aria-labelledby="hero-question"
      >
        <h2 id="hero-question" className="sr-only">
          {question.question}
        </h2>
        <div className="choice-grid">
          <button
            type="button"
            className="choice-card dog-card"
            aria-label={`Choose: ${question.optionA}`}
            aria-pressed={userPick === "A"}
            disabled={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
            onClick={() => void handleVote("A")}
          >
            <ChoiceFrame variant="dog" />
            <HomeArt
              src="hero/hero-dog"
              width={147}
              height={93}
              sizes="147px"
              className="pet-art dog-art"
            />
            <span>{question.optionA}</span>
          </button>
          <span className="or-badge" aria-hidden="true">
            OR
          </span>
          <button
            type="button"
            className="choice-card cat-card"
            aria-label={`Choose: ${question.optionB}`}
            aria-pressed={userPick === "B"}
            disabled={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
            onClick={() => void handleVote("B")}
          >
            <ChoiceFrame variant="cat" />
            <HomeArt
              src="hero/hero-cat"
              width={129}
              height={93}
              sizes="129px"
              className="pet-art cat-art"
            />
            <span>{question.optionB}</span>
          </button>
        </div>

        <div className="vote-summary" aria-live="polite">
          <strong className="dog-percent">
            {percentageA === undefined ? "—" : `${percentageA}%`}
          </strong>
          <div className="vote-middle">
            <div
              className="vote-bar"
              role="img"
              aria-label={
                percentageA === undefined || percentageB === undefined
                  ? "Loading community vote results"
                  : `${percentageA}% option A, ${percentageB}% option B`
              }
            >
              {percentageA !== undefined && (
                <span style={{ width: `${Math.max(0, Math.min(100, percentageA))}%` }} />
              )}
            </div>
            <span className="vote-count">
              {isSubmitting
                ? "Recording your choice…"
                : totalVotes === undefined
                  ? "Loading votes…"
                  : `${totalVotes.toLocaleString()} votes`}
            </span>
          </div>
          <strong className="cat-percent">
            {percentageB === undefined ? "—" : `${percentageB}%`}
          </strong>
        </div>

        {currentErrorMessage && (
          <p className="home-vote-error home-vote-error-overlay" role="alert">
            {currentErrorMessage}{" "}
            <button type="button" onClick={handleRetry}>
              {retryButtonLabel}
            </button>
          </p>
        )}

        <button
          type="button"
          className="choice-cta dark-button"
          onClick={() =>
            arenaRef.current?.querySelector<HTMLButtonElement>(".choice-card")?.focus()
          }
        >
          Make Your Choice
          <Arrow />
        </button>
      </section>
    );
  }

  if (appearance === "illustrated-play") {
    const choice = (option: "A" | "B") => (
      <>
        <button
          type="button"
          className={`choose-option choose-${option.toLowerCase()}`}
          disabled={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
          aria-label={`Choose option ${option}`}
          aria-pressed={userPick === option}
          onClick={() => void handleVote(option)}
        >
          {isSubmitting
            ? "Recording…"
            : userPick === option
              ? "Your choice ✓"
              : aggregateOnly && hasVoted
                ? "Vote recorded"
                : "Choose This"}
        </button>
        {hasVoted && currentStats && (
          <p className="play-vote-result" aria-live="polite">
            {option === "A" ? currentStats.percentageA : currentStats.percentageB}% ·{" "}
            {option === "A" ? currentStats.votesA : currentStats.votesB} votes
          </p>
        )}
      </>
    );
    return (
      <section ref={arenaRef} id="play" className="illustrated-arena">
        <PlayHeading question={question.question} as={headingAs} />
        {currentErrorMessage && (
          <p className="play-error" role="alert">
            {currentErrorMessage}{" "}
            <button type="button" onClick={handleRetry}>
              {retryButtonLabel}
            </button>
          </p>
        )}
        <OptionPanels
          questionId={question.id}
          a={question.optionA}
          b={question.optionB}
          childrenA={choice("A")}
          childrenB={choice("B")}
        />
      </section>
    );
  }

  return (
    <section
      ref={arenaRef}
      id="play"
      tabIndex={-1}
      className="relative mx-auto w-full max-w-5xl px-4 py-8 outline-none sm:px-6"
    >
      {/* 头部元数据徽标与全屏展示按钮 */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-semibold text-muted shadow-sm">
          <span className="size-2 rounded-full bg-[#e27d32] animate-pulse" />
          <span>{categoryBadge}</span>
          <span className="text-border">·</span>
          <span>
            #{currentIndex + 1} of {totalQuestions}
          </span>
        </div>

        {onOpenPresenter && (
          <button
            type="button"
            ref={presenterButtonRef}
            onClick={onOpenPresenter}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-semibold text-muted transition hover:border-[#19a4b8]/50 hover:text-foreground hover:shadow-sm"
            title="Fullscreen presentation mode for smartboard, projector or TV"
          >
            <svg
              className="size-3.5 text-[#19a4b8]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
              />
            </svg>
            <span>Presenter Mode</span>
          </button>
        )}
      </div>

      {/* 题干展示区 */}
      <div className="mb-8 text-center sm:mb-12">
        <h2 className="font-serif text-2xl font-bold tracking-tight text-foreground sm:text-4xl md:text-5xl md:leading-tight text-balance">
          {question.question}
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-muted">
          {question.ageGroups.length > 0 && (
            <span className="rounded-md bg-surface-muted px-2 py-0.5">
              Age: {question.ageGroups.join(", ")}
            </span>
          )}
          {question.relationships.length > 0 && (
            <span className="rounded-md bg-surface-muted px-2 py-0.5 capitalize">
              For: {question.relationships.join(", ")}
            </span>
          )}
          {question.occasions.length > 0 && (
            <span className="rounded-md bg-surface-muted px-2 py-0.5 capitalize">
              Scene: {question.occasions[0]?.replace("-", " ")}
            </span>
          )}
          {question.difficulty && (
            <span className="rounded-md bg-surface-muted px-2 py-0.5 capitalize">
              Difficulty: {question.difficulty}
            </span>
          )}
        </div>
      </div>

      {/* 错误反馈提示区 */}
      {currentErrorMessage && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-800 dark:text-red-300"
        >
          <span>{currentErrorMessage}</span>
          <button
            type="button"
            onClick={handleRetry}
            className="font-bold underline underline-offset-2 hover:opacity-80"
          >
            {retryButtonLabel}
          </button>
        </div>
      )}

      {/* 对决栅格：选项 A vs 选项 B */}
      <div className="relative grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-8">
        {/* 中心 VS 徽标 */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 hidden -translate-x-1/2 -translate-y-1/2 items-center justify-center md:flex">
          <div className="flex size-14 items-center justify-center rounded-full border border-border bg-surface font-serif text-xs font-black tracking-widest text-muted shadow-xl">
            VS
          </div>
        </div>

        {/* 选项 A 卡片 */}
        <button
          type="button"
          onClick={() => void handleVote("A")}
          disabled={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
          aria-pressed={userPick === "A"}
          className={`group relative flex min-h-[220px] flex-col justify-between rounded-2xl border p-6 text-left transition-all sm:min-h-[260px] sm:p-8 ${
            userPick === "A"
              ? "border-[#e27d32] bg-[#e27d32]/10 shadow-[0_0_28px_rgba(226,125,50,0.2)] ring-2 ring-[#e27d32]"
              : "border-border bg-surface hover:-translate-y-1 hover:border-[#e27d32]/60 hover:shadow-lg"
          }`}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-black tracking-wider text-[#b45309] uppercase dark:text-[#f59e0b]">
                Option A
              </span>
              <span className="hidden rounded border border-border bg-surface-muted px-1.5 py-0.5 text-[10px] font-mono text-muted group-hover:border-[#e27d32]/40 group-hover:text-foreground sm:inline-block">
                Key: A / ←
              </span>
            </div>

            <p className="my-4 text-xl font-bold text-foreground sm:text-2xl sm:leading-snug">
              {question.optionA}
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {hasVoted && currentStats && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span className="text-[#9c4307] dark:text-[#f59e0b]">
                    {currentStats.percentageA}%
                  </span>
                  <span className="text-muted">{currentStats.votesA.toLocaleString()} votes</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full bg-[#e27d32] transition-all duration-500 ease-out"
                    style={{ width: `${currentStats.percentageA}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">
                {userPick === "A"
                  ? "✓ Your Choice"
                  : aggregateOnly && hasVoted
                    ? "Vote recorded"
                    : hasVoted
                      ? "Click to switch to A"
                      : isSubmitting
                        ? "Recording vote..."
                        : "Click to choose A"}
              </span>
              <div
                className={`size-5 rounded-full border-2 transition-all ${
                  userPick === "A"
                    ? "border-[#e27d32] bg-[#e27d32]"
                    : "border-border group-hover:border-[#e27d32]"
                }`}
              />
            </div>
          </div>
        </button>

        {/* 选项 B 卡片 */}
        <button
          type="button"
          onClick={() => void handleVote("B")}
          disabled={isSubmitting || (aggregateOnly && (hasVoted || isUncertainSubmission))}
          aria-pressed={userPick === "B"}
          className={`group relative flex min-h-[220px] flex-col justify-between rounded-2xl border p-6 text-left transition-all sm:min-h-[260px] sm:p-8 ${
            userPick === "B"
              ? "border-[#19a4b8] bg-[#19a4b8]/10 shadow-[0_0_28px_rgba(25,164,184,0.2)] ring-2 ring-[#19a4b8]"
              : "border-border bg-surface hover:-translate-y-1 hover:border-[#19a4b8]/60 hover:shadow-lg"
          }`}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-black tracking-wider text-[#0e7490] uppercase dark:text-[#22d3ee]">
                Option B
              </span>
              <span className="hidden rounded border border-border bg-surface-muted px-1.5 py-0.5 text-[10px] font-mono text-muted group-hover:border-[#19a4b8]/40 group-hover:text-foreground sm:inline-block">
                Key: B / →
              </span>
            </div>

            <p className="my-4 text-xl font-bold text-foreground sm:text-2xl sm:leading-snug">
              {question.optionB}
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {hasVoted && currentStats && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span className="text-[#0e6d7c] dark:text-[#22d3ee]">
                    {currentStats.percentageB}%
                  </span>
                  <span className="text-muted">{currentStats.votesB.toLocaleString()} votes</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full bg-[#19a4b8] transition-all duration-500 ease-out"
                    style={{ width: `${currentStats.percentageB}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">
                {userPick === "B"
                  ? "✓ Your Choice"
                  : aggregateOnly && hasVoted
                    ? "Vote recorded"
                    : hasVoted
                      ? "Click to switch to B"
                      : isSubmitting
                        ? "Recording vote..."
                        : "Click to choose B"}
              </span>
              <div
                className={`size-5 rounded-full border-2 transition-all ${
                  userPick === "B"
                    ? "border-[#19a4b8] bg-[#19a4b8]"
                    : "border-border group-hover:border-[#19a4b8]"
                }`}
              />
            </div>
          </div>
        </button>
      </div>

      {/* 底部反馈与切题按钮组 */}
      <div className="mt-8 flex flex-col items-center justify-center gap-4 text-center sm:mt-10">
        <div aria-live="polite">
          {hasVoted && currentStats ? (
            <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
              <p className="text-sm font-medium text-foreground">
                You chose{" "}
                <span className="font-bold underline decoration-[#e27d32] underline-offset-4">
                  {userPick === "A" ? question.optionA : question.optionB}
                </span>
                . Total of {currentStats.total.toLocaleString()} votes received on wyrplay.com.
                {aggregateOnly
                  ? " This Kids vote is counted without retaining a reusable voter identifier."
                  : " Click the other option to change your choice anytime!"}
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted">
              Tap Option A or B above to submit your stance and view community results.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-2 rounded-full bg-foreground px-6 py-2.5 text-sm font-bold text-background shadow-md transition hover:opacity-90 active:scale-95"
          >
            <span>Next Question</span>
            <svg className="size-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
                d="M14 5l7 7m0 0l-7 7m7-7H3"
              />
            </svg>
          </button>

          <button
            type="button"
            onClick={onRandom}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-muted transition hover:border-foreground/30 hover:text-foreground"
          >
            <svg className="size-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>Random</span>
          </button>
        </div>
      </div>
    </section>
  );
}
