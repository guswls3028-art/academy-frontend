// PATH: src/app_admin/domains/staff/pages/HomePage/StaffHomeTable.tsx
// Design: docs/DESIGN_SSOT.md — staff 도메인: 대표(원장) / 강사 / 조교 통일

import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { Plus } from "lucide-react";
import { EmptyState, Badge, Button } from "@/shared/ui/ds";
import { DomainTable, TABLE_COL, ResizableTh, useTableColumnPrefs } from "@/shared/ui/domain";
import type { TableColumnDef } from "@/shared/ui/domain";
import { StaffRoleAvatar } from "@/shared/ui/avatars";
import { Staff, type StaffListOwner } from "../../api/staff.api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { patchStaffDetail } from "../../api/staff.detail.api";
import { fetchWorkTypes, createStaffWorkType, type WorkType } from "../../api/staffWorkType.api";
import { staffQueryKeys } from "../../queryKeys";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import { useConfirm } from "@/shared/ui/confirm";
import {
  staffAccountRoleLabel,
  staffPositionLabel,
} from "../../utils/staffIdentity";
import "./StaffHomeTable.css";

/** 직원 목록 선택 시 원장 행용 sentinel id (삭제 제외) */
export const OWNER_SELECTION_ID = -1;

import { contrastTextColor } from "@/shared/ui/domain/constants";

/** 시급태그 — 학생 태그 디자인 카피 (이름 + 색상 뱃지). 빈 목록이면 아무것도 표시하지 않음 */
function WorkTypeTags({ workTypes }: { workTypes: Staff["staff_work_types"] }) {
  const list = Array.isArray(workTypes) ? workTypes : [];

  if (list.length === 0) return null;

  return (
    <span className="inline-flex flex-wrap gap-1 justify-center">
      {list.slice(0, 4).map((st) => {
        const wt = st.work_type;
        const color = wt?.color || "#6b7280";
        const name = wt?.name || "-";
        const wage = wt?.base_hourly_wage != null ? st.effective_hourly_wage ?? wt.base_hourly_wage : null;
        const label = wage != null ? `${name} ${wage.toLocaleString()}원/시간` : name;
        return (
          <span
            key={st.id}
            className="staff-home-work-type-tag inline-flex items-center shrink-0 px-1.5 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap"
            // eslint-disable-next-line no-restricted-syntax -- 시급태그 색상은 서버 저장값을 행별로 표시해야 한다.
            style={{
              backgroundColor: color,
              color: contrastTextColor(color),
            }}
            title={`${name} · ${wage != null ? `${wage.toLocaleString()}원/시` : ""}`}
          >
            {label}
          </span>
        );
      })}
      {list.length > 4 && <span className="text-[11px] text-[var(--color-text-muted)]">+{list.length - 4}</span>}
    </span>
  );
}

/** 드롭업 옵션 1개 — 실제 색상 뱃지로 표시 */
function WorkTypeOption({
  wt,
  onSelect,
  disabled,
}: {
  wt: WorkType;
  onSelect: () => void;
  disabled: boolean;
}) {
  const color = wt.color || "#6b7280";
  const name = wt.name || "";
  const wageText =
    wt.base_hourly_wage != null ? ` (${wt.base_hourly_wage.toLocaleString()}원/시간)` : "";
  const label = `${name}${wageText}`;
  return (
    <button
      type="button"
      className="w-full text-left px-2 py-1.5 rounded hover:opacity-90 transition-opacity disabled:opacity-50"
      onClick={onSelect}
      disabled={disabled}
    >
      <span
        className="staff-home-work-type-option inline-flex items-center shrink-0 px-2 py-1 rounded text-[12px] font-semibold"
        // eslint-disable-next-line no-restricted-syntax -- 드롭다운 옵션도 서버 저장 태그 색상을 그대로 보여줘야 한다.
        style={{
          backgroundColor: color,
          color: contrastTextColor(color),
        }}
      >
        {label}
      </span>
    </button>
  );
}

