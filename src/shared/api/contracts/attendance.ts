// PATH: src/shared/api/contracts/attendance.ts
import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import type { components } from "@/shared/api/generated/schema";
import { pollJobUntilDone, downloadFromUrl } from "@/shared/api/jobExport";

type AttendanceMemoFields = Partial<Pick<components["schemas"]["LectureAttendance"],
  "lecture_memo" | "lecture_memo_updated_at" | "student_memo">>;

/* =========================================================
 * 1️⃣ 세션 단위 출결 목록 조회 (SessionDetailPage)
 * GET /api/v1/lectures/attendance/?session={id}&page=1&page_size=50
 * 응답: { count, next, previous, results } (DRF 페이지네이션)
 * ======================================================= */
export type AttendanceRow = AttendanceMemoFields & {
  id: number;
  status: string;
  memo?: string | null;
  planned_arrival_date?: string | null;
  planned_arrival_time?: string | null;
  name?: string | null;
  phone?: string | null;
  student_phone?: string | null;
  parent_phone?: string | null;
  profile_photo_url?: string | null;
  student_name?: string | null;
  student_id?: number | null;
  enrollment_id?: number | null;
  enrollment?: {
    student_id?: number | null;
  } | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  name_highlight_clinic_target?: boolean | null;
};

export type AttendanceListResponse = {
  data: AttendanceListItem[];
  count: number;
  pageSize: number;
};

export type AttendanceSummary = {
  total: number;
  counts: Record<string, number>;
};

export type AttendanceListItem = Record<string, unknown> & AttendanceMemoFields & {
  id: number;
  status: string;
  enrollment_id?: number | null;
  enrollment_status?: components["schemas"]["LectureAttendance"]["enrollment_status"];
  memo?: string | null;
  planned_arrival_date?: string | null;
  planned_arrival_time?: string | null;
  name?: string | null;
  student_name?: string | null;
  phone?: string | null;
  student_phone?: string | null;
  parent_phone?: string | null;
  profile_photo_url?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  student_id?: number | null;
  enrollment?: {
    student_id?: number | null;
  } | null;
};

// A scoped link can become empty after reassignment. It must never widen to another row.
function verifySelectedAttendance(raw: unknown, sessionId: number, enrollment: number) {
  const page = raw as { results?: unknown; count?: unknown; next?: unknown; previous?: unknown } | null;
  const items = Array.isArray(raw) ? raw : page?.results;
  if (!Number.isSafeInteger(enrollment) || enrollment <= 0 || !Array.isArray(items) || items.length > 1
    || (!Array.isArray(raw) && (page?.count !== items.length || page.next != null || page.previous != null))
    || items.some(row => row?.enrollment_id !== enrollment || (row.session !== undefined && row.session !== sessionId)
      || !Number.isSafeInteger(row.id) || row.id <= 0 || typeof row.status !== "string" || !row.status.trim())) {
    throw new Error("선택한 학생의 출결을 확인하지 못했습니다. 명단을 다시 확인해 주세요.");
  }
}

export async function fetchAttendance(
  sessionId: number,
  options?: { page?: number; page_size?: number; search?: string; status?: string; ordering?: string; schedule?: string | number; enrollment?: number }
): Promise<AttendanceListResponse> {
  const params: Record<string, string | number> = { session: sessionId };
  // The attendance page maps an invalid enrollment link to 0. Keep its scoped empty view.
  if (options?.enrollment === 0) return { data: [], count: 0, pageSize: options.page_size ?? 50 };
  if (options?.enrollment !== undefined) params.enrollment = options.enrollment;
  if (options?.schedule !== undefined) params.schedule = options.schedule;
  if (options?.page != null) params.page = options.page;
  if (options?.page_size != null) params.page_size = options.page_size;
  if (options?.search?.trim()) params.search = options.search.trim();
  if (options?.status?.trim()) params.status = options.status.trim();
  if (options?.ordering?.trim()) params.ordering = options.ordering.trim();

  const res = await api.get("/lectures/attendance/", { params });

  const raw = res.data as unknown;
  if (options?.enrollment !== undefined) verifySelectedAttendance(raw, sessionId, options.enrollment);
  const record = raw != null && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const items = Array.isArray(record.results)
    ? record.results as AttendanceListItem[]
    : Array.isArray(raw)
      ? raw as AttendanceListItem[]
      : [];
  const count = typeof record.count === "number" ? record.count : items.length;
  const pageSize = typeof record.page_size === "number" ? record.page_size : 50;

  return {
    data: items,
    count,
    pageSize,
  };
}

