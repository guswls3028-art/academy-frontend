// PATH: src/app_admin/domains/sessions/components/SessionClinicTab.tsx
// 정규 클리닉 탭 — 차시별 클리닉 반 배정 현황 + 보강 대상 하이라이트
// section_mode=true일 때 CLINIC 섹션별 학생 그룹핑

import { useMemo } from "react";
import { homeworkSubmissionLabel } from "@/shared/scoring/homeworkStatus";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import {
  Stethoscope,
  Users,
  UserCheck,
  UserMinus,
  Calendar,
  MapPin,
  Clock,
  ChevronRight,
  AlertCircle,
} from "lucide-react";

import {
  fetchSections,
  type Section,
  fetchSectionAssignments,
  type SectionAssignment,
} from "@/shared/api/contracts/lectureSections";
import { fetchSessions, type Session as LectureSession } from "@/shared/api/contracts/sessions";
import {
  fetchSessionEnrollments,
  type SessionEnrollmentRow,
} from "@/shared/api/contracts/sessionEnrollments";
import { useClinicTargets } from "@admin/domains/clinic/hooks/useClinicTargets";
import type { ClinicTarget } from "@admin/domains/clinic/api/clinicTargets";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import StudentDetailLink from "@admin/domains/students/public/StudentDetailLink";
import { EmptyState, Button } from "@/shared/ui/ds";
import { useSectionMode } from "@/shared/hooks/useSectionMode";
import { adminSessionQueryKeys } from "../queryKeys";
import "./SessionClinicTab.css";

/* ─── Constants ─── */

const DAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"] as const;

const REASON_LABEL: Record<string, string> = {
  exam: "시험 미통과",
  homework: "과제 미통과",
  both: "시험·과제 미통과",
};

/* ─── Types ─── */

interface ClinicSectionGroup {
  section: Section;
  clinicSession: LectureSession | null;
  students: EnrolledStudent[];
}

interface EnrolledStudent {
  enrollmentId: number;
  studentId?: number;
  studentName: string;
  clinicTarget: ClinicTarget | null;
  missingExamPending: boolean;
}

type KPITone = "default" | "success" | "warning" | "error" | "muted";

/* ─── Component ─── */

