// PATH: src/shared/api/contracts/submissions.ts
// Submission API contract

import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";

export type SubmissionStatus =
  | "submitted"
  | "dispatched"
  | "extracting"
  | "needs_identification"
  | "answers_ready"
  | "grading"
  | "done"
  | "failed"
  | "superseded";

export type SubmissionSource =
  | "omr_scan"
  | "omr_manual"
  | "online"
  | "homework_image"
  | "homework_video"
  | "ai_match";

export type SubmissionTargetType = "exam" | "homework";
export type SubmissionJsonRecord = Record<string, unknown>;

export type OmrUploadBatchCounts = {
  pending_admission: number;
  received: number;
  duplicate: number;
  processing: number;
  completed: number;
  needs_identification: number;
  failed: number;
  superseded: number;
};

export type OmrUploadBatchItemStatus =
  | "pending_admission"
  | "received"
  | "duplicate"
  | "processing"
  | "completed"
  | "needs_identification"
  | "failed"
  | "superseded";

const scoreHeaders = { Accept: "application/json; view=omr-results" };

export type OmrBatchGradeResult = {
  student_name: string | null;
  enrollment_id: number | null;
  grading_status: "completed" | "subjective_pending" | "manual_review_required" | "grading_pending";
  objective_score: number | null;
  subjective_score: number | null;
  total_score: number | null;
  max_score: number | null;
  pending_count?: number;
  pending_numbers?: number[];
  expected_version?: string | null;
  missing_scores?: Array<{
    question_id: number;
    number: number;
    essay_index?: number;
    max_score: number;
    reason: "blank" | "check" | "out_of_range" | "unread";
  }>;
};

export type OmrUploadBatchItemSummary = {
  id: string;
  ordinal: number;
  admission_status: "pending" | "received" | "duplicate" | "failed";
  status: OmrUploadBatchItemStatus;
  submission_id: number | null;
  submission_status: SubmissionStatus | null;
  identifier_status: string | null;
  review_reason?: "answer_key" | "sheet" | "answers" | null;
  existing_submission_id?: number | null;
  result?: OmrBatchGradeResult | null;
  failure_code: string | null;
  failure_message: string | null;
};

export type OmrUploadBatchSummary = {
  id: string;
  exam_id: number;
  session_id: number | null;
  lecture_id: number | null;
  total_count: number;
  counts: OmrUploadBatchCounts;
  pending_admission_ordinals: number[];
  failed_ordinals: number[];
  admission_failed_ordinals: number[];
  duplicate_ordinals: number[];
  /** Present after the backend ledger response is deployed. */
  items?: OmrUploadBatchItemSummary[];
  terminal: boolean;
  overall_status: "receiving" | "processing" | "completed" | "needs_identification" | "failed";
  /** OMR 처리와 별개인 최종 채점 상태. 이전 서버 응답도 허용한다. */
  grading_complete?: boolean;
  grading_status?: "completed" | "subjective_pending" | "pending";
  grading_counts?: {
    completed: number;
    subjective_pending: number;
    manual_review_required: number;
    grading_pending: number;
  };
  subjective_pending_ordinals?: number[];
  completion_notice_claimed: boolean;
  created_at: string;
  updated_at: string;
};

export function hasBatchResults(batch: OmrUploadBatchSummary) {
  return batch.items?.some(item => "result" in item) ?? false;
}

export type OmrUploadBatchUploadResult = OmrUploadBatchSummary & {
  created_count: number;
  submission_ids: number[];
};

export type OmrUploadBatchRetryResult = OmrUploadBatchSummary & {
  retried_ordinals: number[];
  requires_file_ordinals: number[];
  skipped_ordinals: number[];
};

/**
 * Backend Submission model contract.
 */
