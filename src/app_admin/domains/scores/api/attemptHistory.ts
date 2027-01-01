// PATH: src/app_admin/domains/scores/api/attemptHistory.ts
/**
 * 시험/과제 시도 히스토리 API
 * - 드로어에서 1차, 2차, 3차... 차수별 이력 + 재시도 입력 지원
 */
import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";

export type SittingSession = components["schemas"]["SittingSession"];
export type ExamSitting = components["schemas"]["Sitting"] & {
  kind: "unconfirmed" | "single" | "joint";
};

export type AttemptScope = { tenant: string; generation: string; userId: number; role: string };

export type AttemptEntry = {
  attempt_id?: number;
  sitting?: ExamSitting;
  attempt_index: number;
  score: number | null;
  max_score?: number | null;
  pass_score?: number | null;
  passed: boolean | null;
  at: string | null;
  source: "grade" | "clinic";
  meta_status?: string | null;
};

export type AttemptHistoryResponse = {
  source_type: "exam" | "homework";
  source_id: number;
  source_title: string;
  pass_score: number | null;
  max_score: number;
  attempts: AttemptEntry[];
  clinic_link_id: number | null;
  resolved: boolean | null;
};

export async function fetchAttemptHistory(params: {
  enrollment_id: number;
  exam_id?: number;
  homework_id?: number;
}, scope: AttemptScope | null, signal?: AbortSignal): Promise<AttemptHistoryResponse> {
  const res = await api.get<AttemptHistoryResponse>("/results/admin/attempt-history/", {
    ...(scope ? createAuthSessionBoundConfig(scope.generation, signal, scope.tenant) : { signal }),
    params,
  });
  return res.data;
}

export async function recordExamSitting(
  scope: AttemptScope, examId: number, enrollmentId: number, attemptId: number,
  sessionIds: number[], revision: string,
) {
  const res = await api.post<components["schemas"]["ConfirmedSitting"]>(
    `/results/admin/exams/${examId}/enrollments/${enrollmentId}/attempts/${attemptId}/sitting/`,
    { session_ids: sessionIds, revision, confirmed: true } satisfies components["schemas"]["SittingSelectionRequest"],
    createAuthSessionBoundConfig(scope.generation, undefined, scope.tenant),
  );
  return res.data;
}
