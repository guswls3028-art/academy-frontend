import { useCallback, useEffect, useRef, useState } from "react";
import { useTeacherTaskScope, type TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { Badge } from "@teacher/shared/ui/Badge";
import { AlertCircle, Camera, CheckCircle, Sparkles } from "@teacher/shared/ui/Icons";
import { ICON } from "@/shared/ui/ds";
import { analyzeTeacherOps, confirmTeacherOps, fetchTeacherOpsExecution, previewTeacherOps, type AnalyzeResult, type ExecutionResult, type OpsPreviewRow } from "../api";
import styles from "./OpsAssistantPage.module.css";
import OpsReviewRow from "./OpsReviewRow";
import { useRegistrationPasswordConfirmation } from "@/shared/product/students/RegistrationPasswordConfirmation";
import { useConfirm } from "@/shared/ui/confirm";

const responseOf = (error: unknown) => (error as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
function getError(error: unknown) {
  const data = responseOf(error)?.data;
  if (Array.isArray(data) && typeof data[0] === "string") return data[0];
  for (const field of ["detail", "images", "image", "message", "proposal_token", "previous_proposal_token", "non_field_errors"]) {
    const value = data?.[field];
    const message = Array.isArray(value) ? value[0] : value;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (data?.rows) return "학생 정보와 회차를 확인해 주세요. 회차는 1부터 500까지의 정수로 입력합니다.";
  if (!responseOf(error)?.status) return "연결을 확인한 뒤 다시 시도해 주세요. 입력한 내용은 그대로 남아 있습니다.";
  return "요청을 처리하지 못했습니다. 입력을 확인해 주세요.";
}
const inheritsPreviousIntent = (message: string) => ["이친구도", "얘도", "이학생도", "같이"].some((phrase) => message.replace(/\s+/g, "").includes(phrase));

function validSelection(rows: OpsPreviewRow[]) {
  return rows.every((row) => row.name.trim() && (row.session_order === null ||
    (Number.isInteger(row.session_order) && row.session_order >= 1 && row.session_order <= 500)));
}

function matchesRows(expected: { row_id: string }[], actual?: { row_id: string }[]) {
  return actual?.length === expected.length && expected.every((row, index) => row.row_id === actual[index].row_id);
}

function videoSummary(row: NonNullable<ExecutionResult["rows"]>[number]) {
  if (!row.attendance) return "요청 없음";
  if (row.attendance.status !== "ONLINE") return "출결 확인 필요";
  if (!row.video_access.length) return "온라인 출석 · 연결된 영상 없음";
  return row.video_access.every(video => video.access_mode === "PROCTORED_CLASS" && video.monitoring)
    ? "온라인 출석 · 영상 수업 모니터링 적용"
    : "온라인 출석 · 영상 권한 확인 필요";
}

export default function OpsAssistantPage() {
  const scope = useTeacherTaskScope("assistant");
  return scope ? <Assistant key={scope.key} scope={scope} /> : <p role="status">로그인 정보를 확인하고 있습니다.</p>;
}

function reviewKey(row: OpsPreviewRow) {
  return JSON.stringify([row.name, row.student_phone, row.parent_phone, row.no_phone, row.student_match.id,
    row.student_match.status, row.selected_lecture_id, row.session_order, row.remove_enrollment_id,
    row.actions, row.profile_changes, row.video_targets, row.notice_targets]);
}

function Assistant({ scope }: { scope: TeacherTaskScope }) {
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const confirmAction = useConfirm();
  const [files, setFiles] = useState<File[]>([]);
  const [message, setMessage] = useState("");
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [rows, setRows] = useState<OpsPreviewRow[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  // Never persist this sign-off. A new proposal or a modified identity needs a fresh comparison.
  const [verified, setVerified] = useState<Map<string, string>>(() => new Map());
  const clearVerification = (id: string) => setVerified((prev) => {
    const next = new Map(prev);
    next.delete(id);
    return next;
  });
  const [stale, setStale] = useState(false);
  const [inherit, setInherit] = useState(true);
  const [result, setResult] = useState<ExecutionResult | null>(() => {
    const id = scope.read();
    return id ? { execution_id: id, status: "processing", idempotent_replay: true } : null;
  });
  const [operation, setOperation] = useState<"analyze" | "preview" | "confirm" | null>(null);
  const busy = operation !== null;
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [canRestore, setCanRestore] = useState(true);
  const [previous, setPrevious] = useState("");
  const expectedRows = useRef<{ row_id: string }[]>([]);
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) alertRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const clearPreview = useCallback(() => {
    setRows([]);
    setAnalysis(null);
    setExcluded([]);
    setVerified(new Map());
    setStale(false);
    setError("");
  }, []);
  const clearDraft = useCallback(() => {
    clearPreview();
    setFiles([]);
    setMessage("");
  }, [clearPreview]);
  const canInherit = Boolean(previous && inheritsPreviousIntent(message));
  const selected = rows.filter((row) => !excluded.includes(row.row_id));
  // Edits replace a row object. Only server-reviewed rows retain their original reference.
  const needsReview = selected.some((row) => !analysis?.rows.includes(row));
  const checked = (row: OpsPreviewRow) => verified.get(row.row_id) === reviewKey(row);
  const unchecked = selected.filter((row) => !checked(row));
  const ready = !stale && !needsReview && selected.length > 0 && validSelection(selected)
    && selected.every((row) => row.can_confirm && !row.issues.some((issue) => issue.blocking)
      && (!row.actions.correct_enrollment || row.correction_options.some(
        (item) => item.enrollment_id === row.remove_enrollment_id && item.impact.can_remove,
      )));
  const canSubmit = ready && unchecked.length === 0;
  const executionId = result?.execution_id;
  const pending = result?.status === "processing";
  const awaitingNotice = Boolean(result?.rows?.some((row) => ["queued", "processing"].includes(row.account_notice.state)));
  useEffect(() => {
    if (!executionId || (!pending && !awaitingNotice)) return;
    let active = true;
    let timer: number;
    let attempts = 0;
    const poll = async () => {
      try {
        const next = await fetchTeacherOpsExecution(executionId, scope.config);
        if (!active || !scope.current()) return;
        if (next.execution_id !== executionId) {
          setError("요청과 실행 내역이 일치하지 않습니다. 기존 결과를 다시 확인해 주세요.");
          return;
        }
        if (next.status === "failed") {
          scope.forget();
          setResult(null);
          setStale(true);
          setError("실행에 실패했습니다. 학생과 수강 정보를 확인한 후 실행표를 다시 만들어 주세요.");
          return;
        }
        if (next.status !== "processing" && (next.status !== "succeeded" || !next.rows?.length ||
          (expectedRows.current.length && !matchesRows(expectedRows.current, next.rows)))) {
          setError("실행 내역을 확인하지 못했습니다. 기존 결과를 다시 확인해 주세요.");
          return;
        }
        if (pending && next.status === "succeeded") clearDraft();
        setResult(next.status === "processing" ? { ...next, rows: undefined } : next);
        if (next.status !== "processing" && !next.rows?.some((row) => ["queued", "processing"].includes(row.account_notice.state))) return;
        if (++attempts >= 40) {
          setError("확인이 지연되고 있습니다. 잠시 후 기존 결과를 다시 확인해 주세요.");
          return;
        }
        timer = window.setTimeout(poll, 3000);
      } catch (failure) {
        if (!active || !scope.current()) return;
        const code = responseOf(failure)?.status;
        if (code === 404 && pending) {
          // A confirmation still committing is invisible to the receipt lookup.
          if (++attempts < 4) timer = window.setTimeout(poll, 2000);
          else setError("실행 내역이 아직 보이지 않습니다. 기존 결과를 다시 확인하거나 학생과 수강 내역을 확인해 주세요.");
          return;
        }
        if (code === 401 || code === 403 || code === 404) {
          scope.forget();
          clearDraft();
          setPrevious("");
          setResult(null);
          setError("이 계정에서 실행 결과를 조회할 수 없습니다. 다시 실행하기 전에 학생과 수강 내역을 확인해 주세요.");
          return;
        }
        setError("연결이 끊겼습니다. 기존 결과를 다시 확인해도 학생 등록이나 안내 발송이 반복되지 않습니다.");
      }
    };
    timer = window.setTimeout(poll, pending || retry ? 0 : 3000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [executionId, pending, awaitingNotice, retry, scope, clearDraft]);

  const startNew = () => {
    scope.forget();
    expectedRows.current = [];
    setResult(null);
    clearDraft();
    setRetry(0);
    setCanRestore(true);
    setInherit(true);
  };
  const addPhotos = (selectedFiles: File[]) => {
    if (!selectedFiles.length) return;
    if (files.length + selectedFiles.length > 5) {
      setError("사진은 한 번에 5장까지 선택해 주세요. 추가로 선택한 사진은 반영하지 않았습니다.");
      return;
    }
    if (selectedFiles.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      || !file.size || file.size > 8 * 1024 * 1024)) {
      setError("사진은 장당 8MB 이하의 JPG, PNG, WEBP로 선택해 주세요. 빈 파일은 올릴 수 없습니다.");
      return;
    }
    clearPreview();
    setFiles([...files, ...selectedFiles]);
  };
  const reviewError = (failure: unknown) => {
    const data = responseOf(failure)?.data;
    // DRF returns a list for state changes detected during preview or video assignment.
    if (data?.proposal_token || data?.code === "proposal_drift"
      || (responseOf(failure)?.status === 400 && Array.isArray(data))) setStale(true);
    if (data?.code === "proposal_needs_review" || data?.code === "initial_password_required") {
      setRows((current) => current.map((row) => ({ ...row })));
    }
    setError(getError(failure));
  };
  const analyze = async () => {
    if (busy || !files.length || !message.trim()) return;
    setOperation("analyze");
    setError("");
    try {
      const next = await analyzeTeacherOps(files, message,
        inherit && canInherit ? previous : undefined, scope.config);
      if (!scope.current()) return;
      if (!next.proposal_token || next.rows.length !== files.length || new Set(next.rows.map((row) => row.row_id)).size !== files.length) {
        setError("사진마다 학생 한 명씩 확인할 수 있도록 사진과 요청을 확인해 주세요.");
        return;
      }
      setPrevious(next.proposal_token);
      setVerified(new Map());
      setAnalysis(next);
      setStale(false);
      // A renewed proposal gets fresh row IDs for the same ordered photos.
      // Preserve teacher corrections and exclusions, then verify them against the new proposal.
      setRows(analysis ? next.rows.map((row, index) => {
        const old = rows[index];
        return {
          ...row, name: old.name, student_phone: old.student_phone, no_phone: old.no_phone, parent_phone: old.parent_phone,
          school: old.school, school_type: old.school_type, grade: old.grade,
          selected_lecture_id: old.selected_lecture_id, session_order: old.session_order,
          remove_enrollment_id: null,
        };
      }) : next.rows);
      setExcluded(next.rows.filter((_, index) => excluded.includes(rows[index]?.row_id)).map((row) => row.row_id));
    } catch (e) {
      setError(getError(e));
    } finally {
      setOperation(null);
    }
  };
  const preview = async () => {
    if (!analysis || !selected.length || busy || !needsReview || !validSelection(selected) || stale) return;
    setOperation("preview");
    setError("");
    try {
      const next = await previewTeacherOps(analysis.proposal_token, selected, scope.config);
      if (!scope.current()) return;
      if (next.execution_id !== analysis.execution_id || !matchesRows(selected, next.rows)) {
        setError("다시 확인한 학생이 요청과 일치하지 않습니다. 수정 내용을 다시 확인해 주세요.");
        return;
      }
      const reviewed = new Map(next.rows.map((row) => [row.row_id, row]));
      setAnalysis({ ...analysis, lecture_options: next.lecture_options,
        rows: analysis.rows.map((row) => reviewed.get(row.row_id) ?? row) });
      setRows(rows.map((row) => reviewed.get(row.row_id) ?? row));
    } catch (failure) {
      if (scope.current()) reviewError(failure);
    } finally {
      setOperation(null);
    }
  };
  const confirm = async () => {
    if (!analysis || busy || !canSubmit) return;
    setOperation("confirm");
    setError("");
    let submittedId: string | undefined;
    const track = (receipt: ExecutionResult) => {
      expectedRows.current = selected.map(({ row_id }) => ({ row_id }));
      setCanRestore(scope.remember(receipt.execution_id));
      setResult(receipt.rows?.length ? receipt : { ...receipt, status: "processing" });
      // An interrupted confirmation may still roll back. Keep only the in-memory
      // input, never password choices, until the existing receipt is resolved.
      if (receipt.rows?.length) clearDraft();
    };
    try {
      const corrections = selected.filter((row) => row.actions.correct_enrollment);
      const needsAccounts = selected.filter((row) => row.initial_password_required);
      let confirmedRows = selected;
      if (corrections.length) {
        const accepted = await confirmAction({
          title: "잘못된 수강 교정 확인",
          message: "선택한 기존 수강과 연결된 차시, 미입력 출결을 삭제합니다.",
          confirmText: needsAccounts.length ? "비밀번호 설정으로" : "교정하고 실행",
          danger: true,
          review: {
            items: corrections.map((row) => {
              const option = row.correction_options.find((item) => item.enrollment_id === row.remove_enrollment_id)!;
              return { label: row.name, value: `${option.lecture_title} · 차시 ${option.impact.session_enrollments}건 · 미입력 출결 ${option.impact.removable_unset_attendances}건` };
            }),
          },
        });
        if (!accepted || !scope.current()) return;
      }
      if (needsAccounts.length) {
        const newStudents = needsAccounts.filter((row) => row.student_match.status === "new");
        const choice = await confirmPasswords({
          title: "학생 계정 최종 확인",
          message: `${needsAccounts.length}명의 신규·누락 계정에 적용할 비밀번호 방식을 선택해 주세요.`,
          confirmText: "확정하고 실행",
          studentAlreadySelected: !newStudents.length,
          studentPhoneAvailable: newStudents.every((row) => /^010\d{8}$/.test(row.student_phone) && row.student_phone !== row.parent_phone),
          skipParent: needsAccounts.every(row => !row.parent_phone),
          parentPhoneAvailable: needsAccounts.every((row) => /^010\d{8}$/.test(row.parent_phone)),
        });
        if (!choice) return;
        confirmedRows = selected.map((row) => row.initial_password_required ? {
          ...row,
          initial_password: newStudents.includes(row) ? choice.initialPassword : undefined,
          initial_password_mode: newStudents.includes(row) ? choice.initialPasswordMode : undefined,
          parent_initial_password: choice.parentInitialPassword,
          parent_initial_password_mode: choice.parentInitialPasswordMode,
        } : row);
      }
      if (!scope.current()) return;
      submittedId = analysis.execution_id;
      if (submittedId) setCanRestore(scope.remember(submittedId));
      const receipt = await confirmTeacherOps(analysis.proposal_token, confirmedRows, scope.config);
      if (!scope.current()) return;
      const id = submittedId || receipt.execution_id;
      if (!id) {
        setError("실행 결과를 확인하지 못했습니다. 다시 실행하기 전에 학생과 수강 내역을 확인해 주세요.");
        return;
      }
      if (receipt.execution_id !== id || (receipt.status && receipt.status !== "succeeded") || !matchesRows(selected, receipt.rows)) {
        track({ execution_id: id, status: "processing", idempotent_replay: true });
      } else {
        track(receipt);
      }
    } catch (e) {
      if (!scope.current()) return;
      const code = responseOf(e)?.status;
      if (submittedId && (!code || code === 408 || code >= 500)) {
        track({ execution_id: submittedId, status: "processing", idempotent_replay: true });
        return;
      }
      if (submittedId) scope.forget();
      reviewError(e);
    } finally {
      setOperation(null);
    }
  };
  return <div className={styles.page}>
    <header className={styles.hero}><span className={styles.heroIcon}><Sparkles size={ICON.md}/></span><div><span className={styles.title}><h1>학생 업무 도우미</h1><Badge tone="primary" pill size="xs">BETA</Badge></span><p>사진과 요청을 읽고, 기존 학생부터 확인한 안전한 실행표를 만듭니다.</p></div></header>
    {!result && <section className={styles.panel}>
      <b className={styles.step}>1 · 사진 첨부</b>
      <label className={styles.upload}>
        <Camera size={ICON.sm} />{files.length ? "사진 추가" : "사진 선택"}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy}
          onChange={(event) => {
            addPhotos(Array.from(event.target.files || []));
            event.target.value = "";
          }} />
      </label>
      <small>학생 한 명당 사진 한 장 ({files.length}/5장) · JPG, PNG, WEBP 장당 8MB 이하<br />
        학생 정보 부분만 잘라 주세요. 원본은 저장하지 않습니다.</small>
      {files.length > 0 && <ol className={styles.files}>
        {files.map((file, index) => <li key={index}>
          <span>{index + 1}. {file.name}</span>
          <button type="button" disabled={busy} aria-label={`사진 ${index + 1} 삭제`}
            onClick={() => { clearPreview(); setFiles(files.filter((_, i) => i !== index)); }}>
            삭제
          </button>
        </li>)}
      </ol>}
      <label className={styles.step} htmlFor="ops-request">2 · 요청사항</label>
      <textarea id="ops-request" value={message} maxLength={1000} disabled={busy}
        onChange={(event) => { clearPreview(); setMessage(event.target.value); }}
        placeholder="예: 숙명에 등록하고 1회차 영상 열어줘. 초기 안내도 가야 해" />
      {canInherit && <label className={styles.inherit}>
        <input type="checkbox" checked={inherit} disabled={busy}
          onChange={(event) => { clearPreview(); setInherit(event.target.checked); }} />
        이전 요청의 작업도 함께 적용
      </label>}
      {analysis && <small>사진이나 요청을 바꾸면 아래 실행표와 수정 사항이 지워집니다.</small>}
      {(!analysis || stale) && <button className={styles.primary} disabled={!files.length || !message.trim() || busy}
        onClick={() => void analyze()}>
        {operation === "analyze" ? "사진 읽는 중…" : "실행표 만들기"}
      </button>}
    </section>}
    {!result && analysis && rows.length > 0 && <fieldset disabled={busy} className={styles.panel}>
      <div className={styles.reviewTitle} role="status">
        <div>
          <b className={styles.step}>3 · 실행 전 확인</b>
          <h2>{selected.length}명 처리 예정</h2>
        </div>
        <Badge tone={canSubmit ? "success" : "warning"} pill>
          {stale ? "재분석 필요" : needsReview ? "수정됨" : canSubmit ? "대조 완료" : ready ? "원본 대조 필요" : "보완 필요"}
        </Badge>
      </div>
      {rows.map((row, i) => <OpsReviewRow key={row.row_id} number={i + 1} file={files[i]} row={row}
        lectures={analysis.lecture_options}
        included={!excluded.includes(row.row_id)}
        verified={checked(row)}
        onVerify={(value) => {
          if (value) setVerified((prev) => new Map(prev).set(row.row_id, reviewKey(row)));
          else clearVerification(row.row_id);
        }}
        edited={!analysis.rows.includes(row)}
        onInclude={rows.length > 1 ? (include) => {
          setError("");
          clearVerification(row.row_id);
          setExcluded(include ? excluded.filter((id) => id !== row.row_id) : [...excluded, row.row_id]);
        } : undefined}
        onChange={(patch) => {
          setError("");
          clearVerification(row.row_id);
          setRows(rows.map((item) => item === row ? { ...row, ...patch } : item));
        }}
      />)}
      {stale ? <p className={styles.issue}>위에서 실행표를 다시 만들어 주세요. 수정한 입력은 유지되며, 교정할 수강은 다시 선택해야 합니다.</p>
        : !selected.length ? <p className={styles.issue}>실행할 학생을 한 명 이상 포함해 주세요.</p>
        : !validSelection(selected) ? <p className={styles.issue}>학생 이름은 필수입니다. 회차는 1부터 500까지의 정수로 입력해 주세요.</p>
        : needsReview ? <button className={styles.primary} disabled={busy} onClick={() => void preview()}>
          {operation === "preview" ? "학생과 수강 정보 확인 중…" : "수정 내용 다시 확인"}
        </button> : <>
          <button className={styles.primary} disabled={!canSubmit || busy} onClick={() => void confirm()}>
            {operation === "confirm" ? "실행 중…" : `${selected.length}명 확정하고 실행`}
          </button>
          <small role="status">{canSubmit ? "검토 후 상태가 바뀌었으면 전체를 실행하지 않습니다."
            : ready ? `사진 ${unchecked.map((row) => rows.indexOf(row) + 1).join(", ")}의 이름과 연락처를 대조해 주세요.`
            : "학생별 안내를 확인해 입력을 수정하거나 해당 학생을 제외해 주세요."}</small>
        </>}
    </fieldset>}
    {result && !canRestore && <p role="status">이 탭의 저장 공간이 부족합니다. 결과가 나올 때까지 새로고침하지 마세요.</p>}
    {pending && <section className={styles.panel} role="status">
      <h2>실행 결과 확인 중</h2>
      <p>접수 여부와 처리 결과를 확인하고 있습니다. 요청을 다시 보내지 않아도 됩니다.</p>
    </section>}
    {result && !pending && result.rows && (
      <section className={styles.panel}>
        <div className={styles.done} role="status">
          <CheckCircle size={ICON.lg}/>
          <div><h2>요청을 실행했습니다</h2><small>학생별 처리 결과와 초기 안내 접수 상태를 확인하세요.</small></div>
        </div>
        {result.rows.map((row, i) => (
          <article className={styles.result} key={row.row_id}>
            <strong>학생 {i + 1}</strong>
            <Line label="로그인 아이디" value={row.student_login_id}/>
            <Line label="학생·계정" value={row.account_restored ? "퇴원 학생 복구" : row.account_creation === "created" ? "신규 계정 생성" : row.profile_link.state === "updated" ? "기존 연결 복구" : "기존 계정 유지"}/>
            <Line label="수강" value={`${row.enrollment.state === "not_requested" ? "등록 요청 없음" : `활성 수강 ${row.enrollment.correct_active_count}건`}${row.enrollment.wrong_active_removed ? " · 잘못된 수강 교정됨" : ""}`}/>
            <Line label="영상 수업" value={videoSummary(row)}/>
            <Line label="초기 안내" value={notice(row.account_notice)}/>
            <Line label="실제 재생" value={playbackCanary(row.real_playback_canary)}/>
          </article>
        ))}
        <p className={styles.note}>{result.provider_receipt_note}</p>
        <button className={styles.secondary} onClick={startNew}>새 요청 작성</button>
      </section>
    )}
    {result && error && <button className={styles.secondary} onClick={() => { setError(""); setRetry((n) => n + 1); }}>기존 결과 다시 확인</button>}
    {pending && error && <button className={styles.secondary} onClick={startNew}>확인 종료하고 새 요청 작성</button>}
    {error && <div ref={alertRef} role="alert" className={styles.error}><AlertCircle size={ICON.sm} aria-hidden="true"/>{error}</div>}
  </div>;
}
function Line({ label, value }: { label: string; value: string }) {
  return <div className={styles.line}><span>{label}</span><strong>{value}</strong></div>;
}

function notice(value: NonNullable<ExecutionResult["rows"]>[number]["account_notice"]) {
  const evidence = value.provider_evidence;
  switch (value.state) {
    case "provider_received":
      return evidence && evidence.expected_count > 0 && evidence.accepted_count === evidence.expected_count
        ? `알림톡 공급사 접수 ${evidence.accepted_count}/${evidence.expected_count}`
        : "접수 건수 확인 필요";
    case "queued":
    case "processing": return "공급사 접수 확인 중";
    case "pending_first_enrollment": return "첫 수강 확정 후 발송";
    case "failed": return "접수 실패 · 발송 내역 확인 필요";
    case "unverified": return "개별 접수 확인 불가 · 발송 내역 확인 필요";
    case "unavailable_without_pending_credentials": return "기존 계정 유지 · 발송 안 함";
    case "not_requested": return "요청 없음";
    default: return "접수 상태 확인 필요";
  }
}

function playbackCanary(value: { state: string } | undefined) {
  return value?.state === "verified" ? "안전 검증 완료" : "이번 실행에서 미검증";
}