/** Complete, name-ordered roster for the teacher's swipe attendance screen. */
export async function fetchAttendanceRoster(sessionId: number, schedule?: string, enrollment?: string): Promise<AttendanceListItem[]> {
  if (enrollment !== undefined && (!/^[1-9]\d*$/.test(enrollment) || !Number.isSafeInteger(Number(enrollment)))) {
    throw new Error("선택한 학생을 확인하지 못했습니다. 명단에서 다시 선택해 주세요.");
  }
  const session = readAuthTokenEnvelopeSafely();
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant) throw new Error("로그인과 학원 정보를 확인한 뒤 다시 조회해 주세요.");
  const config = createAuthSessionBoundConfig(session.generation, undefined, tenant);
  const rows: AttendanceListItem[] = [];
  const ids = new Set<number>();
  let expectedCount: number | undefined;

  for (let page = 1; ; page += 1) {
    const { data } = await api.get<AttendanceListItem[] | {
      results: AttendanceListItem[]; count: number; next?: string | null;
    }>("/lectures/attendance/", {
      ...config,
      params: { session: sessionId, page, page_size: 500, ordering: "name", schedule, enrollment },
    });
    const items = Array.isArray(data) ? data : data?.results;
    const count = Array.isArray(data) ? items.length : data?.count;
    if (enrollment !== undefined) verifySelectedAttendance(data, sessionId, Number(enrollment));
    const next = Array.isArray(data) ? null : data?.next;
    if (!Array.isArray(items) || (page > 1 && Array.isArray(data))
      || !Number.isSafeInteger(count) || count < 0
      || (next != null && (typeof next !== "string" || !next))) {
      throw new Error("출석 명단 응답을 확인하지 못했습니다. 다시 조회해 주세요.");
    }
    if (page === 1) expectedCount = count;
    else if (count !== expectedCount) {
      throw new Error("조회 중 출석 명단이 변경되었습니다. 다시 조회해 주세요.");
    }
    for (const item of items) {
      if (!item || !Number.isSafeInteger(item.id) || item.id <= 0 || ids.has(item.id)) {
        throw new Error("출석 명단에 누락되거나 중복된 항목이 있습니다. 다시 조회해 주세요.");
      }
      ids.add(item.id);
      rows.push(item);
    }
    if (!next) {
      if (rows.length !== expectedCount) {
        throw new Error("출석 명단 전체를 불러오지 못했습니다. 다시 조회해 주세요.");
      }
      return rows;
    }
    if (!items.length || rows.length >= count) {
      throw new Error("출석 명단 전체를 불러오지 못했습니다. 다시 조회해 주세요.");
    }
  }
}

/**
 * 차시 헤더에 표시할 출결 상태 집계.
 *
 * 목록 API와 같은 테넌트·차시 경계를 사용하고, 페이지 전체를 읽지 못하면
 * 일부 숫자를 정상 집계처럼 노출하지 않고 실패한다.
 */
export async function fetchAttendanceSummary(
  sessionId: number,
): Promise<AttendanceSummary> {
  const pageSize = 500;
  const maxPages = 100;
  const counts: Record<string, number> = {};
  let page = 1;
  let expectedTotal: number | null = null;
  let collected = 0;

  while (page <= maxPages) {
    const result = await fetchAttendance(sessionId, { page, page_size: pageSize });
    expectedTotal ??= result.count;

    if (result.data.length === 0) break;

    for (const row of result.data) {
      const rawStatus = typeof row.status === "string" ? row.status.trim().toUpperCase() : "";
      const status = rawStatus || "UNSET";
      counts[status] = (counts[status] ?? 0) + 1;
      collected += 1;
    }

    if (collected >= result.count || result.data.length < pageSize) break;
    page += 1;
  }

  const total = expectedTotal ?? collected;
  if (collected !== total) {
    throw new Error(`출결 집계를 완성하지 못했습니다. (${collected}/${total})`);
  }

  return { total, counts };
}

