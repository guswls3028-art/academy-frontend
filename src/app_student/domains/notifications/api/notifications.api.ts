/**
 * 학생 앱 알림 API
 * 클리닉 예약 승인, QnA·상담 답변, 새 성적 알림 카운트 조회.
 * (영상 알림은 백엔드 ready_at 시그널 부재로 보류)
 */
import { fetchMyClinicBookingRequests, type ClinicBookingRequest } from "@student/domains/clinic/api/clinicBooking.api";
import { fetchMyQuestions, fetchMyCounselRequests, type PostEntity } from "@student/domains/community/api/community.api";
import { fetchMyGradeRows, fetchMyGradesSummary, type MyExamGradeSummary } from "@student/domains/grades/api/grades.api";
import { getSeenNotificationIds } from "../hooks/useSeenNotifications";
import type { QueryClient } from "@tanstack/react-query";
import { studentQueryKeys } from "@student/shared/api/queryKeys";

export type NotificationCounts = {
  clinic: number;
  qna: number;
  counsel: number;
  video: number;
  grade: number;
  total: number;
};

export type FetchNotificationCountsOptions = {
  /** 프로필 id. 전달 시 QnA·상담 질문 조회 가능 */
  profileId: number;
  queryClient: QueryClient;
  recovering?: boolean;
  fullGradeBoard?: boolean;
};

export const NOTIFICATION_COUNTS_REFRESH_INTERVAL_MS = 60_000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Badge and list must agree on which dated activities are visible. */
export function recentActivity(
  now: number,
  bookings: ClinicBookingRequest[] = [],
  questions: PostEntity[] = [],
  counsel: PostEntity[] = [],
  exams: MyExamGradeSummary[] = [],
) {
  const cutoff = now - SEVEN_DAYS_MS;
  const recent = (date?: string | null) => !!date && Date.parse(date) > cutoff;
  const answered = (post: PostEntity) =>
    (post.replies_count ?? 0) > 0 && recent(post.updated_at ?? post.created_at);
  return {
    approvedClinicBookings: bookings.filter(b =>
      b.status === "booked" && recent(b.status_changed_at ?? b.updated_at ?? b.created_at)),
    answeredQnaPosts: questions.filter(answered),
    answeredCounselPosts: counsel.filter(answered),
    newGrades: exams.filter(e => e.meta_status !== "NOT_SUBMITTED" && recent(e.submitted_at)),
  };
}

export async function fetchNotificationCounts(
  options: FetchNotificationCountsOptions
): Promise<NotificationCounts> {
  const staleTime = options.recovering ? NOTIFICATION_COUNTS_REFRESH_INTERVAL_MS : 30_000;
  // Badge and list share in-flight requests and fresh data. The 50-item notification
  // slices have their own keys so they cannot replace the full community lists.
  const cached = <T,>(queryKey: readonly string[], queryFn: () => Promise<T>) =>
    options.queryClient.fetchQuery({ queryKey, queryFn, staleTime, retry: false });

  const [clinicBookings, questions, counselRequests, gradesSummary] = await Promise.all([
    cached(studentQueryKeys.clinicBookings, fetchMyClinicBookingRequests),
    cached(studentQueryKeys.notificationQuestions, () => fetchMyQuestions(options.profileId, 50)),
    cached(studentQueryKeys.notificationCounsel, () => fetchMyCounselRequests(options.profileId, 50)),
    options.fullGradeBoard
      ? cached(studentQueryKeys.gradesSummary, fetchMyGradesSummary)
      : cached(studentQueryKeys.gradeRows, fetchMyGradeRows),
  ]);

  const activity = recentActivity(Date.now(), clinicBookings, questions, counselRequests, gradesSummary.exams);
  const seen = getSeenNotificationIds(options.profileId);
  const clinic = activity.approvedClinicBookings.filter(b => !seen.has(`clinic:${b.id}`)).length;
  const qna = activity.answeredQnaPosts.filter(p => !seen.has(`qna:${p.id}`)).length;
  const counsel = activity.answeredCounselPosts.filter(p => !seen.has(`counsel:${p.id}`)).length;
  const grade = activity.newGrades.filter(e => !seen.has(`grade:${e.exam_id}`)).length;

  const total = clinic + qna + counsel + grade;
  return { clinic, qna, counsel, video: 0, grade, total };
}
