// PATH: src/app_student/shared/api/queryKeys.ts

const gradesSummary = ["student", "grades", "summary"] as const;

export const studentQueryKeys = {
  me: ["student", "me"] as const,
  wrongReports: (tenant: string | null | undefined, user?: number, role?: string | null, child?: number | null, session?: number | null) =>
    ["student", "wrong-reports", tenant, user, role, child, session] as const,
  notificationCounts: ["student", "notifications", "counts"] as const,
  clinicBookings: ["student", "clinic", "bookings"] as const,
  clinicIdcard: ["student", "clinic", "idcard"] as const,
  qnaQuestions: ["student", "qna", "questions"] as const,
  notificationQuestions: ["student", "qna", "questions", "notifications"] as const,
  counselRequests: ["student", "counsel", "requests"] as const,
  notificationCounsel: ["student", "counsel", "requests", "notifications"] as const,
  gradesSummary,
  gradeRows: [...gradesSummary, "rows"] as const,
  gradesAnalytics: ["student", "grades", "analytics"] as const,
  gradesRoot: ["student", "grades"] as const,
  homeworkMedia: (homeworkId?: number, enrollmentId?: number) =>
    ["student-homework-media", homeworkId, enrollmentId] as const,
  homeworkMediaPreview: (homeworkId: number, enrollmentId: number, mediaId: string) =>
    ["student-homework-media-preview", homeworkId, enrollmentId, mediaId] as const,
  dashboard: ["student-dashboard"] as const,
  communityUnread: ["student", "community-unread"] as const,
  inventoryRoot: ["student-inventory"] as const,
  reportPhoto: (childId: number, period: string) => ["student", "school-report", childId, period, "receipt"] as const,
  inventory: (ps: string, selectedStudentId?: number) =>
    ["student-inventory", selectedStudentId ?? null, ps] as const,
  storageQuota: (selectedStudentId?: number) =>
    ["storage-quota", selectedStudentId ?? null] as const,
  attendanceSummary: ["student", "attendance", "summary"] as const,
  notices: ["student-notices"] as const,
  notice: (noticeId: number | null) => ["student-notice", noticeId] as const,
  feesInvoices: (studentId: number | null) =>
    ["student", "fees", "invoices", studentId] as const,
  feesInvoice: (studentId: number | null, invoiceId: number | null) =>
    ["student", "fees", "invoices", studentId, invoiceId] as const,
  feesPayments: (studentId: number | null) =>
    ["student", "fees", "payments", studentId] as const,
  examsRoot: ["student", "exams"] as const,
  examsList: (params?: { session_id?: number; include_upcoming?: boolean }) =>
    ["student", "exams", params ?? {}] as const,
};
