import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useEffect, useState } from "react";
import { WeeklyPrint } from "./AcademyPrint";
import RoundStrip from "./RoundStrip";
import { createPortal, flushSync } from "react-dom";
import api from "@/shared/api/axios";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import type { WeeklyOmrReport } from "@/shared/api/contracts/weeklyOmr";
import styles from "./WeeklyOmr.module.css";

type Props = {
  week: number;
  homeworkId: number;
  enrollmentId: number;
  viewer: "staff" | "student";
  name?: string;
  load: () => Promise<WeeklyOmrReport>;
};

type Draft = { text: string; version: number } | null;

function useCommentEditor(homeworkId: number) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(data: WeeklyOmrReport) {
    if (!draft || saving || draft.version !== data.comment_version) return;
    setSaving(true);
    setStatus("");
    try {
      const updated = (await api.put<WeeklyOmrReport>('/homeworks/' + homeworkId + '/weekly-omr/report/', {
        enrollment_id: data.enrollment_id, comment: draft.text, comment_version: draft.version,
      })).data;
      client.setQueryData(assessmentKeys.report("staff", homeworkId, data.enrollment_id), updated);
      setDraft(current => current === draft ? null : current);
      setStatus("저장했습니다. 학생과 학부모가 이 차시의 코멘트를 볼 수 있습니다.");
      void client.invalidateQueries({ queryKey: assessmentKeys.weekly("staff") });
    } catch (error) {
      if ((error as {response?: {status:number}}).response?.status === 409) {
        setStatus("다른 선생님이 먼저 저장했습니다. 최신 내용을 확인해 주세요.");
        void client.invalidateQueries({ queryKey: assessmentKeys.weekly("staff") });
      } else setStatus("저장하지 못했습니다. 입력한 내용을 확인하고 다시 시도해 주세요.");
    } finally { setSaving(false); }
  }
  function edit(next: Draft) {
    setDraft(next);
    setStatus("");
  }
  return { draft, saving, status, edit, save };
}

type Editor = ReturnType<typeof useCommentEditor>;

function SessionComment({ data, editor }: { data: WeeklyOmrReport; editor: Editor }) {
  const { draft, saving, status, edit, save } = editor;
  const conflict = draft && draft.version !== data.comment_version;
  return <div className={styles.day}>
    <label>차시별 코멘트 · 학생과 학부모에게 공개
      <textarea className={styles.comment} rows={4} maxLength={2000} value={draft?.text ?? data.comment ?? ""}
        disabled={saving} onChange={e => edit({ text: e.target.value, version: draft?.version ?? data.comment_version })} />
    </label>
    {conflict && <div role="alert">최신 내용 · {data.comment || "내용 없음"}
      <button type="button" disabled={saving} onClick={() => edit(null)}>최신 내용 불러오기</button>
      <button type="button" disabled={saving} onClick={() => edit({ ...draft, version: data.comment_version })}>내 수정본으로 계속</button></div>}
    <div><button type="button" className={styles.retry} disabled={!draft || saving || !!conflict} onClick={() => void save(data)}>
      {saving ? "저장 중…" : "코멘트 저장"}</button></div>
    <span role="status">{status}</span>
  </div>;
}

function Report({ homeworkId, enrollmentId, viewer, name, load, editor }: Props & { editor: Editor }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const finish = () => setPrinting(false);
    window.addEventListener("afterprint", finish);
    return () => window.removeEventListener("afterprint", finish);
  }, [printing]);
  const result = useQuery({
    queryKey: assessmentKeys.report(viewer, homeworkId, enrollmentId),
    queryFn: load,
    refetchOnMount: "always",
  });
  const data = result.data;
  if (result.isError) return <div role="alert">주간 분석표를 불러오지 못했습니다.{" "}
    <button type="button" className={styles.retry} onClick={() => void result.refetch()}>분석표 다시 불러오기</button></div>;
  if (!data) return <p role="status">분석표를 불러오는 중…</p>;
  const graded = data.days.filter((day) => day.correct !== null);
  const correct = graded.reduce((sum, day) => sum + (day.correct ?? 0), 0);
  const total = graded.reduce((sum, day) => sum + day.count, 0);
  const content = <div className={styles.report}>
    <h4>{name && `${name} · `}{data.lecture} · Week {data.week}</h4>
    <RoundStrip rounds={data.rounds} weekly />
    <dl className={styles.reportSummary}>
      <div><dt>채점 완료</dt><dd>{graded.length} / {data.days.length} Day</dd></div>
      <div><dt>맞힌 문항</dt><dd>{total ? `${correct} / ${total}` : "—"}</dd></div>
      <div><dt>주간 정답률</dt><dd>{total ? `${Math.round(1000 * correct / total) / 10}%` : "—"}</dd></div>
    </dl>
    <div className={styles.ledger}><table>
      <caption>Day별 성취도</caption>
      <thead><tr><th scope="col">과제</th><th scope="col">맞힌 수</th><th scope="col">정답률</th><th scope="col">반 평균</th></tr></thead>
      <tbody>{data.days.map((day) => <tr key={day.homework_id}>
        <th scope="row">Day {day.day}<small>{day.title}</small></th><td>{day.correct == null ? "미채점" : `${day.correct}/${day.count}`}</td>
        <td>{day.personal_pct == null ? "—" : `${day.personal_pct}%`}</td><td>{day.class_average_pct == null ? "—" : `${day.class_average_pct}%`}</td>
      </tr>)}</tbody>
    </table></div>
    {graded.length > 0 ? <>
      <div><h4>유형별 성취도</h4>
        <ul>{data.types.map((type) => <li key={type.question_type}>{type.question_type || "유형 미지정"} · {type.correct}/{type.attempted}문항 정답</li>)}</ul>
        {data.weak_types.length > 0 && <p><strong>집중 복습</strong> · {data.weak_types.join(" · ")}</p>}
      </div>
      <div><h4>오답 문항</h4>
        {data.wrong.length ? <ul>{data.wrong.map((q) => <li key={`${q.homework_id}-${q.number}`}>Day {q.day} · {q.number}번 · {q.question_type || "유형 미지정"}</li>)}</ul> : <p>채점된 과제에서 모든 문항을 맞혔습니다.</p>}
      </div>
    </> : <p>답안 채점이 끝나면 유형별 성취도와 오답을 확인할 수 있습니다.</p>}
    {data.comment && <div className={styles.commentText}><h4>선생님 코멘트</h4>{data.comment}</div>}
  </div>;
  return <>{content}
    {viewer === "staff" && <SessionComment data={data} editor={editor} />}<button type="button" className={styles.retry} onClick={() => {
    flushSync(() => setPrinting(true));
    window.print();
  }}>주간 분석표 인쇄·PDF 저장</button>
    {printing && createPortal(<article className={styles.printSheet}><WeeklyPrint data={data} name={name} /></article>, document.body)}
  </>;
}

export default function WeeklyOmrReportDetails(props: Props) {
  return <Disclosure key={`${props.viewer}-${props.homeworkId}-${props.enrollmentId}`} {...props} />;
}

function Disclosure(props: Props) {
  const [open, setOpen] = useState(false);
  // Closing a report or retrying a failed refresh must not discard unsaved staff feedback.
  const editor = useCommentEditor(props.homeworkId);
  return <details className={styles.disclosure} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>Week {props.week} 주간 분석표{!open && editor.draft && (editor.saving ? " · 코멘트 저장 중" : " · 코멘트 작성 중")}</summary>
    {open && <Report {...props} editor={editor} />}
  </details>;
}
