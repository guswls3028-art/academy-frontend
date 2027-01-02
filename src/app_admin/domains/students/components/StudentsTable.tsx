// PATH: src/app_admin/domains/students/components/StudentsTable.tsx
import { schoolNameOrLevel } from "@/shared/product/students/schoolLevel";
import { type RefObject, useMemo } from "react";
import { Badge, EmptyState } from "@/shared/ui/ds";
import { DomainTable, TABLE_COL, ResizableTh } from "@/shared/ui/domain";
import type { TableColumnDef } from "@/shared/ui/domain";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import { formatPhone, formatStudentPhoneDisplay } from "@/shared/utils/formatPhone";
import { studentAccountStateLabel } from "../api/students.api";
import type {
  ClientStudent,
  ClientStudentCustomFieldDefinition,
} from "../api/students.api";
import styles from "./StudentsTable.module.css";

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlight(text: string, keyword: string) {
  if (!keyword) return text;
  const k = keyword.trim();
  if (!k) return text;

  const parts = String(text).split(new RegExp(`(${escapeRegExp(k)})`, "gi"));
  return parts.map((p, i) =>
    p.toLowerCase() === k.toLowerCase() ? (
      <mark
        key={`hl-${i}-${String(p).slice(0, 8)}`}
        className={styles.highlightMark}
      >
        {p}
      </mark>
    ) : (
      p
    )
  );
}

/** 학생 테이블 컬럼 정의 (useTableColumnPrefs + TableColumnPicker + 테이블 렌더 단일 진실) */
// eslint-disable-next-line react-refresh/only-export-components
export function getStudentsTableColumnsDef(
  isDeletedTab: boolean,
  customFieldDefinitions: ClientStudentCustomFieldDefinition[] = [],
  academyRoster = false,
  compact = false,
): TableColumnDef[] {
  const mobileRoster = academyRoster && compact;
  return [
    ...(academyRoster ? [{ key: "number", label: "No", defaultWidth: mobileRoster ? 36 : 48, minWidth: 36 }] : []),
    { key: "name", label: "이름", defaultWidth: mobileRoster ? 124 : academyRoster ? 146 : TABLE_COL.name, minWidth: 80 },
    { key: "parentPhone", label: "학부모 전화", defaultWidth: mobileRoster ? 124 : TABLE_COL.phone, minWidth: 90 },
    { key: "studentPhone", label: "학생 전화", defaultWidth: TABLE_COL.phone, minWidth: 90 },
    { key: "school", label: "학교", defaultWidth: academyRoster ? 96 : TABLE_COL.medium, minWidth: 70 },
    ...(academyRoster ? [{ key: "grade", label: "학년", defaultWidth: TABLE_COL.short, minWidth: 52 }] : []),
    { key: "schoolClass", label: academyRoster ? "학교 반" : "반", defaultWidth: academyRoster ? 80 : TABLE_COL.short, minWidth: 50 },
    ...(academyRoster ? [{ key: "gender", label: "성별", defaultWidth: TABLE_COL.short, minWidth: 52 }] : []),
    {
      key: isDeletedTab ? "deletedAt" : "registeredAt",
      label: isDeletedTab ? (academyRoster ? "퇴원일" : "삭제일") : "등록일",
      defaultWidth: TABLE_COL.medium,
      minWidth: 80,
    },
    { key: "tags", label: "태그", defaultWidth: mobileRoster && isDeletedTab ? 102 : academyRoster ? 78 : TABLE_COL.tag, minWidth: 60 },
    // In the phone layout the pinned name and both statuses fit together at the right edge.
    ...(academyRoster ? [{ key: "account", label: "계정 상태", defaultWidth: mobileRoster ? 104 : 98, minWidth: 88 }] : []),
    ...(isDeletedTab ? [] : [{ key: "active", label: "관리 대상", defaultWidth: mobileRoster ? 102 : TABLE_COL.status, minWidth: 72 }]),
    ...customFieldDefinitions
      .filter((definition) => definition.active)
      .map((definition) => ({
        key: `custom:${definition.key}`,
        label: definition.label,
        defaultWidth: TABLE_COL.medium,
        minWidth: 70,
      })),
  ];
}

function dataColumnsCanPinName(columns: { key: string; w: number }[]) {
  const width = columns.find(column => column.key === "name")?.w;
  // A user-expanded column must not cover the rest of a narrow table.
  return width != null && width <= 150;
}

