/**
 * 알림 페이지 — 클리닉 예약 승인, QnA 답변, 새 영상, 새 성적 등
 * 
 * 최적화:
 * - 알림 카운트와 실제 데이터를 동일한 쿼리 키로 공유하여 중복 호출 방지
 * - 로딩 상태 및 에러 처리 개선
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import { useNotificationCounts } from "../hooks/useNotificationCounts";
import { recentActivity } from "../api/notifications.api";
import { useMarkNotificationsSeen } from "../hooks/useSeenNotifications";
import { fetchMyClinicBookingRequests } from "@student/domains/clinic/api/clinicBooking.api";
import { fetchMyQuestions, fetchMyCounselRequests } from "@student/domains/community/api/community.api";
import { fetchMyProfile } from "@student/domains/profile/api/profile.api";
import { fetchMyGradeRows } from "@student/domains/grades/api/grades.api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import { IconChevronRight, IconClinic, IconNotice } from "@student/shared/ui/icons/Icons";
import EmptyState from "@student/layout/EmptyState";
import { formatYmd } from "@student/shared/utils/date";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { useJeongseongwonProgram } from "@/shared/program";
import { useFeesEnabled } from "@/shared/hooks/useFeesEnabled";
import { familyPayments, recentPayments } from "@student/shared/api/familyPayments";
import useAuth from "@/auth/hooks/useAuth";
import { isStudentSupportWindow } from "@/shared/auth/supportPreviewSession";
import { schoolReportPeriodLabel, studentSchoolReportLink } from "@/shared/product/schoolReports/period";
import { fetchSchoolReportNotifications, markSchoolReportNotificationRead, schoolReportNotificationsKey } from "../api/schoolReportNotifications";
import styles from "./NotificationsPage.module.css";

export default function NotificationsPage() {
  return (
    <StudentPageShell title="알림">
      <SchoolReportRequests />
      <PaymentActivity />
      <ActivityNotifications />
    </StudentPageShell>
  );
}

function PaymentActivity() {
  const { user } = useAuth();
  const feesEnabled = useFeesEnabled();
  const jsw = useJeongseongwonProgram();
  const child = getParentStudentId();
  const enabled = jsw && feesEnabled && !isStudentSupportWindow()
    && (user?.tenantRole === "student" || (user?.tenantRole === "parent" && child != null));
  const query = useQuery({
    ...familyPayments(child),
    enabled,
    refetchOnMount: "always",
    refetchInterval: 60_000,
  });
  if (!enabled) return null;
  if (query.isPending || !query.isFetchedAfterMount) return <p role="status">납부 내역을 확인하고 있습니다.</p>;
  if (query.isError) return (
    <div className={styles.schoolReportRequests}>
      <p role="status">납부 내역을 불러오지 못했습니다.</p>
      <button type="button" className="stu-btn stu-btn--secondary" onClick={() => void query.refetch()}>
        납부 내역 다시 불러오기
      </button>
    </div>
  );
  const items = recentPayments(query.data, query.dataUpdatedAt);
  if (!items.length) return null;
  return <div className={styles.schoolReportRequests}>
    <NotificationSection icon={<IconNotice className={styles.sectionIcon} />} title="최근 7일 납부 확인" count={items.length}>
      {items.map(item => (
        <NotificationLink key={item.id} to="/student/fees" title="납부가 확인되었습니다"
          meta={new Date(item.paid_at).toLocaleDateString("ko-KR") + " · 수납/결제 내역 보기"} />
      ))}
    </NotificationSection>
  </div>;
}

function SchoolReportRequests() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const readOnly = isStudentSupportWindow();
  const enabled = user?.tenantRole === "student" && !readOnly;
  const requests = useQuery({
    queryKey: schoolReportNotificationsKey,
    queryFn: ({ signal }) => fetchSchoolReportNotifications(signal),
    enabled,
  });
  if (!enabled || requests.isPending) return null;
  if (requests.isError) {
    return (
      <div className={styles.schoolReportRequests}>
        <p role="status">성적표 제출 요청을 불러오지 못했습니다.</p>
        <button className="stu-btn stu-btn--secondary" type="button" onClick={() => void requests.refetch()}>
          제출 요청 다시 불러오기
        </button>
      </div>
    );
  }
  if (requests.data.length === 0) return null;
  return (
    <div className={styles.schoolReportRequests}>
      <NotificationSection icon={<IconNotice className={styles.sectionIcon} />} title="성적표 제출 요청" count={requests.data.length}>
        {requests.data.map(({ id, period, read, requireEvidence }) => (
          <NotificationLink
            key={id}
            to={studentSchoolReportLink(period)}
            title={`${period.academic_year}학년도 ${schoolReportPeriodLabel(period)} 성적표 제출`}
            meta={(read ? "" : "새 요청 · ") + (requireEvidence ? "사진·PDF 원본 필수" : "성적표 열기")}
            onOpen={read ? undefined : () => {
              void markSchoolReportNotificationRead(id).then(() => {
                void qc.invalidateQueries({ queryKey: schoolReportNotificationsKey });
                void qc.invalidateQueries({ queryKey: studentQueryKeys.communityUnread });
              }).catch(() => {
                void qc.invalidateQueries({ queryKey: schoolReportNotificationsKey });
              });
            }}
          />
        ))}
      </NotificationSection>
    </div>
  );
}

function ActivityNotifications() {
  const qc = useQueryClient();
  const { isLoading: countsLoading, isError: countsError, dataUpdatedAt } = useNotificationCounts();
  const [openedAt] = useState(Date.now);

  const { data: clinicBookings, isLoading: clinicLoading, isError: clinicError } = useQuery({
    queryKey: studentQueryKeys.clinicBookings,
    queryFn: fetchMyClinicBookingRequests,
    staleTime: 30000,
  });

  const { data: profile, isLoading: profileLoading, isError: profileError } = useQuery({
    queryKey: studentQueryKeys.me, queryFn: fetchMyProfile, staleTime: 30_000,
  });

  const { data: myQnaQuestions, isLoading: qnaLoading, isError: qnaError } = useQuery({
    queryKey: studentQueryKeys.notificationQuestions,
    queryFn: () => fetchMyQuestions(profile!.id, 50),
    enabled: profile?.id != null,
    staleTime: 30000,
  });

  const { data: myCounselRequests, isLoading: counselLoading, isError: counselError } = useQuery({
    queryKey: studentQueryKeys.notificationCounsel,
    queryFn: () => fetchMyCounselRequests(profile!.id, 50),
    enabled: profile?.id != null,
    staleTime: 30000,
  });

  const { data: gradesSummary, isLoading: gradesLoading, isError: gradesError } = useQuery({
    queryKey: studentQueryKeys.gradeRows,
    queryFn: fetchMyGradeRows,
    staleTime: 30000,
  });

  const isLoading = profileLoading || countsLoading || clinicLoading || qnaLoading || counselLoading || gradesLoading;
  const isError = profileError || countsError || clinicError || qnaError || counselError || gradesError;
  // Use the existing count refresh to age out rows even if source data is unchanged.
  const { approvedClinicBookings, answeredQnaPosts, answeredCounselPosts, newGrades } = useMemo(
    () => recentActivity(Math.max(openedAt, dataUpdatedAt), clinicBookings, myQnaQuestions, myCounselRequests, gradesSummary?.exams),
    [openedAt, dataUpdatedAt, clinicBookings, myQnaQuestions, myCounselRequests, gradesSummary?.exams],
  );

  const hasNotifications =
    approvedClinicBookings.length > 0 ||
    answeredQnaPosts.length > 0 ||
    answeredCounselPosts.length > 0 ||
    newGrades.length > 0;

  const seenItems = useMemo(() => [
    ...approvedClinicBookings.map((booking) => ({ type: "clinic", id: booking.id })),
    ...answeredQnaPosts.map((post) => ({ type: "qna", id: post.id })),
    ...answeredCounselPosts.map((post) => ({ type: "counsel", id: post.id })),
    ...newGrades.map((exam) => ({ type: "grade", id: exam.exam_id })),
  ], [approvedClinicBookings, answeredQnaPosts, answeredCounselPosts, newGrades]);

  // 알림 페이지 진입 시 현재 보이는 항목들을 "읽음" 처리
  const markSeen = useMarkNotificationsSeen(profile?.id ?? null);
  const markedRef = useRef<string>("");
  useEffect(() => {
    if (isLoading || isError || profile?.id == null) return;
    if (seenItems.length === 0) return;
    // 동일 항목 세트면 중복 호출 방지
    const key = `${profile.id}:` + seenItems.map((item) => `${item.type}:${item.id}`).join(",");
    if (key === markedRef.current) return;
    markedRef.current = key;
    markSeen(seenItems);
  }, [isLoading, isError, profile?.id, seenItems, markSeen]);

  if (isLoading) {
    return (
      <div className={styles.loadingStack}>
        <div className={`stu-skel ${styles.skelTitle}`} />
        <div className={`stu-skel ${styles.skelCard}`} />
        <div className={`stu-skel ${styles.skelCard}`} />
        <div className={`stu-skel ${styles.skelCard}`} />
      </div>
    );
  }

  if (isError) {
    return (
      <EmptyState
        title="알림을 불러오지 못했습니다"
        description="네트워크 연결을 확인하고 잠시 후 다시 시도해 주세요."
        onRetry={() => {
          qc.invalidateQueries({ queryKey: studentQueryKeys.clinicBookings });
          qc.invalidateQueries({ queryKey: studentQueryKeys.qnaQuestions });
          qc.invalidateQueries({ queryKey: studentQueryKeys.counselRequests });
          qc.invalidateQueries({ queryKey: studentQueryKeys.me });
          qc.invalidateQueries({ queryKey: studentQueryKeys.gradesSummary });
          qc.invalidateQueries({ queryKey: studentQueryKeys.notificationCounts });
        }}
      />
    );
  }

  return (
    <>
      {!hasNotifications ? (
        <EmptyState
          title="최근 학습 알림이 없습니다"
        />
      ) : (
        <div className={styles.stack}>
          <div className={styles.summaryPanel}>
            <div className={styles.summaryCopy}>
              <span className={styles.summaryEyebrow}>최근 7일</span>
              <strong className={styles.summaryTitle}>{seenItems.length}개 알림</strong>
              <span className={styles.summaryMeta}>예약, 답변, 성적 업데이트를 모았습니다.</span>
            </div>
            <span className={styles.summaryBadge}>
              {seenItems.length}
            </span>
          </div>

          {/* 클리닉 예약 승인 */}
          {approvedClinicBookings.length > 0 && (
            <NotificationSection icon={<IconClinic className={styles.sectionIcon} />} title="클리닉 예약" count={approvedClinicBookings.length}>
              {approvedClinicBookings.map((booking) => (
                <NotificationLink
                  key={booking.id}
                  to="/student/clinic"
                  title="클리닉 예약이 승인되었습니다"
                  meta={`${formatYmd(booking.session_date)} ${booking.session_start_time?.slice(0, 5)}${booking.session_location ? ` @ ${booking.session_location}` : ""}`}
                />
              ))}
            </NotificationSection>
          )}

          {/* QnA 답변 */}
          {answeredQnaPosts.length > 0 && (
            <NotificationSection icon={<IconNotice className={styles.sectionIcon} />} title="질문 답변" count={answeredQnaPosts.length}>
              {answeredQnaPosts.map((post) => (
                <NotificationLink
                  key={post.id}
                  to="/student/community"
                  state={{ openQuestionId: post.id }}
                  title={post.title}
                  meta={`답변이 달렸습니다 · ${post.replies_count ?? 0}개`}
                />
              ))}
            </NotificationSection>
          )}

          {/* 새 성적 */}
          {newGrades.length > 0 && (
            <NotificationSection icon={<IconNotice className={styles.sectionIcon} />} title="새 성적" count={newGrades.length}>
              {newGrades.map((grade) => (
                <NotificationLink
                  key={grade.exam_id}
                  to="/student/grades"
                  title={grade.title}
                  meta={`${grade.lecture_title || ""}${grade.session_title ? ` · ${grade.session_title}` : ""} · 결과 보기`}
                />
              ))}
            </NotificationSection>
          )}

          {/* 상담 답변 */}
          {answeredCounselPosts.length > 0 && (
            <NotificationSection icon={<IconNotice className={styles.sectionIcon} />} title="상담 답변" count={answeredCounselPosts.length}>
              {answeredCounselPosts.map((post) => (
                <NotificationLink
                  key={post.id}
                  to="/student/community"
                  state={{ openCounselId: post.id }}
                  title={post.title}
                  meta={`상담 답변이 달렸습니다 · ${post.replies_count ?? 0}개`}
                />
              ))}
            </NotificationSection>
          )}
        </div>
      )}
    </>
  );
}

function NotificationSection({
  icon,
  title,
  count,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        {icon}
        <h3 className={styles.sectionTitle}>{title}</h3>
        <span className={styles.sectionCount}>{count}건</span>
      </div>
      <div className={styles.list}>{children}</div>
    </section>
  );
}

function NotificationLink({
  to,
  state,
  title,
  meta,
  onOpen,
}: {
  to: string;
  state?: unknown;
  title: string;
  meta: ReactNode;
  onOpen?: () => void;
}) {
  return (
    <Link
      to={to}
      state={state}
      onClick={onOpen}
      className={`stu-panel stu-panel--pressable ${styles.card}`}
    >
      <div className={styles.cardText}>
        <div className={styles.itemTitle}>{richHtmlToPlainText(title)}</div>
        <div className={`stu-muted ${styles.itemMeta}`}>{meta}</div>
      </div>
      <span className={styles.cardArrow} aria-hidden="true">
        <IconChevronRight className={styles.cardArrowIcon} />
      </span>
    </Link>
  );
}