export type Submission = {
  id: number;
  enrollment_id: number | null;
  target_type: SubmissionTargetType;
  target_id: number;
  source: SubmissionSource;
  status: SubmissionStatus;
  file_key?: string | null;
  file_type?: string | null;
  file_size?: number | null;
  payload?: SubmissionJsonRecord | null;
  meta?: SubmissionJsonRecord | null;
  error_message?: string;
  created_at: string;
  updated_at: string;
};

export type PendingSubmissionRow = {
  id: number;
  enrollment_id: number;
  student_name: string;
  profile_photo_url?: string | null;
  target_type: SubmissionTargetType;
  target_id: number;
  target_title: string;
  lecture_id: number | null;
  lecture_title: string;
  session_id: number | null;
  session_title?: string;
  session_origin_recorded?: boolean;
  session_history_only?: boolean;
  score_lecture_id?: number | null;
  session_choices?: Array<{ session_id: number; session_title: string; lecture_id: number; lecture_title: string }>;
  source: string;
  status: SubmissionStatus;
  has_file: boolean;
  file_name?: string | null;
  file_type?: string | null;
  file_size?: number | null;
  created_at: string;
  /** 백엔드 신필드 — orphan/결손 row 분기용 */
  target_resolved?: boolean;
  target_resolved_reason?: "target_missing" | "session_missing" | null;
  is_discarded?: boolean;
  discard_reason?: string | null;
  /** 현재 서버 설정에서 계산한 채점 준비 상태. 브라우저에 복제하지 않는다. */
  omr_readiness?: { can_grade: boolean; missing: string[] } | null;
  recovery?: { action: string; exam_id: number } | null;
};

/** 백엔드가 구형 pending/processing 반환 시 대비 */
export type ExamSubmissionStatus = SubmissionStatus | "graded" | "pending" | "processing";

export type ExamSubmissionRow = {
  id: number;
  enrollment_id: number | null;
  student_name: string;
  status: ExamSubmissionStatus;
  score: number | null;
  created_at: string;
};

export type SubmissionManualEditInput = {
  expectedEditRevision?: string;
  submissionId: number;
  identifier?: { enrollment_id: number | string } | Record<string, unknown> | null;
  note?: string;
  answers: Array<{
    exam_question_id: number;
    answer: string;
  }>;
  /** 교사가 결시 해제를 명시적으로 확인한 경우에만 true */
  resumeAbsence?: boolean;
};

export type SubmissionManualEditResult = {
  edit_revision?: string;
  code?: string;
  readiness?: { can_grade: boolean; missing: string[] };
  recovery?: { action: string; exam_id: number };
  submission_id?: number;
  status?: ExamSubmissionStatus;
  updated?: number;
  graded?: boolean;
  result_id?: number | null;
  resolved_enrollment_id?: number | null;
  enrollment_id?: number | null;
  score?: number | null;
  total_score?: number | null;
  max_score?: number | null;
  projection_ready?: boolean;
  grading_status?: "subjective_pending" | string | null;
  detail?: string;
  /** 이 답안지 학생이 결시로 남아 있어 채점이 반영되지 않음 */
  absence_preserved?: boolean;
  /** 결시 해제 확인 후 다시 저장하면 채점할 수 있음 */
  can_resume_absence?: boolean;
  absence_resumed?: boolean;
  reason?: string;
};

/** 폐기 사유 enum (backend submission_view._DISCARD_REASONS 와 동기) */
export type DiscardReason =
  | "scan_quality"
  | "wrong_upload"
  | "duplicate"
  | "target_missing"
  | "operator_discarded"
  | "other";

export const DISCARD_BATCH_MAX = 500;

const SUBMISSION_STATUSES = new Set<ExamSubmissionStatus>([
  "submitted",
  "dispatched",
  "extracting",
  "needs_identification",
  "answers_ready",
  "grading",
  "done",
  "failed",
  "superseded",
  "graded",
  "pending",
  "processing",
]);

function isApiRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listFromApiResponse(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!isApiRecord(data)) return [];
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.results)) return data.results;
  return [];
}

