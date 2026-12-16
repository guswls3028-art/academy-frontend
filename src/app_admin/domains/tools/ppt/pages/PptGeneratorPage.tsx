// PATH: src/app_admin/domains/tools/ppt/pages/PptGeneratorPage.tsx
// PPT 생성기 메인 페이지 — 이미지/PDF 모드 선택 -> 설정 -> 생성/다운로드 (async worker)

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { ChevronLeft, ChevronRight, Download, Files, Settings } from "lucide-react";
import { feedback } from "@/shared/ui/feedback/feedback";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { submitPptJob, submitPdfPptJob, pollPptJob, getPptJobStatus, type PptSettings, type PptGenerateResponse } from "../api/ppt.api";
import { asyncStatusStore } from "@/shared/ui/asyncStatus/asyncStatusStore";
import {
  forgetPptJobReference,
  loadPptJobReferences,
  rememberPptJobReference,
  type PptJobReference,
  type PptRecoveryIssue,
} from "@/shared/ui/asyncStatus/pptJobRecovery";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import useAuth from "@/auth/hooks/useAuth";
import ImageUploadArea from "../components/ImageUploadArea";
import PdfBatchPanel from "../components/PdfBatchPanel";
import { triggerPptDownload } from "../pptDownload";
import PdfUploadArea from "../components/PdfUploadArea";
import ManualPdfCropper from "../components/ManualPdfCropper";
import SortableImageGrid, { type ImageItem } from "../components/SortableImageGrid";
import SlideSettingsPanel from "../components/SlideSettingsPanel";
import { pptBytesText as formatBytes } from "../pptFileSize";
import { renderCropFiles } from "../manualPdfCrop";
import { usePptDraftState, usePptSession, type InputMode, type SortMode } from "../usePptSession";
import styles from "./PptGeneratorPage.module.css";

type RecoveryJob = { reference: PptJobReference; status: "checking" | "pending" | "done" | "error"; message?: string; slideCount?: number; readabilityWarning?: string; retryable?: boolean };

function readabilityWarningText(data: PptGenerateResponse): string {
  const warning = data.readability_warning;
  if (!warning || !Number.isInteger(warning.narrow_slide_count) || warning.narrow_slide_count < 1) return "";
  const slideNumbers = (Array.isArray(warning.slide_numbers) ? warning.slide_numbers : [])
    .filter((number) => Number.isInteger(number) && number > 0).slice(0, 12);
  const slideLabel = slideNumbers.length ? ` (예: ${slideNumbers.join(", ")}번)` : "";
  return `좁게 배치된 슬라이드 ${warning.narrow_slide_count}장${slideLabel}: 다운로드한 PPT에서 글자 크기를 확인해 주세요. 문항 영역을 조정하려면 '직접 자르기'로 다시 만들 수 있습니다.`;
}

function recoveryIssueMessage(issue: PptRecoveryIssue): string {
  if (issue === "scope_changed") return "이전 작업은 현재 계정이나 학원에서 복구할 수 없습니다.";
  if (issue === "expired") return "오래된 작업 기록은 만료되었습니다. 원본 파일을 다시 선택해 주세요.";
  if (issue === "invalid") return "저장된 작업 기록을 확인할 수 없습니다. 원본 파일을 다시 선택해 주세요.";
  if (issue === "storage_unavailable") return "이 브라우저의 작업 기록을 읽을 수 없습니다. 원본 파일을 다시 선택해 주세요.";
  return "";
}

let _idSeq = 0;
function nextImageIdentity() {
  const addedSeq = ++_idSeq;
  return {
    id: `img_${Date.now()}_${addedSeq}`,
    addedSeq,
  };
}

const MAX_IMAGES = 500;
const MAX_TOTAL_IMAGE_BYTES = 1024 * 1024 * 1024;

const sortCollator = new Intl.Collator("ko-KR", {
  numeric: true,
  sensitivity: "base",
});

