// PATH: src/app_admin/domains/lectures/pages/lectures/LectureStudentsPage.tsx
// 학생 테이블 = 세션 출결 테이블 UI/UX 카피: 강의 뱃지 + 체크박스, 이름, 학부모/학생 전화, N차…1차(역순) 1글자
/* eslint-disable no-restricted-syntax, react-hooks/exhaustive-deps */
// R-11 legacy baseline: existing inline styles stay frozen; new styles use className/DS tokens.

import { useEffect, useMemo, useState, useCallback } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import { compareKoreanText } from "@/shared/utils/dataOrdering";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { fetchLectureEnrollments } from "@/shared/api/contracts/enrollments";
import type { AttendanceMatrixStudent } from "@/shared/api/contracts/attendance";

import { fetchAttendanceMatrix, downloadAttendanceExcel } from "@admin/domains/lectures/api/attendance";
import { sortSessionsByDateDesc } from "@admin/domains/lectures/api/sessions";
import LectureEnrollStudentModal from "@admin/domains/lectures/components/LectureEnrollStudentModal";
import EnrollmentNoticeResults from "@/shared/ui/enrollment/EnrollmentNoticeResults";
import LectureEnrollExcelModal from "@admin/domains/lectures/components/LectureEnrollExcelModal";

import { adminLectureQueryKeys } from "@admin/domains/lectures/queryKeys";

import AttendanceStatusBadge, { type AttendanceStatus } from "@/shared/ui/badges/AttendanceStatusBadge";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import StudentDetailLink from "@admin/domains/students/public/StudentDetailLink";
import { Button, EmptyState } from "@/shared/ui/ds";
import { DomainListToolbar, DomainTable, STUDENTS_TABLE_COL, ResizableTh, useTableColumnPrefs } from "@/shared/ui/domain";
import type { TableColumnDef } from "@/shared/ui/domain";
import { formatPhone } from "@/shared/utils/formatPhone";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import type { LectureRosterView } from "../../useLectureRosterView";
import "./lecture-roster.css";

const DEFAULT_SESSION_WIDTH = 56;
const LECTURE_STUDENTS_FIXED_COLUMNS: TableColumnDef[] = [
  { key: "name", label: "이름", defaultWidth: STUDENTS_TABLE_COL.name, minWidth: 80 },
  { key: "parentPhone", label: "학부모 전화", defaultWidth: STUDENTS_TABLE_COL.parentPhone, minWidth: 90 },
  { key: "studentPhone", label: "학생 전화", defaultWidth: STUDENTS_TABLE_COL.studentPhone, minWidth: 90 },
  { key: "session", label: "차시", defaultWidth: DEFAULT_SESSION_WIDTH, minWidth: 34 },
];

function LectureStudentsSortableTh({
  colKey,
  label,
  widthKey,
  width,
  sort,
  onSort,
  onWidthChange,
}: {
  colKey: string;
  label: string;
  widthKey: string;
  width: number;
  sort: string;
  onSort: (colKey: string) => void;
  onWidthChange: (key: string, width: number) => void;
}) {
  const isAsc = sort === colKey;
  const isDesc = sort === `-${colKey}`;
  return (
    <ResizableTh
      columnKey={widthKey}
      width={width}
      minWidth={40}
      maxWidth={500}
      onWidthChange={onWidthChange}
      onClick={() => onSort(colKey)}
      aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
      className="cursor-pointer select-none"
    >
      <button type="button" className="lecture-roster__sort">
        {label}
        <span aria-hidden style={{ fontSize: 11, opacity: isAsc || isDesc ? 1 : 0.35, color: "var(--color-primary)" }}>
          {isAsc ? "▲" : isDesc ? "▼" : "⇅"}
        </span>
      </button>
    </ResizableTh>
  );
}