export default function StudentsTable({
  data = [],
  search,
  sort,
  onSortChange,
  onRowClick,
  selectedIds = [],
  onSelectionChange,
  isDeletedTab = false,
  academyRoster = false,
  rowOffset = 0,
  scrollRef,
  onToggleActive,
  togglingId = null,
  columnPrefs,
  customFieldDefinitions = [],
}: {
  data: ClientStudent[];
  search: string;
  sort: string;
  onSortChange: (v: string) => void;
  onRowClick: (id: number) => void;
  selectedIds?: number[];
  onSelectionChange?: (studentIds: number[]) => void;
  isDeletedTab?: boolean;
  academyRoster?: boolean;
  rowOffset?: number;
  scrollRef?: RefObject<HTMLDivElement | null>;
  onToggleActive?: (id: number, nextActive: boolean) => void;
  togglingId?: number | null;
  customFieldDefinitions?: ClientStudentCustomFieldDefinition[];
  columnPrefs?: {
    visibleColumns: TableColumnDef[];
    columnWidths: Record<string, number>;
    setColumnWidth: (key: string, width: number) => void;
  };
}) {
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allIds = useMemo(() => data.map((s) => s.id), [data]);
  const allIdSet = useMemo(() => new Set(allIds), [allIds]);
  const allSelected = data.length > 0 && allIds.every((studentId) => selectedSet.has(studentId));

  function toggleSelect(id: number) {
    if (!onSelectionChange) return;
    const currentPageSelectedIds = selectedIds.filter((studentId) => allIdSet.has(studentId));
    if (selectedSet.has(id)) {
      onSelectionChange(currentPageSelectedIds.filter((studentId) => studentId !== id));
    } else {
      onSelectionChange([...currentPageSelectedIds, id]);
    }
  }

  /** 현재 페이지 전체 선택/해제 */
  function toggleSelectAll() {
    if (!onSelectionChange) return;
    if (allSelected) {
      onSelectionChange([]);
    } else {
      onSelectionChange(allIds);
    }
  }

  // TABLE_COL SSOT + 전역 컬럼 프리프(표시/너비) — 컬럼 목록은 getStudentsTableColumnsDef와 동일한 def 기반
  const checkboxWidth = academyRoster ? 40 : TABLE_COL.checkbox;
  const columns = useMemo(() => {
    const def = getStudentsTableColumnsDef(isDeletedTab, customFieldDefinitions, academyRoster);
    if (columnPrefs) {
      return [
        { key: "_checkbox", label: "", w: checkboxWidth },
        ...columnPrefs.visibleColumns.map((c) => ({
          key: c.key,
          label: c.label,
          w: columnPrefs.columnWidths[c.key] ?? c.defaultWidth,
        })),
      ];
    }
    return [
      { key: "_checkbox", label: "", w: checkboxWidth },
      ...def.map((c) => ({ key: c.key, label: c.label, w: c.defaultWidth })),
    ];
  }, [isDeletedTab, columnPrefs, customFieldDefinitions, academyRoster, checkboxWidth]);
  const tableWidth = useMemo(
    () => columns.reduce((sum, c) => sum + c.w, 0),
    [columns]
  );

  const pinName = academyRoster && dataColumnsCanPinName(columns);
  if (!data.length) {
    return (
      <EmptyState
        scope="panel"
        tone="empty"
        title="학생 정보가 없습니다."
        description="검색/필터 조건을 확인하거나, 새 학생을 등록해 주세요."
      />
    );
  }

  function sortHeader(colKey: string, label: string, w: number) {
    const isAsc = sort === colKey;
    const isDesc = sort === `-${colKey}`;
    const next = isAsc ? `-${colKey}` : isDesc ? "name" : colKey;
    const content = (
      <span className="inline-flex items-center justify-center gap-2">
        {label}
        <span
          aria-hidden
          className={styles.sortIcon}
          data-active={isAsc || isDesc ? "true" : "false"}
        >
          {isAsc ? "▲" : isDesc ? "▼" : "⇅"}
        </span>
      </span>
    );
    if (columnPrefs && colKey !== "tags") {
      return (
        <ResizableTh
          key={colKey}
          columnKey={colKey}
          dataAttributes={pinName && colKey === "name" ? { "data-pin-name": "true" } : undefined}
          width={w}
          minWidth={40}
          maxWidth={500}
          onWidthChange={columnPrefs.setColumnWidth}
          onClick={() => onSortChange(next)}
          aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
          className="cursor-pointer select-none"
        >
          {content}
        </ResizableTh>
      );
    }
    return (
      <th
        key={colKey}
        onClick={() => onSortChange(next)}
        className="cursor-pointer select-none"
        aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
        scope="col"
        // eslint-disable-next-line no-restricted-syntax
        style={{ width: w }}
      >
        {content}
      </th>
    );
  }

  const getCellContent = (colKey: string, s: ClientStudent, index: number) => {
    if (colKey.startsWith("custom:")) {
      const value = s.customFields[colKey.slice("custom:".length)];
      return value === null || value === undefined || value === "" ? "-" : String(value);
    }
    switch (colKey) {
      case "number":
        return rowOffset + index + 1;
      case "account":
        return <Badge tone="muted" size="sm">
          {s.accountState === "DELETED" ? "로그인 정지" : studentAccountStateLabel(s.accountState)}
        </Badge>;
      case "name":
        return (
          <StudentNameWithLectureChip
            name={s.displayName ?? s.name ?? "-"}
            profilePhotoUrl={s.profilePhotoUrl}
            avatarSize={24}
            lectures={
              Array.isArray(s.enrollments) && s.enrollments.length > 0
                ? s.enrollments.filter((en) => en.lectureActive && (en.status ?? "ACTIVE") === "ACTIVE").map((en) => ({
                    lectureName: en.lectureName ?? "",
                    color: en.lectureColor ?? undefined,
                    chipLabel: en.lectureChipLabel ?? undefined,
                  }))
                : undefined
            }
            chipSize={academyRoster ? 26 : 16}
            highlight={(text) => highlight(text, search)}
            clinicHighlight={s.nameHighlightClinicTarget === true}
          />
        );
      case "parentPhone":
        return highlight(formatPhone(s.parentPhone), search);
      case "studentPhone":
        return highlight(formatStudentPhoneDisplay(s.studentPhone), search);
      case "school":
        return !academyRoster && !s.school && s.schoolType && s.grade != null
          ? `${schoolNameOrLevel(s)} ${s.grade}학년`
          : schoolNameOrLevel(s) || "-";
      case "grade":
        return s.grade ?? "—";
      case "schoolClass":
        return s.schoolClass || "-";
      case "gender":
        return s.gender === "M" ? "남" : s.gender === "F" ? "여" : "—";
      case "registeredAt":
        return s.registeredAt?.slice(0, 10) || "-";
      case "deletedAt":
        return s.deletedAt?.slice(0, 10) || "-";
      case "tags":
        return Array.isArray(s.tags) && s.tags.length > 0 ? (
          <span className="flex flex-wrap gap-1 justify-center">
            {s.tags.slice(0, 3).map((t: { id: number; name: string; color: string }) => (
              <span
                key={t.id}
                className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold truncate max-w-[70px]"
                // eslint-disable-next-line no-restricted-syntax
                style={{
                  backgroundColor: t.color ? `${t.color}22` : "var(--color-bg-surface-soft)",
                  color: t.color || "var(--color-text-secondary)",
                  border: t.color ? `1px solid ${t.color}44` : undefined,
                }}
                title={t.name}
              >
                {t.name}
              </span>
            ))}
            {s.tags.length > 3 && (
              <span className="text-[11px] text-[var(--color-text-muted)]">+{s.tags.length - 3}</span>
            )}
          </span>
        ) : (
          <span className="text-[var(--color-text-muted)]">-</span>
        );
      case "active":
        return onToggleActive ? (
          <Badge
            as="button"
            variant="solid"
            actionable
            status={s.active ? "active" : "inactive"}
            disabled={togglingId === s.id}
            onClick={(e) => {
              e.stopPropagation();
              onToggleActive(s.id, !s.active);
            }}
            ariaLabel={s.active ? "관리 대상에서 제외" : "관리 대상으로 포함"}
          >
            {togglingId === s.id ? "…" : s.active ? "관리 중" : "관리 제외"}
          </Badge>
        ) : (
          <Badge variant="solid" status={s.active ? "active" : "inactive"}>
            {s.active ? "관리 중" : "관리 제외"}
          </Badge>
        );
      default:
        return "-";
    }
  };

  const archive = academyRoster && isDeletedTab;
  const dataColumns = columns.filter((c) => c.key !== "_checkbox");
  const cellClass = (key: string) => {
    if (key === "name") return "text-[15px] font-bold leading-6 text-[var(--color-text-primary)] truncate";
    if (key === "active" || key === "account") return "";
    if (key === "tags") return "text-[12px] leading-5";
    if (key === "registeredAt" || key === "deletedAt") return "text-[13px] leading-6 font-semibold text-[var(--color-text-muted)] truncate";
    return "text-[14px] leading-6 text-[var(--color-text-secondary)] truncate";
  };

  return (
    <DomainTable tableClassName="ds-table--flat ds-table--center"
      scrollContainerProps={scrollRef ? { ref: scrollRef } : undefined}
      scrollLabel={academyRoster ? "학생 명단, 좌우로 이동해 다른 열 보기" : undefined}
      tableStyle={{ tableLayout: "fixed", width: tableWidth, minWidth: academyRoster ? "100%" : tableWidth }}>
      <colgroup>
        {columns.map((c) => (
          // eslint-disable-next-line no-restricted-syntax
          <col key={c.key} style={{ width: c.w }} />
        ))}
      </colgroup>

      <thead>
        <tr>
          {columns.map((c) =>
            c.key === "_checkbox" ? (
              // eslint-disable-next-line no-restricted-syntax
              <th key="_checkbox" scope="col" style={{ width: checkboxWidth }} className="ds-checkbox-cell" onClick={(e) => e.stopPropagation()}>
                {onSelectionChange ? (
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    aria-label="전체 선택"
                    className="cursor-pointer"
                  />
                ) : null}
              </th>
            ) : c.key === "tags" || c.key === "number" || c.key === "account" || c.key.startsWith("custom:") ? (
              columnPrefs ? (
                <ResizableTh
                  key={c.key}
                  columnKey={c.key}
                  width={c.w}
                  minWidth={c.key === "number" ? 36 : c.key === "account" ? 88 : 60}
                  maxWidth={400}
                  onWidthChange={columnPrefs.setColumnWidth}
                  className="cursor-default"
                >
                  {c.label}
                </ResizableTh>
              ) : (
                // eslint-disable-next-line no-restricted-syntax
                <th key={c.key} scope="col" style={{ width: c.w }}>
                  {c.label}
                </th>
              )
            ) : (
              sortHeader(c.key, c.label, c.w)
            )
          )}
        </tr>
      </thead>

      <tbody>
        {data.map((s, index) => (
          <tr
            key={s.id}
            onClick={archive ? undefined : (event) => {
              event.currentTarget.focus();
              onRowClick(s.id);
            }}
            onKeyDown={isDeletedTab ? undefined : event => {
              if (event.target !== event.currentTarget || event.repeat || !["Enter", " "].includes(event.key)) return;
              event.preventDefault();
              event.currentTarget.click();
            }}
            tabIndex={archive ? undefined : 0}
            role={archive ? undefined : "button"}
            data-student-detail-trigger={archive ? undefined : s.id}
            className={`group ${archive ? "" : "cursor-pointer"} focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]/40 ${selectedSet.has(s.id) ? "ds-row-selected" : ""}`}
          >
            {/* eslint-disable-next-line no-restricted-syntax */}
            <td onClick={(e) => e.stopPropagation()} style={{ width: checkboxWidth }} className="ds-checkbox-cell">
              {onSelectionChange ? (
                <input
                  type="checkbox"
                  checked={selectedSet.has(s.id)}
                  onChange={() => toggleSelect(s.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`${s.displayName ?? s.name} 선택`}
                  className="cursor-pointer"
                />
              ) : null}
            </td>
            {dataColumns.map((c) => (
              <td
                key={c.key}
                data-student-column={c.key}
                data-pin-name={pinName && c.key === "name" ? "true" : undefined}
                // eslint-disable-next-line no-restricted-syntax
                style={{ width: c.w }}
                className={cellClass(c.key)}
                onClick={c.key === "active" ? (e) => e.stopPropagation() : undefined}
              >
                {getCellContent(c.key, s, index)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </DomainTable>
  );
}
