import { useJeongseongwonProgram } from "@/shared/program";
import { schoolNameOrLevel } from "@/shared/product/students/schoolLevel";
import StudentRemovalDialog from "@/shared/product/students/StudentRemovalDialog";
// PATH: src/app_admin/domains/students/overlays/StudentsDetailOverlay.tsx
// 학생 상세 팝업 — URL/뒤로가기를 유지하면서 현재 업무 화면 위에 표시

import { useParams, useNavigate, useLocation } from "react-router";
import { collectionPath, currentSchoolReportPeriod, parseSchoolReportPeriod, schoolReportParams } from "@/shared/product/schoolReports/period";
import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useCallback,
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { ChevronDown, FolderOpen, MonitorSmartphone, Pencil } from "lucide-react";
import api from "@/shared/api/axios";
import { useIsMobile } from "@/shared/hooks/useIsMobile";
import { useModalKeyboard } from "@/shared/ui/modal/useModalKeyboard";
import { useStudentMemo } from "./useStudentMemo";
import AccountNotificationHistory from "@/shared/product/students/AccountNotificationHistory";

import {
  getStudentDetail,
  fetchStudentCustomFields,
  getTags,
  attachStudentTag,
  detachStudentTag,
  studentAccountStateLabel,
  toggleStudentActive,
  type ClientEnrollmentLite,
  type ClientStudentTag,
} from "../api/students.api";
import LectureChip from "@/shared/ui/chips/LectureChip";
import {
  type StudentExamGrade,
  type StudentGradesResponse,
} from "@/shared/api/contracts/studentGrades";
import { EmptyState, Button, CloseButton, Badge, ICON, type BadgeTone } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { formatPhone, formatStudentPhoneDisplay, formatOmrCode, formatGenderDisplay } from "@/shared/utils/formatPhone";
import { adminStudentsQueryKeys } from "../queryKeys";
import StudentWrongNoteBuilder from "@admin/domains/results/public/StudentWrongNoteBuilder";
import StudentHomeworkFiles from "@/shared/product/students/StudentHomeworkFiles";
import StudentHomeworkTab from "./StudentHomeworkTab";
import AccountGuidanceModal from "../components/AccountGuidanceModal";
import PasswordResetModal, { type PwResetTarget } from "../components/PasswordResetModal";
import styles from "./StudentsDetailOverlay.module.css";
import profileStyles from "./StudentDetailProfile.module.css";
import StudentActivityPanel from "@/shared/studentSupport/StudentActivityPanel";
import { openStudentSupportPreview } from "@/shared/studentSupport/studentSupport.api";
import StudentExamCorrectionCard from "./StudentExamCorrectionCard";
import { studentDetailGradesQuery } from "./studentDetailGradesQuery";

const StudentScoreTrendChart = lazy(() => import("@/shared/ui/assessment/StudentScoreTrendChart"));
const StudentFormModal = lazy(() => import("../components/EditStudentModal"));
const SchoolReportDetail = lazy(() => import("@/shared/product/schoolReports/SchoolReportDetail"));
const StudentSurveyHistory = lazy(() => import("@admin/domains/surveys/public/StudentSurveyHistory"));
const TagCreateModal = lazy(() => import("../components/TagCreateModal"));
const StudentEnrollmentMatrixDrawer = lazy(() => import("../components/StudentEnrollmentMatrixDrawer"));
const StudentStorageExplorer = lazy(() => import("@admin/domains/storage/components/StudentStorageExplorer"));

type StatTabKey = "enroll" | "submissions" | "score" | "school-report" | "homework" | "wrong-note" | "clinic" | "question" | "activity";
type ExamSessionScope = "all" | "REGULAR" | "SUPPLEMENT";

const EXAM_SESSION_SCOPE_OPTIONS: Array<{
  value: ExamSessionScope;
  label: string;
}> = [
  { value: "all", label: "전체" },
  { value: "REGULAR", label: "정규 수업" },
  { value: "SUPPLEMENT", label: "보강" },
];
type ClinicParticipant = {
  id: number | string;
  session?: number | string | null;
  status?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  student_name?: string | null;
  session_date?: string | null;
  session_start_time?: string | null;
  session_location?: string | null;
  clinic_reason?: string | null;
};

type CommunityPost = {
  id: number | string;
  replies_count?: number | null;
  reply_count?: number | null;
  post_type?: string | null;
  title?: string | null;
  created_at?: string | null;
  created_by_display?: string | null;
};

type HistoryPage<T> = { results: T[]; count: number; hasNext: boolean };
function historyPage<T>(value: T[] | { results: T[]; count?: number; next?: string | null }): HistoryPage<T> {
  if (Array.isArray(value)) return { results: value, count: value.length, hasNext: false };
  if (!Array.isArray(value?.results)) throw new Error("기록 응답을 확인할 수 없습니다.");
  return { results: value.results, count: value.count ?? value.results.length, hasNext: Boolean(value.next) };
}

type StudentsDetailOverlayProps = {
  /** 라우트가 아닌 곳(예: 모달)에서 띄울 때 전달. 있으면 onClose로만 닫고 라우트 변경 없음 */
  studentId?: number;
  onClose?: () => void;
  /** 다른 AdminModal 위에서 열 때 사용하는 명시적 레이어 */
  layer?: "workspace" | "modal";
};

export default function StudentsDetailOverlay(props: StudentsDetailOverlayProps = {}) {
  const routeParams = useParams();
  const id = props.studentId ?? Number(routeParams.studentId);
  return <StudentDetailContent key={id} {...props} studentId={id} />;
}

