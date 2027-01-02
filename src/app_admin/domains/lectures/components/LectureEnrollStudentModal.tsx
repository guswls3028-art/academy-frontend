import { schoolNameOrLevel } from "@/shared/product/students/schoolLevel";
import { useJeongseongwonProgram } from "@/shared/program";
import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchLectureEnrollments } from "@/shared/api/contracts/enrollments";
import { fetchStudents, type ClientStudent } from "@/shared/api/contracts/students";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { Badge, Button, EmptyState } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { feedback } from "@/shared/ui/feedback";
import { formatPhone } from "@/shared/utils/formatPhone";
import { useSchoolLevelMode, type SchoolType } from "@/shared/hooks/useSchoolLevelMode";
import { adminStudentsQueryKeys } from "@admin/domains/students/public/queryKeys";
import { adminLectureQueryKeys } from "../queryKeys";
import { useNoticeRegistration, useRegistrationScope } from "@/shared/ui/enrollment/useNoticeRegistration";
import EnrollmentNoticeOptions, { EnrollmentNoticeSummary } from "@/shared/ui/enrollment/EnrollmentNoticeOptions";
import "./LectureEnrollStudentModal.css";

interface Props {
  lectureId: number;
  open: boolean;
  initialSearch?: string;
  onClose: () => void;
  onSuccess?: () => void;
  onChooseExcelUpload?: () => void;
}

const MAX_SELECTION = 200;

function normalizeSearch(value: string) {
  const trimmed = value.trim();
  return /^[\d\s()+-]+$/.test(trimmed) ? trimmed.replace(/\D/g, "") : trimmed;
}

// Closing or switching lectures discards this picker instance and its selection.
export default function LectureEnrollStudentModal(props: Props) {
  const scope = useRegistrationScope(props.lectureId);
  return props.open ? <LectureStudentPicker key={scope ?? props.lectureId} {...props} /> : null;
}

