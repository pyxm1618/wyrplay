import { describe, expect, it } from "vitest";

import rawQuestionsJson from "../../../content/question-bank/questions.json";

import {
  adaptRawQuestion,
  getHomepageQuestions,
  getPlayableQuestions,
  getPlayableQuestionsByCollection,
  getQuestionsByAgeBand,
  getQuestionsByDifficulty,
  getQuestionsByMood,
  getQuestionsByPrimaryCollection,
  getQuestionsByRelationship,
  getQuestionsByScenario,
  hasQuestionVisual,
  QUESTIONS_DATABASE,
  validateQuestion,
  validateQuestionDatabase,
} from "@/modules/would-you-rather";
import type { AgeGroup } from "@/modules/would-you-rather";
import { TEST_FIXTURE_QUESTIONS } from "../../../tests/fixtures/test-questions";

describe("Would You Rather Question Data Contract", () => {
  it("contains 512 approved questions after kids editorial review", () => {
    expect(QUESTIONS_DATABASE).toHaveLength(512);
    expect(QUESTIONS_DATABASE.filter((q) => q.reviewStatus === "approved")).toHaveLength(512);
    expect(QUESTIONS_DATABASE.filter((q) => q.reviewStatus === "unreviewed")).toHaveLength(0);
  });

  it("has no duplicate canonical IDs", () => {
    expect(new Set(QUESTIONS_DATABASE.map((q) => q.id)).size).toBe(QUESTIONS_DATABASE.length);
  });

  it("passes comprehensive schema validation for all 512 question records", () => {
    const result = validateQuestionDatabase(QUESTIONS_DATABASE);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("P0-2: requires every raw formal record to declare an explicit reviewStatus", () => {
    const allowedStatuses = ["unreviewed", "approved", "deferred", "rejected", "retired"];

    expect(rawQuestionsJson).toHaveLength(512);
    for (const q of rawQuestionsJson) {
      expect(q).toHaveProperty("reviewStatus");
      expect(allowedStatuses).toContain(q.reviewStatus);
    }
  });

  it("ensures every formal question has a standard wyr- id and required fields", () => {
    for (const q of QUESTIONS_DATABASE) {
      expect(q.id).toMatch(/^wyr-\d{6}$/);
      expect(q.question.trim().length).toBeGreaterThan(5);
      expect(q.optionA.trim().length).toBeGreaterThan(0);
      expect(q.optionB.trim().length).toBeGreaterThan(0);
    }
  });

  it("publishes the 55 reviewed kids additions into the approved kids pool", () => {
    const additions = QUESTIONS_DATABASE.filter(
      (q) => q.id >= "wyr-000458" && q.id <= "wyr-000512",
    );
    const kidsPlayable = getPlayableQuestionsByCollection("kids", QUESTIONS_DATABASE);
    const kidsPlayableIds = new Set(kidsPlayable.map((q) => q.id));

    expect(additions).toHaveLength(55);
    expect(additions[0]?.id).toBe("wyr-000458");
    expect(additions.at(-1)?.id).toBe("wyr-000512");
    expect(additions.every((q) => q.reviewStatus === "approved")).toBe(true);
    expect(additions.every((q) => q.primaryCollection === "kids")).toBe(true);
    expect(getPlayableQuestions(additions)).toHaveLength(55);
    expect(additions.every((q) => kidsPlayableIds.has(q.id))).toBe(true);
  });

  it("P0-2: guarantees unreviewed questions are blocked from playable pools", () => {
    const mockUnreviewed = [
      {
        ...QUESTIONS_DATABASE[0]!,
        id: "mock-unreviewed-1",
        reviewStatus: "unreviewed" as const,
      },
    ];
    expect(getPlayableQuestions(mockUnreviewed)).toHaveLength(0);
    expect(getPlayableQuestionsByCollection("kids", mockUnreviewed)).toHaveLength(0);
  });

  it("provides 512 approved playable dilemmas in the formal production pool", () => {
    const playable = getPlayableQuestions(QUESTIONS_DATABASE);
    expect(playable).toHaveLength(512);

    const homepagePlayable = getHomepageQuestions(50, QUESTIONS_DATABASE);
    expect(homepagePlayable).toHaveLength(50);
    expect(new Set(homepagePlayable.map((q) => q.id)).size).toBe(50);
    expect(homepagePlayable.every((q) => q.reviewStatus === "approved")).toBe(true);
    expect(hasQuestionVisual(homepagePlayable[0]!.id)).toBe(true);

    const first12 = getHomepageQuestions(12, QUESTIONS_DATABASE);
    expect(first12).toHaveLength(12);
    expect(first12.map((q) => q.id)).toEqual(
      getHomepageQuestions(12, QUESTIONS_DATABASE).map((q) => q.id),
    );
    const distinctCollections = new Set(first12.map((q) => q.primaryCollection).filter(Boolean));
    expect(distinctCollections.size).toBeGreaterThanOrEqual(8);
    expect(distinctCollections.has("friends")).toBe(true);
    expect(distinctCollections.has("couples")).toBe(true);
    expect(distinctCollections.has("teens")).toBe(true);
    expect(distinctCollections.has("adults")).toBe(true);

    const kidsPlayable = getPlayableQuestionsByCollection("kids", QUESTIONS_DATABASE);
    expect(kidsPlayable.length).toBeGreaterThan(0);
  });

  it("allows test fixture approved questions to form playable pools with correct constraints", () => {
    const fixturePlayable = getPlayableQuestions(TEST_FIXTURE_QUESTIONS);
    expect(fixturePlayable).toHaveLength(3);

    // Kids 专题必须是 kids: suitable 且有明确儿童年龄段
    const kids = getPlayableQuestionsByCollection("kids", TEST_FIXTURE_QUESTIONS);
    expect(kids.length).toBe(2);
    expect(kids.map((q) => q.id)).toEqual(["test-001", "test-003"]);

    // Couples 专题必须包含 couples
    const couples = getPlayableQuestionsByCollection("couples", TEST_FIXTURE_QUESTIONS);
    expect(couples.length).toBe(1);
    expect(couples[0]?.id).toBe("test-002");
  });

  it("rejects invalid questions with explicit errors", () => {
    const invalidAge = {
      id: "err-1",
      question: "Test question?",
      optionA: "Opt A",
      optionB: "Opt B",
      ageGroups: ["invalid-age" as unknown as AgeGroup],
      relationships: [],
      occasions: [],
      tones: [],
      topics: [],
      suitability: {
        kids: "unreviewed" as const,
        family: "unreviewed" as const,
        classroom: "unreviewed" as const,
        workplace: "unreviewed" as const,
      },
      reviewStatus: "unreviewed" as const,
    };
    const res = validateQuestion(invalidAge);
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("Invalid ageGroup 'invalid-age'");
  });

  it("maps tri-state safety flags to suitable, unsuitable, or unreviewed without false downgrades", () => {
    const adaptedMissingSafety = adaptRawQuestion({
      id: "wyr-999001",
      question: "Would you rather explore space or the deep ocean?",
      optionA: "Explore space",
      optionB: "Explore the deep ocean",
      reviewStatus: "unreviewed",
      moods: ["imaginative", "light"],
      scenarios: ["general"],
    });

    expect(adaptedMissingSafety.suitability).toEqual({
      kids: "unreviewed",
      family: "unreviewed",
      classroom: "unreviewed",
      workplace: "unreviewed",
    });
    expect(adaptedMissingSafety.moods).toEqual(["imaginative", "light"]);
    expect(adaptedMissingSafety.scenarios).toEqual(["general"]);
    expect(adaptedMissingSafety.tones).toEqual([]);
    expect(adaptedMissingSafety.occasions).toEqual([]);
    expect(adaptedMissingSafety.tags).toEqual(["imaginative", "light", "general"]);
    expect(validateQuestion(adaptedMissingSafety).valid).toBe(true);

    const adaptedMixedSafety = adaptRawQuestion({
      id: "wyr-999002",
      question: "Would you rather have a pet dragon or a pet phoenix?",
      optionA: "Pet dragon",
      optionB: "Pet phoenix",
      reviewStatus: "approved",
      safety: { kidsSafe: true, familySafe: false, classroomSafe: undefined },
    });

    expect(adaptedMixedSafety.suitability).toEqual({
      kids: "suitable",
      family: "unsuitable",
      classroom: "unreviewed",
      workplace: "unreviewed",
    });
  });

  it("defaults public query helpers to approved questions unless includeUnreviewed is requested", () => {
    const approved = {
      ...QUESTIONS_DATABASE[0]!,
      id: "wyr-999101",
      reviewStatus: "approved" as const,
      primaryCollection: "kids",
      ageBands: ["7-9"],
      relationships: ["friends"] as const,
      scenarios: ["general", "party"],
      moods: ["imaginative", "funny"],
      difficulty: "easy" as const,
    };
    const unreviewed = {
      ...approved,
      id: "wyr-999102",
      reviewStatus: "unreviewed" as const,
    };
    const retired = {
      ...approved,
      id: "wyr-999103",
      reviewStatus: "retired" as const,
    };
    const sample = [approved, unreviewed, retired];

    expect(getQuestionsByPrimaryCollection("kids", { questions: sample }).map((q) => q.id)).toEqual(
      ["wyr-999101"],
    );
    expect(getQuestionsByAgeBand("7-9", { questions: sample }).map((q) => q.id)).toEqual([
      "wyr-999101",
    ]);
    expect(getQuestionsByRelationship("friends", { questions: sample }).map((q) => q.id)).toEqual([
      "wyr-999101",
    ]);
    expect(getQuestionsByScenario("general", { questions: sample }).map((q) => q.id)).toEqual([
      "wyr-999101",
    ]);
    expect(getQuestionsByMood("imaginative", { questions: sample }).map((q) => q.id)).toEqual([
      "wyr-999101",
    ]);
    expect(getQuestionsByDifficulty("easy", { questions: sample }).map((q) => q.id)).toEqual([
      "wyr-999101",
    ]);

    expect(
      getQuestionsByPrimaryCollection("kids", {
        questions: sample,
        includeUnreviewed: true,
      }).map((q) => q.id),
    ).toEqual(["wyr-999101", "wyr-999102", "wyr-999103"]);
    expect(
      getQuestionsByMood("imaginative", {
        questions: sample,
        includeUnreviewed: true,
      }).map((q) => q.id),
    ).toEqual(["wyr-999101", "wyr-999102", "wyr-999103"]);
  });
});