export default function LectureStudentsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { lectureId } = useParams<{ lectureId: string }>();
  const lectureIdNum = Number(lectureId);
  const validLectureId = Number.isInteger(lectureIdNum) && lectureIdNum > 0;

  const { searchInput, setSearchInput, sort, setSort, sessionScope, setSessionScope, scroll } = useOutletContext<LectureRosterView>();
  const [search, setSearch] = useState(searchInput);
  const [showLectureEnroll, setShowLectureEnroll] = useState(false);

  const [showEnrollExcelModal, setShowEnrollExcelModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const restoreTableScroll = useCallback((element: HTMLDivElement | null) => {
    if (element) element.scrollTo(scroll.current.left, scroll.current.top);
  }, [scroll]);
  const { columnWidths, setColumnWidth } = useTableColumnPrefs("lecture-students", LECTURE_STUDENTS_FIXED_COLUMNS);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const matrixQ = useQuery({
    queryKey: adminLectureQueryKeys.attendanceMatrix(lectureIdNum),
    queryFn: () => fetchAttendanceMatrix(lectureIdNum),
    enabled: validLectureId,
  });
  const matrix = matrixQ.data;
  const enrollmentsQ = useQuery({
    queryKey: adminLectureQueryKeys.lectureEnrollments(lectureIdNum),
    queryFn: () => fetchLectureEnrollments(lectureIdNum),
    enabled: validLectureId,
  });

  const lectureQ = useQuery({
    queryKey: adminLectureQueryKeys.lecture(lectureIdNum),
    queryFn: async () => (await api.get(`/lectures/lectures/${lectureIdNum}/`)).data,
    enabled: validLectureId,
  });
  const lecture = lectureQ.data;
  const enrollmentIds = useMemo(() => new Map(
    (enrollmentsQ.data ?? []).map((enrollment) => [enrollment.student?.id, enrollment.id]),
  ), [enrollmentsQ.data]);
  const isLoading = matrixQ.isLoading || lectureQ.isLoading || enrollmentsQ.isLoading;
  const isError = matrixQ.isError || lectureQ.isError || enrollmentsQ.isError;

  // Attendance includes session members/history. Add active lecture-only members
  // without fabricating session assignments or overwriting existing attendance.
  const rawStudents = useMemo(() => {
    const byStudent = new Map<number, AttendanceMatrixStudent>(
      (matrix?.students ?? []).map((student) => [student.student_id, student]),
    );
    for (const enrollment of enrollmentsQ.data ?? []) {
      const student = enrollment.student;
      if (enrollment.status !== "ACTIVE" || !student?.id || byStudent.has(student.id)) continue;
      byStudent.set(student.id, {
        student_id: student.id,
        name: student.name ?? "",
        phone: student.phone ?? null,
        parent_phone: student.parent_phone ?? null,
        profile_photo_url: student.profile_photo_url,
        name_highlight_clinic_target: student.name_highlight_clinic_target,
        attendance: {},
      });
    }
    return [...byStudent.values()];
  }, [matrix?.students, enrollmentsQ.data]);
  const sessions = matrix?.sessions ?? [];
  const sessionCounts = useMemo(() => ({
    REGULAR: sessions.filter((session) => session.session_type !== "SUPPLEMENT").length,
    SUPPLEMENT: sessions.filter((session) => session.session_type === "SUPPLEMENT").length,
  }), [sessions]);
  const visibleSessions = useMemo(
    () => sortSessionsByDateDesc(
      sessionScope === "ALL"
        ? sessions
        : sessions.filter((session) => (
          sessionScope === "SUPPLEMENT"
            ? session.session_type === "SUPPLEMENT"
            : session.session_type !== "SUPPLEMENT"
        )),
    ),
    [sessionScope, sessions],
  );

  // 동명이인 displayName 부여
  const students = useMemo(() => {
    const nameGroups = new Map<string, typeof rawStudents>();
    for (const s of rawStudents) {
      const n = s.name ?? "";
      const group = nameGroups.get(n) ?? [];
      group.push(s);
      nameGroups.set(n, group);
    }
    const displayMap = new Map<number, string>();
    for (const [, group] of nameGroups) {
      if (group.length < 2) continue;
      group.sort((a, b) => (a.student_id ?? 0) - (b.student_id ?? 0));
      for (let i = 0; i < group.length; i++) {
        displayMap.set(group[i].student_id, `${group[i].name}${i + 1}`);
      }
    }
    return rawStudents.map((s) => ({
      ...s,
      displayName: displayMap.get(s.student_id) ?? s.name,
    }));
  }, [rawStudents]);

  const filtered = useMemo(() => {
    if (!search.trim()) return students;
    const k = search.trim().toLowerCase();
    const digits = search.trim().replace(/\D/g, "");
    const phoneSearch = /^[\d\s()+-]+$/.test(k) && digits.length > 0;
    return students.filter(
      (s) =>
        (s.name || "").toLowerCase().includes(k) ||
        (s.displayName || "").toLowerCase().includes(k) ||
        (phoneSearch && (s.phone ?? "").replace(/\D/g, "").includes(digits)) ||
        (phoneSearch && (s.parent_phone ?? "").replace(/\D/g, "").includes(digits))
    );
  }, [students, search]);

  const sortedFiltered = useMemo(() => {
    if (!sort) return filtered;
    const key = sort.startsWith("-") ? sort.slice(1) : sort;
    const asc = !sort.startsWith("-");
    return [...filtered].sort((a, b) => {
      const aVal = key === "name" ? (a.name ?? "") : key === "parentPhone" ? (a.parent_phone ?? "") : (a.phone ?? "");
      const bVal = key === "name" ? (b.name ?? "") : key === "parentPhone" ? (b.parent_phone ?? "") : (b.phone ?? "");
      const cmp = compareKoreanText(String(aVal), String(bVal));
      if (cmp !== 0) return asc ? cmp : -cmp;
      return asc
        ? (a.student_id ?? 0) - (b.student_id ?? 0)
        : (b.student_id ?? 0) - (a.student_id ?? 0);
    });
  }, [filtered, sort]);

  const handleSort = useCallback((colKey: string) => {
    setSort((prev) => {
      if (prev === colKey) return `-${colKey}`;
      if (prev === `-${colKey}`) return "name";
      return colKey;
    });
  }, []);

  const sessionColWidth = columnWidths.session ?? DEFAULT_SESSION_WIDTH;
  const tableMinWidth =
    STUDENTS_TABLE_COL.checkbox +
    (columnWidths.name ?? STUDENTS_TABLE_COL.name) +
    (columnWidths.parentPhone ?? STUDENTS_TABLE_COL.parentPhone) +
    (columnWidths.studentPhone ?? STUDENTS_TABLE_COL.studentPhone) +
    visibleSessions.length * sessionColWidth;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allIds = useMemo(() => sortedFiltered.map((s) => s.student_id), [sortedFiltered]);
  const allSelected = sortedFiltered.length > 0 && allIds.every((studentId) => selectedSet.has(studentId));

  function toggleSelect(id: number) {
    if (selectedSet.has(id)) setSelectedIds(selectedIds.filter((x) => x !== id));
    else setSelectedIds([...selectedIds, id]);
  }
  function toggleSelectAll() {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds([...allIds]);
  }

  const selectionBar = selectedIds.length > 0 && (
    <div className="lecture-roster__selection">
      <span>{selectedIds.length}명 선택됨</span>
      <Button intent="ghost" size="sm" onClick={() => setSelectedIds([])}>
        선택 해제
      </Button>
    </div>
  );

  if (!validLectureId) {
    return (
      <div className="p-2 text-sm" style={{ color: "var(--color-error)" }}>
        강의 정보를 찾을 수 없습니다.
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-4">
        <DomainListToolbar
          inlineFiltersOnDesktop
          totalLabel={isLoading ? "…" : `총 ${sortedFiltered.length}명`}
          searchSlot={
            <input
              className="ds-input"
              aria-label="이름 / 전화번호 검색"
              placeholder="이름 / 전화번호 검색"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={{ maxWidth: 360 }}
            />
          }
          filterSlot={
            <div className="ds-segment" role="group" aria-label="출석 차시 범위">
              <button
                type="button"
                className="ds-segment__btn"
                aria-pressed={sessionScope === "REGULAR"}
                onClick={() => setSessionScope("REGULAR")}
              >
                정규 {sessionCounts.REGULAR}
              </button>
              <button
                type="button"
                className="ds-segment__btn"
                aria-pressed={sessionScope === "SUPPLEMENT"}
                onClick={() => setSessionScope("SUPPLEMENT")}
              >
                보강 {sessionCounts.SUPPLEMENT}
              </button>
              <button
                type="button"
                className="ds-segment__btn"
                aria-pressed={sessionScope === "ALL"}
                onClick={() => setSessionScope("ALL")}
              >
                전체 {sessions.length}
              </button>
            </div>
          }
          primaryAction={
            <div className="lecture-roster__actions">
              <Button intent="secondary" size="sm" onClick={() => downloadAttendanceExcel(lectureIdNum)} disabled={isLoading || isError}>
                출결 엑셀 다운로드
              </Button>
              <Button intent="primary" onClick={() => setShowLectureEnroll(true)} disabled={isLoading || isError}>
                수강생 등록
              </Button>
            </div>
          }
          belowSlot={selectionBar}
        />
        <EnrollmentNoticeResults lecture={lectureIdNum} />

        <div>
          {isLoading ? (
            <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
          ) : isError ? (
            <EmptyState
              scope="panel"
              tone="error"
              title="수강생과 출결 정보를 불러오지 못했습니다"
              description="불완전한 명단에서 등록·다운로드하지 않도록 작업을 잠갔습니다."
              actions={<Button intent="secondary" onClick={() => { void matrixQ.refetch(); void lectureQ.refetch(); void enrollmentsQ.refetch(); }}>다시 시도</Button>}
            />
          ) : !sortedFiltered.length ? (
            <EmptyState
              scope="panel"
              tone="empty"
              title={search ? "검색 결과가 없습니다." : "수강 중인 학생이 없습니다."}
              description={search ? "다른 이름이나 전화번호로 검색해 주세요." : "'수강생 등록'에서 기존 학생을 골라 바로 추가하세요. 차시를 먼저 만들 필요가 없습니다."}
              actions={
                <Button intent="primary" onClick={() => setShowLectureEnroll(true)}>
                  수강생 등록
                </Button>
              }
              extra="출결 대상은 각 차시에서 '강의 수강생 불러오기'로 선택할 수 있습니다. 엑셀 일괄 등록도 지원합니다."
            />
          ) : (
                <DomainTable
                  scrollLabel="차시별 출결표"
                  scrollContainerProps={{
                    className: "lecture-roster__scroll",
                    ref: restoreTableScroll,
                    onScroll: ({ currentTarget }) => { scroll.current = { left: currentTarget.scrollLeft, top: currentTarget.scrollTop }; },
                  }}
                  tableClassName="ds-table--flat ds-table--attendance"
                  tableStyle={{ width: tableMinWidth, minWidth: tableMinWidth, tableLayout: "fixed",
                    "--lecture-roster-checkbox-width": `${STUDENTS_TABLE_COL.checkbox}px` }}
                >
                  <colgroup>
                    <col style={{ width: STUDENTS_TABLE_COL.checkbox }} />
                    <col style={{ width: columnWidths.name ?? STUDENTS_TABLE_COL.name }} />
                    <col style={{ width: columnWidths.parentPhone ?? STUDENTS_TABLE_COL.parentPhone }} />
                    <col style={{ width: columnWidths.studentPhone ?? STUDENTS_TABLE_COL.studentPhone }} />
                    {visibleSessions.map((s) => (
                      <col key={s.id} style={{ width: sessionColWidth }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col" className="ds-checkbox-cell" style={{ width: STUDENTS_TABLE_COL.checkbox }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleSelectAll}
                          aria-label="전체 선택"
                          className="cursor-pointer"
                        />
                      </th>
                      <LectureStudentsSortableTh
                        colKey="name"
                        label="이름"
                        widthKey="name"
                        width={columnWidths.name ?? STUDENTS_TABLE_COL.name}
                        sort={sort}
                        onSort={handleSort}
                        onWidthChange={setColumnWidth}
                      />
                      <LectureStudentsSortableTh
                        colKey="parentPhone"
                        label="학부모 전화번호"
                        widthKey="parentPhone"
                        width={columnWidths.parentPhone ?? STUDENTS_TABLE_COL.parentPhone}
                        sort={sort}
                        onSort={handleSort}
                        onWidthChange={setColumnWidth}
                      />
                      <LectureStudentsSortableTh
                        colKey="studentPhone"
                        label="학생 전화번호"
                        widthKey="studentPhone"
                        width={columnWidths.studentPhone ?? STUDENTS_TABLE_COL.studentPhone}
                        sort={sort}
                        onSort={handleSort}
                        onWidthChange={setColumnWidth}
                      />
                      {visibleSessions.map((s) => (
                        <ResizableTh
                          key={s.id}
                          columnKey="session"
                          noWrap
                          width={sessionColWidth}
                          minWidth={34}
                          maxWidth={80}
                          onWidthChange={setColumnWidth}
                          className="lecture-roster__session"
                          style={{ paddingLeft: 0, paddingRight: 0 }}
                          title={`${formatSessionBlockLabel(s)}${s.date ? ` (${s.date})` : ""}`}
                        >
                          <span className="lecture-roster__session-name">{formatSessionBlockLabel(s)}</span>
                          {s.date && <time className="lecture-roster__session-date" dateTime={s.date}>{s.date.slice(5, 10).replace("-", ".")}</time>}
                        </ResizableTh>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedFiltered.map((row) => (
                      <tr
                        key={row.student_id}
                        onClick={() => navigate(location, {
                          state: { backgroundLocation: location, modalStudentId: row.student_id },
                        })}
                        tabIndex={0}
                        role="button"
                        className={`cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]/40 ${selectedSet.has(row.student_id) ? "ds-row-selected" : ""}`}
                      >
                        <td className="ds-checkbox-cell align-middle" style={{ width: STUDENTS_TABLE_COL.checkbox }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedSet.has(row.student_id)}
                            onChange={() => toggleSelect(row.student_id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`${row.displayName ?? row.name} 선택`}
                            className="cursor-pointer"
                          />
                        </td>
                        <td className="text-[15px] font-bold leading-6 text-[var(--color-text-primary)] truncate align-middle" style={{ width: columnWidths.name ?? STUDENTS_TABLE_COL.name }}>
                          <StudentDetailLink
                            studentId={row.student_id}
                            studentName={row.displayName ?? row.name ?? ""}
                          >
                            <StudentNameWithLectureChip
                              name={row.displayName ?? row.name ?? ""}
                              profilePhotoUrl={row.profile_photo_url ?? undefined}
                              avatarSize={24}
                              lectures={
                                lecture?.title
                                  ? [{ lectureName: lecture.title, color: lecture.color, chipLabel: lecture.chip_label }]
                                  : undefined
                              }
                              chipSize={16}
                              clinicHighlight={(row as { name_highlight_clinic_target?: boolean }).name_highlight_clinic_target === true}
                            />
                          </StudentDetailLink>
                        </td>
                        <td className="text-[14px] leading-6 text-[var(--color-text-secondary)] truncate align-middle" style={{ width: columnWidths.parentPhone ?? STUDENTS_TABLE_COL.parentPhone }}>
                          {formatPhone(row.parent_phone)}
                        </td>
                        <td className="text-[14px] leading-6 text-[var(--color-text-secondary)] truncate align-middle" style={{ width: columnWidths.studentPhone ?? STUDENTS_TABLE_COL.studentPhone }}>
                          {formatPhone(row.phone)}
                        </td>
                        {visibleSessions.map((s) => {
                          const cell = row.attendance?.[String(s.id)];
                          const enrollmentId = enrollmentIds.get(row.student_id);
                          return (
                            <td
                              key={s.id}
                              className="text-center align-middle px-0"
                              style={{ width: sessionColWidth }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {cell?.status === "SECESSION" && enrollmentId ? (
                                <Link to={`/workspace/lectures/${lectureIdNum}/sessions/${s.id}/attendance?enrollment=${enrollmentId}`}
                                  className="inline-flex min-h-10 w-full items-center justify-center rounded focus-visible:outline"
                                  aria-label={`${row.displayName ?? row.name} ${formatSessionBlockLabel(s)} 퇴원 출결 변경`}
                                  title="이 차시의 출결에서 수강 복구">
                                  <AttendanceStatusBadge status="SECESSION" variant="1ch" />
                                </Link>
                              ) : cell?.status ? (
                                <AttendanceStatusBadge status={cell.status as AttendanceStatus} variant="1ch" />
                              ) : (
                                <span className="text-[var(--color-text-muted)] text-[10px]">－</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </DomainTable>
          )}
        </div>
      </div>

      <LectureEnrollStudentModal
        lectureId={lectureIdNum}
        open={showLectureEnroll}
        onClose={() => setShowLectureEnroll(false)}
        onChooseExcelUpload={() => setShowEnrollExcelModal(true)}
      />


      <LectureEnrollExcelModal
        lectureId={lectureIdNum}
        lectureTitle={lecture?.title ?? lecture?.name ?? ""}
        open={showEnrollExcelModal}
        onClose={() => setShowEnrollExcelModal(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureIdNum) });
          setShowEnrollExcelModal(false);
        }}
      />
    </>
  );
}
