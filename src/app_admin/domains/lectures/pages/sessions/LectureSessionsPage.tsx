// PATH: src/app_admin/domains/lectures/pages/sessions/LectureSessionsPage.tsx
import { useState, useMemo, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchSessions, sortSessionsByDisplayOrder, type Session } from "../../api/sessions";
import SessionCreateModal from "../../components/SessionCreateModal";
import { adminLectureQueryKeys } from "../../queryKeys";
import { EmptyState, Button } from "@/shared/ui/ds";
import { DomainListToolbar, DomainTable, TABLE_COL, ResizableTh, useTableColumnPrefs } from "@/shared/ui/domain";
import type { TableColumnDef } from "@/shared/ui/domain";
import { isSupplementSession } from "@/shared/product/sessions/sessionOrdering";
import { useProgram } from "@/shared/program";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";
import { formatSessionBlockLabel, SessionBlockView } from "@/shared/ui/session-block";
import styles from "./LectureSessionsPage.module.css";

const LECTURE_SESSIONS_COLUMN_DEFS: TableColumnDef[] = [
  { key: "order", label: "차시", defaultWidth: TABLE_COL.mediumAlt, minWidth: 60 },
  { key: "title", label: "제목", defaultWidth: TABLE_COL.title, minWidth: 80 },
  { key: "date", label: "날짜", defaultWidth: TABLE_COL.timeRange, minWidth: 90 },
  // ID 컬럼 제거 — 선생님에게 내부 ID 노출 불필요
];

