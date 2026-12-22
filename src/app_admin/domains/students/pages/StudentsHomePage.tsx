import { Plus } from "lucide-react";
import AcademyRosterToolbar from "./AcademyRosterToolbar";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
// PATH: src/app_admin/domains/students/pages/StudentsHomePage.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import useAuth from "@/auth/hooks/useAuth";
import { getTenantUserLocalKey } from "@/shared/utils/safeLocalStorage";
import { useConfirm } from "@/shared/ui/confirm";

import { useStudentsQuery } from "../hooks/useStudentsQuery";
import {
  bulkDeleteStudents,
  bulkPermanentDeleteStudents,
  checkDeletedStudentDuplicates,
  fixDeletedStudentDuplicates,
  fetchStudentCustomFields,
  toggleStudentActive,
  type ClientStudent,
  type StudentFilters,
} from "../api/students.api";
import { downloadStudentsExcel, type StudentExportRow } from "../excel/studentExcel";
import StudentsTable, { getStudentsTableColumnsDef } from "../components/StudentsTable";
import AccountPasswordSettings from "@/shared/product/students/AccountPasswordSettings";
import StudentCreateModal from "../components/StudentCreateModal";
import StudentCustomFieldsModal from "../components/StudentCustomFieldsModal";
import StudentFilterModal from "../components/StudentFilterModal";
import TagAddModal from "../components/TagAddModal";
import PasswordResetModal, { type PwResetTarget } from "../components/PasswordResetModal";
import RestoreStudentsModal from "../components/RestoreStudentsModal";
import { useSendMessageModal } from "@admin/domains/messages/context/SendMessageModalContext";
import { adminStudentsQueryKeys } from "../queryKeys";

