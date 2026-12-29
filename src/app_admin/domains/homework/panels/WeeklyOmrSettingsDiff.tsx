import type { WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";

type StaffDay = NonNullable<WeeklyOmrStaffState["day"]>;

export function WeeklyOmrSettingsDiff({ values, latest }: { values: FormData; latest: StaffDay }) {
  const rows: string[][] = [];
  function compare(field: string, mine: string, saved: string) {
    if (mine !== saved) rows.push([field, mine || "—", saved || "—"]);
  }
  const text = (name: string) => String(values.get(name) ?? "");
  compare("주차", text("week"), String(latest.week));
  compare("Day", text("day"), String(latest.day));
  compare("시작 번호", text("first_number"), String(latest.first_number));
  compare("달성 기준 (%)", text("threshold"), String(latest.threshold));
  compare("온라인 제출", values.has("online") ? "허용" : "마감", latest.online ? "허용" : "마감");

  // Match printed question numbers even if a teacher resized an unanswered Day.
  const first = Number(text("first_number"));
  const key = text("answer_key").replace(/\s/g, "");
  const labels = text("question_types").split(/\r?\n/);
  const numbers = new Set([
    ...Array.from(key, (_, i) => first + i),
    ...Array.from(latest.answer_key, (_, i) => latest.first_number + i),
  ]);
  for (const number of [...numbers].sort((a, b) => a - b)) {
    const mine = number - first;
    const saved = number - latest.first_number;
    compare(`${number}번 정답`, key[mine] ?? "", latest.answer_key[saved] ?? "");
    compare(`${number}번 유형`, labels[mine] ?? "", latest.question_types?.[saved] ?? "");
  }
  if (!rows.length) return <p>내 입력과 최신 설정이 같습니다.</p>;
  return <div className={styles.differences} tabIndex={0} role="region" aria-label="변경된 설정">
    <table aria-label="설정 차이">
      <caption>서로 다른 항목 {rows.length}개</caption>
      <thead><tr><th scope="col">항목</th><th scope="col">내 입력</th><th scope="col">최신 저장</th></tr></thead>
      <tbody>{rows.map(([field, mine, saved]) => <tr key={field}>
        <th scope="row">{field}</th><td>{mine}</td><td>{saved}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
