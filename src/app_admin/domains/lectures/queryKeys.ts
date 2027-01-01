// PATH: src/app_admin/domains/lectures/queryKeys.ts

import { attendanceQueryKeys } from "@/shared/api/queryKeys/attendance";

export const adminLectureQueryKeys = {
  lectures: ["lectures"] as const,
  lecture: (lectureId: number | null | undefined) => ["lecture", lectureId] as const,
  lectureInstructorOptions: ["lecture-instructor-options"] as const,
  lectureSessions: ["lecture-sessions"] as const,
  lectureSessionsForLecture: (lectureId: number | null | undefined) => ["lecture-sessions", lectureId] as const,
  wrongNoteRange: (scope: string, from: number, to: number) => ["wrong-note-range", scope, from, to] as const,
  wrongNoteBatch: (scope: string, id: number) => ["wrong-note-batch", scope, id] as const,
  sessionsForLecture: (lectureId: number | null | undefined) => ["sessions", lectureId] as const,
  sessionDetail: (sessionId: number | null | undefined) => ["session-detail", sessionId] as const,

  attendance: (sessionId: number, page: number, search: string, status: string, ordering: string, schedule?: string) =>
    ["attendance", sessionId, page, search, status, ordering, schedule ?? 'all'] as const,
  attendanceForSession: (sessionId: number | null | undefined) => ["attendance", sessionId] as const,
  attendanceForPdf: (sessionId: number | null | undefined) => ["attendance-for-pdf", sessionId] as const,
  attendanceForPdfScope: (sessionId: number, schedule: string | undefined) =>
    ["attendance-for-pdf", sessionId, schedule ?? 'all'] as const,
  attendanceMatrix: (lectureId: number | null | undefined) => ["attendance-matrix", lectureId] as const,
  attendanceEnrolledIds: attendanceQueryKeys.enrolledIds,

  lectureSections: (lectureId: number | null | undefined) => ["lecture-sections", lectureId] as const,
  sectionAssignments: (lectureId: number | null | undefined) => ["section-assignments", lectureId] as const,
  lectureEnrollments: (lectureId: number | null | undefined) => ["lecture-enrollments", lectureId] as const,
  sessionEnrollments: (sessionId: number | null | undefined) => ["session-enrollments", sessionId] as const,

  sessionRosterAttendance: (sessionId: number) => [...attendanceQueryKeys.enrolledIds(sessionId), "registration"] as const,
  sessionRosterSection: (lectureId: number, section: number | null | undefined, type?: string | null) =>
    ["session-roster-section", lectureId, section, type] as const,
  olderSessionRoster: (lectureId: number, sessionId: number, earlierIds: number[]) =>
    ["session-roster-older", lectureId, sessionId, earlierIds] as const,
  sessionVideos: (sessionId: number | null | undefined) => ["session-videos", sessionId] as const,
  courseImportPreview: (scope: string | null, previewId: string) => ["course-import-preview", scope, previewId] as const,
  lectureEnrollStudents: (lectureId: number, search: string, page: number, filters: object = {}) =>
    ["lecture-enroll-students", lectureId, search, page, filters] as const,
  sessionEnrollModalStudents: ["session-enroll-modal-students"] as const,
  sessionEnrollModalStudentsList: (
    search: string,
    filters: object,
    sort: string,
    page: number,
  ) => ["session-enroll-modal-students", search, filters, sort, page] as const,
};
