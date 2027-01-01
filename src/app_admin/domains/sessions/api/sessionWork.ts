import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import type { AttendanceStatus } from "@/shared/ui/badges/attendanceStatus";

export type SessionWorkRoster = components["schemas"]["SessionWorkRoster"];
export type SessionWorkGrade = components["schemas"]["SessionWorkGrade"];
export type SessionWorkMark = components["schemas"]["SessionWorkMark"];
export type WorkScope = {
  tenant: string; generation: string; userId: number; role: string;
  lectureId: number; sessionId: number; schedule: string | null;
};

export function isWorkScopeCurrent(scope: WorkScope) {
  return scope.tenant === getTenantCodeForApiRequest() && scope.generation === readActiveAuthGenerationSafely();
}

function validId(id: number) {
  return Number.isSafeInteger(id) && id > 0;
}

export async function fetchSessionWork(scope: WorkScope, signal: AbortSignal) {
  const { tenant, generation, sessionId, lectureId, schedule } = scope;
  if (!isWorkScopeCurrent(scope) || (schedule !== null && !/^(0|[1-9]\d*)$/.test(schedule))) {
    throw new Error("학원과 수업일을 다시 확인해 주세요.");
  }
  const { data } = await api.get<SessionWorkRoster>(`/results/admin/sessions/${sessionId}/work-roster/`, {
    ...createAuthSessionBoundConfig(generation, signal, tenant),
    params: schedule === null ? undefined : { schedule },
  });
  if (!isWorkScopeCurrent(scope) || data?.session_id !== sessionId || data.lecture_id !== lectureId
    || data.schedule_id !== (schedule === null ? null : Number(schedule))
    || !Array.isArray(data.unset) || !Array.isArray(data.grading)
    || data.unset.some(row => !validId(row?.enrollment_id) || !validId(row.attendance_id) || typeof row.student_name !== "string")
    || data.grading.some(row => !validId(row?.enrollment_id) || !validId(row.exam_id)
      || typeof row.student_name !== "string" || typeof row.exam_title !== "string"
      || (row.reason === "manual_review_required" && !validId(row.submission_id ?? 0)))) {
    throw new Error("선택한 차시의 업무 명단을 확인할 수 없습니다.");
  }
  return data;
}

export function isReviewReason(reason: string) {
  return reason === "manual_review_required" || reason === "objective_pending";
}

export function workPath(scope: WorkScope, row: SessionWorkMark | SessionWorkGrade) {
  const params = new URLSearchParams();
  if (scope.schedule !== null) params.set("schedule", scope.schedule);
  const attendance = "attendance_id" in row;
  if (attendance) {
    params.set("enrollment", String(row.enrollment_id));
    params.set("workMark", String(row.attendance_id));
  } else {
    params.set("workEnrollment", String(row.enrollment_id));
    params.set("workExam", String(row.exam_id));
    params.set("workReason", row.reason);
    if (row.reason === "manual_review_required" && row.submission_id) {
      params.set("workSubmission", String(row.submission_id));
    }
  }
  return `/workspace/lectures/${scope.lectureId}/sessions/${scope.sessionId}/${attendance ? "attendance" : "scores"}?${params}`;
}

export async function saveUnsetMark(scope: WorkScope, row: SessionWorkMark, status: AttendanceStatus) {
  if (status === "SECESSION" || status === "UNSET" || !isWorkScopeCurrent(scope)) {
    throw new Error("현재 선택한 출결을 저장할 수 없습니다.");
  }
  const { data } = await api.patch<components["schemas"]["LectureAttendance"]>(
    `/lectures/attendance/${row.attendance_id}/`, { status }, {
      ...createAuthSessionBoundConfig(scope.generation, undefined, scope.tenant),
      params: { work_unset: 1, work_session: scope.sessionId, work_enrollment: row.enrollment_id,
        work_schedule: scope.schedule ?? undefined },
    },
  );
  if (!isWorkScopeCurrent(scope) || data?.id !== row.attendance_id
    || data.enrollment_id !== row.enrollment_id || data.status !== status) {
    throw new Error("저장된 출결이 대상과 일치하지 않습니다.");
  }
}

export function matchingWork(roster: SessionWorkRoster, pathname: string, params: URLSearchParams) {
  const matches = (key: string, value: string | number) =>
    params.getAll(key).length === 1 && params.get(key) === String(value);
  if (pathname.endsWith("/attendance") && !params.has("workExam") && !params.has("workSubmission")) {
    return roster.unset.find(row => matches("enrollment", row.enrollment_id) && matches("workMark", row.attendance_id));
  }
  if (pathname.endsWith("/scores") && !params.has("workMark")
    && !["gradingExamId", "omrReviewExamId", "reviewExam", "reviewEnrollment", "omrRetryExamId"].some(key => params.has(key))) {
    return roster.grading.find(row => matches("workExam", row.exam_id)
      && matches("workEnrollment", row.enrollment_id) && matches("workReason", row.reason)
      && (row.reason === "manual_review_required"
        ? row.submission_id != null && matches("workSubmission", row.submission_id) : !params.has("workSubmission"))
      && (row.reason === "subjective_pending" || isReviewReason(row.reason)));
  }
}
