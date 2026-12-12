import rawQuestionsJson from "../../../../content/question-bank/questions.json";
import { isKidsCollectionQuestion } from "../domain/filter-questions";
import { hasQuestionVisual } from "./question-visuals";
import type {
  AgeGroup,
  Difficulty,
  FeaturedCollectionKey,
  Occasion,
  Question,
  Relationship,
  ReviewStatus,
  SuitabilityRating,
  Tone,
  Topic,
} from "../types";

export {
  FEATURED_COLLECTIONS,
  AUDIENCE_CATEGORIES,
  OCCASION_CATEGORIES,
  STYLE_CATEGORIES,
} from "./collections";

export interface RawQuestionSchema {
  readonly id: string;
  readonly question: string;
  readonly optionA: string;
  readonly optionB: string;
  readonly reviewStatus?: string | undefined;
  readonly primaryCollection?: string | undefined;
  readonly primaryAgeBand?: string | undefined;
  readonly ageBands?: readonly string[] | undefined;
  readonly relationships?: readonly string[] | undefined;
  readonly scenarios?: readonly string[] | undefined;
  readonly moods?: readonly string[] | undefined;
  readonly difficulty?: string | undefined;
  readonly topics?: readonly string[] | undefined;
  readonly safety?:
    | {
        readonly kidsSafe?: boolean | undefined;
        readonly classroomSafe?: boolean | undefined;
        readonly familySafe?: boolean | undefined;
      }
    | undefined;
  readonly provenance?:
    | {
        readonly batch?: string | undefined;
        readonly candidateId?: string | undefined;
      }
    | undefined;
}

export interface QuestionQueryOptions {
  readonly includeUnreviewed?: boolean | undefined;
  readonly questions?: readonly Question[] | undefined;
}

function mapSafetyFlagToSuitability(flag: boolean | undefined): SuitabilityRating {
  if (flag === true) return "suitable";
  if (flag === false) return "unsuitable";
  return "unreviewed";
}

/**
 * 确定性数据适配器：
 * 将 content/question-bank/questions.json 中的正式题目映射为强类型的 Question 运行时实体。
 * 不改题干、不改选项、保留永久稳定 ID；审核状态必须由 raw 数据显式提供。
 *
 * 契约说明：
 * - raw moods 中的 "imaginative"、"light" 等非运行时 Tone 联合值保留在 moods 与 tags，不猜测映射；
 * - raw scenarios 中的 "general" 等非运行时 Occasion 联合值保留在 scenarios 与 tags，不猜测映射。
 */
export function adaptRawQuestion(raw: RawQuestionSchema): Question {
  if (!raw.id || !raw.id.startsWith("wyr-")) {
    throw new Error(`Invalid formal question ID: ${raw.id}`);
  }
  if (!raw.question || !raw.optionA || !raw.optionB) {
    throw new Error(`Incomplete formal question data for ID: ${raw.id}`);
  }

  const allowedReviewStatuses: readonly ReviewStatus[] = [
    "unreviewed",
    "approved",
    "deferred",
    "rejected",
    "retired",
  ];
  if (!raw.reviewStatus || !allowedReviewStatuses.includes(raw.reviewStatus as ReviewStatus)) {
    throw new Error(`Invalid or missing reviewStatus for formal question ID: ${raw.id}`);
  }
  const reviewStatus = raw.reviewStatus as ReviewStatus;

  const ageGroups: AgeGroup[] = [];
  for (const band of raw.ageBands ?? []) {
    if (band === "4-6" || band === "7-9" || band === "10-12") {
      ageGroups.push(band);
    } else if (band === "teens") {
      ageGroups.push("13-17");
    } else if (band === "adults") {
      ageGroups.push("18+");
    }
  }

  const tones: Tone[] = [];
  for (const mood of raw.moods ?? []) {
    if (mood === "funny" || mood === "weird") {
      tones.push(mood);
    } else if (mood === "thoughtful" || mood === "deep") {
      tones.push("deep");
    }
  }

  const occasions: Occasion[] = [];
  for (const s of raw.scenarios ?? []) {
    if (
      s === "classroom" ||
      s === "party" ||
      s === "road-trip" ||
      s === "dinner" ||
      s === "date-night" ||
      s === "sleepover" ||
      s === "icebreakers" ||
      s === "birthday-party"
    ) {
      occasions.push(s);
    }
  }

  const relationships: Relationship[] = [];
  for (const r of raw.relationships ?? []) {
    if (r === "friends" || r === "family" || r === "couples" || r === "coworkers") {
      relationships.push(r);
    }
  }

  const difficulty: Difficulty | undefined =
    raw.difficulty === "easy" || raw.difficulty === "hard" ? raw.difficulty : undefined;

  const topics: Topic[] = raw.topics ? [...(raw.topics as Topic[])] : [];

  return {
    id: raw.id,
    question: raw.question,
    optionA: raw.optionA,
    optionB: raw.optionB,
    ageGroups: [...new Set(ageGroups)],
    relationships: [...new Set(relationships)],
    occasions: [...new Set(occasions)],
    tones: [...new Set(tones)],
    difficulty,
    topics,
    suitability: {
      kids: mapSafetyFlagToSuitability(raw.safety?.kidsSafe),
      family: mapSafetyFlagToSuitability(raw.safety?.familySafe),
      classroom: mapSafetyFlagToSuitability(raw.safety?.classroomSafe),
      workplace: "unreviewed",
    },
    reviewStatus,
    reviewNotes: raw.provenance
      ? `${raw.provenance.batch} / ${raw.provenance.candidateId}`
      : undefined,
    primaryCollection: raw.primaryCollection,
    primaryAgeBand: raw.primaryAgeBand,
    ageBands: raw.ageBands ?? [],
    scenarios: raw.scenarios ?? [],
    moods: raw.moods ?? [],
    safety: raw.safety,
    tags: [...(raw.topics ?? []), ...(raw.moods ?? []), ...(raw.scenarios ?? [])],
    audience: relationships[0] ?? raw.primaryCollection ?? "",
    occasion: occasions[0] ?? raw.scenarios?.[0] ?? "",
    style: tones[0] ?? raw.moods?.[0] ?? "",
  };
}

