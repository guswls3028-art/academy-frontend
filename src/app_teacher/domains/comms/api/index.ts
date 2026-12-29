// PATH: src/app_teacher/domains/comms/api/index.ts
// 소통 도메인 API — community + registration + messaging
import { isAxiosError } from "axios";
import api from "@/shared/api/axios";
import { countFromApiResponse, listFromApiResponse } from "@/shared/api/response";
import {
  matchesAssignment,
  type AssignmentFilter,
  type QuestionAssignment,
  createCommunityPhotoReply,
  deleteCommunityPost,
  deleteCommunityPostAttachment,
  deleteCommunityReply,
  uploadCommunityPostAttachments,
  type CommunityDeleteResult,
  type PostAttachment as ReplyAttachment,
  type ReplyPhotoBatch,
  type ReplyReview,
} from "@/shared/api/contracts/community";

export { teacherCommsQueryKeys } from "../queryKeys";

/* ─── Types ─── */
export interface Post {
  qna_assignment?: QuestionAssignment | null;
  id: number;
  post_type: string;
  title: string;
  content: string;
  attachments?: PostAttachment[];
  author_display_name?: string;
  created_by_display?: string;
  category_label?: string | null;
  author_role?: string;
  replies_count?: number;
  is_urgent?: boolean;
  is_pinned?: boolean;
  created_at: string;
}

export interface Reply {
  id: number;
  attachments?: ReplyAttachment[];
  post: number;
  content: string;
  author_display_name?: string;
  created_by_display?: string | null;
  author_role?: string;
  created_at: string;
}

export interface PostAttachment {
  id: number;
  original_name: string;
  size_bytes: number;
  content_type?: string | null;
  download_url?: string | null;
  created_at: string;
}

export interface RegistrationRequest {
  parent_password_selected?: boolean;
  id: number;
  name: string;
  phone: string;
  parent_phone: string;
  school_type: string;
  grade: string;
  gender: string;
  memo: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  elementary_school?: string;
  middle_school?: string;
  high_school?: string;
}

export interface MessageTemplate {
  id: number;
  name: string;
  category: string;
  subject: string;
  body: string;
}

/* ─── Scope Nodes ─── */
export interface ScopeNode {
  id: number;
  level: "COURSE" | "SESSION";
  lecture: number;
  session: number | null;
  lecture_title: string;
  session_title: string | null;
}

export async function fetchScopeNodes(): Promise<ScopeNode[]> {
  const res = await api.get("/community/scope-nodes/", { params: { page_size: 500 } });
  return listFromApiResponse<ScopeNode>(res.data);
}

/* ─── Community ─── */
export async function fetchPosts(postType: string, pageSize = 30, search?: string, assignment: AssignmentFilter = "all", page = 1) {
  const qna = postType === "qna";
  const res = await api.get("/community/posts/", {
    params: {
      post_type: postType, page_size: pageSize, ordering: "-created_at", q: search || undefined,
      ...(qna ? { page, qna_assignments: 1, qna_assignment: assignment === "all" ? undefined : assignment } : {}),
    },
  });
  const rows = listFromApiResponse<Post>(res.data);
  if (qna && rows.some((post) => !matchesAssignment(post.qna_assignment, assignment))) {
    throw new Error("담당자 정보를 확인할 수 없습니다.");
  }
  const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return { rows, mine: count(res.data?.my_pending), vacant: count(res.data?.unassigned_pending),
    hasNext: qna && !!res.data?.next };
}

export async function fetchPostDetail(postId: number): Promise<Post> {
  const res = await api.get(`/community/posts/${postId}/`);
  return res.data;
}

export async function fetchPostReplies(postId: number): Promise<Reply[]> {
  const res = await api.get(`/community/posts/${postId}/replies/`);
  return listFromApiResponse<Reply>(res.data);
}

export async function createReply(postId: number, content: string, photos?: ReplyPhotoBatch, review?: ReplyReview): Promise<Reply> {
  if (photos) return createCommunityPhotoReply(api, postId, content, photos, review);
  const res = await api.post(`/community/posts/${postId}/replies/`, { content, ...review });
  return res.data;
}

export function deleteReply(postId: number, replyId: number) {
  return deleteCommunityReply(api, postId, replyId);
}

export async function createPost(data: {
  post_type: string;
  title: string;
  content: string;
  node_ids: number[];
  category_label?: string;
  is_urgent?: boolean;
  is_pinned?: boolean;
}): Promise<Post> {
  const res = await api.post("/community/posts/", data);
  return res.data;
}

export async function updatePost(postId: number, data: {
  title?: string;
  content?: string;
  is_urgent?: boolean;
  is_pinned?: boolean;
}): Promise<Post> {
  const res = await api.patch(`/community/posts/${postId}/`, data);
  return res.data;
}