export default function SessionClinicTab({
  sessionId,
  lectureId,
}: {
  sessionId: number;
  lectureId: number;
}) {
  const navigate = useNavigate();
  const { sectionMode } = useSectionMode();
  const validSessionId = Number.isInteger(sessionId) && sessionId > 0;
  const validLectureId = Number.isInteger(lectureId) && lectureId > 0;

  const sessionQ = useQuery({
    queryKey: adminSessionQueryKeys.sessionDetail(sessionId),
    queryFn: async () => {
      const { default: api } = await import("@/shared/api/axios");
      return (await api.get(`/lectures/sessions/${sessionId}/`)).data as LectureSession;
    },
    enabled: validSessionId,
  });
  const currentSession = sessionQ.data;
  const sessionLoading = sessionQ.isLoading;

  const sectionsQ = useQuery<Section[]>({
    queryKey: adminSessionQueryKeys.lectureSections(lectureId),
    queryFn: () => fetchSections(lectureId),
    enabled: validLectureId,
  });
  const allSections = useMemo(() => sectionsQ.data ?? [], [sectionsQ.data]);
  const sectionsLoading = sectionsQ.isLoading;

  const assignmentsQ = useQuery<SectionAssignment[]>({
    queryKey: adminSessionQueryKeys.sectionAssignments(lectureId),
    queryFn: () => fetchSectionAssignments(lectureId),
    enabled: validLectureId,
  });
  const assignments = useMemo(() => assignmentsQ.data ?? [], [assignmentsQ.data]);
  const assignmentsLoading = assignmentsQ.isLoading;

  const enrollmentsQ = useQuery<SessionEnrollmentRow[]>({
    queryKey: adminSessionQueryKeys.sessionEnrollments(sessionId),
    queryFn: () => fetchSessionEnrollments(sessionId),
    enabled: validSessionId,
  });
  const sessionEnrollments = useMemo(() => enrollmentsQ.data ?? [], [enrollmentsQ.data]);
  const enrollmentsLoading = enrollmentsQ.isLoading;

  const allSessionsQ = useQuery<LectureSession[]>({
    queryKey: adminSessionQueryKeys.lectureSessions(lectureId),
    queryFn: () => fetchSessions(lectureId),
    enabled: validLectureId,
  });
  const allSessions = useMemo(() => allSessionsQ.data ?? [], [allSessionsQ.data]);

  const targetsQ = useClinicTargets();
  const allTargets = useMemo(() => targetsQ.data ?? [], [targetsQ.data]);
  const targetsLoading = targetsQ.isLoading;

  const isLoading = sessionLoading || sectionsLoading || assignmentsLoading || enrollmentsLoading;

  // ── 데이터 가공 ──

  const clinicSections = useMemo(
    () => allSections.filter((s) => s.section_type === "CLINIC" && s.is_active).sort((a, b) => a.label.localeCompare(b.label)),
    [allSections],
  );

  const currentRegularOrder = currentSession?.regular_order ?? currentSession?.order ?? 0;

  const clinicSessionMap = useMemo(() => {
    const map = new Map<number, LectureSession>();
    if (!currentRegularOrder) return map;
    const ids = new Set(clinicSections.map((s) => s.id));
    for (const s of allSessions) {
      const regularOrder = s.regular_order ?? s.order;
      if (s.section && ids.has(s.section) && regularOrder === currentRegularOrder) map.set(s.section, s);
    }
    return map;
  }, [allSessions, clinicSections, currentRegularOrder]);

  const enrollClinicMap = useMemo(() => {
    const map = new Map<number, number | null>();
    for (const a of assignments) map.set(a.enrollment, a.clinic_section);
    return map;
  }, [assignments]);

  const sessionTargetMap = useMemo(() => {
    const map = new Map<number, ClinicTarget>();
    for (const t of allTargets) {
      if (t.session_id === sessionId) {
        if (t.reason === "missing" && t.source_type === "exam" && t.clinic_link_id == null) {
          continue;
        }
        const existing = map.get(t.enrollment_id);
        if (existing) {
          if (existing.clinic_reason !== t.clinic_reason) {
            map.set(t.enrollment_id, { ...existing, clinic_reason: "both", exam_score: undefined, cutline_score: undefined, source_type: null });
          }
        } else {
          map.set(t.enrollment_id, t);
        }
      }
    }
    return map;
  }, [allTargets, sessionId]);

  const pendingMissingExamIds = useMemo(() => new Set(
    allTargets
      .filter((target) => (
        target.session_id === sessionId
        && target.reason === "missing"
        && target.source_type === "exam"
        && target.clinic_link_id == null
      ))
      .map((target) => target.enrollment_id),
  ), [allTargets, sessionId]);

  const enrolledStudents: EnrolledStudent[] = useMemo(
    () => sessionEnrollments.map((se) => ({
      enrollmentId: se.enrollment,
      studentId: se.student_id,
      studentName: se.student_name,
      clinicTarget: targetsLoading ? null : (sessionTargetMap.get(se.enrollment) ?? null),
      missingExamPending: !targetsLoading && pendingMissingExamIds.has(se.enrollment),
    })),
    [pendingMissingExamIds, sessionEnrollments, sessionTargetMap, targetsLoading],
  );

  const sortStudents = (arr: EnrolledStudent[]) =>
    [...arr].sort((a, b) => {
      const at = a.clinicTarget ? 0 : 1;
      const bt = b.clinicTarget ? 0 : 1;
      if (at !== bt) return at - bt;
      const ap = a.missingExamPending ? 0 : 1;
      const bp = b.missingExamPending ? 0 : 1;
      return ap !== bp ? ap - bp : a.studentName.localeCompare(b.studentName);
    });

  const sectionGroups: ClinicSectionGroup[] = useMemo(
    () => clinicSections.map((section) => ({
      section,
      clinicSession: clinicSessionMap.get(section.id) ?? null,
      students: sortStudents(enrolledStudents.filter((s) => enrollClinicMap.get(s.enrollmentId) === section.id)),
    })),
    [clinicSections, enrolledStudents, enrollClinicMap, clinicSessionMap],
  );

  const unassignedStudents = useMemo(() => {
    const ids = new Set(clinicSections.map((s) => s.id));
    return sortStudents(enrolledStudents.filter((s) => {
      const cs = enrollClinicMap.get(s.enrollmentId);
      return cs == null || !ids.has(cs);
    }));
  }, [enrolledStudents, enrollClinicMap, clinicSections]);

  const stats = useMemo(() => {
    const total = enrolledStudents.length;
    const assigned = enrolledStudents.filter((s) => {
      const cs = enrollClinicMap.get(s.enrollmentId);
      return cs != null && clinicSections.some((sec) => sec.id === cs);
    }).length;
    const targets = enrolledStudents.filter((s) => s.clinicTarget != null).length;
    const pending = enrolledStudents.filter((s) => s.missingExamPending).length;
    return { total, assigned, unassigned: total - assigned, targets, pending };
  }, [enrolledStudents, enrollClinicMap, clinicSections]);

  // 반 편성 모드가 꺼져 있으면 접근 차단 (hooks 뒤에 배치)
  if (!sectionMode) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="이 학원은 정규 클리닉을 사용하지 않습니다"
        description="반 편성 모드를 사용하는 학원에서만 이 화면이 보입니다."
      />
    );
  }

  // ── 로딩 / 에러 / 빈 상태 ──

  if (!validSessionId || !validLectureId) {
    return <EmptyState scope="panel" tone="error" title="올바르지 않은 차시 주소입니다" />;
  }
  if (isLoading || allSessionsQ.isLoading || targetsLoading) return <EmptyState scope="panel" tone="loading" title="불러오는 중..." />;
  if (sessionQ.isError || sectionsQ.isError || assignmentsQ.isError || enrollmentsQ.isError || allSessionsQ.isError || targetsQ.isError) {
    return (
      <EmptyState
        scope="panel"
        tone="error"
        title="클리닉 편성 정보를 불러올 수 없습니다"
        description="학생·반·클리닉 대상 중 일부를 빈 값으로 표시하지 않도록 전체 정보를 다시 확인합니다."
        actions={
          <Button intent="secondary" size="sm" onClick={() => {
            void sessionQ.refetch();
            void sectionsQ.refetch();
            void assignmentsQ.refetch();
            void enrollmentsQ.refetch();
            void allSessionsQ.refetch();
            void targetsQ.refetch();
          }}>
            다시 시도
          </Button>
        }
      />
    );
  }
  if (clinicSections.length === 0) return <EmptyState scope="panel" tone="empty" title="클리닉 반이 설정되지 않았습니다" description="강의 상세 > 반 편성 관리에서 클리닉 반을 추가하세요." />;
  if (enrolledStudents.length === 0) return <EmptyState scope="panel" tone="empty" title="이 차시에 등록된 수강생이 없습니다" />;

  return (
    <div className="flex flex-col gap-5">
        {/* KPI */}
        <div className="clinic-tab__kpi-grid">
          <KPICard icon={<Users size={16} />} label="전체 수강생" value={stats.total} tone="default" />
          <KPICard icon={<UserCheck size={16} />} label="클리닉반 배정" value={stats.assigned} tone="success" />
          <KPICard icon={<UserMinus size={16} />} label="미배정" value={stats.unassigned} tone={stats.unassigned > 0 ? "warning" : "muted"} />
          <KPICard icon={<Stethoscope size={16} />} label="클리닉 대상" value={stats.targets} tone={stats.targets > 0 ? "error" : "muted"} hint={targetsLoading ? "확인 중..." : undefined} />
          <KPICard icon={<AlertCircle size={16} />} label="미응시 확인" value={stats.pending} tone={stats.pending > 0 ? "warning" : "muted"} hint="면제 또는 후속 처리가 필요합니다" />
        </div>

        {/* 섹션별 그룹 */}
        {sectionGroups.map((g) => (
          <SectionCard key={g.section.id} group={g} lectureId={lectureId} navigate={navigate} />
        ))}

        {/* 미배정 학생 */}
        {unassignedStudents.length > 0 && (
          <div className="clinic-tab__section clinic-tab__section--warn">
            <div className="clinic-tab__section-header clinic-tab__section-header--warn">
              <div className="clinic-tab__section-badge clinic-tab__section-badge--warn">
                <AlertCircle size={14} />
              </div>
              <div className="clinic-tab__section-info">
                <div className="clinic-tab__section-name clinic-tab__section-name--warn">
                  클리닉반 미배정
                </div>
              </div>
              <div className="clinic-tab__section-right">
                <span className="clinic-tab__count">{unassignedStudents.length}명</span>
              </div>
            </div>
            <div>
              {unassignedStudents.map((s) => <StudentRow key={s.enrollmentId} student={s} />)}
            </div>
          </div>
        )}
    </div>
  );
}

