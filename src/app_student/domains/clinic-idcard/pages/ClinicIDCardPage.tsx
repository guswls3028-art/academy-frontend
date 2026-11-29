import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import { hasNoActiveClinicEnrollment, retryClinicVerdict } from "@student/shared/api/clinicVerdict";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import LectureChip from "@/shared/ui/chips/LectureChip";
import { useWrongCompletionDisplay } from "@/shared/scoring/assessmentStatusDisplay";
import { fetchClinicIdcard } from "../api/idcard";
import "../styles/idcard.css";

type PasscardStyle = CSSProperties & {
  "--passcard-color-1"?: string;
  "--passcard-color-2"?: string;
  "--passcard-color-3"?: string;
};

const LIVE_DATE = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});
const LIVE_TIME = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

function useServerClock(serverDatetime?: string) {
  const offset = useMemo(() => {
    if (!serverDatetime) return 0;
    const serverMs = Date.parse(serverDatetime);
    return Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
  }, [serverDatetime]);
  const [now, setNow] = useState(() => new Date(Date.now() + offset));

  useEffect(() => {
    setNow(new Date(Date.now() + offset));
    const timer = window.setInterval(() => setNow(new Date(Date.now() + offset)), 1000);
    return () => window.clearInterval(timer);
  }, [offset]);

  return now;
}