export async function deletePost(postId: number): Promise<CommunityDeleteResult> {
  return deleteCommunityPost(api, postId);
}

export async function togglePostPin(postId: number, isPinned: boolean): Promise<Post> {
  const res = await api.patch(`/community/posts/${postId}/`, { is_pinned: isPinned });
  return res.data;
}

/* ─── Attachments ─── */
export async function uploadPostAttachments(postId: number, files: File[], requestKey: string): Promise<unknown> {
  return uploadCommunityPostAttachments(api, postId, files, requestKey);
}

export async function fetchPostAttachmentDownload(postId: number, attachmentId: number): Promise<{
  url: string;
  original_name: string;
}> {
  const res = await api.get(`/community/posts/${postId}/attachments/${attachmentId}/download/`);
  return res.data;
}

export async function deletePostAttachment(postId: number, attachmentId: number): Promise<CommunityDeleteResult> {
  return deleteCommunityPostAttachment(api, postId, attachmentId);
}

/* ─── Registration Requests ─── */
export async function fetchRegistrationRequests(
  status = "pending",
  page = 1,
  pageSize = 20,
): Promise<{ results: RegistrationRequest[]; count: number }> {
  const res = await api.get("/students/registration_requests/", {
    params: { status, page, page_size: pageSize },
  });
  const results = listFromApiResponse<RegistrationRequest>(res.data);
  return {
    results,
    count: countFromApiResponse(res.data, results.length),
  };
}

export async function approveRegistration(id: number, choice: { parentInitialPasswordMode?: string; parentInitialPassword: string }): Promise<void> {
  await api.post(`/students/registration_requests/${id}/approve/`, choice.parentInitialPasswordMode ? { parent_initial_password_mode: choice.parentInitialPasswordMode, parent_initial_password: choice.parentInitialPassword } : {});
}

export async function rejectRegistration(id: number): Promise<void> {
  await api.post(`/students/registration_requests/${id}/reject/`);
}

/* ─── Messaging ─── */
export async function fetchMessageTemplates(): Promise<MessageTemplate[]> {
  const res = await api.get("/messaging/templates/", { params: { page_size: 100 } });
  return listFromApiResponse<MessageTemplate>(res.data);
}

export interface MessageSendDraft {
  student_ids: number[];
  send_to: "student" | "parent";
  message_mode: "alimtalk";
  raw_body: string;
  raw_subject?: string;
  template_id?: number;
  block_category?: string;
  scheduled_send_at?: string | null;
}

export interface MessageSendReceipt {
  request_id: string;
  accepted_count: number;
  enqueued: number;
  scheduled: number;
  enqueue_failed: number;
  cancelled_count: number;
  skipped_no_phone: number;
}

export async function sendMessage(payload: MessageSendDraft & { client_request_id: string }): Promise<MessageSendReceipt> {
  let receipt: MessageSendReceipt;
  try {
    receipt = (await api.post<MessageSendReceipt>("/messaging/send/", payload)).data;
  } catch (error) {
    // A committed request with only failed outboxes has a receipt even on HTTP 503.
    if (!isAxiosError<MessageSendReceipt>(error) || error.response?.status !== 503
      || !error.response.data?.enqueue_failed) throw error;
    receipt = error.response.data;
  }
  if (receipt?.request_id !== payload.client_request_id || receipt.accepted_count < 1 ||
      ![receipt.accepted_count, receipt.enqueued, receipt.scheduled, receipt.enqueue_failed,
        receipt.cancelled_count, receipt.skipped_no_phone].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error("이번 발송 요청의 접수 내역을 확인하지 못했습니다.");
  }
  return receipt;
}

export interface MessageSendPreflight {
  can_send: boolean;
  recipient: {
    selected: number;
    resolved: number;
    valid_phone: number;
    skipped_no_phone: number;
    duplicate_phone: number;
    unique_phone: number;
    invalid_or_deleted: number;
  };
  template: {
    ok: boolean;
    name: string;
    detail: string;
  };
  preview_recipients: Array<{
    student_id: number;
    student_name: string;
    phone: string;
    excluded: boolean;
    exclude_reason: string;
    full_message_body: string;
  }>;
  blockers: Array<{ code: string; title: string; detail: string }>;
  warnings: Array<{ code: string; title: string; detail: string }>;
}

export async function preflightMessage(payload: MessageSendDraft): Promise<MessageSendPreflight> {
  const res = await api.post<MessageSendPreflight>("/messaging/send/preflight/", payload);
  return res.data;
}

