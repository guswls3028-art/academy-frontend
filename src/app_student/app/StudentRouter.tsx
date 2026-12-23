/**
 * PATH: src/app_student/app/StudentRouter.tsx
 * 학생 앱 라우터 — 모바일 전용, 5탭(홈|영상|일정|알림|커뮤니티)
 */
import { Suspense } from "react";
import type { ComponentType } from "react";
import { lazyAppPage as lazy } from "@/auth/lazyAppPage";
import { Navigate, Route, Routes, useParams } from "react-router";
import StudentLayout from "@student/layout/StudentLayout";
import styles from "./StudentRouter.module.css";

const LazyDashboardPage = lazy(() => import("@student/domains/dashboard/pages/DashboardPage"));
const StudentMenuPage = lazy(() => import("@student/layout/StudentMenuPage"));
const VideoHomePage = lazy(() => import("@student/domains/video/pages/VideoHomePage"));
const CourseDetailPage = lazy(() => import("@student/domains/video/pages/CourseDetailPage"));
const VideoSessionDetailPage = lazy(() => import("@student/domains/video/pages/SessionDetailPage"));
const VideoPlayerPage = lazy(() =>
  import("@student/domains/video/pages/VideoPlayerPage").then((m) => ({ default: m.default }))
);

const SessionListPage = lazy(() => import("@student/domains/sessions/pages/SessionListPage"));
const SessionDetailPage = lazy(() => import("@student/domains/sessions/pages/SessionDetailPage"));

const ExamListPage = lazy(() => import("@student/domains/exams/pages/ExamListPage"));
const ExamDetailPage = lazy(() => import("@student/domains/exams/pages/ExamDetailPage"));
const ExamSubmitPage = lazy(() => import("@student/domains/exams/pages/ExamSubmitPage"));
const ExamResultPage = lazy(() => import("@student/domains/exams/pages/ExamResultPage"));
const SubmitHubPage = lazy(() => import("@student/domains/submit/pages/SubmitHubPage"));
const StudentSurveysPage = lazy(() => import("@student/domains/surveys/StudentSurveysPage"));
const StudentSurveyDetailPage = lazy(() => import("@student/domains/surveys/StudentSurveysPage").then((module) => ({ default: module.StudentSurveyDetailPage })));
const SubmitScorePage = lazy(() => import("@student/domains/submit/pages/SubmitScorePage"));
const SchoolReportEntryPage = lazy(() => import("@student/domains/submit/pages/SchoolReportEntryPage"));
const WrongReportsPage = lazy(() => import("@student/domains/submit/pages/WrongReportsPage"));
const SubmitAssignmentPage = lazy(() => import("@student/domains/submit/pages/SubmitAssignmentPage"));
const MyInventoryPage = lazy(() => import("@student/domains/inventory/pages/MyInventoryPage"));

const ReviewMessagesPage = lazy(() => import("../domains/community/pages/ReviewMessagesPage"));
const GradesPage = lazy(() => import("@student/domains/grades/pages/GradesPage"));
const ParentWeeklyReportPage = lazy(() => import("@student/domains/grades/pages/ParentWeeklyReportPage"));
const ProfilePage = lazy(() => import("@student/domains/profile/pages/ProfilePage"));
const CommunityPage = lazy(() => import("@student/domains/community/pages/CommunityPage"));
const NoticesPage = lazy(() => import("@student/domains/notices/pages/NoticesPage"));
const NoticeDetailPage = lazy(() => import("@student/domains/notices/pages/NoticeDetailPage"));
const NotificationsPage = lazy(() => import("@student/domains/notifications/pages/NotificationsPage"));
const ClinicIDCardPage = lazy(() => import("@student/domains/clinic-idcard/pages/ClinicIDCardPage"));
const ClinicPage = lazy(() => import("@student/domains/clinic/pages/ClinicPage"));
const AttendancePage = lazy(() => import("@student/domains/attendance/pages/AttendancePage"));
const QrScanPage = lazy(() => import("@student/domains/attendance/pages/QrScanPage"));
const StudentFeesPage = lazy(() => import("@student/domains/fees/pages/StudentFeesPage"));
import { useFeesEnabled } from "@/shared/hooks/useFeesEnabled";
import { useProgram } from "@/shared/program";
function StudentFeesGate() {
  const { isLoading } = useProgram();
  const enabled = useFeesEnabled();
  if (isLoading) return <StudentRouteFallback />;
  if (!enabled) return <Navigate to="/student" replace />;
  return <Suspense fallback={<StudentRouteFallback />}><StudentFeesPage /></Suspense>;
}
const StudentSettingsPage = lazy(() => import("@student/domains/settings/pages/StudentSettingsPage"));
const GuidePage = lazy(() => import("@student/domains/guide/pages/GuidePage"));

