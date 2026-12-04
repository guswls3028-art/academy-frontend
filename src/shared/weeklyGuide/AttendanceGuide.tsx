import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { AttendancePlan, GuideApi, Preview } from "./api";
import { isAxiosError } from "axios";
import { weeklyGuideQueryKeys } from "./queryKeys";
import styles from "./WeeklyGuide.module.css";

export default function AttendanceGuide({ api, queryKey, rosterPath, historyPath, onDirty }: { historyPath: string; onDirty: (dirty: boolean) => void; api: GuideApi; queryKey: string[]; rosterPath: string }) {
  const client = useQueryClient();
  const attendanceKey = weeklyGuideQueryKeys.attendance(queryKey);
  const query = useQuery({ queryKey: attendanceKey, queryFn: ({ signal }) => api.attendance(signal), retry: false, refetchOnWindowFocus: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<{ time: string; version: number }>();
  const [setupOpen, setSetupOpen] = useState<boolean>();
  const [saved, setSaved] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [uncertain, setUncertain] = useState(false);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => { onDirty(Boolean(draft) || uncertain || saving); return () => onDirty(false); }, [draft, uncertain, saving, onDirty]);
  const [view, setView] = useState(0);
  const plan = query.data;
  async function sendRemaining() {
    setSaving(true); setError(""); setSaved("");
    try {
      if (!preview) {
        const result = await api.previewAttendance();
        setView(0); setPreview(result);
      } else {
        const result = await api.confirmAttendance(preview.token);
        setUncertain(false); setPreview(undefined);
        setAccepted(result.accepted_count > 0);
        setSaved(`학부모 출결 알림 ${result.accepted_count}건이 접수되었습니다.`);
        await query.refetch();
      }
    } catch (cause) {
      const status = isAxiosError(cause) ? cause.response?.status : undefined;
      setUncertain(Boolean(preview) && (!status || status >= 500));
      if (status && status < 500) setPreview(undefined);
      setError(extractApiError(cause, "출결 알림을 처리하지 못했습니다. 다시 확인해 주세요."));
    } finally { setSaving(false); }
  }
  async function configure(before: AttendancePlan, enabled: boolean) {
    setSaving(true); setError(""); setSaved("");
    try {
      const updated = await api.configure(enabled, draft?.time ?? before.default_time, draft?.version ?? before.version);
      // An older GET must not overwrite the committed rule and version returned by this PUT.
      await client.cancelQueries({ queryKey: attendanceKey, exact: true });
      client.setQueryData(attendanceKey, updated);
      setDraft(undefined); setSaved(updated.enabled ? "이 강의 출결 알림 시간을 저장했습니다." : "이 강의의 자동 발송을 껐습니다.");
    } catch (cause) { setError(extractApiError(cause, "설정을 저장하지 못했습니다. 현재 설정을 다시 확인해 주세요.")); }
    finally { setSaving(false); }
  }
  return <section className={styles.section}><h3>출결 안내</h3>
    <p>출석부에서 먼저 상태를 체크하세요. 자동 발송을 켜면 수업 시작 1시간 후에 확인된 입실·결석을 학부모에게 알립니다. 미체크 학생은 제외됩니다.</p>
    <Link className={styles.link} to={rosterPath}>이 수업 출석부 열기</Link>
    {query.isPending && <p role="status">출결 예약을 확인하고 있습니다.</p>}
    {query.isError && <p role="alert">{extractApiError(query.error, "출결 예약을 불러오지 못했습니다.")} <Button onClick={() => void query.refetch()}>다시 조회</Button></p>}
    {plan && <><div className={styles.summary}><strong>이 강의 자동 발송 {plan.enabled ? "켜짐" : "꺼짐"}</strong>
      <span>{plan.detail}</span>{plan.due_at && <span>수업 기준 발송 시각 · {new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(new Date(plan.due_at))}</span>}
      <span>발송 대상 상태 {plan.checked}명 · 미체크 {plan.unchecked}명 · 접수 {plan.accepted}건</span></div>
      <details open={setupOpen ?? (!plan.enabled && !plan.default_time)} onToggle={event => setSetupOpen(event.currentTarget.open)}><summary>이 강의 자동 발송 설정</summary>
        <p>수업일이나 반에 등록된 시작 시각을 우선합니다. 시각이 없는 차시에 사용할 기본 시각을 입력하고 자동 발송을 켜세요.</p>
        <label className={styles.field}>기본 수업 시작 시각<input type="time" disabled={saving} value={draft?.time ?? plan.default_time} onChange={e => setDraft({ time: e.target.value, version: plan.version })} /></label>
        <div className={styles.actions}>{plan.enabled && <Button disabled={saving} onClick={() => void configure(plan, false)}>자동 발송 끄기</Button>}
          <Button intent="primary" disabled={saving || !(draft?.time ?? plan.default_time)} onClick={() => void configure(plan, true)}>{plan.enabled ? "시각 저장" : "이 강의 자동 발송 켜기"}</Button></div>
      </details>
      {preview && <div className={styles.section}><h4>학부모 출결 문구 확인</h4>
        {preview.recipients.length ? <><label className={styles.field}>미리볼 학생<select value={view} onChange={e => setView(Number(e.target.value))}>
          {preview.recipients.map((r, i) => <option key={r.enrollment_id} value={i}>{r.student_name}{r.eligible ? "" : " · 제외"}</option>)}</select></label>
          <pre className={styles.message}>{preview.recipients[view]?.body}</pre>
          <p>{preview.recipients[view]?.reason}</p></> : <p>새로 보낼 출결이 없습니다. 출석부의 미체크 상태와 이미 접수된 건수를 확인하세요.</p>}
      </div>}
      <div className={styles.actions}>
        {preview && <Button disabled={saving || uncertain} onClick={() => setPreview(undefined)}>돌아가기</Button>}
        <Button disabled={saving || Boolean(preview && !preview.eligible_count)} intent="primary" onClick={() => void sendRemaining()}>
          {uncertain ? "같은 요청으로 결과 확인" : preview ? `학부모에게 ${preview.eligible_count}건 발송` : "남은 출결 미리보기"}</Button>
      </div>
</>}
    {error && <p role="alert" className={styles.error}>{error} <Button onClick={() => { setDraft(undefined); void query.refetch(); }}>현재 설정 확인</Button></p>}
    {saved && <p role="status">{saved}</p>}
    {accepted && <Link className={styles.link} to={historyPath}>발송 내역 보기</Link>}
  </section>;
}
