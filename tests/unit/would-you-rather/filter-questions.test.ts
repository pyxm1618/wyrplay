import { describe, expect, it } from "vitest";

import {
  filterQuestions,
  isKidsCollectionQuestion,
} from "@/modules/would-you-rather/domain/filter-questions";
import {
  getPlayableQuestionsByCollection,
  QUESTIONS_DATABASE,
} from "@/modules/would-you-rather/data/questions";
import { TEST_FIXTURE_QUESTIONS } from "../../../tests/fixtures/test-questions";

describe("Would You Rather Question Filtering & Search", () => {
  it("returns all questions when no criteria is specified", () => {
    const result = filterQuestions(QUESTIONS_DATABASE, {});
    expect(result).toHaveLength(QUESTIONS_DATABASE.length);
  });

  it("filters accurately by search keyword across question and options", () => {
    const timeQuestions = filterQuestions(QUESTIONS_DATABASE, { searchKeyword: "time" });
    expect(timeQuestions.length).toBeGreaterThan(0);
    expect(
      timeQuestions.every(
        (q) =>
          q.question.toLowerCase().includes("time") ||
          q.optionA.toLowerCase().includes("time") ||
          q.optionB.toLowerCase().includes("time") ||
          q.topics.some((t) => t.includes("time")) ||
          (q.tags?.some((t) => t.toLowerCase().includes("time")) ?? false),
      ),
    ).toBe(true);
  });

  it("performs case-insensitive search", () => {
    const upper = filterQuestions(QUESTIONS_DATABASE, { searchKeyword: "HEAR" });
    const lower = filterQuestions(QUESTIONS_DATABASE, { searchKeyword: "hear" });
    expect(upper.length).toBe(lower.length);
    expect(upper.length).toBeGreaterThan(0);
  });

  it("computes exact intersection when multiple dimensions are combined", () => {
    const hardPartyQuestions = filterQuestions(QUESTIONS_DATABASE, {
      occasion: "party",
      difficulty: "hard",
    });

    for (const q of hardPartyQuestions) {
      expect(q.occasions).toContain("party");
      expect(q.difficulty).toBe("hard");
    }
  });

  it("returns empty array when criteria match no questions without throwing or loosening constraints", () => {
    const impossible = filterQuestions(QUESTIONS_DATABASE, {
      searchKeyword: "xyznonexistentkeyword123456789",
    });
    expect(impossible).toEqual([]);
  });

  it("P0-2: onlyApproved filters out unreviewed questions from active pools", () => {
    const mockUnreviewed = [
      {
        ...QUESTIONS_DATABASE[0]!,
        id: "mock-unreviewed-filter",
        reviewStatus: "unreviewed" as const,
      },
    ];
    const unapprovedResult = filterQuestions(mockUnreviewed, { onlyApproved: true });
    expect(unapprovedResult).toHaveLength(0);

    const formalPlayable = filterQuestions(QUESTIONS_DATABASE, { onlyApproved: true });
    expect(formalPlayable).toHaveLength(512);

    const fixturePlayable = filterQuestions(TEST_FIXTURE_QUESTIONS, { onlyApproved: true });
    expect(fixturePlayable).toHaveLength(3);
  });

  it("restricts Kids collection to child-appropriate questions without silent leakage", () => {
    const kids = filterQuestions(TEST_FIXTURE_QUESTIONS, { collection: "kids" });
    expect(kids.length).toBe(2);
    for (const q of kids) {
      expect(q.suitability.kids).toBe("suitable");
      expect(q.ageGroups.some((a) => ["4-6", "7-9", "10-12"].includes(a))).toBe(true);
    }
  });

  it("P0-4: fails closed for Kids collection when safety or suitability is missing or unreviewed", () => {
    const baseKidsQuestion = {
      ...TEST_FIXTURE_QUESTIONS[0]!,
      id: "kids-boundary-base",
      primaryCollection: "kids",
      ageBands: ["7-9"],
      reviewStatus: "approved" as const,
    };

    const withUndefinedKidsSafe = {
      ...baseKidsQuestion,
      id: "kids-undefined-safe",
      safety: { kidsSafe: undefined },
    };
    const withEmptySafety = {
      ...baseKidsQuestion,
      id: "kids-empty-safety",
      safety: {},
    };
    const withFalseKidsSafe = {
      ...baseKidsQuestion,
      id: "kids-false-safe",
      safety: { kidsSafe: false },
    };
    const withUnreviewedSuitability = {
      ...baseKidsQuestion,
      id: "kids-unreviewed-suitability",
      safety: undefined,
      suitability: { ...baseKidsQuestion.suitability, kids: "unreviewed" as const },
    };
    const withExplicitTrueSafety = {
      ...baseKidsQuestion,
      id: "kids-explicit-true",
      safety: { kidsSafe: true },
    };

    expect(isKidsCollectionQuestion(withUndefinedKidsSafe)).toBe(false);
    expect(isKidsCollectionQuestion(withEmptySafety)).toBe(false);
    expect(isKidsCollectionQuestion(withFalseKidsSafe)).toBe(false);
    expect(isKidsCollectionQuestion(withUnreviewedSuitability)).toBe(false);
    expect(isKidsCollectionQuestion(withExplicitTrueSafety)).toBe(true);

    const pool = [
      withUndefinedKidsSafe,
      withEmptySafety,
      withFalseKidsSafe,
      withUnreviewedSuitability,
      withExplicitTrueSafety,
    ];
    expect(getPlayableQuestionsByCollection("kids", pool).map((q) => q.id)).toEqual([
      "kids-explicit-true",
    ]);
    expect(
      filterQuestions(pool, { collection: "kids", onlyApproved: true }).map((q) => q.id),
    ).toEqual(["kids-explicit-true"]);
  });
});
