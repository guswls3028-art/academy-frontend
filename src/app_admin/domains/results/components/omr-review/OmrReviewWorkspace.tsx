/**
 * PATH: src/app_admin/domains/results/components/omr-review/OmrReviewWorkspace.tsx
 *
 * OMR 검토 워크스페이스 — 3패널 전체화면 오버레이.
 *
 * 설계:
 * - 좌: 학생/답안지 리스트 (상태 필터 + 검색)
 * - 중: 원본 스캔 이미지 (줌/핏)
 * - 우: 답안 수정 폼 (문항별 현재값 + 수정 입력)
 *
 * API:
 * - 목록: listOmrReviewRows(examId)
 * - 상세: fetchOmrReviewDetail(submissionId)
 * - 저장: manualEditSubmissionApi
 *
 * 상태 카테고리:
 * - all: 전체
 * - ok: OMR 처리 완료 (DONE + manual_review 불필요 + enrollment 매칭됨)
 * - processing: 인식·채점 진행 중
 * - noid: 식별 실패 (needs_identification / no_match / missing)
 * - flag: 중복·빈칸·저신뢰도 (manual_review.required=true)
 * - failed: 처리 실패 (FAILED)
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, RotateCw, Upload } from "lucide-react";

import { feedback } from "@/shared/ui/feedback/feedback";
import { Badge, Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { confirmAbsenceResume } from "./absenceResume";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import { adminResultsQueryKeys } from "../../queryKeys";
import {
  acceptFromDuplicatesApi,
  confirmOmrAnswerReviewApi,
  fetchOmrReviewDetail,
  listOmrReviewIssuesPage,
  listOmrReviewRows,
  rotateRescanApi,
  type DuplicateSibling,
  type OmrReviewDetail,
  type OmrReviewDetailAnswer,
  type OmrReviewRow,
} from "./omrReviewApi";
import {
  discardSubmissionApi,
  manualEditSubmissionApi,
  type SubmissionManualEditResult,
} from "@admin/domains/materials/sheets/components/submissions/submissions.api";
import StudentPickerModal from "./StudentPickerModal";
import { useLectureSessionParams } from "@/shared/hooks/useLectureSessionParams";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import BBoxOverlay from "./BBoxOverlay";
import { OmrReviewReasons } from "./OmrReviewReasons";
import { actionableReviewReasons, reasonLabel } from "./omrReviewReasonLabels";
import type { CandidateRow } from "./omrReviewApi";
import {
  categorizeOmrReviewRow,
  isArchivedOmrReviewRow,
  summarizeOmrReviewRows,
  type OmrReviewFilterKey,
} from "./omrReviewRowState";
import {
  CHOICE_LABELS,
  formatChoiceAnswer,
  requiredChoiceTokens,
} from "../../utils/choiceAnswerMatching";
import "./OmrReviewWorkspace.css";

type FilterKey = OmrReviewFilterKey;
type MobilePane = "list" | "scan" | "edit";

function lecturesForCandidate(row: CandidateRow) {
  return row.lecture_title
    ? [{
        lectureName: row.lecture_title,
        color: row.lecture_color,
        chipLabel: row.lecture_chip_label,
      }]
    : [];
}

function scoreFromManualEditResult(result: SubmissionManualEditResult | undefined): number | null {
  const value = result?.score ?? result?.total_score ?? null;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || "");
const SAVE_KBD_LABEL = isMac ? "⌘S" : "Ctrl+S";

function toneForCategory(c: FilterKey): "success" | "danger" | "warning" | "primary" | "neutral" {
  switch (c) {
    case "ok":
      return "success";
    case "noid":
      return "warning";
    case "flag":
      return "primary";
    case "failed":
      return "danger";
    case "archived":
      return "neutral";
    default:
      return "neutral";
  }
}

function labelForCategory(c: FilterKey): string {
  switch (c) {
    case "ok":
      return "OMR 처리 완료";
    case "processing":
      return "처리 중";
    case "noid":
      return "식별실패";
    case "flag":
      return "검토필요";
    case "failed":
      return "실패";
    case "archived":
      return "보관";
    default:
      return "전체";
  }
}

// Compare the server's ISO timestamps at full microsecond resolution, including equal milliseconds.
function newerRevision(next?: string | null, base?: string | null) {
  if (!next || !base || next === base) return false;
  const a = Date.parse(next);
  const b = Date.parse(base);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  const micros = (value: string) => Number((value.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(3, 6));
  return a > b || (a === b && micros(next) > micros(base));
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

type Props = {
  examId: number;
  examTitle: string;
  initialSubmissionId?: number;
  sessionId?: number;
  exactInitialSelection?: boolean;
  open: boolean;
  onClose: () => void;
  onOpenUpload?: () => void;
};

async function fetchExamOmrDetail(submissionId: number, examId: number) {
  const detail = await fetchOmrReviewDetail(submissionId);
  if (detail.submission_id !== submissionId || detail.target_type !== "exam" || detail.target_id !== examId) {
    throw new Error("OMR detail does not match the selected exam submission");
  }
  return detail;
}

export default function OmrReviewWorkspace({
  examId,
  examTitle,
  initialSubmissionId,
  sessionId: scanSessionId,
  exactInitialSelection = false,
  open,
  onClose,
  onOpenUpload,
}: Props) {
  const qc = useQueryClient();
  const { sessionId: routeSessionId } = useLectureSessionParams();
  const sessionId = scanSessionId ?? routeSessionId;

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState(true); // true = 컨테이너 맞춤, false = 100%*zoom
  const [editDirty, setEditDirty] = useState(false);
  const navigationPromptOpen = useRef(false);
  const selectionState = useRef({ selectedId, editDirty });
  selectionState.current = { selectedId, editDirty };
  const [retiredId, setRetiredId] = useState<number | null>(null);
  const [focusedQid, setFocusedQid] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("list");

  const confirm = useConfirm();

  // 변경 사항 있을 때 닫기 가드 (백드롭/X 버튼/ESC 공통 경로).
  const handleClose = useCallback(async () => {
    if (editDirty) {
      const ok = await confirm({
        title: "변경 사항 닫기",
        message: "저장하지 않은 변경 사항이 있습니다. 정말 닫으시겠습니까?",
        confirmText: "닫기",
        cancelText: "계속 편집",
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  }, [editDirty, onClose, confirm]);

  // 리스트
  const listQueryKey = adminResultsQueryKeys.omrReviewList(examId, sessionId);
  const {
    data: recentRows = [],
    isLoading: listLoading,
    isError: listError,
    refetch: refetchList,
  } = useQuery({
    queryKey: listQueryKey,
    queryFn: () => listOmrReviewRows(examId, sessionId),
    enabled: open && Number.isFinite(examId),
    refetchInterval: open ? 8000 : false,
  });
  const issues = useInfiniteQuery({
    queryKey: adminResultsQueryKeys.omrReviewIssuesPages(examId, sessionId),
    queryFn: ({ pageParam }) => listOmrReviewIssuesPage(examId, { cursor: pageParam, sessionId }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: open && Number.isFinite(examId),
  });
  const focusedIssue = useQuery({
    queryKey: adminResultsQueryKeys.omrReviewIssuesFocus(examId, initialSubmissionId, sessionId),
    queryFn: () => listOmrReviewIssuesPage(examId, { focusId: initialSubmissionId, sessionId }),
    enabled: open && initialSubmissionId != null,
  });
  const outsideRecent = open && selectedId != null && !listLoading && !listError
    && !recentRows.some(row => row.id === selectedId);
  const history = useQuery({
    queryKey: adminResultsQueryKeys.omrReviewHistory(examId, selectedId, sessionId),
    queryFn: () => listOmrReviewRows(examId, sessionId, selectedId!),
    enabled: outsideRecent,
    refetchInterval: outsideRecent ? 8000 : false,
  });
  const historicalRow = outsideRecent ? history.data?.find(row => row.id === selectedId) : undefined;
  const rows = useMemo(() => {
    // Keep focused/issues rows first, but use the polled status for recent scans.
    const byId = new Map<number, OmrReviewRow>();
    for (const row of [
      ...(focusedIssue.data?.items ?? []),
      ...(issues.data?.pages.flatMap((page) => page.items) ?? []),
      ...recentRows,
      ...(historicalRow ? [historicalRow] : []),
    ]) {
      byId.set(row.id, row);
    }
    return Array.from(byId.values());
  }, [focusedIssue.data, issues.data, recentRows, historicalRow]);

  // 상세
  const {
    data: loadedDetail,
    isLoading: detailLoading,
    isError: detailQueryError,
    refetch: refetchDetail,
  } = useQuery({
    queryKey: adminResultsQueryKeys.omrReviewDetail(selectedId),
    queryFn: () => fetchExamOmrDetail(selectedId!, examId),
    enabled: open && selectedId != null,
  });
  const detailMatchesSelection = loadedDetail == null || (
    loadedDetail.submission_id === selectedId
    && loadedDetail.target_type === "exam"
    && loadedDetail.target_id === examId
  );
  const detail = detailMatchesSelection ? loadedDetail : undefined;
  const detailError = detailQueryError || !detailMatchesSelection;
  const selectedRow = rows.find((row) => row.id === selectedId);
  const detailStatus = detail?.submission_status;
  const listStatus = selectedRow?.status;
  const newerListRevision = newerRevision(selectedRow?.updated_at, detail?.edit_revision);
  useEffect(() => {
    if (open && !editDirty && detailStatus && listStatus && (detailStatus !== listStatus || newerListRevision)) {
      void refetchDetail();
    }
  }, [open, editDirty, detailStatus, listStatus, newerListRevision, refetchDetail, selectedId]);

  const refreshReview = () => {
    void refetchList();
    if (outsideRecent) void history.refetch();
    void issues.refetch();
    if (initialSubmissionId != null) void focusedIssue.refetch();
    if (selectedId != null && !editDirty) void refetchDetail();
  };
  const selectedArchived = Boolean(
    (selectedId != null && selectedId === retiredId)
    || (selectedRow && isArchivedOmrReviewRow(selectedRow))
    || (detail && detail.submission_id === selectedId
      && (detail.edit_revision === null || String(detail.submission_status || "").toLowerCase() === "superseded")),
  );

  // 카테고리별 카운트
  const summary = useMemo(() => summarizeOmrReviewRows(rows), [rows]);
  const counts = summary.counts;

  // 필터·검색된 리스트
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter !== "all" && categorizeOmrReviewRow(r) !== filter) return false;
      if (!q) return true;
      return (
        (r.student_name || "").toLowerCase().includes(q) ||
        String(r.id).includes(q) ||
        (r.file_key || "").toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search]);

  // 자동 선택: 첫 아이템 또는 현재 선택이 filter 밖으로 나가면 재지정.
  // selectedId를 dep에서 제거하고 functional setter로 비교 → setState 무한 루프 방지.
  useEffect(() => {
    if (open && exactInitialSelection && initialSubmissionId != null) setSelectedId(initialSubmissionId);
  }, [exactInitialSelection, initialSubmissionId, open]);
  useEffect(() => {
    if (!open || editDirty) return;
    // A caller opening one exact answer must never fall back to another student,
    // even when a completed answer is outside the latest 200 or the issues list.
    // A pending match may not have a submission yet. Let the teacher choose
    // deliberately instead of opening another student's first answer.
    if (exactInitialSelection) return;
    if (initialSubmissionId != null && focusedIssue.isPending) return;
    setSelectedId((prev) => {
      if (visibleRows.length === 0) return prev === null ? prev : null;
      if (prev != null && visibleRows.some((r) => r.id === prev)) return prev;
      if (
        prev == null &&
        initialSubmissionId != null &&
        visibleRows.some((r) => r.id === initialSubmissionId)
      ) {
        return initialSubmissionId;
      }
      return visibleRows[0].id;
    });
  }, [editDirty, exactInitialSelection, focusedIssue.isPending, initialSubmissionId, open, visibleRows]);

  // open이 false로 닫히면 selection 초기화
  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      setSearch("");
      setFilter("all");
      setEditDirty(false);
      setRetiredId(null);
      setFocusedQid(null);
      setMobilePane("list");
    }
  }, [open]);

  // 선택 submission 변경 시 focused 문항 리셋 (EditPane이 key로 리마운트되므로 state 싱크)
  useEffect(() => {
    setFocusedQid(null);
  }, [selectedId]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogSurface(open, dialogRef, () => {
    if (!navigationPromptOpen.current) void handleClose();
  });

  // 브라우저 탭 닫기·새로고침·뒤로가기 — dirty 시 기본 confirm 프롬프트 유도
  useEffect(() => {
    if (!open || !editDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // 크롬/파폭은 returnValue 설정만으로 기본 문구 노출
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [open, editDirty]);

  const requestSelection = async (submissionId: number, pane?: MobilePane, resetFilters = false) => {
    if (navigationPromptOpen.current) return;
    const current = selectionState.current;
    if (submissionId !== current.selectedId && current.editDirty) {
      navigationPromptOpen.current = true;
      const confirmed = await confirm({
        title: "다른 답안지로 이동",
        message: "저장하지 않은 변경 사항이 있습니다. 변경 사항을 버리고 이동하시겠습니까?",
        confirmText: "이동",
        cancelText: "계속 편집",
        danger: true,
      }).finally(() => { navigationPromptOpen.current = false; });
      if (!confirmed || selectionState.current.selectedId !== current.selectedId) return;
    }
    if (resetFilters) {
      setFilter("all");
      setSearch("");
    }
    setSelectedId(submissionId);
    if (pane) setMobilePane(pane);
  };

  const adjacentSubmissionId = (from: number | null, direction: 1 | -1) => {
    const index = visibleRows.findIndex((row) => row.id === from);
    const next = index < 0 ? 0 : Math.max(0, Math.min(visibleRows.length - 1, index + direction));
    return visibleRows[next]?.id;
  };

  // 진행도: ok/noid/flag/failed 중 처리 완료 (ok+done) vs 전체
  const progress = { done: summary.done, total: summary.activeTotal };

  if (!open) return null;

  return createPortal(
    <>
      <div className="orw-backdrop" onClick={handleClose} aria-hidden />
      {/* Let this portal handle Escape/Enter before the upload modal underneath. */}
      <div ref={dialogRef} data-dialog-popover className="orw-wrap" role="dialog" aria-modal="true" aria-label="OMR 검토">
        <header className="orw-header">
          <div className="orw-header__left">
            <span className="orw-header__title">OMR 검토</span>
            <span className="orw-header__exam">{examTitle}</span>
            <span className="orw-header__progress">
              표시 완료 <b>{progress.done}</b> / {progress.total} · 미해결 전체 {issues.data?.pages[0]?.total ?? "확인 중"}건
            </span>
          </div>
          <div className="orw-header__actions">
            {onOpenUpload && (
              <Button
                type="button"
                intent="secondary"
                size="sm"
                className="orw-header__upload"
                leftIcon={<Upload size={ICON_FOR_BUTTON.sm} />}
                disabled={editDirty}
                title={editDirty ? "수정한 답안을 저장한 뒤 새 OMR을 등록할 수 있습니다." : undefined}
                onClick={onOpenUpload}
              >
                OMR 답안 등록
              </Button>
            )}
            <span className="orw-header__sub">
              학생 <span className="orw-kbd">J</span>/<span className="orw-kbd">K</span>
              {" · "}검토 문항 <span className="orw-kbd">N</span>/<span className="orw-kbd">P</span>
              {" · "}답 <span className="orw-kbd">1-5</span>
              {" · "}저장 <span className="orw-kbd">{SAVE_KBD_LABEL}</span>
            </span>
            <button className="orw-header__close" onClick={handleClose} aria-label="닫기">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </header>

        <div className="orw-toolbar">
          <Button intent="secondary" size="sm" onClick={refreshReview}>
            검토 현황 새로고침
          </Button>
          <input
            className="orw-search"
            type="text"
            placeholder="학생명·파일명 검색"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(["all", "processing", "noid", "flag", "ok", "failed", "archived"] as FilterKey[]).map((k) => {
            const isZero = counts[k] === 0;
            return (
              <button
                key={k}
                type="button"
                className={`orw-filter-chip ${filter === k ? "orw-filter-chip--active" : ""} ${
                  isZero && filter !== k ? "orw-filter-chip--zero" : ""
                }`}
                onClick={() => setFilter(k)}
                aria-pressed={filter === k}
              >
                {labelForCategory(k)}
                <span className="orw-filter-chip__count">{counts[k]}</span>
              </button>
            );
          })}
        </div>

        <div className="orw-mobile-tabs" role="tablist" aria-label="OMR 모바일 보기">
          {([
            ["list", "목록"],
            ["scan", "원본"],
            ["edit", "확인"],
          ] as const).map(([pane, label]) => (
            <button
              key={pane}
              type="button"
              role="tab"
              aria-selected={mobilePane === pane}
              className="orw-mobile-tab"
              disabled={pane !== "list" && selectedId == null}
              onClick={() => setMobilePane(pane)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className={`orw-body orw-body--mobile-${mobilePane}`}>
          {/* ── LEFT ── */}
          <div className="orw-list-pane">
            {(listLoading || issues.isPending || focusedIssue.isPending && initialSubmissionId != null) ? (
              <div className="orw-loading">불러오는 중…</div>
            ) : listError || issues.isError || focusedIssue.isError ? (
              <div className="orw-list-empty orw-list-empty--first">
                <strong>OMR 답안 목록을 불러오지 못했습니다.</strong>
                <span>기존 답안을 빈 목록으로 처리하지 않았습니다.</span>
                <Button intent="secondary" size="sm" onClick={refreshReview}>다시 시도</Button>
              </div>
            ) : visibleRows.length === 0 ? (
              rows.length === 0 && filter === "all" && search.trim() === "" ? (
                <div className="orw-list-empty orw-list-empty--first">
                  <strong>등록된 OMR 답안이 없습니다.</strong>
                  <span>상단의 OMR 답안 등록에서 이 시험의 스캔 파일을 추가하세요.</span>
                </div>
              ) : (
                <div className="orw-list-empty">조건에 맞는 제출이 없습니다.</div>
              )
            ) : (
              visibleRows.map((r) => {
                const cat = categorizeOmrReviewRow(r);
                const tone = toneForCategory(cat);
                const label = labelForCategory(cat);
                const reasons = actionableReviewReasons(r.manual_review_required, r.manual_review_reasons);
                return (
                  <div
                    key={r.id}
                    className={`orw-list-row ${selectedId === r.id ? "orw-list-row--active" : ""}`}
                    onClick={() => void requestSelection(r.id, "edit")}
                  >
                    <div className="orw-list-row__name">
                      {r.student_name || <span className="orw-list-row__noname">미식별 학생</span>}
                    </div>
                    <div className="orw-list-row__score">
                      {r.score != null ? `저장 ${r.score}점` : (cat === "noid" ? "식별 후 채점" : "—")}
                    </div>
                    <div className="orw-list-row__sub">
                      <Badge tone={tone}>{label}</Badge>
                      <span className="orw-list-row__time">{formatTime(r.created_at)}</span>
                      {cat !== "archived" && reasons.length > 0 && (
                        <span className="orw-list-row__reasons">
                          {reasons.slice(0, 2).map(reasonLabel).join(", ")}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {issues.hasNextPage && (
              <Button intent="secondary" size="sm" disabled={issues.isFetchingNextPage} onClick={() => void issues.fetchNextPage()}>
                {issues.isFetchingNextPage ? "더 불러오는 중…" : `미해결 OMR 더 보기 (${issues.data?.pages.flatMap((page) => page.items).length ?? 0}/${issues.data?.pages[0]?.total ?? 0})`}
              </Button>
            )}
          </div>

          {/* ── CENTER: 스캔 이미지 ── */}
          {detailError && !detail ? (
            <div className="orw-scan-pane">
              <div className="orw-loading">답안 상세를 불러오지 못했습니다.<br />확인 탭에서 다시 시도할 수 있습니다.</div>
            </div>
          ) : (
          <ScanPane
            detail={detail}
            archived={selectedArchived}
            detailLoading={detailLoading}
            zoom={zoom}
            setZoom={setZoom}
            fitMode={fitMode}
            setFitMode={setFitMode}
            studentName={visibleRows.find((r) => r.id === selectedId)?.student_name ?? null}
            createdAt={visibleRows.find((r) => r.id === selectedId)?.created_at ?? null}
            focusedQid={focusedQid}
            onPickQuestion={setFocusedQid}
            onRescanCreated={async (submissionId, sourceId) => {
              await Promise.all([
                qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewList(examId) }),
                qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewIssues(examId) }),
              ]);
              if (selectionState.current.selectedId === sourceId) {
                await requestSelection(submissionId, undefined, true);
              }
            }}
            onImageLoadError={() => {
              // presigned URL 만료 등으로 이미지 실패 시 상세 재조회 → 새 URL 받기
              if (selectedId != null) {
                qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewDetail(selectedId) });
              }
            }}
          />
          )}

          {/* ── RIGHT: 답안 편집 ── */}
          <EditPane
            key={`${sessionId ?? "exam"}:${selectedId ?? "empty"}`}
            examId={examId}
            sessionId={sessionId}
            detail={detail}
            reviewRow={selectedRow}
            archived={selectedArchived}
            detailError={detailError}
            onRetryDetail={() => void refetchDetail()}
            onRetired={setRetiredId}
            detailLoading={detailLoading}
            studentName={visibleRows.find((r) => r.id === selectedId)?.student_name ?? null}
            focusedQid={focusedQid}
            onFocusedQidChange={setFocusedQid}
            onDirtyChange={setEditDirty}
            onSelectSubmission={(subId) => void requestSelection(subId)}
            onSaved={(result) => {
              setEditDirty(false);
              const savedScore = scoreFromManualEditResult(result);
              if (selectedId != null) {
                qc.setQueryData<OmrReviewRow[]>(listQueryKey, (prev) => {
                  if (!prev) return prev;
                  return prev.map((row) =>
                    row.id === selectedId
                      ? {
                          ...row,
                          score: savedScore ?? row.score,
                          status: result?.status ?? row.status,
                          enrollment_id: result?.enrollment_id ?? result?.resolved_enrollment_id ?? row.enrollment_id,
                          manual_review_required: savedScore != null ? false : row.manual_review_required,
                          manual_review_reasons: savedScore != null ? [] : row.manual_review_reasons,
                        }
                      : row,
                  );
                });
              }
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewList(examId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewIssues(examId) });
              const detailRefetch = qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewDetail(selectedId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.adminExamResultsRoot(examId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.adminExamDetail(examId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.adminExamSummary(examId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.examQuestionStats(examId) });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.sessionScores });
              qc.invalidateQueries({ queryKey: adminResultsQueryKeys.clinicTargets });
              const needsReview = result?.code === "OMR_REVIEW_REQUIRED";
              if (needsReview) {
                setFilter("all");
                setSearch("");
                feedback.warning(result?.detail ?? "원본과 판독 결과를 확인한 뒤 채점을 확정해 주세요.");
              } else if (result?.code === "OMR_GRADING_CONFIGURATION_REQUIRED") {
                feedback.warning(result.detail ?? "답안은 저장했습니다. 시험의 문항과 정답을 설정해 주세요.");
              } else if (result?.absence_preserved) {
                feedback.warning("답안지는 저장했지만 이 학생은 결시 상태라 점수에 반영하지 않았습니다.");
              } else if (result?.projection_ready === false) {
                const saved = savedScore == null ? "답안 저장 완료" : `저장 소계 ${savedScore}점`;
                feedback.warning(`${result.absence_resumed ? "결시 해제 · " : ""}${saved} · 서술형 채점 대기`);
              } else if (result?.absence_resumed) {
                feedback.success(savedScore == null
                  ? "결시를 해제하고 답안을 저장했습니다."
                  : `결시를 해제하고 채점했습니다: ${savedScore}점`);
              } else {
                feedback.success(
                  savedScore != null
                    ? `저장 + 재채점 완료: ${savedScore}점`
                    : "저장되었습니다. 다음 검토 대상으로 이동합니다.",
                );
              }
              // 자동 다음 학생 이동 (운영자 가속)
              if (!exactInitialSelection && !needsReview && result?.code !== "OMR_GRADING_CONFIGURATION_REQUIRED") {
                window.setTimeout(() => {
                  const current = selectionState.current;
                  if (current.selectedId !== selectedId || current.editDirty) return;
                  setSelectedId(adjacentSubmissionId(selectedId, 1) ?? selectedId);
                }, 250);
              }
              return detailRefetch;
            }}
            onNavigate={(direction) => {
              const next = adjacentSubmissionId(selectedId, direction);
              if (next != null) void requestSelection(next);
            }}
          />
        </div>
      </div>
    </>,
    document.body,
  );
}

/* ──────────────────────────────────────────────
 * 중앙 스캔 패널
 * ────────────────────────────────────────────── */
function ScanPane({
  detail,
  archived,
  detailLoading,
  zoom,
  setZoom,
  fitMode,
  setFitMode,
  studentName,
  createdAt,
  focusedQid,
  onPickQuestion,
  onRescanCreated,
  onImageLoadError,
}: {
  detail: OmrReviewDetail | undefined;
  archived: boolean;
  detailLoading: boolean;
  zoom: number;
  setZoom: (fn: (z: number) => number) => void;
  fitMode: boolean;
  setFitMode: (b: boolean) => void;
  studentName: string | null;
  createdAt: string | null;
  focusedQid: number | null;
  onPickQuestion: (qid: number) => void;
  onRescanCreated: (submissionId: number, sourceId: number) => Promise<void>;
  onImageLoadError?: () => void;
}) {
  const [imgLoading, setImgLoading] = useState(false);
  const [imgErrored, setImgErrored] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [bodySize, setBodySize] = useState({ width: 0, height: 0 });
  const bodyRef = useRef<HTMLDivElement>(null);
  const rotateRequestRef = useRef<{ key: string; id: string } | null>(null);
  const confirm = useConfirm();
  // When the preview is the original, the API signs it only once.
  const originalUrl = detail?.original_scan_image_url ||
    (detail?.scan_image_is_aligned === false ? detail.scan_image_url : undefined);

  const rotateRescan = useMutation({
    mutationFn: async ({
      sourceId,
      rotationDegrees,
      clientRequestId,
    }: {
      sourceId: number;
      rotationDegrees: 90 | 180 | 270;
      clientRequestId: string;
    }) => {
      return rotateRescanApi(sourceId, rotationDegrees, clientRequestId);
    },
    onSuccess: (result, { sourceId }) => {
      rotateRequestRef.current = null;
      feedback.success("원본을 지정한 방향으로 다시 읽기 시작했습니다.");
      return onRescanCreated(result.submission_id, sourceId);
    },
    onError: (error: unknown) => {
      const err = error as { response?: { data?: { detail?: string } }; message?: string };
      feedback.error(err.response?.data?.detail || err.message || "회전 재판독을 시작하지 못했습니다.");
    },
  });

  const requestRotateRescan = async () => {
    if (!detail || !originalUrl || archived || rotation === 0 || rotateRescan.isPending) return;
    const ok = await confirm({
      title: "이 방향으로 다시 읽기",
      message: `원본 답안지를 오른쪽 기준 ${rotation}° 회전해 새 판독 건을 만듭니다. 기존 답안지는 비교를 위해 그대로 보존됩니다.`,
      confirmText: "다시 읽기",
      cancelText: "취소",
    });
    if (!ok) return;
    const requestKey = `${detail.submission_id}:${rotation}`;
    const clientRequestId = rotateRequestRef.current?.key === requestKey
      ? rotateRequestRef.current.id
      : createRandomUuid();
    rotateRequestRef.current = { key: requestKey, id: clientRequestId };
    rotateRescan.mutate({
      sourceId: detail.submission_id,
      rotationDegrees: rotation,
      clientRequestId,
    });
  };

  // submission 바뀌면 미리보기 방향을 초기화한다.
  useEffect(() => {
    setImgErrored(false);
    setNaturalSize(null);
    setRotation(0);
  }, [detail?.submission_id]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;

    const readSize = () => {
      setBodySize({
        width: Math.max(0, body.clientWidth - 32),
        height: Math.max(0, body.clientHeight - 32),
      });
    };
    readSize();
    const observer = new ResizeObserver(readSize);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  const activeImageUrl = rotation !== 0 && originalUrl
    ? originalUrl
    : detail?.scan_image_url;
  useEffect(() => {
    setNaturalSize(null);
  }, [activeImageUrl]);
  const imageSize = rotation !== 0
    ? naturalSize
    : detail?.scan_image_size ?? naturalSize;
  const displaySize = useMemo(() => {
    if (!imageSize || bodySize.width <= 0 || bodySize.height <= 0) return null;

    const quarterTurn = rotation === 90 || rotation === 270;
    let width: number;
    let height: number;
    if (fitMode) {
      const maxImageWidth = quarterTurn ? bodySize.height : bodySize.width;
      const maxImageHeight = quarterTurn ? bodySize.width : bodySize.height;
      const scale = Math.min(
        1,
        maxImageWidth / imageSize.width,
        maxImageHeight / imageSize.height,
      );
      width = imageSize.width * scale;
      height = imageSize.height * scale;
    } else {
      width = bodySize.width * zoom;
      height = width * (imageSize.height / imageSize.width);
    }

    return {
      frameWidth: quarterTurn ? height : width,
      frameHeight: quarterTurn ? width : height,
      imageWidth: width,
      imageHeight: height,
    };
  }, [bodySize.height, bodySize.width, fitMode, imageSize, rotation, zoom]);
  const hasBBoxData =
    !!detail?.answers?.some(
      (a) => !!(a.omr?.rect || (a.omr?.bubble_rects && a.omr.bubble_rects.length > 0)),
    );
  // 구버전(<v10.1) 스캔은 bubble_rects가 없어서 overlay가 안 보인다. 이 경우 명시 안내.
  const showLegacyOverlayHint =
    !!detail?.scan_image_url &&
    !!detail?.answers?.length &&
    !hasBBoxData;
  return (
    <div className="orw-scan-pane">
      <div className="orw-scan-pane__toolbar">
        <span className="orw-scan-pane__label">
          {detail?.scan_image_url
            ? `${studentName || "미식별 학생"}${createdAt ? ` · ${formatTime(createdAt)}` : ""}`
            : "스캔 이미지"}
        </span>
        <div className="orw-scan-pane__controls">
          <button
            type="button"
            className="orw-scan-pane__zoom-btn"
            onClick={() => { setFitMode(false); setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2))); }}
            aria-label="축소"
          >−</button>
          <span className="orw-scan-pane__zoom-readout">
            {fitMode ? "맞춤" : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            className="orw-scan-pane__zoom-btn"
            onClick={() => { setFitMode(false); setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2))); }}
            aria-label="확대"
          >+</button>
          <button
            type="button"
            className={`orw-scan-pane__zoom-btn ${fitMode ? "orw-scan-pane__zoom-btn--active" : ""}`}
            onClick={() => { setFitMode(true); setZoom(() => 1); }}
          >맞춤</button>
          <span className="orw-scan-pane__control-divider" aria-hidden="true" />
          <button
            type="button"
            className="orw-scan-pane__zoom-btn"
            disabled={!detail?.scan_image_url}
            onClick={() => setRotation((value) => ((value + 270) % 360) as 0 | 90 | 180 | 270)}
            aria-label="왼쪽으로 90도 회전"
            title="왼쪽으로 90도 회전"
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          <span className="orw-scan-pane__rotation-readout" aria-live="polite">
            방향 {rotation}°
          </span>
          <button
            type="button"
            className="orw-scan-pane__zoom-btn"
            disabled={!detail?.scan_image_url}
            onClick={() => setRotation((value) => ((value + 90) % 360) as 0 | 90 | 180 | 270)}
            aria-label="오른쪽으로 90도 회전"
            title="오른쪽으로 90도 회전"
          >
            <RotateCw size={14} aria-hidden="true" />
          </button>
          {rotation !== 0 && !archived && (
            <Button
              type="button"
              intent="primary"
              size="sm"
              disabled={!originalUrl || rotateRescan.isPending}
              onClick={() => void requestRotateRescan()}
            >
              {rotateRescan.isPending ? "다시 읽는 중…" : "이 방향으로 다시 읽기"}
            </Button>
          )}
          {detail?.scan_image_url && (
            <a
              href={detail.scan_image_url}
              target="_blank"
              rel="noopener noreferrer"
              className="orw-scan-pane__zoom-btn"
            >
              새 창
            </a>
          )}
          {detail?.original_scan_image_url && (
            <a
              href={detail.original_scan_image_url}
              target="_blank"
              rel="noopener noreferrer"
              className="orw-scan-pane__zoom-btn"
            >
              원본
            </a>
          )}
        </div>
      </div>
      <div
        ref={bodyRef}
        className={`orw-scan-pane__body ${fitMode ? "orw-scan-pane__body--fit" : ""}`}
      >
        {detailLoading ? (
          <div className="orw-loading">불러오는 중…</div>
        ) : !detail ? (
          <div className="orw-scan-pane__empty">
            학생을 선택하면 스캔 이미지가 여기에 표시됩니다.
          </div>
        ) : !detail.scan_image_url ? (
          <div className="orw-scan-pane__empty">
            스캔 이미지가 없습니다.
            <br />
            <span className="orw-scan-pane__empty-sub">(온라인 제출 또는 파일이 만료됨)</span>
          </div>
        ) : (
          <>
            {imgLoading && (
              <div className="orw-scan-pane__overlay-loading">스캔 이미지 불러오는 중…</div>
            )}
            <div
              className={`orw-scan-pane__stage ${displaySize ? "orw-scan-pane__stage--measured" : ""}`}
              style={displaySize ? {
                width: `${displaySize.frameWidth}px`,
                height: `${displaySize.frameHeight}px`,
              } : undefined}
            >
              <div
                className={`orw-scan-pane__img-wrap ${fitMode ? "orw-scan-pane__img-wrap--fit" : ""} ${displaySize ? "orw-scan-pane__img-wrap--measured" : ""}`}
                data-display-rotation={rotation}
                style={displaySize ? {
                  width: `${displaySize.imageWidth}px`,
                  height: `${displaySize.imageHeight}px`,
                  transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                } : {
                  transform: `rotate(${rotation}deg)`,
                  ...(fitMode ? {} : { width: `${Math.round(100 * zoom)}%` }),
                }}
              >
                <img
                  key={activeImageUrl}
                  className={`orw-scan-pane__img ${fitMode ? "orw-scan-pane__img--fit" : ""}`}
                  src={activeImageUrl ?? ""}
                  alt="OMR 스캔 원본"
                  onLoadStart={() => setImgLoading(true)}
                  onLoad={(e) => {
                    setImgLoading(false);
                    const el = e.currentTarget;
                    if (el.naturalWidth && el.naturalHeight) {
                      setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                    }
                  }}
                  onError={() => {
                    setImgLoading(false);
                    // 한 번만 자동 재조회 (presigned URL 만료 대응). 무한 루프 방지 위해 imgErrored 플래그.
                    if (!imgErrored) {
                      setImgErrored(true);
                      onImageLoadError?.();
                    }
                  }}
                />
                {hasBBoxData && imageSize && rotation === 0 && (
                  <BBoxOverlay
                    answers={detail.answers}
                    focusedQid={focusedQid}
                    imageSize={imageSize}
                    onPickQuestion={onPickQuestion}
                  />
                )}
              </div>
            </div>
            {showLegacyOverlayHint && (
              <div className="orw-scan-pane__hint">
                구버전 스캔 결과입니다. 문항 영역 표시가 제공되지 않습니다.
                <br />
                <span className="orw-scan-pane__hint-sub">
                  재스캔 시 자동으로 최신 포맷(v10.1+)이 적용됩니다.
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────
 * 우측 편집 패널
 * ────────────────────────────────────────────── */
function EditPane({
  examId,
  sessionId,
  detail,
  reviewRow,
  archived,
  detailError,
  onRetryDetail,
  onRetired,
  detailLoading,
  studentName,
  focusedQid,
  onFocusedQidChange,
  onSaved,
  onNavigate,
  onDirtyChange,
  onSelectSubmission,
}: {
  examId: number;
  sessionId?: number;
  detail: OmrReviewDetail | undefined;
  reviewRow: OmrReviewRow | undefined;
  archived: boolean;
  detailError: boolean;
  onRetryDetail: () => void;
  onRetired: (submissionId: number) => void;
  detailLoading: boolean;
  studentName: string | null;
  focusedQid: number | null;
  onFocusedQidChange: (qid: number | null) => void;
  onSaved: (result?: SubmissionManualEditResult) => void | Promise<void>;
  onNavigate: (dir: 1 | -1) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSelectSubmission?: (submissionId: number) => void;
}) {
  // 초기 답안 (저장된 원본) — dirty 비교용
  const initialAnswers = useMemo(() => {
    const init: Record<number, string> = {};
    if (!detail) return init;
    for (const a of detail.answers) init[a.question_id] = a.answer ?? "";
    return init;
  }, [detail?.submission_id, detail?.answers]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirm = useConfirm();
  const qc = useQueryClient();
  const [answerEdits, setAnswerEdits] = useState<Record<number, string>>({});
  const answers = useMemo(() => ({ ...initialAnswers, ...answerEdits }), [initialAnswers, answerEdits]);
  const [pickedStudent, setPickedStudent] = useState<CandidateRow | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const draftRevision = useRef<string | null | undefined>(undefined);
  const [serverConflict, setEditConflict] = useState(false);
  const draftEnrollment = useRef<number | null | undefined>(undefined);
  const [reviewingLatest, setReviewingLatest] = useState(false);
  const captureDraftRevision = () => {
    if (draftRevision.current == null) {
      draftRevision.current = detail?.edit_revision;
      draftEnrollment.current = detail?.enrollment_id;
    }
  };

  const setFocusedQid = onFocusedQidChange;

  const identifierNeeded = useMemo(() => {
    if (!detail) return false;
    const st = String(detail.submission_status || "").toLowerCase();
    const ids = String(detail.meta?.identifier_status || "").toLowerCase();
    const review = detail.meta?.manual_review;
    const reasons = actionableReviewReasons(review?.required, review?.reasons);
    const mixedIdentity = reasons.includes("IDENTIFIER_MANUAL_CONFLICT") || (
      reasons.some((r) => r.startsWith("IDENTIFIER_")) && reasons.some((r) => !r.startsWith("IDENTIFIER_"))
    );
    return (
      mixedIdentity ||
      st === "needs_identification" ||
      ids === "no_match" ||
      ids === "missing" ||
      !detail.enrollment_id
    );
  }, [detail]);

  const reviewReasons = detail?.meta?.manual_review?.reasons ?? [];
  const rowReviewReasons = reviewRow?.manual_review_reasons ?? [];
  const hasOnlyIdentifierReviewReasons =
    reviewReasons.length > 0 &&
    reviewReasons.every((reason) => String(reason).startsWith("IDENTIFIER_"));
  const hasSameIdentifierReviewReasons =
    hasOnlyIdentifierReviewReasons &&
    rowReviewReasons.length === reviewReasons.length &&
    rowReviewReasons.every(
      (reason) =>
        String(reason).startsWith("IDENTIFIER_") && reviewReasons.includes(reason),
    );
  const isUnscoredResolvedFuzzyMatch = Boolean(
    detail &&
    reviewRow &&
    reviewRow.id === detail.submission_id &&
    String(reviewRow.status).toLowerCase() === "done" &&
    String(detail.submission_status).toLowerCase() === "done" &&
    reviewRow.score == null &&
    reviewRow.enrollment_id != null &&
    reviewRow.enrollment_id === detail.enrollment_id &&
    ["matched", "matched_fuzzy"].includes(
      String(reviewRow.identifier_status).toLowerCase(),
    ) &&
    detail.target_type === "exam" &&
    detail.target_id === examId &&
    hasSameIdentifierReviewReasons,
  );
  const canConfirmCurrentStudent = Boolean(
    (detail?.meta?.manual_review?.required || isUnscoredResolvedFuzzyMatch) &&
    hasOnlyIdentifierReviewReasons &&
    !identifierNeeded &&
    detail?.enrollment_id != null,
  );

  const dirty = Object.keys(answerEdits).length > 0 || pickedStudent != null;
  const editConflict = serverConflict || (dirty && (
    newerRevision(reviewRow?.updated_at, draftRevision.current)
    || newerRevision(detail?.edit_revision, draftRevision.current)
  ));
  // The sibling list belongs to the saved student, not a new selection.
  const siblings: DuplicateSibling[] = pickedStudent ? [] : detail?.duplicate_siblings ?? [];
  const hasDuplicates = siblings.length > 0 && detail?.enrollment_id != null;
  const answerReviewVersion = !dirty && !identifierNeeded ? detail?.answer_review_version : null;
  const needsMarkReview = detail?.meta?.manual_review?.required === true;
  const verifyReplacement = needsMarkReview && reviewReasons.some((reason) =>
    reason !== "DUPLICATE_ENROLLMENT",
  );
  const replacementWarning = verifyReplacement
    ? "원본에서 학생 이름과 표시된 답안을 대조해 주세요. 채택하면 이 답안으로 채점합니다. "
    : "";

  const changeAnswer = (qid: number, answer: string) => {
    captureDraftRevision();
    setAnswerEdits((prev) => {
      const next = { ...prev };
      if (answer === initialAnswers[qid]) delete next[qid];
      else next[qid] = answer;
      return next;
    });
  };

  // 상위 워크스페이스에 dirty 상태 전파 (백드롭·ESC·X 버튼 close 가드에 사용)
  // A picker selection can be followed immediately by Escape, before passive effects run.
  useLayoutEffect(() => {
    if (!dirty) {
      draftRevision.current = undefined;
      draftEnrollment.current = undefined;
    }
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const mut = useMutation({
    mutationFn: async (
      opts: { allowDuplicate?: boolean; resume?: { submissionId: number; enrollmentId: number; revision?: string } } = {},
    ) => {
      if (opts.resume) {
        // 교사가 결시 해제를 확인한 경우에만 같은 답안지를 다시 저장한다.
        return await manualEditSubmissionApi({
          submissionId: opts.resume.submissionId,
          identifier: { enrollment_id: opts.resume.enrollmentId },
          sessionId,
          note: "omr_review_ui_resume_absence",
          answers: [],
          resumeAbsence: true,
          expectedEditRevision: opts.resume.revision,
        });
      }
      if (!detail) throw new Error("no detail");
      if (answerReviewVersion) {
        return confirmOmrAnswerReviewApi(detail.submission_id, answerReviewVersion, sessionId);
      }
      const payloadAnswers = Object.entries(answerEdits).map(([qid, answer]) => ({
        exam_question_id: Number(qid),
        answer,
      }));
      const idPayload =
        pickedStudent
          ? { enrollment_id: pickedStudent.enrollment_id }
          : (canConfirmCurrentStudent || hasDuplicates) && detail.enrollment_id != null
            ? { enrollment_id: detail.enrollment_id }
          : null;
      return await manualEditSubmissionApi({
        submissionId: detail.submission_id,
        identifier: idPayload,
        sessionId,
        note: canConfirmCurrentStudent
          ? "omr_review_ui_confirm_match"
          : "omr_review_ui",
        answers: payloadAnswers,
        allowDuplicate: opts.allowDuplicate,
        confirmReplacementAnswers: opts.allowDuplicate && verifyReplacement,
        expectedEditRevision: draftRevision.current ?? detail.edit_revision ?? undefined,
      });
    },
    onSuccess: async (data, opts) => {
      const enrollmentId = data?.enrollment_id ?? data?.resolved_enrollment_id;
      if (
        !opts?.resume && data?.absence_preserved && data.can_resume_absence
        && data.submission_id && enrollmentId
      ) {
        setAnswerEdits({});
        const ok = await confirmAbsenceResume(confirm, pickedStudent?.student_name ?? studentName);
        if (ok) {
          mut.mutate({ resume: { submissionId: data.submission_id, enrollmentId, revision: data.edit_revision } });
          return;
        }
      }
      await onSaved(data);
      setAnswerEdits({});
      setPickedStudent(null);
      draftRevision.current = undefined;
    },
    onError: async (e: unknown) => {
      const err = e as {
        response?: {
          status?: number;
          data?: {
            detail?: string;
            code?: string;
            submission_id?: number;
            can_resume_absence?: boolean;
            recovery?: { enrollment_id?: number };
          };
        };
        message?: string;
      };
      const status = err?.response?.status;
      const code = err?.response?.data?.code;
      const conflict = err?.response?.data;
      if (status === 409 && (code === "OMR_EDIT_CHANGED" || code === "OMR_EDIT_RETIRED")) {
        if (code === "OMR_EDIT_RETIRED" && detail) onRetired(detail.submission_id);
        else setEditConflict(true);
        return;
      }
      if (
        status === 409 && code === "OMR_ATTEMPT_CONFLICT" && conflict?.can_resume_absence
        && conflict.submission_id && conflict.recovery?.enrollment_id
      ) {
        const ok = await confirmAbsenceResume(confirm, pickedStudent?.student_name ?? studentName);
        if (ok) {
          mut.mutate({
            resume: { submissionId: conflict.submission_id, enrollmentId: conflict.recovery.enrollment_id,
              revision: draftRevision.current ?? detail?.edit_revision ?? undefined },
          });
        }
        return;
      }
      if (code === "OMR_ANSWER_REVIEW_CHANGED" && detail) {
        feedback.error(err.response?.data?.detail ?? "최신 답안지를 다시 확인해 주세요.");
        await Promise.all([
          qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewDetail(detail.submission_id) }),
          qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewList(examId) }),
          qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewIssues(examId) }),
        ]);
        return;
      }
      // 409 DUPLICATE_ENROLLMENT — 운영자에게 덮어쓰기 확인 후 재시도
      if (status === 409 && code === "DUPLICATE_ENROLLMENT") {
        confirm({
          title: "이미 매칭된 답안지가 있습니다",
          message:
            replacementWarning + "수정한 내용을 저장하고 이 답안지를 채택할까요? 같은 학생의 다른 답안지는 채점이 끝났으면 대체하고, 아직 채점 중이면 폐기합니다.",
          confirmText: "덮어쓰기",
          cancelText: "취소",
          danger: true,
        }).then((ok) => {
          if (ok) mut.mutate({ allowDuplicate: true });
        });
        return;
      }
      feedback.error(err?.response?.data?.detail || err?.message || "저장 실패");
    },
  });

  const acceptMut = useMutation({
    mutationFn: async () => {
      if (!detail) throw new Error("no detail");
      return await acceptFromDuplicatesApi(detail.submission_id, sessionId, detail.edit_revision, verifyReplacement);
    },
    onSuccess: (data) => {
      if (data.graded === false) {
        feedback.warning("채점을 완료하지 못했습니다. 답안지와 시험 설정을 확인해 주세요.");
        void qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewList(examId) });
        void qc.invalidateQueries({ queryKey: adminResultsQueryKeys.omrReviewDetail(data.submission_id) });
        return;
      }
      return onSaved({ score: data.score, graded: data.graded });
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { code?: string; detail?: string } }; message?: string };
      if (err.response?.data?.code === "OMR_EDIT_CHANGED") {
        setEditConflict(true);
        return;
      }
      if (err.response?.data?.code === "OMR_EDIT_RETIRED" && detail) {
        onRetired(detail.submission_id);
        return;
      }
      feedback.error(err?.response?.data?.detail || err?.message || "채택 실패");
    },
  });

  // 답안지 폐기 (스캔 품질 불량·중복 업로드 등)
  const discardMut = useMutation({
    mutationFn: async () => {
      if (!detail) throw new Error("no detail");
      return await discardSubmissionApi(detail.submission_id, "operator_discarded");
    },
    onSuccess: () => {
      feedback.success("답안지를 폐기했습니다.");
      onSaved();
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { detail?: string } }; message?: string };
      feedback.error(err?.response?.data?.detail || err?.message || "폐기 실패");
    },
  });

  // mutate / navigate를 ref로 안정화 → 키보드 effect dep 최소화
  const canSave = !archived && !detailError && !editConflict && Boolean(hasDuplicates || dirty || canConfirmCurrentStudent || answerReviewVersion) &&
    !mut.isPending && !discardMut.isPending && !acceptMut.isPending;
  const acceptCurrent = async () => {
    const ok = await confirm({
      title: "이 답안 채택",
      message: replacementWarning + (dirty ? "수정한 내용을 저장하고 " : "") +
        `이 답안지를 채택할까요? 같은 학생의 다른 답안지 ${siblings.length}장은 채점이 끝났으면 대체하고, 나머지는 폐기합니다.`,
      confirmText: verifyReplacement ? "답안 확인 후 채택" : "채택",
      cancelText: "취소",
      danger: true,
    });
    if (!ok) return;
    if (dirty) mut.mutate({ allowDuplicate: true });
    else acceptMut.mutate();
  };
  const submitRef = useRef<() => void>(() => {});
  submitRef.current = () => {
    if (!canSave) return;
    if (hasDuplicates) void acceptCurrent();
    else mut.mutate({});
  };
  const navigateRef = useRef<(d: 1 | -1) => void>(() => {});
  navigateRef.current = (d) => onNavigate(d);

  // 첫 flagged 문항 focus (마운트 1회)
  useEffect(() => {
    if (!detail) return;
    const firstFlagged = needsMarkReview ? detail.answers.find(isFlagged) : undefined;
    if (firstFlagged) setFocusedQid(firstFlagged.question_id);
  }, [detail?.submission_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 문항 포커스 이동 헬퍼 (n: 다음, p: 이전). flaggedOnly=true면 flagged만 순회.
  const focusRelative = (dir: 1 | -1, flaggedOnly: boolean) => {
    if (!detail) return;
    const rows = detail.answers;
    if (rows.length === 0) return;
    const pool = flaggedOnly ? (needsMarkReview ? rows.filter(isFlagged) : []) : rows;
    if (pool.length === 0) return;
    const curIdx = pool.findIndex((a) => a.question_id === focusedQid);
    const nextIdx =
      curIdx < 0
        ? (dir > 0 ? 0 : pool.length - 1)
        : Math.max(0, Math.min(pool.length - 1, curIdx + dir));
    setFocusedQid(pool[nextIdx].question_id);
  };

  // 키보드: J/K, ⌘S, 1~5, n/p (다음/이전 flagged), Enter (다음 문항)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pickerOpen || e.defaultPrevented || e.isComposing || archived || reviewingLatest || acceptMut.isPending) return;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        submitRef.current?.();
        return;
      }

      // input 안에서 Enter: 서술형 필드 종료 → 다음 문항 이동
      if (isEditable && e.key === "Enter") {
        e.preventDefault();
        (target as HTMLElement).blur?.();
        focusRelative(1, false);
        return;
      }
      if (isEditable) return;
      if (e.key === "Enter" && target?.closest("button, a[href]")) return;

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        navigateRef.current?.(1);
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        navigateRef.current?.(-1);
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        focusRelative(1, true); // 다음 flagged
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        focusRelative(-1, true); // 이전 flagged
      } else if (e.key === "Enter") {
        e.preventDefault();
        focusRelative(1, false);
      } else if (!mut.isPending && focusedQid != null && /^[1-5]$/.test(e.key)) {
        // 1~5 빠른 답안: 현재 포커스된 선택형 문항에 즉시 입력 + 다음 flagged 자동 이동
        const q = detail?.answers.find((a) => a.question_id === focusedQid);
        if (!q) return;
        const isChoice = isChoiceAnswer(q, answers[focusedQid]);
        if (!isChoice) return;
        e.preventDefault();
        changeAnswer(focusedQid, e.key);
        // 바로 다음 flagged 문항 — 없으면 다음 문항
        window.setTimeout(() => focusRelative(1, true), 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // detail/focusedQid는 ref 없이 closure에서 사용 — 변경 시 리바인딩
  }, [archived, detail, answers, focusedQid, mut.isPending, acceptMut.isPending, reviewingLatest, pickerOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (archived) {
    return (
      <div className="orw-edit-pane">
        <div className="orw-edit-pane__header">
          <div className="orw-edit-pane__title">보관된 답안지</div>
          <div className="orw-edit-pane__summary">
            이 답안지는 대체되었거나 폐기되었습니다. 답안지 목록에서 현재 답안지를 열어 주세요.
          </div>
        </div>
        {dirty && <div className="orw-edit-pane__body">
          <p>저장하지 않은 수정</p>
          {pickedStudent && <p>내 학생 지정: {pickedStudent.student_name}</p>}
          <ul>
            {Object.entries(answerEdits).map(([qid, answer]) => (
              <li key={qid}>
                {questionLabel(detail?.answers.find((item) => item.question_id === Number(qid))?.question_no)}: {answer || "빈 답안"}
              </li>
            ))}
          </ul>
        </div>}
      </div>
    );
  }
  if (detailLoading) {
    return (
      <div className="orw-edit-pane">
        <div className="orw-loading">불러오는 중…</div>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="orw-edit-pane">
        <div className="orw-loading">{detailError
          ? "상세 정보를 복구한 뒤 수정할 수 있습니다."
          : "학생을 선택하면 답안 수정 폼이 여기에 표시됩니다."}
          {detailError && <Button intent="secondary" size="sm" onClick={onRetryDetail}>다시 시도</Button>}
        </div>
      </div>
    );
  }

  const reviewRequired = needsMarkReview || canConfirmCurrentStudent;
  const reasons = actionableReviewReasons(reviewRequired, reviewReasons);
  const firstReviewAnswer = detail.answers.find(isFlagged) ?? detail.answers[0];
  const headerName = studentName || (identifierNeeded ? "미식별 학생" : "학생");

  return (
    <div className="orw-edit-pane">
      <div className="orw-edit-pane__header">
        <div className="orw-edit-pane__title">{headerName} · 답안 수정</div>
        <div className="orw-edit-pane__summary">
          {detail.submission_status && (
            <span className="orw-edit-pane__status">상태 <b>{statusLabel(detail.submission_status)}</b></span>
          )}
        </div>
      </div>

      <div className="orw-edit-pane__body">
        {detailError && <div role="alert" className="orw-edit-conflict">
          <p>답안 상세를 새로 불러오지 못했습니다. 입력한 답안은 유지됩니다.</p>
          <Button intent="secondary" size="sm" onClick={onRetryDetail}>다시 시도</Button>
        </div>}
        {reviewRequired && <OmrReviewReasons reasons={reasons}
          hint={answerReviewVersion
            ? "강조된 문항을 원본과 대조하세요. 표시가 같으면 ‘이상 없음’으로 확정하고, 다르면 답안을 수정하세요."
            : undefined}
          onIdentify={identifierNeeded && !reviewingLatest ? () => setPickerOpen(true) : undefined}
          onEdit={firstReviewAnswer ? () => setFocusedQid(firstReviewAnswer.question_id) : undefined} />}
        {canConfirmCurrentStudent && (
          <div className="orw-match-confirm" role="status">
            <div className="orw-match-confirm__eyebrow">학생 확인 필요</div>
            <div className="orw-match-confirm__title">
              원본 답안지가 <b>{headerName}</b> 학생 것이 맞나요?
            </div>
            <div className="orw-match-confirm__desc">
              답안 인식은 끝났습니다. 원본의 이름·식별번호와 학생이 같다면 아래 버튼으로
              확정하세요. 답안을 바꾸지 않아도 점수가 바로 표시됩니다.
            </div>
          </div>
        )}
        {siblings.length > 0 && (
          <div className="orw-duplicate-cluster">
            <div className="orw-duplicate-cluster__title">
              이 학생의 다른 답안지 {siblings.length}장
            </div>
            <div className="orw-duplicate-cluster__desc">
              같은 시험에 같은 학생의 OMR이 여러 장 들어왔어요. 스캔 이미지를 비교한 뒤
              <b> {dirty ? "수정 후 채택" : "이 답안 채택"}</b>을 누르면 본 답안만 채점되고 나머지는 자동 정리됩니다.
            </div>
            <div className="orw-duplicate-cluster__list">
              {siblings.map((sib) => (
                <button
                  key={sib.submission_id}
                  type="button"
                  className="orw-duplicate-card"
                  onClick={() => onSelectSubmission?.(sib.submission_id)}
                  title={`답안지 #${sib.submission_id} 열어보기`}
                >
                  <div className="orw-duplicate-card__thumb">
                    {sib.scan_image_url ? (
                      <img src={sib.scan_image_url} alt={`답안지 #${sib.submission_id}`} loading="lazy" />
                    ) : (
                      <span className="orw-duplicate-card__no-img">이미지 없음</span>
                    )}
                  </div>
                  <div className="orw-duplicate-card__meta">
                    <span className="orw-duplicate-card__status">{statusLabel(sib.status)}</span>
                    <span className="orw-duplicate-card__time">{formatTime(sib.created_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
        {(identifierNeeded || pickedStudent) && (
          <div className="orw-identifier">
            <div className="orw-identifier__title">학생 식별 필요</div>
            <div className="orw-identifier__desc">
              원본의 이름과 식별번호를 확인한 뒤 <b>학생을 검색·선택</b>해 주세요.
              답안 확인이 남아 있으면 학생을 연결한 뒤 이어서 검토합니다.
            </div>
            {pickedStudent ? (
              <div className="orw-identifier__picked">
                <div className="orw-identifier__picked-main">
                  <StudentNameWithLectureChip
                    name={pickedStudent.student_name}
                    lectures={lecturesForCandidate(pickedStudent)}
                    enrollmentId={pickedStudent.enrollment_id}
                    avatarSize={20}
                  />
                  {pickedStudent.already_matched && (
                    <span className="orw-identifier__picked-warn" title="다른 답안지에 이미 매칭된 학생입니다.">
                      중복 경고
                    </span>
                  )}
                </div>
                <div className="orw-identifier__picked-actions">
                  <button
                    type="button"
                    className="orw-identifier__change-btn"
                    onClick={() => setPickerOpen(true)}
                    disabled={reviewingLatest}
                  >
                    변경
                  </button>
                  <button
                    type="button"
                    className="orw-identifier__clear-btn"
                    onClick={() => setPickedStudent(null)}
                    disabled={reviewingLatest}
                    aria-label="선택 해제"
                  >
                    해제
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="orw-identifier__pick-btn"
                onClick={() => setPickerOpen(true)}
                disabled={reviewingLatest}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="7" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                학생 검색·연결
              </button>
            )}
          </div>
        )}

        {identifierNeeded && pickerOpen && !reviewingLatest && (
          <StudentPickerModal
            targetType="exam"
            targetId={examId}
            sessionId={sessionId}
            onClose={() => setPickerOpen(false)}
            onPick={(c) => {
              captureDraftRevision();
              setPickedStudent(c);
              setPickerOpen(false);
            }}
          />
        )}

        <div>
          {detail.answers.length === 0 ? (
            <div className="orw-loading">
              {["submitted", "dispatched", "extracting"].includes(detail.submission_status)
                ? "답안지를 판독하고 있습니다. 판독이 끝나면 문항이 표시됩니다."
                : "문항이 없습니다."}
            </div>
          ) : (
            detail.answers.map((a) => (
              <AnswerRow
                key={a.question_id}
                answer={a}
                label={questionLabel(a.question_no)}
                current={answers[a.question_id] ?? ""}
                flagged={needsMarkReview && isFlagged(a)}
                focused={focusedQid === a.question_id}
                disabled={mut.isPending || acceptMut.isPending || reviewingLatest}
                onFocusRow={() => setFocusedQid(a.question_id)}
                onChange={(v) => changeAnswer(a.question_id, v)}
              />
            ))
          )}
        </div>
      </div>

      <div className="orw-edit-pane__footer">
        {editConflict && <div role="alert" className="orw-edit-conflict">
          <p>다른 변경 사항이 저장되었습니다. 입력한 답안은 유지됩니다.</p>
          <button type="button" className="orw-accept-btn"
            disabled={reviewingLatest}
            onClick={async () => {
              if (!detail) return;
              setReviewingLatest(true);
              try {
                const queryKey = adminResultsQueryKeys.omrReviewDetail(detail.submission_id);
                await qc.cancelQueries({ queryKey, exact: true });
                const latest = await qc.fetchQuery({
                  queryKey,
                  queryFn: () => fetchExamOmrDetail(detail.submission_id, examId),
                  staleTime: 0,
                });
                if (!latest.edit_revision || latest.submission_status === "superseded") {
                  if (latest.edit_revision !== null && latest.submission_status !== "superseded") {
                    throw new Error("Missing OMR edit revision");
                  }
                  onRetired(detail.submission_id);
                  return;
                }
                if (!dirty) {
                  draftRevision.current = undefined;
                  setEditConflict(false);
                  return;
                }
                const comparedAnswers = latest.answers
                  .filter((answer) => answerEdits[answer.question_id] !== undefined)
                  .map((answer) => `${answer.question_no ?? "문항"}번: ${answer.answer || "빈 답안"} → ${answerEdits[answer.question_id] || "빈 답안"}`);
                const approved = await confirm({
                  title: "최신 답안지와 내 수정 확인",
                  message: [
                    latest.enrollment_id !== draftEnrollment.current ? "다른 교사가 학생 연결을 변경했습니다." : "현재 학생 연결을 유지합니다.",
                    pickedStudent ? `내 학생 지정: ${pickedStudent.student_name}` : "",
                    "검토한 수정 사항은 저장 버튼을 누를 때 반영됩니다.",
                  ].filter(Boolean).join("\n"),
                  review: { items: comparedAnswers.map((value) => ({ label: "최신 답안 → 내 수정", value })) },
                  confirmText: "내 수정 유지",
                  cancelText: "계속 검토",
                });
                if (approved) {
                  draftRevision.current = latest.edit_revision;
                  draftEnrollment.current = latest.enrollment_id;
                  setEditConflict(false);
                }
              } catch {
                feedback.error("최신 답안지를 불러오지 못했습니다. 다시 시도해 주세요.");
              } finally {
                setReviewingLatest(false);
              }
            }}
          >최신 답안 확인</button>
        </div>}
        <button
          className="orw-save-btn"
          type="button"
          onClick={() => submitRef.current()}
          disabled={!canSave}
        >
          {hasDuplicates
            ? acceptMut.isPending || mut.isPending ? "처리 중…" : dirty ? "수정 후 채택" : "이 답안 채택"
            : mut.isPending
            ? canConfirmCurrentStudent || answerReviewVersion
              ? "확정 중…"
              : "저장 중…"
            : canConfirmCurrentStudent && !dirty
              ? `${headerName}으로 확정하고 점수 표시`
              : answerReviewVersion
                ? "이상 없음"
                : dirty
                  ? "저장 + 재채점"
                  : "변경 사항 없음"}
        </button>
        <button
          className="orw-discard-btn"
          type="button"
          onClick={() => {
            if (!detail) return;
            confirm({
              title: "답안지 폐기",
              message:
                "이 답안지를 폐기하시겠습니까? 스캔 품질 불량·중복 업로드·채점 대상 아님 등의 이유로 제외할 때 사용합니다. " +
                "상태는 \"실패\"로 전환되며 성적에 반영되지 않습니다.",
              confirmText: "폐기",
              cancelText: "취소",
              danger: true,
            }).then((ok) => {
              if (ok) discardMut.mutate();
            });
          }}
          disabled={detailError || reviewingLatest || discardMut.isPending || mut.isPending || acceptMut.isPending}
          title="스캔 불량·중복 등으로 채점 제외"
        >
          {discardMut.isPending ? "처리 중…" : "답안지 폐기"}
        </button>
      </div>
    </div>
  );
}

function statusLabel(s: string | undefined | null): string {
  const v = String(s || "").toLowerCase();
  if (v === "done") return "완료";
  if (v === "submitted") return "접수";
  if (v === "dispatched") return "판독 대기";
  if (v === "extracting") return "판독 중";
  if (v === "grading") return "채점 중";
  if (v === "needs_identification") return "식별 대기";
  if (v === "answers_ready") return "채점 대기";
  if (v === "failed") return "실패";
  return s || "—";
}

function questionLabel(no: number | null | undefined): string {
  if (typeof no === "number" && no > 0 && no < 1000) return `${no}번`;
  return "번호 미확인";
}

function isChoiceAnswer(a: OmrReviewDetailAnswer, current: string): boolean {
  return (
    requiredChoiceTokens(current).length > 0 ||
    requiredChoiceTokens(a.answer || "").length > 0 ||
    a.omr?.marking != null
  );
}

function isFlagged(a: OmrReviewDetailAnswer): boolean {
  const st = String(a.omr?.status || "").toLowerCase();
  const marking = String(a.omr?.marking || "").toLowerCase();
  if (st === "error") return true;
  if (st === "blank" || (marking === "blank" && (!st || st === "ok")) || a.omr?.expected_multi_answer) return false;
  if (marking === "multi") return true;
  const conf = a.omr?.confidence;
  if (typeof conf === "number" && conf < 0.5) return true;
  if (st && st !== "ok") return true;
  return false;
}

function AnswerRow({
  answer,
  label,
  current,
  flagged,
  focused,
  disabled,
  onChange,
  onFocusRow,
}: {
  answer: OmrReviewDetailAnswer;
  label: string;
  current: string;
  flagged: boolean;
  focused: boolean;
  disabled: boolean;
  onChange: (v: string) => void;
  onFocusRow: () => void;
}) {
  const isChoice = isChoiceAnswer(answer, current);
  const marking = String(answer.omr?.marking || "").toLowerCase();
  const conf = answer.omr?.confidence;
  const rowRef = useRef<HTMLDivElement | null>(null);
  const selectedChoices = requiredChoiceTokens(current);

  // focused 상태로 전환 시 뷰포트 안으로 스크롤
  useEffect(() => {
    if (!focused) return;
    rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focused]);

  return (
    <div
      ref={rowRef}
      className={`orw-q-row ${flagged ? "orw-q-row--flag" : ""} ${focused ? "orw-q-row--focused" : ""}`}
      onClick={onFocusRow}
    >
      <div className="orw-q-row__head">
        <span className="orw-q-row__num">{label}</span>
        <div className="orw-q-row__chips">
          {isChoice && selectedChoices.length === 0 && <span className="orw-chip orw-chip--ok">미응답</span>}
          {selectedChoices.length > 1 && <span className="orw-chip orw-chip--ok">복수 선택</span>}
          {Object.entries(answer.omr?.stroke_marks ?? {}).map(([choice, signal]) => (
            <span className={`orw-chip orw-chip--${signal === "cross" ? "low" : "ok"}`} key={choice}>
              {choice}번 {signal === "cross" ? "X 취소 추정" : "V 표시 추정"}
            </span>
          ))}
          {flagged && (
            <span className="orw-chip orw-chip--low">
              {typeof conf === "number" && conf < 0.5 ? `신뢰도 ${Math.round(conf * 100)}%` : "확인 필요"}
            </span>
          )}
          {typeof conf === "number" && conf >= 0.5 && marking !== "blank" && marking !== "multi" && (
            <span className="orw-chip orw-chip--ok">{Math.round(conf * 100)}%</span>
          )}
        </div>
      </div>

      {isChoice ? (
        <div className="orw-q-row__bubbles">
          {CHOICE_LABELS.map((c) => {
            const selected = selectedChoices.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={selected}
                disabled={disabled}
                className={`orw-bubble ${selected ? "orw-bubble--selected" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onFocusRow();
                  const next = new Set(selectedChoices);
                  if (next.has(c)) next.delete(c);
                  else next.add(c);
                  onChange(formatChoiceAnswer([...next]));
                }}
              >
                {c}
              </button>
            );
          })}
        </div>
      ) : (
        <input
          className="orw-essay-input"
          type="text"
          value={current}
          disabled={disabled}
          onFocus={onFocusRow}
          onChange={(e) => onChange(e.target.value)}
          placeholder="답안 입력"
        />
      )}
    </div>
  );
}