/** /student/grades/exams/:examId → /student/exams/:examId/result redirect */
function GradeDetailRedirect() {
  const { examId } = useParams();
  return <Navigate to={`/student/exams/${examId}/result`} replace />;
}

/** Suspense fallback: 로딩 중 표시 (가벼운 UI로 첫 페인트 빠르게) */
function StudentRouteFallback() {
  return (
    <div
      role="status"
      aria-label="불러오는 중"
      className={styles.routeFallback}
    >
      불러오는 중…
    </div>
  );
}

export default function StudentRouter({ loadedDashboard }: { loadedDashboard?: ComponentType } = {}) {
  const DashboardPage = loadedDashboard ?? LazyDashboardPage;
  return (
    <Suspense fallback={<StudentRouteFallback />}>
    <Routes>
      <Route element={<StudentLayout />}>
        <Route index element={<Navigate to="/student/dashboard" replace />} />

        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="menu" element={<StudentMenuPage />} />
        <Route path="video" element={<VideoHomePage />} />
        <Route path="video/courses/public" element={<CourseDetailPage />} />
        <Route path="video/courses/:lectureId" element={<CourseDetailPage />} />
        <Route path="video/sessions/:sessionId" element={<VideoSessionDetailPage />} />
        <Route path="video/play" element={<VideoPlayerPage />} />

        <Route path="sessions" element={<SessionListPage />} />
        <Route path="sessions/:sessionId" element={<SessionDetailPage />} />

        <Route path="submit" element={<SubmitHubPage />} />
        <Route path="surveys" element={<StudentSurveysPage />} />
        <Route path="surveys/:surveyId" element={<StudentSurveyDetailPage />} />
        <Route path="submit/score" element={<SubmitScorePage />} />
        <Route path="submit/school-report" element={<SchoolReportEntryPage />} />
        <Route path="submit/assignment" element={<SubmitAssignmentPage />} />
        <Route path="submit/wrong-notes" element={<WrongReportsPage />} />
        <Route path="inventory" element={<MyInventoryPage />} />
        <Route path="exams" element={<ExamListPage />} />
        <Route path="exams/:examId" element={<ExamDetailPage />} />
        <Route path="exams/:examId/submit" element={<ExamSubmitPage />} />
        <Route path="exams/:examId/result" element={<ExamResultPage />} />

        <Route path="grades" element={<GradesPage />} />
        <Route path="weekly-reports/:sessionId" element={<ParentWeeklyReportPage />} />
        <Route path="grades/all" element={<Navigate to="/student/grades" replace />} />
        <Route path="grades/exams/:examId" element={<GradeDetailRedirect />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<StudentSettingsPage />} />
        <Route path="messages" element={<ReviewMessagesPage />} />
        <Route path="community" element={<CommunityPage />} />
        <Route path="qna" element={<CommunityPage />} /> {/* /qna → 커뮤니티 QnA 탭 */}
        <Route path="notices" element={<NoticesPage />} />
        <Route path="notices/:id" element={<NoticeDetailPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="idcard" element={<ClinicIDCardPage />} />
        <Route path="clinic" element={<ClinicPage />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="attendance/scan" element={<QrScanPage />} />
        <Route path="fees" element={<StudentFeesGate />} />
        <Route path="guide" element={<GuidePage />} />
      </Route>

      <Route path="*" element={<Navigate to="/student" replace />} />
    </Routes>
    </Suspense>
  );
}
