/** Opt-in checks only. Enrollment, notices and attendance stay in their existing editors. */
import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { ORDERED_ATTENDANCE_STATUS } from "@/shared/ui/badges/attendanceStatus";

type Schema = components["schemas"];
export type LessonScope = { tenant: string; generation: string; userId: number; role: string };
export type LessonSelection = { studentId?: number; lectureId?: number; sessionId?: number };
export type LessonChoice = { id: number; label: string };
export type LessonStatus = "student" | "lecture" | "session" | "enroll" | "reactivate"
  | "assign" | "withdrawn" | "inconsistent" | "attendance" | "complete";
export type LessonSnapshot = {
  student?: LessonChoice;
  lectures: LessonChoice[];
  sessions: LessonChoice[];
  status: LessonStatus;
  enrollmentId?: number;
  attendanceStatus?: Schema["SessionAttendanceStatus"];
};

type Page<T> = { count: number; next: string | null; results: T[]; page_size?: number };
type Mark = Schema["LectureAttendance"] & { student_id: number };
type NamedStudent = Pick<Schema["StudentDetail"], "id" | "name" | "tenant" | "deleted_at" | "ps_number">;

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("선택한 학생과 수업 정보를 다시 확인해 주세요.");
}

export function lessonScopeCurrent(scope: LessonScope) {
  return !!scope.tenant && !!scope.generation && validId(scope.userId)
    && ["owner", "admin", "teacher", "staff"].includes(scope.role)
    && getTenantCodeForApiRequest() === scope.tenant && readActiveAuthGenerationSafely() === scope.generation;
}

function requestFor(scope: LessonScope, signal: AbortSignal) {
  return async function read<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
    check(!signal.aborted && lessonScopeCurrent(scope));
    const result = await api.get<T>(path, {
      ...createAuthSessionBoundConfig(scope.generation, signal, scope.tenant), params,
    });
    check(!signal.aborted && lessonScopeCurrent(scope));
    return result.data;
  };
}

function requireUnique<T extends { id: number }>(rows: T[]) {
  check(Array.isArray(rows) && rows.every(row => validId(row.id))
    && new Set(rows.map(row => row.id)).size === rows.length);
}

function studentChoice(student: NamedStudent): LessonChoice {
  check(validId(student.id) && validId(student.tenant) && student.name.trim() && student.deleted_at === null);
  return { id: student.id, label: [student.name, student.ps_number].filter(Boolean).join(" · ") };
}

export async function searchLessonStudents(scope: LessonScope, search: string, page: number, signal: AbortSignal) {
  check(validId(page));
  const result = await requestFor(scope, signal)<Page<Schema["StudentList"]>>("/students/", {
    page, page_size: 20, ...(search.trim() ? { search: search.trim() } : {}),
  });
  requireUnique(result.results);
  const { count, next, results, page_size: size } = result;
  check(Number.isSafeInteger(count) && count >= 0 && size === 20 && (page === 1 || results.length > 0));
  const offset = (page - 1) * size;
  check(results.length === Math.min(size, count - offset) && new Set(results.map(row => row.tenant)).size <= 1);
  const hasNext = offset + results.length < count;
  check(hasNext ? typeof next === "string" && next.length > 0 : next === null);
  return { items: results.map(studentChoice), hasNext };
}

function exactRow<T extends { id: number }>(data: T[] | Page<T>): T | undefined {
  const rows = Array.isArray(data) ? data : data.results;
  requireUnique(rows);
  check(rows.length <= 1 && (Array.isArray(data) || (data.next === null && data.count === rows.length)));
  return rows[0];
}

export async function loadFirstLesson(
  scope: LessonScope, selected: LessonSelection, signal: AbortSignal,
): Promise<LessonSnapshot> {
  const { studentId, lectureId, sessionId } = selected;
  check(lessonScopeCurrent(scope) && !signal.aborted);
  check([studentId, lectureId, sessionId].every(id => id === undefined || validId(id)));
  check((sessionId === undefined || lectureId !== undefined) && (lectureId === undefined || studentId !== undefined));
  if (studentId === undefined) return { status: "student", lectures: [], sessions: [] };

  const read = requestFor(scope, signal);
  const [detail, courses, lessons] = await Promise.all([
    read<Schema["StudentDetail"]>(`/students/${studentId}/`),
    read<Schema["Lecture"][]>("/lectures/lectures/", { is_active: true }),
    lectureId === undefined ? [] : read<Schema["LectureSession"][]>("/lectures/sessions/", { lecture: lectureId }),
  ]);
  check(detail.id === studentId && Array.isArray(detail.enrollments));
  const student = studentChoice(detail);
  requireUnique(courses);
  requireUnique(lessons);
  const lectures = courses.filter(course => {
    check(course.tenant === detail.tenant && typeof course.is_active === "boolean");
    return course.is_active && !course.is_system;
  }).map(course => {
    const label = course.title || course.name;
    check(label?.trim());
    return { id: course.id, label };
  });
  if (lectureId === undefined) return { status: "lecture", student, lectures, sessions: [] };
  check(lectures.some(course => course.id === lectureId));
  const sessions = lessons.map(lesson => {
    check(lesson.lecture === lectureId);
    const title = lesson.display_label || lesson.title;
    check(title?.trim());
    const label = [lesson.section_label, title, lesson.date]
      .filter(Boolean).join(" · ");
    return { id: lesson.id, label };
  });
  const choices = { student, lectures, sessions };
  if (sessionId === undefined) return { ...choices, status: "session" };
  check(sessions.some(lesson => lesson.id === sessionId));
  const matching = detail.enrollments.filter(entry => entry.lecture === lectureId);
  const enrollment = exactRow(matching);
  if (!enrollment) return { ...choices, status: "enroll" };
  check(enrollment.student === studentId && enrollment.lecture_active === true);
  const enrollmentId = enrollment.id;
  if (enrollment.status !== "ACTIVE") {
    check(enrollment.status === "INACTIVE" || enrollment.status === "PENDING");
    return { ...choices, status: "reactivate", enrollmentId };
  }

  // Re-read the two independent facts for one person only. Never assign a
  // learner to repair a missing attendance row or infer a mark from membership.
  const params = { session: sessionId, enrollment: enrollmentId };
  const [assigned, attendance] = await Promise.all([
    read<Schema["SessionEnrollment"][]>("/enrollments/session-enrollments/", params),
    read<Page<Mark> | Mark[]>("/lectures/attendance/", params),
  ]);
  const assignment = exactRow(assigned);
  const mark = exactRow(attendance);
  if (assignment) {
    check(assignment.session === sessionId && assignment.enrollment === enrollmentId
      && assignment.student_id === studentId && assignment.tenant === detail.tenant
      && assignment.enrollment_status === "ACTIVE");
  }
  if (!mark) return { ...choices, enrollmentId, status: assignment ? "inconsistent" : "assign" };
  check(mark.session === sessionId && mark.enrollment_id === enrollmentId && mark.student_id === studentId
    && mark.enrollment_status === "ACTIVE" && mark.status && ORDERED_ATTENDANCE_STATUS.includes(mark.status));
  const snapshot = { ...choices, enrollmentId, attendanceStatus: mark.status };
  if (mark.status === "SECESSION") return { ...snapshot, status: "withdrawn" };
  if (!assignment) return { ...snapshot, status: "inconsistent" };
  return { ...snapshot, status: mark.status === "UNSET" ? "attendance" : "complete" };
}