/* ─── Message Log (발송 이력) ─── */
export interface MessageLogItem {
  id: number;
  sent_at: string;
  success: boolean;
  status?: "processing" | "sending" | "sent" | "retryable_failed" | "failed" | "ambiguous" | string;
  provider_evidence?: boolean;
  provider_message_reference?: string;
  provider_delivery_status?: "unavailable" | "provider_accepted" | "delivered" | "failed";
  provider_status_code?: string;
  provider_delivery_checked_at?: string | null;
  provider_delivery_failure_reason?: string;
  amount_deducted: string;
  recipient_summary?: string;
  current_recipient_phone?: string;
  template_summary?: string;
  failure_reason?: string | null;
  message_body?: string;
  message_mode?: string;
}

export async function fetchMessageLog(page = 1, pageSize = 20): Promise<{ results: MessageLogItem[]; count: number }> {
  const res = await api.get("/messaging/log/", { params: { page, page_size: pageSize } });
  const results = listFromApiResponse<MessageLogItem>(res.data);
  return { results, count: countFromApiResponse(res.data, results.length) };
}

/** Read the existing record's provider status; never resend or requeue it. */
export async function fetchMessageLogDetail(id: number): Promise<MessageLogItem> {
  const res = await api.get<MessageLogItem>(`/messaging/log/${id}/`, { params: { verify_provider: true } });
  return res.data;
}

/* ─── Messaging Info & Templates ─── */
export interface MessagingInfo {
  messaging_provider: "solapi";
  channel_source?: "common_owner" | "tenant_pending" | "tenant_verified" | "tenant_suspended";
  resolved_pf_id?: string;
  alimtalk_available?: boolean;
  has_own_credentials?: boolean;
  delivery_policy?: "verified_tenant_or_common_alimtalk";
  messaging_disabled?: boolean;
  messaging_disabled_reason?: string;
  tenant_messaging_enabled?: boolean;
  messaging_ops_hold?: boolean;
  can_manage_messaging?: boolean;
  custom_channel_status?: "not_configured" | "pending_templates" | "active" | "suspended";
  custom_channel_registered?: boolean;
  custom_channel_reference?: string;
  custom_channel_approved_templates?: number;
  custom_channel_required_templates?: number;
  custom_channel_test_available?: boolean;
  custom_channel_last_test_status?: "" | "sent" | "failed" | "ambiguous";
  custom_channel_last_tested_at?: string | null;
}

export async function fetchMessagingInfo(): Promise<MessagingInfo> {
  const res = await api.get("/messaging/info/");
  return res.data;
}

/* ─── Test credentials (연동 상태 테스트) ─── */
export interface TestCredentialsResult {
  all_ok: boolean;
  summary?: string;
  checks: Array<{ ok: boolean; message: string }>;
}

export async function testCredentials(): Promise<TestCredentialsResult> {
  const res = await api.post("/messaging/test-credentials/");
  return res.data;
}

export interface MsgTemplate {
  id: number;
  category: string;
  name: string;
  subject?: string;
  body: string;
  is_default?: boolean;
  is_user_default?: boolean;
  is_system?: boolean;
  can_delete?: boolean;
  delete_block_reason?: string;
  alimtalk_envelope_type?: string;
  alimtalk_readiness?: "ready" | "provider_template_missing" | "system_managed" | "envelope_selection_required" | string;
}

export interface AutoSendConfig {
  id: number | null;
  trigger: string;
  template: number | MsgTemplate | null;
  template_id?: number | null;
  template_name?: string;
  template_subject?: string;
  template_body?: string;
  template_solapi_status?: string;
  effective_solapi_template_id?: string;
  effective_template_solapi_status?: string;
  effective_template_source?: "unified" | "unified_missing" | "owner_exact" | "missing" | string;
  effective_template_is_approved?: boolean;
  effective_template_type?: string;
  template_is_system?: boolean;
  enabled?: boolean;
  message_mode?: string;
  minutes_before?: number | null;
  delay_mode?: "immediate" | "delay_minutes" | "scheduled_hour";
  delay_value?: number | null;
  show_actual_time?: boolean;
  trigger_label?: string;
  trigger_name?: string;
  policy_mode?: "SYSTEM_AUTO" | "AUTO_DEFAULT" | "MANUAL_DEFAULT" | "DISABLED" | string;
  implementation_status?: "implemented" | "manual_only" | "disabled" | string;
}

type AutoSendConfigPatch = Partial<AutoSendConfig> & { trigger: string };

export async function fetchAllTemplates(): Promise<MsgTemplate[]> {
  const res = await api.get("/messaging/templates/", { params: { page_size: 200 } });
  return listFromApiResponse<MsgTemplate>(res.data);
}

