import api from "@/shared/api/axios";
import type { operations } from "@/shared/api/generated/schema";
import { downloadBlob } from "@/shared/utils/safeDownload";

export type ExamResultImportLecture = {
  id?: number | null;
  lecture_name?: string | null;
  color?: string | null;
  chip_label?: string | null;
};

export type ExamResultImportRow = {
  sheet: string;
  row: number;
  enrollment_id: number;
  student_name: string;
  lectures: ExamResultImportLecture[];
  correct_count: number;
  wrong_count: number;
  wrong_questions: number[];
  review_count: number;
  review_questions: number[];
  total_score: number;
  max_score: number;
  will_overwrite: boolean;
  is_not_submitted: boolean;
  exam_not_submitted_count: number;
};

export type ExamResultImportIssue = {
  sheet?: string;
  row: number | null;
  field: string;
  message: string;
};

export type ExamResultImportPreview = {
  ok: boolean;
  applied: boolean;
  exam_id: number;
  exam_title: string;
  filename: string;
  worksheet_names: string[];
  question_count: number;
  matched_count: number;
  overwrite_count: number;
  not_submitted_count: number;
  errors: ExamResultImportIssue[];
  warnings: string[];
  rows: ExamResultImportRow[];
};

export async function downloadExamResultTemplate(
  examId: number,
  examTitle: string,
): Promise<void> {
  return downloadExamFile(
    `/results/admin/exams/${examId}/result-import/template/`,
    `${safeExamTitle(examTitle)}_문항별_채점결과.xlsx`,
  );
}

export async function downloadExamWrongNoteExport(
  examId: number,
  examTitle: string,
): Promise<void> {
  return downloadExamFile(
    `/results/admin/exams/${examId}/wrong-note-export/`,
    `${safeExamTitle(examTitle)}_학생별_오답.xlsx`,
  );
}

export async function downloadExamAnalysisExport(
  examId: number,
  examTitle: string,
): Promise<void> {
  return downloadExamFile(
    `/results/admin/exams/${examId}/analysis-export/`,
    `${safeExamTitle(examTitle)}_수업분석_리포트.xlsx`,
  );
}

export type ExamAnalysisSheet = "summary" | "questions" | "trends" | "ranking" | "answers";
type AnalysisPrintQuery = operations["results_admin_exams_analysis_export_retrieve"]["parameters"]["query"];

export async function downloadExamAnalysisPdf(
  examId: number,
  examTitle: string,
  sheets: ExamAnalysisSheet[],
  signal: AbortSignal,
): Promise<void> {
  if (!sheets.length) throw new Error("인쇄할 항목을 하나 이상 선택하세요.");
  return downloadExamFile(
    `/results/admin/exams/${examId}/analysis-export/`,
    `${safeExamTitle(examTitle)}_수업분석_묶음.pdf`,
    { sheets, signal },
  );
}

async function downloadExamFile(
  path: string,
  filename: string,
  pdf?: { sheets: ExamAnalysisSheet[]; signal: AbortSignal },
): Promise<void> {
  let response;
  try {
    response = await api.get<Blob>(path, {
      responseType: "blob",
      timeout: 60_000,
      ...(pdf && {
        signal: pdf.signal,
        params: { pdf_sheets: pdf.sheets.join(",") } satisfies AnalysisPrintQuery,
      }),
    });
  } catch (error) {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    if (data instanceof Blob) {
      let detail = "";
      try {
        const payload = JSON.parse(await data.text()) as { detail?: unknown };
        detail = typeof payload.detail === "string" ? payload.detail : "";
      } catch {
        // Keep the original request error when the response is not JSON.
      }
      if (detail) throw new Error(detail);
    }
    throw error;
  }
  if (pdf) {
    // Older servers can return the default workbook for an unrecognized query.
    if (response.data.type.split(";")[0] !== "application/pdf"
      || await response.data.slice(0, 5).text() !== "%PDF-") {
      throw new Error("인쇄용 PDF를 받지 못했습니다. 잠시 후 다시 시도하세요.");
    }
    if (pdf.signal.aborted) return;
  }
  downloadBlob(response.data, filename);
}

function safeExamTitle(examTitle: string): string {
  return String(examTitle || "시험")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim() || "시험";
}

export async function previewExamResultImport(
  examId: number,
  file: File,
): Promise<ExamResultImportPreview> {
  return submitExamResultImport(examId, file, false);
}

export async function applyExamResultImport(
  examId: number,
  file: File,
): Promise<ExamResultImportPreview> {
  return submitExamResultImport(examId, file, true);
}

async function submitExamResultImport(
  examId: number,
  file: File,
  apply: boolean,
): Promise<ExamResultImportPreview> {
  const form = new FormData();
  form.append("file", file);
  if (apply) form.append("apply", "true");
  const response = await api.post<ExamResultImportPreview>(
    `/results/admin/exams/${examId}/result-import/`,
    form,
    {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 60_000,
    },
  );
  return response.data;
}