export default function LectureSessionsPage() {
  const { program } = useProgram();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { lectureId } = useParams<{ lectureId: string }>();
  const lecId = Number(lectureId);

  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [sort, setSort] = useState("");
  const { columnWidths, setColumnWidth } = useTableColumnPrefs("lecture-sessions", LECTURE_SESSIONS_COLUMN_DEFS);

  const { data: rawSessions = [], isLoading, isError } = useQuery<Session[]>({
    queryKey: adminLectureQueryKeys.lectureSessionsForLecture(lecId),
    queryFn: () => fetchSessions(lecId),
    enabled: Number.isFinite(lecId),
  });
  const sessions = useMemo(() => {
    const sorted = sortSessionsByDisplayOrder(rawSessions);
    if (!sort) return sorted;
    const key = sort.startsWith("-") ? sort.slice(1) : sort;
    const asc = !sort.startsWith("-");
    return [...sorted].sort((a, b) => {
      let aVal: string | number = ((a as unknown as Record<string, unknown>)[key] ?? "") as string | number;
      let bVal: string | number = ((b as unknown as Record<string, unknown>)[key] ?? "") as string | number;
      if (key === "date") {
        aVal = new Date(String(aVal)).getTime();
        bVal = new Date(String(bVal)).getTime();
      }
      if (typeof aVal === "string" && typeof bVal === "string") {
        const cmp = aVal.localeCompare(String(bVal), "ko");
        return asc ? cmp : -cmp;
      }
      const cmp = Number(aVal) - Number(bVal);
      return asc ? cmp : -cmp;
    });
  }, [rawSessions, sort]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allIds = useMemo(() => sessions.map((s) => s.id), [sessions]);
  const allSelected = useMemo(
    () => sessions.length > 0 && allIds.length > 0 && allIds.every((sessionId) => selectedIds.includes(sessionId)),
    [sessions.length, allIds, selectedIds]
  );

  const toggleSelect = useCallback(
    (id: number) => {
      setSelectedIds((prev) => {
        if (prev.includes(id)) {
          return prev.filter((x) => x !== id);
        } else {
          return [...prev, id];
        }
      });
    },
    []
  );

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(() => {
      if (allSelected) {
        return [];
      } else {
        return [...allIds];
      }
    });
  }, [allSelected, allIds]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds([]);
  }, []);

  const selectionBar = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-2 pl-1">
        <span
          className={`text-[13px] font-semibold ${styles.selectionCount} ${
            selectedIds.length > 0 ? styles.selectionCountActive : ""
          }`}
        >
          {selectedIds.length}개 선택됨
        </span>
        <span className="text-[var(--color-border-divider)]">|</span>
        <Button intent="secondary" size="sm" onClick={handleClearSelection} disabled={selectedIds.length === 0}>
          선택 해제
        </Button>
      </div>
    ),
    [selectedIds.length, handleClearSelection]
  );

  const handleSort = useCallback((colKey: string) => {
    setSort((prev) => {
      if (prev === colKey) return `-${colKey}`;
      if (prev === `-${colKey}`) return "";
      return colKey;
    });
  }, []);

  const handleClose = useCallback(() => {
    setOpen(false);
    qc.invalidateQueries({ queryKey: adminLectureQueryKeys.lectureSessionsForLecture(lecId) });
  }, [qc, lecId]);

  function SortableTh({
    colKey,
    label,
    widthKey,
    width,
  }: {
    colKey: string;
    label: string;
    widthKey: string;
    width: number;
  }) {
    const isAsc = sort === colKey;
    const isDesc = sort === `-${colKey}`;
    return (
      <ResizableTh
        columnKey={widthKey}
        width={width}
        minWidth={40}
        maxWidth={600}
        onWidthChange={setColumnWidth}
        onClick={() => handleSort(colKey)}
        aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
        className="cursor-pointer select-none"
      >
        <span className="inline-flex items-center justify-center gap-2">
          {label}
          <span
            aria-hidden
            className={`${styles.sortIcon} ${
              isAsc || isDesc ? styles.sortIconActive : styles.sortIconInactive
            }`}
          >
            {isAsc ? "▲" : isDesc ? "▼" : "⇅"}
          </span>
        </span>
      </ResizableTh>
    );
  }

  if (!Number.isFinite(lecId)) {
    return <div className={`p-2 text-sm ${styles.invalidLecture}`}>강의 정보를 찾을 수 없습니다.</div>;
  }

  return (
    <>
      <div className="flex flex-col gap-4">
        {isLoading ? (
          <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
        ) : isError ? (
          <EmptyState scope="panel" tone="error" title="차시 데이터를 불러올 수 없습니다." />
        ) : sessions.length === 0 ? (
          <EmptyState
            scope="panel"
            tone="empty"
            title="등록된 차시가 없습니다."
            description="차시를 추가하면 여기에 표시됩니다."
            actions={
              <Button intent="primary" onClick={() => setOpen(true)}>
                + 차시 추가
              </Button>
            }
          />
        ) : (
          <>
            {hasLearningFeatures(program) && (
              <nav className={styles.rounds} aria-label="차시 바로가기">
                {sessions.map(s => <SessionBlockView key={s.id} compact
                  variant={isSupplementSession(s) ? "supplement" : "n1"}
                  title={formatSessionBlockLabel(s)} desc={s.date || "날짜 미정"}
                  to={`/workspace/lectures/${lectureId}/sessions/${s.id}`} />)}
              </nav>
            )}
            <DomainListToolbar
              totalLabel={`총 ${sessions.length}개`}
              searchSlot={null}
              primaryAction={
                <Button intent="primary" onClick={() => setOpen(true)}>
                  + 차시 추가
                </Button>
              }
              belowSlot={selectionBar}
            />
            <DomainTable
              tableClassName={`ds-table--flat ds-table--center ${styles.sessionsTable}`}
            >
              <colgroup>
                <col width={TABLE_COL.checkbox} />
                <col width={columnWidths.order ?? TABLE_COL.mediumAlt} />
                <col width={columnWidths.title ?? TABLE_COL.title} />
                <col width={columnWidths.date ?? TABLE_COL.timeRange} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className="ds-checkbox-cell" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="전체 선택"
                      className="cursor-pointer"
                    />
                  </th>
                  <SortableTh
                    colKey="order"
                    label="차시"
                    widthKey="order"
                    width={columnWidths.order ?? TABLE_COL.mediumAlt}
                  />
                  <SortableTh
                    colKey="title"
                    label="제목"
                    widthKey="title"
                    width={columnWidths.title ?? TABLE_COL.title}
                  />
                  <SortableTh
                    colKey="date"
                    label="날짜"
                    widthKey="date"
                    width={columnWidths.date ?? TABLE_COL.timeRange}
                  />
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr
                    key={s.id}
                    className={`cursor-pointer hover:bg-[var(--color-bg-surface-hover)] ${selectedSet.has(s.id) ? "ds-row-selected" : ""}`}
                    onClick={() => navigate(`/workspace/lectures/${lectureId}/sessions/${s.id}`)}
                  >
                    <td className="ds-checkbox-cell" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedSet.has(s.id)}
                        onChange={() => toggleSelect(s.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`${formatSessionBlockLabel(s)} 선택`}
                        className="cursor-pointer"
                      />
                    </td>
                    <td className="text-[15px] font-bold text-[var(--color-text-primary)] truncate">
                      <Link
                        to={`/workspace/lectures/${lectureId}/sessions/${s.id}`}
                        className={styles.sessionLink}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {formatSessionBlockLabel(s)}
                      </Link>
                    </td>
                    <td className="text-[14px] text-[var(--color-text-secondary)] truncate">
                      {s.title || "-"}
                    </td>
                    <td className="text-[14px] text-[var(--color-text-secondary)] truncate text-center">
                      {s.date || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DomainTable>
          </>
        )}
      </div>

      {open && <SessionCreateModal lectureId={lecId} onClose={handleClose} />}
    </>
  );
}
