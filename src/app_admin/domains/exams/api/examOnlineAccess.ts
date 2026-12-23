import api from "@/shared/api/axios";

export type ExamAccessRow = {
  enrollment_id: number;
  student_id: number;
  student_name: string;
  school: string | null;
  grade: number | null;
  next_attempt: number;
  version: string;
  online_allowed: boolean;
  can_change: boolean;
  reason: string | null;
};

export type ExamAccessChange = Pick<ExamAccessRow, "enrollment_id" | "online_allowed"> & { expected_version: string };

const url = (examId: number) => `/exams/${examId}/online-access/`;

export async function fetchExamOnlineAccess(examId: number) {
  return (await api.get<{ items: ExamAccessRow[] }>(url(examId))).data.items;
}

export async function saveExamOnlineAccess(examId: number, items: ExamAccessChange[]) {
  return (await api.put<{ items: ExamAccessRow[] }>(url(examId), { items })).data.items;
}
