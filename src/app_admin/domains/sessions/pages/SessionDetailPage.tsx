// PATH: src/app_admin/domains/sessions/pages/SessionDetailPage.tsx
// ------------------------------------------------------------
// SessionDetailPage (SESSIONS HUB)
// ------------------------------------------------------------
// 책임:
// - sessions 기준 단일 허브
// - 탭 상태 관리
// - 좌측 공용 평가 패널 노출 제어
//
// ❌ 금지
// - 점수/합불/정책 해석
// ------------------------------------------------------------

import { lazy, Suspense, useState, useMemo, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearchParams, Navigate, useNavigate } from "react-router";
import { BarChart3, ChevronDown, ClipboardList, FileText, Plus } from "lucide-react";

import api from "@/shared/api/axios";
import useAuth from "@/auth/hooks/useAuth";
import { getLocalItem, getTenantUserLocalKey, setLocalItem } from "@/shared/utils/safeLocalStorage";
import { useIsMobile } from "@/shared/hooks/useIsMobile";
import { useLectureParams } from "@admin/domains/lectures/hooks/useLectureParams";
import { fetchSessions, sortSessionsByDisplayOrder, type Session } from "@/shared/api/contracts/sessions";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import { Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import RouteFallback from "@/core/router/RouteFallback";
import { AssessmentEditGuardProvider } from "@/shared/ui/assessment/AssessmentEditGuard";
import { CommunityScopeProvider } from "@admin/domains/community/context/CommunityScopeContext";

import AssessmentDeleteBar from "../components/AssessmentDeleteBar";
import SessionAssessmentCreateModals from "../components/SessionAssessmentCreateModals";
import { adminSessionQueryKeys } from "../queryKeys";
import { readAssessmentItemId } from "@/shared/lib/assessmentQueryParams";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { CompactSessionScheduleCard } from "../components/SessionScheduleControls";
import { SessionScheduleControlsContext } from "../components/sessionScheduleControlsContext";
import "./SessionDetailPage.css";

const LazySessionBlock = lazy(() => import("@admin/domains/sessions/components/SessionBlock"));
const SessionEnrollModal = lazy(() => import("@admin/domains/lectures/components/SessionEnrollModal"));
const SessionVideosTab = lazy(() => import("@admin/domains/lectures/components/SessionVideosTab"));
const SessionAssessmentSidePanel = lazy(() => import("../components/SessionAssessmentSidePanel"));
const SessionAttendancePage = lazy(() => import("@admin/domains/lectures/pages/attendance/SessionAttendancePage"));
const SessionScoresEntryPage = lazy(() => import("@admin/domains/lectures/pages/scores/SessionScoresEntryPage"));
const SessionAssessmentWorkspace = lazy(() => import("@admin/domains/sessions/components/SessionAssessmentWorkspace"));
const SessionClinicTab = lazy(() => import("@admin/domains/sessions/components/SessionClinicTab"));
const NoticeAdminPage = lazy(() => import("@admin/domains/community/pages/NoticeAdminPage"));

type SessionTab =
  | "attendance"
  | "scores"
  | "exams"
  | "assignments"
  | "notice"
  | "videos"
  | "clinic";

type SessionAssessmentRemoteKind = "exam" | "homework";

const SESSION_ASSESSMENT_REMOTE_KIND_BY_TAB: Partial<Record<SessionTab, SessionAssessmentRemoteKind>> = {
  exams: "exam",
  assignments: "homework",
};

async function fetchSession(id: number) {
  const res = await api.get(`/lectures/sessions/${id}/`);
  return res.data;
}

export default function SessionDetailPage() {
  const { lectureId, sessionId } = useLectureParams();
  const { user } = useAuth();
  const stripPreference = getTenantUserLocalKey("session-strip:expanded", user?.id);
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const controls = useContext(SessionScheduleControlsContext);
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();

  const lecId = Number(lectureId);
  const sId = Number(sessionId);

  const examId = useMemo(() => {
    return readAssessmentItemId(searchParams, "exam");
  }, [searchParams]);

  const homeworkId = useMemo(() => {
    return readAssessmentItemId(searchParams, "homework");
  }, [searchParams]);

  /* 탭 상태: pathname 기준 (훅 개수 일정 유지 위해 모든 훅을 early return 위에 배치) */
  const basePath = `/workspace/lectures/${lecId}/sessions/${sId}`;
  const activeTab = useMemo((): SessionTab => {
    const p = location.pathname;
    const isIndex = p === basePath || p === basePath + "/";
    if (isIndex) return "attendance";
    if (p.includes("/scores")) return "scores";
    if (p.includes("/exams")) return "exams";
    if (p.includes("/assignments")) return "assignments";
    if (p.includes("/notice")) return "notice";
    if (p.includes("/videos")) return "videos";
    if (p.includes("/clinic")) return "clinic";
    if (p.includes("/attendance")) return "attendance";
    return "attendance";
  }, [location.pathname, basePath]);

  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [openCreateExam, setOpenCreateExam] = useState(false);
  const [openCreateHomework, setOpenCreateHomework] = useState(false);
  const [shortcutHost, setShortcutHost] = useState<HTMLDivElement | null>(null);

  const { data: session, isError: sessionError } = useQuery({
    queryKey: adminSessionQueryKeys.sessionDetail(sId),
    queryFn: () => fetchSession(sId),
    enabled: Number.isFinite(sId),
  });

  const invalidateSession = () => {
    qc.invalidateQueries({ queryKey: adminSessionQueryKeys.sessionEnrollments(sId) });
    qc.invalidateQueries({ queryKey: adminSessionQueryKeys.attendance(sId) });
    qc.invalidateQueries({ queryKey: adminSessionQueryKeys.attendanceMatrix(lecId) });
    qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sId) });
  };

  // ---------- Early returns (모든 훅 호출 이후에만) ----------
  if (!Number.isFinite(lecId) || !Number.isFinite(sId)) {
    return <div className="p-4 text-sm text-[var(--color-error)]">잘못된 접근입니다.</div>;
  }

  const isIndexPath = location.pathname === basePath || location.pathname === basePath + "/";
  if (isIndexPath) {
    return <Navigate to={`${basePath}/attendance`} replace />;
  }

  if (sessionError) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <p className="text-sm text-[var(--color-error)]">세션 정보를 불러올 수 없습니다. 새로고침해 주세요.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <p className="text-sm text-[var(--color-text-muted)]">불러오는 중…</p>
      </div>
    );
  }

  const assessmentRemoteKind = SESSION_ASSESSMENT_REMOTE_KIND_BY_TAB[activeTab];
  const useCompactScoreEntry = isMobile && activeTab === "scores"
    && !searchParams.has("schedule") && !controls?.blockedNotice;
  const hasAttendanceChooser = activeTab === "attendance" && searchParams.get("view") === "sessions";
  const showSessionStrip =
    (activeTab === "attendance" && !isMobile && !hasAttendanceChooser) ||
    (activeTab === "scores" && !useCompactScoreEntry) ||
    activeTab === "exams" ||
    activeTab === "assignments";

  return (
    <AssessmentEditGuardProvider>
      <Suspense fallback={<RouteFallback />}>
      {showSessionStrip && (
        <SessionStripDisclosure key={stripPreference} preferenceKey={stripPreference} lectureId={lecId} sessionId={sId}
          rosterTab={!isMobile && (activeTab === "attendance" || activeTab === "scores") ? activeTab : undefined} />
      )}

      {!showSessionStrip && !useCompactScoreEntry && (!hasAttendanceChooser || controls?.blockedNotice) && (
        <div className="session-detail-session-strip">
          <CompactSessionScheduleCard />
        </div>
      )}
      {controls?.blockedNotice ?? (
        <div className={assessmentRemoteKind != null ? "session-assessment-layout" : "flex flex-col gap-4"}>
          {assessmentRemoteKind != null && (
            <div className="session-assessment-navigation">
              <SessionAssessmentSidePanel
                lectureId={lecId}
                sessionId={sId}
                activeKind={assessmentRemoteKind}
                openCreateExam={openCreateExam}
                onCloseCreateExam={() => setOpenCreateExam(false)}
                onOpenCreateExam={() => setOpenCreateExam(true)}
                openCreateHomework={openCreateHomework}
                onCloseCreateHomework={() => setOpenCreateHomework(false)}
                onOpenCreateHomework={() => setOpenCreateHomework(true)}
              />
              <div className="session-assessment-shortcut-slot" ref={setShortcutHost} />
            </div>
          )}
          <div className="min-w-0 w-full">
            {activeTab === "attendance" && (
              <SessionAttendancePage
                sessionId={sId}
                lectureId={lecId}
                sessionType={session.session_type}
                sessionDate={session.date}
                sessionSelector={<SessionBlock lectureId={lecId} currentSessionId={sId} />}
                onOpenEnrollModal={() => setShowEnrollModal(true)}
              />
            )}

            {activeTab === "exams" &&
              (examId ? (
                <div className="flex flex-col">
                  <SessionAssessmentWorkspace mode="exam" shortcutHost={shortcutHost} />
                  <AssessmentDeleteBar
                    type="exam"
                    id={examId}
                    sessionId={sId}
                    onDeleted={() => navigate(`${basePath}/exams`, {
                      state: { skipAssessmentAutoSelect: true },
                    })}
                  />
                </div>
              ) : (
                <AssessmentEmptyPanel
                  kind="exam"
                  onCreate={() => setOpenCreateExam(true)}
                  onScores={() => navigate(`${basePath}/scores`)}
                />
              ))}

            {activeTab === "scores" && (
              <SessionScoresEntryPage
                key={sId}
                sessionPicker={useCompactScoreEntry ? <SessionBlock lectureId={lecId} currentSessionId={sId} /> : undefined}
                onOpenCreateExam={() => setOpenCreateExam(true)}
                onOpenCreateHomework={() => setOpenCreateHomework(true)}
              />
            )}

            {activeTab === "assignments" &&
              (homeworkId ? (
                <div className="flex flex-col">
                  <SessionAssessmentWorkspace mode="homework" shortcutHost={shortcutHost} />
                  <AssessmentDeleteBar
                    type="homework"
                    id={homeworkId}
                    sessionId={sId}
                    onDeleted={() => navigate(`${basePath}/assignments`)}
                  />
                </div>
              ) : (
                <AssessmentEmptyPanel
                  kind="homework"
                  onCreate={() => setOpenCreateHomework(true)}
                  onScores={() => navigate(`${basePath}/scores`)}
                />
              ))}

            {activeTab === "notice" && (
              <CommunityScopeProvider>
                <NoticeAdminPage embedded />
              </CommunityScopeProvider>
            )}

            {activeTab === "videos" && (
              <SessionVideosTab sessionId={sId} />
            )}

            {activeTab === "clinic" && (
              <SessionClinicTab sessionId={sId} lectureId={lecId} />
            )}
          </div>
        </div>
      )}

      {showEnrollModal && (
        <SessionEnrollModal
          key={`${lecId}:${sId}`}
          lectureId={lecId}
          sessionId={sId}
          isOpen={showEnrollModal}
          onClose={() => setShowEnrollModal(false)}
          onSuccess={invalidateSession}
        />
      )}
      {assessmentRemoteKind == null && (openCreateExam || openCreateHomework) && (
        <SessionAssessmentCreateModals
          lectureId={lecId}
          sessionId={sId}
          openCreateExam={openCreateExam}
          onCloseCreateExam={() => setOpenCreateExam(false)}
          openCreateHomework={openCreateHomework}
          onCloseCreateHomework={() => setOpenCreateHomework(false)}
        />
      )}
      </Suspense>
    </AssessmentEditGuardProvider>
  );
}

