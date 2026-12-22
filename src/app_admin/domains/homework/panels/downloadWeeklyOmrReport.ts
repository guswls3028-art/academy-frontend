import type { WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import { downloadBlob } from "@/shared/utils/safeDownload";
import { photoMarkCounts, photoMarks, weeklyChoiceLabel } from "@/shared/ui/assessment/weeklyOmrChoices";

export function downloadWeeklyOmrReport(state: WeeklyOmrStaffState, byQuestion: boolean) {
  const day = state.day;
  if (!day) return;
  const scores = state.rows.flatMap(({ response }) => response?.correct == null ? [] : [response.correct]).sort((a, b) => b - a);
  const ranks = new Map<number, number>();
  scores.forEach((score, index) => { if (!ranks.has(score)) ranks.set(score, index + 1); });
  const rows: (string | number)[][] = byQuestion ? [
    ["문항", "정답", "1번 선택", "2번 선택", "3번 선택", "4번 선택", "5번 선택", ...photoMarks.map((m) => m.label), "정답률 (%)"],
    ...state.distribution.map((choices, i) => [
      day.first_number + i, day.answer_key[i], ...choices, ...photoMarkCounts(state.rows, i),
      scores.length ? Math.round(100 * choices[Number(day.answer_key[i]) - 1] / scores.length) : "",
    ]),
  ] : [
    ["학생", "상태", "제출 차수", "직접 입력·사진 확인 답안", "틀린 문항", "맞힌 수", "총 문항", "석차", "달성"],
    ...state.rows.map(({ student_name, response }) => {
      const wrong = Array.from(response?.choices ?? "").flatMap((value, i) =>
        value === day.answer_key[i] ? [] : [day.first_number + i]);
      const correct = response?.correct;
      return [student_name, response == null ? "미제출" : response.late ? "지각" : "제출", response?.attempt ?? "",
        Array.from(response?.choices ?? "", weeklyChoiceLabel).join(" "), wrong.join(" "), correct ?? "", day.count,
        correct == null ? "" : ranks.get(correct) ?? "",
        response?.achieved == null ? "" : response.achieved ? "달성" : "미달성"];
    }),
  ];
  const csv = rows.map((row) => row.map((value) => {
    const text = String(value);
    const escaped = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + escaped.replace(/"/g, '""') + '"';
  }).join(",")).join("\r\n");
  downloadBlob(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }), `주간지-W${day.week}-D${day.day}-${byQuestion ? "문항통계" : "학생답안"}.csv`);
}