/** 등록 중인 학생과 명시적으로 퇴원한 학생을 구분한다. */
export async function fetchSessionRosterAttendance(
  sessionId: number
) {
  const enrolled: number[] = [];
  const withdrawn: number[] = [];
  let page = 1;
  const pageSize = 500;
  const MAX_PAGES = 100; // 안전 한계: 최대 50,000명
  let expectedTotal: number | null = null;
  let collected = 0;
  while (page <= MAX_PAGES) {
    const res = await fetchAttendance(sessionId, { page, page_size: pageSize });
    expectedTotal ??= res.count;
    const items = res.data ?? [];
    if (items.length === 0) break;
    for (const row of items) {
      const sid = row?.student_id ?? row?.enrollment?.student_id;
      if (typeof sid === "number" && Number.isFinite(sid)) {
        (row.status === "SECESSION" ? withdrawn : enrolled).push(sid);
      }
    }
    collected += items.length;
    if (items.length < pageSize || collected >= res.count) break;
    page += 1;
  }
  if (collected !== (expectedTotal ?? 0)) {
    throw new Error(`수강생 등록 명단을 완성하지 못했습니다. (${collected}/${expectedTotal})`);
  }
  return { enrolled, withdrawn };
}

/* =========================================================
 * 2️⃣ 출결 단건 수정 (상태 / 메모)
 * PATCH /api/v1/lectures/attendance/{id}/
 * ======================================================= */
export type SecessionScope = components["schemas"]["SecessionScopeEnum"];

type AttendanceUpdate = Pick<components["schemas"]["PatchedLectureAttendanceRequest"],
  "memo" | "planned_arrival_date" | "planned_arrival_time" | "confirm_secession" | "secession_scope" | "restore_scope"
> & { status?: string };

export async function updateAttendance(
  id: number,
  payload: AttendanceUpdate
) {
  if (payload.status === "SECESSION" && payload.confirm_secession !== true) {
    throw new Error("퇴원 처리는 명시 확인 후에만 실행할 수 있습니다.");
  }
  const res = await api.patch(`/lectures/attendance/${id}/`, payload);
  return res.data;
}

/* =========================================================
 * 2-1 출결 단건 삭제 (차시에서 수강생 제외)
 * DELETE /api/v1/lectures/attendance/{id}/
 * ======================================================= */
export async function deleteAttendance(id: number) {
  await api.delete(`/lectures/attendance/${id}/`);
}

/* =========================================================
 * 2-2 전체 현장 출석 (세션 내 모든 출결 → PRESENT)
 * POST /api/v1/lectures/attendance/bulk_set_present/
 * ======================================================= */
export async function bulkSetPresent(sessionId: number, schedule?: string | number) {
  const res = await api.post("/lectures/attendance/bulk_set_present/", {
    session: sessionId,
    ...(schedule !== undefined ? { schedule } : {}),
  });
  return res.data as {
    updated: number;
    session: number;
    undo_token: string | null;
    undo_expires_in: number | null;
  };
}

/* =========================================================
 * 2-3 전체 현장 출석 되돌리기 (서명 토큰 기준 원자 복원)
 * POST /api/v1/lectures/attendance/bulk_undo_present/
 * ======================================================= */
export async function bulkUndoPresent(undoToken: string) {
  const res = await api.post("/lectures/attendance/bulk_undo_present/", {
    undo_token: undoToken,
  });
  return res.data as { restored: number; session: number };
}

/* =========================================================
 * 3️⃣ 세션 기준 학생 등록
 * POST /api/v1/lectures/attendance/bulk_create/
 * ======================================================= */
export async function bulkCreateAttendance(
  sessionId: number,
  studentIds: number[]
) {
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    throw new Error("students 배열이 비어있습니다.");
  }

  const res = await api.post("/lectures/attendance/bulk_create/", {
    session: sessionId,
    students: studentIds,
  });
  return res.data;
}

/* =========================================================
 * 4️⃣ 강의 × 차시 출결 매트릭스
 * GET /api/v1/lectures/attendance/matrix/?lecture={id}
 * ======================================================= */

/** 강의 출결 매트릭스 응답 (세션에 등록된 수강생 + 차시별 출결) */
export type AttendanceMatrixSession = {
  id: number;
  order: number | null;
  session_type?: string | null;
  regular_order?: number | null;
  display_label?: string | null;
  date: string | null;
  /** 있으면 표시용 (숫자-only 레거시 제목 등) */
  title?: string | null;
};

