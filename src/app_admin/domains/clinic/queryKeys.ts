export const clinicQueryKeys = {
  bookingPrompt: (id: number) => ["clinic", "booking-prompt", id] as const,
  availability: (sessionId: number | null) => ["clinic", "availability", sessionId] as const,
  participants: ["clinic-participants"] as const,
  participantsList: (params: object) => ["clinic-participants", params] as const,
  targets: ["clinic-targets"] as const,
  targetsBySection: (sectionId: number | null) => ["clinic-targets", sectionId] as const,
  targetsFiltered: (params?: { section_id?: number; include_resolved?: boolean }) =>
    ["clinic-targets", params?.section_id ?? null, params?.include_resolved === true] as const,
  settings: ["clinic-settings"] as const,
  sessionsTree: ["clinic-sessions-tree"] as const,
  sessionsTreeByMonth: (year: number, month: number) => ["clinic-sessions-tree", year, month] as const,
  sessionsTreeImport: (from: string, to: string, scope: "import" | "import-current") =>
    ["clinic-sessions-tree", from, to, scope] as const,
  sessionsMonth: ["clinic-sessions-month"] as const,
  sessionsMonthRange: (from: string, to: string) => ["clinic-sessions-month", from, to] as const,
  notificationCounts: ["admin", "notification-counts"] as const,
  participantNotifications: (participantId: number | null) =>
    ["clinic", "participant-notifications", participantId] as const,
  studentSearch: (q: string) => ["clinic-student-search", q] as const,
  studentsPaginated: (page: number, search: string, ordering: string) =>
    ["clinic-students-paginated", page, search, ordering] as const,
  allSections: ["all-sections"] as const,
  regularSections: ["clinic-sections-regular"] as const,
  lecturesForFilter: ["lectures-for-clinic-filter"] as const,
  me: ["clinic-me"] as const,
};
