// PATH: src/app_admin/domains/results/queryKeys.ts

export const adminResultsQueryKeys = {
  landingStats: ["admin-results-landing-stats"] as const,
  studentPerformance: (period: number | "all", lectureId: number | null, filters: object) =>
    ["admin-results-student-performance", period, lectureId, filters] as const,
  lectures: ["admin-results-lectures"] as const,
  lectureSessionsAll: ["lecture-sessions-all"] as const,

  adminExamResultsRoot: (examId: number) => ["admin-exam-results", examId] as const,
  adminExamResults: (examId: number | null | undefined, lectureId?: number | null) =>
    ["admin-exam-results", examId, lectureId ?? "all"] as const,
  adminExamDetail: (examId: number | null | undefined, enrollmentId?: number | null) =>
    enrollmentId == null ? ["admin-exam-detail", examId] as const : ["admin-exam-detail", examId, enrollmentId] as const,
  adminExamSummary: (examId: number | null | undefined) => ["admin-exam-summary", examId] as const,
  examQuestionStats: (examId: number | null | undefined) => ["exam-question-stats", examId] as const,
  examQuestions: (examId: number | null | undefined) => ["exam-questions", examId] as const,
  manualGradeSheet: (examId: number) =>
    ["manual-grade-sheet", examId] as const,
  examResultImport: (examId: number) => ["exam-result-import", examId] as const,
  myExamResult: (examId: number) => ["my-exam-result", examId] as const,

  examAttempts: (examId: number, enrollmentId: number) => ["exam-attempts", examId, enrollmentId] as const,
  attemptHistoryExam: (examId: number, enrollmentId: number) => ["attempt-history", "exam", examId, enrollmentId] as const,
  wrongNotes: (
    enrollmentId: number,
    scope: "exam" | "lecture",
    examId: number | undefined,
    fromSessionOrder?: number,
    toSessionOrder?: number,
  ) => [
    "wrong-notes",
    enrollmentId,
    scope,
    examId,
    fromSessionOrder,
    toSessionOrder,
  ] as const,
  wrongNotesEnrollment: (enrollmentId: number) =>
    ["wrong-notes", enrollmentId] as const,
  studentWrongNoteSources: (studentId: number) =>
    ["student-wrong-note-sources", studentId] as const,
  studentWrongNotePreview: (studentId: number, selectionToken: string) =>
    ["student-wrong-note-preview", studentId, selectionToken] as const,
  wrongNoteDocument: (jobId: number | null) =>
    ["wrong-note-document", jobId] as const,

  omrReviewList: (examId: number, sessionId?: number) =>
    ["omr-review-list", examId, ...(sessionId === undefined ? [] : [sessionId])] as const,
  omrReviewHistory: (examId: number, id: number | null, sessionId?: number) =>
    ["omr-review-list", examId, ...(sessionId === undefined ? [] : [sessionId]), "history", id] as const,
  omrReviewIssues: (examId: number) => ["omr-review-issues", examId] as const,
  omrReviewIssuesPages: (examId: number, sessionId?: number) =>
    ["omr-review-issues", examId, "pages", ...(sessionId === undefined ? [] : [sessionId])] as const,
  omrReviewIssuesSummary: (examId: number, sessionId?: number) =>
    ["omr-review-issues", examId, "summary", ...(sessionId === undefined ? [] : [sessionId])] as const,
  omrReviewIssuesFocus: (examId: number, submissionId: number | undefined, sessionId?: number) =>
    ["omr-review-issues", examId, "focus", submissionId, ...(sessionId === undefined ? [] : [sessionId])] as const,
  omrReviewDetail: (submissionId: number | null | undefined) => ["omr-review-detail", submissionId] as const,
  omrCandidates: (type: "exam" | "homework", id: number, sessionId: number | undefined, unmatchedOnly: boolean, q: string) =>
    ["omr-candidates", type, id, sessionId, unmatchedOnly, q] as const,

  sessionScores: ["session-scores"] as const,
  clinicTargets: ["clinic-targets"] as const,
};
