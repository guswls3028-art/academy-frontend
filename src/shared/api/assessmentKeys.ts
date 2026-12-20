import type { getParentStudentId } from "./parentStudentSelection";

type Child = ReturnType<typeof getParentStudentId> | null;
type Viewer = "staff" | "student";
const weekly = (viewer: Viewer) => ["weekly-omr-report", viewer] as const;

export const assessmentKeys = {
  weekly,
  report: (viewer: Viewer, homework: number, enrollment: number) =>
    [...weekly(viewer), homework, enrollment] as const,
  mine: (user: number | undefined, child: Child) => ["weekly-omr-mine", user, child] as const,
  media: (homework: number, enrollment: number) => ["weekly-omr-media", homework, enrollment] as const,
  exam: (url: string, child: Child) => ["review-exam-report", url, child] as const,
  settings: (exam: number) => ["review-exam-settings", exam] as const,
  roster: (exam: number) => ["jsw-omr-roster", exam] as const,
  sessions: (date: string) => ["jsw-current-lecture-sessions", date] as const,
};
