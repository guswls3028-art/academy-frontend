import { fetchQuestionsByExam } from "@admin/domains/exams/api/question.api";
import { answerKeyRows, fetchAnswerKeyByExam } from "@admin/domains/exams/api/answerKey.api";

export async function currentSheetKey(examId: number) {
  const [questions, keys] = await Promise.all([fetchQuestionsByExam(examId), fetchAnswerKeyByExam(examId)]);
  const list = [...questions.data].sort((a,b)=>a.number-b.number);
  const rows = answerKeyRows(keys);
  if(rows.length!==1 || list.length!==30 || list.some((q,i)=>q.question_kind !== "choice" || q.number!==i+1))
    throw new Error("1~30번 객관식 문항과 정답을 먼저 등록하세요.");
  const correct = list.map(q=>String(rows[0].answers[String(q.id)]??""));
  if(correct.some(v=>!/^[1-5]$/.test(v))) throw new Error("한 문항에 정답 하나가 있는 5지선다 시험만 지원합니다.");
  return {correct, revision: JSON.stringify([rows[0].updated_at,list.map(q=>q.id),correct])};
}