function SessionBlock(props: { lectureId: number; currentSessionId: number }) {
  return (
    <Suspense fallback={<span role="status">차시를 불러오는 중…</span>}>
      <LazySessionBlock {...props} />
    </Suspense>
  );
}

function SessionStripDisclosure({ preferenceKey, lectureId, sessionId, rosterTab }: {
  preferenceKey: string | null;
  lectureId: number;
  sessionId: number;
  rosterTab?: "attendance" | "scores";
}) {
  const controls = useContext(SessionScheduleControlsContext);
  const navigate = useNavigate();
  const sessions = useQuery({
    queryKey: adminSessionQueryKeys.lectureSessions(lectureId),
    queryFn: () => fetchSessions(lectureId),
    enabled: !!rosterTab,
    select: sortSessionsByDisplayOrder<Session>,
  });
  const [expanded, setExpanded] = useState(() => !!preferenceKey && getLocalItem(preferenceKey) === "1");
  const panelId = "session-detail-session-picker";

  return (
    <div className="session-detail-session-strip">
      <div className="session-strip-toolbar">
        {rosterTab && controls && <>
          {sessions.isError ? <Button intent="ghost" size="sm" onClick={() => void sessions.refetch()}>차시 목록 다시 불러오기</Button>
            : sessions.data?.some(item => item.id !== sessionId) && (
              <label className="session-strip-field">
                차시
                <select className="ds-select" data-size="sm" aria-label="차시 전환" value={sessionId}
                  onChange={event => {
                    const nextId = event.target.value;
                    const pathname = window.location.pathname;
                    const sessionPath = `/workspace/lectures/${lectureId}/sessions/${sessionId}/`;
                    const currentTab = (["attendance", "scores"] as const).find(
                      tab => pathname.replace(/\/$/, "") === sessionPath + tab,
                    );
                    if (!currentTab) return;
                    void controls.prepareTransition(
                      () => navigate(`/workspace/lectures/${lectureId}/sessions/${nextId}/${currentTab}`),
                      "view", pathname,
                    );
                  }}>
                  {!sessions.data.some(item => item.id === sessionId) && <option value={sessionId}>{controls.title}</option>}
                  {sessions.data.map(item => <option key={item.id} value={item.id}>
                    {[formatSessionBlockLabel(item), item.section_label, item.date].filter(Boolean).join(" · ")}
                  </option>)}
                </select>
              </label>
            )}
          {controls.rosterDayPicker}
        </>}
        <button type="button" className="session-strip-toggle" aria-expanded={expanded} aria-controls={panelId}
          onClick={() => {
            setExpanded(!expanded);
            if (preferenceKey) setLocalItem(preferenceKey, expanded ? "0" : "1");
          }}>
          차시·수업일 {expanded ? "접기" : "펼치기"}
          <ChevronDown size={ICON_FOR_BUTTON.sm} aria-hidden />
        </button>
      </div>
      <div id={panelId} hidden={!expanded}>
        <SessionBlock lectureId={lectureId} currentSessionId={sessionId} />
      </div>
      {!expanded && controls?.needsScheduleRecovery && controls.content}
    </div>
  );
}

