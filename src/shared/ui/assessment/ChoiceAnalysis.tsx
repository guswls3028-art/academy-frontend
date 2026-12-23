import type { ChoiceAnalysisData } from "@/shared/api/contracts/choiceAnalysis";
import styles from "./ChoiceAnalysis.module.css";

export default function ChoiceAnalysis({ data, score, student = false }: {
  data: ChoiceAnalysisData; score?: number | null; student?: boolean;
}) {
  const grade = score == null ? undefined : data.grade_boundaries.find(row => score >= row.min_score);
  return (
    <div className={styles.summary}>
      {data.grade_boundaries.length > 0 && (
        <section aria-label="등급컷">
          <strong>원점수 등급컷{grade && ` · 내 등급 ${grade.label}`}</strong>
          <ul className={styles.grades}>
            {data.grade_boundaries.map(row => (
              <li key={row.label} data-current={row === grade}>
                <b>{row.label}</b> {row.min_score}점 이상
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.items.length > 0 && <>
        <p>1차 응답자 중 각 선지를 선택한 비율입니다. 무응답을 포함하고 복수 응답은 선택한 선지마다 세므로 합이 100%와 다를 수 있습니다.</p>
        {student && <p>개별 학생의 답을 추정할 수 있는 문항은 표시하지 않습니다.</p>}
        <ol className={styles.items} aria-label="문항별 선지 분포">
          {data.items.map(item => (
            <li key={item.question_id}>
              <div className={styles.header}>
                <strong>{item.question_number}번 · {item.respondents}명</strong>
                <span>무응답 {item.blank} · 복수 {item.multiple} · 기타 {item.other}</span>
              </div>
              <div className={styles.options}>
                {item.marks.map((count, index) => {
                  const rate = item.respondents ? Math.round(count * 1000 / item.respondents) / 10 : null;
                  return <div key={index}>
                    <span>{index + 1}번</span>
                    <i aria-hidden="true"><i style={{ width: `${rate ?? 0}%` }} /></i>
                    <b>{rate == null ? "–" : `${rate}%`}</b>
                    <small>{count}명</small>
                  </div>;
                })}
              </div>
            </li>
          ))}
        </ol>
      </>}
    </div>
  );
}
