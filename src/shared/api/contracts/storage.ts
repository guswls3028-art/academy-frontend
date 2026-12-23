// PATH: src/shared/api/contracts/storage.ts
// 저장소 API contract (멀티테넌트 인벤토리)

import api from "@/shared/api/axios";

export type StorageQuota = {
  usedBytes: number;
  limitBytes: number;
  plan: "all";
};

export async function fetchStorageQuota(): Promise<StorageQuota> {
  const { data } = await api.get<StorageQuota>("/storage/quota/");
  return data;
}

export async function fetchSelectedStudentStorageQuota(
  selectedStudentId: number,
): Promise<StorageQuota> {
  const { data } = await api.get<StorageQuota>("/storage/quota/", {
    headers: selectedStudentHeaders(selectedStudentId),
  });
  return data;
}

export type InventoryFolder = {
  id: string;
  name: string;
  parentId: string | null;
};

export type InventoryFileMatchupInfo = {
  documentId: number;
  status: "pending" | "processing" | "done" | "failed";
  problemCount: number;
};

export type StudentScoreSource = "school_exam" | "national_mock" | "kice_mock";
export type StudentScoreReviewStatus = "pending" | "verified" | "rejected" | "voided";
export type StudentSchoolExamRound = "first" | "second" | "performance" | "other";

export type StudentReportedScoreSubmission = {
  id: number;
  student_id: number;
  source: StudentScoreSource;
  source_group: "school" | "mock";
  label: string;
  academic_year: number;
  semester: number | null;
  exam_round: StudentSchoolExamRound | null;
  exam_name: string | null;
  exam_month: number | null;
  exam_date: string | null;
  subject: string;
  score: number;
  max_score: number;
  score_pct: number | null;
  standard_score: number | null;
  percentile: number | null;
  grade_rank: number | null;
  subject_rank?: number | null;
  school_rank?: number | null;
  grade_scale: "five" | "nine" | null;
  achievement_level: "A" | "B" | "C" | "D" | "E" | null;
  subject_average: number | null;
  standard_deviation: number | null;
  cohort_size: number | null;
  status: StudentScoreReviewStatus;
  review_note: string;
  evidence_file_id: number | null;
  evidence_r2_key: string;
  created_at: string | null;
  reviewed_at: string | null;
};

export type StudentScoreSubmissionPayload = {
  source: StudentScoreSource;
  academicYear: number;
  subject: string;
  score: number;
  maxScore: number;
  semester?: 1 | 2;
  examRound?: StudentSchoolExamRound;
  examName?: string;
  examMonth?: number;
  examDate?: string;
  standardScore?: number;
  percentile?: number;
  gradeRank?: number;
  subjectRank?: number;
  schoolRank?: number;
  gradeScale?: "five" | "nine";
  achievementLevel?: "A" | "B" | "C" | "D" | "E";
  subjectAverage?: number;
  standardDeviation?: number;
  cohortSize?: number;
};

export type InventoryFile = {
  id: string;
  name: string;
  displayName: string;
  description: string;
  icon: string;
  folderId: string | null;
  sizeBytes: number;
  r2Key: string;
  contentType: string;
  createdAt: string;
  // admin scope에서만 채워짐. 매치업 자료로 승격된 경우 doc 정보 포함.
  matchup?: InventoryFileMatchupInfo;
  // 학생 성적표로 제출한 파일에만 채워짐.
  scoreSubmission?: StudentReportedScoreSubmission;
  scoreSubmissions?: StudentReportedScoreSubmission[];
};

export type InventoryListResponse = {
  folders: InventoryFolder[];
  files: InventoryFile[];
};

function selectedStudentHeaders(selectedStudentId?: number): Record<string, string> | undefined {
  return Number.isInteger(selectedStudentId) && Number(selectedStudentId) > 0
    ? { "X-Student-Id": String(selectedStudentId) }
    : undefined;
}

export async function fetchInventoryList(
  scope: "admin" | "student",
  studentPs?: string,
  selectedStudentId?: number,
): Promise<InventoryListResponse> {
  const params: Record<string, string> = { scope };
  if (studentPs) params.student_ps = studentPs;
  const { data } = await api.get<InventoryListResponse>("/storage/inventory/", {
    params,
    headers: selectedStudentHeaders(selectedStudentId),
  });
  return data;
}