import { Button, EmptyState, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { DomainListToolbar, useTableColumnPrefs, TableColumnPicker } from "@/shared/ui/domain";
import { feedback } from "@/shared/ui/feedback/feedback";
import NotificationPreviewModal from "@/shared/ui/notifications/NotificationPreviewModal";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { useIsMobile } from "@/shared/hooks/useIsMobile";
import styles from "./StudentsHomePage.module.css";

const EMPTY_STUDENTS: ClientStudent[] = [];
const ROSTER_SEARCH_HISTORY = ["student-roster-search"] as const;

export default function StudentsHomePage() {
  const location = useLocation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const scope = getTenantUserLocalKey("student-roster", user?.id);
  const entryKey = [...ROSTER_SEARCH_HISTORY, scope, location.pathname, location.key] as const;
  // The authenticated QueryClient is memory-only and cleared when the session ends.
  useEffect(() => {
    qc.setQueryDefaults(ROSTER_SEARCH_HISTORY, { gcTime: Infinity });
  }, [qc]);
  return <StudentsRoster
    key={JSON.stringify(entryKey)}
    initialSearch={scope ? qc.getQueryData<string>(entryKey) ?? "" : ""}
    rememberSearch={(value) => {
      if (!scope) return;
      if (value) qc.setQueryData(entryKey, value);
      else qc.removeQueries({ queryKey: entryKey, exact: true });
    }}
  />;
}

function StudentsRoster({ initialSearch, rememberSearch }: {
  initialSearch: string;
  rememberSearch: (value: string) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const rosterScroll = useRef<HTMLDivElement>(null);
  const { openSendMessageModal } = useSendMessageModal();

  const retainRecords = isJeongseongwon(useProgram().program);
  const isDeletedTab = location.pathname.includes("/deleted");
  const isAlimtalkComposeEntry = useMemo(
    () => new URLSearchParams(location.search).get("compose") === "alimtalk",
    [location.search],
  );

  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [filters, setFilters] = useState<StudentFilters>({});
  const [showCreate, setShowCreate] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [showCustomFields, setShowCustomFields] = useState(false);
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [withdrawalNotif, setWithdrawalNotif] = useState<{ open: boolean; ids: number[] }>({ open: false, ids: [] });
  const [duplicateFixing, setDuplicateFixing] = useState(false);
  const [bulkUploadProgress, setBulkUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [showTagModal, setShowTagModal] = useState(false);
  const [showPasswordResetModal, setShowPasswordResetModal] = useState(false);
  const [passwordResetTarget, setPasswordResetTarget] = useState<PwResetTarget>("student");
  const [tagAdding, setTagAdding] = useState(false);
  const [passwordResetting, setPasswordResetting] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  useEffect(() => {
    setSort("name");
  }, [isDeletedTab]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [search, filters, isDeletedTab]);

  const { data: queryResult, isLoading, isError, refetch } = useStudentsQuery(
    search,
    filters,
    sort,
    page,
    isDeletedTab
  );
  const customFieldsQuery = useQuery({
    queryKey: adminStudentsQueryKeys.customFields,
    queryFn: () => fetchStudentCustomFields(),
  });
  const customFieldDefinitions = useMemo(
    () => customFieldsQuery.data ?? [],
    [customFieldsQuery.data],
  );
  const activeCustomFieldDefinitions = useMemo(
    () => customFieldDefinitions.filter((definition) => definition.active),
    [customFieldDefinitions],
  );
  const data = queryResult?.data ?? EMPTY_STUDENTS;
  const totalCount = queryResult?.count ?? 0;
  const pageSize = queryResult?.pageSize ?? 50;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleSelectedStudents = useMemo(
    () => data.filter((student) => selectedIdSet.has(student.id)),
    [data, selectedIdSet]
  );
  const visibleSelectedIds = useMemo(
    () => visibleSelectedStudents.map((student) => student.id),
    [visibleSelectedStudents]
  );
  const selectedCount = visibleSelectedIds.length;

  useEffect(() => {
    setSelectedIds((prev) => {
      const visibleIds = new Set(data.map((student) => student.id));
      const next = prev.filter((studentId) => visibleIds.has(studentId));
      return next.length === prev.length ? prev : next;
    });
  }, [data]);

  const activeFilterCount = useMemo(
    () => Object.keys(filters).length,
    [filters]
  );

  const studentsColumnsDef = useMemo(
    () => getStudentsTableColumnsDef(isDeletedTab, activeCustomFieldDefinitions, retainRecords, isMobile),
    [isDeletedTab, activeCustomFieldDefinitions, retainRecords, isMobile]
  );
  const tablePrefs = useTableColumnPrefs(
    isDeletedTab ? "students-deleted" : "students-home",
    studentsColumnsDef
  );

  function handleSortChange(nextSort: string) {
    setSort(nextSort);
    setPage(1);
    setSelectedIds([]);
  }

  function handlePageChange(nextPage: number) {
    if (nextPage === page) return;
    setPage(nextPage);
    setSelectedIds([]);
  }

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, nextActive }: { id: number; nextActive: boolean }) =>
      toggleStudentActive(id, nextActive),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
      qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.student });
    },
    onError: () => { feedback.error("상태 변경에 실패했습니다."); },
  });
  const togglingId =
    toggleActiveMutation.isPending && toggleActiveMutation.variables
      ? toggleActiveMutation.variables.id
      : null;

  const selectionBar = (
    <div className={styles.selectionBar}>
      {selectedCount > 0 && (
      <div className={`flex items-center gap-2 pl-1 ${styles.selectionActions}`}>
        <span
          className={`text-[13px] font-semibold ${styles.selectedCount}`}
          data-selected={selectedCount > 0 ? "true" : "false"}
        >
          {selectedCount}명 선택됨
        </span>
        <span className={`text-[var(--color-border-divider)] ${styles.selectionDivider}`}>|</span>
        <Button intent="secondary" size="sm" onClick={() => setSelectedIds([])} disabled={selectedCount === 0}>
          선택 해제
        </Button>
        <span className={`text-[var(--color-border-divider)] ${styles.selectionDivider}`}>|</span>
        {!isDeletedTab && (
          <>
            <Button
              intent={isAlimtalkComposeEntry ? "primary" : "secondary"}
              size="sm"
              disabled={selectedCount === 0}
              onClick={() => {
                if (visibleSelectedStudents.length === 0) {
                  feedback.info("선택한 학생이 없습니다.");
                  return;
                }
                const rows: StudentExportRow[] = visibleSelectedStudents.map((s) => ({
                  name: s.name,
                  parentPhone: s.parentPhone ?? null,
                  studentPhone: s.studentPhone ?? null,
                  school: s.school ?? null,
                  grade: s.grade ?? null,
                  schoolClass: s.schoolClass ?? null,
                  major: s.major ?? null,
                  gender: s.gender ?? null,
                  omrCode: s.omrCode ?? "",
                  registeredAt: s.registeredAt ?? null,
                  tags: (s.tags ?? []).map((t) => ({ name: t.name })),
                  customFields: s.customFields,
                }));
                void downloadStudentsExcel(
                  rows,
                  `학생목록_${visibleSelectedStudents.length}명.xlsx`,
                  activeCustomFieldDefinitions,
                )
                  .then(() => feedback.success(`엑셀 다운로드됨 (${visibleSelectedStudents.length}명)`))
                  .catch(() => feedback.error("엑셀 다운로드에 실패했습니다."));
              }}
            >
              엑셀 다운로드
            </Button>
            <Button intent="secondary" size="sm" onClick={() => setShowTagModal(true)} disabled={selectedCount === 0}>
              태그 추가
            </Button>
            <Button
              intent="secondary"
              size="sm"
              disabled={selectedCount === 0}
              onClick={() => {
                if (visibleSelectedIds.length === 0) {
                  feedback.info("선택한 학생이 없습니다.");
                  return;
                }
                openSendMessageModal({
                  studentIds: visibleSelectedIds,
                  recipientLabel: `선택한 학생 ${visibleSelectedIds.length}명`,
                });
              }}
            >
              알림톡 보내기
            </Button>
            <Button intent="secondary" size="sm" onClick={() => setShowPasswordResetModal(true)} disabled={selectedCount === 0}>
              비밀번호 변경
            </Button>
            {/* destructive 액션은 시각적으로 분리 — 위험 액션 오클릭 방지 */}
            <span className={`text-[var(--color-border-divider)] ${styles.selectionDivider}`} aria-hidden>|</span>
            <Button
              intent="danger"
              size="sm"
              disabled={selectedCount === 0 || deleting}
              onClick={async () => {
                if (visibleSelectedIds.length === 0) return;
                const parts = visibleSelectedStudents.map((s) => {
                  const activeEnrollmentCount = Array.isArray(s.enrollments)
                    ? s.enrollments.filter((enrollment) => enrollment.status === "ACTIVE").length
                    : 0;
                  return `${s.displayName ?? s.name}(현재 ${activeEnrollmentCount}개 강의 수강 중)`;
                });
                const msg =
                  parts.length > 0
                    ? `${parts.join(", ")}\n\n위 ${visibleSelectedIds.length}명의 로그인을 ${retainRecords ? "복원할 때까지" : "30일간"} 정지하시겠습니까? 수강·학습 데이터와 삭제 전 수강 상태는 보존됩니다.`
                    : `선택한 ${visibleSelectedIds.length}명의 로그인을 ${retainRecords ? "복원할 때까지" : "30일간"} 정지하시겠습니까? 수강·학습 데이터와 삭제 전 수강 상태는 보존됩니다.`;
                if (!(await confirm({ title: retainRecords ? "학생 퇴원 처리" : "학생 삭제", message: msg,
                  confirmText: retainRecords ? "퇴원 처리" : "삭제", danger: true }))) return;
                setDeleting(true);
                try {
                  const deletedIds = [...visibleSelectedIds];
                  const { deleted } = await bulkDeleteStudents(visibleSelectedIds);
                  setSelectedIds([]);
                  qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
                  feedback.success(retainRecords ? `${deleted}명 퇴원 처리했습니다. 기록은 계속 보관됩니다.` : `${deleted}명 삭제되었습니다.`);
                  if (deleted > 0) setWithdrawalNotif({ open: true, ids: deletedIds });
                } catch (e: unknown) {
                  feedback.error(e instanceof Error ? e.message : "삭제 중 오류가 발생했습니다.");
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {retainRecords ? (deleting ? "처리 중…" : "퇴원 처리") : (deleting ? "삭제 중…" : "삭제")}
            </Button>
          </>
        )}
        {isDeletedTab && (
          <>
            <Button
              intent="primary"
              size="sm"
              disabled={selectedCount === 0 || deleting}
              onClick={() => setShowRestoreModal(true)}
            >
              {deleting ? "복원 중…" : "복원"}
            </Button>
            <Button
              intent="danger"
              size="sm"
              disabled={selectedCount === 0 || deleting}
              onClick={async () => {
                if (visibleSelectedIds.length === 0) return;
                const names = retainRecords ? visibleSelectedStudents.map(s => s.displayName ?? s.name).join(", ") + "\n\n" : "";
                if (!(await confirm({ title: "영구 삭제", message: names + `선택한 ${visibleSelectedIds.length}명을 즉시 영구 삭제하시겠습니까? 복구할 수 없습니다.`, confirmText: "영구 삭제", danger: true }))) return;
                setDeleting(true);
                try {
                  const { deleted } = await bulkPermanentDeleteStudents(visibleSelectedIds);
                  setSelectedIds([]);
                  qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
                  feedback.success(`${deleted}명 영구 삭제되었습니다.`);
                } catch (e: unknown) {
                  const msg = getApiErrorMessage(e, "삭제 중 오류가 발생했습니다.");
                  feedback.error(msg);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? "삭제 중…" : retainRecords ? "영구 삭제" : "즉시 삭제"}
            </Button>
          </>
        )}
      </div>
      )}

    {totalPages > 1 && (
      <div className="flex flex-wrap items-center gap-1 pl-1">
        {(() => {
          const maxVisible = 7;
          let start = Math.max(1, page - Math.floor(maxVisible / 2));
          const end = Math.min(totalPages, start + maxVisible - 1);
          if (end - start + 1 < maxVisible) start = Math.max(1, end - maxVisible + 1);
          const pages: number[] = [];
          for (let i = start; i <= end; i++) pages.push(i);
          return (
            <>
              {start > 1 && (
                <>
                  <button type="button" onClick={() => handlePageChange(1)} className={styles.paginationButton}>1</button>
                  {start > 2 && <span className={styles.paginationEllipsis}>…</span>}
                </>
              )}
              {pages.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePageChange(p)}
                  className={styles.paginationButton}
                  data-active={page === p ? "true" : "false"}
                >
                  {p}
                </button>
              ))}
              {end < totalPages && (
                <>
                  {end < totalPages - 1 && <span className={styles.paginationEllipsis}>…</span>}
                  <button type="button" onClick={() => handlePageChange(totalPages)} className={styles.paginationButton}>{totalPages}</button>
                </>
              )}
            </>
          );
        })()}
      </div>
    )}
    </div>
  );

  const hasCriteria = Boolean(search || activeFilterCount);
  const countText = retainRecords && hasCriteria ? `검색 결과 ${totalCount}명` : `총 ${totalCount}명`;
  const checkDuplicates = async () => {
    setDuplicateFixing(true);
    try {
      const { duplicate_groups: groups, records_to_remove: extra } = await checkDeletedStudentDuplicates();
      feedback.info(extra > 0
        ? `전체 퇴원생 중 이름과 학부모 전화번호가 같은 그룹이 ${groups}개 있습니다. 기록을 확인한 뒤 필요한 항목만 선택하세요.`
        : "전체 퇴원생 중 이름과 학부모 전화번호가 같은 기록이 없습니다.");
    } catch {
      feedback.error("중복 확인에 실패했습니다. 잠시 후 다시 시도하세요.");
    } finally {
      setDuplicateFixing(false);
    }
  };

  const filterButton = (
    <Button intent="secondary" onClick={() => setShowFilter(true)}>
      {retainRecords ? "필터" : "고급 필터"}{activeFilterCount ? ` (${activeFilterCount})` : ""}
    </Button>
  );
  const columnTools = (
    <div className="flex flex-wrap items-center gap-2">
      {!isDeletedTab && (
        <Button intent="secondary" onClick={() => setShowCustomFields(true)}>
          맞춤 컬럼 관리
        </Button>
      )}
      <TableColumnPicker
        allColumns={tablePrefs.allColumns}
        visibleKeys={tablePrefs.visibleKeys}
        onToggle={tablePrefs.setColumnVisible}
        onReset={tablePrefs.resetToDefaults}
        triggerLabel="컬럼 표시"
      />
    </div>
  );
  const toolbar = {
    totalLabel: isError ? "인원 확인 불가" : isLoading ? (
      "…"
    ) : isDeletedTab ? (
      retainRecords ? (
        <span className={styles.deletedTotalInline}>
          <span>{countText} · 퇴원 기록 계속 보관</span>
          <Button size="sm" intent="secondary" disabled={deleting || duplicateFixing} onClick={checkDuplicates}>
            {duplicateFixing ? "확인 중…" : "중복 확인"}
          </Button>
        </span>
      ) : (
        <span className={styles.deletedTotalInline}>
          <button
            type="button"
            title="중복 정리"
            aria-label="중복 정리"
            disabled={deleting || duplicateFixing}
            onClick={async () => {
              setDuplicateFixing(true);
              try {
                const r = await checkDeletedStudentDuplicates();
                if (r.records_to_remove === 0) {
                  feedback.success("정리할 중복 기록이 없습니다.");
                  return;
                }
                await fixDeletedStudentDuplicates();
                qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
              } catch (err) {
                console.warn("중복 정리 실패:", err);
                feedback.error("중복 정리 중 오류가 발생했습니다.");
              } finally {
                setDuplicateFixing(false);
              }
            }}
            className={styles.duplicateFixButton}
          >
            {duplicateFixing ? (
              <span className={styles.duplicateFixingText}>…</span>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M23 4v6h-6M1 20v-6h6" />
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
              </svg>
            )}
          </button>
          <span>{`총 ${totalCount}명 (30일 후 자동 삭제)`}</span>
        </span>
      )
    ) : (
      countText
    ),
    searchSlot: (
      <input
        data-guide="students-search"
        type={retainRecords ? "search" : "text"}
        aria-label={retainRecords ? "학생 검색" : undefined}
        placeholder={retainRecords && isMobile ? "이름·아이디·전화·학교" : "이름 / 아이디 / 전화번호 / 학교 검색"}
        autoComplete="off"
        value={searchInput}
        onChange={(e) => {
          setSearchInput(e.target.value);
          rememberSearch(e.target.value);
        }}
        className={isMobile ? `ds-input ${styles.searchInput} ${styles.searchInputMobile}` : `ds-input ${styles.searchInput}`}
      />
    ),
    primaryAction: !isDeletedTab ? (
      <Button data-guide="students-add-btn" leftIcon={retainRecords ? <Plus size={ICON_FOR_BUTTON.sm} aria-hidden /> : undefined} intent="primary" onClick={() => setShowCreate(true)}>
        학생 추가
      </Button>
    ) : null,
    belowSlot: selectedCount > 0 || totalPages > 1 ? selectionBar : undefined,
  };

  return (
    <>
      <div className="flex flex-col gap-4">
        {!retainRecords && !isDeletedTab && <AccountPasswordSettings />}
        {isAlimtalkComposeEntry && !isDeletedTab && (
          <section className={styles.alimtalkComposeGuide} aria-label="알림톡 발송 안내">
            <div className={styles.alimtalkComposeGuideText}>
              <strong>알림톡을 보낼 학생을 선택하세요.</strong>
              <span>
                선택 후 ‘알림톡 보내기’를 누르면 저장한 문구를 불러와 학생 또는 학부모에게 보낼 수 있습니다.
              </span>
            </div>
            <Button
              intent="ghost"
              size="sm"
              onClick={() => navigate(location.pathname, { replace: true })}
            >
              안내 닫기
            </Button>
          </section>
        )}
        {retainRecords ? (
          <AcademyRosterToolbar {...toolbar} fields={columnTools} filterSlot={filterButton}
            scrollRef={data.length && !isError && !isLoading ? rosterScroll : undefined}
            deleted={isDeletedTab} filters={filters} onFilterChange={setFilters} />
        ) : (
          <DomainListToolbar {...toolbar} filterSlot={<div className="flex items-center gap-2">{filterButton}{columnTools}</div>} />
        )}

        {/* 엑셀 업로드 진행바 (모달 닫고 진행 중일 때) */}
        {bulkUploadProgress && !showCreate && (
          <div className={styles.bulkProgressPanel}>
            <div className={styles.bulkProgressBody}>
              <progress
                className={styles.bulkProgressBar}
                value={bulkUploadProgress.current}
                max={bulkUploadProgress.total}
                aria-label="학생 일괄 등록 진행률"
              />
              <span className={styles.bulkProgressText}>
                학생 등록 중… {Math.round((bulkUploadProgress.current / bulkUploadProgress.total) * 100)}%
                ({bulkUploadProgress.current}/{bulkUploadProgress.total}명)
              </span>
            </div>
          </div>
        )}

        {/* 테이블 */}
        <div>
          {isLoading ? (
            <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
          ) : isError ? (
            <EmptyState
              scope="panel"
              tone="error"
              title="학생 목록을 불러올 수 없습니다"
              description="네트워크 또는 서버 문제일 수 있습니다. 잠시 후 다시 시도해 주세요."
              actions={
                <Button intent="secondary" onClick={() => refetch()}>
                  다시 시도
                </Button>
              }
            />
          ) : data?.length ? (
            <div data-guide="students-table">
            <StudentsTable
              data={data}
              search={search}
              sort={sort}
              onSortChange={handleSortChange}
              onRowClick={(id) => {
                if (!isDeletedTab) {
                  navigate(`/workspace/students/${id}`, {
                    state: { backgroundLocation: location },
                  });
                }
              }}
              selectedIds={selectedIds}
              onSelectionChange={setSelectedIds}
              isDeletedTab={isDeletedTab}
              academyRoster={retainRecords}
              scrollRef={retainRecords ? rosterScroll : undefined}
              rowOffset={(page - 1) * pageSize}
              onToggleActive={
                !isDeletedTab
                  ? (id, nextActive) => toggleActiveMutation.mutate({ id, nextActive })
                  : undefined
              }
              togglingId={togglingId ?? undefined}
              customFieldDefinitions={activeCustomFieldDefinitions}
              columnPrefs={{
                visibleColumns: tablePrefs.visibleColumns,
                columnWidths: tablePrefs.columnWidths,
                setColumnWidth: tablePrefs.setColumnWidth,
              }}
            />
            </div>
          ) : (
            <EmptyState
              scope="panel"
              tone="empty"
              title={retainRecords && hasCriteria ? "조건에 맞는 학생이 없습니다" : isDeletedTab ? (retainRecords ? "퇴원생이 없습니다" : "삭제된 학생이 없습니다") : "학생이 없습니다"}
              description={
                retainRecords && hasCriteria ? "검색어나 적용한 필터를 확인하세요." : isDeletedTab
                  ? (retainRecords ? "퇴원생의 기록은 여기에 보관되며 복원할 수 있습니다." : "삭제한 학생은 30일간 여기에 보관됩니다.")
                  : "학생을 등록하면 목록/검색/이력 관리가 가능합니다."
              }
              actions={
                retainRecords && hasCriteria ? (
                  <Button intent="secondary" onClick={() => {
                    setSearchInput(""); setSearch(""); rememberSearch(""); setFilters({});
                  }}>검색·필터 초기화</Button>
                ) : !isDeletedTab ? (
                  <Button intent="primary" onClick={() => setShowCreate(true)}>
                    학생 추가
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      </div>

      {/* MODALS */}
      <StudentCreateModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onSuccess={() => {
          setShowCreate(false);
          setBulkUploadProgress(null);
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
        }}
        onBulkProgress={setBulkUploadProgress}
        customFieldDefinitions={activeCustomFieldDefinitions}
      />

      <StudentCustomFieldsModal
        open={showCustomFields}
        onClose={() => setShowCustomFields(false)}
      />

      <StudentFilterModal
        open={showFilter}
        filters={filters}
        onClose={() => setShowFilter(false)}
        onApply={(next) => {
          setFilters(next);
          setShowFilter(false);
        }}
      />

      {/* 태그 추가 모달 — 선택한 학생들에게 태그 일괄 부여 */}
      <TagAddModal
        open={showTagModal}
        onClose={() => setShowTagModal(false)}
        studentIds={visibleSelectedIds}
        onSuccess={() => {
          setShowTagModal(false);
          setSelectedIds([]);
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.student });
        }}
        adding={tagAdding}
        setAdding={setTagAdding}
      />

      {/* 비밀번호 변경(임시 비밀번호 발송) 모달 */}
      <PasswordResetModal
        open={showPasswordResetModal}
        onClose={() => setShowPasswordResetModal(false)}
        selectedStudents={visibleSelectedStudents}
        target={passwordResetTarget}
        onTargetChange={setPasswordResetTarget}
        onSuccess={() => {
          setShowPasswordResetModal(false);
          setSelectedIds([]);
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
        }}
        resetting={passwordResetting}
        setResetting={setPasswordResetting}
      />

      <RestoreStudentsModal
        open={showRestoreModal}
        onClose={() => setShowRestoreModal(false)}
        selectedStudents={visibleSelectedStudents}
        onSelectionChange={setSelectedIds}
        onChanged={() => {
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.students });
          qc.invalidateQueries({ queryKey: adminStudentsQueryKeys.student });
        }}
      />

      {/* 퇴원 알림 수동 발송 모달 */}
      <NotificationPreviewModal
        open={withdrawalNotif.open}
        onClose={() => setWithdrawalNotif({ open: false, ids: [] })}
        mode="manual"
        trigger="withdrawal_complete"
        studentIds={withdrawalNotif.ids}
        label="퇴원 처리 완료 안내"
        sendTo="parent"
      />
    </>
  );
}