function numberFromApiValue(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function stringFromApiValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function statusFromApiValue(value: unknown): ExamSubmissionStatus {
  return typeof value === "string" && SUBMISSION_STATUSES.has(value as ExamSubmissionStatus)
    ? value as ExamSubmissionStatus
    : "pending";
}

function normalizeSubmissionRow(value: unknown): ExamSubmissionRow | null {
  if (!isApiRecord(value)) return null;
  const id = numberFromApiValue(value.id);
  if (!id || id <= 0) return null;

  const studentRecord = isApiRecord(value.student) ? value.student : null;
  const studentName =
    stringFromApiValue(value.student_name) ??
    stringFromApiValue(value.studentName) ??
    stringFromApiValue(studentRecord?.name) ??
    "";

  return {
    id,
    enrollment_id: numberFromApiValue(value.enrollment_id),
    student_name: studentName,
    status: statusFromApiValue(value.status),
    score: numberFromApiValue(value.score),
    created_at: stringFromApiValue(value.created_at) ?? "",
  };
}

export async function fetchPendingSubmissions(filter?: string): Promise<PendingSubmissionRow[]> {
  const res = await api.get("/submissions/submissions/pending/", { params: { filter, session_choices: 1 } });
  return listFromApiResponse(res.data) as PendingSubmissionRow[];
}

export type PendingSubmissionPage = {
  results: PendingSubmissionRow[];
  count: number;
  page: number;
  page_size: number;
  pages: number;
  has_next: boolean;
  has_previous: boolean;
  summary: { failed: number; real_failed: number; discarded: number };
};

export async function fetchPendingSubmissionPage(filter: string, page: number, failedType = "all"): Promise<PendingSubmissionPage> {
  const session = readAuthTokenEnvelopeSafely();
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant) throw new Error("로그인과 학원 정보를 확인한 뒤 다시 조회해 주세요.");
  const config = createAuthSessionBoundConfig(session.generation, undefined, tenant);
  const { data } = await api.get<PendingSubmissionPage | PendingSubmissionRow[]>("/submissions/submissions/pending/", {
    ...config, params: { filter, page, page_size: 50, failed_type: failedType, session_choices: 1 },
  });
  // Compatibility for complete small legacy responses; a capped list is not complete.
  if (Array.isArray(data)) {
    if (page !== 1 || data.length >= 200) throw new Error("제출 목록 전체를 확인하지 못했습니다. 다시 조회해 주세요.");
    const failed = data.filter((row) => row.status === "failed");
    return { results: data, count: data.length, page: 1, page_size: data.length, pages: 1,
      has_next: false, has_previous: false, summary: { failed: failed.length,
        discarded: failed.filter((row) => row.is_discarded).length,
        real_failed: failed.filter((row) => !row.is_discarded).length } };
  }
  if (!Array.isArray(data?.results) || !Number.isSafeInteger(data.count) || data.count < 0
    || !Number.isSafeInteger(data.page) || data.page < 1 || !Number.isSafeInteger(data.pages)
    || data.pages < data.page || !data.summary || data.results.length > 50
    || !Number.isSafeInteger(data.page_size) || data.page_size < 1 || data.page_size > 200
    || typeof data.has_next !== "boolean" || typeof data.has_previous !== "boolean"
    || [data.summary.failed, data.summary.real_failed, data.summary.discarded].some((count) => !Number.isSafeInteger(count) || count < 0)
    || data.summary.failed !== data.summary.real_failed + data.summary.discarded
    || data.results.some((row) => !Number.isSafeInteger(row?.id) || row.id <= 0)
    || new Set(data.results.map((row) => row.id)).size !== data.results.length) {
    throw new Error("제출 목록을 확인하지 못했습니다. 다시 조회해 주세요.");
  }
  return data;
}

