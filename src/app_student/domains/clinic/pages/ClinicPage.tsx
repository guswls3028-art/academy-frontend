import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { AxiosError } from "axios";
import { Link, useSearchParams } from "react-router";

import { clinicDateTime, clinicTimeLabel, isClinicBookingCurrent, isClinicWindowOpen, isOngoingPreviousClinic } from "@/shared/ui/clinic/clinicTimeRange";
import { hasLectureLimits, windowLabel } from "@/shared/clinic/bookingRules";
import { useClinicSlotSelection } from "../useClinicSlotSelection";
import { useBookingInstant, useStudentClinicSeats } from "../useStudentClinicSeats";
import { useClinicClock } from "@/shared/ui/clinic/useClinicClock";
import LectureChip from "@/shared/ui/chips/LectureChip";
import { hhmmText as formatTime } from "@/shared/ui/time/timeFormat";
import { useTrackedTask } from "@/shared/productAnalytics";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import { studentToast } from "@student/shared/ui/feedback/studentToast";
import { formatYmd } from "@student/shared/utils/date";
import {
  cancelClinicBookingRequest,
  changeClinicBooking,
  createClinicBookingRequests,
  fetchAvailableClinicSessions,
  fetchClinicAvailability,
  fetchMyClinicBookingRequests,
  type ClinicBookingRequest,
  type ClinicSession,
} from "../api/clinicBooking.api";
import { fetchStudentClinicSummary } from "../api/clinicSummary.api";
import { hasNoActiveClinicEnrollment, retryClinicVerdict } from "@student/shared/api/clinicVerdict";
import { clinicCutoffForStart, clinicSessionCutoff, describeClinicCutoff } from "../clinicBookingCutoff";
import { clinicDateParts } from "../clinicDate";
import { studentClinicQueryKeys } from "../queryKeys";
import { bookingErrorMessage, useClinicBookingUpdates } from "../useClinicBookingUpdates";
import ClinicBookingCalendar from "../components/ClinicBookingCalendar";
import ClinicMultiSlotSelectionPanel from "../components/ClinicMultiSlotSelectionPanel";
import ClinicSelfCancelControl from "../components/ClinicSelfCancelControl";
import ClinicTimePickerRevealButton from "../components/ClinicTimePickerRevealButton";
import { ClinicAttendanceHistory, ClinicEmptySchedule, ClinicListError, ClinicRejectedBookingHistory, ClinicSavedBookingNotice } from "../components/ClinicBookingFeedback";
import { resolveClinicSessionSelection } from "../components/clinicSessionSelection";
import {
  displayTargetText,
  hasValidPreferredRange,
  isSessionFull,
  preferredRangeText,
  sessionMatchesTargets,
  sortBookings,
  sortTargetsNewestFirst,
  studentBookingAvailability,
  targetReasonLabel,
  targetResolutionLink,
} from "../clinicBookingPresentation";
import styles from "./ClinicPage.module.css";

type ClinicTab = "book" | "schedule";
const EMPTY_BOOKINGS: ClinicBookingRequest[] = [];
const EMPTY_SESSIONS: ClinicSession[] = [];