/**
 * 正式题库唯一真源加载器：
 * 直接消费 content/question-bank/questions.json，不硬编码第二份题库。
 */
// Allow consumers of UI-only public exports to omit the unused canonical loader.
// Validation still runs whenever a question-bank export is consumed.
const LOADED_QUESTIONS: readonly Question[] = /*#__PURE__*/ Object.freeze(
  /*#__PURE__*/ (rawQuestionsJson as unknown as readonly RawQuestionSchema[]).map(adaptRawQuestion),
);

function selectQueryableQuestions(options?: QuestionQueryOptions): readonly Question[] {
  const source = options?.questions ?? LOADED_QUESTIONS;
  return options?.includeUnreviewed ? source : source.filter((q) => q.reviewStatus === "approved");
}

/**
 * 查询接口函数（默认仅返回 reviewStatus === "approved" 题目，内部编辑/审核场景可显式传入 includeUnreviewed: true）
 */
export function getAllQuestions(): readonly Question[] {
  return LOADED_QUESTIONS;
}

export function getQuestionById(id: string): Question | undefined {
  return LOADED_QUESTIONS.find((q) => q.id === id);
}

export function getQuestionsByPrimaryCollection(
  collection: string,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.primaryCollection === collection);
}

export function getQuestionsByAgeBand(
  ageBand: string,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.ageBands?.includes(ageBand));
}

export function getQuestionsByRelationship(
  relationship: Relationship,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.relationships.includes(relationship));
}

export function getQuestionsByScenario(
  scenario: string,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.scenarios?.includes(scenario));
}

export function getQuestionsByMood(
  mood: string,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.moods?.includes(mood));
}

export function getQuestionsByDifficulty(
  difficulty: Difficulty,
  options?: QuestionQueryOptions,
): readonly Question[] {
  return selectQueryableQuestions(options).filter((q) => q.difficulty === difficulty);
}

/**
 * 获取正式审核通过的可玩题目集合
 */
export function getPlayableQuestions(
  questions: readonly Question[] = LOADED_QUESTIONS,
): readonly Question[] {
  return questions.filter((q) => q.reviewStatus === "approved");
}

/**
 * 获取指定专题的正式审核通过题目
 */
export function getPlayableQuestionsByCollection(
  collectionKey: FeaturedCollectionKey,
  questions: readonly Question[] = LOADED_QUESTIONS,
): readonly Question[] {
  return questions.filter((q) => {
    if (q.reviewStatus !== "approved") return false;
    switch (collectionKey) {
      case "kids":
        return isKidsCollectionQuestion(q);
      case "funny":
        return q.tones.includes("funny") || (q.moods?.includes("funny") ?? false);
      case "hard":
        return q.difficulty === "hard";
      case "friends":
        return q.relationships.includes("friends") || q.primaryCollection === "friends";
      case "couples":
        return q.relationships.includes("couples") || q.primaryCollection === "couples";
      default:
        return false;
    }
  });
}

/**
 * 专题题集入口 (默认返回经过严格审核的可玩题目)
 */
export function getQuestionsByCollection(
  collectionKey: FeaturedCollectionKey,
  questions: readonly Question[] = LOADED_QUESTIONS,
): readonly Question[] {
  return getPlayableQuestionsByCollection(collectionKey, questions);
}

