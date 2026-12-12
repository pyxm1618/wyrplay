import "server-only";

import { and, asc, eq } from "drizzle-orm";
import {
  lockAccountSubject,
  requireActiveAccountSubject,
} from "@/platform/accounts/account-subject-commerce-fence";
import type { DatabaseClient, DatabaseTransaction } from "@/platform/database/client";
import { savedQuestions } from "@/platform/database/schema";
import { QUESTIONS_DATABASE } from "../data/questions";
import { savedQuestionCommand, type SavedQuestionCommand } from "../domain/saved-questions";

export const MAX_SAVED_QUESTIONS = 500;
export class SavedQuestionValidationError extends Error {}

const APPROVED_QUESTION_IDS: ReadonlySet<string> = new Set(
  QUESTIONS_DATABASE.filter((q) => q.reviewStatus === "approved").map((q) => q.id),
);

export async function listSavedQuestions(
  database: DatabaseClient | DatabaseTransaction,
  userId: string,
) {
  const rows = await database
    .select({ id: savedQuestions.questionId })
    .from(savedQuestions)
    .where(eq(savedQuestions.userId, userId))
    .orderBy(asc(savedQuestions.savedAt), asc(savedQuestions.questionId));
  return rows.map((row) => row.id);
}

export async function changeSavedQuestions(
  database: DatabaseClient,
  account: { userId: string; subjectId: string },
  command: SavedQuestionCommand,
) {
  const validated = savedQuestionCommand.parse(command);
  return database.transaction(async (transaction) => {
    const subject = await lockAccountSubject(transaction, account.subjectId);
    requireActiveAccountSubject(subject);
    if (subject.authUserId !== account.userId) throw new Error("saved question account mismatch");
    if (validated.action === "remove") {
      await transaction
        .delete(savedQuestions)
        .where(
          and(
            eq(savedQuestions.userId, account.userId),
            eq(savedQuestions.questionId, validated.id),
          ),
        );
    } else if (validated.action === "save") {
      if (!APPROVED_QUESTION_IDS.has(validated.id)) {
        throw new SavedQuestionValidationError("question_unavailable");
      }
      const existing = await listSavedQuestions(transaction, account.userId);
      if (new Set([...existing, validated.id]).size > MAX_SAVED_QUESTIONS) {
        throw new SavedQuestionValidationError("saved_question_limit_exceeded");
      }
      await transaction
        .insert(savedQuestions)
        .values([{ userId: account.userId, questionId: validated.id }])
        .onConflictDoNothing();
    } else {
      // import: 严格原子校验，绝不静默过滤不可用 ID 或静默截断超出容量的收藏，
      // 防止客户端清理 localStorage 时造成静默数据丢失。
      const uniqueIds = [...new Set(validated.ids)];
      if (uniqueIds.some((id) => !APPROVED_QUESTION_IDS.has(id))) {
        throw new SavedQuestionValidationError("question_unavailable");
      }
      const existing = await listSavedQuestions(transaction, account.userId);
      const existingSet = new Set(existing);
      const newIds = uniqueIds.filter((id) => !existingSet.has(id));
      if (existingSet.size + newIds.length > MAX_SAVED_QUESTIONS) {
        throw new SavedQuestionValidationError("saved_question_limit_exceeded");
      }
      if (newIds.length > 0) {
        await transaction
          .insert(savedQuestions)
          .values(newIds.map((questionId) => ({ userId: account.userId, questionId })))
          .onConflictDoNothing();
      }
    }
    return listSavedQuestions(transaction, account.userId);
  });
}