export default function ClinicPage() {
  const { refreshAfterSave, refreshAfterFailure } = useClinicBookingUpdates();
  const now = useClinicClock();
  const today = clinicDateTime(now);
  const [searchParams] = useSearchParams();
  const requestedSession = Number(searchParams.get("session"));
  const runTrackedTask = useTrackedTask();
  const [activeTab, setActiveTab] = useState<ClinicTab>("book");
  const [savedBookingNotice, setSavedBookingNotice] = useState<string | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [changingBookingId, setChangingBookingId] = useState<number | null>(null);
  const [memo, setMemo] = useState("");
  const [preferredStart, setPreferredStart] = useState("");
  const [preferredEnd, setPreferredEnd] = useState("");
  const [bookingStart, setBookingStart] = useState("");
  const [bookingEnd, setBookingEnd] = useState("");
  const pickerHeadingRef = useRef<HTMLHeadingElement>(null);
  const mutationLock = useRef(false);

  const {
    data: myRequests = EMPTY_BOOKINGS,
    isLoading: requestsLoading,
    isError: requestsError,
    refetch: refetchRequests,
  } = useQuery({
    queryKey: studentClinicQueryKeys.bookings,
    queryFn: ({ signal }) => fetchMyClinicBookingRequests({ signal }),
  });

  const {
    data: sessions = EMPTY_SESSIONS,
    isLoading: sessionsLoading,
    isError: sessionsError,
    refetch: refetchSessions,
  } = useQuery({
    queryKey: studentClinicQueryKeys.availableSessionsOnDate(today),
    queryFn: ({ signal }) => fetchAvailableClinicSessions({
      signal,
      date_from: clinicDateTime(now, { days: -1 }),
      date_to: clinicDateTime(now, { days: 60 }),
    }),
  });

  const {
    data: clinicSummary,
    isLoading: clinicSummaryLoading,
    isError: clinicSummaryError,
    error: summaryError,
    refetch: refetchClinicSummary,
  } = useQuery({
    queryKey: studentClinicQueryKeys.summary,
    queryFn: fetchStudentClinicSummary,
    retry: retryClinicVerdict,
    staleTime: 30_000,
  });

  const noEnrollment = hasNoActiveClinicEnrollment(summaryError);
  const currentTargets = useMemo(
    () => clinicSummaryError ? [] : [...(clinicSummary?.current_targets ?? [])].sort(sortTargetsNewestFirst),
    [clinicSummary, clinicSummaryError],
  );
  const currentTargetLectureIds = useMemo(
    () => new Set(currentTargets.map((target) => target.lecture_id)),
    [currentTargets],
  );
  const hasClinicRequirement =
    !clinicSummaryError && (currentTargets.length > 0 || clinicSummary?.current_result === "FAIL");

  const currentBookings = useMemo(
    () => myRequests.filter((request) => (request.status === "pending" || request.status === "booked")
      && isClinicBookingCurrent(request, now)).sort(sortBookings),
    [myRequests, now],
  );
  const pendingBookings = currentBookings.filter((request) => request.status === "pending");
  const approvedBookings = currentBookings.filter((request) => request.status === "booked");
  const rejectedBookings = useMemo(
    () =>
      myRequests
        .filter((request) => request.status === "rejected")
        .sort((left, right) => right.session_date.localeCompare(left.session_date))
        .slice(0, 3),
    [myRequests],
  );
  const activeBookingCount = pendingBookings.length + approvedBookings.length;
  const changingBooking = useMemo(
    () => currentBookings.find((request) => request.status === "pending" && request.id === changingBookingId) ?? null,
    [changingBookingId, currentBookings],
  );

  const orderedSessions = useMemo(
    () =>
      sessions.filter((session) => isClinicWindowOpen(session, now)).sort((left, right) => {
        const dateDifference = left.date.localeCompare(right.date);
        if (dateDifference !== 0) return dateDifference;
        const timeDifference = left.start_time.localeCompare(right.start_time);
        if (timeDifference !== 0) return timeDifference;
        const recommendedDifference =
          Number(sessionMatchesTargets(right, currentTargetLectureIds)) -
          Number(sessionMatchesTargets(left, currentTargetLectureIds));
        if (recommendedDifference !== 0) return recommendedDifference;
        return left.id - right.id;
      }),
    [currentTargetLectureIds, now, sessions],
  );
  const sessionGroups = useMemo(() => {
    const groups = new Map<string, ClinicSession[]>();
    orderedSessions.forEach((session) => {
      const group = groups.get(session.date);
      if (group) group.push(session);
      else groups.set(session.date, [session]);
    });
    return Array.from(groups.entries()).map(([date, dateSessions]) => ({
      date,
      sessions: dateSessions,
    }));
  }, [orderedSessions]);
  const {
    selectedDate, setSelectedDate, selectedSessionIds, setSelectedSessionIds, rangeStartSessionId,
    setRangeStartSessionId, sessionsById, activeRequestsBySession,
  } = useClinicSlotSelection(orderedSessions, sessionGroups, myRequests, changingBooking, requestedSession);
  const selectedSessionGroup = sessionGroups.find((group) => group.date === selectedDate) ?? null;
  const selectedDateParts = selectedSessionGroup ? clinicDateParts(selectedSessionGroup.date) : null;
  const selectedSessions = selectedSessionGroup?.sessions.filter((session) => (
    selectedSessionIds.includes(session.id)
  )) ?? EMPTY_SESSIONS;
  const selectedSession = selectedSessions.length === 1 ? selectedSessions[0] : null;
  const availabilityQ = useQuery({
    queryKey: studentClinicQueryKeys.availability(selectedSession?.id),
    queryFn: ({ signal }) => fetchClinicAvailability(selectedSession!.id, signal),
    enabled: activeTab === "book" && selectedSession?.booking_mode === "time_range",
    staleTime: 10_000,
  });
  const bookingNow = useBookingInstant(sessions, now.valueOf());
  const openAvailability = useMemo(
    () => studentBookingAvailability(availabilityQ.data, selectedSession, now),
    [availabilityQ.data, selectedSession, now],
  );
  const activeBookedSessions = useMemo(
    () => orderedSessions.filter((session) => activeRequestsBySession.has(session.id)),
    [activeRequestsBySession, orderedSessions],
  );
  const conflictsWithExistingBooking = (session: ClinicSession) => activeBookedSessions.some((active) => (
    active.id !== session.id && active.id !== changingBooking?.session && active.date === session.date
    && (active.allow_multi_slot_booking !== true || session.allow_multi_slot_booking !== true)
  ));


  const clearBookingTimes = () => {
    setPreferredStart("");
    setPreferredEnd("");
    setBookingStart("");
    setBookingEnd("");
  };

  const seats = useStudentClinicSeats(selectedSessions, openAvailability, clearBookingTimes);

  const beginMutation = () => {
    mutationLock.current = true;
    setBookingError(null);
  };

  const endMutation = () => { mutationLock.current = false; };

  const bookingMutation = useMutation({
    mutationFn: (data: {
      session_ids: number[];
      session_enrollments?: Record<number, number>;
      student_request_memo?: string;
      preferred_start_time?: string;
      preferred_end_time?: string;
      booking_start_time?: string;
      booking_end_time?: string;
    }) =>
      runTrackedTask("clinic.booking.create", () => createClinicBookingRequests(data)),
    onMutate: () => { setSavedBookingNotice(null); },
    onSuccess: (data, variables) => {
      setMemo("");
      clearBookingTimes();
      setSelectedSessionIds([]);
      setRangeStartSessionId(null);
      setSelectionNotice(null);
      seats.reset();
      const allBooked = data.every((booking) => booking.status === "booked");
      setSavedBookingNotice(allBooked ? "확정된 일정을 확인해 주세요." : "선생님 승인 후 예약이 확정됩니다.");
      const message = variables.session_ids.length > 1
        ? `${variables.session_ids.length}개 시간대 예약${allBooked ? "이 확정되었습니다." : " 신청이 접수되었습니다."}`
        : allBooked ? "예약이 확정되었습니다." : "예약 신청이 접수되었습니다.";
      studentToast.success(message);
      return refreshAfterSave();
    },
    onError: (error: AxiosError) => {
      setBookingError(bookingErrorMessage(error, "예약 신청 결과를 확인하지 못했습니다. 내 일정에서 확인하고 다시 시도해 주세요."));
      return refreshAfterFailure(error);
    },
    onSettled: endMutation,
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) =>
      runTrackedTask("clinic.booking.cancel", () => cancelClinicBookingRequest(id)),
    onSuccess: (data, id) => {
      setSavedBookingNotice(null);
      if (changingBookingId === id) setChangingBookingId(null);
      if ((data.notification?.failed ?? 0) > 0) {
        studentToast.info("예약 취소가 저장되었습니다. 안내 알림톡은 자동 재시도 대기 중입니다.");
      } else {
        studentToast.success(data.notification?.send_to === "student"
          ? "예약 취소가 저장되었습니다. 학생 안내 알림톡도 접수되었습니다."
          : "예약 취소가 저장되었습니다. 학생·학부모 안내 알림톡도 접수되었습니다.");
      }
      return refreshAfterSave();
    },
    onError: (error: AxiosError) => {
      studentToast.error(bookingErrorMessage(error, "취소 결과를 확인하지 못했습니다. 내 일정을 확인해 주세요."));
      return refreshAfterFailure(error);
    },
    onSettled: endMutation,
  });

  const changeMutation = useMutation({
    mutationFn: (data: {
      oldId: number;
      newSessionId: number;
      enrollmentId?: number;
      studentRequestMemo?: string;
      preferredStartTime?: string;
      preferredEndTime?: string;
      bookingStartTime?: string;
      bookingEndTime?: string;
    }) =>
      runTrackedTask(
        "clinic.booking.change",
        () => changeClinicBooking(
          data.oldId,
          data.newSessionId,
          data.studentRequestMemo,
          data.preferredStartTime,
          data.preferredEndTime,
          data.bookingStartTime,
          data.bookingEndTime,
          data.enrollmentId,
        ),
      ),
    onMutate: () => { setSavedBookingNotice(null); },
    onSuccess: (data) => {
      setChangingBookingId(null);
      setMemo("");
      clearBookingTimes();
      seats.reset();
      const message = data.status === "booked"
        ? "일정 변경이 확정되었습니다."
        : "일정 변경 신청이 접수되었습니다.";
      setSavedBookingNotice(data.status === "booked" ? "변경된 일정을 확인해 주세요." : "일정 변경은 선생님 승인 후 확정됩니다.");
      studentToast.success(message);
      return refreshAfterSave();
    },
    onError: (error: AxiosError) => {
      setBookingError(bookingErrorMessage(error, "일정 변경 결과를 확인하지 못했습니다. 내 일정을 확인해 주세요."));
      return refreshAfterFailure(error);
    },
    onSettled: endMutation,
  });

  const mutationsPending =
    bookingMutation.isPending || cancelMutation.isPending || changeMutation.isPending;

  const closedSelection = () => selectedSessions.some((session) => (
    clinicCutoffForStart(session, Date.now(), session.booking_mode === "time_range" ? bookingStart : session.start_time)?.blocked
  ));

  const submitBooking = () => {
    if (mutationLock.current || changingBookingId != null || seats.missing) return;
    if (selectedSessions.length === 0) {
      studentToast.info("예약할 클리닉 일정을 선택해 주세요.");
      return;
    }
    if (
      selectedSessionIds.length > 1 &&
      selectedSessions.some((session) => session.allow_multi_slot_booking !== true)
    ) {
      studentToast.info("여러 시간대 예약이 가능한 일정끼리만 함께 선택해 주세요.");
      return;
    }
    if (selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference && (preferredStart || preferredEnd) && (
      !selectedSession ||
      !preferredStart ||
      !preferredEnd ||
      !hasValidPreferredRange(selectedSession, preferredStart, preferredEnd)
    )) {
      studentToast.info("희망 시작과 종료를 운영 시간 안에서 확인해 주세요.");
      return;
    }
    if (selectedSession?.booking_mode === "time_range" && (!bookingStart || !bookingEnd)) {
      studentToast.info("실제 이용 시작과 종료 시간을 선택해 주세요.");
      return;
    }
    if (closedSelection()) { setBookingError("선택한 시간의 학생 신청이 마감되었습니다. 다른 시간을 선택해 주세요."); return; }
    beginMutation();
    bookingMutation.mutate({
      session_ids: selectedSessions.map((session) => session.id),
      session_enrollments: seats.payload,
      student_request_memo: memo.trim() || undefined,
      preferred_start_time: selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference ? preferredStart || undefined : undefined,
      preferred_end_time: selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference ? preferredEnd || undefined : undefined,
      booking_start_time: selectedSession?.booking_mode === "time_range" ? bookingStart : undefined,
      booking_end_time: selectedSession?.booking_mode === "time_range" ? bookingEnd : undefined,
    });
  };

  const submitChange = () => {
    if (mutationLock.current) return;
    if (!changingBooking) {
      studentToast.error("변경할 예약을 찾을 수 없습니다.");
      return;
    }
    if (seats.missing) return;
    const selectedSessionId = selectedSession?.id;
    if (!selectedSessionId) {
      studentToast.info("변경할 클리닉 일정을 선택해 주세요.");
      return;
    }
    if (selectedSessionId === changingBooking.session) {
      studentToast.info("현재 예약과 다른 일정을 선택해 주세요.");
      return;
    }
    if (selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference && (preferredStart || preferredEnd) && (
      !selectedSession ||
      !preferredStart ||
      !preferredEnd ||
      !hasValidPreferredRange(selectedSession, preferredStart, preferredEnd)
    )) {
      studentToast.info("희망 시작과 종료를 운영 시간 안에서 확인해 주세요.");
      return;
    }
    if (selectedSession?.booking_mode === "time_range" && (!bookingStart || !bookingEnd)) {
      studentToast.info("실제 이용 시작과 종료 시간을 선택해 주세요.");
      return;
    }
    if (closedSelection()) { setBookingError("선택한 시간의 학생 신청이 마감되었습니다. 다른 시간을 선택해 주세요."); return; }
    beginMutation();
    changeMutation.mutate({
      oldId: changingBooking.id,
      newSessionId: selectedSessionId,
      enrollmentId: seats.payload?.[selectedSessionId],
      studentRequestMemo: memo.trim() || undefined,
      preferredStartTime: selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference ? preferredStart || undefined : undefined,
      preferredEndTime: selectedSession?.booking_mode !== "time_range" && selectedSession?.allow_time_preference ? preferredEnd || undefined : undefined,
      bookingStartTime: selectedSession?.booking_mode === "time_range" ? bookingStart : undefined,
      bookingEndTime: selectedSession?.booking_mode === "time_range" ? bookingEnd : undefined,
    });
  };

  const cancelBooking = (id: number) => {
    if (mutationLock.current) return;
    beginMutation();
    cancelMutation.mutate(id);
  };

  const startChangingBooking = (request: ClinicBookingRequest) => {
    setBookingError(null);
    setChangingBookingId(request.id);
    setSelectedDate(request.session_date);
    setSelectedSessionIds([]);
    setRangeStartSessionId(null);
    setSelectionNotice(null);
    setMemo(request.student_request_memo ?? "");
    clearBookingTimes();
    setActiveTab("book");
  };

  const selectCalendarDate = (date: string) => {
    if (mutationLock.current || (changingBookingId != null && !changingBooking)) return;
    if (date === selectedDate && selectedSessions.length > 0) return;
    const dateSessions = sessionGroups.find((group) => group.date === date)?.sessions ?? [];
    if (!dateSessions.length && currentBookings.some((request) => request.session_date === date)) {
      setActiveTab("schedule");
      return;
    }
    setSelectedDate(date);
    const onlySession = dateSessions.length === 1 ? dateSessions[0] : null;
    const openTimeRangeSession = onlySession?.booking_mode === "time_range"
      && !isSessionFull(onlySession)
      && !clinicSessionCutoff(onlySession, bookingNow)?.blocked
      && onlySession.id !== changingBooking?.session
      && !activeRequestsBySession.has(onlySession.id)
      && !conflictsWithExistingBooking(onlySession);
    if (openTimeRangeSession && onlySession) {
      setSelectedSessionIds([onlySession.id]);
      setRangeStartSessionId(onlySession.id);
    } else {
      setSelectedSessionIds((current) => current.filter((sessionId) => (
        sessionsById.get(sessionId)?.date === date
      )));
      setRangeStartSessionId((current) => (
        current != null && sessionsById.get(current)?.date === date ? current : null
      ));
    }
    clearBookingTimes();
    setSelectionNotice(null);
    setBookingError(null);
  };

  const selectSessionRange = (session: ClinicSession) => {
    setBookingError(null);
    clearBookingTimes();
    const groupSessions = sessionGroups.find((group) => group.date === session.date)?.sessions ?? [];
    const result = resolveClinicSessionSelection({
      session,
      changingBooking: !!changingBooking,
      now: bookingNow,
      activeBookedSessions,
      groupSessions,
      rangeStartSessionId,
      selectedSessionIds,
      bookedSessionIds: activeRequestsBySession,
    });
    setSelectedSessionIds(result.sessionIds);
    setRangeStartSessionId(result.rangeStartSessionId);
    setSelectionNotice(result.notice);
  };

  if (requestsLoading) {
    return (
      <StudentPageShell title="클리닉">
        <div className={styles.loadingStack}>
          <div className={`stu-skel ${styles.loadingCard}`} />
          <div className={`stu-skel ${styles.loadingCard}`} />
          <div className={`stu-skel ${styles.loadingCard}`} />
        </div>
      </StudentPageShell>
    );
  }

  if (requestsError) {
    return (
      <StudentPageShell title="클리닉">
        <ClinicListError description="네트워크 연결을 확인하고 다시 시도해 주세요." onRetry={refetchRequests} />
      </StudentPageShell>
    );
  }

  return (
    <StudentPageShell title="클리닉">
      <ClinicAttendanceHistory requests={myRequests} />
      <div data-guide="clinic-list" className={styles.pageStack}>
        <div className={styles.tabBar} role="tablist" aria-label="클리닉 메뉴">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "book"}
            onClick={() => setActiveTab("book")}
            className={`${styles.tabButton} ${activeTab === "book" ? styles.tabButtonActive : ""}`}
          >
            예약하기
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "schedule"}
            onClick={() => setActiveTab("schedule")}
            className={`${styles.tabButton} ${activeTab === "schedule" ? styles.tabButtonActive : ""}`}
          >
            내 일정
            {activeBookingCount > 0 && (
              <span className={styles.tabBadge}>{activeBookingCount}</span>
            )}
          </button>
        </div>

        {activeTab === "book" && savedBookingNotice && (
          <ClinicSavedBookingNotice message={savedBookingNotice} onView={() => setActiveTab("schedule")} />
        )}

        {activeTab === "book" && (
          <>
            <section
              className={`${styles.targetSummary} ${hasClinicRequirement ? styles.targetSummaryRequired : ""}`}
              aria-label="내 클리닉 대상 현황"
            >
              <div className={styles.targetSummaryHeader}>
                <div>
                  <p className={styles.targetSummaryEyebrow}>내 보강 현황</p>
                  <h2 className={styles.targetSummaryTitle}>
                    {clinicSummaryLoading
                      ? "보강 항목을 확인하고 있어요"
                      : clinicSummaryError
                        ? (noEnrollment ? "현재 수강 중인 강의가 없어요" : "보강 항목을 불러오지 못했어요")
                        : currentTargets.length > 0
                          ? `보강이 필요한 항목 ${currentTargets.length}개`
                          : hasClinicRequirement
                            ? "보강이 필요한 항목이 있어요"
                            : "현재 보강이 필요한 항목이 없어요"}
                  </h2>
                </div>
                {hasClinicRequirement && !clinicSummaryError && (
                  <span className={styles.targetSummaryCount}>일정 선택 필요</span>
                )}
              </div>

              {noEnrollment ? (
                <p className={styles.targetSummaryDescription}>강의에 등록되면 이곳에서 보강 대상과 일정을 확인할 수 있어요.</p>
              ) : clinicSummaryError ? (
                <div className={styles.targetSummaryError}>
                  <p className={styles.targetSummaryDescription}>
                    네트워크 연결을 확인한 뒤 다시 불러와 주세요.
                  </p>
                  <button
                    type="button"
                    className={`stu-btn stu-btn--secondary ${styles.targetRetry}`}
                    onClick={() => refetchClinicSummary()}
                  >
                    다시 불러오기
                  </button>
                </div>
              ) : !clinicSummaryLoading && currentTargets.length > 0 ? (
                <div className={styles.targetList} data-testid="clinic-target-list">
                  {currentTargets.map((target) => {
                    const resolutionLink = targetResolutionLink(target);
                    return (
                      <div
                        key={target.clinic_link_id}
                        className={styles.targetItem}
                        data-testid="clinic-target-item"
                      >
                      <div className={styles.targetItemHeader}>
                        <LectureChip
                          lectureName={target.lecture_title}
                          color={target.lecture_color ?? undefined}
                          chipLabel={target.lecture_chip_label}
                        />
                        <span className={styles.targetItemReason}>
                          {targetReasonLabel(target)}
                        </span>
                      </div>
                      <strong className={styles.targetItemSource}>
                        {displayTargetText(target.source_title, "원본명 미입력")}
                      </strong>
                      <div className={styles.targetItemMeta}>
                        <span>
                          단원/범위 {displayTargetText(target.source_scope, "미입력")}
                        </span>
                        <span>
                          차시 {displayTargetText(
                            target.session_display_label ?? target.session_title,
                            `${target.session_order}차시`,
                          )}
                        </span>
                      </div>
                      {resolutionLink && (
                        <Link className={styles.targetResolutionLink} to={resolutionLink.to}>
                          {resolutionLink.label}
                        </Link>
                      )}
                      </div>
                    );
                  })}
                </div>
              ) : !clinicSummaryLoading ? (
                <p className={styles.targetSummaryDescription}>
                  {hasClinicRequirement
                    ? "학원에서 안내받은 강의에 맞춰 열린 일정을 선택해 주세요."
                    : "학원에서 별도로 안내받은 경우에도 열린 일정에서 예약할 수 있어요."}
                </p>
              ) : null}
            </section>

            {changingBookingId != null && (
              <section className={styles.changeBanner} aria-label="변경 중인 예약">
                <div>
                  <span className={styles.changeBannerLabel}>일정 변경 중</span>
                  <strong>{changingBooking ? changingBooking.session_title || "클리닉 수업" : "변경할 수 없는 예약입니다"}</strong>
                  {changingBooking ? <span>
                    {formatYmd(changingBooking.session_date)} {formatTime(changingBooking.session_start_time)} ·{" "}
                    {changingBooking.session_location || "장소 추후 안내"}
                  </span> : <span>내 일정에서 현재 예약 상태를 확인해 주세요.</span>}
                </div>
                <button
                  type="button"
                  className={styles.changeCancelButton}
                  disabled={mutationsPending}
                  onClick={() => {
                    setChangingBookingId(null);
                    setSelectedSessionIds([]);
                    setRangeStartSessionId(null);
                    setSelectionNotice(null);
                    setMemo("");
                    clearBookingTimes();
                    setBookingError(null);
                  }}
                >
                  변경 취소
                </button>
              </section>
            )}

            <section className={styles.openSchedule} aria-labelledby="clinic-open-schedule-title">
              <header className={styles.openScheduleHeader}>
                <div>
                  <p className={styles.openScheduleEyebrow}>예약 가능한 수업</p>
                  <h2 id="clinic-open-schedule-title">열린 일정</h2>
                  <p className={styles.openScheduleGuide}>
                    {sessionGroups.length === 0
                      ? "달력에서 날짜를 살펴보세요. 예약 가능한 일정이 열리면 날짜에 표시됩니다."
                      : changingBooking
                      ? "변경할 시간대 하나를 선택해 주세요."
                      : "‘여러 시간대 가능’ 일정끼리는 같은 날짜에 함께 선택할 수 있어요."}
                  </p>
                </div>
                <div
                  className={styles.openScheduleSummary}
                  aria-label={`${sessionGroups.length}일, ${orderedSessions.length}개 시간대`}
                >
                  <strong>{sessionGroups.length}일</strong>
                  <span>{orderedSessions.length}개 시간대</span>
                </div>
              </header>

              {requestedSession > 0 && !sessionsLoading && !sessionsError && !activeRequestsBySession.has(requestedSession) && (
                <p role="status" className={styles.selectionNotice}>
                  {sessionsById.has(requestedSession)
                    ? `안내받은 일정 · ${sessionsById.get(requestedSession)?.date} ${sessionsById.get(requestedSession)?.start_time.slice(0, 5)} · 잔여석을 확인하고 신청해 주세요.`
                    : "안내받은 일정이 더 이상 열려 있지 않습니다. 다른 일정을 선택해 주세요."}
                </p>
              )}
              {bookingError && selectedSessions.length === 0 && (
                <p role="alert" className={styles.errorText}>{bookingError}</p>
              )}
              {sessionsLoading ? (
                <div className={`stu-skel ${styles.loadingCard}`} aria-label="열린 일정 불러오는 중" />
              ) : sessionsError ? (
                <ClinicListError description="열린 일정을 확인하려면 다시 시도해 주세요." onRetry={refetchSessions} />
              ) : (
                <ClinicBookingCalendar
                now={bookingNow}
                sessions={orderedSessions}
                bookings={currentBookings}
                today={today}
                selectedDate={selectedDate}
                onDateSelect={selectCalendarDate}
                />
              )}
              {!sessionsLoading && !sessionsError && sessionGroups.length === 0 && (
                <div className={styles.noOpenDates} role="status">
                  <strong>지금 예약 가능한 일정이 없습니다</strong>
                  <p>학원에서 일정을 열면 달력에 예약 가능 날짜가 표시됩니다.</p>
                </div>
              )}
              {!sessionsLoading && !sessionsError && selectedSessionGroup && selectedDateParts && (
                    <section
                      className={styles.dateGroup}
                      aria-label={selectedDateParts.ariaLabel}
                    >
                      <time className={styles.dateTicket} dateTime={selectedSessionGroup.date}>
                        <span>{selectedDateParts.month}월</span>
                        <strong>{selectedDateParts.day}</strong>
                        <span>{selectedDateParts.weekday}요일</span>
                        <small>{selectedSessionGroup.sessions.length}개 수업</small>
                      </time>
                      <div className={styles.dateSessions}>
                        {selectedSessionGroup.sessions.map((session) => {
                            const full = isSessionFull(session);
                            const cutoff = clinicSessionCutoff(session, bookingNow);
                            const selected = selectedSessionIds.includes(session.id);
                            const recommended = sessionMatchesTargets(
                              session,
                              currentTargetLectureIds,
                            );
                            const currentChangingSession = changingBooking?.session === session.id;
                            const activeRequest = activeRequestsBySession.get(session.id);
                            const policyBlockedBySelection = !changingBooking && !selected && selectedSessions.some(
                              (item) => item.date === session.date,
                            ) && (
                              session.allow_multi_slot_booking !== true ||
                              selectedSessions.some((item) => (
                                item.date === session.date && item.allow_multi_slot_booking !== true
                              ))
                            );
                            const policyBlockedByExisting = conflictsWithExistingBooking(session);
                            const disabled = mutationsPending || (changingBookingId != null && !changingBooking)
                              || full || (cutoff?.blocked && !selected) || currentChangingSession || !!activeRequest
                              || policyBlockedBySelection || policyBlockedByExisting;
                            const remaining = session.booking_mode === "time_range" || session.max_participants == null || hasLectureLimits(session)
                              ? null
                              : Math.max(
                                  0,
                                  session.max_participants - (session.booked_count ?? 0),
                                );

                            return (
                              <article
                                key={session.id}
                                className={`${styles.sessionCard} ${selected ? styles.sessionCardSelected : ""}`}
                              >
                                <button
                                  type="button"
                                  className={styles.sessionSelectButton}
                                  disabled={disabled}
                                  aria-pressed={selected}
                                  onClick={() => selectSessionRange(session)}
                                >
                                  <div className={styles.sessionPrimary}>
                                    <span className={session.booking_mode === "time_range"
                                      ? styles.sessionOperatingHours
                                      : styles.sessionTime}>
                                      {session.booking_mode === "time_range" ? "운영 시간 " : ""}
                                      {formatTime(session.start_time)}
                                      {session.end_time ? `–${clinicTimeLabel(session.end_time, session.start_time, session.end_date, session.date)}` : ""}
                                    </span>
                                    <span className={styles.sessionTitle}>
                                      {session.title || "클리닉 수업"}
                                      {isOngoingPreviousClinic(session, now) ? " · 전날 시작·진행 중" : ""}
                                    </span>
                                    {!cutoff?.window && windowLabel(session) && (
                                      <span className={styles.sessionLocation}>{windowLabel(session)} (한국 시간)</span>
                                    )}
                                    {hasLectureLimits(session) && <span className={styles.sessionLocation}>
                                      {session.booking_mode === "time_range" && "구간별 최대 "}
                                      {session.lecture_availability?.map((row) => `${row.lecture_title} 잔여 ${row.remaining_capacity}명`).join(" · ")}
                                    </span>}
                                    {cutoff && <span className={styles.sessionLocation}>{session.booking_mode === "time_range" && !cutoff.blocked
                                      ? (session.booking_cutoff_mode === "previous_day" ? `이용 전날 ${session.booking_cutoff_time?.slice(0, 5)} 마감` : `이용 시작 ${session.booking_cutoff_minutes}분 전 마감`)
                                      : describeClinicCutoff(cutoff)}</span>}
                                    <span className={styles.sessionLocation}>
                                      {session.location || "장소 추후 안내"}
                                      {session.target_grade ? ` · ${session.target_grade}학년` : ""}
                                    </span>
                                    {(session.target_lecture_names?.length ?? 0) > 0 && (
                                      <span className={styles.sessionLectures}>
                                        {session.target_lecture_names?.map((lecture) => (
                                          <LectureChip
                                            key={lecture.id}
                                            lectureName={lecture.title}
                                            color={lecture.color ?? undefined}
                                            chipLabel={lecture.chip_label}
                                          />
                                        ))}
                                      </span>
                                    )}
                                    {session.booking_mode !== "time_range" && session.allow_time_preference && (
                                      <span className={styles.preferenceBadge}>
                                        희망 시간 입력 가능
                                      </span>
                                    )}
                                    <span className={styles.preferenceBadge}>
                                      {session.booking_mode === "time_range"
                                        ? "시간 선택 예약"
                                        : session.allow_multi_slot_booking === true
                                        ? "여러 시간대 가능"
                                        : "한 타임만 예약"}
                                    </span>
                                  </div>
                                  <span className={styles.sessionAside}>
                                    {recommended && !activeRequest && !currentChangingSession && (
                                      <span className={styles.recommendedBadge}>내 보강과 맞음</span>
                                    )}
                                    {activeRequest ? (
                                      <span className={styles.bookedBadge}>
                                        {activeRequest.status === "booked" ? "예약 확정" : "승인 대기"}
                                      </span>
                                    ) : currentChangingSession ? (
                                      <span className={styles.bookedBadge}>현재 예약</span>
                                    ) : full ? (
                                      <span className={styles.fullBadge}>정원 마감</span>
                                    ) : cutoff?.blocked ? (
                                      <span className={styles.fullBadge}>{cutoff.window === "before" ? "접수 전" : "신청 마감"}</span>
                                    ) : cutoff?.pending ? (
                                      <span className={styles.selectHint}>승인 대기로 신청</span>
                                    ) : policyBlockedBySelection || policyBlockedByExisting ? (
                                      <span className={styles.fullBadge}>한 타임만 가능</span>
                                    ) : selected ? (
                                      <span className={styles.selectedBadge}>선택됨</span>
                                    ) : remaining == null ? (
                                      <span className={styles.selectHint}>
                                        {session.booking_mode === "time_range" ? "예약 시간 보기" : "추가 선택"}
                                      </span>
                                    ) : (
                                      <span className={styles.selectHint}>잔여 {remaining}명</span>
                                    )}
                                  </span>
                                </button>
                              </article>
                            );
                        })}
                        {selectionNotice && (
                          <p className={styles.selectionNotice} role="status">
                            {selectionNotice}
                          </p>
                        )}
                        {seats.fields}
                        {selectedSession?.booking_mode === "time_range" && !seats.missing && (
                          <ClinicTimePickerRevealButton pickerHeadingRef={pickerHeadingRef} />
                        )}
                        {selectedSessions.length > 0 && (
                          <ClinicMultiSlotSelectionPanel
                            now={bookingNow}
                            selectedSessions={selectedSessions}
                            selectedSession={selectedSession}
                            memo={memo}
                            preferredStart={preferredStart}
                            preferredEnd={preferredEnd}
                            bookingStart={bookingStart}
                            bookingEnd={bookingEnd}
                            availability={seats.availability}
                            availabilityPending={availabilityQ.isFetching}
                            availabilityError={availabilityQ.isError}
                            pending={mutationsPending}
                            changingBooking={changingBookingId != null}
                            canSubmit={!seats.missing && (changingBookingId == null || changingBooking != null)}
                            submitError={bookingError}
                            onMemoChange={setMemo}
                            onPreferredStartChange={setPreferredStart}
                            onPreferredEndChange={setPreferredEnd}
                            onBookingStartChange={setBookingStart}
                            onBookingEndChange={setBookingEnd}
                            onAvailabilityRetry={() => availabilityQ.refetch()}
                            onSubmit={changingBookingId != null ? submitChange : submitBooking}
                            pickerHeadingRef={pickerHeadingRef}
                          />
                        )}
                      </div>
                    </section>
              )}
            </section>
          </>
        )}

        {activeTab === "schedule" && (
          <section className={styles.mySchedule} aria-labelledby="my-clinic-schedule-title">
            <header className={styles.myScheduleHeader}>
              <h2 id="my-clinic-schedule-title">내 일정</h2>
              {activeBookingCount > 0 && <span>{activeBookingCount}건</span>}
            </header>

            {pendingBookings.length > 0 && (
              <div className={styles.bookingGroup}>
                <h3>승인 대기 <span>{pendingBookings.length}</span></h3>
                <div className={styles.bookingList}>
                  {pendingBookings.map((request) => {
                    const parts = clinicDateParts(request.session_date);
                    return (
                      <article key={request.id} className={`${styles.bookingCard} ${styles.bookingCardPending}`}>
                        <time dateTime={request.session_date} className={styles.bookingDate}>
                          <span>{parts.month}월</span>
                          <strong>{parts.day}</strong>
                          <span>{parts.weekday}</span>
                        </time>
                        <div className={styles.bookingInfo}>
                          <strong>{request.session_title || "클리닉 수업"}</strong>
                          <span>{formatTime(request.session_start_time)} · {request.session_location || "장소 추후 안내"}</span>
                          {preferredRangeText(request) && (
                            <span className={styles.bookingPreference}>
                              {preferredRangeText(request)}
                            </span>
                          )}
                          {request.student_request_memo && (
                            <span className={styles.bookingRequestNote}>요청 · {request.student_request_memo}</span>
                          )}
                          <span className={styles.pendingStatus}>{request.requested_after_cutoff ? "마감 후 신청 · 승인 대기" : "승인 대기"}</span>
                        </div>
                        <ClinicSelfCancelControl
                          booking={request}
                          isPending={mutationsPending}
                          onCancel={cancelBooking}
                        >
                          <button type="button" disabled={mutationsPending} onClick={() => startChangingBooking(request)}>
                            일정 바꾸기
                          </button>
                        </ClinicSelfCancelControl>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {approvedBookings.length > 0 && (
              <div className={styles.bookingGroup}>
                <h3>예약 확정 <span>{approvedBookings.length}</span></h3>
                <div className={styles.bookingList}>
                  {approvedBookings.map((request) => {
                    const parts = clinicDateParts(request.session_date);
                    return (
                      <article key={request.id} className={`${styles.bookingCard} ${styles.bookingCardApproved}`}>
                        <time dateTime={request.session_date} className={styles.bookingDate}>
                          <span>{parts.month}월</span>
                          <strong>{parts.day}</strong>
                          <span>{parts.weekday}</span>
                        </time>
                        <div className={styles.bookingInfo}>
                          <strong>{request.session_title || "클리닉 수업"}</strong>
                          <span>{formatTime(request.session_start_time)} · {request.session_location || "장소 추후 안내"}</span>
                          {preferredRangeText(request) && (
                            <span className={styles.bookingPreference}>
                              {preferredRangeText(request)}
                            </span>
                          )}
                          {request.student_request_memo && (
                            <span className={styles.bookingRequestNote}>요청 · {request.student_request_memo}</span>
                          )}
                          <span className={styles.approvedStatus}>예약 확정</span>
                        </div>
                        <ClinicSelfCancelControl
                          booking={request}
                          isPending={mutationsPending}
                          onCancel={cancelBooking}
                        />
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            <ClinicRejectedBookingHistory requests={rejectedBookings} />

            {activeBookingCount === 0 && rejectedBookings.length === 0 && (
              <ClinicEmptySchedule onBook={() => setActiveTab("book")} />
            )}
          </section>
        )}
      </div>
    </StudentPageShell>
  );
}
