import api from "@/shared/api/axios";
import { readCatalog, readLinks } from "@admin/domains/exams/public/questionTypes";
import { fetchAdminExamResultDetail } from "../api/adminExamResultDetail";
import { choiceAnswerSets } from "../utils/choiceAnswerMatching";

// Teacher labels can include free-form source references. Only send recognized skill words.
const SKILLS = /빈칸|주제|요지|제목|목적|주장|어법|어휘|문법|순서|삽입|요약|무관|일치|추론|듣기|독해|영작|문맥|심경|분위기|함축|시제|철자|문장 구조|독서|문학|비문학|방정식|이차함수|함수|확률|통계|도형|수열|미분|적분|벡터|수학|영어|과학|국어|물리|화학|생명과학|지구과학/;
const choices = (value: string) => choiceAnswerSets(value).map(set => set.join(",")).join(" 또는 ");

async function confirmedTypes(examId: number) {
  const [catalog, links] = await Promise.all([readCatalog(), readLinks(examId)]);
  const definitions = new Map(catalog.items.map((row) => [row.id, row]));
  const groups = new Map<number, number>();
  const skills = new Map<number, { number: number; label: string }>();
  for (const link of links.questions) {
    if (!link.type_id) continue;
    const definition = definitions.get(link.type_id);
    if (!definition) continue;
    // Never include a free-form label, source, school, contact or catalog ID.
    const words = [definition.subject, definition.unit, definition.name]
      .map((value) => value?.match(SKILLS)?.[0]).filter(Boolean);
    if (!groups.has(definition.id)) groups.set(definition.id, groups.size + 1);
    skills.set(link.question_id, {
      number: link.question_number,
      label: [`유형 ${groups.get(definition.id)}`, ...new Set(words)].join(" "),
    });
  }
  return skills;
}

type FeedbackContext = {
  history: { numbers: number[]; exams: number; correct: number; wrong: number; partial: number }[];
  references: string[];
};

export async function loadExamFeedback(examId: number, enrollmentId: number, includeReviewLabels = false) {
  const [detail, confirmed, settings, context] = await Promise.all([
    fetchAdminExamResultDetail(examId, enrollmentId),
    confirmedTypes(examId).catch(() => null),
    includeReviewLabels ? api.get<{ enabled: boolean; questions: { id: number; label: string }[] }>(
      `/results/admin/exams/${examId}/review-report/settings/`,
    ).then(({ data }) => data).catch(() => null) : null,
    api.get<FeedbackContext>(`/results/admin/exams/${examId}/enrollments/${enrollmentId}/feedback-context/`)
      .then(({ data }) => data).catch(() => null),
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
  const partial: number[] = [];
  const byType = new Map<string, { wrong: number[]; partial: number[]; correct: number[] }>();
  const lines: string[] = [];
  const graded = new Set<number>();
  for (const item of detail.items) {
    const q = questions.get(item.question_id);
    const number = item.question_number ?? q?.number;
    if (number == null || !Number.isInteger(number) || item.grading_status === "pending" ||
        item.score == null || !Number.isFinite(item.score) || !Number.isFinite(item.max_score)) continue;
    const kind = item.question_kind ?? q?.kind;
    if (item.max_score <= 0 || item.score < 0 || item.score > item.max_score) continue;
    const assigned = confirmed?.get(item.question_id);
    const skill = assigned?.number === number ? assigned.label : skills.get(item.question_id);
    const fields = [`${number}번`, skill, `${item.score}/${item.max_score}점`];
    const status = item.score > 0 && item.score < item.max_score ? "partial"
      : item.is_correct === true ? "correct" : item.is_correct === false ? "wrong" : null;
    if (status && skill) {
      const group = byType.get(skill) ?? { wrong: [] as number[], partial: [] as number[], correct: [] as number[] };
      group[status].push(number);
      byType.set(skill, group);
    }
    if (status === "correct") strengths.push(number);
    if (status === "wrong") weaknesses.push(number);
    if (status === "partial") partial.push(number);
    if (status) graded.add(number);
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
    partial.length && `부분점수 문항 ${partial.join(", ")}`,
    ...Array.from(byType, ([label, group]) => [
      label,
      group.correct.length && `정답 ${group.correct.join(", ")}번`,
      group.wrong.length && `오답 ${group.wrong.join(", ")}번`,
      group.partial.length && `부분점수 ${group.partial.join(", ")}번`,
    ].filter(Boolean).join(" · ")),
    !byType.size && "확인된 문항 유형이 없어 점수와 응답만 사용합니다.",
    ...lines,
  ].filter(Boolean).join("\n");
  if (summary.length > 8000) throw new Error("분석할 문항이 너무 많습니다. 문항 수가 적은 시험을 선택해 주세요.");
  // A reference stays outside the submitted summary until the teacher explicitly reviews it.
  const history = context?.history.filter(item => item.numbers.length && item.numbers.every(n => graded.has(n)))
    .map(item => `이번 ${item.numbers.join(", ")}번과 같은 유형 · 이전 시험 ${item.exams}회에서 정답 ${item.correct}문항, 오답 ${item.wrong}문항, 부분점수 ${item.partial}문항`) ?? [];
  const combined = [...history, summary].join("\n");
  const fits = combined.length <= 8000;
  const notice = !context ? "이전 시험과 등록 해설을 불러오지 못했습니다. 이번 성적으로 작성하거나 창을 다시 열어 주세요."
    : !fits ? "전송할 내용이 길어 이번 시험만 포함했습니다."
    : history.length ? "같은 수강생의 이전 시험 최대 5회에서 유형이 일치하는 문항을 포함했습니다."
    : "비교할 이전 문항이 없어 이번 시험만 포함했습니다.";
  return { summary: fits ? combined : summary, reference: context?.references.join("\n") ?? "", notice };
}
