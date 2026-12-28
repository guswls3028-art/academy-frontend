import api, { type ApiRequestConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import type { AccountPasswordMode } from "./students";

const SKIP_AUTH_CONFIG: ApiRequestConfig = { skipAuth: true };

/** 전화번호를 백엔드 스펙(정규화: 숫자만 11자리)으로 정규화 */
export function normalizePhone(v: unknown): string {
  return String(v ?? "").replace(/\D/g, "").slice(0, 11);
}

/** 로그인 전: 학생 가입 신청 제출 (AllowAny, TenantResolved) */
export async function submitRegistrationRequest(form: {
  name: string;
  username?: string;
  initialPassword: string;
  passwordConfirmation: string;
  parentInitialPasswordMode?: AccountPasswordMode;
  parentInitialPassword?: string;
  parentPhone: string;
  phone?: string;
  noPhone?: boolean;
  schoolType?: "HIGH" | "MIDDLE" | "ELEMENTARY";
  highSchool?: string;
  middleSchool?: string;
  elementarySchool?: string;
  highSchoolClass?: string;
  major?: string;
  grade?: number | null;
  gender?: string;
  memo?: string;
  address?: string;
  originMiddleSchool?: string;
}): Promise<"approved" | "pending"> {
  const payload: components["schemas"]["RegistrationRequestCreateRequest"] = {
    name: String(form.name ?? "").trim(),
    username: String(form.username ?? "").trim() || "",
    initial_password: String(form.initialPassword ?? ""),
    password_confirmation: String(form.passwordConfirmation ?? ""),
    ...(form.parentInitialPasswordMode ? { parent_initial_password_mode: form.parentInitialPasswordMode, parent_initial_password: form.parentInitialPassword ?? "" } : {}),
    parent_phone: normalizePhone(String(form.parentPhone)),
    phone: null,
    ...(form.noPhone ? { no_phone: true } : {}),
    school_type: form.schoolType ?? "HIGH",
    high_school: form.highSchool?.trim() || null,
    middle_school: form.middleSchool?.trim() || null,
    elementary_school: form.elementarySchool?.trim() || null,
    high_school_class: form.highSchoolClass?.trim() || null,
    major: form.major?.trim() || null,
    grade: form.grade ?? null,
    gender: form.gender?.trim() || null,
    memo: form.memo?.trim() || null,
    address: form.address?.trim() || null,
    origin_middle_school: form.originMiddleSchool?.trim() || null,
  };
  if (form.phone && normalizePhone(String(form.phone)).length === 11) {
    payload.phone = normalizePhone(String(form.phone));
  }
  const res = await api.post<{ id?: number; status?: string } | null>("/students/registration_requests/", payload, SKIP_AUTH_CONFIG);
  const data = res.data;
  // 200 is an approved StudentDetail, while 201 is a pending registration request.
  // Their IDs belong to different resources; do not map both as a pending request.
  if (typeof data?.id === "number" && Number.isSafeInteger(data.id) && data.id > 0) {
    if (res.status === 200) return "approved";
    if (res.status === 201 && data.status === "pending") return "pending";
  }
  throw new Error("가입 처리 결과를 확인하지 못했습니다. 다시 신청하기 전에 선생님에게 확인해 주세요.");
}

/* ===============================
 * 기존 학생 아이디/비밀번호 알림톡 발송
 * =============================== */

/** 회원가입 실시간 중복검사 (아이디 / 전화번호) */
export type DuplicateCheckResult = {
  username?: { available: boolean; reason?: string };
  phone?: { available: boolean; reason?: string };
};

export async function checkSignupDuplicate(params: {
  username?: string;
  phone?: string;
}): Promise<DuplicateCheckResult> {
  const body: Record<string, string> = {};
  if (params.username?.trim()) body.username = params.username.trim();
  if (params.phone?.trim()) body.phone = normalizePhone(params.phone);
  if (Object.keys(body).length === 0) return {};
  const res = await api.post<DuplicateCheckResult>(
    "/students/registration_requests/check_duplicate/",
    body,
    SKIP_AUTH_CONFIG,
  );
  return res.data;
}

/** 이미 등록된 학생에게 아이디 + 임시 비밀번호를 알림톡으로 발송 */
export async function sendExistingCredentials(params: {
  phone: string;
  name?: string;
}): Promise<{ message: string }> {
  const body: Record<string, string> = {
    phone: normalizePhone(params.phone),
  };
  if (params.name?.trim()) {
    body.name = params.name.trim();
  }
  const res = await api.post<{ message: string }>("/students/send_existing_credentials/", body, SKIP_AUTH_CONFIG);
  return res.data;
}