/**
 * 首页可玩题目精选（确定性跨合集交错精选）
 * 保留第 1 题为带高清视觉插画的已审核题，紧接着按轮询交错从不同集合/人群抽取不重复的已审核题目。
 */
export function getHomepageQuestions(
  count = 50,
  questions: readonly Question[] = LOADED_QUESTIONS,
): readonly Question[] {
  const approved = getPlayableQuestions(questions);
  if (count <= 0 || approved.length === 0) return [];
  const limit = Math.min(count, approved.length);

  const selected: Question[] = [];
  const seen = new Set<string>();
  const add = (question: Question | undefined): boolean => {
    if (!question || seen.has(question.id) || selected.length >= limit) return false;
    seen.add(question.id);
    selected.push(question);
    return true;
  };

  // 第 1 题优先选择带高清视觉插画的已审核题目，保证首屏视觉与既有测试稳定
  const firstVisual = approved.find((q) => hasQuestionVisual(q.id));
  add(firstVisual ?? approved[0]);

  const bucketDefinitions: readonly ((q: Question) => boolean)[] = [
    (q) =>
      !isKidsCollectionQuestion(q) &&
      (q.tones.includes("funny") || (q.moods?.includes("funny") ?? false)),
    (q) => q.primaryCollection === "friends",
    (q) => q.primaryCollection === "couples",
    (q) => !isKidsCollectionQuestion(q) && q.difficulty === "hard",
    (q) => q.primaryCollection === "teens",
    (q) => q.primaryCollection === "adults",
    (q) => q.primaryCollection === "party",
    (q) => q.primaryCollection === "road-trip",
    (q) => q.primaryCollection === "kids",
    (q) => q.primaryCollection === "coworkers",
    (q) => q.primaryCollection === "family",
    (q) => q.primaryCollection === "dinner",
    (q) => q.primaryCollection === "date-night",
    (q) => q.primaryCollection === "icebreakers",
    (q) => q.primaryCollection === "classroom",
    (q) => q.primaryCollection === "sleepover",
    (q) => q.primaryCollection === "birthday-party",
  ];

  const buckets = bucketDefinitions.map((predicate) => approved.filter(predicate));
  const cursors = buckets.map(() => 0);

  let progressed = true;
  while (selected.length < limit && progressed) {
    progressed = false;
    for (let i = 0; i < buckets.length && selected.length < limit; i++) {
      const bucket = buckets[i]!;
      let cursor = cursors[i]!;
      while (cursor < bucket.length && seen.has(bucket[cursor]!.id)) {
        cursor++;
      }
      if (cursor < bucket.length) {
        add(bucket[cursor]);
        cursor++;
        progressed = true;
      }
      cursors[i] = cursor;
    }
  }

  // 若仍有剩余配额（例如测试夹具未带 primaryCollection），按原序补齐
  for (const q of approved) {
    if (selected.length >= limit) break;
    add(q);
  }

  return selected;
}

/**
 * RSC -> Client boundary projection.
 * Keep only fields used by the interactive Finder / Play / Print / Account consumers.
 */
export function projectQuestionsForClient(questions: readonly Question[]): readonly Question[] {
  return questions.map((question) => ({
    id: question.id,
    question: question.question,
    optionA: question.optionA,
    optionB: question.optionB,
    ageGroups: question.ageGroups,
    relationships: question.relationships,
    occasions: question.occasions,
    tones: question.tones,
    difficulty: question.difficulty,
    topics: question.topics,
    suitability: question.suitability,
    reviewStatus: question.reviewStatus,
    primaryCollection: question.primaryCollection,
    ageBands: question.ageBands,
    moods: question.moods,
    safety: question.safety,
    tags: question.tags,
  }));
}

/**
 * Slim RSC -> Client boundary projection specifically for the Kids collection route.
 * Retains every field required by `KidsPage`, `isKidsCollectionQuestion`, age filters,
 * topic motifs, and `DuelArena`, while omitting unused general-finder metadata.
 */
export function projectKidsQuestionsForClient(questions: readonly Question[]): readonly Question[] {
  return questions.map((question) => ({
    id: question.id,
    question: question.question,
    optionA: question.optionA,
    optionB: question.optionB,
    ageGroups: question.ageGroups,
    relationships: [],
    occasions: [],
    tones: [],
    topics: question.topics,
    suitability: question.suitability,
    reviewStatus: question.reviewStatus,
    primaryCollection: question.primaryCollection,
    ageBands: question.ageBands,
    safety: question.safety,
  }));
}

/**
 * QUESTIONS_DATABASE 导出供调用方兼容
 */
export const QUESTIONS_DATABASE: readonly Question[] = LOADED_QUESTIONS;
