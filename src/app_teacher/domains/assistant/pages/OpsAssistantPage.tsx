import { useEffect, useRef, useState } from "react";
import { useTeacherTaskScope, type TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { Badge } from "@teacher/shared/ui/Badge";
import { AlertCircle, Camera, CheckCircle, Sparkles } from "@teacher/shared/ui/Icons";
import { ICON } from "@/shared/ui/ds";
import { analyzeTeacherOps, confirmTeacherOps, fetchTeacherOpsExecution, type AnalyzeResult, type ExecutionResult, type OpsPreviewRow } from "../api";
import styles from "./OpsAssistantPage.module.css";
import { useRegistrationPasswordConfirmation } from "@/shared/product/students/RegistrationPasswordConfirmation";

const responseOf = (error: unknown) => (error as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
function getError(error: unknown) {
  const data = responseOf(error)?.data;
  for (const field of ["detail", "images", "image", "message", "proposal_token", "non_field_errors"]) {
    const value = data?.[field];
    const message = Array.isArray(value) ? value[0] : value;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "요청을 처리하지 못했습니다. 입력을 확인해 주세요.";
}
const inheritsPreviousIntent = (message: string) => ["이친구도", "얘도", "이학생도", "같이"].some((phrase) => message.replace(/\s+/g, "").includes(phrase));

const evidenceLabels: Record<string, string> = {
  name: "이름", phone: "전화번호", student_phone: "학생 전화", parent_phone: "학부모 전화", school: "학교",
};

function studentMatch(match: OpsPreviewRow["student_match"]) {
  const basis = match.basis.map((field) => evidenceLabels[field]).filter(Boolean).join(" · ");
  switch (match.status) {
    case "existing": return { title: "기존 학생", account: "기존 연결", basis };
    case "restore": return { title: "퇴원 학생 복구 예정", account: "기존 계정 복구", basis };
    case "new": return { title: "신규 학생 후보", account: "신규 생성", basis: "기존 일치 없음" };
    case "ambiguous": return { title: "일치하는 학생이 여러 명입니다", account: "대상 확인 필요", basis: "" };
    default: return { title: "학생 정보 확인 필요", account: "대상 확인 필요", basis: "" };
  }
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

function Assistant({ scope }: { scope: TeacherTaskScope }) {
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const [files, setFiles] = useState<File[]>([]); const [message, setMessage] = useState("");
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null); const [rows, setRows] = useState<OpsPreviewRow[]>([]);
  const [result, setResult] = useState<ExecutionResult | null>(() => {
    const id = scope.read();
    return id ? { execution_id: id, status: "processing", idempotent_replay: true } : null;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [canRestore, setCanRestore] = useState(true);
  const previous = useRef("");
  const executionId = result?.execution_id;
  const pending = result?.status === "processing";
  const awaitingNotice = result?.rows?.some((row) => ["queued", "processing"].includes(row.account_notice.state));
  useEffect(() => {
    if (!executionId || (!pending && !awaitingNotice)) return;
    let active = true;
    let timer: number;
    let attempts = 0;
    const poll = async () => {
      try {
        const next = await fetchTeacherOpsExecution(executionId, scope.config);
        if (!active || !scope.current()) return;
        if (next.status === "failed") {
          scope.forget();
          setResult(null);
          setError("실행에 실패했습니다. 학생과 수강 정보를 확인한 후 실행표를 다시 만들어 주세요.");
          return;
        }
        if (next.status !== "processing" && !next.rows?.length) {
          setError("실행 내역을 확인하지 못했습니다. 기존 결과를 다시 확인해 주세요.");
          return;
        }
        setResult({ ...next, execution_id: executionId });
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
          setResult(null);
          setError("이 계정에서 실행 결과를 조회할 수 없습니다. 다시 실행하기 전에 학생과 수강 내역을 확인해 주세요.");
          return;
        }
        setError("연결이 끊겼습니다. 기존 결과를 다시 확인해도 학생 등록이나 안내 발송이 반복되지 않습니다.");
      }
    };
    timer = window.setTimeout(poll, pending || retry ? 0 : 3000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [executionId, pending, awaitingNotice, retry, scope]);

  const clearPreview = () => {
    setRows([]);
    setAnalysis(null);
    setError("");
  };
  const startNew = () => {
    scope.forget();
    setResult(null);
    setError("");
    setRetry(0);
    setCanRestore(true);
  };
  const update = (id: string, patch: Partial<OpsPreviewRow>) => setRows((current) => current.map((row) => row.row_id === id ? { ...row, ...patch } : row));
  const analyze = async () => {
    if (busy || !files.length || !message.trim()) return;
    setBusy(true);
    setError("");
    try {
      const next = await analyzeTeacherOps(files, message,
        inheritsPreviousIntent(message) ? previous.current || undefined : undefined, scope.config);
      if (!scope.current()) return;
      if (!next.rows.length) {
        clearPreview();
        setError("학생을 찾지 못했습니다. 사진과 요청을 확인한 뒤 다시 시도해 주세요.");
        return;
      }
      previous.current = next.proposal_token;
      setAnalysis(next);
      setRows(next.rows.map((row) => ({ ...row, initial_password: "" })));
    } catch (e) {
      setError(getError(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!analysis || busy || !rows.length || !rows.every(canSubmit)) return;
    setBusy(true);
    setError("");
    let submittedId: string | undefined;
    const track = (receipt: ExecutionResult) => {
      setCanRestore(scope.remember(receipt.execution_id));
      setResult(receipt.rows?.length ? receipt : { ...receipt, status: "processing" });
      clearPreview();
      setFiles([]);
      setMessage("");
    };
    try {
      const needsAccounts = rows.filter((row) => row.initial_password_required);
      let confirmedRows = rows;
      if (needsAccounts.length) {
        const choice = await confirmPasswords({ title: "학생 계정 최종 확인", message: `${needsAccounts.length}명의 신규·누락 계정 비밀번호 방식을 선택해 주세요.`, confirmText: "확정하고 실행", studentAlreadySelected: !needsAccounts.some((row) => row.student_match.status === "new"), studentPhoneAvailable: needsAccounts.every((row) => /^010\d{8}$/.test(row.student_phone) && row.student_phone !== row.parent_phone), parentPhoneAvailable: needsAccounts.every((row) => /^010\d{8}$/.test(row.parent_phone)) });
        if (!choice) return;
        confirmedRows = rows.map((row) => row.initial_password_required ? { ...row, initial_password: choice.initialPassword, initial_password_mode: choice.initialPasswordMode, parent_initial_password: choice.parentInitialPassword, parent_initial_password_mode: choice.parentInitialPasswordMode } : row);
      }
      if (!scope.current()) return;
      submittedId = analysis.execution_id;
      if (submittedId) setCanRestore(scope.remember(submittedId));
      const receipt = await confirmTeacherOps(analysis.proposal_token, confirmedRows, scope.config);
      if (scope.current()) track(receipt);
    } catch (e) {
      if (!scope.current()) return;
      const code = responseOf(e)?.status;
      if (submittedId && (!code || code === 408 || code >= 500)) {
        track({ execution_id: submittedId, status: "processing", idempotent_replay: true });
        return;
      }
      if (submittedId) scope.forget();
      setError(getError(e));
    } finally {
      setBusy(false);
    }
  };
  return <div className={styles.page}>
    <header className={styles.hero}><span className={styles.heroIcon}><Sparkles size={ICON.md}/></span><div><span className={styles.title}><h1>학생 업무 도우미</h1><Badge tone="primary" pill size="xs">BETA</Badge></span><p>사진과 요청을 읽고, 기존 학생부터 확인한 안전한 실행표를 만듭니다.</p></div></header>
    {!result && <section className={styles.panel}>
      <b className={styles.step}>1 · 사진 첨부</b><label className={styles.upload}><Camera size={ICON.sm}/> 사진 선택<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple disabled={busy} onChange={(e) => {
        const selected = Array.from(e.target.files || []);
        clearPreview();
        if (selected.length > 5) {
          setError("사진은 한 번에 5장까지 선택해 주세요.");
          e.target.value = "";
          setFiles([]);
        } else setFiles(selected);
      }}/></label><small>{files.length}/5장 · 원본 사진은 저장하지 않습니다.</small>
      <b className={styles.step}>2 · 요청사항</b><textarea value={message} maxLength={1000} disabled={busy} onChange={(e) => { clearPreview(); setMessage(e.target.value); }} placeholder="예: 숙명에 등록하고 1회차 영상 열어줘. 초기 안내도 가야 해"/>
      <button className={styles.primary} disabled={!files.length || !message.trim() || busy} onClick={() => void analyze()}>{busy ? "사진 읽는 중…" : "실행표 만들기"}</button>
    </section>}
    {rows.length > 0 && <fieldset disabled={busy} className={styles.panel}><div className={styles.reviewTitle}><div><b className={styles.step}>3 · 실행 전 확인</b><h2>{rows.length}명 처리 예정</h2></div><Badge tone={rows.every(canSubmit) ? "success" : "danger"} pill>{rows.every(canSubmit) ? "확인 가능" : "보완 필요"}</Badge></div>
      {rows.map((row, i) => {
        const match = studentMatch(row.student_match);
        return <article className={styles.receipt} key={row.row_id}><div className={styles.receiptHead}><span>{String(i + 1).padStart(2, "0")}</span><div><strong>{row.name || "이름 확인 필요"}</strong><small>{[match.title, match.basis].filter(Boolean).join(" · ")}</small></div></div>
        <div className={styles.fields}><Field label="학생 이름" value={row.name} onChange={(value) => update(row.row_id, { name: value })}/><Field label="학교" value={row.school} onChange={(value) => update(row.row_id, { school: value })}/><Field label="학생 전화" value={row.student_phone} onChange={(value) => update(row.row_id, { student_phone: value })}/><Field label="학부모 전화" value={row.parent_phone} onChange={(value) => update(row.row_id, { parent_phone: value })}/>{row.initial_password_required && <small>비밀번호 방식은 확정 마지막 확인창에서 선택합니다.</small>}<label>강의<select value={row.selected_lecture_id ?? ""} onChange={(e) => update(row.row_id, { selected_lecture_id: e.target.value ? Number(e.target.value) : null })}><option value="">강의 선택</option>{analysis?.lecture_options.map((lecture) => <option key={lecture.id} value={lecture.id}>{lecture.title}</option>)}</select></label><Field label="회차" type="number" value={String(row.session_order ?? "")} onChange={(value) => update(row.row_id, { session_order: value ? Number(value) : null })}/></div>
        <div className={styles.evidence}><span>계정<strong>{match.account}</strong></span><span>영상 출결<strong>{row.actions.open_video ? "온라인 출석 · 모니터링" : "요청 없음"}</strong></span><span>알림톡<strong>{row.actions.send_account_notice ? "공급사 접수 확인" : "요청 없음"}</strong></span></div>
        {row.actions.correct_enrollment && <label className={styles.correction}>교정할 잘못된 수강<select value={row.remove_enrollment_id ?? ""} onChange={(e) => update(row.row_id, { remove_enrollment_id: e.target.value ? Number(e.target.value) : null })}><option value="">선택 필요</option>{row.correction_options.map((option) => <option key={option.enrollment_id} value={option.enrollment_id} disabled={!option.impact.can_remove}>{option.lecture_title} · 차시 {option.impact.session_enrollments} / 출결 {option.impact.removable_unset_attendances}{option.impact.can_remove ? "" : " · 자동 교정 불가"}</option>)}</select></label>}
        {row.issues.map((issue) => <p className={issue.blocking ? styles.issue : styles.note} key={issue.code}><AlertCircle size={14}/>{issue.message}</p>)}</article>;
      })}
      <button className={styles.primary} disabled={rows.some((row) => !canSubmit(row)) || busy} onClick={() => void confirm()}>{busy ? "다시 잠그고 확인 중…" : `${rows.length}명 확정하고 실행`}</button><small>검토 후 상태가 바뀌었으면 전체를 실행하지 않습니다.</small>
    </fieldset>}
    {result && !canRestore && <p role="status">이 탭의 저장 공간이 부족합니다. 결과가 나올 때까지 새로고침하지 마세요.</p>}
    {pending && <section className={styles.panel} role="status">
      <h2>실행 결과 확인 중</h2>
      <p>접수 여부와 처리 결과를 확인하고 있습니다. 요청을 다시 보내지 않아도 됩니다.</p>
    </section>}
    {result && !pending && result.rows && (
      <section className={styles.panel}>
        <div className={styles.done}>
          <CheckCircle size={ICON.lg}/>
          <div><h2>요청을 실행했습니다</h2><small>학생별 처리 결과와 초기 안내 접수 상태를 확인하세요.</small></div>
        </div>
        {result.rows.map((row, i) => (
          <article className={styles.result} key={row.row_id}>
            <strong>학생 {i + 1}</strong>
            <Line label="로그인 아이디" value={row.student_login_id}/>
            <Line label="학생·계정" value={row.account_restored ? "퇴원 학생 복구" : row.account_creation === "created" ? "신규 계정 생성" : row.profile_link.state === "updated" ? "기존 연결 복구" : "기존 계정 유지"}/>
            <Line label="수강" value={`활성 수강 ${row.enrollment.correct_active_count}건${row.enrollment.wrong_active_removed ? " · 잘못된 수강 교정됨" : ""}`}/>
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
    {error && <div role="alert" className={styles.error}><AlertCircle size={ICON.sm}/>{error}</div>}
  </div>;
}
function Field({ label, value, onChange, type = "text", autoComplete }: { label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string }) { return <label>{label}<input type={type} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)}/></label>; }
function Line({ label, value }: { label: string; value: string }) { return <div className={styles.line}><span>{label}</span><strong>{value}</strong></div>; }
function notice(value: { state: string; provider_evidence?: { accepted_count: number; expected_count: number } }) { if (value.state === "provider_received" && value.provider_evidence) return `알림톡 공급사 접수 ${value.provider_evidence.accepted_count}/${value.provider_evidence.expected_count}`; if (["queued", "processing"].includes(value.state)) return "공급사 접수 확인 중"; if (value.state === "pending_first_enrollment") return "첫 수강 확정 후 발송"; if (value.state === "failed") return "접수 실패 · 확인 필요"; if (value.state === "unavailable_without_pending_credentials") return "자격증명 유지 · 발송 안 함"; return "요청 없음"; }
function playbackCanary(value: { state: string } | undefined) { return value?.state === "verified" ? "안전 검증 완료" : "이번 실행에서 미검증"; }
function canSubmit(row: OpsPreviewRow) { const editable = new Set(["student_name_missing", "student_phone_invalid", "parent_phone_invalid", "identity_evidence_missing", "lecture_required", "session_required", "correction_selection_required"]); return Boolean(row.name.trim() && row.parent_phone.trim() && (!(row.actions.enroll_lecture || row.actions.open_video) || row.selected_lecture_id) && (!row.actions.open_video || row.session_order) && (!row.actions.correct_enrollment || row.remove_enrollment_id) && !row.issues.some((issue) => issue.blocking && !editable.has(issue.code))); }
