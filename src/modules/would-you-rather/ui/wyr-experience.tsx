"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { validateQuestionDatabase } from "../domain/validation";
import { filterQuestions } from "../domain/filter-questions";
import type {
  AgeGroup,
  Difficulty,
  FeaturedCollectionKey,
  Occasion,
  Question,
  Relationship,
  Tone,
} from "../types";
import dynamic from "next/dynamic";
import { DuelArena } from "./duel-arena";

const PresenterModal = dynamic(() => import("./presenter-modal").then((m) => m.PresenterModal), {
  ssr: false,
});
import { QuestionDirectory } from "./question-directory";
import { QuestionFilterBar } from "./question-filter-bar";
import type { LeaderboardResult } from "../domain/leaderboard";
import { useHydrated } from "./use-hydrated";
import { IllustratedHome } from "./illustrated-home";
import { CategoryExplorer } from "./category-explorer";

async function tryEnterFullscreen(): Promise<void> {
  if (typeof document === "undefined") return;
  const target = document.documentElement;
  try {
    if (document.fullscreenElement) return;
    if ("requestFullscreen" in target && typeof target.requestFullscreen === "function") {
      await target.requestFullscreen();
    } else if (
      "webkitRequestFullscreen" in target &&
      typeof (target as unknown as { webkitRequestFullscreen: () => Promise<void> })
        .webkitRequestFullscreen === "function"
    ) {
      await (
        target as unknown as { webkitRequestFullscreen: () => Promise<void> }
      ).webkitRequestFullscreen();
    }
  } catch {
    // 浏览器权限拒绝或不支持时，平滑降级到 fixed overlay
  }
}

function ArenaHydrationGate({ children }: { readonly children: React.ReactNode }) {
  const hydrated = useHydrated();
  return (
    <fieldset disabled={!hydrated} className="home-arena-controls">
      {children}
    </fieldset>
  );
}

function ExperienceHydrationGate({
  appearance,
  children,
}: {
  readonly appearance: "default" | "illustrated-home";
  readonly children: React.ReactNode;
}) {
  const hydrated = useHydrated();
  return (
    <fieldset
      className="w-full min-w-0 space-y-12"
      disabled={!hydrated}
      data-home-ready={appearance === "default" ? hydrated : undefined}
    >
      {children}
    </fieldset>
  );
}

function HomeHydrationGate({ children }: { readonly children: React.ReactNode }) {
  const hydrated = useHydrated();
  return <div data-home-ready={hydrated}>{children}</div>;
}

export interface WyrExperienceProps {
  readonly leaderboard?: LeaderboardResult;
  readonly appearance?: "default" | "illustrated-home";
  readonly questions: readonly Question[];
  readonly approvedQuestionCount?: number;
  readonly categoryBadge?: string;
  readonly defaultCollection?: FeaturedCollectionKey;
  readonly showCategoryExplorer?: boolean;
  readonly allowUnreviewed?: boolean;
  readonly trendingSlot?: React.ReactNode;
}

