/* eslint-disable no-restricted-syntax, @typescript-eslint/no-unused-vars, @typescript-eslint/no-explicit-any */
// PATH: src/app_teacher/domains/lectures/pages/SessionDetailPage.tsx
// 차시 상세 — 탭 구조: 학생 + 출석 + 성적 + 시험 + 과제 + 영상 (+ 클리닉 if section_mode)
import { type ReactNode } from "react";
import { sessionScheduleDateLabel } from '@/shared/product/sessions/sessionScheduleDisplay';
import { useSessionScheduleRoster } from '@/shared/hooks/useSessionScheduleRoster';
import { useSessionScheduleScope } from '@/shared/hooks/useSessionScheduleScope';
import { useParams, useNavigate, useSearchParams } from "react-router";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { useQuery } from "@tanstack/react-query";
import { setPreferFullWorkspace } from "@/core/router/MobileWorkspaceRedirect";
import { EmptyState , ICON } from "@/shared/ui/ds";
import { formatPhone } from "@/shared/utils/formatPhone";
import LectureChip from "@/shared/ui/chips/LectureChip";
import StudentNameWithLectureChip, { type LectureInfo } from "@/shared/ui/chips/StudentNameWithLectureChip";
import StudentLectureMemo from "@/shared/ui/enrollment/StudentLectureMemo";
import { useSectionMode } from "@/shared/hooks/useSectionMode";
import { isWeeklyGuideSession, useWeeklyGuideEnabled } from "@/shared/weeklyGuide/api";
import { AchievementBadge } from "@teacher/shared/ui/Badge";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { fetchSession, fetchSessionAttendance } from "../api";
import {
  fetchSessionEnrollments,
  type SessionEnrollmentRow,
} from "@/shared/api/contracts/sessionEnrollments";
import { fetchSessionExams, fetchExamResults } from "@teacher/domains/scores/api";
import {
  getExamResultMaxScore,
  getExamResultScore,
} from "@teacher/domains/results/examResultContract";
import CompactVideoThumbnail from "@teacher/domains/videos/components/CompactVideoThumbnail";
import { fetchVideos, type TeacherVideo } from "@teacher/domains/videos/api";
import { fetchHomeworks } from "@teacher/domains/exams/api";
import { fetchSessionClinicLinks, type ClinicLinkRow } from "@teacher/domains/clinic/api";
import { formatSessionLabel } from "@/shared/product/sessions/sessionOrdering";
import { teacherLectureQueryKeys } from "../queryKeys";
import { fetchSessionScores } from "@/shared/api/contracts/sessionScores";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import SessionAssessmentOverview from "../components/SessionAssessmentOverview";
import assessmentStyles from "../components/SessionAssessmentOverview.module.css";
import VideoStatusBadge from "@/shared/media/video/VideoStatusBadge";
import type { VideoStatus } from "@/shared/api/contracts/videos";

type Tab = "students" | "attendance" | "scores" | "exams" | "homeworks" | "videos" | "clinic";

import { ATTENDANCE_STATUS_CONFIG as STATUS_LABELS } from "@/shared/ui/badges/attendanceStatus";