function WorkTypeChoices({ assigned, onSelect, disabled }: {
  assigned: Staff["staff_work_types"];
  onSelect: (id: number) => void;
  disabled: boolean;
}) {
  const query = useQuery({
    queryKey: staffQueryKeys.workTypeList("active"),
    queryFn: () => fetchWorkTypes({ is_active: true }),
  });
  if (query.isLoading) {
    return <p role="status" className="px-3 py-2 text-sm">시급태그를 불러오는 중…</p>;
  }
  if (query.isError) {
    return (
      <div className="px-3 py-2 text-sm">
        <p role="alert">시급태그를 불러오지 못했습니다.</p>
        <Button intent="secondary" size="sm" onClick={() => void query.refetch()}>다시 시도</Button>
      </div>
    );
  }
  const available = (query.data ?? []).filter((type) => !assigned?.some((item) => item.work_type?.id === type.id));
  if (available.length === 0) {
    return <p className="px-3 py-2 text-[13px] text-[var(--color-text-muted)]">추가할 시급태그가 없습니다.</p>;
  }
  return available.map((wt) => <WorkTypeOption key={wt.id} wt={wt} onSelect={() => onSelect(wt.id)} disabled={disabled} />);
}

interface Props {
  staffs: Staff[] | undefined;
  owner?: StaffListOwner | null;
  onOperate: (staffId: number) => void;
  onDetail: (staffId: number) => void;
  canManage: boolean;
  selectedIds?: number[];
  onSelectionChange?: (staffIds: number[]) => void;
  /** 현재 검색어 — owner 행 필터링에 사용 */
  searchQuery?: string;
}

const COL = {
  checkbox: TABLE_COL.checkbox,
  position: 72,
  account: 96,
  name: TABLE_COL.nameCompact,
  phone: TABLE_COL.phone,
  status: TABLE_COL.statusBadge,
  manager: 88,
  payType: 124,
  workTypeTags: 380,
} as const;

const STAFF_HOME_COLUMN_DEFS: TableColumnDef[] = [
  { key: "position", label: "직위", defaultWidth: COL.position, minWidth: 50 },
  { key: "account", label: "계정", defaultWidth: COL.account, minWidth: 72 },
  { key: "name", label: "이름", defaultWidth: COL.name, minWidth: 80 },
  { key: "phone", label: "전화번호", defaultWidth: COL.phone, minWidth: 90 },
  { key: "status", label: "상태", defaultWidth: COL.status, minWidth: 50 },
  { key: "manager", label: "직원관리", defaultWidth: COL.manager, minWidth: 60 },
  { key: "payType", label: "급여유형", defaultWidth: COL.payType, minWidth: 80 },
  { key: "workTypeTags", label: "시급태그", defaultWidth: COL.workTypeTags, minWidth: 120 },
];

/** 리사이즈 시 ResizableTh가 언마운트되지 않도록 페이지 밖에 정의 */
function StaffHomeSortableTh({
  colKey,
  label,
  widthKey,
  width,
  sort,
  onSort,
  onWidthChange,
  title,
}: {
  colKey: string;
  label: string;
  widthKey: string;
  width: number;
  sort: string;
  onSort: (colKey: string) => void;
  onWidthChange: (key: string, width: number) => void;
  title?: string;
}) {
  const isAsc = sort === colKey;
  const isDesc = sort === `-${colKey}`;
  return (
    <ResizableTh
      columnKey={widthKey}
      width={width}
      minWidth={40}
      maxWidth={600}
      onWidthChange={onWidthChange}
      onClick={() => onSort(colKey)}
      aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
      className="cursor-pointer select-none"
      title={title}
    >
      <span className="inline-flex items-center justify-center gap-2">
        {label}
        <span
          aria-hidden
          className="staff-home-sort-icon"
          data-active={isAsc || isDesc ? "true" : "false"}
        >
          {isAsc ? "▲" : isDesc ? "▼" : "⇅"}
        </span>
      </span>
    </ResizableTh>
  );
}

