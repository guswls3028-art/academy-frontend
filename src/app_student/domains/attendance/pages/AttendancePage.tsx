import { isTransientAttendanceError, useAttendanceSummary } from "../useAttendanceSummary";
/**
 * 출결 현황 — 본인 누적 카운트 + 최근 차시별 상태
 */
import { Link } from "react-router";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { ReviewAttendanceHistory } from "../public/ReviewAttendance";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import EmptyState from "@student/layout/EmptyState";
import { formatYmd } from "@student/shared/utils/date";
import { getAttendanceLabel } from "@/shared/ui/badges/attendanceStatus";
import styles from "./AttendancePage.module.css";
import QrScanLink from "@student/shared/ui/attendance/QrScanLink";

type AttendanceTone = "success" | "warn" | "danger" | "neutral";

const STATUS_TONE: Partial<Record<string, AttendanceTone>> = {
  PRESENT: "success",
  ONLINE: "success",
  SUPPLEMENT: "success",
  LATE: "warn",
  EARLY_LEAVE: "warn",
  ABSENT: "danger",
  RUNAWAY: "danger",
};

export default function AttendancePage() {
  const { user } = useAuthContext();
  const { program } = useProgram();
  const reviewStudent = user?.tenantRole === "student" && isJeongseongwon(program);
  const { data, error, isLoading, isError, isFetching, refetch } = useAttendanceSummary();
  const refreshFailed = isError && isTransientAttendanceError(error);

  if (isLoading) {
    return (
      <StudentPageShell title="출결 현황">
        <div className={styles.loadingStack}>
          <div className={`stu-skel ${styles.loadingSummary}`} />
          <div className={`stu-skel ${styles.loadingList}`} />
        </div>
      </StudentPageShell>
    );
  }

  if (!data || (isError && !refreshFailed)) {
    return (
      <StudentPageShell title="출결 현황">
        <EmptyState
          title="출결 정보를 불러오지 못했습니다"
          description="잠시 후 다시 시도해 주세요."
          onRetry={() => refetch()}
        />
      </StudentPageShell>
    );
  }

  const { summary, recent } = data;
  const hasAny = summary.total > 0;

  return (
    <StudentPageShell title="출결 현황" description="누적 출결과 최근 차시 상태입니다. 출석은 현장·영상·보강을 합산하며, 전체에는 미입력·자료·부재·퇴원 기록도 포함됩니다." descriptionMode="help">
      <QrScanLink />
      {refreshFailed && (
        <div className="stu-panel">
          <p role="status">
            {isFetching ? "출결 정보를 다시 확인하고 있습니다." : "최신 출결 정보를 확인하지 못했습니다. 이전에 확인한 출결을 표시합니다."}
          </p>
          <button type="button" className="stu-btn stu-btn--secondary" disabled={isFetching} onClick={() => void refetch()}>
            다시 시도
          </button>
        </div>
      )}
      {!hasAny ? (
        <EmptyState
          title="출결 기록이 없습니다"
          description="수업이 시작되면 차시별 출결이 표시됩니다."
        />
      ) : (
        <div className={styles.contentStack}>
          {/* KPI */}
          <section className={`stu-panel ${styles.kpiGrid}`}>
            <KpiCell label="전체" value={summary.total} />
            <KpiCell label="출석" value={summary.present} tone="success" />
            <KpiCell label="지각·조퇴" value={summary.late + summary.early_leave} tone="warn" />
            <KpiCell label="결석·이탈" value={summary.absent + summary.runaway} tone="danger" />
          </section>

          {/* 최근 출결 */}
          {reviewStudent ? <ReviewAttendanceHistory rows={recent} /> : (
          <section>
            <h3 className={styles.sectionTitle}>
              최근 출결 ({recent.length})
            </h3>
            <div className={styles.recentList}>
              {recent.map((row) => {
                const content = <>
                  <div className={styles.recentContent}>
                    <div className={styles.recentTitle}>
                      {row.lecture_title || row.session_title || "차시"}
                    </div>
                    <div className={`stu-muted ${styles.recentMeta}`}>
                      {row.session_title} · {row.date ? formatYmd(row.date) : "-"}
                      {row.qr_checked_in_at && <span> · QR {new Date(row.qr_checked_in_at).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" })}</span>}
                      {row.can_view_session !== true && <span className={styles.historyHint}>출결 이력</span>}
                    </div>
                  </div>
                  <span
                    className={styles.statusPill}
                    data-tone={STATUS_TONE[row.status] ?? "neutral"}
                  >
                    {getAttendanceLabel(row.status)}
                  </span>
                </>;
                return row.can_view_session === true ? (
                  <Link key={row.session_id} to={`/student/sessions/${row.session_id}`}
                    className={`stu-panel stu-panel--pressable ${styles.recentLink}`}>
                    {content}
                  </Link>
                ) : (
                  <div key={row.session_id} className={`stu-panel ${styles.recentLink}`}>
                    {content}
                  </div>
                );
              })}
            </div>
          </section>
          )}
        </div>
      )}
    </StudentPageShell>
  );
}

function KpiCell({ label, value, tone = "neutral" }: { label: string; value: number; tone?: AttendanceTone }) {
  return (
    <div className={styles.kpiCell}>
      <div className={styles.kpiValue} data-tone={tone}>{value}</div>
      <div className={styles.kpiLabel}>{label}</div>
    </div>
  );
}