export default function SessionDetailPage() {
  const { sessionId, lectureId } = useParams<{ sessionId: string; lectureId: string }>();
  const navigate = useNavigate();
  const sid = Number(sessionId);
  const validSessionId = Number.isInteger(sid) && sid > 0;
  const { sectionMode } = useSectionMode();
  const weeklyGuide = useWeeklyGuideEnabled();
  const [searchParams, setSearchParams] = useSearchParams();
  const schedule = searchParams.get('schedule') ?? undefined;
  const scopedRoster = useSessionScheduleRoster(sid, schedule);
  const scheduleSuffix = schedule === undefined ? '' : `?schedule=${encodeURIComponent(schedule)}`;
  const requestedTab = searchParams.get("tab");
  const tab: Tab = ["students", "attendance", "scores", "exams", "homeworks", "videos", ...(sectionMode ? ["clinic"] : [])].includes(requestedTab ?? "")
    ? requestedTab as Tab : "students";
  const setTab = (nextTab: Tab) => setSearchParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set("tab", nextTab);
    return next;
  }, { replace: true });

  const sessionQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionDetail(sid),
    queryFn: () => fetchSession(sid),
    enabled: validSessionId,
  });
  const session = sessionQ.data;

  const attendanceQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionAttendanceScope(sid, schedule),
    queryFn: () => fetchSessionAttendance(sid, schedule),
    enabled: validSessionId,
  });

  // 차시 학생 탭은 SessionEnrollment 기준 list + attendance 매핑 — 출석 row 미생성 학생도 노출
  const enrollmentsQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionEnrollments(sid),
    queryFn: () => fetchSessionEnrollments(sid),
    enabled: validSessionId,
  });

  const examsQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionExamsDetail(sid),
    queryFn: () => fetchSessionExams(sid),
    enabled: validSessionId && tab === "exams",
  });

  const scoresQ = useQuery({
    queryKey: scoresQueryKeys.sessionScoresScope(sid, schedule),
    queryFn: () => fetchSessionScores(sid, schedule),
    enabled: validSessionId && tab === "scores",
  });
  const scoreExams = scoresQ.data?.meta.exams.map((exam) => ({ ...exam, id: exam.exam_id })) ?? [];
  const requestedExam = Number(searchParams.get("exam"));
  const selectedExam = scoreExams.find((exam) => exam.id === requestedExam)?.id ?? scoreExams[0]?.id ?? null;
  const examView = searchParams.get("scoresView") === "exams";
  const setScoreSelection = (view: "all" | "exams", exam = selectedExam) => setSearchParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set("tab", "scores");
    next.set("scoresView", view);
    if (exam != null) next.set("exam", String(exam));
    else next.delete("exam");
    return next;
  }, { replace: true });

  const homeworksQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionHomeworks(sid),
    queryFn: () => fetchHomeworks({ session_id: sid }),
    enabled: validSessionId && tab === "homeworks",
  });

  const videosQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionVideos(sid),
    queryFn: () => fetchVideos({ session: sid }),
    enabled: validSessionId && tab === "videos",
  });

  // 차시 클리닉 탭 = ClinicLink (학생×차시 매핑) SSOT.
  // (이전: ClinicSession = 날짜의 클리닉 스케줄 — 차시 내 누가 클리닉 대상인지 못 봄)
  const clinicLinksQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionClinicLinks(sid),
    queryFn: () => fetchSessionClinicLinks(sid),
    enabled: validSessionId && tab === "clinic" && sectionMode,
  });

  if (sessionQ.isLoading) return <EmptyState scope="panel" tone="loading" title="불러오는 중…" />;
  if (!validSessionId || sessionQ.isError || !session) {
    return (
      <QueryFailure
        title={validSessionId ? "차시를 불러오지 못했습니다" : "잘못된 차시 주소입니다"}
        onRetry={validSessionId ? () => void sessionQ.refetch() : undefined}
      />
    );
  }

  const title = session ? formatSessionLabel(session) : "";
  if (schedule !== undefined && scopedRoster.isPending) return <EmptyState scope="panel" tone="loading" title="수업일 명단 확인 중…" />;
  if (schedule !== undefined && scopedRoster.isError) return <QueryFailure title="선택한 수업일을 확인하지 못했습니다" onRetry={() => void scopedRoster.refetch()} />;
  const enrollments = schedule === undefined ? enrollmentsQ.data : enrollmentsQ.data?.filter(e => scopedRoster.data?.ids.includes(e.enrollment));
  const sessionLectureInfo: LectureInfo | undefined = session
    ? {
        lectureName: session.lecture_title,
        color: session.lecture_color,
        chipLabel: session.lecture_chip_label,
      }
    : undefined;
  const enrollmentPath = session?.lecture
    ? `/workspace/lectures/${session.lecture}/sessions/${sid}/attendance${scheduleSuffix}`
    : "/workspace/lectures";
  const assessmentCreationPath = session?.lecture
    ? `/workspace/lectures/${session.lecture}/sessions/${sid}/scores${scheduleSuffix}`
    : "/workspace/lectures";

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex items-center gap-2 py-0.5">
        <BackBtn onClick={() => navigate(-1)} />
        <h1 className="text-[17px] font-bold flex-1 truncate" style={{ color: "var(--tc-text)" }}>
          {title}
        </h1>
        <FeatureHelp tone="teacher" title="차시 업무 안내" ariaLabel="차시 업무 도움말" />
      </div>

      {/* Session info */}
      {session && (
        <div
          className="rounded-xl flex items-center gap-3"
          style={{ padding: "var(--tc-space-3) var(--tc-space-4)", background: "var(--tc-surface)", border: "1px solid var(--tc-border)" }}
        >
          {session.lecture_color && (
            <LectureChip
              lectureName={session.lecture_title ?? ""}
              color={session.lecture_color}
              chipLabel={session.lecture_chip_label}
              size={ICON.xl}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold" style={{ color: "var(--tc-text)" }}>
              {session.lecture_title}
            </div>
            <div className="text-[12px]" style={{ color: "var(--tc-text-muted)" }}>
              {sessionScheduleDateLabel(session, schedule, searchParams.get('date'))}
              {session.section_label ? ` · ${session.section_label}` : ""}
            </div>
          </div>
        </div>
      )}

      {/* Quick actions */}
      {session.schedule_dates?.length > 0 && <p className="text-xs">학생·출결·성적은 선택한 수업일 기준이며, 시험·과제·영상은 모든 수업일이 함께 사용합니다.</p>}
      <div className="grid grid-cols-2 gap-2">
        <ActionBtn
          label="출석 체크"
          color="var(--tc-success)"
          onClick={() => navigate(`/workspace/mobile/attendance/${sessionId}${scheduleSuffix}`)}
        />
        {weeklyGuide && isWeeklyGuideSession(session) && <ActionBtn label="수업 알림" color="var(--tc-primary)"
          onClick={() => navigate(`/workspace/mobile/classes/${session.lecture}/sessions/${sid}/weekly-guide${scheduleSuffix}`)} />}
        <ActionBtn
          label="성적 입력"
          color="var(--tc-primary)"
          onClick={() => { const params = new URLSearchParams(schedule === undefined ? {} : { schedule }); if (tab === 'scores' && selectedExam != null) params.set('exam', String(selectedExam)); navigate(`/workspace/mobile/scores/${sessionId}${params.size ? `?${params}` : ''}`); }}
        />
      </div>

      {/* Tabs (가로 스크롤) */}
      <div
        className="flex overflow-x-auto"
        style={{ borderBottom: "1px solid var(--tc-border)", WebkitOverflowScrolling: "touch" }}
      >
        {([
          // 학생 카운트는 SessionEnrollment(차시 수강생 전체) 기준. attendance는 출석 상태가 매겨진 row만이라 학생 수와 다름.
          { key: "students" as Tab, label: `학생${enrollments?.length != null ? ` ${enrollments.length}` : ""}` },
          { key: "attendance" as Tab, label: "출석" },
          { key: "scores" as Tab, label: "성적" },
          { key: "exams" as Tab, label: "시험" },
          { key: "homeworks" as Tab, label: "과제" },
          { key: "videos" as Tab, label: "영상" },
          ...(sectionMode ? [{ key: "clinic" as Tab, label: "클리닉" }] : []),
        ]).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className="shrink-0 text-[13px] cursor-pointer"
            style={{
              padding: "12px 14px",
              minHeight: "var(--tc-touch-min)",
              background: "none",
              border: "none",
              borderBottom: tab === t.key ? "2px solid var(--tc-primary)" : "2px solid transparent",
              color: tab === t.key ? "var(--tc-primary)" : "var(--tc-text-secondary)",
              fontWeight: tab === t.key ? 700 : 500,
              whiteSpace: "nowrap",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "students" && (
        <QueryBoundary
          loading={enrollmentsQ.isLoading || attendanceQ.isLoading}
          failed={enrollmentsQ.isError || attendanceQ.isError}
          onRetry={() => { void enrollmentsQ.refetch(); void attendanceQ.refetch(); }}
        >
          <StudentsTab
            enrollments={enrollments ?? []}
            attendances={attendanceQ.data ?? []}
            lectureInfo={sessionLectureInfo}
            navigate={navigate}
            enrollmentPath={enrollmentPath}
          />
        </QueryBoundary>
      )}
      {tab === "attendance" && <QueryBoundary loading={attendanceQ.isLoading || enrollmentsQ.isLoading} failed={attendanceQ.isError || enrollmentsQ.isError} onRetry={() => { void attendanceQ.refetch(); void enrollmentsQ.refetch(); }}><AttendanceTab attendances={attendanceQ.data ?? []} hasEnrollments={Boolean(enrollments?.length)} lectureInfo={sessionLectureInfo} navigate={navigate} sessionId={sid} enrollmentPath={enrollmentPath} /></QueryBoundary>}
      {tab === "scores" && (
        <QueryBoundary loading={scoresQ.isLoading} failed={scoresQ.isError} onRetry={() => void scoresQ.refetch()}>
          <div className={assessmentStyles.workspace}>
            <div className={assessmentStyles.viewSwitch} role="group" aria-label="성적 조회 방식">
              <button type="button" aria-pressed={!examView} onClick={() => setScoreSelection("all")}>종합 조회</button>
              <button type="button" aria-pressed={examView} onClick={() => setScoreSelection("exams")}>시험별 조회</button>
            </div>
            {examView ? (
              <ScoresTab exams={scoreExams} sessionId={sid} selectedExam={selectedExam} onSelectExam={(exam) => setScoreSelection("exams", exam)} lectureInfo={sessionLectureInfo} navigate={navigate} creationPath={assessmentCreationPath} allowedIds={scopedRoster.data?.ids} schedule={schedule} />
            ) : scoresQ.data ? <SessionAssessmentOverview scores={scoresQ.data} creationPath={assessmentCreationPath} /> : null}
          </div>
        </QueryBoundary>
      )}
      {tab === "exams" && <QueryBoundary loading={examsQ.isLoading} failed={examsQ.isError} onRetry={() => void examsQ.refetch()}><ExamsTab exams={examsQ.data ?? []} navigate={navigate} creationPath={assessmentCreationPath} /></QueryBoundary>}
      {tab === "homeworks" && <QueryBoundary loading={homeworksQ.isLoading} failed={homeworksQ.isError} onRetry={() => void homeworksQ.refetch()}><HomeworksTab homeworks={homeworksQ.data ?? []} navigate={navigate} creationPath={assessmentCreationPath} /></QueryBoundary>}
      {tab === "videos" && <QueryBoundary loading={videosQ.isLoading} failed={videosQ.isError} onRetry={() => void videosQ.refetch()}><VideosTab videos={videosQ.data ?? []} navigate={navigate} /></QueryBoundary>}
      {tab === "clinic" && (
        <QueryBoundary loading={clinicLinksQ.isLoading} failed={clinicLinksQ.isError} onRetry={() => void clinicLinksQ.refetch()}>
          <ClinicTab
            links={clinicLinksQ.data ?? []}
            enabled={!!sectionMode}
            lectureInfo={sessionLectureInfo}
            navigate={navigate}
          />
        </QueryBoundary>
      )}
    </div>
  );
}

function QueryFailure({ title, onRetry }: { title: string; onRetry?: () => void }) {
  return (
    <EmptyState
      scope="panel"
      tone="error"
      title={title}
      description="빈 목록으로 처리하지 않고 기존 데이터를 보호했습니다. 연결을 확인한 뒤 다시 시도해 주세요."
      actions={onRetry ? <EmptyActionButton onClick={onRetry}>다시 시도</EmptyActionButton> : undefined}
    />
  );
}

function QueryBoundary({ loading, failed, onRetry, children }: { loading: boolean; failed: boolean; onRetry: () => void; children: ReactNode }) {
  if (loading) return <EmptyState scope="panel" tone="loading" title="불러오는 중…" />;
  if (failed) return <QueryFailure title="차시 데이터를 불러오지 못했습니다" onRetry={onRetry} />;
  return children;
}

/* === Exams tab === */
function ExamsTab({ exams, navigate, creationPath }: { exams: any[]; navigate: any; creationPath: string }) {
  if (!exams.length) return (
    <EmptyState
      scope="panel"
      tone="empty"
      title="이 차시에 등록된 시험이 없습니다"
      description="강의 차시에 시험을 추가하면 성적 입력과 결과 조회가 연결됩니다."
      actions={
        <EmptyActionButton onClick={() => { setPreferFullWorkspace(true); navigate(creationPath); }}>
          시험 추가
        </EmptyActionButton>
      }
    />
  );
  return (
    <div className="flex flex-col gap-1.5">
      {exams.map((e: any) => (
        <button
          key={e.id}
          onClick={() => navigate(`/workspace/mobile/exams/${e.id}`)}
          className="flex items-center gap-3 rounded-xl w-full text-left cursor-pointer"
          style={{
            padding: "var(--tc-space-3) var(--tc-space-4)",
            minHeight: "var(--tc-touch-min)",
            background: "var(--tc-surface)",
            border: "1px solid var(--tc-border)",
          }}
        >
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold truncate" style={{ color: "var(--tc-text)" }}>
              {e.title}
            </div>
            <div className="flex gap-2 text-[11px] mt-0.5" style={{ color: "var(--tc-text-muted)" }}>
              {e.subject && <span>{e.subject}</span>}
              {e.max_score != null && <span>{e.max_score}점</span>}
            </div>
          </div>
          <ChevronRightIcon />
        </button>
      ))}
    </div>
  );
}

/* === Homeworks tab === */
function HomeworksTab({ homeworks, navigate, creationPath }: { homeworks: any[]; navigate: any; creationPath: string }) {
  if (!homeworks.length) return (
    <EmptyState
      scope="panel"
      tone="empty"
      title="이 차시에 등록된 과제가 없습니다"
      description="과제를 추가하면 제출 현황과 미제출 안내를 바로 확인할 수 있습니다."
      actions={
        <EmptyActionButton onClick={() => { setPreferFullWorkspace(true); navigate(creationPath); }}>
          과제 추가
        </EmptyActionButton>
      }
    />
  );
  return (
    <div className="flex flex-col gap-1.5">
      {homeworks.map((h: any) => {
        // backend schema: due_date/max_score 는 meta JSON 안. root-level 도 폴백.
        const due = h.due_date ?? h.meta?.due_date ?? null;
        const max = h.max_score ?? h.meta?.default_max_score ?? h.meta?.max_score ?? null;
        const submitted = h.submitted_count ?? h.submission_count ?? null;
        const total = h.total_count ?? h.enrolled_count ?? null;
        return (
        <button
          key={h.id}
          onClick={() => navigate(`/workspace/mobile/homeworks/${h.id}`)}
          className="flex items-center gap-3 rounded-xl w-full text-left cursor-pointer"
          style={{
            padding: "var(--tc-space-3) var(--tc-space-4)",
            minHeight: "var(--tc-touch-min)",
            background: "var(--tc-surface)",
            border: "1px solid var(--tc-border)",
          }}
        >
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold truncate" style={{ color: "var(--tc-text)" }}>
              {h.title}
            </div>
            <div className="flex gap-2 text-[11px] mt-0.5 flex-wrap" style={{ color: "var(--tc-text-muted)" }}>
              {due && <span>마감 {due}</span>}
              {max != null && <span>{max}점</span>}
              {submitted != null && total != null && (
                <span style={{ color: submitted >= total ? "var(--tc-success)" : "var(--tc-warn)" }}>
                  제출 {submitted}/{total}
                </span>
              )}
            </div>
          </div>
          <ChevronRightIcon />
        </button>
        );
      })}
    </div>
  );
}

/* === Clinic tab ===
   이 차시(session)의 ClinicLink 리스트.
   "어느 학생이 어느 사유로 클리닉 대상인지 + 해소됐는지" 를 한 화면에 표시.
   - reason: AUTO_FAILED / AUTO_RISK / MANUAL_REQUEST / TEACHER_RECOMMEND
   - resolution_type: 해소됐을 때 EXAM_PASS / HOMEWORK_PASS / MANUAL_OVERRIDE / WAIVED / CARRIED_OVER
   - cycle_no: 차수 (이월 시 +1)
*/
const REASON_LABEL: Record<string, string> = {
  AUTO_FAILED: "차시 미통과",
  AUTO_RISK: "위험 자동",
  MANUAL_REQUEST: "요청",
  TEACHER_RECOMMEND: "추천",
};
const RESOLUTION_LABEL: Record<string, { label: string; color: string }> = {
  EXAM_PASS: { label: "시험 통과", color: "var(--tc-success)" },
  HOMEWORK_PASS: { label: "과제 통과", color: "var(--tc-success)" },
  MANUAL_OVERRIDE: { label: "수동 해소", color: "var(--tc-info)" },
  WAIVED: { label: "면제", color: "var(--tc-text-muted)" },
  CARRIED_OVER: { label: "이월", color: "var(--tc-warn)" },
  BOOKING_LEGACY: { label: "예약(레거시)", color: "var(--tc-text-muted)" },
};

function ClinicTab({
  links,
  enabled,
  lectureInfo,
  navigate,
}: {
  links: ClinicLinkRow[];
  enabled: boolean;
  lectureInfo?: LectureInfo;
  navigate: any;
}) {
  if (!enabled) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="이 학원은 클리닉 기능을 사용하지 않습니다"
        description="클리닉 운영을 사용하려면 관리자 설정에서 기능을 활성화해야 합니다."
      />
    );
  }
  if (!links.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="이 차시에서 클리닉 대상 학생이 없습니다"
        description="미통과 또는 수동 추천 학생이 생기면 클리닉 대상자로 표시됩니다."
        actions={
          <EmptyActionButton variant="secondary" onClick={() => navigate("/workspace/mobile/clinic")}>
            클리닉 확인
          </EmptyActionButton>
        }
      />
    );
  }

  // 미해소 먼저, 그 안에서 cycle 큰 순(최근 이월), 그 다음 해소된 항목
  const sorted = [...links].sort((a, b) => {
    const aResolved = a.resolved_at ? 1 : 0;
    const bResolved = b.resolved_at ? 1 : 0;
    if (aResolved !== bResolved) return aResolved - bResolved;
    if (a.cycle_no !== b.cycle_no) return b.cycle_no - a.cycle_no;
    return 0;
  });

  const unresolvedCount = sorted.filter((l) => !l.resolved_at).length;

  return (
    <div className="flex flex-col gap-2">
      <div className="text-[12px]" style={{ color: "var(--tc-text-muted)" }}>
        미해소 {unresolvedCount} / 전체 {sorted.length}
      </div>
      <div className="flex flex-col gap-1.5">
        {sorted.map((l) => {
          const reasonLabel = REASON_LABEL[l.reason] ?? l.reason;
          const isResolved = !!l.resolved_at;
          const resolution = l.resolution_type ? RESOLUTION_LABEL[l.resolution_type] : null;
          return (
            <button
              key={l.id}
              onClick={() => navigate(`/workspace/mobile/clinic`)}
              className="flex items-center gap-3 rounded-xl w-full text-left cursor-pointer"
              style={{
                padding: "var(--tc-space-3) var(--tc-space-4)",
                minHeight: "var(--tc-touch-min)",
                background: "var(--tc-surface)",
                border: "1px solid var(--tc-border)",
                opacity: isResolved ? 0.7 : 1,
              }}
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <StudentNameWithLectureChip
                    name={l.student_name || "학생"}
                    lectures={lectureInfo ? [lectureInfo] : undefined}
                    chipSize={18}
                  />
                  {l.cycle_no > 1 && (
                    <span
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
                      style={{ color: "var(--tc-warn)", background: "color-mix(in srgb, var(--tc-warn) 12%, transparent)" }}
                    >
                      {l.cycle_no}차
                    </span>
                  )}
                </div>
                <div className="flex gap-2 text-[11px] mt-0.5 flex-wrap" style={{ color: "var(--tc-text-muted)" }}>
                  <span>{reasonLabel}</span>
                  {l.is_auto && <span>자동</span>}
                  {l.memo && <span className="truncate max-w-[160px]">{l.memo}</span>}
                </div>
              </div>
              <div className="shrink-0">
                {isResolved && resolution ? (
                  <StatusBadge label={resolution.label} color={resolution.color} />
                ) : (
                  <StatusBadge label="미해소" color="var(--tc-danger)" />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ChevronRightIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="var(--tc-text-muted)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

/* === Students tab === */
// enrollment(차시 수강생 전체)를 base로 하고 attendance를 매핑해 출석 상태 표시.
// 출석 row가 없는 학생도 "미체크" 상태로 노출되어 학원장이 누락된 학생을 확인 가능.
function StudentsTab({
  enrollments,
  attendances,
  lectureInfo,
  navigate,
  enrollmentPath,
}: { enrollments: SessionEnrollmentRow[]; attendances: any[]; lectureInfo?: LectureInfo; navigate: any; enrollmentPath: string }) {
  if (!enrollments.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="수강생이 없습니다"
        description="강의 명부 등록 후에도 이 차시의 수강생은 출결 화면에서 별도로 등록해야 합니다."
        actions={
          <EmptyActionButton onClick={() => { setPreferFullWorkspace(true); navigate(enrollmentPath); }}>
            차시 수강생 등록
          </EmptyActionButton>
        }
      />
    );
  }

  // enrollment_id → attendance row 매핑
  const attendanceByEnrollment = new Map<number, any>();
  for (const a of attendances) {
    const enId = a.enrollment_id ?? a.enrollment;
    if (enId != null) attendanceByEnrollment.set(enId, a);
  }

  return (
    <div className="flex flex-col gap-1.5">
      {enrollments.map((e: any) => {
        const name = e.student_name ?? e.student?.name ?? e.name ?? "이름 없음";
        const studentId = e.student_id ?? e.student?.id;
        const enrollmentId = e.enrollment ?? e.id;
        const att = attendanceByEnrollment.get(enrollmentId);
        const parentPhone = att?.parent_phone ?? e.parent_phone ?? e.student?.parent_phone ?? e.parentPhone;
        const studentPhone = att?.phone ?? e.student_phone ?? e.student?.phone ?? e.studentPhone ?? e.phone;
        const st = att
          ? (STATUS_LABELS[att.status] ?? { label: att.status, color: "var(--tc-text-muted)" })
          : { label: "미체크", color: "var(--tc-text-muted)" };

        return (
          <div key={e.id}>
          <button
            onClick={() => studentId && navigate(`/workspace/mobile/students/${studentId}`)}
            className="flex items-center gap-3 rounded-xl w-full text-left cursor-pointer"
            style={{
              padding: "var(--tc-space-3) var(--tc-space-4)",
              background: "var(--tc-surface)",
              border: "1px solid var(--tc-border)",
            }}
          >
            <div className="flex-1 min-w-0">
              <StudentNameWithLectureChip
                name={name}
                lectures={lectureInfo ? [lectureInfo] : undefined}
                avatarSize={32}
                chipSize={18}
              />
              <div className="flex gap-3 text-[11px] mt-0.5" style={{ color: "var(--tc-text-muted)" }}>
                {parentPhone && <span>부 {formatPhone(parentPhone)}</span>}
                {studentPhone && <span>학 {formatPhone(studentPhone)}</span>}
              </div>
            </div>
            <StatusBadge label={st.label} color={st.color} />
          </button>
          <StudentLectureMemo enrollmentId={enrollmentId} studentName={name}
            lectureTitle={lectureInfo?.lectureName} lectureMemo={e.lecture_memo} studentMemo={e.student_memo} />
          </div>
        );
      })}
    </div>
  );
}

/* === Attendance tab === */
function AttendanceTab({ attendances, hasEnrollments, lectureInfo, navigate, sessionId, enrollmentPath }: { attendances: any[]; hasEnrollments: boolean; lectureInfo?: LectureInfo; navigate: any; sessionId: number; enrollmentPath: string }) {
  const schedule = useSessionScheduleScope();
  if (!attendances.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="출석 데이터가 없습니다"
        description={hasEnrollments ? "출석 체크를 시작하면 학생별 상태가 차시 상세에 반영됩니다." : "먼저 이 차시의 수강생을 등록해야 출석을 확인할 수 있습니다."}
        actions={
          <EmptyActionButton onClick={() => {
            if (!hasEnrollments) setPreferFullWorkspace(true);
            navigate(hasEnrollments ? `/workspace/mobile/attendance/${sessionId}${schedule === undefined ? '' : `?schedule=${encodeURIComponent(schedule)}`}` : enrollmentPath);
          }}>
            {hasEnrollments ? "출석 체크" : "차시 수강생 등록"}
          </EmptyActionButton>
        }
      />
    );
  }

  const counts = attendances.reduce<Record<string, number>>((acc, a) => {
    const s = a.status ?? "UNKNOWN";
    acc[s] = (acc[s] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="flex flex-col gap-3">
      {/* Summary */}
      <div className="grid grid-cols-4 gap-2">
        {Object.entries(counts).map(([status, count]) => {
          const st = STATUS_LABELS[status] ?? { label: status, color: "var(--tc-text-muted)" };
          return (
            <div
              key={status}
              className="rounded-lg flex flex-col items-center py-2"
              style={{ background: "var(--tc-surface)", border: "1px solid var(--tc-border)" }}
            >
              <span className="text-lg font-bold" style={{ color: st.color }}>{count}</span>
              <span className="text-[10px]" style={{ color: "var(--tc-text-muted)" }}>{st.label}</span>
            </div>
          );
        })}
      </div>

      {/* Detail list */}
      <div className="flex flex-col gap-1">
        {attendances.map((a: any) => {
          const name = a.student_name ?? a.name ?? "이름 없음";
          const st = STATUS_LABELS[a.status] ?? { label: a.status, color: "var(--tc-text-muted)" };
          return (
            <div key={a.id}>
            <div
              className="flex justify-between items-center py-2 border-b last:border-b-0"
              style={{ borderColor: "var(--tc-border)" }}
            >
              <StudentNameWithLectureChip
                name={name}
                lectures={lectureInfo ? [lectureInfo] : undefined}
                chipSize={18}
              />
              <StatusBadge label={st.label} color={st.color} />
            </div>
            {a.enrollment_id != null && <StudentLectureMemo enrollmentId={a.enrollment_id} studentName={name}
              lectureTitle={lectureInfo?.lectureName} lectureMemo={a.lecture_memo} studentMemo={a.student_memo} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* === Scores tab === */
function ScoresTab({
  exams,
  sessionId,
  lectureInfo,
  navigate,
  creationPath,
  selectedExam,
  onSelectExam,
  allowedIds,
  schedule,
}: { exams: any[]; sessionId: number; lectureInfo?: LectureInfo; navigate: any; creationPath: string; selectedExam: number | null; onSelectExam: (exam: number) => void; allowedIds?: number[]; schedule?: string }) {

  const resultsQ = useQuery({
    queryKey: teacherLectureQueryKeys.examResultsSession(selectedExam),
    queryFn: () => fetchExamResults(selectedExam!),
    enabled: selectedExam != null,
  });
  const results = schedule === undefined ? resultsQ.data : resultsQ.data?.filter(r => allowedIds?.includes(Number(r.enrollment_id ?? r.enrollment)));

  if (!exams.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="이 차시에 시험이 없습니다"
        description="강의 차시에 시험을 추가하면 성적 입력 버튼이 활성화됩니다."
        actions={
          <EmptyActionButton variant="secondary" onClick={() => { setPreferFullWorkspace(true); navigate(creationPath); }}>
            시험 추가
          </EmptyActionButton>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Exam selector */}
      <div className={assessmentStyles.examSelector} aria-label="시험 선택">
        {exams.map((e: any) => (
          <button
            key={e.id}
            onClick={() => onSelectExam(e.id)}
            aria-pressed={selectedExam === e.id}
            className={assessmentStyles.examOption}
            style={{
              border: selectedExam === e.id ? "2px solid var(--tc-primary)" : "1px solid var(--tc-border)",
              background: selectedExam === e.id ? "var(--tc-primary-bg)" : "var(--tc-surface)",
              color: selectedExam === e.id ? "var(--tc-primary)" : "var(--tc-text-secondary)",
            }}
          >
            {e.title} ({e.max_score ?? 100}점)
          </button>
        ))}
      </div>

      {/* Results */}
      {exams.find((exam: any) => exam.id === selectedExam)?.pass_score > 0 && (
        <p className={assessmentStyles.hint}>통과 기준 {exams.find((exam: any) => exam.id === selectedExam).pass_score}점 · 판정은 저장된 결과를 표시합니다.</p>
      )}
      {selectedExam == null ? (
        <div className="text-sm text-center py-4" style={{ color: "var(--tc-text-muted)" }}>
          시험을 선택하세요
        </div>
      ) : resultsQ.isLoading ? (
        <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
      ) : resultsQ.isError ? (
        <QueryFailure title="시험 결과를 불러오지 못했습니다" onRetry={() => void resultsQ.refetch()} />
      ) : results ? (
        results.length > 0 ? (
          <>
            <div className="flex flex-col gap-1">
              {results.map((r: any) => {
                const name = r.student_name ?? "이름 없음";
                const examMaxScore = exams.find((e: any) => e.id === selectedExam)?.max_score ?? 100;
                const score = getExamResultScore(r);
                const maxScore = getExamResultMaxScore(r, examMaxScore);
                // 미응시 / 임시채점 / 미채점 / 정상점수 4-state 표시.
                // backend admin_exam_results_view 응답의 meta_status·is_provisional SSOT 반영.
                const isNotSubmitted = r.meta_status === "NOT_SUBMITTED";
                const isProvisional = !!r.is_provisional;
                let scoreText: string;
                if (isNotSubmitted) scoreText = "미응시";
                else if (score == null) scoreText = "미채점";
                else scoreText = isProvisional ? `${score}/${maxScore} (임시)` : `${score}/${maxScore}`;
                return (
                  <div
                    key={r.enrollment_id}
                    className="flex justify-between items-center py-2 border-b last:border-b-0"
                    style={{ borderColor: "var(--tc-border)" }}
                  >
                    <StudentNameWithLectureChip
                      name={name}
                      lectures={lectureInfo ? [lectureInfo] : undefined}
                      chipSize={18}
                      className="flex-1 min-w-0"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <AchievementBadge passed={r.final_pass ?? r.passed} achievement={r.achievement} />
                      <span
                        className="text-sm font-bold"
                        style={{ color: (isNotSubmitted || score == null) ? "var(--tc-text-muted)" : "var(--tc-text)" }}
                      >
                        {scoreText}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              onClick={() => navigate(`/workspace/mobile/scores/${sessionId}?exam=${selectedExam}${schedule === undefined ? "" : `&schedule=${encodeURIComponent(schedule)}`}`)}
              className="text-[13px] font-semibold py-2.5 rounded-xl cursor-pointer"
              style={{
                background: "var(--tc-primary)",
                color: "var(--tc-primary-contrast)",
                border: "none",
              }}
            >
              점수 입력 / 수정
            </button>
          </>
        ) : (
          <EmptyState
            scope="panel"
            tone="empty"
            title="결과가 없습니다"
            description="아직 입력된 점수가 없습니다. 점수 입력 화면에서 학생별 점수를 저장하세요."
            actions={
              <EmptyActionButton onClick={() => navigate(`/workspace/mobile/scores/${sessionId}?exam=${selectedExam}${schedule === undefined ? "" : `&schedule=${encodeURIComponent(schedule)}`}`)}>
                점수 입력
              </EmptyActionButton>
            }
          />
        )
      ) : null}
    </div>
  );
}

/* === Videos tab === */
function VideosTab({ videos, navigate }: { videos: TeacherVideo[]; navigate: any }) {
  if (!videos.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="이 차시에 영상이 없습니다"
        description="영상을 업로드하고 차시에 연결하면 시청 현황을 추적할 수 있습니다."
        actions={
          <EmptyActionButton variant="secondary" onClick={() => navigate("/workspace/mobile/videos")}>
            영상 관리
          </EmptyActionButton>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {videos.map((v) => {
        return (
          <button
            key={v.id}
            onClick={() => navigate(`/workspace/mobile/videos/${v.id}`)}
            className="flex items-center gap-3 rounded-xl w-full text-left cursor-pointer"
            style={{
              padding: "var(--tc-space-3) var(--tc-space-4)",
              background: "var(--tc-surface)",
              border: "1px solid var(--tc-border)",
            }}
          >
            <CompactVideoThumbnail thumbnailUrl={v.thumbnail_url} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold truncate" style={{ color: "var(--tc-text)" }}>
                {v.title}
              </div>
              <div className="flex gap-2 text-[11px] mt-0.5" style={{ color: "var(--tc-text-muted)" }}>
                {v.duration_display && <span>{v.duration_display}</span>}
                <VideoStatusBadge status={(v.status ?? "PENDING") as VideoStatus} />
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/* === Shared === */
function StatusBadge({ label, color }: { label: string; color: string }) {
  return (
    <span
      className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
      style={{ color, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
    >
      {label}
    </span>
  );
}

function ActionBtn({ label, color, onClick }: { label: string; color: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="text-sm font-semibold py-2.5 rounded-xl cursor-pointer"
      style={{ background: `color-mix(in srgb, ${color} 10%, transparent)`, color, border: "none" }}
    >
      {label}
    </button>
  );
}

function BackBtn({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex p-1 cursor-pointer" style={{ background: "none", border: "none", color: "var(--tc-text-secondary)" }}>
      <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <polyline points="15 18 9 12 15 6" />
      </svg>
    </button>
  );
}