function StudentDetailContent({
  studentId,
  onClose: closeOverride,
  layer = "workspace",
}: StudentsDetailOverlayProps = {}) {
  const routeParams = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const id = studentId ?? Number(routeParams.studentId);
  const [returnFocusTarget] = useState<HTMLElement | null>(() => {
    const activeElement = document.activeElement as HTMLElement | null;
    if (activeElement && activeElement !== document.body) return activeElement;
    return null;
  });
  const closeDetail = useCallback(() => {
    if (closeOverride) {
      closeOverride();
      return;
    }
    if (location.key === "default") {
      navigate("/workspace/students/home", { replace: true });
      return;
    }
    navigate(-1);
  }, [closeOverride, location.key, navigate]);
  const qc = useQueryClient();
  const academyRoster = useJeongseongwonProgram();
  const studentQueryKey = ["student", id] as const;
  const studentsQueryKey = ["students"] as const;

  const [tab, setTab] = useState<StatTabKey>(() =>
    location.pathname === collectionPath || new URLSearchParams(location.search).get("tab") === "school-report" ? "school-report" : "enroll");
  const [reportPeriod, setReportPeriod] = useState(() =>
    parseSchoolReportPeriod(Object.fromEntries(new URLSearchParams(location.search))) ?? currentSchoolReportPeriod());
  const [accountToolsOpen, setAccountToolsOpen] = useState(false);
  const [accountHistoryOpen, setAccountHistoryOpen] = useState(false);
  const tabId = useId();
  const leaving = useRef(false);
  const [editOpen, setEditOpen] = useState(false);
  const [tagCreateOpen, setTagCreateOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [supportOpening, setSupportOpening] = useState(false);
  const [accountNoticeOpen, setAccountNoticeOpen] = useState(false);
  const [passwordResetOpen, setPasswordResetOpen] = useState(false);
  const [passwordResetTarget, setPasswordResetTarget] = useState<PwResetTarget>("student");
  const [passwordResetting, setPasswordResetting] = useState(false);

  useEffect(
    () => () => {
      window.requestAnimationFrame(() => {
        const studentTrigger = document.querySelector<HTMLElement>(
          `[data-student-detail-trigger="${id}"]`,
        );
        if (
          returnFocusTarget?.isConnected &&
          returnFocusTarget.hasAttribute("data-student-detail-trigger")
        ) {
          returnFocusTarget.focus();
        } else if (studentTrigger) {
          studentTrigger.focus();
        } else if (returnFocusTarget?.isConnected) {
          returnFocusTarget.focus();
        }
      });
    },
    [id, returnFocusTarget],
  );

  const [inventoryOpen, setInventoryOpen] = useState(false);

  const { data: student, isLoading, isError, error: studentError, refetch: refetchStudent } = useQuery({
    queryKey: adminStudentsQueryKeys.studentDetail(id),
    queryFn: () => getStudentDetail(id),
    enabled: Number.isInteger(id) && id > 0,
  });
  const memo = useStudentMemo(id, student);
  const saveMemo = memo.save;
  const isMobile = useIsMobile();
  const [mobileProfileOpen, setMobileProfileOpen] = useState(memo.hasDraft);
  const showProfile = !isMobile || mobileProfileOpen || memo.dirty;
  const onClose = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    void saveMemo().then((saved) => {
      if (saved) closeDetail();
      else leaving.current = false;
    });
  }, [saveMemo, closeDetail]);
  const onNavigate = (path: string) => {
    if (leaving.current) return;
    leaving.current = true;
    void memo.save().then((saved) => {
      if (!saved) { leaving.current = false; return; }
      closeOverride?.();
      navigate(path);
    });
  };
  useModalKeyboard(true, () => {
    if (inventoryOpen) setInventoryOpen(false);
    else onClose();
  }, () => {});
  const { data: customFieldDefinitions = [], isError: customFieldsError, refetch: refetchCustomFields } = useQuery({
    queryKey: adminStudentsQueryKeys.customFields,
    queryFn: () => fetchStudentCustomFields(true),
    enabled: showProfile,
  });

  const { data: tags } = useQuery({
    queryKey: adminStudentsQueryKeys.tags,
    queryFn: getTags,
    enabled: showProfile,
  });

  // 공유 데이터: 대시보드 + 탭에서 중복 호출 제거
  const {
    data: gradesData,
    isLoading: gradesLoading,
    isError: gradesError,
    refetch: refetchGrades,
  } = useQuery({
    ...studentDetailGradesQuery(id),
    enabled: Number.isInteger(id) && id > 0,
    refetchOnMount: "always",
  });
  const examGrades = gradesData?.exams ?? [];
  const homeworkGrades = gradesData?.homeworks ?? [];

  const clinic = useInfiniteQuery({
    queryKey: adminStudentsQueryKeys.studentClinicPages(id),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const res = await api.get("/clinic/participants/", { params: { student: id, page_size: 50, page: pageParam } });
      return historyPage<ClinicParticipant>(res.data);
    },
    getNextPageParam: (last, _pages, page) => last.hasNext ? page + 1 : undefined,
    enabled: Number.isInteger(id) && id > 0,
  });
  const questions = useInfiniteQuery({
    queryKey: adminStudentsQueryKeys.studentQuestionPages(id),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const res = await api.get("/community/posts/", { params: { author_student: id, post_type: "qna", page_size: 50, page: pageParam } });
      return historyPage<CommunityPost>(res.data);
    },
    getNextPageParam: (last, _pages, page) => last.hasNext ? page + 1 : undefined,
    enabled: Number.isInteger(id) && id > 0,
  });
  const clinicData = Array.from(new Map((clinic.data?.pages.flatMap((page) => page.results) ?? []).map((record) => [record.id, record])).values());
  const questionsData = Array.from(new Map((questions.data?.pages.flatMap((page) => page.results) ?? []).map((record) => [record.id, record])).values());
  const addTag = useMutation({
    mutationFn: (tagId: number) => attachStudentTag(id, tagId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentDetail(id) });
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.tags });
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
    },
    onError: () => { feedback.error("처리에 실패했습니다."); },
  });

  const removeTag = useMutation({
    mutationFn: (tagId: number) => detachStudentTag(id, tagId),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentDetail(id) }),
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students }),
    ]),
    onError: () => { feedback.error("처리에 실패했습니다."); },
  });

  const toggleActive = useMutation({
    mutationFn: (nextActive: boolean) => toggleStudentActive(id, nextActive),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentDetail(id) });
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
    },
    onError: () => { feedback.error("처리에 실패했습니다."); },
  });

  // 에러 상태 (존재하지 않는 학생 ID 등)
  const invalidId = !Number.isInteger(id) || id <= 0;
  const unavailableStudent = invalidId || (studentError as { response?: { status?: number } })?.response?.status === 404;
  if (invalidId || isError || (!isLoading && !student)) {
    return (
      <StudentDetailShell onClose={onClose} layer={layer}>
        <div className={`ds-overlay-body ${styles.bodyPadded}`}>
          <EmptyState scope="panel" tone="error" title={unavailableStudent ? "학생 정보를 찾을 수 없습니다" : "학생 정보를 불러오지 못했습니다"} description={unavailableStudent ? "학생 목록에서 대상을 다시 확인해 주세요." : "연결 상태를 확인한 뒤 다시 시도해 주세요."} />
          <div className={styles.centerAction}>
            {!unavailableStudent && <Button intent="primary" size="sm" onClick={() => { void refetchStudent(); }}>다시 불러오기</Button>}
            <Button intent="secondary" size="sm" onClick={onClose}>닫기</Button>
          </div>
        </div>
      </StudentDetailShell>
    );
  }

  // 로딩 스켈레톤
  if (isLoading || !student) {
    return (
      <StudentDetailShell onClose={onClose} layer={layer}>
        <header className="ds-overlay-header">
          <div className="ds-overlay-header__inner">
            <div className="ds-overlay-header__left">
              <div className="ds-overlay-header__avatar-wrap" aria-hidden>
                <span className={`ds-overlay-header__avatar ${styles.skeletonAvatar}`}>
                  &nbsp;
                </span>
              </div>
              <div className="ds-overlay-header__title-block">
                <div className={styles.skeletonTitle} />
                <div className={styles.skeletonSubtitle} />
              </div>
            </div>
          </div>
        </header>
        <div className={`ds-overlay-body ${styles.bodyPadded}`}>
          <EmptyState scope="panel" tone="loading" title="학생 정보를 불러오는 중..." />
        </div>
      </StudentDetailShell>
    );
  }

  const schoolDisplay = schoolNameOrLevel(student);
  const studentTagIds = new Set(student.tags.map((tag) => tag.id));
  const availableTags = tags?.filter((tag) => !studentTagIds.has(tag.id)) ?? [];

  const studentTools = (
    <div className={profileStyles.studentTools}>
      <Button
        type="button"
        intent="ghost"
        size="sm"
        disabled={supportOpening}
        aria-label={supportOpening ? "여는 중…" : "학생 화면 보기"}
        leftIcon={<MonitorSmartphone size={ICON.sm} aria-hidden />}
        onClick={async () => {
          setSupportOpening(true);
          try {
            await openStudentSupportPreview(id);
          } catch (error) {
            feedback.error(error instanceof Error ? error.message : "학생 화면을 열지 못했습니다.");
          } finally {
            setSupportOpening(false);
          }
        }}
      >
        {supportOpening ? "여는 중…" : isMobile ? "학생 화면" : "학생 화면 보기"}
      </Button>
      <Button
        intent="ghost"
        size="sm"
        leftIcon={<FolderOpen size={ICON.sm} aria-hidden />}
        onClick={() => setInventoryOpen(true)}
      >
        학생 자료
      </Button>
    </div>
  );

  return (
    <>
      <StudentDetailShell onClose={onClose} layer={layer}>
          <header className={`ds-overlay-header ${styles.detailHeader}`}>
            <div className="ds-overlay-header__inner">
              <div className="ds-overlay-header__left">
                <div className="ds-overlay-header__avatar-wrap" aria-hidden>
                  <span className={`ds-overlay-header__avatar ${styles.identityAvatar}`}>
                    {student.profilePhotoUrl ? (
                      <img src={student.profilePhotoUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      (student.name || "?")[0]
                    )}
                  </span>
                </div>
                <div className={`ds-overlay-header__title-block ${styles.headerTitleBlock}`}>
                  <h1 className="ds-overlay-header__title" title={student.name}>
                    {student.name}
                  </h1>
                  <p className={styles.schoolSummary}>
                    {[schoolDisplay, student.grade != null ? student.grade + "학년" : null, student.schoolClass ? student.schoolClass + "반" : null].filter(Boolean).join(" · ") || "학교 정보 미등록"}
                  </p>
                  <div className={styles.identityMeta}>
                    <Badge tone={student.active ? "success" : "muted"} size="sm">{student.active ? "관리 중" : "관리 제외"}</Badge>
                    <Badge tone="muted" size="sm">{studentAccountStateLabel(student.accountState)}</Badge>
                  </div>
                </div>
              </div>
              <div className="ds-overlay-header__right">
                {!isMobile && studentTools}
                <div className={`ds-overlay-header__actions ${styles.headerActions}`}>
                  <Button type="button" intent="secondary" size="sm" leftIcon={<Pencil aria-hidden />} onClick={() => { void memo.save().then((saved) => { if (saved) setEditOpen(true); }); }}>정보 수정</Button>
                  <Button type="button" intent="ghost" size="sm" rightIcon={<ChevronDown aria-hidden />} aria-expanded={accountToolsOpen} aria-controls={tabId + "-account-tools"} onClick={() => setAccountToolsOpen((open) => !open)}>계정·관리</Button>
                </div>
              </div>
            </div>
            <div id={tabId + "-account-tools"} hidden={!accountToolsOpen} className={`${profileStyles.accountTools} ds-record-reveal`} aria-label="학생 계정·관리">
                  <Button
                    intent="secondary"
                    size="sm"
                    disabled={toggleActive.isPending}
                    onClick={() => toggleActive.mutate(!student.active)}
                  >
                    {toggleActive.isPending ? "변경 중…" : student.active ? "관리 대상에서 제외" : "관리 대상으로 포함"}
                  </Button>
                  <Button
                    type="button"
                    intent="secondary"
                    size="sm"
                    onClick={() => setAccountNoticeOpen(true)}
                  >
                    로그인 정보 안내 알림톡
                  </Button>
                  <Button
                    type="button"
                    intent="secondary"
                    size="sm"
                    onClick={() => {
                      setPasswordResetTarget("student");
                      setPasswordResetOpen(true);
                    }}
                  >
                    비밀번호 초기화
                  </Button>
                  <Button type="button" intent="danger" size="sm" onClick={() => { void memo.save().then((saved) => { if (saved) setDeleteConfirmOpen(true); }); }}>
                    {academyRoster ? "퇴원 처리" : "삭제"}
                  </Button>
            </div>
          </header>

          <div className={`ds-overlay-body ${profileStyles.detailBody}`} data-testid="student-detail-scroll">
            {isMobile && <div className={profileStyles.profileTools}>
              <Button
                intent="secondary"
                size="sm"
                aria-expanded={showProfile}
                aria-controls={tabId + "-profile"}
                rightIcon={<ChevronDown size={ICON.sm} aria-hidden />}
                onClick={() => {
                  if (showProfile) void saveMemo().then((saved) => { if (saved) setMobileProfileOpen(false); });
                  else setMobileProfileOpen(true);
                }}
              >
                {showProfile ? "연락처·메모 접기" : "연락처·메모 보기"}
              </Button>
              {studentTools}
            </div>}
            <aside id={tabId + "-profile"} aria-label="연락처·메모" hidden={!showProfile} className={profileStyles.profilePanel}>
              {showProfile && <>
                {/* 연락처 */}
                <div className="ds-overlay-sidebar-section">
                  <div className="ds-overlay-sidebar-section__title">연락처</div>
                  <div className="ds-overlay-info-rows">
                    <InfoRow label="학부모 전화" value={formatPhone(student.parentPhone)} copyable />
                    <InfoRow label="학생 전화" value={formatStudentPhoneDisplay(student.studentPhone)} copyable />
                  </div>
                </div>

                <div className="ds-overlay-sidebar-section">
                  <div className="ds-overlay-sidebar-section__title">학생 공통 메모</div>
                  <textarea
                    aria-label="학생 공통 메모"
                    className={"ds-textarea w-full " + styles.memoTextarea}
                    rows={4}
                    value={memo.value}
                    placeholder="학생 지도·상담에 필요한 메모"
                    onChange={(event) => memo.change(event.target.value)}
                    onBlur={() => { void memo.save(); }}
                  />
                  <div className={profileStyles.memoFooter}>
                    <span role={memo.status === "error" ? "alert" : "status"}>
                      {memo.status === "saving" ? "저장 중…" : memo.status === "error" ? "저장 실패 · 입력은 유지됩니다" : memo.dirty ? "저장할 변경 내용이 있습니다" : memo.status === "saved" ? "저장됨" : "입력 후 다른 곳을 누르면 저장"}
                    </span>
                    {(memo.dirty || memo.status === "error") && <Button intent="secondary" size="sm" onClick={() => { void memo.save(); }}>{memo.status === "error" ? "다시 저장" : "저장"}</Button>}
                  </div>
                </div>
                {(student.psNumber || student.omrCode) && (
                  <section className="ds-overlay-sidebar-section">
                    <div className="ds-overlay-sidebar-section__title">아이디·시험코드</div>
                    <div className="ds-overlay-info-rows">
                      {student.psNumber && <InfoRow label="아이디" value={student.psNumber} accent copyable />}
                      {student.omrCode && <InfoRow label="시험코드" value={formatOmrCode(student.omrCode)} accent copyable />}
                    </div>
                  </section>
                )}
                <details className={"ds-overlay-sidebar-section " + profileStyles.accountHistory}>
                  <summary className="ds-overlay-sidebar-section__title">학생 기본 정보</summary>
                  <div className="ds-overlay-info-rows">
                    {schoolDisplay && <InfoRow label={student.school ? "학교" : "학교급"} value={schoolDisplay} />}
                    {student.schoolType === "HIGH" && student.originMiddleSchool && (
                      <InfoRow label="출신중학교" value={student.originMiddleSchool} />
                    )}
                    {student.grade != null && <InfoRow label="학년" value={`${student.grade}학년`} />}
                    {student.schoolClass != null && student.schoolClass !== "" && <InfoRow label="반" value={student.schoolClass} />}
                    {student.major && <InfoRow label="계열" value={student.major} />}
                    {student.gender && <InfoRow label="성별" value={formatGenderDisplay(student.gender)} />}
                    <InfoRow label="등록일" value={student.registeredAt?.slice(0, 10)} />
                    {student.address && <InfoRow label="주소" value={student.address} />}
                  </div>
                </details>

                {customFieldsError && <div role="alert" className={profileStyles.sectionError}>맞춤 정보를 불러오지 못했습니다. <Button intent="ghost" size="sm" onClick={() => { void refetchCustomFields(); }}>다시 불러오기</Button></div>}
                {customFieldDefinitions.some(
                  (definition) => {
                    const value = student.customFields[definition.key];
                    return value !== null && value !== undefined && value !== "";
                  },
                ) && (
                  <div className="ds-overlay-sidebar-section">
                    <div className="ds-overlay-sidebar-section__title">맞춤 정보</div>
                    <div className="ds-overlay-info-rows">
                      {customFieldDefinitions.map((definition) => {
                        const value = student.customFields[definition.key];
                        return value === null || value === undefined || value === ""
                          ? null
                          : (
                            <InfoRow
                              key={definition.key}
                              label={definition.label}
                              value={String(value)}
                            />
                          );
                      })}
                    </div>
                  </div>
                )}

                {/* 태그 */}
                <div className="ds-overlay-sidebar-section">
                  <div className="ds-overlay-sidebar-section__title">
                    태그
                    {student.tags?.length > 0 && <span className="ds-overlay-sidebar-section__count">{student.tags.length}</span>}
                  </div>
                  <div className="ds-overlay-tags">
                    {student.tags.length ? (
                      student.tags.map((tag: ClientStudentTag) => {
                        const c = tag.color.toLowerCase();
                        const lightColors = ["#eab308", "#06b6d4"];
                        const isLight = lightColors.some((x) => c === x);
                        return (
                          <span
                            key={tag.id}
                            className={`ds-overlay-tag ${styles.studentTag}`}
                            data-light={isLight ? "" : undefined}
                            style={{ "--student-tag-color": tag.color } as CSSProperties}
                          >
                            {tag.name}
                            <button
                              type="button"
                              className={`ds-overlay-tag__remove ${styles.studentTagRemove}`}
                              onClick={(e) => { e.stopPropagation(); removeTag.mutate(tag.id); }}
                              disabled={removeTag.isPending}
                              data-pending={removeTag.isPending ? "" : undefined}
                              aria-label={`${tag.name} 태그 제거`}
                            >
                              ×
                            </button>
                          </span>
                        );
                      })
                    ) : (
                      <span className="ds-overlay-info-row__label">태그 없음</span>
                    )}
                  </div>
                  <div className={styles.tagControls}>
                    <Button type="button" intent="primary" size="sm" onClick={() => setTagCreateOpen(true)}>
                      + 추가
                    </Button>
                    {availableTags.length > 0 && (
                      <select
                        aria-label="기존 태그 추가"
                        disabled={addTag.isPending}
                        className={`ds-input ${styles.tagSelect}`}
                        onChange={(e) => {
                          const tagId = Number(e.target.value);
                          if (tagId) addTag.mutate(tagId);
                          e.currentTarget.value = "";
                        }}
                      >
                        <option value="">기존 태그…</option>
                        {availableTags.map((tag) => (
                          <option key={tag.id} value={tag.id}>{tag.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <Suspense fallback={<p role="status">설문 기록을 불러오는 중…</p>}><StudentSurveyHistory key={id} studentId={id} /></Suspense>
                <details className={"ds-overlay-sidebar-section " + profileStyles.accountHistory} onToggle={(event) => setAccountHistoryOpen(event.currentTarget.open)}>
                  <summary className="ds-overlay-sidebar-section__title">계정 알림톡 이력</summary>
                  {accountHistoryOpen && <AccountNotificationHistory studentId={id} queryKey={adminStudentsQueryKeys.studentAccountNotifications(id)} />}
                </details>
              </>}
            </aside>
            <div className={profileStyles.records}>
              <StudentStatTabs
                quickJump={academyRoster}
                id={tabId}
                activeTab={tab}
                onTabChange={setTab}
                enrollments={student.enrollments}
                examGrades={examGrades}
                homeworkCount={homeworkGrades.length}
                gradesLoading={gradesLoading}
                gradesError={gradesError}
                clinicCount={clinic.data?.pages[0]?.count ?? 0}
                questionCount={questions.data?.pages[0]?.count ?? 0}
                clinicLoading={clinic.isLoading}
                clinicError={clinic.isError}
                questionsLoading={questions.isLoading}
                questionsError={questions.isError}
              />

              <div className="ds-record-content" role="tabpanel" id={tabId + "-panel"} aria-labelledby={tabId + "-" + tab} tabIndex={0}>
                {tab === "enroll" && <EnrollmentsTab studentId={id} studentName={student.name || ""} enrollments={student.enrollments} onNavigate={onNavigate} />}
                {tab === "submissions" && <StudentHomeworkFiles key={id} studentId={id} />}
                {tab === "school-report" && (
                  <Suspense fallback={<p role="status">성적표를 불러오는 중…</p>}>
                    <SchoolReportDetail studentId={id} period={reportPeriod} onChange={setReportPeriod} action={
                      <Button size="sm" intent="ghost" onClick={() => {
                        if (location.pathname === collectionPath || location.state?.backgroundLocation?.pathname === collectionPath) onClose();
                        else onNavigate(collectionPath + "?" + new URLSearchParams(schoolReportParams(reportPeriod)));
                      }}>취합 현황 →</Button>
                    } />
                  </Suspense>
                )}
                {tab === "score" && (
                  <ScoreTab
                    studentId={id}
                    data={examGrades}
                    summary={gradesData?.exam_summary}
                    trend={gradesData?.exam_trend ?? []}
                    isLoading={gradesLoading}
                    isError={gradesError}
                    onRetry={() => { void refetchGrades(); }}
                    onNavigate={onNavigate}
                  />
                )}
                {tab === "homework" && (
                  <StudentHomeworkTab
                    data={homeworkGrades}
                    isLoading={gradesLoading}
                    isError={gradesError}
                    onRetry={() => { void refetchGrades(); }}
                    onUpdated={async () => { await refetchGrades(); }}
                    onNavigate={onNavigate}
                  />
                )}
                {tab === "wrong-note" && <StudentWrongNoteBuilder studentId={id} />}
                {tab === "clinic" && <HistoryState label="클리닉" loading={clinic.isLoading} error={clinic.isError} hasData={clinicData.length > 0} hasNext={clinic.hasNextPage} fetchingMore={clinic.isFetchingNextPage} onRetry={() => { void (clinic.isFetchNextPageError ? clinic.fetchNextPage() : clinic.refetch()); }} onMore={() => { void clinic.fetchNextPage(); }}><ClinicTab data={clinicData} onNavigate={onNavigate} /></HistoryState>}
                {tab === "question" && <HistoryState label="질문" loading={questions.isLoading} error={questions.isError} hasData={questionsData.length > 0} hasNext={questions.hasNextPage} fetchingMore={questions.isFetchingNextPage} onRetry={() => { void (questions.isFetchNextPageError ? questions.fetchNextPage() : questions.refetch()); }} onMore={() => { void questions.fetchNextPage(); }}><QuestionTab data={questionsData} onNavigate={onNavigate} /></HistoryState>}
                {tab === "activity" && <StudentActivityPanel studentId={id} />}
              </div>
            </div>
          </div>
      </StudentDetailShell>

      {inventoryOpen &&
        createPortal(
          <>
            <div className="ds-inventory-backdrop" onClick={() => setInventoryOpen(false)} aria-hidden />
            <div
              className="ds-inventory-panel"
              role="dialog"
              aria-label="학생 인벤토리"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="ds-inventory-panel__header">
                <span className="ds-inventory-panel__title">인벤토리 — {student.name}</span>
                <div className="ds-inventory-panel__header-actions">
                  <CloseButton onClick={() => setInventoryOpen(false)} />
                </div>
              </div>
              <div className={styles.inventoryExplorerBody}>
                <Suspense fallback={<div className={styles.inventoryLoading}>로딩 중...</div>}>
                  <StudentStorageExplorer studentPs={student.psNumber} />
                </Suspense>
              </div>
            </div>
          </>,
          document.body
        )}

      {editOpen &&
        createPortal(
          <Suspense fallback={null}>
            <StudentFormModal
              open={true}
              initialValue={student}
              onClose={() => setEditOpen(false)}
              onSuccess={() => {
                setEditOpen(false);
                qc.invalidateQueries({ queryKey: studentQueryKey });
                qc.invalidateQueries({ queryKey: studentsQueryKey });
              }}
            />
          </Suspense>,
          document.body
        )}

      {tagCreateOpen &&
        createPortal(
          <Suspense fallback={null}>
            <TagCreateModal
              open={true}
              onClose={() => setTagCreateOpen(false)}
              onSuccess={(tag) => {
                addTag.mutate(tag.id);
                setTagCreateOpen(false);
              }}
              usedColors={tags?.map((tag) => tag.color).filter((color): color is string => Boolean(color)) ?? []}
            />
          </Suspense>,
          document.body
        )}

      {deleteConfirmOpen && (
        <StudentRemovalDialog
          detail
          students={[student]}
          onClose={() => setDeleteConfirmOpen(false)}
          onRefresh={() => {
            void qc.invalidateQueries({ queryKey: studentsQueryKey });
            void qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentDetail(id) });
          }}
          onSuccess={({ message }) => {
            setDeleteConfirmOpen(false);
            void qc.invalidateQueries({ queryKey: studentsQueryKey });
            qc.removeQueries({ queryKey: adminStudentsQueryKeys.studentDetail(id), exact: true });
            feedback.success(message);
            closeDetail();
          }}
        />
      )}

      <AccountGuidanceModal
        open={accountNoticeOpen}
        onClose={() => setAccountNoticeOpen(false)}
        student={student}
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentAccountNotifications(id) });
        }}
      />
      <PasswordResetModal
        open={passwordResetOpen}
        onClose={() => setPasswordResetOpen(false)}
        selectedStudents={[student]}
        target={passwordResetTarget}
        onTargetChange={setPasswordResetTarget}
        onSuccess={() => {
          setPasswordResetOpen(false);
          void qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.studentAccountNotifications(id) });
        }}
        resetting={passwordResetting}
        setResetting={setPasswordResetting}
      />
    </>
  );
}