export async function fetchTemplate(id: number): Promise<MsgTemplate> {
  const res = await api.get(`/messaging/templates/${id}/`);
  return res.data;
}

export async function createTemplate(payload: { name: string; category: string; body: string; subject?: string }): Promise<MsgTemplate> {
  const res = await api.post("/messaging/templates/", payload);
  return res.data;
}

export async function updateTemplate(id: number, payload: { name?: string; body?: string; subject?: string; category?: string }): Promise<MsgTemplate> {
  const res = await api.patch(`/messaging/templates/${id}/`, payload);
  return res.data;
}

export async function deleteTemplate(id: number): Promise<void> {
  await api.delete(`/messaging/templates/${id}/`);
}

/* ─── Auto-send configs (데스크탑과 동일 계약) ─── */
export async function fetchAutoSendConfigs(): Promise<AutoSendConfig[]> {
  const { data } = await api.get("/messaging/auto-send/");
  const configs = Array.isArray(data) ? data : data?.configs;
  if (!Array.isArray(configs) || configs.some((config) => typeof config?.trigger !== "string")) {
    throw new Error("자동 발송 설정 응답 형식이 올바르지 않습니다.");
  }
  return configs;
}

/** 자동발송 설정 일괄 업데이트. payload 필드명은 백엔드가 기대하는 형식: template_id, minutes_before 등 */
export async function updateAutoSendConfigs(configs: AutoSendConfigPatch[]): Promise<AutoSendConfig[]> {
  const payload = configs.map((c) => {
    const item: Record<string, unknown> = { trigger: c.trigger };
    if ("template_id" in c || "template" in c) {
      item.template_id = c.template_id ?? templateIdFromRef(c.template) ?? null;
    }
    if ("enabled" in c) item.enabled = c.enabled;
    if ("message_mode" in c) item.message_mode = c.message_mode;
    if ("minutes_before" in c) item.minutes_before = c.minutes_before ?? null;
    if ("delay_mode" in c) item.delay_mode = c.delay_mode ?? undefined;
    if ("delay_value" in c) item.delay_value = c.delay_value ?? undefined;
    if ("show_actual_time" in c) item.show_actual_time = c.show_actual_time ?? undefined;
    return item;
  });
  const res = await api.patch("/messaging/auto-send/", { configs: payload });
  return res.data;
}

/** 단일 트리거 수정 시도 내부적으로 configs 배열로 wrap */
export async function updateAutoSendConfig(
  trigger: string,
  payload: Omit<AutoSendConfigPatch, "trigger">,
): Promise<AutoSendConfig[]> {
  return updateAutoSendConfigs([{ trigger, ...payload }]);
}

function templateIdFromRef(template: AutoSendConfig["template"] | undefined): number | null {
  if (typeof template === "number") return template;
  if (template && typeof template === "object") return template.id ?? null;
  return null;
}

export const AUTO_SEND_TRIGGER_LABELS: Record<string, string> = {
  registration_approved_student: "첫 수강 계정 안내(학생)",
  registration_approved_parent: "첫 수강 계정 안내(학부모)",
  withdrawal_complete: "퇴원 처리 완료",
  lecture_session_reminder: "수업 시작 N분 전",
  check_in_complete: "입실 완료",
  absent_occurred: "결석 발생",
  exam_scheduled_days_before: "시험 예정 N일 전",
  exam_start_minutes_before: "시험 시작 N분 전",
  exam_not_taken: "시험 미응시",
  exam_score_published: "성적 공개",
  retake_assigned: "재시험 대상 지정",
  assignment_registered: "과제 등록",
  assignment_due_hours_before: "과제 마감 N시간 전",
  assignment_not_submitted: "과제 미제출",
  monthly_report_generated: "월간 리포트 발송",
  clinic_reminder: "클리닉 시작 N분 전",
  clinic_reservation_created: "클리닉 예약 완료",
  clinic_reservation_changed: "클리닉 예약 변경",
  clinic_cancelled: "클리닉 예약 취소",
  clinic_check_in: "참석(입실)",
  clinic_absent: "결석",
  clinic_self_study_completed: "하원(완료)",
  community_post_created: "공지/게시글 등록",
  counsel_request_received: "상담 신청 접수",
};

export const MESSAGE_MODE_LABELS: Record<string, string> = {
  alimtalk: "알림톡",
};

/* ─── Notification Summary (BFF) ─── */
export interface NotificationSummary {
  total: number;
  qna_pending: number;
  counsel_pending?: number;
  registration_pending: number;
  clinic_pending: number;
}

export async function fetchNotificationSummary(): Promise<NotificationSummary> {
  const res = await api.get("/teacher-app/notifications/summary/");
  return res.data;
}