export async function listExamSubmissionsApi(examId: number): Promise<ExamSubmissionRow[]> {
  if (!Number.isFinite(examId) || examId <= 0) return [];
  const res = await api.get(`/submissions/submissions/exams/${examId}/`);
  return listFromApiResponse(res.data)
    .map(normalizeSubmissionRow)
    .filter((row): row is ExamSubmissionRow => row !== null);
}

export async function retrySubmissionApi(submissionId: number): Promise<unknown> {
  if (!Number.isFinite(submissionId) || submissionId <= 0) {
    throw new Error("유효하지 않은 submissionId");
  }
  const res = await api.post(`/submissions/submissions/${submissionId}/retry/`, {});
  return res.data;
}

export async function manualEditSubmissionApi(
  input: SubmissionManualEditInput & { allowDuplicate?: boolean; confirmReplacementAnswers?: boolean; sessionId?: number },
): Promise<SubmissionManualEditResult> {
  const sid = Number(input.submissionId);
  if (!Number.isFinite(sid) || sid <= 0) {
    throw new Error("유효하지 않은 submissionId");
  }

  const answers = (input.answers ?? [])
    .filter((a) => a && a.answer != null && Number.isFinite(Number(a.exam_question_id)))
    .map((a) => ({
      exam_question_id: Number(a.exam_question_id),
      answer: String(a.answer),
    }));

  const payload = {
    identifier: input.identifier ?? null,
    answers,
    note: String(input.note || "manual_edit"),
    ...(input.sessionId === undefined ? {} : { session_id: input.sessionId }),
    ...(input.expectedEditRevision === undefined ? {} : { expected_edit_revision: input.expectedEditRevision }),
    ...(input.resumeAbsence === true ? { resume_absence: true } : {}),
    ...(input.allowDuplicate && input.confirmReplacementAnswers ? { confirm_replacement_answers: true } : {}),
  };

  const query = input.allowDuplicate ? "?allow_duplicate=1" : "";
  const res = await api.post(`/submissions/submissions/${sid}/manual-edit/${query}`, payload);
  return res.data;
}

export async function discardSubmissionApi(submissionId: number, reason?: DiscardReason | string) {
  const sid = Number(submissionId);
  if (!Number.isFinite(sid) || sid <= 0) throw new Error("유효하지 않은 submissionId");
  const res = await api.post(`/submissions/submissions/${sid}/discard/`, {
    reason: reason || "operator_discarded",
  });
  return res.data;
}

export async function discardSubmissionsBatchApi(input: {
  submissionIds: number[];
  reason?: DiscardReason | string;
}): Promise<{ discarded: number; skipped_count: number; skipped: Array<{ id: number; reason: string }>; reason: string }> {
  const ids = (input.submissionIds ?? []).filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length === 0) throw new Error("submissionIds 필수");
  if (ids.length > DISCARD_BATCH_MAX) {
    throw new Error(`한 번에 폐기 가능한 최대 건수는 ${DISCARD_BATCH_MAX}건입니다.`);
  }
  const res = await api.post(`/submissions/submissions/discard-batch/`, {
    submission_ids: ids,
    reason: input.reason || "operator_discarded",
  });
  return res.data;
}

export async function uploadOmrBatchApi(input: {
  examId: number;
  files: File[];
  sheetId?: number | string | null;
  sessionId?: number | null;
  batchId?: string;
  itemOrdinals?: number[];
  packetFronts?: string[];
}): Promise<OmrUploadBatchUploadResult> {
  const examId = Number(input.examId);
  if (!Number.isFinite(examId) || examId <= 0) throw new Error("유효하지 않은 examId");

  const files = input.files ?? [];
  if (!Array.isArray(files) || files.length === 0) throw new Error("files required");

  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  if (input.batchId) fd.append("batch_id", input.batchId);
  if (input.packetFronts?.some(Boolean)) {
    if (!input.batchId || input.packetFronts.length !== files.length) throw new Error("묶음 파일을 다시 확인해 주세요.");
    for (const front of input.packetFronts) fd.append("packet_fronts", front);
  }
  if (input.itemOrdinals) {
    if (input.itemOrdinals.length !== files.length) {
      throw new Error("files and itemOrdinals must have the same length");
    }
    for (const ordinal of input.itemOrdinals) fd.append("item_ordinals", String(ordinal));
  }
  if (input.sessionId != null && Number.isFinite(Number(input.sessionId))) {
    fd.append("session_id", String(input.sessionId));
  }
  if (input.sheetId != null && String(input.sheetId).length > 0) {
    fd.append("sheet_id", String(input.sheetId));
  }

  const res = await api.post(`/submissions/submissions/exams/${examId}/omr/batch/`, fd, {
    headers: { ...scoreHeaders, "Content-Type": "multipart/form-data" },
  });

  return res.data as OmrUploadBatchUploadResult;
}