/* ─── Sub-components ─── */

function KPICard({ icon, label, value, tone, hint }: {
  icon: React.ReactNode; label: string; value: number; tone: KPITone; hint?: string;
}) {
  return (
    <div className="clinic-tab__kpi">
      <div className="clinic-tab__kpi-icon" data-tone={tone}>{icon}</div>
      <div>
        <div className="clinic-tab__kpi-label">{label}</div>
        <div className="clinic-tab__kpi-value" data-tone={tone}>{value}</div>
        {hint && <div className="clinic-tab__kpi-hint">{hint}</div>}
      </div>
    </div>
  );
}

function SectionCard({ group, lectureId, navigate }: {
  group: ClinicSectionGroup; lectureId: number; navigate: ReturnType<typeof useNavigate>;
}) {
  const { section, clinicSession, students } = group;
  const targetCount = students.filter((s) => s.clinicTarget != null).length;
  const pendingCount = students.filter((s) => s.missingExamPending).length;

  return (
    <div className="clinic-tab__section">
      <div className="clinic-tab__section-header">
        <div className="clinic-tab__section-badge">{section.label}</div>
        <div className="clinic-tab__section-info">
          <div className="clinic-tab__section-title">
            <span className="clinic-tab__section-name">클리닉 {section.label}반</span>
            {targetCount > 0 && <span className="clinic-tab__target-badge">대상 {targetCount}명</span>}
            {pendingCount > 0 && <span className="clinic-tab__pending-badge">미응시 확인 {pendingCount}명</span>}
          </div>
          <div className="clinic-tab__section-meta">
            <span className="clinic-tab__meta-item">
              <Calendar size={11} />{DAY_LABELS[section.day_of_week] ?? "?"}요일
            </span>
            <span className="clinic-tab__meta-item">
              <Clock size={11} />{section.start_time?.slice(0, 5)}{section.end_time ? ` ~ ${section.end_time.slice(0, 5)}` : ""}
            </span>
            {section.location && (
              <span className="clinic-tab__meta-item"><MapPin size={11} />{section.location}</span>
            )}
          </div>
        </div>
        <div className="clinic-tab__section-right">
          <span className="clinic-tab__count">{students.length}명</span>
          {clinicSession && (
            <Button
              intent="ghost"
              size="sm"
              rightIcon={<ChevronRight size={12} />}
              onClick={() => navigate(`/workspace/lectures/${lectureId}/sessions/${clinicSession.id}/attendance`)}
            >
              클리닉 차시
            </Button>
          )}
        </div>
      </div>

      {students.length === 0 ? (
        <div className="clinic-tab__section-empty">배정된 학생이 없습니다</div>
      ) : (
        <div>{students.map((s) => <StudentRow key={s.enrollmentId} student={s} />)}</div>
      )}
    </div>
  );
}

