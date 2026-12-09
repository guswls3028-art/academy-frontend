import api from "@/shared/api/axios";
import { useProgram } from "@/shared/program";

export function useWeeklyGuideEnabled() {
  const { program } = useProgram();
  const code = program?.tenantCode?.toLowerCase() ?? "";
  return code === "movementhui" || (code.startsWith("qa-") && program?.feature_flags?.weekly_class_guide === true);
}

export function isWeeklyGuideSession(session: { session_type?: string | null; section_type?: string | null } | null | undefined) {
  return session?.session_type === "REGULAR" && session.section_type !== "CLINIC";
}

export const commonFields = {
  this_lesson: "이번 수업 내용", this_exam: "이번 시험 범위", this_homework: "이번 과제 내용",
  next_lesson: "다음 수업 예고", next_exam: "다음 시험 범위", next_homework: "다음 과제",
} as const;
export type Common = Record<keyof typeof commonFields, string>;
export const areas = ["이해", "응용", "자료 분석", "탐구 설계", "적용"] as const;
export type Student = {
  enrollment_id: number; student_id: number; student_name: string; completion_percent: number | null;
  exam_feedback: string; homework_feedback: string; dimensions: Partial<Record<typeof areas[number], number>>; published_at: string | null;
};
export type Report = { session_id: number; lecture_id: number; version: number; common: Common; students: Student[]; can_manage_grants: boolean };
export type Preview = { token: string; recipients: { enrollment_id: number; student_name: string; body: string; eligible: boolean; reason: string }[]; eligible_count: number };
export type Member = { membership_id: number; name: string; granted: boolean };
export type AttendancePlan = {
  enabled: boolean; default_time: string; version: number; due_at: string | null; state: string;
  checked: number; unchecked: number; accepted: number; excluded: number; detail: string;
};
export function reportApi(session: number, schedule: string | null) {
  const base = `/results/admin/sessions/${session}/weekly-guide/`;
  const config = { params: schedule === null ? {} : { schedule } };
  const attendance = `/lectures/weekly-guide/${session}/attendance/`;
  return {
    read: async (signal?: AbortSignal) => (await api.get<Report>(base, { ...config, signal })).data,
    save: async (version: number, common: Common, students: Omit<Student, "student_id" | "student_name" | "published_at">[]) =>
      (await api.put<Report>(base, { version, common, students }, config)).data,
    preview: async (enrollment_ids: number[]) => (await api.post<Preview>(base + "preview/", { enrollment_ids }, config)).data,
    confirm: async (token: string) => (await api.post<{ accepted_count: number }>(base + "confirm/", { token }, config)).data,
    grants: async (signal?: AbortSignal) => (await api.get<{ members: Member[] }>(base + "grants/", { ...config, signal })).data.members,
    setGrant: async (membership_id: number, granted: boolean) => (await api.put<{ members: Member[] }>(base + "grants/", { membership_id, granted }, config)).data.members,
    attendance: async (signal?: AbortSignal) => (await api.get<AttendancePlan>(attendance, { ...config, signal })).data,
    previewAttendance: async () => (await api.post<Preview>(attendance + "preview/", {}, config)).data,
    confirmAttendance: async (token: string) => (await api.post<{ accepted_count: number }>(attendance + "confirm/", { token }, config)).data,
    configure: async (enabled: boolean, default_time: string, version: number) =>
      (await api.put<AttendancePlan>(attendance, { enabled, default_time, version }, config)).data,
  };
}
export type GuideApi = ReturnType<typeof reportApi>;
