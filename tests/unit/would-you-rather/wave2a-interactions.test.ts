import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SavedLibrary } from "@/components/account/account-panels";
import { QUESTIONS_DATABASE } from "@/modules/would-you-rather/data/questions";
import { DuelArena } from "@/modules/would-you-rather/ui/duel-arena";
import { FinderFilters } from "@/modules/would-you-rather/ui/finder/filters";
import { IllustratedHome } from "@/modules/would-you-rather/ui/illustrated-home";
import { KidsPage } from "@/modules/would-you-rather/ui/kids/kids-page";

const noop = () => {};

describe("Wave 2-A interactive & accessibility fixes", () => {
  it("DuelArena omits Difficulty badge when difficulty is undefined and includes polite live feedback", () => {
    const questionWithoutDifficulty = {
      ...QUESTIONS_DATABASE[0]!,
      difficulty: undefined,
    };
    const htmlWithout = renderToStaticMarkup(
      createElement(DuelArena, {
        appearance: "default",
        question: questionWithoutDifficulty,
        currentIndex: 0,
        totalQuestions: 10,
        onNext: noop,
        onRandom: noop,
      }),
    );
    expect(htmlWithout).not.toContain("Difficulty:");
    expect(htmlWithout).toContain('aria-live="polite"');

    const questionWithDifficulty = {
      ...QUESTIONS_DATABASE[0]!,
      difficulty: "hard" as const,
    };
    const htmlWith = renderToStaticMarkup(
      createElement(DuelArena, {
        appearance: "default",
        question: questionWithDifficulty,
        currentIndex: 0,
        totalQuestions: 10,
        onNext: noop,
        onRandom: noop,
      }),
    );
    expect(htmlWith).toContain("Difficulty: hard");
  });

  it("DuelArena routes Kids-collection questions to aggregate-only voting, handles retry safely, and uses WCAG AA vote colors", () => {
    const source = readFileSync("src/modules/would-you-rather/ui/duel-arena.tsx", "utf8");
    expect(source).toContain(
      'appearance === "illustrated-kids" || Boolean(question && isKidsCollectionQuestion(question))',
    );
    expect(source).toContain("Network error — your vote may already be counted.");
    expect(source).toContain("Refresh results");
    expect(source).toContain("Retry-After");
    expect(source).toContain("HTMLSelectElement");
    expect(source).toContain("dialog[open]");
    expect(source).toContain("text-[#9c4307] dark:text-[#f59e0b]");
    expect(source).toContain("text-[#0e6d7c] dark:text-[#22d3ee]");
    expect(source).not.toContain('from "./question-visual"');
  });

  it("KidsPage hides the browse-more button when pool has <= 8 questions and uses type=button on all buttons", () => {
    const kidsPool = QUESTIONS_DATABASE.filter(
      (q) => q.primaryCollection === "kids" && q.reviewStatus === "approved",
    );
    const smallHtml = renderToStaticMarkup(
      createElement(KidsPage, { questions: kidsPool.slice(0, 8) }),
    );
    expect(smallHtml).not.toContain("Browse more kids questions");
    const smallButtons = smallHtml.match(/<button\b[^>]*>/g) ?? [];
    expect(smallButtons.length).toBeGreaterThan(0);
    for (const buttonTag of smallButtons) {
      expect(buttonTag).toContain('type="button"');
    }

    const largeHtml = renderToStaticMarkup(
      createElement(KidsPage, { questions: kidsPool.slice(0, 12) }),
    );
    expect(largeHtml).toContain("Browse more kids questions");
  });

  it("IllustratedHome links Road trips card directly to the road-trip occasion filter", () => {
    const html = renderToStaticMarkup(
      createElement(IllustratedHome, {
        arena: createElement("div", { id: "play" }),
        onPlayQuestion: noop,
        questions: QUESTIONS_DATABASE.slice(0, 3),
        approvedQuestionCount: QUESTIONS_DATABASE.length,
      }),
    );
    expect(html).toContain('href="/find-questions?occasion=road-trip"');
  });

  it("FinderFilters exposes Ages 4–6 and explicitly sets type=button on every button", () => {
    const html = renderToStaticMarkup(
      createElement(FinderFilters, {
        draft: {},
        onChange: noop,
        onApply: noop,
        onClear: noop,
      }),
    );
    expect(html).toContain("Ages 4–6");
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const buttonTag of buttons) {
      expect(buttonTag).toContain('type="button"');
    }
  });

  it("SavedLibrary reuses compact questionPoolUrl so large saved sets never overflow URLs", () => {
    const largeSet = QUESTIONS_DATABASE.slice(0, 260);
    const html = renderToStaticMarkup(
      createElement(SavedLibrary, {
        questions: largeSet,
        ready: true,
        error: "",
        votes: { status: "unavailable" },
        onRemove: noop,
        onPlay: noop,
      }),
    );
    const printHrefMatch = html.match(/href="(\/print\?[^"]+)"/);
    expect(printHrefMatch?.[1]).toBeDefined();
    // Compact numeric IDs stay well under the uncompressed 260 * 11 (~2860 chars) length.
    expect(printHrefMatch![1]!.length).toBeLessThan(1200);
    expect(printHrefMatch![1]).not.toContain("wyr-000001");
  });

  it("LeaderboardPage reads period-specific voter counts with anonymousVoters fallback", () => {
    const source = readFileSync(
      "src/modules/would-you-rather/ui/leaderboard/leaderboard-page.tsx",
      "utf8",
    );
    expect(source).toContain("snapshot?.monthVoters ?? snapshot?.anonymousVoters");
    expect(source).toContain("snapshot?.weekVoters ?? snapshot?.anonymousVoters");
  });
});