export default function ClinicIDCardPage() {
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(() => navigator.onLine);
  const wrongCompletionOnly = useWrongCompletionDisplay();
  const cardLabel = wrongCompletionOnly ? "오답 상태 카드를" : "패스카드를";
  const query = useQuery({
    queryKey: studentQueryKeys.clinicIdcard,
    queryFn: ({ signal }) => fetchClinicIdcard(signal),
    retry: retryClinicVerdict,
    // Five missed polling intervals must not leave a live-looking credential.
    staleTime: 10_000,
    refetchInterval: 2_000,
    refetchIntervalInBackground: false,
  });
  const now = useServerClock(query.data?.server_datetime);

  useEffect(() => {
    const onOffline = () => {
      setOnline(false);
      // Neither reconnecting nor a late pre-disconnection response can restore it.
      void queryClient.cancelQueries({ queryKey: studentQueryKeys.clinicIdcard }).then(() => queryClient.invalidateQueries({
        queryKey: studentQueryKeys.clinicIdcard,
        refetchType: "none",
      }));
    };
    const onOnline = () => setOnline(true);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    if (!navigator.onLine) onOffline();
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [queryClient]);

  if (!online || query.fetchStatus === "paused" || (query.data && query.isStale && !query.isError)) {
    return (
      <div className="clinic-idcard-state clinic-idcard-state--error" role="alert">
        <strong>현재 상태를 확인할 수 없습니다.</strong>
        <span>인터넷 연결을 확인해 주세요. 최신 상태를 받으면 카드가 다시 표시됩니다.</span>
        <button type="button" onClick={() => query.refetch()}>다시 확인</button>
      </div>
    );
  }

  if (query.isLoading) {
    return <div className="clinic-idcard-state" role="status">{cardLabel} 불러오는 중…</div>;
  }

  const enrollmentUnavailable = hasNoActiveClinicEnrollment(query.error);
  // Cover older API instances that returned an empty passing payload as well.
  if (enrollmentUnavailable || (!query.isError && query.data?.lectures.length === 0)) {
    return (
      <div className="clinic-idcard-state clinic-idcard-state--empty" role="status">
        <strong>조회할 수강 정보가 없습니다.</strong>
        <span>로그인한 계정이나 선택한 자녀를 확인해 주세요.</span>
        <button type="button" onClick={() => query.refetch()}>다시 확인</button>
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="clinic-idcard-state clinic-idcard-state--error" role="alert">
        <strong>{cardLabel} 불러오지 못했습니다.</strong>
        <span>네트워크를 확인한 뒤 다시 시도해 주세요.</span>
        <button type="button" onClick={() => query.refetch()}>다시 시도</button>
      </div>
    );
  }

  const { data } = query;
  const todayPassed = !wrongCompletionOnly && data.passcard_state === "BOOKING_CONFIRMED" && data.today_assessments_passed;
  const isClinicTarget = data.current_result === "FAIL" && !todayPassed;
  const isBookingConfirmed = data.passcard_state === "BOOKING_CONFIRMED" && !todayPassed;
  const isClinicRequired = data.passcard_state === "CLINIC_REQUIRED";
  const isPendingApproval = isClinicTarget && data.booking_status === "pending";
  const style: PasscardStyle = isClinicTarget ? {} : {
    "--passcard-color-1": data.background_colors[0],
    "--passcard-color-2": data.background_colors[1],
    "--passcard-color-3": data.background_colors[2],
  };
  const historiesByLecture = Array.from(
    data.histories.reduce((groups, history) => {
      const key = history.enrollment_id ?? history.lecture_id ?? 0;
      const current = groups.get(key) ?? [];
      groups.set(key, [...current, history]);
      return groups;
    }, new Map<number, typeof data.histories>()),
  );

  return (
    <div
      className={`clinic-idcard ${isBookingConfirmed ? "clinic-idcard--booking-confirmed" : isClinicTarget ? "clinic-idcard--fail" : "clinic-idcard--pass"}`}
      style={style}
      data-testid="clinic-passcard"
    >
      <div className="clinic-idcard__aurora" aria-hidden />
      <header className="clinic-idcard__header">
        <span className="clinic-idcard__live"><i aria-hidden /> LIVE</span>
        <div className="clinic-idcard__clock">
          <span>{LIVE_DATE.format(now)}</span>
          <strong aria-label={`현재 시각 ${LIVE_TIME.format(now)}`}>{LIVE_TIME.format(now)}</strong>
        </div>
      </header>

      <main className="clinic-idcard__main">
        <div className="clinic-idcard__identity">
          <StudentNameWithLectureChip
            name={data.student_name || "학생 정보 없음"}
            profilePhotoUrl={data.profile_photo_url}
            avatarSize={36}
            lectures={data.lectures.map((lecture) => ({
              lectureName: lecture.title,
              color: lecture.color,
              chipLabel: lecture.chip_label,
            }))}
            clinicHighlight={isClinicRequired}
            maxLectureChips={3}
          />
        </div>

        <section className="clinic-idcard__verdict" aria-label={wrongCompletionOnly ? "현재 오답 상태" : "현재 클리닉 상태"}>
          <span className="clinic-idcard__verdict-mark" aria-hidden>{isBookingConfirmed || !isClinicTarget ? "✓" : "!"}</span>
          <div>
            <p>{todayPassed ? "오늘 수업 통과" : isBookingConfirmed
              ? (data.booking_status === "booked" ? "다음 클리닉 예약됨" : data.booking_status_label)
              : wrongCompletionOnly
                ? (isPendingApproval ? "오답 미완료 · 승인 대기" : isClinicTarget ? "오답 확인 필요" : "오답 확인 완료")
                : isPendingApproval ? "클리닉 대상 · 승인 대기" : isClinicTarget ? "과락 요소 있음" : "과락 요소 없음"}</p>
            <h1>{isBookingConfirmed ? "예약완료" : wrongCompletionOnly ? (isClinicTarget ? "오답 미완료" : "오답 완료") : isClinicTarget ? "대상자" : "합격자"}</h1>
            <span>
              {todayPassed
                ? "이전 차시의 보강 예약은 아래에서 확인해 주세요."
                : isBookingConfirmed
                ? (data.booking_status === "attended" ? "출석한 클리닉이 진행 중입니다." : "이용 시간이 끝나면 패스카드가 다시 판정됩니다.")
                : isPendingApproval
                  ? "예약 승인을 기다리고 있습니다. 승인되면 예약완료로 바뀝니다."
                : isClinicTarget
                  ? "미해결 항목이 있습니다. 다음 클리닉 일정을 예약해 주세요."
                  : "선생님께 이 화면을 보여 주세요."}
            </span>
          </div>
        </section>

        {(isClinicTarget || data.current_booking) && (
          <section className="clinic-idcard__booking" aria-label="클리닉 예약 상태">
            <div className="clinic-idcard__booking-heading">
              <span>클리닉 예약 상태</span>
              <strong>{data.booking_status_label}</strong>
            </div>
            {data.current_booking ? (
              <div className="clinic-idcard__booking-schedule">
                {data.current_booking.title && <strong>{data.current_booking.title}</strong>}
                <div>
                  {data.current_booking.date && (
                    <time dateTime={data.current_booking.date}>{data.current_booking.date}</time>
                  )}
                  {data.current_booking.start_time && <span>{data.current_booking.start_time.slice(0, 5)}</span>}
                  {data.current_booking.location && <span>{data.current_booking.location}</span>}
                </div>
              </div>
            ) : (
              <p>현재 유효한 예약이 없습니다.</p>
            )}
          </section>
        )}

        {(isClinicTarget || data.current_booking) && (
          <Link to="/student/clinic" className="clinic-idcard__booking-link">
            {data.current_booking ? "예약 일정 확인하기" : "클리닉 일정 예약하기"}
          </Link>
        )}

        <section className="clinic-idcard__history" aria-labelledby="clinic-idcard-history-title">
          <div className="clinic-idcard__history-heading">
            <h2 id="clinic-idcard-history-title">차시별 상태</h2>
            <span>{data.histories.length}개 차시</span>
          </div>
          {historiesByLecture.length === 0 ? (
            <p className="clinic-idcard__history-empty">아직 표시할 차시 결과가 없습니다.</p>
          ) : (
            historiesByLecture.map(([groupKey, histories]) => {
              const first = histories[0];
              return (
                <div key={groupKey} className="clinic-idcard__history-group">
                  {first?.lecture_title && (
                    <div className="clinic-idcard__lecture">
                      <LectureChip
                        lectureName={first.lecture_title}
                        color={first.lecture_color ?? undefined}
                        chipLabel={first.lecture_chip_label}
                      />
                      <span>{first.lecture_title}</span>
                    </div>
                  )}
                  <div className="clinic-idcard__history-grid">
                    {histories.map((history) => (
                      <div
                        key={`${history.enrollment_id ?? 0}-${history.session_id ?? history.session_order}`}
                        className={`clinic-idcard__history-item ${history.clinic_required ? "clinic-idcard__history-item--fail" : "clinic-idcard__history-item--pass"}`}
                      >
                        <strong>{history.session_display_label || `${history.session_order}차시`}</strong>
                        <span>{wrongCompletionOnly
                          ? (history.clinic_required ? "오답 미완료" : "오답 완료")
                          : history.clinic_required ? "클리닉 대상" : "합격"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </section>
      </main>
    </div>
  );
}
