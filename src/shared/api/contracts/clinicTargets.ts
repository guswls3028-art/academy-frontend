import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { listFromApiResponse } from "@/shared/api/response";
import type { HomeworkSubmissionState } from "@/shared/scoring/homeworkStatus";

export type ClinicReason = "exam" | "homework" | "both";

export type ResolutionType =
  | "EXAM_PASS"
  | "HOMEWORK_PASS"
  | "MANUAL_OVERRIDE"
  | "WAIVED"
  | "CARRIED_OVER"
  | "SOURCE_REMOVED"
  | "BOOKING_LEGACY"
  | null;

export type AttemptHistoryEntry = {
  attempt_index: number;
  score: number | null;
  max_score: number | null;
  passed: boolean;
  at: string | null;
};

export type ClinicResolutionHistoryEntry = {
  at?: string | null;
  action?: string;
  resolution_type?: Exclude<ResolutionType, null> | null;
  evidence?: Record<string, unknown> | null;
};

export type ClinicLinkedBooking = {
  plan_item_id: number;
  participant_id: number;
  session_id: number;
  session_date: string;
  session_start_time: string;
  session_end_time: string;
  location: string;
  participant_status: "pending" | "booked" | "attended" | "no_show" | "cancelled" | "rejected";
  preferred_start_time: string | null;
  preferred_end_time: string | null;
  student_request_memo: string;
  staff_memo: string;
  linked_at: string;
  linked_by_id: number | null;
  linkage_source: "participant_plan";
};

export type ClinicTarget = {
  enrollment_id: number;
  student_id?: number | null;
  student_name: string;
  session_title: string;
  session_label?: components["schemas"]["AdminClinicTarget"]["session_label"];
  clinic_reason?: ClinicReason;
  reason?: "score" | "confidence" | "missing";
  exam_score?: number | null;
  cutline_score?: number | null;
  homework_score?: number | null;
  homework_assignment_id?: number | null;
  submission_state?: HomeworkSubmissionState | null;
  homework_cutline?: number | null;
  homework_cutline_mode?: "PERCENT" | "COUNT";
  homework_cutline_value?: number;
  homework_round_unit_percent?: number;
  meta_status?: "NOT_SUBMITTED" | null;
  clinic_link_id?: number | null;
  cycle_no?: number;
  resolution_type?: ResolutionType;
  resolved_at?: string | null;
  resolution_evidence?: Record<string, unknown> | null;
  resolution_history?: ClinicResolutionHistoryEntry[];
  linked_bookings?: ClinicLinkedBooking[];
  session_id?: number;
  lecture_id?: number;
  exam_id?: number | null;
  source_type?: "exam" | "homework" | null;
  source_id?: number | null;
  source_title?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  name_highlight_clinic_target?: boolean;
  parent_phone?: string;
  student_phone?: string;
  school?: string;
  school_type?: string;
  grade?: number | null;
  profile_photo_url?: string | null;
  max_score?: number | null;
  latest_attempt_index?: number;
  attempt_history?: AttemptHistoryEntry[];
  created_at: string | null;
};

export type RetakeResponse = {
  passed: boolean;
  score: number;
  max_score: number;
  pass_score?: number | null;
  attempt_index: number;
  resolution_type: ResolutionType;
  resolved_at: string | null;
  clinic_link_id: number;
};

export type ClinicTargetParams = {
  section_id?: number;
  include_resolved?: boolean;
};

export async function fetchClinicTargets(params?: ClinicTargetParams) {
  const res = await api.get("/results/admin/clinic-targets/", { params });
  return listFromApiResponse<ClinicTarget>(res.data);
}
