import api from "@/shared/api/axios";

export type TeacherTask = "feedback" | "grading" | "reply" | "clinic";
export type TeacherDraft = {
  task: TeacherTask;
  text: string;
  transcript?: string;
  score?: number | null;
  breakdown?: { criterion: string; maximum: number; earned: number; deduction: number; reason: string }[];
  confidence?: "high" | "medium" | "low";
  date?: string;
  start_time?: string;
  duration_minutes?: number;
  location?: string;
  capacity?: number | null;
  review_status: "teacher_review_required";
};

const jobs = "/tools/teacher-drafts/jobs/";

export async function startTeacherDraft(body: FormData) {
  const { data } = await api.post<{ job_id: string }>(jobs, body);
  if (!data.job_id || typeof data.job_id !== "string") throw new Error("작업을 확인할 수 없습니다.");
  return data.job_id;
}

export async function checkTeacherDraft(task: TeacherTask, id: string, signal: AbortSignal) {
  const { data } = await api.get<{ job_id: string; status: string; result?: TeacherDraft }>(
    jobs + encodeURIComponent(id) + "/", { signal },
  );
  if (data.job_id !== id) return "failed";
  if (["PENDING", "VALIDATING", "RUNNING", "QUEUED", "RETRYING"].includes(data.status)) return "waiting";
  const result = data.result;
  if (data.status !== "DONE" || result?.task !== task || result.review_status !== "teacher_review_required"
    || typeof result.text !== "string" || !result.text.trim()) return "failed";
  return result;
}
