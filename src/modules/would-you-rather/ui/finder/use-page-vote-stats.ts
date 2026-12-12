"use client";
import { useEffect, useState } from "react";
import { parseVoteStats } from "../../domain/finder";
import type { Question, VoteStats } from "../../types";

export function usePageVoteStats(questions: readonly Question[], enabled: boolean) {
  const key = questions.map((q) => q.id).join(",");
  const [retryCount, setRetryCount] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    attempt: number;
    stats?: Record<string, VoteStats>;
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !key) return;
    const controller = new AbortController();
    const ids = key.split(",");
    const params = new URLSearchParams(ids.map((id) => ["questionId", id]));
    void fetch(`/api/wyr/vote-stats?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load vote statistics");
        const payload: unknown = await response.json();
        if (!payload || typeof payload !== "object" || Array.isArray(payload))
          throw new Error("Invalid vote statistics response");
        const stats: Record<string, VoteStats> = {};
        for (const id of ids) stats[id] = parseVoteStats((payload as Record<string, unknown>)[id]);
        if (!controller.signal.aborted) setResult({ key, attempt: retryCount, stats });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            key,
            attempt: retryCount,
            error: error instanceof Error ? error.message : "Could not load vote statistics",
          });
      });
    return () => controller.abort();
  }, [key, retryCount, enabled]);

  const isSettled = result?.key === key && result.attempt === retryCount;
  const loading = Boolean(enabled && key && !isSettled);
  const retrying = loading && retryCount > 0;

  return {
    stats: isSettled ? result.stats : undefined,
    error: isSettled ? result.error : undefined,
    loading,
    retrying,
    retry: () => {
      if (loading) return;
      setRetryCount((n) => n + 1);
    },
  };
}