export async function createFolder(
  scope: "admin" | "student",
  parentId: string | null,
  name: string,
  studentPs?: string,
  selectedStudentId?: number,
): Promise<InventoryFolder> {
  const body: Record<string, unknown> = { scope, parent_id: parentId, name };
  if (studentPs) body.student_ps = studentPs;
  const { data } = await api.post<InventoryFolder>("/storage/inventory/folders/", body, {
    headers: selectedStudentHeaders(selectedStudentId),
  });
  return data;
}

export type UploadFilePayload = {
  scope: "admin" | "student";
  folderId: string | null;
  displayName: string;
  description: string;
  icon: string;
  file: File;
  studentPs?: string;
  selectedStudentId?: number;
  // 매치업 승격 토글 (admin scope + PDF/PNG/JPG일 때만 효과)
  promoteToMatchup?: boolean;
  subject?: string;
  gradeLevel?: string;
  scoreSubmission?: StudentScoreSubmissionPayload;
  scoreSubmissions?: StudentScoreSubmissionPayload[];
};

export type UploadFileResponse = InventoryFile & {
  matchupDocumentId?: number;
  matchupAiJobId?: string | null;
  matchupPromoteFailed?: boolean;
  matchupError?: string;
};

export async function uploadFile(payload: UploadFilePayload): Promise<UploadFileResponse> {
  const form = new FormData();
  form.append("file", payload.file);
  form.append("display_name", payload.displayName);
  form.append("description", payload.description);
  form.append("icon", payload.icon);
  form.append("scope", payload.scope);
  if (payload.folderId) form.append("folder_id", payload.folderId);
  if (payload.studentPs) form.append("student_ps", payload.studentPs);
  if (payload.promoteToMatchup) form.append("promote_to_matchup", "true");
  if (payload.subject) form.append("subject", payload.subject);
  if (payload.gradeLevel) form.append("grade_level", payload.gradeLevel);
  const scoreSubmissions = payload.scoreSubmissions?.length
    ? payload.scoreSubmissions
    : payload.scoreSubmission
      ? [payload.scoreSubmission]
      : [];
  if (scoreSubmissions.length) {
    const score = scoreSubmissions[0];
    form.append("score_submission", "true");
    form.append("score_source", score.source);
    form.append("academic_year", String(score.academicYear));
    form.append("subject", score.subject);
    form.append("score", String(score.score));
    form.append("max_score", String(score.maxScore));
    if (score.semester != null) form.append("semester", String(score.semester));
    if (score.examRound) form.append("exam_round", score.examRound);
    if (score.examName) form.append("exam_name", score.examName);
    if (score.examMonth != null) form.append("exam_month", String(score.examMonth));
    if (score.examDate) form.append("exam_date", score.examDate);
    if (score.standardScore != null) form.append("standard_score", String(score.standardScore));
    if (score.percentile != null) form.append("percentile", String(score.percentile));
    if (score.gradeRank != null) form.append("grade_rank", String(score.gradeRank));
    if (score.schoolRank != null) form.append("school_rank", String(score.schoolRank));
    if (scoreSubmissions.length === 1 && score.subjectRank != null) form.append("subject_rank", String(score.subjectRank));
    if (score.gradeScale) form.append("grade_scale", score.gradeScale);
    if (score.achievementLevel) form.append("achievement_level", score.achievementLevel);
    if (score.subjectAverage != null) form.append("subject_average", String(score.subjectAverage));
    if (score.standardDeviation != null) form.append("standard_deviation", String(score.standardDeviation));
    if (score.cohortSize != null) form.append("cohort_size", String(score.cohortSize));
    if (scoreSubmissions.length > 1) {
      form.append("score_items", JSON.stringify(scoreSubmissions.map((item) => ({
        subject: item.subject,
        score: item.score,
        max_score: item.maxScore,
        standard_score: item.standardScore,
        percentile: item.percentile,
        grade_rank: item.gradeRank,
        subject_rank: item.subjectRank,
        grade_scale: item.gradeScale,
        achievement_level: item.achievementLevel,
        subject_average: item.subjectAverage,
        standard_deviation: item.standardDeviation,
        cohort_size: item.cohortSize,
      }))));
    }
  }

  const { data } = await api.post<UploadFileResponse>("/storage/inventory/upload/", form, {
    headers: {
      "Content-Type": "multipart/form-data",
      ...selectedStudentHeaders(payload.selectedStudentId),
    },
    // 파일 업로드는 axios 기본 20초 timeout이 부족 — 운영 사용자 보고 (2026-04-28):
    // 7개 동시 업로드 → "20000ms" 에러로 1개만 성공. 5분 override.
    timeout: 5 * 60_000,
  });
  return data;
}

