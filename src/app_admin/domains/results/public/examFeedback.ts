import api from "@/shared/api/axios";
import { fetchAdminExamResultDetail } from "../api/adminExamResultDetail";
import { choiceAnswerSets } from "../utils/choiceAnswerMatching";

// Teacher labels can include free-form source references. Only send recognized skill words.
const SKILLS = /빈칸|주제|요지|제목|목적|주장|어법|어휘|문법|순서|삽입|요약|무관|일치|추론|듣기|독해|영작|문맥|심경|분위기|함축/;
const choices = (value: string) => choiceAnswerSets(value).map(set => set.join(",")).join(" 또는 ");

export async function loadExamFeedback(examId: number, enrollmentId: number, includeReviewLabels = false): Promise<string> {
  const [detail, settings] = await Promise.all([
    fetchAdminExamResultDetail(examId, enrollmentId),
    includeReviewLabels ? api.get<{ enabled: boolean; questions: { id: number; label: string }[] }>(
      `/results/admin/exams/${examId}/review-report/settings/`,
    ).then(({ data }) => data).catch(() => null) : null,
  ]);
  if (detail.target_id !== examId || detail.enrollment_id !== enrollmentId || detail.is_provisional ||
      detail.grading_status === "subjective_pending" || detail.manual_review?.required || !detail.items?.length) {
    throw new Error("채점이 끝난 문항별 성적이 필요합니다. 성적을 확인한 뒤 다시 시도해 주세요.");
  }
  const skills = new Map(settings?.enabled ? settings.questions.map(({ id, label }) =>
    [id, label.split("|")[0].match(SKILLS)?.[0]] as const) : []);
  const questions = new Map(detail.questions?.map(q => [q.question_id, q]));
  const strengths: number[] = [];
  const weaknesses: number[] = [];
  const lines: string[] = [];
  for (const item of detail.items) {
    const q = questions.get(item.question_id);
    const number = item.question_number ?? q?.number;
    if (number == null || !Number.isInteger(number) || item.grading_status === "pending" ||
        item.score == null || !Number.isFinite(item.score) || !Number.isFinite(item.max_score)) continue;
    const kind = item.question_kind ?? q?.kind;
    const fields = [`${number}번`, skills.get(item.question_id), `${item.score}/${item.max_score}점`];
    if (item.is_correct === true) strengths.push(number);
    if (item.is_correct === false) weaknesses.push(number);
    if (kind === "choice") {
      const selected = choices(item.answer);
      const key = choices(item.correct_answer ?? detail.correct_answers?.[String(item.question_id)] ?? "");
      fields.push("선택형", selected && `응답 ${selected}`, key && `정답 ${key}`);
    } else if (kind === "essay") fields.push("서술형");
    lines.push(fields.filter(Boolean).join(" "));
  }
  if (!lines.length) throw new Error("문항별 채점 결과를 확인한 뒤 다시 시도해 주세요.");
  const summary = [
    strengths.length && `강점 · 맞힌 문항 ${strengths.join(", ")}`,
    weaknesses.length && `복습할 문항 ${weaknesses.join(", ")}`,
    !settings && "유형 설정을 불러오지 못해 문항별 성적만 표시합니다.",
    ...lines,
  ].filter(Boolean).join("\n");
  if (summary.length > 8000) throw new Error("분석할 문항이 너무 많습니다. 문항 수가 적은 시험을 선택해 주세요.");
  return summary;
}
