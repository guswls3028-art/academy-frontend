// PATH: src/app_teacher/domains/exams/api.ts
// 시험/과제 API — 기존 admin API 재사용
import api from "@/shared/api/axios";
import { expectedUpdatedAtHeaders } from "@/shared/api/optimisticConcurrency";
import { isApiRecord } from "@/shared/api/response";
import { fetchAssessmentPages } from "@/shared/api/contracts/assessmentPages";
import { fetchHomeworkSubmissionRecords } from "@admin/domains/submissions/api/adminHomeworkSubmissions.api";

/** 선생님이 담당하는 운영 시험 목록 (최근순) */
export async function fetchExams(params?: { session_id?: number; lecture_id?: number; exam_type?: "regular" | "template" }) {
  return fetchAssessmentPages("/exams/", params);
}

/** 시험 상세 */
export async function fetchExam(examId: number) {
  const res = await api.get(`/exams/${examId}/`);
  return res.data;
}

/**
 * 시험 결과(제출) 목록 — ExamDetailPage 채점 워크플로 전용 (row.id / row.score schema).
 * 사이드바 ResultsPage 등 enrollment_id 기반 schema 가 필요한 경우엔
 *  app_teacher/domains/results/statsApi.ts 의 fetchExamResults 사용.
 */
export async function fetchExamResults(examId: number) {
  const res = await api.get("/results/", { params: { exam: examId, page_size: 200 } });
  const raw = res.data;
  return Array.isArray(raw?.results) ? raw.results : Array.isArray(raw) ? raw : [];
}

/** 숙제 목록 (세션 기반) */
export async function fetchHomeworks(params?: { session_id?: number; homework_type?: "regular" | "template" }) {
  return fetchAssessmentPages("/homeworks/", params);
}

/** 숙제 상세 */
export async function fetchHomework(homeworkId: number) {
  const res = await api.get(`/homeworks/${homeworkId}/`);
  return res.data;
}

/** 숙제 제출 목록 */
export async function fetchHomeworkSubmissions(homeworkId: number, enrollmentId?: number) {
  return fetchHomeworkSubmissionRecords(homeworkId, enrollmentId);
}

export async function fetchHomeworkSubmissionPreview(homeworkId: number, mediaId: string) {
  const res = await api.get(
    `/submissions/submissions/homework/${homeworkId}/media/${encodeURIComponent(mediaId)}/preview/`,
  );
  return res.data as {
    url: string;
    media_kind: "image" | "video";
    mime_type: string;
    original_filename: string;
    expires_in: number;
  };
}

/* ─── Exam CRUD ─── */
export async function createTemplateExam(payload: { title: string; subject?: string; description?: string }) {
  const res = await api.post("/exams/", { ...payload, exam_type: "template" });
  return res.data;
}

export async function createRegularExam(payload: { title: string; template_exam_id?: number; session_id?: number; description?: string }) {
  const res = await api.post("/exams/", { ...payload, exam_type: "regular" });
  return res.data;
}

export async function updateExam(
  examId: number,
  payload: Record<string, unknown>,
  expectedUpdatedAt: string,
) {
  const res = await api.patch(`/exams/${examId}/`, payload, {
    headers: expectedUpdatedAtHeaders(expectedUpdatedAt),
  });
  return res.data;
}

export async function deleteExam(examId: number) {
  await api.delete(`/exams/${examId}/`);
}

/* ─── Templates ─── */
export async function fetchTemplates() {
  const res = await api.get("/exams/", { params: { exam_type: "template", page_size: 200 } });
  const raw = res.data;
  return Array.isArray(raw?.results) ? raw.results : Array.isArray(raw) ? raw : [];
}

/** 템플릿과 적용 강의 사용 현황. */
export type TeacherTemplateWithUsage = {
  id: number;
  title?: string | null;
  name?: string | null;
  subject?: string | null;
  category?: string | null;
  used_lectures?: TeacherTemplateUsage[];
  usages?: TeacherTemplateUsage[];
  applied_lectures?: TeacherTemplateUsage[];
};

export type TeacherTemplateUsage = {
  id?: number | string | null;
  lecture_id?: number | null;
  lecture_title?: string | null;
  lecture_name?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
};

async function readTemplateUsage(domain: "exams" | "homeworks"): Promise<TeacherTemplateWithUsage[]> {
  const { data } = await api.get<unknown>(`/${domain}/templates/with-usage/`);
  const rows = isApiRecord(data) ? data.results ?? data.items : data;
  if (!Array.isArray(rows) || rows.some(row => !isApiRecord(row) || !Number.isSafeInteger(row.id))) {
    throw new Error("템플릿 목록을 확인할 수 없습니다. 다시 조회해 주세요.");
  }
  return rows;
}

export const fetchTemplatesWithUsage = () => readTemplateUsage("exams");
export const fetchHomeworkTemplatesWithUsage = () => readTemplateUsage("homeworks");

/* ─── Score entry (결과 등록/수정) ─── */
export async function updateResult(resultId: number, payload: { score?: number; is_pass?: boolean }) {
  const res = await api.patch(`/results/${resultId}/`, payload);
  return res.data;
}

/* ─── Homework CRUD ─── */
export async function createHomework(payload: { title: string; session?: number; max_score?: number; description?: string }) {
  const res = await api.post("/homeworks/", { ...payload, session_id: payload.session });
  return res.data;
}

export async function deleteHomework(homeworkId: number) {
  await api.delete(`/homeworks/${homeworkId}/`);
}

/* ─── OMR ─── */
export type OMRDefaults = {
  auto_apply_supported?: boolean;
  essay_score_marks?: boolean;
  print_by_default?: boolean;
  choice_question_numbers?: number[];
  essay_question_numbers?: number[];
  exam_title: string;
  lecture_name: string;
  session_name: string;
  mc_count: number;
  essay_count: number;
  include_optional_essay_area: boolean;
  can_include_optional_essay_area: boolean;
  n_choices: number;
  logo_url: string | null;
};

export type OMRParams = {
  essay_score_grid?: "auto" | "exam" | "paper";
  choice_question_numbers?: number[];
  essay_question_numbers?: number[];
  exam_title?: string;
  lecture_name?: string;
  session_name?: string;
  mc_count: number;
  essay_count: number;
  include_optional_essay_area: boolean;
  n_choices: number;
};

export async function fetchOMRDefaults(examId: number): Promise<OMRDefaults> {
  const { data } = await api.get<OMRDefaults>(`/exams/${examId}/omr/defaults/`);
  return data;
}

export async function downloadOMRPdf(examId: number, params: OMRParams, filename?: string): Promise<void> {
  const { data } = await api.post(`/exams/${examId}/omr/pdf/`, params, { responseType: "blob", timeout: 5 * 60_000 });
  const { downloadBlob } = await import("@/shared/utils/safeDownload");
  downloadBlob(data as Blob, `${filename || params.exam_title || "OMR"}_OMR.pdf`);
}

/** OMR 스캔 업로드 — 학생 제출 생성 */
export async function submitOMR(examId: number, payload: {
  enrollment_id: number;
  sheet_id?: string;
  file_key?: string;
  file?: File;
}): Promise<Record<string, unknown>> {
  if (payload.file) {
    const form = new FormData();
    form.append("file", payload.file);
    form.append("enrollment_id", String(payload.enrollment_id));
    if (payload.sheet_id) form.append("sheet_id", payload.sheet_id);
    const res = await api.post(`/submissions/submissions/exams/${examId}/omr/`, form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data;
  }
  const res = await api.post(`/submissions/submissions/exams/${examId}/omr/`, payload);
  return res.data;
}
