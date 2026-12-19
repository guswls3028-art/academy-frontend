// PATH: src/app_admin/domains/storage/components/matchup/HitReportEditor.tsx
// 매치업 적중 보고서 편집기 — 강사 1인의 3중 역할 산출물 (정체성 정정 2026-05-03).
//
// 비즈니스: 강사가 본인 수업 자료 중 시험에 적중한 항목을 직접 큐레이션 + 지도 코멘트 작성
//   → 소속 학원에 제출 (KPI) + 본인 누적 (수업 히스토리) + 카페/면담 신뢰자료/홍보물.
// 좌 pane = 학생 제출 학교 시험지 / 우 pane = 강사 본인 수업 자료.
//
// UI SSOT: 미리보기는 PDF 출력과 동일한 양식.
//   다크 헤더(Q번호 + 적중 라벨 + 유사도) + 좌/우 2-pane + 하단 코멘트 band.
//   사용자는 우측 후보 리스트 클릭으로 active 후보를 바꿔가며 비교 미리보기,
//   "+ PDF에 추가" 버튼으로 PDF에 들어갈 후보를 선택.
//
// 인라인 스타일은 PDF pane 색상/사이즈 토큰을 동적으로 매핑(적중분류색·캡션톤)하기 위해
// 의도적으로 사용. CSS 모듈로 옮기면 색상 매핑 함수 + className 조합이 더 복잡해지고
// PDF SSOT(_pane_color_for_class)와 동기화 비용 증가. 따라서 파일 단위 lint 예외.
/* eslint-disable no-restricted-syntax */

import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { X, Save, Send, FileText, Check, Share2, AlertTriangle, EyeOff, Eye } from "lucide-react";
import { ICON, Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useConfirm } from "@/shared/ui/confirm";
import api from "@/shared/api/axios";
import ManualCropModal from "./ManualCropModal";
import styles from "./HitReportEditor.module.css";
import {
  fetchHitReportCandidateBatch,
  fetchHitReportQuickDraft,
  updateHitReport,
  upsertHitReportEntries,
  submitHitReport,
  unsubmitHitReport,
  type HitReportDraftResponse,
  type HitReportSelectedMeta,
} from "../../api/matchup.api";
import { PreviewPane } from "./HitReportEditor.parts/PreviewPane";
import { SelectionPanel } from "./HitReportEditor.parts/SelectionPanel";
import type { CandidateMeta } from "./HitReportEditor.parts/types";
import { publishMatchupShowcase } from "@/landing/api/matchupShowcase";
import { useAuthContext } from "@/auth/context/AuthContext";
import { isTenantAdminRole } from "@/shared/auth/tenantRoles";
import {
  getLocalItem,
  getTenantUserLocalKey,
  removeLocalItem,
} from "@/shared/utils/safeLocalStorage";

type Props = {
  docId: number;
  onClose: () => void;
};

const CANDIDATE_BATCH_SIZE = 16;
const SUBMIT_SKIP_CONFIRM_STORAGE_KEY = "matchup.hitreport.submit.skipConfirm";

type EntryDraft = {
  examProblemId: number;
  selectedProblemIds: number[];
  comment: string;
  order: number;
  // 강사가 매칭 못한/큐레이션 의도 없는 Q를 PDF에서 빼는 토글 (2026-05-05).
  // PDF 본문 + 적중률 분모 모두에서 skip.
  excluded: boolean;
  dirty: boolean;
};

function entriesFromDraft(
  resp: HitReportDraftResponse,
  existing?: Record<number, EntryDraft>,
): Record<number, EntryDraft> {
  const next: Record<number, EntryDraft> = {};
  for (const ep of resp.exam_problems) {
    const cur = existing?.[ep.id];
    if (cur) {
      next[ep.id] = cur;
      continue;
    }
    next[ep.id] = {
      examProblemId: ep.id,
      selectedProblemIds: ep.entry?.selected_problem_ids || [],
      comment: ep.entry?.comment || "",
      order: ep.entry?.order ?? 0,
      excluded: ep.entry?.excluded ?? false,
      dirty: false,
    };
  }
  return next;
}

function selectedMetaById(resp: HitReportDraftResponse): Record<number, HitReportSelectedMeta> {
  const m: Record<number, HitReportSelectedMeta> = {};
  for (const meta of resp.selected_problem_meta) m[meta.id] = meta;
  return m;
}