function AssessmentEmptyPanel({
  kind,
  onCreate,
  onScores,
}: {
  kind: "exam" | "homework";
  onCreate: () => void;
  onScores: () => void;
}) {
  const isExam = kind === "exam";
  const Icon = isExam ? ClipboardList : FileText;
  const label = isExam ? "시험" : "과제";

  return (
    <section className="session-assessment-empty" aria-label={`${label} 작업 상태`}>
      <div className="session-assessment-empty__icon" aria-hidden>
        <Icon size={24} />
      </div>
      <div className="session-assessment-empty__body">
        <p className="session-assessment-empty__eyebrow">차시 평가</p>
        <h2 className="session-assessment-empty__title">{label} 없음</h2>
        <p className="session-assessment-empty__copy">
          이 차시에 연결된 {label}이 없습니다.
        </p>
      </div>
      <div className="session-assessment-empty__actions">
        <Button
          type="button"
          intent="primary"
          size="md"
          leftIcon={<Plus size={ICON_FOR_BUTTON.md} />}
          onClick={onCreate}
        >
          {label} 추가
        </Button>
        <Button
          type="button"
          intent="secondary"
          size="md"
          leftIcon={<BarChart3 size={ICON_FOR_BUTTON.md} />}
          onClick={onScores}
        >
          성적
        </Button>
      </div>
    </section>
  );
}
