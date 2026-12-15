import { useEffect, useRef, useState } from "react";
import { useTeacherTaskScope, type TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { useNavigate } from "react-router";
import { Badge, ICON } from "@/shared/ui/ds";
import { cx } from "@/shared/utils/cx";
import { BackButton } from "@teacher/shared/ui/Card";
import {
  AlertCircle,
  Camera,
  CheckCircle,
  ImagePlus,
  Info,
  Shield,
} from "@teacher/shared/ui/Icons";
import {
  createProblemSolverJob,
  fetchProblemSolverJob,
  type ProblemSolverResult,
  type ProblemSolverStatus,
} from "../api/problemSolver.api";
import styles from "./ProblemSolverPage.module.css";

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const POLL_INTERVAL_MS = 1_400;
const POLL_RETRY_INTERVAL_MS = 4_000;
const POLL_WINDOW_MS = 5 * 60_000;
const TERMINAL_STATUSES = new Set<ProblemSolverStatus>([
  "DONE",
  "FAILED",
  "REJECTED_BAD_INPUT",
  "FALLBACK_TO_GPU",
  "REVIEW_REQUIRED",
]);

const CONFIDENCE_LABELS: Record<ProblemSolverResult["confidence"], string> = {
  high: "높음",
  medium: "보통",
  low: "낮음",
};

function errorMessage(error: unknown): string {
  if (
    typeof error === "object"
    && error !== null
    && "response" in error
  ) {
    const response = (error as { response?: { data?: { detail?: string } } }).response;
    if (response?.data?.detail) return response.data.detail;
  }
  return "풀이 작업을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

export default function ProblemSolverPage() {
  const scope = useTeacherTaskScope("solver");
  return scope ? <Solver key={scope.key} scope={scope} /> : <p role="status">로그인 정보를 확인하고 있습니다.</p>;
}

function Solver({ scope }: { scope: TeacherTaskScope }) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [subject, setSubject] = useState("");
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [jobId, setJobId] = useState(scope.read);
  const [paused, setPaused] = useState(false);
  const [canRestore, setCanRestore] = useState(true);
  const [jobStatus, setJobStatus] = useState<ProblemSolverStatus | null>(jobId ? "PENDING" : null);
  const [result, setResult] = useState<ProblemSolverResult | null>(null);
  const [error, setError] = useState("");

  const isWorking = submitting || (
    jobStatus !== null && !TERMINAL_STATUSES.has(jobStatus)
  );

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(imageFile);
    setPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageFile]);

  useEffect(() => {
    if (!jobId || paused) return;
    const deadline = Date.now() + POLL_WINDOW_MS;
    let failures = 0;
    let cancelled = false;
    let timerId: number | undefined;

    const poll = async () => {
      try {
        const job = await fetchProblemSolverJob(jobId, scope.config);
        if (cancelled || !scope.current()) return;
        if (job.job_id !== jobId) throw new Error("다른 작업의 응답입니다.");
        failures = 0;
        setError("");
        setJobStatus(job.status);
        if (job.status === "DONE" && job.result?.answer?.trim() && job.result.explanation?.trim()) {
          setResult(job.result);
          return;
        }
        if (TERMINAL_STATUSES.has(job.status)) {
          scope.forget();
          setError(job.error || "풀이 초안을 만들지 못했습니다. 다시 시도해 주세요.");
          return;
        }
        if (Date.now() >= deadline) {
          setPaused(true);
          setError("풀이가 아직 끝나지 않았습니다. 기존 작업을 다시 확인하거나 다른 문제를 시작할 수 있습니다.");
          return;
        }
        timerId = window.setTimeout(poll, POLL_INTERVAL_MS);
      } catch (failure) {
        if (cancelled || !scope.current()) return;
        const status = (failure as { response?: { status?: number } })?.response?.status;
        if (status === 401 || status === 403 || status === 404 || status === 410) {
          scope.forget();
          setJobId("");
          setJobStatus(null);
          setError("이 계정에서 풀이 결과를 찾을 수 없습니다. 로그인과 문제 사진을 확인해 주세요.");
          return;
        }
        if (++failures >= 3) {
          setPaused(true);
          setError("결과 확인이 지연되고 있습니다. 다시 확인해도 사진은 재전송되지 않습니다.");
          return;
        }
        setError("결과 확인 연결이 불안정합니다. 기존 작업을 자동으로 다시 확인합니다.");
        timerId = window.setTimeout(poll, POLL_RETRY_INTERVAL_MS);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [jobId, paused, scope]);

  const selectImage = (file: File | null) => {
    scope.forget();
    setPrivacyConfirmed(false);
    setCanRestore(true);
    setError("");
    setResult(null);
    setJobId("");
    setJobStatus(null);
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setImageFile(null);
      setError("JPG, PNG, WEBP 사진만 올릴 수 있습니다.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageFile(null);
      setError("사진은 12MB 이하로 올려 주세요.");
      return;
    }
    setImageFile(file);
  };

  const startJob = async () => {
    if (!imageFile || !privacyConfirmed || isWorking) return;
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const formData = new FormData();
      formData.append("image", imageFile);
      formData.append("subject", subject);
      formData.append("privacy_confirmed", "true");
      const job = await createProblemSolverJob(formData, scope.config);
      if (!scope.current()) return;
      setCanRestore(scope.remember(job.job_id));
      setJobId(job.job_id);
      setJobStatus(job.status);
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    scope.forget();
    setPaused(false);
    setCanRestore(true);
    setImageFile(null);
    setSubject("");
    setPrivacyConfirmed(false);
    setJobId("");
    setJobStatus(null);
    setResult(null);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <BackButton onClick={() => navigate("/workspace/mobile/tools")} />
        <div className={styles.headerCopy}>
          <div className={styles.titleRow}>
            <h1>AI 풀이·해설</h1>
            <Badge tone="warning" size="xs">Beta</Badge>
          </div>
          <p>문제 사진 한 장을 강사 검수용 풀이 초안으로 바꿉니다.</p>
        </div>
      </header>

      <div className={styles.betaNotice}>
        <Info size={ICON.sm} aria-hidden="true" />
        <p>
          <strong>Beta 기능입니다.</strong>
          {" "}AI가 만든 정답과 해설은 수업에 사용하기 전에 반드시 직접 확인해 주세요.
        </p>
      </div>

      {!result ? (
        <div className={styles.workspace}>
          <section className={styles.uploadCard}>
            <div className={styles.sectionHeading}>
              <span>1</span>
              <div>
                <h2>문제 사진</h2>
                <p>한 번에 한 문제만, 글자가 선명하게 보이도록 올려 주세요.</p>
              </div>
            </div>

            <label className={cx(styles.dropzone, previewUrl && styles.dropzoneWithPreview)}>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={(event) => selectImage(event.target.files?.[0] ?? null)}
                disabled={isWorking}
              />
              {previewUrl ? (
                <>
                  <img src={previewUrl} alt="선택한 문제 사진 미리보기" />
                  {!isWorking && (
                    <span className={styles.changeImage}>
                      <ImagePlus size={ICON.xs} aria-hidden="true" />
                      사진 바꾸기
                    </span>
                  )}
                </>
              ) : (
                <div className={styles.uploadPrompt}>
                  <div className={styles.cameraIcon}>
                    <Camera size={ICON.lg} aria-hidden="true" />
                  </div>
                  <strong>촬영하거나 사진 선택</strong>
                  <span>JPG · PNG · WEBP, 최대 12MB</span>
                </div>
              )}
            </label>
          </section>

          <section className={styles.setupCard}>
            <div className={styles.sectionHeading}>
              <span>2</span>
              <div>
                <h2>풀이 설정</h2>
                <p>과목을 고르면 용어와 설명 맥락을 맞추는 데 도움이 됩니다.</p>
              </div>
            </div>

            <label className={styles.field}>
              <span>과목 <small>선택</small></span>
              <select
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                disabled={isWorking}
              >
                <option value="">과목 선택 안 함</option>
                <option value="수학">수학</option>
                <option value="과학">과학</option>
                <option value="국어">국어</option>
                <option value="영어">영어</option>
                <option value="사회">사회</option>
                <option value="기타">기타</option>
              </select>
            </label>

            <label className={styles.privacyCheck}>
              <input
                type="checkbox"
                checked={privacyConfirmed}
                onChange={(event) => setPrivacyConfirmed(event.target.checked)}
                disabled={isWorking}
              />
              <span>
                학생 이름·연락처 등 개인정보가 없는 사진임을 확인합니다.
                사진은 외부 AI로 일시 처리되며 작업 종료 후 삭제됩니다.
              </span>
            </label>

            <button
              type="button"
              className={styles.submitButton}
              onClick={startJob}
              disabled={!imageFile || !privacyConfirmed || isWorking}
            >
              {isWorking ? "풀이 초안 만드는 중…" : "풀이·해설 초안 만들기"}
            </button>
          </section>
        </div>
      ) : (
        <section className={styles.resultCard}>
          <div className={styles.resultHeader}>
            <div>
              <div className={styles.resultBadges}>
                <Badge tone="warning" size="xs">Beta</Badge>
                <Badge tone="info" size="xs">강사 검수 필요</Badge>
              </div>
              <h2>풀이·해설 초안</h2>
              <p>AI 결과를 원문 문제와 대조한 뒤 사용해 주세요.</p>
            </div>
            <CheckCircle size={ICON.lg} aria-hidden="true" />
          </div>

          <div className={styles.resultSection}>
            <div className={styles.resultLabel}>
              <span>정답 초안</span>
              <small>확신도 {CONFIDENCE_LABELS[result.confidence]}</small>
            </div>
            <div className={styles.answer}>{result.answer || "검수 필요"}</div>
          </div>

          <div className={styles.resultSection}>
            <h3>단계별 해설</h3>
            <p className={styles.resultText}>{result.explanation}</p>
          </div>

          {result.answer_check && (
            <div className={styles.checkSection}>
              <Shield size={ICON.sm} aria-hidden="true" />
              <div>
                <strong>정답 확인 근거</strong>
                <p>{result.answer_check}</p>
              </div>
            </div>
          )}

          <button type="button" className={styles.resetButton} onClick={reset}>
            새 문제 풀기
          </button>
        </section>
      )}

      {isWorking && !paused && (
        <div className={styles.progressCard} role="status" aria-live="polite">
          <div className={styles.spinner} aria-hidden="true" />
          <div>
            <strong>문제를 읽고 풀이 초안을 만들고 있습니다.</strong>
            <span>{canRestore ? "접수 후 이 탭을 새로고침해도 기존 풀이를 이어서 확인합니다." : "새로고침하면 작업을 찾을 수 없습니다. 이 화면에서 기다려 주세요."}</span>
          </div>
        </div>
      )}

      {paused && (
        <div className={styles.setupCard}>
          <button type="button" className={styles.submitButton} onClick={() => { setError(""); setPaused(false); }}>
            기존 풀이 다시 확인
          </button>
          <button type="button" className={styles.resetButton} onClick={reset}>
            결과 확인 종료하고 새 문제 풀기
          </button>
        </div>
      )}
      {error && (
        <div className={styles.errorCard} role="alert">
          <AlertCircle size={ICON.sm} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