export default function HitReportEditor({ docId, onClose }: Props) {
  const confirm = useConfirm();
  const { user } = useAuthContext();
  const canPublish = isTenantAdminRole(user?.tenantRole);
  const loadSeqRef = useRef(0);
  const candidateProblemIdsRef = useRef<number[]>([]);
  const [data, setData] = useState<HitReportDraftResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [entries, setEntries] = useState<Record<number, EntryDraft>>({});
  const [reportTitle, setReportTitle] = useState("");
  const [reportSummary, setReportSummary] = useState("");
  const [headerDirty, setHeaderDirty] = useState(false);
  const savingRef = useRef(false);
  const revision = useRef(0);
  const headerRevision = useRef(0);
  const cropRefresh = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 사용자 선택 problem 메타 (자동 후보에 없는 것까지 보강 캐시)
  const [extraMeta, setExtraMeta] = useState<Record<number, HitReportSelectedMeta>>({});
  // 미리보기 active 후보 — 우측 리스트에서 클릭한 항목. 선택과는 분리.
  const [activeCandidateId, setActiveCandidateId] = useState<number | null>(null);
  // 자료가 거의 똑같은데 잘린 게 애매해서 못 쓰는 경우(2026-05-05 강사 보고)
  // 보고서 화면에서 벗어나지 않고 ManualCropModal로 즉시 점프 → 자르기 → 닫으면
  // 후보 새로고침. 흐름 안 끊김.
  const [editSourceDoc, setEditSourceDoc] = useState<{
    id: number;
    title: string;
    initialPage?: number | null;
  } | null>(null);
  // 자동저장 실패 신호 — 1.5s debounce가 실패하면 토스트만으로는 사용자 인지 부족.
  // 상단 인디케이터를 빨간 "저장 실패" 상태로 stuck 시키고 클릭하면 재시도.
  const [autosaveError, setAutosaveError] = useState<boolean>(false);

  // submit 자동 게시 모드 (tenant/user scoped rememberKey) — 사용자가 "다음부터 묻지 않기"
  // 체크 후 확인했으면 dialog skip. 매번 묻기로 되돌리기 1클릭 UX 위해 노출 상태 관리.
  const submitSkipConfirmKey = getTenantUserLocalKey(
    SUBMIT_SKIP_CONFIRM_STORAGE_KEY,
    user?.id,
  );
  const [submitSkipConfirm, setSubmitSkipConfirm] = useState(false);
  useEffect(() => {
    setSubmitSkipConfirm(
      submitSkipConfirmKey ? getLocalItem(submitSkipConfirmKey) === "1" : false,
    );
  }, [submitSkipConfirmKey]);
  const resetSubmitConfirm = useCallback(() => {
    if (submitSkipConfirmKey) removeLocalItem(submitSkipConfirmKey);
    setSubmitSkipConfirm(false);
    feedback.info("다음부터 게시 전에 다시 확인합니다.");
  }, [submitSkipConfirmKey]);

  const applyDraft = useCallback((
    resp: HitReportDraftResponse,
    options: { resetHeader: boolean; preserveEntries: boolean },
  ) => {
    candidateProblemIdsRef.current = resp.exam_problems.map((ep) => ep.id);
    setData(resp);
    if (options.resetHeader) {
      setReportTitle(resp.report.title || "");
      setReportSummary(resp.report.summary || "");
      setHeaderDirty(false);
    }
    setActiveIndex((i) => Math.min(i, Math.max(resp.exam_problems.length - 1, 0)));
    setEntries((prev) => entriesFromDraft(resp, options.preserveEntries ? prev : undefined));
    setExtraMeta(selectedMetaById(resp));
  }, []);

  const mergeCandidateBatch = useCallback((resp: HitReportDraftResponse) => {
    const incomingMeta = selectedMetaById(resp);
    setData((prev) => {
      if (!prev) return resp;
      const byProblemId = new Map(resp.exam_problems.map((ep) => [ep.id, ep]));
      const selectedMeta = new Map(prev.selected_problem_meta.map((m) => [m.id, m]));
      for (const meta of resp.selected_problem_meta) selectedMeta.set(meta.id, meta);

      return {
        ...prev,
        // Candidate searches can finish after submission. They never own the report lock.
        exam_problems: prev.exam_problems.map((ep) => {
          const incoming = byProblemId.get(ep.id);
          if (!incoming) return ep;
          return {
            ...ep,
            image_url: incoming.image_url ?? ep.image_url,
            candidates: incoming.candidates,
            entry: incoming.entry ?? ep.entry,
          };
        }),
        selected_problem_meta: Array.from(selectedMeta.values()),
      };
    });
    setExtraMeta((prev) => ({ ...prev, ...incomingMeta }));
  }, []);

  const refreshCandidates = useCallback(async (
    seq: number = loadSeqRef.current,
    problemIds: number[] = candidateProblemIdsRef.current,
  ) => {
    const ids = Array.from(new Set(problemIds.filter((id) => Number.isFinite(id) && id > 0)));
    if (ids.length === 0) return;
    setCandidateLoading(true);
    setCandidateError(null);
    let failedBatches = 0;
    try {
      for (let i = 0; i < ids.length; i += CANDIDATE_BATCH_SIZE) {
        if (loadSeqRef.current !== seq) return;
        const chunk = ids.slice(i, i + CANDIDATE_BATCH_SIZE);
        try {
          const resp = await fetchHitReportCandidateBatch(docId, chunk);
          if (loadSeqRef.current !== seq) return;
          mergeCandidateBatch(resp);
        } catch (e) {
          failedBatches += 1;
          console.error(e);
        }
      }
      if (failedBatches > 0 && loadSeqRef.current === seq) {
        const msg = `자동 후보 검색 일부 실패 (${failedBatches}개 묶음) — 보고서는 계속 편집할 수 있습니다.`;
        setCandidateError(msg);
        feedback.warning(msg);
      }
    } finally {
      if (loadSeqRef.current === seq) setCandidateLoading(false);
    }
  }, [docId, mergeCandidateBatch]);

  const load = useCallback(async () => {
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    setLoading(true);
    setLoadError(null);
    setCandidateError(null);
    setCandidateLoading(false);
    try {
      const resp = await fetchHitReportQuickDraft(docId);
      if (loadSeqRef.current !== seq) return;
      applyDraft(resp, { resetHeader: true, preserveEntries: false });
      setLoading(false);
      void refreshCandidates(seq, resp.exam_problems.map((ep) => ep.id));
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      console.error(e);
      const msg = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
        || "보고서 기본 화면 로드 실패 — 네트워크 또는 서버 오류.";
      setLoadError(msg);
      feedback.error(msg);
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }, [applyDraft, docId, refreshCandidates]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => {
    loadSeqRef.current += 1;
    clearTimeout(cropRefresh.current);
  }, [docId]);

  // useMemo로 array identity 안정화 — react-hooks/exhaustive-deps 경고 회피.
  const examProblems = useMemo(() => data?.exam_problems || [], [data]);
  const active = examProblems[activeIndex] || null;
  const activeEntry = active ? entries[active.id] : null;
  const reportId = data?.report.id ?? 0;
  const isSubmitted = data?.report.status === "submitted";

  // 후보 메타 + extraMeta로 selected problem 정보 lookup
  const candidateMap = useMemo(() => {
    const m = new Map<number, CandidateMeta>();
    for (const ep of examProblems) for (const c of ep.candidates) m.set(c.id, c);
    for (const v of Object.values(extraMeta)) m.set(v.id, v);
    return m;
  }, [examProblems, extraMeta]);

  // Similarity belongs to an exam/reference pair. Persisted selected metadata
  // and candidates for other exam questions must not replace the active score.
  const previewCandidateMap = useMemo(() => {
    const m = new Map<number, CandidateMeta>();
    for (const v of Object.values(extraMeta)) m.set(v.id, v);
    for (const c of active?.candidates ?? []) m.set(c.id, c);
    return m;
  }, [active, extraMeta]);

  const documentTitle = data?.report.document_title || "";
  const documentCategory = data?.report.document_category || "";

  // active Q 변경 시 → activeCandidateId 자동 설정 (선택된 첫번째 우선, 없으면 첫 후보)
  useEffect(() => {
    if (!active) {
      setActiveCandidateId(null);
      return;
    }
    const sel = activeEntry?.selectedProblemIds ?? [];
    const validCandidateIds = new Set([
      ...sel,
      ...active.candidates.map((c) => c.id),
    ]);
    if (activeCandidateId != null && validCandidateIds.has(activeCandidateId)) {
      return;
    }
    setActiveCandidateId(sel[0] ?? active.candidates[0]?.id ?? null);
  }, [active, activeCandidateId, activeEntry?.selectedProblemIds]);

  // ── 편집 핸들러 ──

  const toggleSelect = useCallback((candidateId: number) => {
    if (isSubmitted || !active) return;
    revision.current += 1;
    setEntries((prev) => {
      const cur = prev[active.id];
      if (!cur) return prev;
      const has = cur.selectedProblemIds.includes(candidateId);
      const next = has
        ? cur.selectedProblemIds.filter((x) => x !== candidateId)
        : [...cur.selectedProblemIds, candidateId];
      return {
        ...prev,
        [active.id]: { ...cur, selectedProblemIds: next, dirty: true },
      };
    });
    // 신규 선택은 active로 끌어올림 (사용자가 방금 고른 자료 즉시 미리보기)
    setActiveCandidateId(candidateId);
  }, [active, isSubmitted]);

  const setComment = useCallback((value: string) => {
    if (isSubmitted || !active) return;
    revision.current += 1;
    setEntries((prev) => {
      const cur = prev[active.id];
      if (!cur) return prev;
      return { ...prev, [active.id]: { ...cur, comment: value, dirty: true } };
    });
  }, [active, isSubmitted]);

  // memo 효과 보존을 위한 stable handler ref. PreviewPane / SelectionPanel 이
  // memo wrap 됨 — inline arrow 면 매번 새 ref 라 memo 가 깨짐.
  const goPrev = useCallback(() => setActiveIndex((i) => Math.max(0, i - 1)), []);
  const goNext = useCallback(
    () => setActiveIndex((i) => Math.min(examProblems.length - 1, i + 1)),
    [examProblems.length],
  );
  const handleEditSource = useCallback(
    (docId: number, docTitle: string, pageIndex?: number | null) => {
      setEditSourceDoc({ id: docId, title: docTitle, initialPage: pageIndex ?? null });
    },
    [],
  );
  // selectedIds fallback `?? []` 가 매번 새 ref → SelectionPanel memo 깨짐.
  // useMemo로 stable ref 유지 (selectedProblemIds 변경 시만 새 array).
  const selectedIdsStable = useMemo(
    () => activeEntry?.selectedProblemIds ?? [],
    [activeEntry?.selectedProblemIds],
  );

  // PDF 제외 토글 — 좌측 Q 리스트의 행 단위 토글.
  // ON이면 PDF 본문에 페이지 안 만들고 적중률 분모에서도 빠짐 (backend SSOT 동기).
  const toggleExcluded = useCallback((examProblemId: number) => {
    if (isSubmitted) return;
    revision.current += 1;
    setEntries((prev) => {
      const cur = prev[examProblemId];
      if (!cur) return prev;
      return {
        ...prev,
        [examProblemId]: { ...cur, excluded: !cur.excluded, dirty: true },
      };
    });
  }, [isSubmitted]);

  // ── 저장 ──

  const dirtyEntries = useMemo(
    () => Object.values(entries).filter((e) => e.dirty),
    [entries],
  );
  const dirtyCount = dirtyEntries.length + (headerDirty ? 1 : 0);
  const activeProblems = examProblems.filter((problem) => !entries[problem.id]?.excluded);
  const review = useMemo(() => {
    const indexes: number[] = [];
    let missing = 0;
    let unresolved = 0;
    examProblems.forEach((problem, index) => {
      const entry = entries[problem.id];
      if (entry?.excluded) return;
      const ids = entry?.selectedProblemIds ?? [];
      if (!ids.length) missing++;
      else if (ids.some((id) => !candidateMap.has(id))) unresolved++;
      else return;
      indexes.push(index);
    });
    return { indexes, missing, unresolved };
  }, [candidateMap, entries, examProblems]);
  const curatedCount = activeProblems.length - review.indexes.length;
  const publishWarning = [
    !activeProblems.length && "모든 문항이 제외되어 있습니다.",
    review.missing > 0 && `수업 자료를 선택하지 않은 문항이 ${review.missing}개 있습니다.`,
    review.unresolved > 0 && `선택한 자료를 불러오지 못한 문항이 ${review.unresolved}개 있습니다. 원본을 확인하세요.`,
  ].filter(Boolean).join(" ");

  // saveAll — silent=true면 성공 토스트 생략 (자동저장에서 사용).
  // 실패는 항상 토스트 (사용자가 데이터 손실 인지해야 함).
  const saveAll = useCallback(async (silent: boolean = false): Promise<boolean> => {
    if (!reportId) return false;
    if (isSubmitted) return false;
    if (savingRef.current) return false;
    savingRef.current = true;
    const sentRevision = revision.current;
    const sentHeader = headerRevision.current;
    setSaving(true);
    try {
      if (headerDirty) {
        await updateHitReport(reportId, {
          title: reportTitle,
          summary: reportSummary,
        });
        if (sentHeader === headerRevision.current) setHeaderDirty(false);
      }
      if (dirtyEntries.length > 0) {
        await upsertHitReportEntries(
          reportId,
          dirtyEntries.map((e) => ({
            exam_problem_id: e.examProblemId,
            selected_problem_ids: e.selectedProblemIds,
            comment: e.comment,
            order: e.order,
            excluded: e.excluded,
          })),
        );
        setEntries((prev) => {
          const next = { ...prev };
          for (const e of dirtyEntries) {
            const cur = next[e.examProblemId];
            if (cur === e) next[e.examProblemId] = { ...cur, dirty: false };
          }
          return next;
        });
      }
      setAutosaveError(false);
      if (sentRevision !== revision.current) {
        if (!silent) feedback.info("저장 중 바뀐 내용이 있어요. 최신 내용까지 저장한 뒤 다시 시도해 주세요.");
        return false;
      }
      if (!silent) feedback.success("보고서 저장 완료");
      return true;
    } catch (e) {
      console.error(e);
      // 자동/수동 모두 빨간 인디케이터로 stuck — 토스트는 휘발이라 인지 못 할 위험.
      // 자동 재시도(5초 후 1회)는 별도 useEffect에서 진행 — saving=false 보장 후 호출.
      setAutosaveError(true);
      feedback.error("저장 실패 — 잠시 후 자동 재시도. 안 되면 상단 '저장 실패' 버튼을 눌러주세요");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [dirtyEntries, headerDirty, isSubmitted, reportId, reportTitle, reportSummary]);

  // A changed draft schedules a new write even if the previous request was still in flight.
  // One delayed retry per failed snapshot. Thereafter only retry on edit or explicit action.
  const retried = useRef<number | null>(null);
  useEffect(() => {
    if (saving || submitting || isSubmitted || !reportId || !dirtyCount) return;
    if (autosaveError && retried.current === revision.current) return;
    const timer = setTimeout(() => {
      retried.current = autosaveError ? revision.current : null;
      void saveAll(true);
    }, autosaveError ? 5000 : 1500);
    return () => clearTimeout(timer);
  }, [autosaveError, dirtyCount, isSubmitted, reportId, saveAll, saving, submitting]);

  // ── 작성 완료 + 홈페이지 공개 스냅샷 게시 ──
  // submit은 편집 잠금만 담당한다. 공개 성공은 PublicMatchupShowcase 응답으로만 판단한다.

  const submit = useCallback(async () => {
    if (!reportId) return;
    if (isSubmitted) {
      feedback.info("이미 작성 완료된 보고서입니다.");
      return;
    }
    const confirmedRevision = revision.current;
    const confirmMsg = dirtyCount > 0
      ? `미저장 ${dirtyCount}건을 자동 저장하고 학원 홈페이지 매치업 게시판에 올립니다. 진행할까요?`
      : "이 보고서를 학원 홈페이지 매치업 게시판에 올리시겠어요?";
    const ok = await confirm(canPublish ? {
      title: "학원 홈페이지에 게시",
      message: publishWarning ? `${publishWarning} ${confirmMsg}` : confirmMsg,
      confirmText: "홈페이지에 게시",
      cancelText: "취소",
      rememberKey: publishWarning ? undefined : submitSkipConfirmKey ?? undefined,
      rememberLabel: publishWarning ? undefined : "다음부터 묻지 않고 바로 게시",
    } : {
      title: "적중 보고서 작성 완료",
      message: [publishWarning, "내용을 저장하고 작성을 마칠까요? 홈페이지에는 게시되지 않습니다."].filter(Boolean).join(" "),
      confirmText: "작성 완료",
      cancelText: "취소",
    });
    if (!ok) return;
    if (confirmedRevision !== revision.current || savingRef.current) {
      feedback.info("최신 내용을 저장한 뒤 다시 확인해 주세요.");
      return;
    }
    // confirm 통과 후 flag state 재동기 — 사용자가 방금 체크했으면 다음부터 인디케이터 노출
    const nowSkip = submitSkipConfirmKey
      ? getLocalItem(submitSkipConfirmKey) === "1"
      : false;
    if (nowSkip !== submitSkipConfirm) setSubmitSkipConfirm(nowSkip);
    setSubmitting(true);
    try {
      if (dirtyCount > 0) {
        const ok2 = await saveAll();
        if (!ok2) {
          setSubmitting(false);
          return;
        }
      }
      const r = await submitHitReport(reportId, { publishToLanding: false });
      setData((prev) => (prev ? { ...prev, report: r } : prev));
      if (!canPublish) {
        feedback.success("보고서 작성을 완료했습니다.");
        return;
      }
      try {
        const card = await publishMatchupShowcase({
          hit_report_id: reportId,
          // 공개 자료 이름은 시험 원문과 엇갈리지 않도록 실제 시험 문서 제목을 우선한다.
          title: documentTitle || reportTitle.trim() || undefined,
        });
        window.dispatchEvent(new CustomEvent("matchup:board-preview:refresh", { detail: { card } }));
        feedback.successWithAction({
          message: "학원 홈페이지 매치업 게시판에 올라왔어요",
          description: "제목과 전체 PDF가 공개 링크에 반영됐습니다.",
          action: {
            label: "홈페이지에서 보기",
            onClick: () => {
              window.location.href = `/landing/matchup-board/${card.id}`;
            },
          },
          duration: 8,
        });
      } catch (publishError) {
        console.error(publishError);
        const detail = (publishError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
        feedback.warning(
          `보고서 작성은 완료됐지만 홈페이지에는 게시되지 않았습니다. 보고서 목록의 '+ 자료실 게시'로 다시 시도해 주세요.${typeof detail === "string" ? ` (${detail})` : ""}`,
        );
      }
    } catch (e) {
      console.error(e);
      feedback.error("보고서 작성을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSubmitting(false);
    }
  }, [
    canPublish,
    confirm,
    dirtyCount,
    documentTitle,
    isSubmitted,
    publishWarning,
    reportId,
    reportTitle,
    saveAll,
    submitSkipConfirm,
    submitSkipConfirmKey,
  ]);

  // 작성 다시 열기. 이미 공개된 스냅샷은 보존하고 자료실 관리에서 별도로 내린다.
  const [unsubmitting, setUnsubmitting] = useState(false);
  const unsubmit = useCallback(async () => {
    if (!reportId || !isSubmitted || unsubmitting) return;
    const ok = await confirm({
      title: "보고서 작성 다시 열기",
      message: "보고서를 다시 편집할 수 있게 엽니다. 이미 홈페이지에 게시된 내용은 그대로 유지됩니다.",
      confirmText: "작성 다시 열기",
      cancelText: "그대로 두기",
    });
    if (!ok) return;
    setUnsubmitting(true);
    try {
      const r = await unsubmitHitReport(reportId);
      setData((prev) => (prev ? { ...prev, report: r } : prev));
      feedback.success("보고서를 다시 편집할 수 있습니다. 기존 홈페이지 게시물은 유지됩니다.");
    } catch (e) {
      console.error(e);
      feedback.error("작성 다시 열기 실패. 잠시 후 다시 시도해 주세요.");
    } finally {
      setUnsubmitting(false);
    }
  }, [reportId, isSubmitted, unsubmitting, confirm]);

  const [pdfDownloading, setPdfDownloading] = useState(false);
  const downloadPdf = useCallback(async () => {
    if (!reportId) return;
    if (pdfDownloading) return;  // 중복 클릭 방지
    if (dirtyCount > 0) {
      const ok = await saveAll();
      if (!ok) return;
    }
    setPdfDownloading(true);
    try {
      const resp = await api.get(`/matchup/hit-reports/${reportId}/curated.pdf`, {
        responseType: "blob",
        timeout: 5 * 60_000,
      });
      const blob = new Blob([resp.data], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${reportTitle || documentTitle || "matchup"}-큐레이션보고서.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      feedback.success("PDF 다운로드 완료");
    } catch (e) {
      console.error(e);
      const status = (e as { response?: { status?: number } })?.response?.status;
      // 504 / timeout — 후보 수가 많으면 PDF 생성에 5분+ 소요. 사용자가 다음 행동을
      // 즉시 알 수 있도록 구체 가이드.
      const totalSelected = Object.values(entries).reduce(
        (n, e) => n + (e.selectedProblemIds?.length ?? 0),
        0,
      );
      const tooMany = totalSelected >= 30;
      const errMsg = status === 504
        ? tooMany
          ? `PDF 생성에 시간이 너무 오래 걸려 중단됐습니다 (담은 자료 ${totalSelected}개). 일부 자료의 별표를 빼서 30개 이하로 줄인 뒤 다시 시도해 주세요.`
          : "PDF 생성에 시간이 너무 오래 걸려 중단됐습니다. 잠시 후 다시 시도해 주세요. 같은 문제가 반복되면 담은 자료 수를 줄여보세요."
        : "PDF 생성 실패. 잠시 후 다시 시도해 주세요.";
      feedback.error(errMsg);
    } finally {
      setPdfDownloading(false);
    }
  }, [dirtyCount, documentTitle, reportId, reportTitle, saveAll, pdfDownloading, entries]);

  // 카페·블로그 공유용 ZIP — 페이지별 PNG + summary.md.
  // 강사가 본인 명의로 카페에 글 쓸 때 paste·업로드 가능.
  const [zipDownloading, setZipDownloading] = useState(false);
  const downloadShareZip = useCallback(async () => {
    if (!reportId) return;
    if (zipDownloading) return;
    if (dirtyCount > 0) {
      const ok = await saveAll();
      if (!ok) return;
    }
    setZipDownloading(true);
    try {
      const resp = await api.get(`/matchup/hit-reports/${reportId}/share.zip`, {
        responseType: "blob",
        timeout: 5 * 60_000,
      });
      const blob = new Blob([resp.data], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${reportTitle || documentTitle || "matchup"}-카페공유.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      feedback.success("카페·블로그용 이미지 묶음 다운로드 완료 (페이지 이미지 + 요약 텍스트)");
    } catch (e) {
      console.error(e);
      const status = (e as { response?: { status?: number } })?.response?.status;
      const errMsg = status === 504
        ? "이미지 묶음 생성에 시간이 너무 오래 걸려 중단됐습니다. 담은 자료 수를 줄이거나 잠시 후 다시 시도해 주세요."
        : "이미지 묶음 생성 실패. 잠시 후 다시 시도해 주세요.";
      feedback.error(errMsg);
    } finally {
      setZipDownloading(false);
    }
  }, [dirtyCount, documentTitle, reportId, reportTitle, saveAll, zipDownloading]);

  const closeWithDirtyGuard = useCallback(async () => {
    if (dirtyCount > 0) {
      const ok = await confirm({
        title: "보고서 닫기",
        message: `미저장 ${dirtyCount}건이 있습니다. 닫으시겠습니까?`,
        confirmText: "닫기",
        cancelText: "계속 작성",
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  }, [confirm, dirtyCount, onClose]);

  // 브라우저 새로고침/탭 닫기 가드 — 박철T 우려("작업 중 튕기진 않지?") 대응.
  // 1.5s 자동저장이 있어도 dirty 직후 새로고침 누르면 휘발. 표준 prompt로 차단.
  useEffect(() => {
    if (isSubmitted) return;
    const blocking = dirtyCount > 0 || saving || autosaveError;
    if (!blocking) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Chrome ignores returnValue text but requires assignment for prompt.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirtyCount, saving, autosaveError, isSubmitted]);

  // 키보드 네비
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") setActiveIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight") setActiveIndex((i) => Math.min(examProblems.length - 1, i + 1));
      else if (e.key === "Escape") {
        void closeWithDirtyGuard();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [examProblems.length, closeWithDirtyGuard]);

  return (
    <>
    <div
      role="dialog"
      aria-modal="true"
      aria-label="적중 보고서 작성"
      style={{
        position: "fixed", inset: 0,
        background: "rgba(15, 23, 42, 0.55)",
        zIndex: 1100,
        display: "flex", alignItems: "stretch", justifyContent: "center",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          void closeWithDirtyGuard();
        }
      }}
    >
      <div
        className={styles.panel}
        style={{
          width: "min(1500px, 97vw)",
          height: "min(95vh, 1040px)",
          margin: "auto 0",
          background: "var(--color-bg-canvas)",
          borderRadius: 8,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          boxShadow: "0 24px 48px rgba(15,23,42,0.32)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className={styles.header}>
          <FileText size={ICON.md} color="var(--color-status-success)" />
          <div className={styles.identity}>
            <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
              {documentCategory || "미분류"}
              {data?.report.author_name && (
                <>
                  {"  ·  "}
                  <span style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>
                    {data.report.author_name} 강사
                  </span>
                </>
              )}
              {"  ·  "}매치업 적중 보고서
              {isSubmitted && (
                <span
                  data-testid="matchup-hit-report-submitted-badge"
                  style={{
                    marginLeft: 8, padding: "3px 10px", borderRadius: 999,
                    background: "var(--color-success-solid)",
                    color: "var(--color-semantic-contrast)", fontSize: 11, fontWeight: 700,
                    display: "inline-flex", alignItems: "center", gap: 4,
                  }}
                  title="보고서 작성 완료 상태. 다시 편집하려면 우측 '작성 다시 열기' 버튼을 누르세요."
                >
                  작성 완료
                </span>
              )}
            </div>
            <input
              value={reportTitle}
              placeholder={documentTitle || "보고서 제목"}
              onChange={(e) => { setReportTitle(e.target.value); headerRevision.current = ++revision.current; setHeaderDirty(true); }}
              disabled={isSubmitted || submitting}
              style={{
                fontSize: 16, fontWeight: 700,
                border: "none", background: "transparent",
                color: "var(--color-text-primary)", outline: "none", padding: 0,
                width: "100%",
              }}
            />
          </div>

          <div className={styles.actions}>
            {!loading && candidateLoading && (
              <span
                data-testid="matchup-hit-report-candidate-loading"
                title="유사 자료 후보는 뒤에서 검색 중입니다. 기존 선택과 코멘트는 바로 편집할 수 있습니다."
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  fontSize: 11, fontWeight: 700,
                  padding: "3px 9px", borderRadius: 999,
                  background: "var(--color-info-bg)",
                  color: "var(--color-info-text)",
                  border: "1px solid color-mix(in srgb, var(--color-brand-primary) 28%, transparent)",
                }}
              >
                후보 검색 중…
              </span>
            )}
            {!loading && candidateError && !candidateLoading && (
              <button
                type="button"
                data-testid="matchup-hit-report-candidate-retry"
                onClick={() => void refreshCandidates()}
                title={candidateError}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 5,
                  fontSize: 11, fontWeight: 700,
                  padding: "3px 9px", borderRadius: 999,
                  background: "var(--color-warning-bg)",
                  color: "var(--color-warning-text)",
                  border: "1px solid color-mix(in srgb, var(--color-status-warning) 35%, transparent)",
                  cursor: "pointer",
                }}
              >
                <AlertTriangle size={ICON.xs} />
                후보 검색 재시도
              </button>
            )}
            {/* 4-state 자동저장 인디케이터 —
                저장 중(파란) / 저장 실패(빨강·클릭 재시도) / 변경됨(주황) / 저장됨(회색 ✓) */}
            <button
              type="button"
              data-testid="matchup-hit-report-save-state"
              onClick={() => { if (autosaveError) { retried.current = null; void saveAll(); } }}
              disabled={!autosaveError || saving || submitting}
              title={autosaveError ? "클릭해서 다시 저장" : undefined}
              style={{
                display: "inline-flex", alignItems: "center", gap: 5,
                fontSize: 11, fontWeight: 600,
                padding: "3px 9px", borderRadius: 999,
                cursor: autosaveError ? "pointer" : "default",
                opacity: 1,
                background: saving
                  ? "var(--color-info-bg)"
                  : autosaveError
                    ? "var(--color-error-bg)"
                    : dirtyCount > 0
                      ? "var(--color-warning-bg)"
                      : "var(--color-bg-surface-soft)",
                color: saving
                  ? "var(--color-info-text)"
                  : autosaveError
                    ? "var(--color-error-text)"
                    : dirtyCount > 0
                      ? "var(--color-warning-text)"
                      : "var(--color-text-muted)",
                border: "1px solid",
                borderColor: saving
                  ? "color-mix(in srgb, var(--color-brand-primary) 30%, transparent)"
                  : autosaveError
                    ? "color-mix(in srgb, var(--color-status-error, #dc2626) 35%, transparent)"
                    : dirtyCount > 0
                      ? "color-mix(in srgb, var(--color-status-warning) 30%, transparent)"
                      : "var(--color-border-divider)",
              }}
            >
              {autosaveError && <AlertTriangle size={ICON.xs} />}
              {saving
                ? "저장 중…"
                : autosaveError
                  ? "저장 실패 — 클릭해서 다시 저장"
                  : dirtyCount > 0
                    ? `변경됨 (${dirtyCount}건, 곧 자동 저장)`
                    : "저장됨 ✓"}
            </button>
            <Button
              size="sm"
              intent="ghost"
              onClick={() => void saveAll()}
              disabled={saving || submitting || isSubmitted || dirtyCount === 0}
              leftIcon={<Save size={ICON.sm} />}
            >
              지금 저장
            </Button>
            <Button
              size="sm"
              intent="ghost"
              onClick={() => void downloadPdf()}
              disabled={saving || pdfDownloading}
              leftIcon={<FileText size={ICON.sm} />}
            >
              {pdfDownloading ? "PDF 생성 중…" : "PDF 다운로드"}
            </Button>
            <Button
              size="sm" intent="ghost"
              onClick={() => void downloadShareZip()}
              disabled={saving || zipDownloading}
              title="페이지별 이미지 + 요약 텍스트 — 학원 카페·블로그에 그대로 붙여넣기 / 업로드"
              leftIcon={<Share2 size={ICON.sm} />}
            >
              {zipDownloading ? "압축 중…" : "카페·블로그용 이미지 묶음"}
            </Button>
            {canPublish && !isSubmitted && submitSkipConfirm && !publishWarning && (
              <span
                data-testid="matchup-hit-report-skip-confirm-indicator"
                title="다음 게시부터 확인창을 띄우지 않습니다."
                style={{
                  fontSize: 10,
                  color: "var(--color-text-muted)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  marginRight: 2,
                }}
              >
                ✓ 자동 게시
                <button
                  type="button"
                  onClick={resetSubmitConfirm}
                  title="다음 게시부터 다시 확인창을 띄웁니다"
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "var(--color-brand-primary, #2563eb)",
                    fontSize: 10,
                    fontWeight: 700,
                    padding: 0,
                    cursor: "pointer",
                    textDecoration: "underline",
                  }}
                >
                  매번 묻기
                </button>
              </span>
            )}
            {!isSubmitted && (
              <Button
                size="sm"
                intent={canPublish && publishWarning ? "secondary" : "primary"}
                onClick={() => void submit()}
                disabled={submitting || saving}
                data-testid={canPublish ? "matchup-hit-report-publish-btn" : "matchup-hit-report-submit-btn"}
                title={canPublish ? "이 보고서를 학원 홈페이지 매치업 게시판에 올립니다" : "공개하지 않고 보고서 작성을 마칩니다"}
                leftIcon={<Send size={ICON.sm} />}
              >
                {canPublish
                  ? (submitting ? "게시 중…" : publishWarning ? "게시 전 확인" : "홈페이지에 게시")
                  : (submitting ? "저장 중…" : "작성 완료")}
              </Button>
            )}
            {isSubmitted && (
              <Button
                size="sm"
                intent="ghost"
                onClick={() => void unsubmit()}
                disabled={unsubmitting}
                data-testid="matchup-hit-report-unsubmit-btn"
                title="공개 스냅샷은 유지하고 원본 보고서를 다시 편집합니다"
                leftIcon={<Send size={ICON.sm} />}
              >
                {unsubmitting ? "여는 중…" : "작성 다시 열기"}
              </Button>
            )}
            <button
              onClick={() => void closeWithDirtyGuard()}
              aria-label="닫기"
              className={styles.close}
              style={{
                marginLeft: 4, padding: 6, border: "none", background: "transparent",
                cursor: "pointer", color: "var(--color-text-secondary)",
              }}
            >
              <X size={ICON.md} />
            </button>
          </div>
        </div>

        {loading ? (
          <div style={{
            flex: 1, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", gap: 12,
            color: "var(--color-text-secondary)",
          }}>
            <div style={{
              width: 28, height: 28,
              border: "3px solid var(--color-border-divider)",
              borderTopColor: "var(--color-brand-primary)",
              borderRadius: "50%",
              animation: "spin 0.8s linear infinite",
            }} />
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              시험지 문항별 학원 자료를 검색하고 있습니다
            </div>
            <div style={{ fontSize: 11, color: "var(--color-text-muted)", maxWidth: 360, textAlign: "center", lineHeight: 1.5 }}>
              문항 수에 따라 10~30초 소요 (자동 매칭 후보 최대 15건/문항).
              검색 결과는 보고서 작성 후 자동 저장됩니다.
            </div>
            <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          </div>
        ) : loadError ? (
          <div style={{
            flex: 1, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", gap: 12,
            color: "var(--color-text-secondary)", padding: 24,
          }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--color-status-error, #dc2626)" }}>
              {loadError}
            </div>
            <Button size="sm" intent="primary" onClick={() => void load()}>
              다시 시도
            </Button>
          </div>
        ) : examProblems.length === 0 ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--color-text-muted)" }}>
            시험지에 등록된 문항이 없습니다.
          </div>
        ) : (
          <div className={styles.body}>
            {/* 좌: 문항 사이드 — 번호+썸네일 리스트 */}
            <div className={styles.questionRail}>
              <div className={styles.questionSummary} style={{ padding: "10px 12px", borderBottom: "1px solid var(--color-border-divider)" }}>
                <div style={{ fontSize: 11, color: "var(--color-text-muted)", fontWeight: 600 }}>
                  문항 ({examProblems.length})
                </div>
                {/* 진행률 bar — excluded 토글된 Q는 분모/분자 모두에서 제외 (PDF SSOT 동기). */}
                {examProblems.length > 0 && (() => {
                  const excludedCount = examProblems.length - activeProblems.length;
                  const denom = activeProblems.length || 1;  // 0 나눗셈 방지
                  const progress = activeProblems.length === 0 ? 0 : (curatedCount / denom) * 100;
                  const progressColor =
                    progress >= 80 ? "var(--color-status-success)" :
                    progress >= 40 ? "var(--color-brand-primary)" :
                    "var(--color-text-muted)";
                  return (
                    <div style={{ marginTop: 6 }}>
                      <div style={{ fontSize: 10, color: progressColor, fontWeight: 700, marginBottom: 3 }}>
                        {curatedCount} / {activeProblems.length} 큐레이션 ({progress.toFixed(0)}%)
                        {excludedCount > 0 && (
                          <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}>
                            {"  ·  PDF 제외 "}{excludedCount}
                          </span>
                        )}
                      </div>
                      <div style={{
                        width: "100%", height: 4, borderRadius: 2,
                        background: "var(--color-bg-canvas)", overflow: "hidden",
                      }}>
                        <div style={{
                          width: `${progress}%`, height: "100%",
                          background: progressColor, transition: "width 0.2s",
                        }} />
                      </div>
                    </div>
                  );
                })()}
                {review.indexes.length > 0 && (
                  <button type="button" className={styles.reviewNext}
                    title="자료를 선택하지 않았거나 선택한 자료를 불러올 수 없는 문항으로 이동합니다."
                    onClick={() => setActiveIndex((prev) =>
                      review.indexes.find((index) => index > prev) ?? review.indexes[0])}>
                    자료 확인 {review.indexes.length}문항 · 이동
                  </button>
                )}
              </div>
              {examProblems.map((ep, i) => {
                const ent = entries[ep.id];
                const ids = ent?.selectedProblemIds ?? [];
                // dangling = candidateMap 에 없는 pid (원본 자료 삭제됨 / hit-report
                // 생성 시점엔 있었으나 그 후 retry/replace 로 사라진 problem). 카운트는
                // 살아있는 것만 세서 사용자가 정확한 자료 수 인지하도록.
                const danglingCount = ids.filter((pid) => !candidateMap.has(pid)).length;
                const cnt = ids.length - danglingCount;
                const hasComment = !!(ent?.comment.trim());
                const isActive = i === activeIndex;
                const isExcluded = !!ent?.excluded;
                return (
                  <div
                    key={ep.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isActive}
                    onClick={() => setActiveIndex(i)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setActiveIndex(i);
                      }
                    }}
                    style={{
                      display: "flex", alignItems: "center", gap: 8,
                      width: "100%", padding: "8px 12px",
                      background: isActive ? "var(--color-bg-active)" : "transparent",
                      borderLeft: isActive
                        ? "3px solid var(--color-brand-primary)"
                        : "3px solid transparent",
                      cursor: "pointer", textAlign: "left",
                      color: "var(--color-text-primary)",
                      opacity: isExcluded ? 0.5 : 1,
                    }}
                  >
                    <span style={{
                      minWidth: 28, fontSize: 12, fontWeight: 700,
                      color: isActive ? "var(--color-brand-primary)" : "var(--color-text-secondary)",
                      textDecoration: isExcluded ? "line-through" : "none",
                    }}>
                      Q{ep.number}
                    </span>
                    {isExcluded ? (
                      <span style={{ fontSize: 10, fontWeight: 700, color: "var(--color-text-muted)" }}>
                        PDF 제외
                      </span>
                    ) : (
                      <span style={{ fontSize: 10, color: cnt > 0 ? "var(--color-status-success)" : "var(--color-text-muted)" }}>
                        {cnt > 0 ? `자료 ${cnt}` : "선택 없음"}
                      </span>
                    )}
                    {danglingCount > 0 && !isExcluded && (
                      <span
                        title={`원본이 삭제된 자료 ${danglingCount}개 — 우측 후보 목록에서 정정해 주세요`}
                        style={{
                          fontSize: 10, fontWeight: 700,
                          padding: "1px 5px", borderRadius: 999,
                          background: "color-mix(in srgb, var(--color-status-error, #dc2626) 12%, transparent)",
                          color: "var(--color-status-error, #dc2626)",
                          border: "1px solid color-mix(in srgb, var(--color-status-error, #dc2626) 30%, transparent)",
                        }}
                      >
                        ⚠ {danglingCount}
                      </span>
                    )}
                    {hasComment && !isExcluded && (
                      <Check size={ICON.xs} color="var(--color-status-success)" />
                    )}
                    {ent?.dirty && (
                      <span style={{ marginLeft: 4, width: 6, height: 6, borderRadius: "50%", background: "var(--color-status-warning)", flexShrink: 0 }} />
                    )}
                    {/* PDF 제외 토글 — 자료 매칭 못한 Q를 결과물에서 빼는 강사 의사 */}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); toggleExcluded(ep.id); }}
                      disabled={isSubmitted || submitting}
                      aria-label={isExcluded ? "PDF에 다시 포함" : "PDF에서 제외"}
                      title={isSubmitted
                        ? "보고서 작성 완료 — 잠긴 상태입니다"
                        : (isExcluded ? "PDF에 다시 포함" : "이 Q는 매칭 못함 — PDF에서 제외")}
                      style={{
                        marginLeft: "auto", padding: 3,
                        border: "none", background: "transparent",
                        color: isExcluded ? "var(--color-status-error, #dc2626)" : "var(--color-text-muted)",
                        cursor: isSubmitted ? "not-allowed" : "pointer",
                        opacity: isSubmitted ? 0.4 : 1,
                        display: "inline-flex", alignItems: "center",
                        flexShrink: 0,
                      }}
                    >
                      {isExcluded ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* 중: 2-pane 미리보기 (PDF 양식과 동일) + 코멘트 */}
            <div className={styles.preview}>
              <PreviewPane
                active={active}
                activeIndex={activeIndex}
                examProblemsCount={examProblems.length}
                documentTitle={documentTitle}
                activeCandidateId={activeCandidateId}
                selectedIds={selectedIdsStable}
                candidateMap={previewCandidateMap}
                comment={activeEntry?.comment ?? ""}
                onComment={setComment}
                disabled={isSubmitted || submitting}
                onPrev={goPrev}
                onNext={goNext}
              />
            </div>

            {/* 우: 강사 본인 수업자료 후보 리스트 — 행 클릭 = 미리보기 active / "+PDF에 추가" 버튼 = 선택 토글 */}
            <div className={styles.candidates}>
              <SelectionPanel
                active={active}
                activeCandidateId={activeCandidateId}
                selectedIds={selectedIdsStable}
                candidateMap={candidateMap}
                candidatesLoading={candidateLoading}
                candidateError={candidateError}
                onToggle={toggleSelect}
                onSetActive={setActiveCandidateId}
                onEditSource={handleEditSource}
                disabled={isSubmitted || submitting}
              />
            </div>
          </div>
        )}

        {/* 하단 요약 입력 */}
        <div style={{
          padding: "10px 18px", borderTop: "1px solid var(--color-border-divider)",
          background: "var(--color-bg-surface)", flexShrink: 0,
          display: "flex", gap: 12, alignItems: "stretch",
        }}>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "var(--color-text-muted)", fontWeight: 600 }}>
              보고서 요약 (선택) — PDF 표지에 노출
            </label>
            <textarea
              value={reportSummary}
              onChange={(e) => { setReportSummary(e.target.value); headerRevision.current = ++revision.current; setHeaderDirty(true); }}
              disabled={isSubmitted || submitting}
              placeholder="예: 1학기 중간고사 대비 반영률 종합 분석"
              rows={2}
              style={{
                fontSize: 12, padding: 6,
                border: "1px solid var(--color-border-divider)",
                borderRadius: 4, resize: "vertical",
                background: "var(--color-bg-canvas)",
                color: "var(--color-text-primary)", outline: "none",
              }}
            />
          </div>
        </div>
      </div>
    </div>
    {editSourceDoc && (
      <ManualCropModal
        document={editSourceDoc}
        initialPage={editSourceDoc.initialPage ?? undefined}
        onClose={() => {
          setEditSourceDoc(null);
          // Cropping changes the reference candidates, never the teacher's report draft.
          // Ignore older candidate responses and cancel the delayed refresh on exit.
          clearTimeout(cropRefresh.current);
          void refreshCandidates(++loadSeqRef.current);
          feedback.info("새로 자른 자료를 매칭하고 있어요. 약 30초 후 후보를 다시 확인합니다.");
          cropRefresh.current = setTimeout(() => {
            void refreshCandidates(++loadSeqRef.current);
          }, 30_000);
        }}
      />
    )}
    </>
  );
}
