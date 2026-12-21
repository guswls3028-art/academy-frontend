// PATH: src/auth/api/recovery.api.ts
import api, { type ApiRequestConfig } from "@/shared/api/axios";

export type AccountRecoveryMode = "username" | "password";
export type AccountRecoveryTarget = "student" | "parent";

const SKIP_AUTH_CONFIG: ApiRequestConfig = { skipAuth: true };

function normalizePhone(value: string): string {
  return String(value || "").replace(/\D/g, "").slice(0, 11);
}

export async function dispatchAccountRecovery(params: {
  mode: AccountRecoveryMode;
  target: AccountRecoveryTarget;
  studentName: string;
  phone: string;
}): Promise<{ message: string }> {
  const res = await api.post<{ message: string }>(
    "/auth/account-recovery/dispatch/",
    {
      mode: params.mode,
      target: params.target,
      student_name: params.studentName.trim(),
      phone: normalizePhone(params.phone),
    },
    SKIP_AUTH_CONFIG,
  );
  return res.data;
}


const OWNER = "/auth/owner-recovery/";

export async function ownerRecoveryAvailable() {
  const { data } = await api.get<{ available: boolean }>(OWNER, SKIP_AUTH_CONFIG);
  return data?.available === true;
}

export async function requestOwnerCode(mode: AccountRecoveryMode, name: string, phone: string) {
  const { data } = await api.post<{ challenge: string }>(
    OWNER, { mode, name: name.trim(), phone: normalizePhone(phone) }, SKIP_AUTH_CONFIG,
  );
  if (!data?.challenge) throw new Error("인증 요청을 확인하지 못했습니다.");
  return data.challenge;
}

export async function verifyOwnerCode(mode: AccountRecoveryMode, challenge: string, code: string, password: string) {
  const { data } = await api.post<{ username: string }>(
    OWNER + "confirm/", { mode, challenge, code, ...(mode === "password" ? { password } : {}) },
    SKIP_AUTH_CONFIG,
  );
  if (!data?.username) throw new Error("인증 결과를 확인하지 못했습니다.");
  return data.username;
}