function StudentDetailShell({
  onClose,
  children,
  layer,
}: {
  onClose: () => void;
  children: ReactNode;
  layer: "workspace" | "modal";
}) {
  const elevated = layer === "modal";
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const focusCloseButton = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>("button[aria-label='닫기']")?.focus();
    });

    return () => {
      window.cancelAnimationFrame(focusCloseButton);
    };
  }, []);

  return (
    <>
      <div className={`ds-overlay-backdrop ${elevated ? styles.modalBackdrop : styles.workspaceBackdrop}`} onClick={onClose} aria-hidden />
      <div className={`ds-overlay-wrap ${elevated ? styles.modalWrap : styles.workspaceWrap}`}>
        <div
          ref={panelRef}
          className={"ds-overlay-panel ds-overlay-panel--student-detail " + profileStyles.detailPanel}
          role="dialog"
          aria-modal="true"
          aria-label="학생 상세"
          data-testid="student-detail-overlay"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex='0']",
            )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }}
        >
          <CloseButton className="ds-overlay-panel__close" onClick={onClose} />
          {children}
        </div>
      </div>
    </>
  );
}

function InfoRow({
  label,
  value,
  accent,
  copyable,
}: {
  label: string;
  value: ReactNode;
  accent?: boolean;
  copyable?: boolean;
}) {
  const displayValue = value || "-";
  const canCopy = copyable && value && value !== "-";
  const Row = canCopy ? "button" : "div";

  const handleCopy = async () => {
    if (!canCopy) return;
    try {
      await navigator.clipboard.writeText(String(value));
      feedback.success(`${label} 복사됨`);
    } catch {
      feedback.error("복사하지 못했습니다. 표시된 내용을 직접 선택해 복사해 주세요.");
    }
  };

  return (
    <Row
      type={canCopy ? "button" : undefined}
      className={"ds-overlay-info-row " + profileStyles.infoRow}
      data-copyable={canCopy ? "" : undefined}
      onClick={canCopy ? handleCopy : undefined}
      role={canCopy ? "button" : undefined}
      tabIndex={canCopy ? 0 : undefined}
      aria-label={canCopy ? `${label} ${String(displayValue)} 복사` : undefined}
      onKeyDown={canCopy ? (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void handleCopy(); }
      } : undefined}
      title={canCopy ? "클릭하여 복사" : undefined}
    >
      <span className="ds-overlay-info-row__label">{label}</span>
      <span className={`ds-overlay-info-row__value${accent ? " ds-overlay-info-row__value--accent" : ""}`}>
        {displayValue}
        {canCopy && (
          <svg className="ds-overlay-info-row__copy-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        )}
      </span>
    </Row>
  );
}

/** Stat-Tab 네비게이터: 요약 숫자 + 탭 전환 통합 */
function StudentStatTabs({
  quickJump,
  id,
  activeTab,
  onTabChange,
  enrollments,
  examGrades,
  homeworkCount,
  gradesLoading,
  gradesError,
  clinicCount,
  questionCount,
  clinicLoading,
  clinicError,
  questionsLoading,
  questionsError,
}: {
  quickJump: boolean;
  id: string;
  activeTab: StatTabKey;
  onTabChange: (tab: StatTabKey) => void;
  enrollments: ClientEnrollmentLite[];
  examGrades: StudentExamGrade[];
  homeworkCount: number;
  gradesLoading: boolean;
  gradesError: boolean;
  clinicCount: number;
  questionCount: number;
  clinicLoading: boolean;
  clinicError: boolean;
  questionsLoading: boolean;
  questionsError: boolean;
}) {
  const activeEnrollments = (enrollments ?? []).filter((enrollment) => (
    (enrollment.status ?? "ACTIVE") === "ACTIVE" && enrollment.lectureActive
  )).length;
  const countLabel = (count: number, loading: boolean, error: boolean) =>
    loading ? "…" : error ? "확인 필요" : `${count}건`;

  const tabs: { key: StatTabKey; label: string; count?: string }[] = [
    { key: "enroll", label: "수강", count: `${activeEnrollments}건` },
    { key: "submissions", label: "제출물" },
    { key: "score", label: "시험", count: countLabel(examGrades.length, gradesLoading, gradesError) },
    { key: "school-report", label: "학교 성적표" },
    { key: "homework", label: "과제", count: countLabel(homeworkCount, gradesLoading, gradesError) },
    { key: "wrong-note", label: "오답노트" },
    { key: "clinic", label: "클리닉", count: countLabel(clinicCount, clinicLoading, clinicError) },
    { key: "question", label: "질문", count: countLabel(questionCount, questionsLoading, questionsError) },
    { key: "activity", label: "활동" },
  ];

  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = rail.current;
    if (!quickJump || !node) return;
    const selected = node.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selected) return;
    const reveal = () => {
      const edge = node.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.right > edge.right) node.scrollLeft += tab.right - edge.right;
      else if (tab.left < edge.left) node.scrollLeft += tab.left - edge.left;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [quickJump, activeTab]);

  const bar = (
    <div ref={rail} className={`ds-record-tabs ${styles.studentTabs}`} role="tablist" aria-label="학생 활동 요약">
      {tabs.map((t) => {
        const active = activeTab === t.key;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={id + "-" + t.key}
            aria-controls={id + "-panel"}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => {
              const index = tabs.findIndex((item) => item.key === activeTab);
              const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
              if (next === null) return;
              event.preventDefault();
              onTabChange(tabs[next].key);
              document.getElementById(id + "-" + tabs[next].key)?.focus();
            }}
            className="ds-record-tab"
            onClick={() => onTabChange(t.key)}
          >
            <span>{t.label}</span>
            {t.count && <span className="ds-record-tab-count">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );

  if (!quickJump) return bar;
  return (
    <div className={styles.tabRail}>
      {bar}
      <label className={styles.jump}>
        전체 <ChevronDown size={ICON.sm} aria-hidden />
        <select aria-label="학생 기록 바로 이동" value={activeTab}
          onChange={event => onTabChange(event.target.value as StatTabKey)}>
          {tabs.map(item => <option key={item.key} value={item.key}>
            {[item.label, item.count].filter(Boolean).join(" ")}
          </option>)}
        </select>
      </label>
    </div>
  );
}

function ChevronIcon() {
  return (
    <svg
      className={styles.chevronIcon}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--color-text-muted)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function EnrollmentsTab({ studentId, studentName, enrollments, onNavigate }: { studentId: number; studentName: string; enrollments: ClientEnrollmentLite[]; onNavigate: (path: string) => void }) {
  const [matrixOpen, setMatrixOpen] = useState(false);
  const matrixId = useId();
  if (!enrollments?.length) return <EmptyState scope="panel" tone="empty" title="수강 이력이 없습니다." />;

  const statusLabel: Record<string, string> = { ACTIVE: "수강중", INACTIVE: "비활성", PENDING: "대기" };
  const statusTone: Record<string, string> = { ACTIVE: "success", INACTIVE: "muted", PENDING: "warning" };

  // Phase #11/#12 — 학생 단위 matrix UI 진입 (수강중 강의만 대상).
  const activeLectures = enrollments
    .filter((enrollment) => (enrollment.status ?? "ACTIVE") === "ACTIVE" && enrollment.lectureActive && enrollment.lectureId)
    .map((enrollment) => ({ id: enrollment.lectureId as number, title: enrollment.lectureName || `강의 ${enrollment.lectureId}` }));

  return (
    <div className={styles.tabList}>
      {activeLectures.length > 0 && (
        <div className={styles.recordToolbar}>
          <Button
            size="sm"
            onClick={() => setMatrixOpen((open) => !open)}
            aria-expanded={matrixOpen}
            aria-controls={matrixId}
            data-testid="enroll-matrix-toggle"
          >
            {matrixOpen ? "시험·과제 배정 접기" : "시험·과제 배정"}
          </Button>
        </div>
      )}
      <div id={matrixId} className="ds-record-card ds-record-reveal" hidden={!matrixOpen}>
        {matrixOpen && activeLectures.length > 0 && (
          <Suspense fallback={<div className={styles.matrixLoading}>로딩 중...</div>}>
            <StudentEnrollmentMatrixDrawer
              studentId={studentId}
              studentName={studentName}
              lectures={activeLectures}
            />
          </Suspense>
        )}
      </div>
      <div className={styles.tabList}>
      {[...enrollments].sort((a, b) => Number(b.lectureActive) - Number(a.lectureActive)).map((enrollment) => {
        const { id, status: rawStatus, lectureId, lectureName, lectureColor, lectureChipLabel, enrolledAt } = enrollment;
        const status = rawStatus ?? "ACTIVE";
        const isActive = status === "ACTIVE" && enrollment.lectureActive;
        const canNav = !!lectureId;
        return (
          <div
            key={id}
            className={styles.tabRecord}
            data-clickable={canNav ? "" : undefined}
            data-inactive={isActive ? undefined : ""}
            onClick={canNav ? () => onNavigate(`/workspace/lectures/${lectureId}`) : undefined}
          >
            <LectureChip lectureName={lectureName || ""} color={lectureColor ?? undefined} chipLabel={lectureChipLabel} size={24} />
            <div className={styles.recordMain}>
              <span className={styles.recordTitle}>{lectureName || "-"}</span>
              {enrolledAt && (
                <span className={styles.recordMeta}>
                  {enrolledAt.slice(0, 10)} 등록
                </span>
              )}
            </div>
            <Badge variant="solid" size="sm" tone={enrollment.lectureActive ? (statusTone[status] || "muted") as BadgeTone : "muted"}>
              {enrollment.lectureActive ? (statusLabel[status] || status) : "강의 종료"}
            </Badge>
            {canNav && <ChevronIcon />}
          </div>
        );
      })}
      </div>
    </div>
  );
}

/** 클리닉/상담 이력 탭 */
function HistoryState({ label, loading, error, hasData, hasNext, fetchingMore, onRetry, onMore, children }: {
  label: string; loading: boolean; error: boolean; hasData: boolean; hasNext: boolean;
  fetchingMore: boolean; onRetry: () => void; onMore: () => void; children: ReactNode;
}) {
  if (loading) return <EmptyState scope="panel" tone="loading" title={`${label} 이력을 불러오는 중…`} />;
  return <>
    {(!error || hasData) && children}
    {error && <div role="alert" className={profileStyles.historyFeedback}>
      <p>{label} 이력을 불러오지 못했습니다.{hasData ? " 이미 불러온 기록은 유지됩니다." : ""}</p>
      <Button intent="secondary" size="sm" onClick={onRetry}>다시 불러오기</Button>
    </div>}
    {hasNext && !error && <div className={profileStyles.historyFeedback}>
      <Button intent="secondary" size="sm" disabled={fetchingMore} onClick={onMore}>{fetchingMore ? "불러오는 중…" : `${label} 이력 더 보기`}</Button>
    </div>}
  </>;
}

function ClinicTab({ data, onNavigate }: { data: ClinicParticipant[]; onNavigate: (path: string) => void }) {
  if (!data?.length) return <EmptyState scope="panel" tone="empty" title="클리닉/상담 이력이 없습니다." />;

  // 백엔드 ParticipantSerializer: status는 소문자 (booked, attended, no_show, cancelled, pending)
  const normalize = (status: string | null | undefined) => (status || "").toUpperCase();
  const statusLabel: Record<string, string> = { BOOKED: "예약", ATTENDED: "출석", NO_SHOW: "결석", CANCELLED: "취소", PENDING: "대기" };
  const statusTone: Record<string, string> = { BOOKED: "info", ATTENDED: "success", NO_SHOW: "danger", CANCELLED: "muted", PENDING: "warning" };

  return (
    <div className={styles.tabList}>
      {data.map((p) => {
        const st = normalize(p.status);
        const lectureName = p.lecture_title;
        const lectureColor = p.lecture_color;
        const lectureChip = p.lecture_chip_label;
        const sessionId = Number(p.session);
        const searchParams = new URLSearchParams();
        if (p.session_date && /^\d{4}-\d{2}-\d{2}$/.test(p.session_date)) {
          searchParams.set("date", p.session_date);
        }
        if (Number.isInteger(sessionId) && sessionId > 0) {
          searchParams.set("session", String(sessionId));
        }
        const queryString = searchParams.toString();
        const clinicPath = `/workspace/clinic/operations${queryString ? `?${queryString}` : ""}`;
        const clinicLabel = p.student_name
          ? `${p.student_name} 클리닉 출석·진행 열기`
          : "클리닉 출석·진행 열기";
        return (
          <button
            key={p.id}
            type="button"
            className={styles.tabRecord}
            data-clickable=""
            aria-label={clinicLabel}
            onClick={() => onNavigate(clinicPath)}
          >
            {lectureName && <LectureChip lectureName={lectureName} color={lectureColor ?? undefined} chipLabel={lectureChip} size={24} />}
            <div className={styles.recordMain}>
              <span className={styles.recordTitle}>
                {p.student_name ? `${p.student_name} 클리닉` : "클리닉"}
              </span>
              <div className={styles.recordMetaRow}>
                {p.session_date && <span>{p.session_date}</span>}
                {p.session_start_time && <span>{String(p.session_start_time).slice(0, 5)}</span>}
                {p.session_location && <span>· {p.session_location}</span>}
              </div>
              {p.clinic_reason && (
                <span className={styles.recordMeta}>{p.clinic_reason}</span>
              )}
            </div>
            <Badge variant="solid" size="sm" tone={(statusTone[st] || "muted") as BadgeTone}>
              {statusLabel[st] || p.status}
            </Badge>
            <span className={styles.recordActionHint}>출석·진행 열기</span>
            <ChevronIcon />
          </button>
        );
      })}
    </div>
  );
}

/** 질문 이력 탭 */
function QuestionTab({ data, onNavigate }: { data: CommunityPost[]; onNavigate: (path: string) => void }) {
  if (!data?.length) return <EmptyState scope="panel" tone="empty" title="질문 이력이 없습니다." />;

  const typeLabel: Record<string, string> = { qna: "질문", board: "게시글", notice: "공지", counsel: "상담", materials: "자료" };

  return (
    <div className={styles.tabList}>
      {data.map((post) => {
        const repliesCount = post.replies_count ?? post.reply_count ?? 0;
        const postType = post.post_type || "qna";
        // 질문 → QnA 인박스, 그 외 → 게시판
        const navPath = postType === "qna"
          ? `/workspace/community/qna?id=${post.id}`
          : `/workspace/community/board`;
        return (
          <button
            type="button"
            key={post.id}
            className={styles.questionRecord}
            data-clickable=""
            onClick={() => onNavigate(navPath)}
          >
            <div className={styles.questionHeader}>
              <div className={styles.questionTitleGroup}>
                <Badge size="xs" className={styles.shrink0}>
                  {typeLabel[postType] || postType}
                </Badge>
                <span className={styles.recordTitle}>{post.title || "(제목 없음)"}</span>
              </div>
              <div className={styles.questionMetaGroup}>
                {repliesCount > 0 && (
                  <span className={styles.replyCount}>
                    답변 {repliesCount}
                  </span>
                )}
                <ChevronIcon />
              </div>
            </div>
            <span className={styles.questionMeta}>
              {post.created_at ? new Date(post.created_at).toLocaleDateString("ko-KR") : ""}
              {post.created_by_display ? ` · ${post.created_by_display}` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 시험 성적 탭 — admin/student-grades API 기반 */
function ScoreTab({
  studentId,
  data,
  summary,
  trend,
  isLoading,
  isError,
  onRetry,
  onNavigate,
}: {
  studentId: number;
  data: StudentExamGrade[];
  summary?: StudentGradesResponse["exam_summary"];
  trend: StudentGradesResponse["exam_trend"];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onNavigate: (path: string) => void;
}) {
  const [sessionScope, setSessionScope] = useState<ExamSessionScope>("all");
  const [trendOpen, setTrendOpen] = useState(false);
  const trendId = useId();
  const sessionScopeTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const sessionScopePanelId = useId();
  if (isLoading) return <EmptyState scope="panel" tone="loading" title="성적 추이를 불러오는 중…" />;
  if (isError) {
    return (
      <EmptyState
        scope="panel"
        tone="error"
        title="성적 추이를 불러오지 못했습니다."
        description="잠시 후 다시 불러와 주세요."
        actions={<Button size="sm" onClick={onRetry}>다시 불러오기</Button>}
      />
    );
  }
  if (!data?.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="시험 성적이 없습니다."
        description="첫 시험 점수가 입력되면 1회차부터 자동으로 누적됩니다."
      />
    );
  }

  const sessionScopeCounts: Record<ExamSessionScope, number> = {
    all: data.length,
    REGULAR: data.filter((exam) => exam.session_type === "REGULAR").length,
    SUPPLEMENT: data.filter((exam) => exam.session_type === "SUPPLEMENT").length,
  };
  const visibleExams = sessionScope === "all"
    ? data
    : data.filter((exam) => exam.session_type === sessionScope);
  const visibleTrend = sessionScope === "all"
    ? trend
    : trend.filter((point) => point.session_type === sessionScope);
  const selectedScopeLabel = EXAM_SESSION_SCOPE_OPTIONS.find((option) => option.value === sessionScope)?.label ?? "전체";
  const judgedExams = data.flatMap((exam) => {
    if (exam.achievement === "PASS" || exam.achievement === "REMEDIATED") return [true];
    if (exam.achievement === "FAIL") return [false];
    if (exam.achievement != null) return [];
    if (exam.remediated === true || exam.final_pass === true || exam.is_pass === true) return [true];
    if (exam.is_pass === false || exam.final_pass === false) return [false];
    return [];
  });

  function selectSessionScope(value: ExamSessionScope) {
    setSessionScope(value);
  }

  function handleSessionScopeKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % EXAM_SESSION_SCOPE_OPTIONS.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + EXAM_SESSION_SCOPE_OPTIONS.length) % EXAM_SESSION_SCOPE_OPTIONS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = EXAM_SESSION_SCOPE_OPTIONS.length - 1;
    if (nextIndex == null) return;

    event.preventDefault();
    selectSessionScope(EXAM_SESSION_SCOPE_OPTIONS[nextIndex].value);
    sessionScopeTabRefs.current[nextIndex]?.focus();
  }

  return (
    <div>
      <div className={styles.scoreToolbar}>
        <div className={styles.scoreFilters} role="tablist" aria-label="개인 시험 결과 범위">
          {EXAM_SESSION_SCOPE_OPTIONS.map((option, index) => {
            const tabId = `${sessionScopePanelId}-${option.value.toLowerCase()}`;
            return (
              <button
                key={option.value}
                ref={(node) => { sessionScopeTabRefs.current[index] = node; }}
                id={tabId}
                type="button"
                role="tab"
                aria-selected={sessionScope === option.value}
                aria-controls={sessionScopePanelId}
                tabIndex={sessionScope === option.value ? 0 : -1}
                className="ds-record-tab"
                data-active={sessionScope === option.value ? "true" : "false"}
                data-session-type={option.value}
                onClick={() => selectSessionScope(option.value)}
                onKeyDown={(event) => handleSessionScopeKeyDown(event, index)}
              >
                <span>{option.label}</span>
                <span className="ds-record-tab-count">{sessionScopeCounts[option.value]}건</span>
              </button>
            );
          })}
        </div>
        {visibleExams.length > 0 && (
          <Button
            size="sm"
            aria-expanded={trendOpen}
            aria-controls={trendId}
            rightIcon={<ChevronDown size={ICON.sm} aria-hidden />}
            onClick={() => setTrendOpen((open) => !open)}
          >
            {trendOpen ? "성적 추이 접기" : "성적 추이 보기"}
          </Button>
        )}
      </div>
      <div
        id={sessionScopePanelId}
        role="tabpanel"
        aria-labelledby={`${sessionScopePanelId}-${sessionScope.toLowerCase()}`}
      >
      {visibleExams.length > 0 ? (
        <>
          <div id={trendId} hidden={!trendOpen} className="ds-record-reveal">
            {trendOpen && (
              <>
                {sessionScope === "all" && (summary?.average_score_pct != null || judgedExams.length > 0) && (
                  <div className={styles.trendSummary}>
                    {summary?.average_score_pct != null && <span>전체 평균 {summary.average_score_pct}%</span>}
                    {judgedExams.length > 0 && (
                      <span>합격 {Math.round(judgedExams.filter(Boolean).length * 100 / judgedExams.length)}%</span>
                    )}
                  </div>
                )}
                <Suspense fallback={<EmptyState scope="panel" tone="loading" title="성적 추이를 불러오는 중…" />}>
                  <StudentScoreTrendChart points={visibleTrend} />
                </Suspense>
              </>
            )}
          </div>
          <div className={`${styles.tabList} ${styles.examList}`}>
            <div className={styles.examColumnLabels} aria-hidden="true">
              <span>시험·차시</span>
              <span>점수</span>
              <span>결과·오답</span>
            </div>
            {visibleExams.map((exam) => (
              <StudentExamCorrectionCard
                key={exam.exam_id}
                exam={exam}
                studentId={studentId}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        </>
      ) : (
        <EmptyState
          scope="panel"
          tone="empty"
          title={`${selectedScopeLabel} 시험 성적이 없습니다.`}
          description={sessionScope === "all"
            ? "첫 시험 점수가 입력되면 1회차부터 자동으로 누적됩니다."
            : `차시가 ${selectedScopeLabel}으로 구분된 시험이 여기에 표시됩니다.`}
        />
      )}
      </div>
    </div>
  );
}