export function StaffHomeTable({
  staffs,
  owner,
  onDetail,
  canManage,
  selectedIds: controlledSelectedIds,
  onSelectionChange,
  searchQuery,
}: Props) {
  const dataSource = useMemo<Staff[]>(
    () => (Array.isArray(staffs) ? staffs : []),
    [staffs]
  );
  // 검색어가 있을 때 owner 행은 이름/전화에 매칭될 때만 표시
  const needle = (searchQuery ?? "").trim().toLowerCase();
  const ownerMatchesSearch =
    !needle ||
    (owner?.name ?? "").toLowerCase().includes(needle) ||
    (owner?.phone ?? "").toLowerCase().includes(needle);
  const hasOwner = !!owner?.name && ownerMatchesSearch;
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [internalSelected, setInternalSelected] = useState<number[]>([]);
  const [sort, setSort] = useState("");
  const [pageState, setPageState] = useState({ key: "", page: 1 });
  const tableShell = useRef<HTMLDivElement>(null);
  const { columnWidths, setColumnWidth } = useTableColumnPrefs("staff-home", STAFF_HOME_COLUMN_DEFS);
  const selectedIds = onSelectionChange && controlledSelectedIds !== undefined ? controlledSelectedIds : internalSelected;
  const setSelectedIds = onSelectionChange && controlledSelectedIds !== undefined
    ? onSelectionChange
    : setInternalSelected;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allIds = useMemo(
    () => (hasOwner ? [OWNER_SELECTION_ID] : []).concat(dataSource.map((r) => r.id)),
    [hasOwner, dataSource]
  );
  const allSelected = allIds.length > 0 && allIds.every((staffId) => selectedSet.has(staffId));

  const sortedDataSource = useMemo(() => {
    if (!sort) return dataSource;
    const key = sort.startsWith("-") ? sort.slice(1) : sort;
    const asc = !sort.startsWith("-");
    return [...dataSource].sort((a, b) => {
      let aVal: string | number = ((a as unknown as Record<string, unknown>)[key] ?? "") as string | number;
      let bVal: string | number = ((b as unknown as Record<string, unknown>)[key] ?? "") as string | number;
      if (key === "name") {
        aVal = a.name ?? "";
        bVal = b.name ?? "";
      } else if (key === "phone") {
        aVal = a.phone ?? "";
        bVal = b.phone ?? "";
      } else if (key === "status") {
        aVal = a.is_active ? 1 : 0;
        bVal = b.is_active ? 1 : 0;
      } else if (key === "account") {
        aVal = a.account_role;
        bVal = b.account_role;
      } else if (key === "manager") {
        aVal = (a.can_manage_staff ?? a.is_manager) ? 1 : 0;
        bVal = (b.can_manage_staff ?? b.is_manager) ? 1 : 0;
      } else if (key === "payType") {
        aVal = a.pay_type;
        bVal = b.pay_type;
      } else if (key === "workTypeTags") {
        aVal = a.staff_work_types?.[0]?.work_type?.name ?? "";
        bVal = b.staff_work_types?.[0]?.work_type?.name ?? "";
      }
      if (typeof aVal === "string" && typeof bVal === "string") {
        return asc ? aVal.localeCompare(String(bVal), "ko") : -aVal.localeCompare(String(bVal), "ko");
      }
      return asc ? Number(aVal) - Number(bVal) : Number(bVal) - Number(aVal);
    });
  }, [dataSource, sort]);

  const pageSize = 50;
  const pageKey = JSON.stringify([needle, sort]);
  const pageCount = Math.max(1, Math.ceil(sortedDataSource.length / pageSize));
  const page = Math.min(pageState.key === pageKey ? pageState.page : 1, pageCount);
  const pageRows = sortedDataSource.slice((page - 1) * pageSize, page * pageSize);
  const changePage = (nextPage: number) => {
    setPageState({ key: pageKey, page: nextPage });
    tableShell.current?.scrollIntoView({ block: "start" });
  };

  const handleSort = useCallback((colKey: string) => {
    setSort((prev) => (prev === colKey ? `-${colKey}` : prev === `-${colKey}` ? "" : colKey));
  }, []);

  const tableWidth =
    COL.checkbox +
    (columnWidths.position ?? COL.position) +
    (columnWidths.account ?? COL.account) +
    (columnWidths.name ?? COL.name) +
    (columnWidths.phone ?? COL.phone) +
    (columnWidths.status ?? COL.status) +
    (columnWidths.manager ?? COL.manager) +
    (columnWidths.payType ?? COL.payType) +
    (columnWidths.workTypeTags ?? COL.workTypeTags);

  const toggleSelect = (staffId: number) => {
    if (selectedSet.has(staffId)) setSelectedIds(selectedIds.filter((x) => x !== staffId));
    else setSelectedIds([...selectedIds, staffId]);
  };
  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(selectedIds.filter((staffId) => !allIds.includes(staffId)));
    else setSelectedIds([...new Set([...selectedIds, ...allIds])]);
  };

  // --- 행별 inline mutation 상태 추적 (Set으로 동시 mutation 지원) ---
  const [pendingPayType, setPendingPayType] = useState<Set<number>>(new Set());
  const [pendingManager, setPendingManager] = useState<Set<number>>(new Set());

  const patchPayTypeM = useMutation({
    mutationFn: ({ staffId, pay_type }: { staffId: number; pay_type: "HOURLY" | "MONTHLY" }) => {
      setPendingPayType((prev) => new Set(prev).add(staffId));
      return patchStaffDetail(staffId, { pay_type });
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffs });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staff });
      qc.invalidateQueries({ queryKey: staffQueryKeys.payrollOverviews });
      qc.invalidateQueries({ queryKey: staffQueryKeys.me });
      setPendingPayType((prev) => { const n = new Set(prev); n.delete(vars.staffId); return n; });
    },
    onError: (e: unknown, vars) => {
      feedback.error(extractApiError(e, "급여 유형 변경에 실패했습니다."));
      setPendingPayType((prev) => { const n = new Set(prev); n.delete(vars.staffId); return n; });
    },
  });

  const patchManagerM = useMutation({
    mutationFn: ({ staffId, is_manager }: { staffId: number; is_manager: boolean }) => {
      setPendingManager((prev) => new Set(prev).add(staffId));
      return patchStaffDetail(staffId, { is_manager });
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffs });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staff });
      qc.invalidateQueries({ queryKey: staffQueryKeys.payrollOverviews });
      qc.invalidateQueries({ queryKey: staffQueryKeys.me });
      setPendingManager((prev) => { const n = new Set(prev); n.delete(vars.staffId); return n; });
    },
    onError: (e: unknown, vars) => {
      feedback.error(extractApiError(e, "직원관리 권한 변경에 실패했습니다."));
      setPendingManager((prev) => { const n = new Set(prev); n.delete(vars.staffId); return n; });
    },
  });

  const addTagM = useMutation({
    mutationFn: ({ staffId, work_type_id }: { staffId: number; work_type_id: number }) =>
      createStaffWorkType(staffId, { work_type_id }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffWorkTypes(vars.staffId) });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffs });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staff });
      qc.invalidateQueries({ queryKey: staffQueryKeys.payrollOverviews });
      qc.invalidateQueries({ queryKey: staffQueryKeys.me });
      setOpenAddForStaffId(null);
    },
    onError: (e: unknown) => {
      feedback.error(extractApiError(e, "시급태그 추가에 실패했습니다."));
    },
  });

  const [openAddForStaffId, setOpenAddForStaffId] = useState<number | null>(null);
  const addDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openAddForStaffId === null) return;
    function handleClickOutside(ev: MouseEvent) {
      if (addDropdownRef.current?.contains(ev.target as Node)) return;
      setOpenAddForStaffId(null);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [openAddForStaffId]);

  if (dataSource.length === 0 && !hasOwner) {
    return (
      <EmptyState
        title="등록된 직원이 없습니다"
        description="직원 추가를 하거나 검색 조건을 완화해 보세요."
        scope="panel"
      />
    );
  }

  return (
    <div className="staff-home-table-shell" ref={tableShell}>
      <DomainTable
        tableClassName="ds-table--flat ds-table--center"
        tableStyle={{ tableLayout: "fixed", width: tableWidth }}
      >
        <colgroup>
          {/* eslint-disable no-restricted-syntax -- 사용자 조정 컬럼 폭은 col width로 전달해야 한다. */}
          <col style={{ width: COL.checkbox }} />
          <col style={{ width: columnWidths.position ?? COL.position }} />
          <col style={{ width: columnWidths.account ?? COL.account }} />
          <col style={{ width: columnWidths.name ?? COL.name }} />
          <col style={{ width: columnWidths.phone ?? COL.phone }} />
          <col style={{ width: columnWidths.status ?? COL.status }} />
          <col style={{ width: columnWidths.manager ?? COL.manager }} />
          <col style={{ width: columnWidths.payType ?? COL.payType }} />
          <col style={{ width: columnWidths.workTypeTags ?? COL.workTypeTags }} />
          {/* eslint-enable no-restricted-syntax */}
        </colgroup>

        <thead>
          <tr>
            {/* eslint-disable-next-line no-restricted-syntax -- 체크박스 컬럼 폭을 colgroup과 맞춘다. */}
            <th scope="col" style={{ width: COL.checkbox }} className="ds-checkbox-cell" onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                checked={Boolean(allSelected)}
                ref={(el) => {
                  if (el) el.indeterminate = !allSelected && selectedSet.size > 0;
                }}
                onChange={toggleSelectAll}
                aria-label="전체 선택"
                className="cursor-pointer"
              />
            </th>
            <StaffHomeSortableTh colKey="position" label="직위" widthKey="position" width={columnWidths.position ?? COL.position} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
            <StaffHomeSortableTh colKey="account" label="계정" widthKey="account" width={columnWidths.account ?? COL.account} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} title="강의 담당 여부와 로그인 계정의 시스템 역할입니다. 직위·직원관리 권한과 별개입니다." />
            <StaffHomeSortableTh colKey="name" label="이름" widthKey="name" width={columnWidths.name ?? COL.name} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
            <StaffHomeSortableTh colKey="phone" label="전화번호" widthKey="phone" width={columnWidths.phone ?? COL.phone} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
            <StaffHomeSortableTh colKey="status" label="상태" widthKey="status" width={columnWidths.status ?? COL.status} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
            <StaffHomeSortableTh colKey="manager" label="직원관리" widthKey="manager" width={columnWidths.manager ?? COL.manager} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} title="강사·직원 계정의 직원 관리(시급·급여·비용) 접근 권한입니다. 대표·관리자는 항상 접근할 수 있고, 이 권한이 없어도 학생·학부모 알림톡 발송과 본인 출퇴근이 가능합니다." />
            <StaffHomeSortableTh colKey="payType" label="급여유형" widthKey="payType" width={columnWidths.payType ?? COL.payType} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
            <StaffHomeSortableTh colKey="workTypeTags" label="시급태그" widthKey="workTypeTags" width={columnWidths.workTypeTags ?? COL.workTypeTags} sort={sort} onSort={handleSort} onWidthChange={setColumnWidth} />
          </tr>
        </thead>

        <tbody>
          {hasOwner && (
            <tr className="bg-[var(--color-bg-surface-hover)]/60" aria-label="대표">
              {/* eslint-disable-next-line no-restricted-syntax -- 체크박스 컬럼 폭을 colgroup과 맞춘다. */}
              <td onClick={(e) => e.stopPropagation()} style={{ width: COL.checkbox }} className="ds-checkbox-cell align-middle">
                <input
                  type="checkbox"
                  checked={!!selectedSet.has(OWNER_SELECTION_ID)}
                  onChange={() => toggleSelect(OWNER_SELECTION_ID)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label="대표 선택"
                  className="cursor-pointer"
                />
              </td>
              <td className="align-middle">
                <Badge variant="solid" actionable tone="primary" ariaLabel="대표">
                  대표
                </Badge>
              </td>
              <td className="align-middle">
                <Badge variant="solid" tone="neutral">대표 계정</Badge>
              </td>
              <td className="align-middle">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <StaffRoleAvatar role="owner" />
                  <span className="text-[15px] font-bold leading-6 text-[var(--color-text-primary)] truncate">
                    {owner!.name}
                  </span>
                </span>
              </td>
              <td className="text-[14px] leading-6 text-[var(--color-text-secondary)] truncate align-middle">
                {owner!.phone || "-"}
              </td>
              <td className="align-middle">
                <Badge variant="solid" actionable status="active">재직</Badge>
              </td>
              <td className="align-middle">
                <Badge variant="solid" actionable status="active">ON</Badge>
              </td>
              <td className="align-middle">
                <Badge variant="solid" tone="neutral">-</Badge>
              </td>
              <td className="align-middle">
                <Badge variant="solid" tone="neutral">-</Badge>
              </td>
            </tr>
          )}
          {pageRows.map((r) => (
            <tr
              key={r.id}
              onClick={(event) => {
                event.currentTarget.focus();
                onDetail(r.id);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onDetail(r.id);
              }}
              tabIndex={0}
              role="button"
              aria-label={`${r.name} 직원 상세 열기`}
              className={`group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]/40 ${selectedSet.has(r.id) ? "ds-row-selected" : ""}`}
            >
              {/* eslint-disable-next-line no-restricted-syntax -- 체크박스 컬럼 폭을 colgroup과 맞춘다. */}
              <td onClick={(e) => e.stopPropagation()} style={{ width: COL.checkbox }} className="ds-checkbox-cell align-middle">
                <input
                  type="checkbox"
                  checked={!!selectedSet.has(r.id)}
                  onChange={() => toggleSelect(r.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`${r.name} 선택`}
                  className="cursor-pointer"
                />
              </td>
              <td className="align-middle">
                <Badge
                  variant="solid"
                  actionable
                  tone={r.position === "DIRECTOR" || r.position === "INSTRUCTOR" ? "primary" : "neutral"}
                  ariaLabel={staffPositionLabel(r.position, r.role)}
                >
                  {staffPositionLabel(r.position, r.role)}
                </Badge>
              </td>
              <td className="align-middle">
                <Badge variant="solid" tone="neutral">
                  {staffAccountRoleLabel(r.account_role, r.role)}
                </Badge>
              </td>
              <td className="align-middle">
                <span className="staff-home-name-cell">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <StaffRoleAvatar role={r.role} />
                    <span className="text-[15px] font-bold leading-6 text-[var(--color-text-primary)] truncate">
                      {r.name}
                    </span>
                  </span>
                  <span className="staff-home-mobile-meta">
                    <span>{staffPositionLabel(r.position, r.role)} · {staffAccountRoleLabel(r.account_role, r.role)}</span>
                    <span>{r.phone || "연락처 없음"}</span>
                    <span>
                      {r.is_active ? "재직" : "퇴사"} · {r.pay_type === "HOURLY" ? "시급" : "월급 확인"} · 직원관리 {(r.can_manage_staff ?? r.is_manager) ? "ON" : "OFF"}
                    </span>
                  </span>
                </span>
              </td>
              <td className="text-[14px] leading-6 text-[var(--color-text-secondary)] truncate align-middle">
                {r.phone || "-"}
              </td>
              <td className="align-middle">
                <Badge variant="solid" actionable status={r.is_active ? "active" : "inactive"}>
                  {r.is_active ? "재직" : "퇴사"}
                </Badge>
              </td>
              <td className="align-middle" onClick={(e) => e.stopPropagation()}>
                {canManage && r.account_role !== "ADMIN" && r.account_role !== "OWNER" ? (
                  <Badge
                    as="button"
                    variant="solid"
                    actionable
                    status={(r.can_manage_staff ?? r.is_manager) ? "active" : "inactive"}
                    disabled={pendingManager.has(r.id)}
                    onClick={async () => {
                      const nextManager = !(r.can_manage_staff ?? r.is_manager);
                      const ok = await confirm({
                        title: nextManager ? "직원관리 권한 부여" : "직원관리 권한 회수",
                        message: nextManager
                          ? `${r.name}에게 직원·시급·비용·급여 관리 권한을 부여하시겠습니까?`
                          : `${r.name}의 직원·급여 관리 권한을 해제하시겠습니까?`,
                        confirmText: nextManager ? "권한 부여" : "권한 해제",
                        danger: nextManager,
                      });
                      if (ok) {
                        patchManagerM.mutate({
                          staffId: r.id,
                          is_manager: nextManager,
                        });
                      }
                    }}
                    ariaLabel={(r.can_manage_staff ?? r.is_manager) ? "직원관리 권한 회수" : "직원관리 권한 부여"}
                  >
                    {pendingManager.has(r.id) ? "…" : (r.can_manage_staff ?? r.is_manager) ? "ON" : "OFF"}
                  </Badge>
                ) : (
                  <Badge
                    variant="solid"
                    status={(r.can_manage_staff ?? r.is_manager) ? "active" : "inactive"}
                    title={r.account_role === "ADMIN" ? "관리자 계정은 직원관리 권한이 항상 있습니다." : undefined}
                  >
                    {(r.can_manage_staff ?? r.is_manager) ? "ON" : "OFF"}
                  </Badge>
                )}
              </td>
              <td className="align-middle" onClick={(e) => e.stopPropagation()}>
                {!canManage ? (
                  <Badge variant="solid" tone="neutral">
                    {r.pay_type === "HOURLY" ? "시급" : "월급(수동 확인)"}
                  </Badge>
                ) : r.pay_type === "HOURLY" ? (
                  <Badge variant="solid" status="active">
                    시급
                  </Badge>
                ) : (
                  <span className="inline-flex flex-wrap gap-1">
                    <Badge
                      variant="solid"
                      tone="neutral"
                      title="월 기본급·일할·공제 정책이 없어 자동 정산되지 않습니다."
                    >
                      월급(수동 확인)
                    </Badge>
                    <Badge
                      as="button"
                      variant="solid"
                      actionable
                      status="active"
                      disabled={pendingPayType.has(r.id)}
                      onClick={() => {
                        patchPayTypeM.mutate({ staffId: r.id, pay_type: "HOURLY" });
                      }}
                      ariaLabel={`${r.name} 시급 정산으로 전환`}
                    >
                      {pendingPayType.has(r.id) ? "전환 중…" : "시급으로 전환"}
                    </Badge>
                  </span>
                )}
              </td>
              <td className="align-middle relative" onClick={(e) => e.stopPropagation()}>
                <div
                  className="inline-flex items-center gap-1.5 flex-wrap min-w-0 relative"
                  ref={openAddForStaffId === r.id ? addDropdownRef : undefined}
                >
                  <WorkTypeTags workTypes={r.staff_work_types} />
                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="inline-flex items-center justify-center w-7 h-7 rounded border border-[var(--color-border-divider)] bg-[var(--bg-surface-soft)] text-[var(--color-text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--color-border-strong)] transition-colors"
                        onClick={() => setOpenAddForStaffId((prev) => (prev === r.id ? null : r.id))}
                        aria-label={`${r.name} 시급태그 추가`}
                        aria-expanded={openAddForStaffId === r.id}
                        disabled={addTagM.isPending}
                      >
                        <Plus size={14} strokeWidth={2.5} />
                      </button>
                      {openAddForStaffId === r.id && (
                        <div className="absolute z-10 left-0 bottom-full mb-1 py-1 min-w-[180px] max-h-[280px] overflow-y-auto rounded-md border border-[var(--color-border-divider)] bg-[var(--color-bg-surface)] shadow-lg">
                          <WorkTypeChoices
                            assigned={r.staff_work_types}
                            onSelect={(id) => addTagM.mutate({ staffId: r.id, work_type_id: id })}
                            disabled={addTagM.isPending}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </DomainTable>
      {pageCount > 1 && (
        <nav aria-label="직원 목록 페이지" className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border-divider)] p-3 text-sm">
          <span aria-live="polite">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, sortedDataSource.length)} / {sortedDataSource.length}명</span>
          <div className="flex items-center gap-2">
            <Button intent="secondary" size="sm" disabled={page === 1} onClick={() => changePage(page - 1)}>이전</Button>
            <span>{page} / {pageCount}</span>
            <Button intent="secondary" size="sm" disabled={page === pageCount} onClick={() => changePage(page + 1)}>다음</Button>
          </div>
          <span className="w-full text-xs text-[var(--color-text-muted)]">전체 선택은 다른 페이지의 검색 결과도 포함합니다.</span>
        </nav>
      )}
    </div>
  );
}
