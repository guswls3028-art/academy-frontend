import api, { type ApiRequestConfig } from "@/shared/api/axios";
import type { RegistrationPasswordChoice } from "@/shared/product/students/RegistrationPasswordConfirmation";
import { appendRegistrationPasswords } from "./students";

export type FirstNotices = {
  student_notice: "auto" | "skip";
  parent_notice: "auto" | "skip";
};
export type CoursePreview = {
  lecture: number;
  lecture_title: string;
  file_lecture_title: string;
  worksheet_name: string;
  new_count: number;
  existing_count: number;
  already_count: number;
  excluded_count: number;
  first_count: number;
  fee_count: number;
  student_phone_available: boolean;
  parent_phone_available: boolean;
  parent_required: boolean;
  parent_account_row_count?: number;
  student_first?: boolean;
  rows: { row: number; name: string; status: "new" | "existing" | "already" | "excluded"; reason: string }[];
  confirmed_job_id?: string;
};

type Confirmation = FirstNotices & { previewId: string; passwords: RegistrationPasswordChoice | null };

export async function requestCourseImport(
  lecture: number, file: File, config: ApiRequestConfig, confirmation?: Confirmation, worksheetName?: string,
) {
  const form = new FormData();
  form.append("lecture", String(lecture));
  form.append("file", file);
  if (worksheetName) form.append("worksheet_name", worksheetName);
  if (confirmation) {
    form.append("preview_job_id", confirmation.previewId);
    form.append("student_notice", confirmation.student_notice);
    form.append("parent_notice", confirmation.parent_notice);
    if (confirmation.passwords) {
      appendRegistrationPasswords(form, confirmation.passwords);
      if (!confirmation.passwords.parentInitialPasswordMode) {
        form.delete("parent_initial_password_mode");
        form.delete("parent_initial_password");
      }
    }
  }
  const endpoint = confirmation ? "/students/course-import-confirm/" : "/students/course-import-preview/";
  const { data } = await api.post<{ job_id: string }>(endpoint, form, config);
  if (typeof data?.job_id !== "string" || !data.job_id.trim()) throw new Error("접수 결과를 확인하지 못했습니다.");
  return data.job_id;
}

export async function readCoursePreview(lecture: number, jobId: string, config: ApiRequestConfig) {
  const { data } = await api.get<{
    job_id?: string; status: string; result?: { course_preview?: CoursePreview }; error_message?: string;
  }>("/students/excel_job_status/" + encodeURIComponent(jobId) + "/", config);
  if (data.job_id && data.job_id !== jobId) throw new Error("선택한 파일의 검토 결과가 아닙니다.");
  if (["PENDING", "RUNNING", "QUEUED", "UNKNOWN"].includes(data.status)) return null;
  const plan = data.result?.course_preview;
  if (data.status !== "DONE" || data.error_message) {
    throw new Error(data.error_message || "엑셀을 검토할 수 없습니다. 양식과 내용을 확인해 주세요.");
  }
  if (!plan || plan.lecture !== lecture || !plan.lecture_title || !Array.isArray(plan.rows)
    || ![plan.new_count, plan.existing_count, plan.already_count, plan.excluded_count, plan.first_count, plan.fee_count]
      .every(count => Number.isSafeInteger(count) && count >= 0)
    || ![plan.student_phone_available, plan.parent_phone_available, plan.parent_required].every(value => typeof value === "boolean")
    || !plan.rows.every(row => Number.isSafeInteger(row.row) && typeof row.name === "string"
      && ["new", "existing", "already", "excluded"].includes(row.status))) {
    throw new Error("이 강의의 검토 결과를 확인하지 못했습니다. 다시 조회해 주세요.");
  }
  return plan;
}
