import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { isAxiosError } from "axios";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { areas, commonFields, type Common, type GuideApi, type Preview, type Report, type Student } from "./api";
import styles from "./WeeklyGuide.module.css";

const MAX_PREVIEW_RECIPIENTS = 100;

function percentage(value: string) {
  return value.trim() === "" ? null : Number(value);
}
function studentEdit(student: Student) {
  const { enrollment_id, completion_percent, exam_feedback, homework_feedback, dimensions } = student;
  return { enrollment_id, completion_percent, exam_feedback, homework_feedback, dimensions };
}

export default function ReportEditor({ initial, api, onDirty, onSave, initialSelection, onSelectionChange, historyPath, gradePath }: {
  gradePath: string; historyPath: string; initial: Report; api: GuideApi; onDirty: (dirty: boolean) => void; onSave: (record: Report) => Promise<Report>; initialSelection: number[] | null;
  onSelectionChange: (selected: Set<number>) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [common, setCommon] = useState(initial.common);
  const [students, setStudents] = useState(initial.students);
  const [selected, setSelected] = useState(() => new Set(initial.students.filter(s => initialSelection
    ? initialSelection.includes(s.enrollment_id) : !s.published_at).map(s => s.enrollment_id)));
  const [preview, setPreview] = useState<Preview>();
  const [viewId, setViewId] = useState<number>();
  const [success, setSuccess] = useState("");
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const [pendingRemainder, setPendingRemainder] = useState<Map<number, string | null> | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [removedDrafts, setRemovedDrafts] = useState<Student[]>([]);
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const dirty = common !== saved.common || students !== saved.students;
  const latestQueryReport = useRef(initial);
  const observedReport = useRef(initial);
  useLayoutEffect(() => {
    latestQueryReport.current = initial;
    if (initial === observedReport.current || dirty || preview || busy || lock.current || uncertain || pendingRemainder) return;
    observedReport.current = initial;
    if (initial === saved || initial.version < saved.version) return;
    // A roster or publication change can arrive without a change to the guide version.
    const previous = new Map(saved.students.map(s => [s.enrollment_id, s.published_at]));
    setSelected(current => new Set(initial.students.filter(s =>
      current.has(s.enrollment_id) && previous.get(s.enrollment_id) === s.published_at).map(s => s.enrollment_id)));
    setSaved(initial); setCommon(initial.common); setStudents(initial.students);
  }, [initial, saved, dirty, preview, busy, uncertain, pendingRemainder]);
  useEffect(() => { onSelectionChange(selected); }, [selected, onSelectionChange]);
  useEffect(() => {
    onDirty(dirty || removedDrafts.length > 0 || uncertain || busy || pendingRemainder !== null);
    return () => onDirty(false);
  }, [dirty, removedDrafts.length, uncertain, busy, pendingRemainder, onDirty]);
  useEffect(() => { if (preview) reviewTitle.current?.focus(); }, [preview]);

  async function load(response: Report, previousPublications?: Map<number, string | null>) {
    const record = await onSave(response);
    // A query result received during this action predates its committed cache update.
    observedReport.current = latestQueryReport.current;
    setSaved(record); setCommon(record.common); setStudents(record.students);
    const recipients = new Set(record.students.filter(s => previousPublications
      ? previousPublications.has(s.enrollment_id) && previousPublications.get(s.enrollment_id) === s.published_at
      : selected.has(s.enrollment_id)).map(s => s.enrollment_id));
    setSelected(recipients);
    setConflict(false);
    return recipients;
  }
  function editStudent(id: number, change: Partial<Student>) {
    setStudents(current => current.map(s => s.enrollment_id === id ? { ...s, ...change } : s));
    setSuccess("");
  }
  async function refreshRemainder(previousPublications: Map<number, string | null>) {
    const remaining = await load(await api.read(), previousPublications);
    setPendingRemainder(null);
    const removed = previousPublications.size - remaining.size;
    setSuccess(message => [message,
      removed > 0 && `명단에서 빠졌거나 그사이 발송이 접수된 ${removed}명은 선택에서 제외했습니다.`,
      remaining.size > 0 && `남은 ${remaining.size}명을 계속 미리볼 수 있습니다.`].filter(Boolean).join(" "));
  }
  // A withdrawn student invalidates the whole PUT. Rebase only a roster change,
  // never overwrite a later version or move a student's feedback by list position.
  async function recoverRoster() {
    const fresh = await api.read();
    if (fresh.version !== saved.version) { setConflict(true); return false; }
    const edits = students.filter((s, i) => s !== saved.students[i]);
    const removed = edits.filter(s => !fresh.students.some(r => r.enrollment_id === s.enrollment_id && r.student_id === s.student_id));
    if (!removed.length) return false;
    const record = await onSave(fresh);
    if (record.version !== saved.version) { setConflict(true); return false; }
    const byId = new Map(edits.map(s => [s.enrollment_id, s]));
    const previous = new Map(saved.students.map(s => [s.enrollment_id, s]));
    const merged = record.students.map(s => {
      const edited = byId.get(s.enrollment_id);
      return edited?.student_id === s.student_id ? { ...s, ...studentEdit(edited) } : s;
    });
    observedReport.current = latestQueryReport.current;
    setSaved(record);
    if (common === saved.common) setCommon(record.common);
    setStudents(merged.every((s, i) => s === record.students[i]) ? record.students : merged);
    setSelected(new Set(record.students.filter(s => selected.has(s.enrollment_id)
      && previous.get(s.enrollment_id)?.published_at === s.published_at
      && previous.get(s.enrollment_id)?.student_id === s.student_id).map(s => s.enrollment_id)));
    setRemovedDrafts(prior => [...prior, ...removed]);
    setError("명단에서 빠진 학생의 작성 내용은 따로 보관했습니다. 남은 학생과 내용을 확인한 뒤 다시 저장해 주세요.");
    return true;
  }
  async function execute(action: "save" | "preview" | "confirm" | "skip" | "reload") {
    if (lock.current || (action !== "reload" && (pendingRemainder || !form.current?.reportValidity()))) return;
    lock.current = true; setBusy(true); setError("");
    if (!pendingRemainder) setSuccess("");
    let savingReport = false;
    try {
      if (action === "reload") {
        if (pendingRemainder) await refreshRemainder(pendingRemainder);
        else await load(await api.read());
      } else if ((action === "confirm" || action === "skip") && preview) {
        if (action === "confirm") {
          const result = await api.confirm(preview.token);
          setUncertain(false);
          const published = preview.recipients.filter(r => r.eligible).map(r => r.enrollment_id);
          setAccepted(previous => new Set([...previous, ...published]));
          const excluded = preview.recipients.length - published.length;
          setSuccess([`학부모 알림톡 ${result.accepted_count}건이 접수되었습니다.`,
            excluded > 0 && `미리보기에서 제외된 ${excluded}명은 발송하지 않았습니다.`,
            "최종 결과는 발송 내역에서 확인하세요."].filter(Boolean).join(" "));
        }
        const reviewed = new Set(preview.recipients.map(r => r.enrollment_id));
        const remaining = new Map(students.filter(s => selected.has(s.enrollment_id) && !reviewed.has(s.enrollment_id))
          .map(s => [s.enrollment_id, s.published_at] as const));
        setPreview(undefined); setSelected(new Set());
        // A confirmed batch is final even if the roster read fails.
        try { await refreshRemainder(remaining); } catch {
          if (remaining.size) setPendingRemainder(remaining);
        }
      } else {
        savingReport = dirty;
        const previous = new Map(students.filter(s => selected.has(s.enrollment_id)).map(s => [s.enrollment_id, s.published_at]));
        const recipients = dirty
          ? await load(await api.save(saved.version, common, students.filter((s, i) => s !== saved.students[i]).map(studentEdit)), previous)
          : selected;
        savingReport = false;
        if (action === "preview") {
          if (!recipients.size) {
            setError("선택한 학생이 현재 수강생 명단에 없습니다. 발송할 학생을 다시 선택해 주세요.");
            return;
          }
          const ids = [...recipients].slice(0, MAX_PREVIEW_RECIPIENTS);
          const result = await api.preview(ids);
          const returned = new Set(result.recipients.map(r => r.enrollment_id));
          if (result.recipients.length !== ids.length || ids.some(id => !returned.has(id))) {
            setConflict(true);
            setError("선택한 학생과 미리보기 명단이 다릅니다. 최근 명단을 불러와 다시 확인해 주세요.");
            return;
          }
          setPreview(result);
          setViewId((result.recipients.find(r => r.eligible) ?? result.recipients[0])?.enrollment_id);
        } else {
          setSuccess("작성한 내용을 저장했습니다.");
        }
      }
    } catch (cause) {
      const status = isAxiosError(cause) ? cause.response?.status : undefined;
      if (status === 400 && savingReport) {
        try { if (await recoverRoster()) return; }
        catch { setError("명단을 다시 확인하지 못했습니다. 입력은 유지됩니다. 다시 저장해 주세요."); return; }
      }
      if (status === 409 && !preview) setConflict(true);
      if (status === 409 && action === "confirm") {
        const prior = new Map(students.filter(s => selected.has(s.enrollment_id)).map(s => [s.enrollment_id, s.published_at]));
        try { await load(await api.read(), prior); }
        catch { setSelected(new Set()); setPendingRemainder(prior); }
      }
      if (action === "confirm") {
        const unknown = !status || status >= 500;
        setUncertain(unknown);
        if (!unknown) setPreview(undefined);
      }
      setError(extractApiError(cause, action === "confirm" ? "접수 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요." : "처리하지 못했습니다. 입력 내용을 확인하고 다시 시도해 주세요."));
    } finally { lock.current = false; setBusy(false); }
  }
  const current = preview?.recipients.find(r => r.enrollment_id === viewId);
  const unsent = students.filter(s => !s.published_at && !accepted.has(s.enrollment_id));
  const changePick = (id: number) => setSelected(values => {
    const next = new Set(values);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <form ref={form} onSubmit={e => e.preventDefault()} className={styles.form}>
    {!preview && <fieldset disabled={busy || !!pendingRemainder} className={styles.plain}>
      <section className={styles.section}>
        <h3>반 공통 안내</h3>
        <p>이 차시의 모든 수업일이 함께 사용하는 내용입니다. 입력한 항목만 학부모에게 보냅니다.</p>
        <div className={styles.columns}>{(["이번 주", "다음 주"] as const).map((week, index) =>
          <div key={week}><h4>{week}</h4>{(Object.keys(commonFields) as (keyof Common)[]).slice(index * 3, index * 3 + 3).map(key =>
            <label key={key} className={styles.field}>{commonFields[key]}
              <textarea rows={2} maxLength={400} value={common[key]} onChange={e => { setCommon({ ...common, [key]: e.target.value }); setSuccess(""); }} />
            </label>)}</div>)}</div>
      </section>
      <section className={styles.section}>
        <h3>학생별 리포트</h3><p>숙제 이행률은 실제 수행한 비율입니다. 아직 확인하지 않은 값은 비워 두세요. 시험 점수와 공개된 평가 코멘트는 미리보기에 함께 표시됩니다. <Link className={styles.link} to={gradePath}>이 차시 성적 확인</Link></p>
        {students.length > 0 && <label className={styles.select}><input type="checkbox" checked={students.every(s => selected.has(s.enrollment_id))}
          onChange={e => setSelected(new Set(e.target.checked ? students.map(s => s.enrollment_id) : []))} />전체 선택 · {selected.size}명 선택</label>}
        {students.length > MAX_PREVIEW_RECIPIENTS && <p>한 번에 {MAX_PREVIEW_RECIPIENTS}명까지 미리보고 발송합니다.
          {selected.size > MAX_PREVIEW_RECIPIENTS && ` 이번에 ${MAX_PREVIEW_RECIPIENTS}명을 확인하고 접수한 뒤 남은 ${selected.size - MAX_PREVIEW_RECIPIENTS}명을 이어서 확인하세요.`}</p>}
        {students.length > MAX_PREVIEW_RECIPIENTS && unsent.length > 0 && unsent.length < students.length &&
          <Button onClick={() => setSelected(new Set(unsent.map(s => s.enrollment_id)))}>미접수 학생 {unsent.length}명만 선택</Button>}
        {!students.length && <p>이 수업에 배정된 학생이 없습니다. 차시 수강생과 선택한 수업일을 확인해 주세요.</p>}
        {students.map(student => <div key={student.enrollment_id} className={styles.student}>
          <div className={styles.studentHead}><label className={styles.select}><input type="checkbox" checked={selected.has(student.enrollment_id)}
            onChange={() => changePick(student.enrollment_id)} />{student.student_name}</label>
            {(student.published_at || accepted.has(student.enrollment_id)) && <small>이전 발송 접수됨</small>}
            {(student.exam_feedback?.trim() || student.homework_feedback?.trim() || student.completion_percent != null || Object.keys(student.dimensions).length > 0)
              && <small className={styles.written}>입력 있음</small>}
            <label className={styles.percent}>숙제 이행률 <input type="number" min="0" max="100" step="1" aria-label={student.student_name + " 숙제 이행률"} value={student.completion_percent ?? ""}
              onChange={e => editStudent(student.enrollment_id, { completion_percent: percentage(e.target.value) })} /> %</label></div>
          <details><summary>피드백 · 영역별 성취도 입력</summary>
            <div className={styles.columns}>{(["exam_feedback", "homework_feedback"] as const).map((key, index) =>
              <label key={key} className={styles.field}>{index ? "과제에서 보완할 점" : "시험에서 보완할 점"}
                <textarea maxLength={400} rows={2} value={student[key] ?? ""} onChange={e => editStudent(student.enrollment_id, { [key]: e.target.value })} />
              </label>)}</div>
            <details><summary>영역별 성취도 입력 (선택)</summary>
            <div className={styles.areas}>{areas.map(area => <label key={area} className={styles.field}>{area} (%)
              <input type="number" min="0" max="100" step="1" value={student.dimensions?.[area] ?? ""} onChange={e => {
                const dims = { ...student.dimensions }; const value = percentage(e.target.value);
                if (value === null) delete dims[area]; else dims[area] = value;
                editStudent(student.enrollment_id, { dimensions: dims });
              }} /></label>)}</div></details>
          </details>
        </div>)}
      </section>
    </fieldset>}
    {preview && <section className={styles.section}>
      <h3 ref={reviewTitle} tabIndex={-1}>보내기 전 학생별 확인</h3>
      <p>학생 {preview.eligible_count}명의 학부모에게 각각 보낼 문구입니다. 학생을 바꿔 개인 점수와 피드백을 확인하세요.</p>
      <label className={styles.field}>미리볼 학생<select value={viewId ?? ""} onChange={e => setViewId(Number(e.target.value))}>
        {preview.recipients.map(r => <option key={r.enrollment_id} value={r.enrollment_id}>{r.student_name}{r.eligible ? "" : " · 제외"}</option>)}
      </select></label>
      {current && <><strong>{current.student_name} 학부모</strong>{current.body && <pre className={styles.message}>{current.body}</pre>}</>}
      {preview.recipients.some(r => !r.eligible) && <ul>{preview.recipients.filter(r => !r.eligible).map(r => <li key={r.enrollment_id}>{r.student_name} · {r.reason}</li>)}</ul>}
    </section>}
    {removedDrafts.length > 0 && <details className={styles.section}>
      <summary>명단에서 빠진 학생의 미저장 입력 {removedDrafts.length}건</summary>
      <p>이 화면을 나가면 사라집니다. 필요한 내용은 복사해 두세요. 저장과 발송에는 포함되지 않습니다.</p>
      {removedDrafts.map((s, i) => <div key={i} className={styles.message}>
        <strong>{s.student_name}</strong>
        <p>시험 · {s.exam_feedback || "미입력"}</p><p>과제 · {s.homework_feedback || "미입력"}</p>
        <p>숙제 이행률 · {s.completion_percent == null ? "미입력" : s.completion_percent + "%"}</p>
        {Object.entries(s.dimensions).map(([key, value]) => <p key={key}>{key} · {value}%</p>)}
      </div>)}
      <Button disabled={busy} onClick={() => {
        if (window.confirm("따로 보관한 미저장 입력을 지울까요? 저장된 기록은 그대로 유지됩니다.")) setRemovedDrafts([]);
      }}>보관한 입력 지우기</Button>
    </details>}
    <div className={styles.controls}>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {success && <p role="status" className={styles.status}>{success}</p>}
    {pendingRemainder && <div role="alert"><p>남은 학생의 최근 발송 내역을 조회하지 못했습니다. 명단을 다시 확인해 주세요.</p>
      <Button disabled={busy} onClick={() => void execute("reload")}>남은 학생 다시 확인</Button></div>}
    {(accepted.size > 0 || students.some(s => s.published_at)) && <Link className={styles.link} to={historyPath}>발송 내역 보기</Link>}
    {conflict && <Button onClick={() => { if (window.confirm("내 입력을 버리고 최근 저장 내용을 불러올까요?")) void execute("reload"); }}>최근 저장 내용 불러오기</Button>}
    <div className={styles.actions}>{!preview && <small className={styles.count}>{selected.size}명 선택 · {dirty ? "저장 전" : "저장된 내용"}</small>}{preview ? <>
      <Button disabled={busy || uncertain} onClick={() => { setPreview(undefined); setError(""); }}>작성으로 돌아가기</Button>
      {!preview.eligible_count && selected.size > preview.recipients.length && <Button disabled={busy} onClick={() => void execute("skip")}>
        제외된 {preview.recipients.length}명 건너뛰기</Button>}
      <Button intent="primary" disabled={!preview.eligible_count || busy} onClick={() => void execute("confirm")}>{uncertain ? "같은 요청으로 결과 확인" : `학부모에게 ${preview.eligible_count}건 발송`}</Button>
    </> : <>
      <Button disabled={!dirty || busy || !!pendingRemainder} onClick={() => void execute("save")}>작성 내용 저장</Button>
      <Button intent="primary" disabled={!selected.size || busy || conflict || !!pendingRemainder} onClick={() => void execute("preview")}>{dirty ? "저장하고 미리보기" : "학생별 미리보기"}</Button>
    </>}</div>
    </div>
  </form>;
}