export async function deleteFile(
  scope: "admin" | "student",
  fileId: string,
  studentPs?: string,
  selectedStudentId?: number,
): Promise<void> {
  const params: Record<string, string> = { scope };
  if (studentPs) params.student_ps = studentPs;
  await api.delete(`/storage/inventory/files/${fileId}/`, {
    params,
    headers: selectedStudentHeaders(selectedStudentId),
  });
}

export type RecursiveDeleteResult = {
  ok: true;
  deleted: {
    folders: number;
    files: number;
    matchup_docs: number;
    r2_objects: number;
  };
};

export async function deleteFolder(
  scope: "admin" | "student",
  folderId: string,
  studentPs?: string,
  options?: { recursive?: boolean },
  selectedStudentId?: number,
): Promise<RecursiveDeleteResult | void> {
  const params: Record<string, string> = { scope };
  if (studentPs) params.student_ps = studentPs;
  if (options?.recursive) params.recursive = "true";
  const res = await api.delete(`/storage/inventory/folders/${folderId}/`, {
    params,
    headers: selectedStudentHeaders(selectedStudentId),
  });
  if (options?.recursive) {
    return res.data as RecursiveDeleteResult;
  }
}

export async function renameFolder(
  scope: "admin" | "student",
  folderId: string,
  name: string,
  studentPs?: string
): Promise<void> {
  const params: Record<string, string> = { scope };
  if (studentPs) params.student_ps = studentPs;
  await api.patch(`/storage/inventory/folders/${folderId}/`, { name }, { params });
}

export async function renameFile(
  scope: "admin" | "student",
  fileId: string,
  displayName: string,
  studentPs?: string
): Promise<void> {
  const params: Record<string, string> = { scope };
  if (studentPs) params.student_ps = studentPs;
  await api.patch(`/storage/inventory/files/${fileId}/`, { displayName }, { params });
}

export async function getPresignedUrl(
  r2Key: string,
  expiresIn?: number,
  selectedStudentId?: number,
  download = false,
  fileId?: number,
): Promise<{ url: string }> {
  const { data } = await api.post<{ url: string }>("/storage/inventory/presign/", {
    r2_key: r2Key,
    ...(fileId ? { file_id: fileId } : {}),
    expires_in: expiresIn ?? 3600,
    ...(download ? { download: true } : {}),
  }, {
    headers: selectedStudentHeaders(selectedStudentId),
  });
  return data;
}

export type MoveParams = {
  scope: "admin" | "student";
  type: "file" | "folder";
  sourceId: string;
  targetFolderId: string | null;
  studentPs?: string;
  onDuplicate?: "overwrite" | "rename";
};

export type MoveConflictError = {
  status: number;
  code: string;
  existing_name: string;
  detail: string;
};

export async function moveInventoryItem(params: MoveParams): Promise<{ ok: true }> {
  const body: Record<string, unknown> = {
    type: params.type,
    source_id: params.sourceId,
    target_folder_id: params.targetFolderId ?? null,
    scope: params.scope,
  };
  if (params.scope === "student" && params.studentPs) body.student_ps = params.studentPs;
  if (params.onDuplicate) body.on_duplicate = params.onDuplicate;

  try {
    const { data } = await api.post<{ ok?: boolean }>("/storage/inventory/move/", body);
    return data as { ok: true };
  } catch (e: unknown) {
    if (e && typeof e === "object" && "response" in e) {
      const ax = (e as { response?: { status?: number; data?: Record<string, unknown> } }).response;
      if (ax?.status === 409 && ax?.data) {
        const err = new Error(String(ax.data.detail ?? "Conflict")) as Error & MoveConflictError;
        err.status = 409;
        err.code = String(ax.data.code ?? "duplicate");
        err.existing_name = String(ax.data.existing_name ?? "");
        err.detail = String(ax.data.detail ?? "");
        throw err;
      }
    }
    throw e;
  }
}