export type AttendanceMatrixStudent = {
  student_id: number;
  name: string;
  phone: string | null;
  parent_phone: string | null;
  profile_photo_url?: string | null;
  name_highlight_clinic_target?: boolean;
  /** session_id 문자열 키 → { attendance_id, status } */
  attendance: Record<string, AttendanceMatrixCell>;
};

export type AttendanceMatrixCell = {
  attendance_id: number;
  status: string;
};

export type AttendanceMatrixResponse = {
  lecture: { id: number; title: string; color?: string | null; chip_label?: string | null };
  sessions: AttendanceMatrixSession[];
  students: AttendanceMatrixStudent[];
};

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function normalizeMatrixSession(value: unknown): AttendanceMatrixSession | null {
  if (!isRecord(value)) return null;
  const id = toNumber(value.id);
  if (id == null) return null;
  return {
    id,
    order: toNumber(value.order),
    session_type: toStringOrNull(value.session_type),
    regular_order: toNumber(value.regular_order),
    display_label: toStringOrNull(value.display_label),
    date: toStringOrNull(value.date),
    title: toStringOrNull(value.title),
  };
}

function normalizeMatrixCell(value: unknown): AttendanceMatrixCell | null {
  if (!isRecord(value)) return null;
  const status = toStringOrNull(value.status);
  if (!status) return null;
  return {
    attendance_id: toNumber(value.attendance_id) ?? 0,
    status,
  };
}

function normalizeMatrixAttendance(value: unknown): Record<string, AttendanceMatrixCell> {
  if (!isRecord(value)) return {};
  const result: Record<string, AttendanceMatrixCell> = {};
  for (const [sessionId, cellValue] of Object.entries(value)) {
    const cell = normalizeMatrixCell(cellValue);
    if (cell) result[sessionId] = cell;
  }
  return result;
}

function normalizeMatrixStudent(value: unknown): AttendanceMatrixStudent | null {
  if (!isRecord(value)) return null;
  const studentId = toNumber(value.student_id);
  if (studentId == null) return null;
  return {
    student_id: studentId,
    name: toStringOrNull(value.name) ?? "",
    phone: toStringOrNull(value.phone),
    parent_phone: toStringOrNull(value.parent_phone),
    profile_photo_url: toStringOrNull(value.profile_photo_url),
    name_highlight_clinic_target: value.name_highlight_clinic_target === true,
    attendance: normalizeMatrixAttendance(value.attendance),
  };
}

function normalizeMatrixLecture(value: unknown, fallbackId: number) {
  if (!isRecord(value)) {
    return { id: fallbackId, title: "", color: null, chip_label: null };
  }
  return {
    id: toNumber(value.id) ?? fallbackId,
    title: toStringOrNull(value.title) ?? "",
    color: toStringOrNull(value.color),
    chip_label: toStringOrNull(value.chip_label),
  };
}

export async function fetchAttendanceMatrix(
  lectureId: number
): Promise<AttendanceMatrixResponse> {
  const res = await api.get("/lectures/attendance/matrix/", {
    params: { lecture: lectureId },
  });
  const raw = isRecord(res.data) ? res.data : {};
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions.map(normalizeMatrixSession).filter((item): item is AttendanceMatrixSession => item != null)
    : [];
  const students = Array.isArray(raw.students)
    ? raw.students.map(normalizeMatrixStudent).filter((item): item is AttendanceMatrixStudent => item != null)
    : [];

  return {
    lecture: normalizeMatrixLecture(raw.lecture, lectureId),
    sessions,
    students,
  };
}

/* =========================================================
 * 5️⃣ 출결 엑셀 내보내기 (비동기 job → 폴링 후 다운로드)
 * POST /lectures/attendance/excel/ → job_id → GET /jobs/<id>/ 폴링 → download_url
 * ======================================================= */
export async function downloadAttendanceExcel(lectureId: number): Promise<void> {
  const res = await api.post<{ job_id: string; status: string }>(
    "/lectures/attendance/excel/",
    { lecture_id: lectureId }
  );
  const jobId = res.data?.job_id;
  if (!jobId) throw new Error("Export job could not be started.");

  const data = await pollJobUntilDone(jobId);
  const url = data.result?.download_url;
  const filename = data.result?.filename;
  if (!url) throw new Error("Export completed but no download link.");
  downloadFromUrl(url, filename || "attendance.xlsx");
}