function StudentRow({ student }: { student: EnrolledStudent }) {
  const t = student.clinicTarget;
  const isTarget = t != null;
  const isPending = student.missingExamPending;
  const reason = t?.clinic_reason ?? "";

  const dotClass = `clinic-tab__dot ${isTarget ? `clinic-tab__dot--${reason === "homework" ? "hw" : reason || "exam"}` : isPending ? "clinic-tab__dot--pending" : "clinic-tab__dot--ok"}`;

  const targetBadgeClass = `clinic-tab__badge ${reason === "homework" ? "clinic-tab__badge--hw" : reason === "both" ? "clinic-tab__badge--both" : "clinic-tab__badge--exam"}`;
  const targetLabel = (reason === "homework" && homeworkSubmissionLabel(t?.submission_state)) || (t?.reason === "missing"
    ? t.source_type === "homework" ? "과제 미제출" : "시험 미응시"
    : REASON_LABEL[reason] ?? reason);

  return (
    <div className="clinic-tab__row">
      <div className={dotClass} />
      <div className="clinic-tab__name">
        <StudentDetailLink studentId={student.studentId} studentName={student.studentName}>
          <StudentNameWithLectureChip
            name={student.studentName}
            clinicHighlight={isTarget}
            enrollmentId={student.enrollmentId}
            avatarSize={24}
          />
        </StudentDetailLink>
      </div>
      <div className="clinic-tab__reason">
        {isTarget && reason !== "both" && t.exam_score != null && t.cutline_score != null && (
          <span className="clinic-tab__score">
            {t.source_type === "homework" ? "과제" : "시험"}{" "}
            <span className="clinic-tab__score-fail">{t.exam_score}</span>
            <span className="clinic-tab__score-cut"> / {t.cutline_score}</span>
          </span>
        )}
        {isTarget && (
          <span className={targetBadgeClass}>{targetLabel}</span>
        )}
        {isPending && (
          <span className="clinic-tab__badge clinic-tab__badge--pending">미응시 확인 필요</span>
        )}
        {!isTarget && !isPending && (
          <span className="clinic-tab__badge clinic-tab__badge--ok">정상</span>
        )}
      </div>
    </div>
  );
}