export function WyrExperience({
  appearance = "default",
  leaderboard = { status: "unavailable" },
  questions: initialQuestions,
  approvedQuestionCount,
  categoryBadge = "Live Dilemma Arena",
  defaultCollection,
  showCategoryExplorer = false,
  allowUnreviewed = false,
  trendingSlot,
}: WyrExperienceProps) {
  const [finderQuestions, setFinderQuestions] = useState<readonly Question[] | null>(null);
  const [finderLoadError, setFinderLoadError] = useState<string | null>(null);
  const finderRef = useRef<HTMLDivElement>(null);
  const finderLoad = useRef<Promise<void> | null>(null);
  const loadFinder = useCallback(() => {
    if (appearance !== "illustrated-home" || finderLoad.current) return;
    finderLoad.current = fetch("/api/wyr/questions")
      .then(async (response) => {
        if (!response.ok) throw new Error("Question database unavailable");
        const bank: unknown = await response.json();
        if (
          !Array.isArray(bank) ||
          !validateQuestionDatabase(bank).valid ||
          !bank.every((question: Question) => question.reviewStatus === "approved")
        )
          throw new Error("Invalid approved question database");
        setFinderQuestions(bank as Question[]);
        setFinderLoadError(null);
      })
      .catch(() => {
        setFinderLoadError("Could not load the question database. Please retry.");
        finderLoad.current = null;
      });
  }, [appearance]);
  useEffect(() => {
    if (appearance !== "illustrated-home" || !finderRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        loadFinder();
        observer.disconnect();
      }
    });
    observer.observe(finderRef.current);
    return () => observer.disconnect();
  }, [appearance, loadFinder]);
  const [trendingQuestion, setTrendingQuestion] = useState<Question | null>(null);
  const [selectedDirectoryPool, setSelectedDirectoryPool] = useState<readonly Question[] | null>(
    null,
  );
  const questions = useMemo(
    () =>
      trendingQuestion && !initialQuestions.some((q) => q.id === trendingQuestion.id)
        ? [...initialQuestions, trendingQuestion]
        : initialQuestions,
    [initialQuestions, trendingQuestion],
  );
  // 1. 搜索与筛选状态
  const [searchKeyword, setSearchKeyword] = useState("");
  const [selectedAgeGroup, setSelectedAgeGroup] = useState<AgeGroup | undefined>(undefined);
  const [selectedRelationship, setSelectedRelationship] = useState<Relationship | undefined>(
    undefined,
  );
  const [selectedOccasion, setSelectedOccasion] = useState<Occasion | undefined>(undefined);
  const [selectedTone, setSelectedTone] = useState<Tone | undefined>(undefined);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty | undefined>(undefined);

  // 2. Presenter Modal 状态
  const [isPresenterOpen, setIsPresenterOpen] = useState(false);
  const presenterTriggerRef = useRef<HTMLButtonElement>(null);
  const handleOpenPresenter = useCallback(() => {
    void tryEnterFullscreen();
    setIsPresenterOpen(true);
  }, []);

  // 3. 计算当前有效题集
  // 3.1 可玩题集 (严格限定 reviewStatus === 'approved'，用于 Arena、Random、Presenter)
  const playableQuestions = useMemo(() => {
    if (appearance === "illustrated-home") {
      const source =
        selectedDirectoryPool && selectedDirectoryPool.length > 0
          ? selectedDirectoryPool
          : questions;
      return filterQuestions(source, { onlyApproved: true });
    }
    return filterQuestions(questions, {
      ...(searchKeyword.trim() !== "" ? { searchKeyword } : {}),
      ...(selectedAgeGroup ? { ageGroup: selectedAgeGroup } : {}),
      ...(selectedRelationship ? { relationship: selectedRelationship } : {}),
      ...(selectedOccasion ? { occasion: selectedOccasion } : {}),
      ...(selectedTone ? { tone: selectedTone } : {}),
      ...(selectedDifficulty ? { difficulty: selectedDifficulty } : {}),
      ...(defaultCollection ? { collection: defaultCollection } : {}),
      onlyApproved: true,
    });
  }, [
    appearance,
    questions,
    selectedDirectoryPool,
    searchKeyword,
    selectedAgeGroup,
    selectedRelationship,
    selectedOccasion,
    selectedTone,
    selectedDifficulty,
    defaultCollection,
  ]);

  // 3.2 目录浏览题集 (仅当 allowUnreviewed 显式为 true 时展示未审核题，生产默认严格仅包含 approved 题目)
  const directoryQuestions = useMemo(() => {
    return filterQuestions(
      appearance === "illustrated-home" ? (finderQuestions ?? []) : questions,
      {
        ...(searchKeyword.trim() !== "" ? { searchKeyword } : {}),
        ...(selectedAgeGroup ? { ageGroup: selectedAgeGroup } : {}),
        ...(selectedRelationship ? { relationship: selectedRelationship } : {}),
        ...(selectedOccasion ? { occasion: selectedOccasion } : {}),
        ...(selectedTone ? { tone: selectedTone } : {}),
        ...(selectedDifficulty ? { difficulty: selectedDifficulty } : {}),
        ...(defaultCollection ? { collection: defaultCollection } : {}),
        onlyApproved: !allowUnreviewed,
      },
    );
  }, [
    questions,
    finderQuestions,
    appearance,
    searchKeyword,
    selectedAgeGroup,
    selectedRelationship,
    selectedOccasion,
    selectedTone,
    selectedDifficulty,
    defaultCollection,
    allowUnreviewed,
  ]);

  // 4. 当前游玩的题目 ID (仅从 playableQuestions 中选择)
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);

  const resolvedActiveQuestion = useMemo(() => {
    if (playableQuestions.length === 0) return undefined;
    const found = playableQuestions.find((q) => q.id === activeQuestionId);
    return found ?? playableQuestions[0];
  }, [playableQuestions, activeQuestionId]);

  const currentIndex = useMemo(() => {
    if (!resolvedActiveQuestion) return -1;
    return playableQuestions.findIndex((q) => q.id === resolvedActiveQuestion.id);
  }, [playableQuestions, resolvedActiveQuestion]);

  // 5. 游玩交互动作
  const handleSelectQuestion = useCallback(
    (id: string) => {
      if (appearance === "illustrated-home") {
        const approvedDirectoryPool = directoryQuestions.filter(
          (q) => q.reviewStatus === "approved",
        );
        if (approvedDirectoryPool.some((q) => q.id === id)) {
          setSelectedDirectoryPool(approvedDirectoryPool);
          setActiveQuestionId(id);
          return;
        }
        const selected = finderQuestions?.find((q) => q.id === id && q.reviewStatus === "approved");
        if (selected) {
          setSelectedDirectoryPool(null);
          setTrendingQuestion(selected);
          setActiveQuestionId(id);
          return;
        }
      }
      const isPlayable = playableQuestions.some((q) => q.id === id);
      if (isPlayable) {
        setActiveQuestionId(id);
      }
    },
    [playableQuestions, appearance, directoryQuestions, finderQuestions],
  );

  const handleNext = useCallback(() => {
    if (playableQuestions.length === 0) return;
    const nextIdx = (currentIndex + 1) % playableQuestions.length;
    const nextQ = playableQuestions[nextIdx];
    if (nextQ) {
      setActiveQuestionId(nextQ.id);
    }
  }, [currentIndex, playableQuestions]);

  const handlePrev = useCallback(() => {
    if (playableQuestions.length === 0) return;
    const prevIdx = (currentIndex - 1 + playableQuestions.length) % playableQuestions.length;
    const prevQ = playableQuestions[prevIdx];
    if (prevQ) {
      setActiveQuestionId(prevQ.id);
    }
  }, [currentIndex, playableQuestions]);

  const handleRandom = useCallback(() => {
    if (playableQuestions.length <= 1) return;
    let nextIdx = Math.floor(Math.random() * playableQuestions.length);
    while (nextIdx === currentIndex) {
      nextIdx = Math.floor(Math.random() * playableQuestions.length);
    }
    const randQ = playableQuestions[nextIdx];
    if (randQ) {
      setActiveQuestionId(randQ.id);
    }
  }, [currentIndex, playableQuestions]);

  const handleClearFilters = useCallback(() => {
    setSearchKeyword("");
    setSelectedAgeGroup(undefined);
    setSelectedRelationship(undefined);
    setSelectedOccasion(undefined);
    setSelectedTone(undefined);
    setSelectedDifficulty(undefined);
    setSelectedDirectoryPool(null);
  }, []);

  const hasActiveFilters = Boolean(
    searchKeyword.trim() !== "" ||
    selectedAgeGroup ||
    selectedRelationship ||
    selectedOccasion ||
    selectedTone ||
    selectedDifficulty,
  );

  const directory = (
    <QuestionDirectory
      questions={directoryQuestions}
      title={
        directoryQuestions.length > 0
          ? defaultCollection
            ? `Browse ${directoryQuestions.length} Questions in this Collection`
            : `Browse ${directoryQuestions.length} Curated Dilemmas`
          : "Browse Dilemmas Directory"
      }
      description={
        directoryQuestions.length > 0
          ? "Browse verified dilemmas below. Select any question to play it directly in the arena."
          : hasActiveFilters
            ? "No questions match your current filters. Try adjusting or clearing your filters."
            : "All dilemmas are currently undergoing editorial review. Check back soon for the verified collection."
      }
      hasActiveFilters={hasActiveFilters}
      onPlayQuestion={handleSelectQuestion}
    />
  );

  const nextQuestion =
    playableQuestions.length > 1
      ? playableQuestions[(currentIndex + 1) % playableQuestions.length]
      : undefined;

  const arena = (
    <ArenaHydrationGate>
      <DuelArena
        appearance={appearance === "illustrated-home" ? "illustrated-home" : "default"}
        presenterButtonRef={presenterTriggerRef}
        question={resolvedActiveQuestion}
        nextQuestionId={nextQuestion?.id}
        currentIndex={currentIndex >= 0 ? currentIndex : 0}
        totalQuestions={playableQuestions.length}
        categoryBadge={categoryBadge}
        hasActiveFilters={hasActiveFilters}
        onNext={handleNext}
        onRandom={handleRandom}
        {...(playableQuestions.length > 0 ? { onOpenPresenter: handleOpenPresenter } : {})}
      />
    </ArenaHydrationGate>
  );

  const experience = (
    <ExperienceHydrationGate appearance={appearance}>
      {/* 1. 核心 Live 对决 Arena */}
      {appearance !== "illustrated-home" && arena}

      {appearance === "illustrated-home" && playableQuestions.length > 0 && (
        <div className="home-secondary-controls" aria-label="Question controls">
          <button type="button" className="section-link" onClick={handleNext}>
            Next Question
          </button>
          <button type="button" className="section-link" onClick={handleRandom}>
            Random
          </button>
          <button
            ref={presenterTriggerRef}
            type="button"
            className="section-link"
            onClick={handleOpenPresenter}
          >
            Presenter Mode
          </button>
        </div>
      )}

      {/* 2. 搜索与筛选控制栏 (放置于长目录前面) */}
      <div
        id="question-search"
        ref={finderRef}
        onFocusCapture={loadFinder}
        onPointerDownCapture={loadFinder}
      >
        <QuestionFilterBar
          searchKeyword={searchKeyword}
          onSearchChange={setSearchKeyword}
          selectedAgeGroup={selectedAgeGroup}
          onAgeGroupChange={setSelectedAgeGroup}
          selectedRelationship={selectedRelationship}
          onRelationshipChange={setSelectedRelationship}
          selectedOccasion={selectedOccasion}
          onOccasionChange={setSelectedOccasion}
          selectedTone={selectedTone}
          onToneChange={setSelectedTone}
          selectedDifficulty={selectedDifficulty}
          onDifficultyChange={setSelectedDifficulty}
          loading={appearance === "illustrated-home" && finderQuestions === null}
          matchedCount={directoryQuestions.length}
          totalCount={
            allowUnreviewed
              ? questions.length
              : appearance === "illustrated-home"
                ? (approvedQuestionCount ?? 0)
                : questions.filter((q) => q.reviewStatus === "approved").length
          }
          onClearFilters={handleClearFilters}
        />
      </div>

      {/* 3. 分类概览 (可选) */}
      {showCategoryExplorer && appearance !== "illustrated-home" && <CategoryExplorer />}

      {/* 4. 目录展示 (仅展示 approved 题目；未审核题严格杜绝暴露在生产界面) */}
      {appearance === "illustrated-home" && finderQuestions === null ? (
        <p role={finderLoadError ? "alert" : "status"}>
          {finderLoadError ?? "Loading approved question database…"}
          {finderLoadError && (
            <button type="button" onClick={loadFinder}>
              Retry loading questions
            </button>
          )}
        </p>
      ) : (
        directory
      )}

      {/* 5. 共享有效题集的全屏 Presenter 模式 (仅限 approved 题) */}
      <PresenterModal
        returnFocusRef={presenterTriggerRef}
        isOpen={isPresenterOpen && playableQuestions.length > 0}
        question={resolvedActiveQuestion}
        onNext={handleNext}
        onPrev={handlePrev}
        onClose={() => setIsPresenterOpen(false)}
        currentIndex={currentIndex >= 0 ? currentIndex : 0}
        totalCount={playableQuestions.length}
      />
    </ExperienceHydrationGate>
  );
  return appearance === "illustrated-home" ? (
    <HomeHydrationGate>
      <IllustratedHome
        arena={arena}
        questions={initialQuestions}
        approvedQuestionCount={approvedQuestionCount ?? initialQuestions.length}
        leaderboard={leaderboard}
        trendingSlot={trendingSlot}
        onPlayQuestion={(id, question) => {
          if (question?.id === id && question.reviewStatus === "approved")
            setTrendingQuestion(question);
          if (
            (question?.id === id && question.reviewStatus === "approved") ||
            questions.some((question) => question.id === id && question.reviewStatus === "approved")
          ) {
            handleClearFilters();
            setActiveQuestionId(id);
          }
        }}
      />
    </HomeHydrationGate>
  ) : (
    experience
  );
}
