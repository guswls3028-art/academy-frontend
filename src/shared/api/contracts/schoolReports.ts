import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";

type SchoolReportSchemas = components["schemas"];
export type SchoolReportPeriod = { academic_year: number } & (
  | { semester: 1 | 2; exam_round: "first" | "second"; source?: never; exam_month?: never }
  | { source: "national_mock" | "kice_mock"; exam_month: number; semester?: never; exam_round?: never }
);
export type SchoolReportStatus = SchoolReportSchemas["SchoolReportSubmissionStatus"];
export type SchoolReportSubject = Pick<SchoolReportSchemas["SchoolReportSubjectRequest"], "subject" | "score" | "max_score">;
type Ranks = { subject_rank?: number | null; school_rank?: number | null };
export type ReportEvidence = SchoolReportSchemas["SchoolReportEvidenceFile"];
type EvidenceState = {
  require_evidence?: boolean; has_evidence?: boolean; evidence_files?: ReportEvidence[];
};
export type SchoolReportScore = SchoolReportSchemas["SchoolReportScoreResponse"] & Ranks;
export type SchoolReportDetail = Omit<SchoolReportSchemas["SchoolReportDetailResponse"], "scores" | "newer_scores"> & EvidenceState & {
  scores: SchoolReportScore[];
  newer_scores: (SchoolReportSchemas["SchoolReportNewerScore"] & Ranks)[];
};
export type SchoolReportRoster = Omit<SchoolReportSchemas["SchoolReportRosterResponse"], "results"> & {
  evidence_count?: number; score_only_count?: number; evidence_missing_count?: number;
  alimtalk_eligible_ids?: number[];
  alimtalk_requested_today_ids?: number[];
  alimtalk_memo_available?: boolean;
  results: (SchoolReportSchemas["SchoolReportRosterStudent"] & EvidenceState)[];
};
type SchoolReportRequestResult = SchoolReportSchemas["SchoolReportRequestResponse"];
export type SchoolReportRosterFilters = {
  require_evidence?: boolean;
  status?: SchoolReportStatus;
  search: string;
  page: number;
  lecture_id?: number[];
  school?: string[];
  grade?: number[];
  school_class?: string[];
  tag_id?: number[];
};

const endpoint = "/results/school-reports/";
export async function retryReportPhotoOcr(fileId: number) {
  const { data } = await api.post<SchoolReportSchemas["OcrResponse"]>(endpoint + "photo-ocr/" + fileId + "/retry/");
  if (!["pending", "completed"].includes(data.status)) throw new Error("사진 읽기를 다시 시작하지 못했습니다.");
  return data;
}

export async function fetchChildPhotoStatus(period: SchoolReportPeriod, childId: number, signal: AbortSignal) {
  const { data } = await api.get<SchoolReportSchemas["PhotoResult"]>(endpoint + "me/photo/", {
    params: { ...period, selected_student_id: childId }, signal,
    headers: { "X-Student-Id": String(childId) },
  });
  if (data.status !== "submitted" && data.status !== "ready") throw new Error("사진 접수 상태를 확인하지 못했어요.");
  return data.status;
}

export async function submitReportPhoto(period: SchoolReportPeriod, file: File, signal: AbortSignal, childId?: number) {
  if (period.source) throw new Error("학교 시험을 선택해 주세요.");
  const body = new FormData();
  body.append("file", file);
  body.append("academic_year", String(period.academic_year));
  body.append("semester", String(period.semester));
  body.append("exam_round", period.exam_round);
  if (childId != null) body.append("selected_student_id", String(childId));
  const { data } = await api.post<SchoolReportSchemas["PhotoResult"]>(endpoint + "me/photo/", body, {
    signal, timeout: 90_000, headers: childId == null ? undefined : { "X-Student-Id": String(childId) },
  });
  if (data.status !== "submitted") throw new Error("사진 접수를 확인하지 못했어요. 다시 시도해 주세요.");
}

export const schoolReportKeys = {
  all: ["school-reports"] as const,
  outstanding: (userId: number) => [...schoolReportKeys.outstandingRoot, userId] as const,
  outstandingRoot: ["school-reports", "outstanding"] as const,
  own: (period: SchoolReportPeriod) => ["school-reports", "me", period] as const,
  detail: (studentId: number, period: SchoolReportPeriod) => ["school-reports", studentId, period] as const,
  roster: (period: SchoolReportPeriod, filters: SchoolReportRosterFilters) =>
    ["school-reports", "roster", period, filters] as const,
  summary: (period: SchoolReportPeriod) => ["school-reports", "summary", period] as const,
};

export async function fetchOutstandingReports(signal?: AbortSignal) {
  const { data } = await api.get<{ results: (SchoolReportPeriod & { require_evidence?: boolean })[] }>(endpoint + "me/outstanding/", { signal });
  if (!Array.isArray(data.results)) throw new Error("요청 목록을 불러오지 못했습니다.");
  return data.results;
}

export async function fetchOwnSchoolReport(period: SchoolReportPeriod, signal?: AbortSignal) {
  const { data } = await api.get<SchoolReportDetail>(endpoint + "me/", { params: period, signal });
  return data;
}

export async function saveOwnSchoolReport(period: SchoolReportPeriod, subjects: SchoolReportSubject[]) {
  const { data } = await api.put<SchoolReportDetail>(endpoint + "me/",
    { subjects } satisfies SchoolReportSchemas["SchoolReportEntryRequest"], { params: period });
  return data;
}

export async function fetchSchoolReport(studentId: number, period: SchoolReportPeriod, signal?: AbortSignal) {
  const { data } = await api.get<SchoolReportDetail>(endpoint + studentId + "/", { params: period, signal });
  return data;
}

export async function fetchSchoolReportRoster(period: SchoolReportPeriod, filters: SchoolReportRosterFilters, signal?: AbortSignal) {
  const { data } = await api.get<SchoolReportRoster>(endpoint, { params: { ...period, ...filters }, paramsSerializer: { indexes: null }, signal });
  if (filters.require_evidence && (data.evidence_count !== data.submitted_count || data.evidence_missing_count !== data.missing_count)) {
    throw new Error("원본 제출 현황을 확인하지 못했습니다. 다시 시도해 주세요.");
  }
  return data;
}

export async function fetchSchoolReportSummary(period: SchoolReportPeriod, signal: AbortSignal) {
  // Counts and selection cover the full cohort. Keep names and student IDs out of this cache.
  const { data } = await api.get<SchoolReportRoster>(endpoint, { params: { ...period, page_size: 1 }, signal });
  const { total_count: total, submitted_count: submitted, missing_count: missing, unavailable_count: unavailable } = data;
  if (![total, submitted, missing, unavailable].every(n => Number.isSafeInteger(n) && n >= 0)
    || total !== submitted + missing || !Array.isArray(data.eligible_ids) || !Array.isArray(data.remindable_ids)
    || data.eligible_ids.length + data.remindable_ids.length + unavailable !== missing) {
    throw new Error("성적 취합 인원을 확인하지 못했습니다.");
  }
  return { total, submitted, missing, first: data.eligible_ids.length, reminders: data.remindable_ids.length, unavailable };
}

export async function requestSchoolReports(period: SchoolReportPeriod, studentIds: number[], reminderKey?: string, requireEvidence = false) {
  const { data } = await api.post<SchoolReportRequestResult>(
    endpoint + "requests/", { ...period, student_ids: studentIds, ...(reminderKey ? { reminder_key: reminderKey } : {}),
      ...(requireEvidence ? { require_evidence: true } : {}) },
  );
  return data;
}
