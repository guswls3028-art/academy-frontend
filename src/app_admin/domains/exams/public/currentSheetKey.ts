import { fetchOMRDefaults } from "../api/omr.api";
import { fetchQuestionsByExam } from "../api/question.api";
import { answerKeyRows, fetchAnswerKeyByExam } from "../api/answerKey.api";

export async function currentSheetKey(examId: number) {
  const [questions, keys] = await Promise.all([fetchQuestionsByExam(examId), fetchAnswerKeyByExam(examId)]);
  const list = [...questions.data].sort((a,b)=>a.number-b.number);
  const rows = answerKeyRows(keys);
  // Older regular exams leave the kind empty and store the split on the OMR sheet.
  const defaults = list.some(q => q.question_kind == null) ? await fetchOMRDefaults(examId) : null;
  const kind = (i: number) => list[i].question_kind ?? defaults?.question_types?.[i]
    ?? (i < (defaults?.mc_count ?? 0) ? "choice" : "essay");
  if(rows.length!==1 || list.length!==30 || list.some((q,i)=>kind(i) !== "choice" || q.number!==i+1))
    throw new Error("1~30번 객관식 문항과 정답을 먼저 등록하세요.");
  const correct = list.map(q=>String(rows[0].answers[String(q.id)]??""));
  if(correct.some(v=>!/^[1-5]$/.test(v))) throw new Error("한 문항에 정답 하나가 있는 5지선다 시험만 지원합니다.");
  return {correct, revision: JSON.stringify([rows[0].updated_at,list.map(q=>[q.id,q.score]),correct])};
}
