// PATH: src/shared/api/contracts/sessionEnrollments.ts
import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";

export type SessionEnrollmentStatus = "ACTIVE" | "INACTIVE" | "PENDING";

export type SessionEnrollmentRow = Partial<Pick<components["schemas"]["SessionEnrollment"],
  "lecture_memo" | "lecture_memo_updated_at" | "student_memo">> & {
  id: number;
  session: number;
  enrollment: number;
  student_id?: number;
  student_name: string;
  enrollment_status: SessionEnrollmentStatus | null;
  student_school?: string | null;
  student_grade?: number | null;
  created_at?: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asString(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  return String(value);
}

function asNullableNumber(value: unknown): number | null {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : null;
}

function asNumber(value: unknown, fallback = 0): number {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function asEnrollmentStatus(value: unknown): SessionEnrollmentStatus | null {
  return value === "ACTIVE" || value === "INACTIVE" || value === "PENDING"
    ? value
    : null;
}

function unwrapList(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const record = asRecord(data);
  const rows = Array.isArray(record.results) ? record.results : record.data;
  if (!Array.isArray(rows) || record.next || (record.count !== undefined && record.count !== rows.length)) {
    throw new Error("차시 수강생 명단 전체를 확인하지 못했습니다. 다시 시도해 주세요.");
  }
  return rows;
}

function normalizeSessionEnrollment(raw: unknown): SessionEnrollmentRow {
  const record = asRecord(raw);
  const studentId = asNullableNumber(record.student_id);
  return {
    id: asNumber(record.id),
    session: asNumber(record.session),
    enrollment: asNumber(record.enrollment),
    ...(studentId != null ? { student_id: studentId } : {}),
    student_name: asString(record.student_name),
    lecture_memo: asString(record.lecture_memo),
    lecture_memo_updated_at: asString(record.lecture_memo_updated_at),
    student_memo: asString(record.student_memo),
    enrollment_status: asEnrollmentStatus(record.enrollment_status),
    student_school: asNullableString(record.student_school),
    student_grade: asNullableNumber(record.student_grade),
    created_at: asString(record.created_at),
  };
}

export function activeSessionEnrollments(
  rows: SessionEnrollmentRow[],
): SessionEnrollmentRow[] {
  return rows.filter((row) => row.enrollment_status === "ACTIVE");
}

export async function fetchActiveSessionEnrollments(
  sessionId: number,
): Promise<SessionEnrollmentRow[]> {
  return activeSessionEnrollments(await fetchSessionEnrollments(sessionId));
}

export async function fetchSessionEnrollments(
  sessionId: number,
  signal?: AbortSignal,
): Promise<SessionEnrollmentRow[]> {
  const res = await api.get("/enrollments/session-enrollments/", {
    params: { session: sessionId }, signal,
  });
  return unwrapList(res.data).map(normalizeSessionEnrollment);
}

export async function bulkCreateSessionEnrollments(
  sessionId: number,
  enrollmentIds: number[]
) {
  const res = await api.post("/enrollments/session-enrollments/bulk_create/", {
    session: sessionId,
    enrollments: enrollmentIds,
  });
  return res.data;
}