function LectureStudentPicker({ lectureId, initialSearch = "", onClose, onSuccess, onChooseExcelUpload }: Props) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const schoolLevels = useSchoolLevelMode();
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(() => normalizeSearch(initialSearch));
  const [schoolType, setSchoolType] = useState<SchoolType | "">("");
  const [grade, setGrade] = useState(0);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Map<number, ClientStudent>>(new Map());
  const studentFirst = useJeongseongwonProgram();
  const notice = useNoticeRegistration(lectureId);
  const saving = notice.busy;
  const [selectionMessage, setSelectionMessage] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const normalizedSearch = normalizeSearch(searchInput);
  const grades = schoolType
    ? schoolLevels.gradeRange(schoolType)
    : [...new Set(schoolLevels.schoolTypes.flatMap((type) => schoolLevels.gradeRange(type)))].sort((a, b) => a - b);
  const filters = useMemo(() => ({
    ...(schoolType ? { school_type: schoolType } : {}),
    ...(grade ? { grade } : {}),
  }), [schoolType, grade]);
  const hasFilters = schoolType !== "" || grade !== 0;
  const hasConditions = search !== "" || hasFilters;

  useEffect(() => {
    // Korean IMEs can keep the final syllable composing until blur/another click.
    // Search the visible value after idle time instead of waiting for compositionend.
    if (normalizedSearch === search) return;
    const timer = setTimeout(() => {
      setSearch(normalizedSearch);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [normalizedSearch, search]);

  useEffect(() => { listRef.current?.scrollTo({ top: 0 }); }, [search, page, schoolType, grade]);

  const studentsQ = useQuery({
    queryKey: adminLectureQueryKeys.lectureEnrollStudents(lectureId, search, page, filters),
    queryFn: ({ signal }) => fetchStudents(search, filters, "name", page, false, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const enrollmentsQ = useQuery({
    queryKey: adminLectureQueryKeys.lectureEnrollments(lectureId),
    queryFn: () => fetchLectureEnrollments(lectureId),
    staleTime: 0,
    enabled: !saving,
  });
  const enrollmentStatus = useMemo(() => new Map(
    (enrollmentsQ.data ?? []).map((row) => [row.student?.id, row.status]),
  ), [enrollmentsQ.data]);
  const loading = studentsQ.isPending || enrollmentsQ.isPending;
  const loadError = studentsQ.isError || enrollmentsQ.isError;
  const searching = normalizedSearch !== search || studentsQ.isPlaceholderData;
  const selectedIds = notice.pending ? new Set(notice.pending.students) : new Set(selected.keys());
  const selectionLocked = notice.locked;
  const busy = selectionLocked || loading || loadError || searching || enrollmentsQ.isFetching;
  // A failed or slow student search must not strand an already selected roster.
  const saveBlocked = saving || (!notice.pending && (enrollmentsQ.isPending || enrollmentsQ.isError || enrollmentsQ.isFetching));
  const rows = studentsQ.data?.data ?? [];
  const eligible = rows.filter((student) => !student.deletedAt && (notice.explicit || enrollmentStatus.get(student.id) !== "ACTIVE"));
  const pageSelected = eligible.length > 0 && eligible.every((student) => selected.has(student.id));
  const hasReturningStudent = [...selectedIds].some(id => enrollmentStatus.get(id) === "INACTIVE");
  const mayAddStudent = [...selectedIds].some(id => enrollmentStatus.get(id) !== "ACTIVE");
  const description = notice.pending
    ? "이전 등록과 안내 결과를 확인합니다. 등록 시 자동 수납 항목이 배정될 수 있습니다."
    : hasReturningStudent
      ? "강의 수강과 자동 수납 설정을 복구합니다. 퇴원한 차시의 출결은 따로 복구해 주세요."
      : mayAddStudent
        ? "강의에 등록하면 설정에 따라 자동 수납 항목이 배정될 수 있습니다."
        : "기존 학생을 선택해 강의 명단에 추가하세요.";
  const totalPages = Math.max(1, Math.ceil((studentsQ.data?.count ?? 0) / (studentsQ.data?.pageSize ?? 50)));

  const toggle = (student: ClientStudent) => {
    if (busy) return;
    if (!selected.has(student.id) && selected.size >= MAX_SELECTION) {
      setSelectionMessage("한 번에 200명까지 등록할 수 있습니다. 선택한 학생을 등록한 뒤 이어서 추가해 주세요.");
      return;
    }
    setSelectionMessage("");
    setSelected((previous) => {
      const next = new Map(previous);
      if (next.has(student.id)) next.delete(student.id);
      else next.set(student.id, student);
      return next;
    });
  };

  const selectPage = () => {
    if (busy) return;
    if (pageSelected) {
      setSelected((previous) => {
        const next = new Map(previous);
        eligible.forEach((student) => next.delete(student.id));
        return next;
      });
      setSelectionMessage("");
      return;
    }
    const additions = eligible.filter((student) => !selected.has(student.id));
    if (selected.size + additions.length > MAX_SELECTION) {
      setSelectionMessage("한 번에 200명까지 선택할 수 있습니다. 필요한 학생을 개별 선택하거나 먼저 등록해 주세요.");
      return;
    }
    setSelectionMessage("");
    setSelected(new Map([...selected, ...additions.map((student) => [student.id, student] as const)]));
  };

  const leave = async (next: () => void) => {
    if (saving) return;
    if (!notice.pending && selected.size && !await confirm({
      title: "선택한 학생을 등록하지 않고 나갈까요?",
      message: `선택한 ${selected.size}명은 아직 이 강의에 등록되지 않았습니다.`,
      confirmText: "선택 취소하고 나가기",
      danger: true,
    })) return;
    next();
  };

  const save = async () => {
    if (saveBlocked) return;
    const count = notice.pending?.students.length ?? selected.size;
    const complete = await notice.submit([...selected.keys()], async studentIds => {
      await qc.cancelQueries({ queryKey: adminLectureQueryKeys.lectureEnrollments(lectureId) });
      const saved = await fetchLectureEnrollments(lectureId);
      const active = new Set(saved.filter((row) => row.status === "ACTIVE").map((row) => row.student?.id));
      qc.setQueryData(adminLectureQueryKeys.lectureEnrollments(lectureId), saved);
      // The authoritative readback is complete. Refresh unrelated screens in the
      // background so a slow dashboard/list request cannot delay this success.
      void Promise.all([
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) }),
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.lecture(lectureId) }),
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.lectures }),
        qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students }),
        qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.student }),
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.sessionEnrollModalStudents }),
      ]);
      return studentIds.filter(id => !active.has(id)).length;
    });
    if (complete) {
      if (complete === "changed") feedback.info("현재 명단을 유지했습니다. 등록과 안내는 다시 요청하지 않았습니다.");
      else feedback.success(`${count}명의 수강 등록을 확인했습니다.`);
      onSuccess?.();
      onClose();
    }
  };

  return (
    <AdminModal open onClose={() => { void leave(onClose); }} type="action" size="enroll"
      className="lecture-enroll-picker" noMinimize trapFocus closeDisabled={saving}>
      <ModalHeader type="action" title="수강생 등록" description={description} />
      <ModalBody>
        <div className="lecture-enroll-picker__body">
          <div className="lecture-enroll-picker__search">
            <label className="sr-only" htmlFor="lecture-enroll-search">학생 검색</label>
            <input ref={searchRef} id="lecture-enroll-search" className="ds-input" autoFocus value={searchInput}
              placeholder="이름, 학교, 전화번호 검색" disabled={selectionLocked}
              autoComplete="off" enterKeyHint="search"
              onChange={(event) => setSearchInput(event.target.value)} />
            {searchInput && <Button intent="ghost" disabled={selectionLocked} aria-label="검색어 지우기"
              onClick={() => { setSearchInput(""); searchRef.current?.focus(); }}>지우기</Button>}
          </div>
          <div className="lecture-enroll-picker__filters" role="group" aria-label="학생 조건">
            <select className="ds-select" aria-label="학교 구분" value={schoolType} disabled={selectionLocked}
              onChange={(event) => {
                const next = event.target.value as SchoolType | "";
                setSchoolType(next);
                if (next && !schoolLevels.gradeRange(next).includes(grade)) setGrade(0);
                setPage(1);
              }}>
              <option value="">전체 학교급</option>
              {schoolLevels.schoolTypes.map((type) => <option key={type} value={type}>{schoolLevels.getLabel(type)}</option>)}
            </select>
            <select className="ds-select" aria-label="학년" value={grade} disabled={selectionLocked}
              onChange={(event) => { setGrade(Number(event.target.value)); setPage(1); }}>
              <option value={0}>전체 학년</option>
              {grades.map((value) => <option key={value} value={value}>{value}학년</option>)}
            </select>
            <Button intent="ghost" size="sm" disabled={selectionLocked || !hasFilters}
              onClick={() => { setSchoolType(""); setGrade(0); setPage(1); }}>조건 초기화</Button>
          </div>
          <div className="lecture-enroll-picker__toolbar">
            <span aria-live="polite">{loading ? "명단 확인 중…" : searching ? "검색 중…" : loadError ? "명단 확인 필요" : `${hasConditions ? "검색 결과" : "전체 학생"} ${studentsQ.data?.count ?? 0}명`}</span>
            <Button size="sm" disabled={busy || !eligible.length}
              onClick={selectPage}>{pageSelected ? "이 페이지 선택 해제" : "이 페이지 전체 선택"}</Button>
          </div>
          <div ref={listRef} className="lecture-enroll-picker__list" aria-label="기존 학생 명단" aria-busy={loading || searching}>
            {loading ? <EmptyState scope="panel" tone="loading" title="학생 명단을 불러오는 중…" />
              : loadError ? <EmptyState scope="panel" tone="error" title="학생 명단을 불러오지 못했습니다"
                description="선택한 학생은 유지됩니다. 명단을 다시 불러와 주세요."
                actions={<Button onClick={() => { void studentsQ.refetch(); void enrollmentsQ.refetch(); }}>다시 불러오기</Button>} />
                : rows.length === 0 ? <EmptyState scope="panel" tone="empty"
                  title={hasConditions ? "검색 결과가 없습니다" : "등록된 학생이 없습니다"}
                  description={hasConditions ? "검색어나 학교 구분·학년 조건을 바꿔 주세요." : "학생 관리에서 학생을 먼저 등록해 주세요."} />
                  : rows.map((student) => {
                    const status = enrollmentStatus.get(student.id);
                    const enrolled = status === "ACTIVE";
                    return (
                      <label key={student.id} className="lecture-enroll-picker__row"
                        data-selected={selectedIds.has(student.id)} data-enrolled={enrolled && !notice.explicit}>
                        <input type="checkbox" checked={selectedIds.has(student.id)}
                          disabled={busy || (enrolled && !notice.explicit) || !!student.deletedAt}
                          aria-describedby={`lecture-student-identity-${student.id} lecture-student-contact-${student.id}`}
                          aria-label={`${student.name} 선택`} onChange={() => toggle(student)} />
                        <span id={`lecture-student-identity-${student.id}`} className="lecture-enroll-picker__identity">
                          <strong>{student.name}</strong>
                          <span>{schoolNameOrLevel(student) || "학교 정보 없음"}{student.grade ? <> · <span className="lecture-enroll-picker__grade">{student.grade}학년</span></> : null}</span>
                        </span>
                        <span id={`lecture-student-contact-${student.id}`} className="lecture-enroll-picker__contact">
                          <span>학부모 {formatPhone(student.parentPhone) || "—"}</span>
                          <span>학생 {formatPhone(student.studentPhone) || "—"}</span>
                        </span>
                        {enrolled ? <Badge tone="neutral">수강 중</Badge>
                          : status === "INACTIVE" ? <Badge tone="warning">재등록 대상</Badge>
                            : status === "PENDING" ? <Badge tone="warning">등록 대기</Badge> : null}
                      </label>
                    );
                  })}
          </div>
          <nav className="lecture-enroll-picker__pagination" aria-label="학생 명단 페이지">
            <Button size="sm" disabled={selectionLocked || loading || searching || page <= 1} onClick={() => setPage(page - 1)}>이전</Button>
            <span>{page} / {totalPages} 페이지</span>
            <Button size="sm" disabled={selectionLocked || loading || searching || loadError || page >= totalPages} onClick={() => setPage(page + 1)}>다음</Button>
          </nav>
          <div className="lecture-enroll-picker__review">
            <section className="lecture-enroll-picker__selection" aria-label="선택한 학생">
              <div className="lecture-enroll-picker__toolbar">
                <span><strong role="status">{selectedIds.size}명 선택</strong><span className="lecture-enroll-picker__limit"> / 최대 200명</span></span>
                <Button size="sm" intent="ghost" disabled={selectionLocked || !selected.size}
                  onClick={() => { setSelected(new Map()); setSelectionMessage(""); }}>전체 선택 해제</Button>
              </div>
              {selected.size > 0 ? <ul className="lecture-enroll-picker__selected-list" aria-label="등록할 학생 연락처">
                {[...selected.values()].map((student) => <li key={student.id}>
                  <div className="lecture-enroll-picker__selected-student">
                    <strong>{student.name}</strong>
                    <span>{[schoolNameOrLevel(student), student.grade && `${student.grade}학년`].filter(Boolean).join(" · ") || "학교 정보 없음"}</span>
                  </div>
                  <div className="lecture-enroll-picker__selected-contacts">
                    <span>학생 <bdi>{student.studentPhone ? formatPhone(student.studentPhone) : studentFirst && student.parentPhone ? "학부모 번호로 대체" : "번호 없음"}</bdi>{notice.choices.student_notice === "skip" && <small>발송 안 함</small>}</span>
                    <span>학부모 <bdi>{student.parentPhone ? formatPhone(student.parentPhone) : "번호 없음"}</bdi>{(notice.choices.parent_notice === "skip" || (studentFirst && notice.choices.parent_notice === "auto")) && <small>발송 안 함</small>}</span>
                  </div>
                  <button type="button" disabled={selectionLocked}
                    title={`${student.name} 선택 해제`}
                    aria-label={`${student.name}, ${schoolNameOrLevel(student) || "학교 정보 없음"}, 학부모 ${student.parentPhone ? formatPhone(student.parentPhone) : "연락처 없음"} 선택 해제`} onClick={() => {
                      setSelected((previous) => { const next = new Map(previous); next.delete(student.id); return next; });
                      setSelectionMessage("");
                    }}><span aria-hidden>×</span></button>
                </li>)}
              </ul> : notice.pending ? <p>이 탭에 저장된 이전 요청의 선택입니다.</p> : <p>이름을 눌러 선택하세요.<br />검색·조건·페이지를 바꿔도 선택은 유지됩니다.</p>}
            </section>
            {selectionMessage && <p role="status" className="lecture-enroll-picker__notice">{selectionMessage}</p>}
            {notice.error && <p role="alert" className="lecture-enroll-picker__error">{notice.error}</p>}
            {notice.pending && !notice.error && !saving && <p>이전 {notice.pending.students.length}명 등록 요청의 결과를 확인해 주세요.</p>}
            <EnrollmentNoticeOptions choices={notice.choices} disabled={selectionLocked} onChange={next => {
              notice.setChoices(next);
              if (next.student_notice !== "send" && next.parent_notice !== "send") {
                setSelected(previous => new Map([...previous].filter(([id]) => enrollmentStatus.get(id) !== "ACTIVE")));
              }
            }} />
          </div>
        </div>
      </ModalBody>
      <ModalFooter left={onChooseExcelUpload ? <Button intent="ghost" disabled={saving} onClick={() => {
        void leave(() => { onClose(); onChooseExcelUpload(); });
      }}>엑셀로 일괄 등록</Button> : <span className="lecture-enroll-picker__hint">한 번에 최대 200명</span>} right={<>
        <EnrollmentNoticeSummary choices={notice.choices} />
        <Button intent="secondary" disabled={saving} onClick={() => { void leave(onClose); }}>취소</Button>
        <Button intent="primary" disabled={saveBlocked || (!selected.size && !notice.pending)} loading={saving} onClick={() => { void save(); }}>
          {saving ? "등록 확인 중…" : notice.pending ? notice.retryLabel : selected.size ? notice.explicit ? `${selected.size}명 등록 및 안내 요청` : `${selected.size}명 강의에 추가` : "학생을 선택하세요"}
        </Button>
      </>} />
    </AdminModal>
  );
}