export async function initializeOmrUploadBatchApi(input: {
  examId: number;
  totalCount: number;
  sessionId?: number | null;
  clientRequestId: string;
}): Promise<OmrUploadBatchSummary> {
  const examId = Number(input.examId);
  const totalCount = Number(input.totalCount);
  if (!Number.isFinite(examId) || examId <= 0) throw new Error("유효하지 않은 examId");
  if (!Number.isInteger(totalCount) || totalCount < 1 || totalCount > 100) {
    throw new Error("totalCount must be between 1 and 100");
  }
  const payload: components["schemas"]["OmrUploadBatchInitializeRequestRequest"] = {
    total_count: totalCount,
    client_request_id: input.clientRequestId,
    ...(input.sessionId != null ? { session_id: Number(input.sessionId) } : {}),
  };
  const res = await api.post(`/submissions/submissions/exams/${examId}/omr/batches/`, payload);
  return res.data as OmrUploadBatchSummary;
}

export async function listOmrUploadBatchesApi(): Promise<OmrUploadBatchSummary[]> {
  const res = await api.get("/submissions/submissions/omr/batches/", { headers: scoreHeaders });
  if (!Array.isArray(res.data)) {
    throw new Error("OMR 업로드 원장 응답이 올바르지 않습니다.");
  }
  return res.data as OmrUploadBatchSummary[];
}

export async function fetchOmrUploadBatchApi(batchId: string): Promise<OmrUploadBatchSummary> {
  const res = await api.get(`/submissions/submissions/omr/batches/${batchId}/`, { headers: scoreHeaders });
  return res.data as OmrUploadBatchSummary;
}

export async function retryOmrUploadBatchApi(
  batchId: string,
  itemOrdinals: number[],
): Promise<OmrUploadBatchRetryResult> {
  const res = await api.post(`/submissions/submissions/omr/batches/${batchId}/retry/`, {
    item_ordinals: itemOrdinals,
  }, { headers: scoreHeaders });
  return res.data as OmrUploadBatchRetryResult;
}

export async function claimOmrUploadBatchCompletionApi(batchId: string): Promise<{
  notify: boolean;
  batch: OmrUploadBatchSummary;
}> {
  const res = await api.post(
    `/submissions/submissions/omr/batches/${batchId}/claim-completion/`,
    {},
    { headers: scoreHeaders },
  );
  return res.data as { notify: boolean; batch: OmrUploadBatchSummary };
}

/** Staff exam submission history, scoped to one accepted submission identity. */
export async function fetchStoredSubmissionScore(examId: number, submissionId: number, enrollmentId: number) {
  const { data } = await api.get<Array<{ id: number; enrollment_id: number; score: number | null }>>(
    `/submissions/submissions/exams/${examId}/`, { params: { focus_id: submissionId } },
  );
  const row = data[0];
  if (!Array.isArray(data) || data.length !== 1 || row.id !== submissionId || row.enrollment_id !== enrollmentId
      || (row.score !== null && !Number.isFinite(row.score))) {
    throw new Error("해당 제출의 저장 점수를 확인할 수 없습니다.");
  }
  return row.score;
}
