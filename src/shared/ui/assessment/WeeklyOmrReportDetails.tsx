import { useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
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

function Report({ homeworkId, enrollmentId, viewer, name, load }: Props) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const finish = () => setPrinting(false);
    window.addEventListener("afterprint", finish);
    return () => window.removeEventListener("afterprint", finish);
  }, [printing]);
  const result = useQuery({
    queryKey: ["weekly-omr-report", viewer, homeworkId, enrollmentId],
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
  </div>;
  return <>{content}<button type="button" className={styles.retry} onClick={() => {
    flushSync(() => setPrinting(true));
    window.print();
  }}>주간 분석표 인쇄·PDF 저장</button>
    {printing && createPortal(<article className={styles.printSheet}><h1>주간지 학습 분석표</h1>{content}</article>, document.body)}
  </>;
}

export default function WeeklyOmrReportDetails(props: Props) {
  const [open, setOpen] = useState(false);
  return <details className={styles.disclosure} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>Week {props.week} 주간 분석표</summary>
    {open && <Report {...props} />}
  </details>;
}
