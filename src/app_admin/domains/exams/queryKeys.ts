// PATH: src/app_admin/domains/exams/queryKeys.ts

import { assessmentQueryKeys } from "@/shared/api/queryKeys/assessments";
import { submissionsQueryKeys } from "@/shared/api/queryKeys/submissions";
import type { QueryClient } from "@tanstack/react-query";

export function invalidateExamPolicyConsumers(client: QueryClient) {
  return client.invalidateQueries({ predicate: (query) =>
    ["session-scores", "admin-session-exams", "session-exams-summary", "admin-exam-results",
      "admin-exams", "exam-detail", "templates-with-usage"].includes(String(query.queryKey[0])),
  });
}

export const adminExamsQueryKeys = {
  adminExamsLectures: assessmentQueryKeys.allLectures,
  lectureSessionsAll: assessmentQueryKeys.allLectureSessions,
  adminExamsForSession: (sessionId: number | null | undefined) => ["admin-exams", sessionId] as const,

  examDetail: (examId: number | null | undefined) => ["exam-detail", examId] as const,
  adminExam: (examId: number | null | undefined) => ["admin-exam", examId] as const,
  examAssets: (examId: number | null | undefined) => ["exam-assets", examId] as const,
  imagePreview: (examId: number, itemId: number, version: string, kind: "problem" | "explanation") =>
    ["exam-image-preview", examId, itemId, version, kind] as const,
  questionImages: (examId: number) => ["exam-question-images", examId] as const,
  segmentationReview: (examId: number) => ["exam-segmentation-review", examId] as const,
  examEnrollment: (examId: number | undefined, sessionId: number | undefined) =>
    ["exam-enrollment", examId, sessionId] as const,
  examLectureAssignments: (examId: number | null | undefined) =>
    ["exam-lecture-assignments", examId] as const,
  examAssignmentLectures: () => ["exam-assignment-lectures"] as const,
  examAssignmentSessions: (lectureId: number | null) =>
    ["exam-assignment-sessions", lectureId] as const,
  examOnlineAccess: (examId: number) => ["exam-online-access", examId] as const,
  examEnrollmentRoot: (examId: number) => ["exam-enrollment", examId] as const,

  adminExamSummary: (examId: number) => ["admin-exam-summary", examId] as const,
  adminExamResultsRoot: (examId: number) => ["admin-exam-results", examId] as const,
  adminExamDetailRoot: (examId: number) => ["admin-exam-detail", examId] as const,
  sessionScoresRoot: () => ["session-scores"] as const,
  clinicTargetsRoot: () => ["clinic-targets"] as const,
  adminExamResults: (examId: number, lectureId?: number | null) =>
    ["admin-exam-results", examId, lectureId ?? "all"] as const,
  typeLibrary: (examId: number, revision: number) => ["question-type-library", examId, revision] as const,
  typeLinks: (examId: number, revision: number) => ["question-type-links", examId, revision] as const,
  questionTypes: (examId: number, lectureId: number, enrollmentId: number | null) =>
    ["exam-question-types", examId, lectureId, enrollmentId] as const,
  choiceAnalysis: (examId: number, lectureId: number) => ["exam-choice-analysis", examId, lectureId] as const,
  examAnalysisInsights: (examId: number, lectureId: number | null) =>
    ["admin-exam-results", examId, "analysis-insights", lectureId ?? "all"] as const,
  examQuestionStats: (examId: number, lectureId?: number | null) =>
    ["exam-question-stats", examId, lectureId ?? "all"] as const,
  examSubmissions: (examId: number) => ["exam-submissions", examId] as const,
  omrUploadLedger: (examId: number) =>
    ["exam-submissions", examId, "omr-upload-ledger"] as const,

  examQuestions: (examId: number | null | undefined) => ["exam-questions", examId] as const,
  omrEssayScoreMarks: (examId: number) => ["omr-essay-score-marks", examId] as const,
  answerKey: (examId: number | null | undefined) => ["answer-key", examId] as const,
  examExplanations: (examId: number | null | undefined) => ["exam-explanations", examId] as const,

  templateBundles: ["template-bundles"] as const,
  templatesWithUsage: ["templates-with-usage"] as const,
  lecturesForOmr: ["lectures-for-omr"] as const,
  sessionsForOmr: (lectureId: number) => ["sessions-for-omr", lectureId] as const,

  adminSubmissions: submissionsQueryKeys.adminSubmissions,
  adminPendingSubmissions: submissionsQueryKeys.adminPending,
};