function sortImageItems(items: ImageItem[], mode: SortMode): ImageItem[] {
  if (mode === "manual") return items;
  const ordered = [...items];
  ordered.sort((a, b) => {
    if (mode === "nameAsc" || mode === "nameDesc") {
      const result = sortCollator.compare(a.file.name, b.file.name);
      return mode === "nameAsc" ? result : -result;
    }
    if (mode === "oldest" || mode === "newest") {
      const result = a.file.lastModified - b.file.lastModified;
      return mode === "oldest" ? result : -result;
    }
    return (a.addedSeq ?? 0) - (b.addedSeq ?? 0);
  });
  return ordered;
}

function buildPreviewFilter(item: ImageItem | undefined, settings: PptSettings): string {
  if (!item) return "";
  return [
    (item.invert ?? settings.invert) ? "invert(1)" : "",
    settings.grayscale ? "grayscale(1)" : "",
    settings.brightness !== 1.0 ? `brightness(${settings.brightness})` : "",
    settings.contrast !== 1.0 ? `contrast(${settings.contrast})` : "",
  ].filter(Boolean).join(" ");
}

export default function PptGeneratorPage() {
  const { user, isLoading: authLoading } = useAuth();
  const tenantScope = getTenantCodeForApiRequest() ?? "";
  const userId = user?.id == null ? "" : String(user.id);
  const [params, setParams] = useSearchParams();
  const [singleMode, setMode] = usePptDraftState("mode");
  const mode = params.get("ppt") === "batch" ? "batch" : singleMode;
  const [images, setImages] = usePptDraftState("images");
  const [pdfFile, setPdfFile] = usePptDraftState("pdfFile");
  const [pdfWorkflow, setPdfWorkflow] = usePptDraftState("pdfWorkflow");
  const [manualRegions, setManualRegions] = usePptDraftState("manualRegions");
  const [settings, setSettings] = usePptDraftState("settings");
  const [sortMode, setSortMode] = usePptDraftState("sortMode");
  const [previewIndex, setPreviewIndex] = usePptDraftState("previewIndex");
  const [progressPct, setProgressPct] = usePptDraftState("progressPct");
  const [progressLabel, setProgressLabel] = usePptDraftState("progressLabel");
  const [isGenerating, setGenerating] = usePptDraftState("generating");
  const session = usePptSession();
  const [recoveryJobs, setRecoveryJobs] = useState<RecoveryJob[]>([]);
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [latestReadabilityWarning, setLatestReadabilityWarning] = useState("");
  const [recoveryNonce, setRecoveryNonce] = usePptDraftState("recoveryNonce");
  const recoveryIdentityRef = useRef("");

  useEffect(() => {
    if (authLoading) return;
    if (!userId || !tenantScope || !session.isCurrent()) {
      setRecoveryJobs([]);
      setRecoveryNotice("");
      setLatestReadabilityWarning("");
      recoveryIdentityRef.current = "";
      return;
    }
    // The submission loop already observes this job. Recover persisted jobs
    // after it settles or on reload instead of starting a second page poller.
    if (isGenerating) return;
    const identity = `${tenantScope}:${userId}`;
    if (recoveryIdentityRef.current !== identity) {
      recoveryIdentityRef.current = identity;
      setRecoveryNotice("");
      setLatestReadabilityWarning("");
    }
    const { references, issue } = loadPptJobReferences(tenantScope, userId);
    // Reading removes unsafe/expired refs; a second effect pass must keep that guidance visible.
    if (issue) setRecoveryNotice(recoveryIssueMessage(issue));
    else if (references.length) setRecoveryNotice("");
    setRecoveryJobs(references.map((reference) => ({ reference, status: "checking" })));
    const controller = new AbortController();
    const timers = new Set<number>();
    let active = true;
    const update = (jobId: string, value: Partial<RecoveryJob>) => {
      if (!active) return;
      setRecoveryJobs((jobs) => jobs.map((job) => job.reference.jobId === jobId ? { ...job, ...value } : job));
    };
    const poll = async (reference: PptJobReference) => {
      if (!active || !session.isCurrent()) return;
      if (getTenantCodeForApiRequest() !== reference.tenantScope) {
        forgetPptJobReference(reference.jobId);
        update(reference.jobId, { status: "error", message: "학원이 변경되어 이 작업을 복구할 수 없습니다.", retryable: false });
        return;
      }
      try {
        const job = await getPptJobStatus(reference.jobId, controller.signal, session.requestConfig());
        if (!active || !session.isCurrent()) return;
        if (job.status === "DONE" && job.result?.download_url && job.result.filename) {
          update(reference.jobId, { status: "done", message: "완료된 PPT를 다시 다운로드할 수 있습니다.", slideCount: job.result.slide_count, readabilityWarning: readabilityWarningText(job.result) });
        } else if (["PENDING", "VALIDATING", "RUNNING", "RETRYING"].includes(job.status)) {
          update(reference.jobId, { status: "pending", message: "PPT를 만드는 중입니다. 이 페이지를 새로고침해도 작업은 이어집니다." });
          const timer = window.setTimeout(() => {
            timers.delete(timer);
            void poll(reference);
          }, 2000);
          timers.add(timer);
        } else {
          forgetPptJobReference(reference.jobId);
          update(reference.jobId, { status: "error", message: "작업을 확인하거나 다운로드할 수 없습니다. 원본 파일을 다시 선택해 주세요.", retryable: false });
        }
      } catch (error) {
        if (!active || !session.isCurrent()) return;
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status === 401 || status === 403 || status === 404 || !isAxiosError(error)) {
          forgetPptJobReference(reference.jobId);
          update(reference.jobId, { status: "error", message: "이 작업에 접근할 수 없습니다. 현재 계정과 학원을 확인해 주세요.", retryable: false });
        } else {
          update(reference.jobId, { status: "error", message: "연결이 끊겨 작업 상태를 확인하지 못했습니다. 다시 확인해 주세요.", retryable: true });
        }
      }
    };
    references.forEach((reference) => { void poll(reference); });
    return () => {
      active = false;
      controller.abort();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [authLoading, tenantScope, userId, recoveryNonce, session, isGenerating]);

  function rememberAcceptedJob(jobId: string, label: string) {
    if (!userId || !tenantScope) {
      if (session.isCurrent()) feedback.warning("계정 정보를 확인할 수 없어 새로고침 후 작업 복구가 제한됩니다.");
      return;
    }
    if (!rememberPptJobReference({ jobId, tenantScope, userId, label, createdAt: Date.now() })) {
      if (session.isCurrent()) feedback.warning("브라우저에 작업 기록을 저장하지 못했습니다. 이 화면을 닫기 전에 PPT를 다운로드해 주세요.");
    }
    if (session.isCurrent()) setRecoveryNonce((value) => value + 1);
  }

  async function handleRecoveredDownload(reference: PptJobReference) {
    if (!session.isCurrent()) return;
    try {
      const job = await getPptJobStatus(reference.jobId, undefined, session.requestConfig());
      if (!session.isCurrent()) return;
      if (job.status !== "DONE" || !job.result?.download_url || !job.result.filename) {
        throw new Error("완료된 PPT를 확인할 수 없습니다.");
      }
      triggerPptDownload(job.result);
    } catch (error) {
      if (!session.isCurrent()) return;
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (status === 401 || status === 403 || status === 404 || !isAxiosError(error)) {
        forgetPptJobReference(reference.jobId);
      }
      setRecoveryJobs((jobs) => jobs.map((job) => job.reference.jobId === reference.jobId
        ? { ...job, status: "error", retryable: status !== 401 && status !== 403 && status !== 404 && isAxiosError(error), message: "다운로드를 확인하지 못했습니다. 계정과 학원을 확인하거나 다시 시도해 주세요." }
        : job));
    }
  }

  // 모드 전환
  const handleModeChange = (newMode: InputMode | "batch") => {
    if (newMode !== "batch") setMode(newMode);
    if (mode === "batch" || newMode === "batch") {
      const updated = new URLSearchParams(params);
      if (newMode === "batch") updated.set("ppt", "batch");
      else updated.delete("ppt");
      setParams(updated, { replace: true });
    }
    setLatestReadabilityWarning("");
  };

  const handlePdfSelect = useCallback((file: File | null) => {
    setPdfFile(file);
    setManualRegions([]);
    setLatestReadabilityWarning("");
  }, [setPdfFile, setManualRegions]);

  // 이미지 추가
  const handleFilesAdd = useCallback((files: File[]) => {
    const newItems: ImageItem[] = files.map((f) => {
      const identity = nextImageIdentity();
      return {
        id: identity.id,
        addedSeq: identity.addedSeq,
        file: f,
        previewUrl: URL.createObjectURL(f),
      };
    });
    setImages((prev) => {
      const currentBytes = prev.reduce((sum, item) => sum + item.file.size, 0);
      let nextBytes = currentBytes;
      const accepted: ImageItem[] = [];
      const rejectedByCount: ImageItem[] = [];
      const rejectedByTotalSize: ImageItem[] = [];

      for (const item of newItems) {
        if (prev.length + accepted.length >= MAX_IMAGES) {
          rejectedByCount.push(item);
          continue;
        }
        if (nextBytes + item.file.size > MAX_TOTAL_IMAGE_BYTES) {
          rejectedByTotalSize.push(item);
          continue;
        }
        accepted.push(item);
        nextBytes += item.file.size;
      }

      if (accepted.length === 0) {
        newItems.forEach((item) => URL.revokeObjectURL(item.previewUrl));
        if (rejectedByCount.length > 0) {
          feedback.warning(`최대 ${MAX_IMAGES}장까지 업로드할 수 있습니다.`);
        }
        if (rejectedByTotalSize.length > 0) {
          feedback.warning(`이미지는 총 ${formatBytes(MAX_TOTAL_IMAGE_BYTES)}까지 업로드할 수 있습니다.`);
        }
        return prev;
      }

      [...rejectedByCount, ...rejectedByTotalSize].forEach((item) => URL.revokeObjectURL(item.previewUrl));
      if (rejectedByCount.length > 0) {
        feedback.warning(`최대 ${MAX_IMAGES}장까지 업로드할 수 있어 ${accepted.length}장만 추가했습니다.`);
      }
      if (rejectedByTotalSize.length > 0) {
        feedback.warning(`총 ${formatBytes(MAX_TOTAL_IMAGE_BYTES)} 한도 때문에 ${accepted.length}장만 추가했습니다.`);
      }
      return sortImageItems([...prev, ...accepted], sortMode);
    });
  }, [sortMode, setImages]);

  // 순서 변경
  const handleReorder = useCallback((newItems: ImageItem[]) => {
    setSortMode("manual");
    setImages(newItems);
  }, [setSortMode, setImages]);

  const handleSortModeChange = useCallback((newMode: SortMode) => {
    setSortMode(newMode);
    setImages((prev) => sortImageItems(prev, newMode));
    setPreviewIndex(0);
  }, [setSortMode, setImages, setPreviewIndex]);

  // 이미지 삭제
  const handleRemove = useCallback((id: string) => {
    setImages((prev) => {
      const item = prev.find((i) => i.id === id);
      if (item) URL.revokeObjectURL(item.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  }, [setImages]);

  // 개별 반전 토글
  const handleToggleInvert = useCallback((id: string) => {
    setImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, invert: !(item.invert ?? settings.invert) } : item)),
    );
  }, [setImages, settings.invert]);

  // 전체 삭제
  const handleClearAll = useCallback(() => {
    images.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    setImages([]);
    setPreviewIndex(0);
  }, [images, setImages, setPreviewIndex]);

  useEffect(() => {
    setPreviewIndex((prev) => {
      if (images.length === 0) return 0;
      return Math.min(prev, images.length - 1);
    });
  }, [images.length, setPreviewIndex]);

  async function runImageJob(files: File[], perSlide: PptSettings["per_slide"], label: string, uploadBase = 0) {
      if (!userId || !tenantScope) throw new Error("계정과 학원을 확인한 뒤 다시 시도해 주세요.");
      const order = files.map((_, idx) => idx);
      setProgressLabel("파일 업로드 중...");

      // Phase 1: Upload and submit job
      const jobResp = await submitPptJob(files, order, { ...settings, per_slide: perSlide }, (pct) => {
        setProgressPct(uploadBase + Math.round(pct * (50 - uploadBase) / 100));
        setProgressLabel(`업로드 중 ${Math.round(pct)}%`);
      }, session.requestConfig());
      if (!session.isCurrent()) throw new Error("PPT 작업의 계정 또는 화면이 변경되었습니다.");
      rememberAcceptedJob(jobResp.job_id, label);

      // Register in workbox for background tracking
      asyncStatusStore.addWorkerJob(
        label,
        jobResp.job_id,
        "ppt_generation",
        undefined,
        { suppressAutoDownload: true },
      );

      // Phase 2: Poll for completion (page-level progress)
      const result = await pollPptJob(
        jobResp.job_id,
        (progress) => {
          if (progress?.percent != null) {
            setProgressPct(50 + Math.round((progress.percent / 100) * 50));
            const stepName = progress.step_name_display || progress.step_name || "";
            setProgressLabel(stepName ? `${stepName} ${Math.round(progress.percent)}%` : `PPT 생성 중 ${Math.round(progress.percent)}%`);
          }
        },
        (status) => {
          // percent가 아직 안 오는 PENDING 단계에서도 라벨 갱신 → stuck처럼 보이는 현상 제거.
          if (status === "PENDING") setProgressLabel("작업 대기 중...");
          else if (status === "RUNNING") setProgressLabel((prev) => prev.startsWith("PPT 생성 중") || prev.includes("%") ? prev : "PPT 생성 시작...");
        },
        session.requestConfig(),
      );

      return result;
  }

  // PPT 생성 mutation — 이미지 모드
  const imageGenerateMutation = useMutation({
    mutationFn: async () => runImageJob(
      images.map((item) => item.file),
      images.map((item) => ({
        invert: item.invert ?? settings.invert,
        grayscale: settings.grayscale,
        auto_enhance: settings.auto_enhance,
        brightness: settings.brightness,
        contrast: settings.contrast,
      })),
      `PPT 생성 (${images.length}장)`,
    ),
    onSuccess: handleGenerateSuccess,
    onError: handleGenerateError,
  });

  const manualGenerateMutation = useMutation({
    mutationFn: async () => {
      if (!pdfFile || !manualRegions.length) throw new Error("먼저 자를 영역을 선택해주세요.");
      setProgressLabel("선택 영역을 이미지로 만드는 중...");
      const files = await renderCropFiles(pdfFile, manualRegions, (done, total) => {
        setProgressPct(Math.round(done / total * 20));
        setProgressLabel(`선택 영역 준비 중 ${done}/${total}`);
      });
      return runImageJob(files, files.map(() => ({
        invert: settings.invert,
        grayscale: settings.grayscale,
        auto_enhance: settings.auto_enhance,
        brightness: settings.brightness,
        contrast: settings.contrast,
      })), `PPT 직접 자르기 (${files.length}장)`, 20);
    },
    onSuccess: handleGenerateSuccess,
    onError: handleGenerateError,
  });

  // PPT 생성 mutation — PDF 모드
  const pdfGenerateMutation = useMutation({
    mutationFn: async () => {
      if (!pdfFile) throw new Error("PDF 파일을 선택해주세요.");
      if (!userId || !tenantScope) throw new Error("계정과 학원을 확인한 뒤 다시 시도해 주세요.");

      setProgressLabel("PDF 업로드 중...");

      // Phase 1: Upload PDF and submit job
      const jobResp = await submitPdfPptJob(pdfFile, settings, (pct) => {
        setProgressPct(Math.round(pct * 0.5));
        setProgressLabel(`업로드 중 ${Math.round(pct)}%`);
      }, session.requestConfig());
      if (!session.isCurrent()) throw new Error("PPT 작업의 계정 또는 화면이 변경되었습니다.");
      rememberAcceptedJob(jobResp.job_id, "PPT 생성 (PDF)");

      // Register in workbox for background tracking
      asyncStatusStore.addWorkerJob(
        `PPT 생성 (PDF)`,
        jobResp.job_id,
        "ppt_generation",
        undefined,
        { suppressAutoDownload: true },
      );

      // Phase 2: Poll for completion (page-level progress)
      const result = await pollPptJob(
        jobResp.job_id,
        (progress) => {
          if (progress?.percent != null) {
            setProgressPct(50 + Math.round((progress.percent / 100) * 50));
            const stepName = progress.step_name_display || progress.step_name || "";
            setProgressLabel(stepName ? `${stepName} ${Math.round(progress.percent)}%` : `PPT 생성 중 ${Math.round(progress.percent)}%`);
          }
        },
        (status) => {
          // percent가 아직 안 오는 PENDING 단계에서도 라벨 갱신 → stuck처럼 보이는 현상 제거.
          if (status === "PENDING") setProgressLabel("작업 대기 중...");
          else if (status === "RUNNING") setProgressLabel((prev) => prev.startsWith("PPT 생성 중") || prev.includes("%") ? prev : "PPT 생성 시작...");
        },
        session.requestConfig(),
      );

      return result;
    },
    onSuccess: handleGenerateSuccess,
    onError: handleGenerateError,
  });

  function handleGenerateSuccess(data: PptGenerateResponse) {
    if (!session.isCurrent()) return;
    setGenerating(false);
    setProgressPct(null);
    setProgressLabel("");
    const readabilityWarning = readabilityWarningText(data);
    setLatestReadabilityWarning(readabilityWarning);
    feedback.success(`PPT 생성 완료 (${data.slide_count}장, ${formatBytes(data.size_bytes)})`);
    if (readabilityWarning) feedback.warning(readabilityWarning);
    if (data.mode === "page") {
      feedback.info("문항을 찾지 못한 쪽은 원본 페이지로 넣었습니다. 결과를 확인하고 필요하면 '직접 자르기'에서 영역을 골라 다시 만드세요.");
    }
    triggerPptDownload(data);
  }

  function handleGenerateError(err: unknown) {
    setGenerating(false);
    setProgressPct(null);
    setProgressLabel("");
    if (!session.isCurrent()) return;
    feedback.error(getApiErrorMessage(err, "PPT 생성에 실패했습니다."));
  }

  const canGenerate = mode === "image" ? images.length > 0 : pdfFile !== null && (pdfWorkflow === "auto" || manualRegions.length > 0);
  const previewItem = images[previewIndex];
  const previewFilter = buildPreviewFilter(previewItem, settings);
  const previewWindow = useMemo(() => {
    if (!images.length) return [];
    const start = Math.max(0, Math.min(previewIndex - 4, images.length - 9));
    return images.slice(start, start + 9).map((item, offset) => ({
      item,
      index: start + offset,
    }));
  }, [images, previewIndex]);

  const handleGenerate = () => {
    if (!canGenerate || isGenerating) return;
    if (!session.isCurrent()) {
      feedback.error("계정이나 학원이 변경되었습니다. 파일을 다시 선택해주세요.");
      return;
    }
    if (!session.claim()) return;
    setLatestReadabilityWarning("");
    if (mode === "image") {
      imageGenerateMutation.mutate();
    } else if (pdfWorkflow === "manual") {
      manualGenerateMutation.mutate();
    } else {
      pdfGenerateMutation.mutate();
    }
  };

  const modeTabs = (
    <div className={styles.modeTabs}>
      <ModeTab
        active={mode === "image"}
        onClick={() => handleModeChange("image")}
        disabled={isGenerating}
        icon={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21 15 16 10 5 21" />
          </svg>
        }
        label="이미지"
      />
      <ModeTab
        active={mode === "pdf"}
        onClick={() => handleModeChange("pdf")}
        disabled={isGenerating}
        icon={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
        }
        label="PDF"
      />
      <ModeTab
        active={mode === "batch"}
        onClick={() => handleModeChange("batch")}
        disabled={isGenerating}
        icon={<Files size={ICON_FOR_BUTTON.sm} aria-hidden />}
        label="PDF 일괄"
      />
    </div>
  );

  if (mode === "batch") return <PdfBatchPanel modeTabs={modeTabs} />;

  return (
    <div className={styles.page}>
      <div className={styles.mainColumn}>
        {modeTabs}
        {/* 이미지 모드 */}
        {mode === "image" && (
          <>
            <ImageUploadArea onFilesAdd={handleFilesAdd} disabled={isGenerating} />

            <SortableImageGrid
              items={images}
              onReorder={handleReorder}
              onRemove={handleRemove}
              onToggleInvert={handleToggleInvert}
              defaultInvert={settings.invert}
              sortMode={sortMode}
              onSortModeChange={handleSortModeChange}
              disabled={isGenerating}
            />

            {images.length > 0 && (
              <div className={styles.clearAllRow}>
                <button
                  type="button"
                  onClick={handleClearAll}
                  disabled={isGenerating}
                  className={styles.clearAllButton}
                >
                  전체 삭제
                </button>
              </div>
            )}
          </>
        )}

        {/* PDF 모드 */}
        {mode === "pdf" && (
          <>
            <PdfUploadArea
              file={pdfFile}
              onFileSelect={handlePdfSelect}
              disabled={isGenerating}
            />
            {pdfFile && (
              <>
                <div className={styles.pdfWorkflowTabs} role="group" aria-label="PDF 분할 방법">
                  <button type="button" aria-pressed={pdfWorkflow === "auto"} onClick={() => setPdfWorkflow("auto")} disabled={isGenerating}>자동 문항 분리</button>
                  <button type="button" aria-pressed={pdfWorkflow === "manual"} onClick={() => setPdfWorkflow("manual")} disabled={isGenerating}>직접 자르기</button>
                </div>
                {pdfWorkflow === "auto" ? (
                  <div className={styles.pdfInfoCard}>
                    <div className={styles.pdfInfoText}>
                      문항을 자동으로 찾아 PPT를 만듭니다. 결과가 빠지거나 잘못 잘렸다면 직접 자르기로 같은 PDF를 다시 만들 수 있습니다. 원본에 그림 대신 ‘삽입 위치’만 있으면 원본 PDF에 그림을 넣은 뒤 다시 생성하세요.
                    </div>
                  </div>
                ) : <ManualPdfCropper file={pdfFile} regions={manualRegions} onChange={setManualRegions} disabled={isGenerating} />}
              </>
            )}
          </>
        )}
      </div>

      {/* 우측: 설정 + 생성 버튼 */}
      <div className={styles.sidebar}>
        <div className={styles.settingsCard}>
          <div className={styles.settingsTitle}>
            <Settings size={ICON_FOR_BUTTON.md} />
            슬라이드 설정
          </div>
          <SlideSettingsPanel
            settings={settings}
            onChange={setSettings}
            disabled={isGenerating}
          />
        </div>

        {/* 미리보기 — 이미지 모드 */}
        {mode === "image" && previewItem && (
          <div className={styles.previewPanel}>
            <div className={styles.previewHeader}>
              <span className={styles.previewTitle}>미리보기</span>
              <span className={styles.previewCount}>{previewIndex + 1} / {images.length}</span>
            </div>
            <div
              className={styles.previewCard}
              data-bg={settings.background}
              data-ratio={settings.aspect_ratio}
            >
              <button
                type="button"
                className={`${styles.previewNav} ${styles.previewNavLeft}`}
                onClick={() => setPreviewIndex((idx) => Math.max(0, idx - 1))}
                disabled={previewIndex === 0}
                title="이전 슬라이드"
              >
                <ChevronLeft size={ICON_FOR_BUTTON.sm} />
              </button>
              <img
                src={previewItem.previewUrl}
                alt={`슬라이드 ${previewIndex + 1} 미리보기`}
                className={styles.previewImage}
                data-fit={settings.fit_mode}
                decoding="async"
                // eslint-disable-next-line no-restricted-syntax
                style={{ filter: previewFilter }}
              />
              <button
                type="button"
                className={`${styles.previewNav} ${styles.previewNavRight}`}
                onClick={() => setPreviewIndex((idx) => Math.min(images.length - 1, idx + 1))}
                disabled={previewIndex >= images.length - 1}
                title="다음 슬라이드"
              >
                <ChevronRight size={ICON_FOR_BUTTON.sm} />
              </button>
              <div className={styles.previewBadge}>
                {previewItem.file.name}
              </div>
            </div>
            <div className={styles.thumbnailStrip}>
              {previewWindow.map(({ item, index }) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.thumbnailButton}
                  data-active={index === previewIndex ? "true" : "false"}
                  onClick={() => setPreviewIndex(index)}
                  title={`${index + 1}. ${item.file.name}`}
                >
                  <img
                    src={item.previewUrl}
                    alt=""
                    className={styles.thumbnailImage}
                    decoding="async"
                    // eslint-disable-next-line no-restricted-syntax
                    style={{ filter: buildPreviewFilter(item, settings) }}
                  />
                  <span className={styles.thumbnailNumber}>{index + 1}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 생성 버튼 */}
        <button
          type="button"
          onClick={handleGenerate}
          disabled={!canGenerate || isGenerating}
          className={styles.generateButton}
        >
          {isGenerating ? (
            <>
              <div className={styles.generateLabel}>
                <Spinner />
                {progressLabel || "PPT 생성 중..."}
              </div>
              {progressPct !== null && (
                <progress
                  className={styles.generateProgress}
                  value={progressPct}
                  max={100}
                  aria-label="PPT 생성 진행률"
                />
              )}
            </>
          ) : (
            <div className={styles.generateLabel}>
              <Download size={ICON_FOR_BUTTON.md} />
              PPT 생성 및 다운로드
            </div>
          )}
        </button>

        {latestReadabilityWarning && <p className={styles.readabilityWarning} role="alert">{latestReadabilityWarning}</p>}

        {(recoveryJobs.length > 0 || recoveryNotice) && (
          <section className={styles.recoveryPanel} aria-label="이전 PPT 작업">
            <h3>이전 PPT 작업</h3>
            {recoveryNotice && <p role="status">{recoveryNotice}</p>}
            {recoveryJobs.map((job) => (
              <div className={styles.recoveryJob} key={job.reference.jobId}>
                <strong>{job.reference.label}</strong>
                <p role="status">{job.message || "작업 상태를 확인하는 중입니다..."}</p>
                {job.readabilityWarning && <p className={styles.readabilityWarning} role="alert">{job.readabilityWarning}</p>}
                {job.status === "done" && (
                  <button type="button" onClick={() => { void handleRecoveredDownload(job.reference); }}>
                    완료된 PPT 다운로드{job.slideCount ? ` (${job.slideCount}장)` : ""}
                  </button>
                )}
                {job.status === "error" && job.retryable && (
                  <button type="button" onClick={() => setRecoveryNonce((value) => value + 1)}>다시 확인</button>
                )}
              </div>
            ))}
          </section>
        )}

        {/* 상태 요약 */}
        {mode === "image" && images.length > 0 && (
          <div className={styles.summary}>
            <div className={styles.summaryTitle}>
              {images.length}장 슬라이드
            </div>
            <div className={styles.summaryMeta}>
              {formatBytes(images.reduce((sum, i) => sum + i.file.size, 0))} · {settings.aspect_ratio} · {settings.background === "black" ? "검정" : settings.background === "white" ? "흰색" : "진회"} 배경
            </div>
          </div>
        )}
        {mode === "pdf" && pdfFile && (
          <div className={styles.summary}>
            <div className={styles.summaryTitle}>
              PDF 변환 모드
            </div>
            <div className={styles.summaryMeta}>
              {formatBytes(pdfFile.size)} · {settings.aspect_ratio} · {settings.background === "black" ? "검정" : settings.background === "white" ? "흰색" : "진회"} 배경
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ModeTab({
  active,
  onClick,
  disabled,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={styles.modeTab}
      data-active={active ? "true" : "false"}
    >
      {icon}
      {label}
    </button>
  );
}

function Spinner() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" className={styles.spinner}>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.3" />
      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
