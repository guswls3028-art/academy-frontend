// PATH: src/app_admin/domains/dashboard/queryKeys.ts

export const adminDashboardQueryKeys = {
  todayClasses: (day: string) => ["dashboard-today-classes", day] as const,
  pendingQuestions: ["dashboard-pending-questions"] as const,
  lectures: ["dashboard-lectures"] as const,
  exams: ["dashboard-exams"] as const,
  recentSubmissions: ["dashboard-recent-submissions"] as const,
};
