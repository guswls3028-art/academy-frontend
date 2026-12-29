import { currentApiTenantCode, getTenantCodeFromHostname } from "@/shared/tenant";
import { postReportPhotoLink } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";

export type PhotoReceipt = components["schemas"]["PhotoResult"];

export class PhotoError extends Error {
  constructor(message: string, readonly invalidLink = false) { super(message); }
}

function photoTenant() {
  const host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".pages.dev") || host.endsWith(".trycloudflare.com")) {
    return currentApiTenantCode();
  }
  const tenant = getTenantCodeFromHostname(host);
  return tenant.ok ? tenant.code : null;
}

export const tenant = photoTenant();

// Deliberately isolated from the signed-in client and its refresh/expiry handlers.
// The token belongs only in the POST body, including the read-only status check.
export async function requestPhotoLink(token: string, signal: AbortSignal, file?: File): Promise<PhotoReceipt> {
  if (!tenant || !token) throw new PhotoError("받은 알림톡에서 개인 제출 링크를 다시 열어 주세요.", true);
  let body: FormData | { token: string };
  if (file) {
    body = new FormData();
    body.append("token", token);
    body.append("file", file);
  } else {
    body = { token };
  }
  try {
    const response = await postReportPhotoLink(tenant, body, signal);
    const data = response.data;
    if (response.status !== 200) {
      const invalid = [404, 410].includes(response.status) || (!file && response.status === 400);
      const detail = typeof data?.detail === "string" && !data.detail.includes(token) && data.detail.length < 250
        && [400, 404, 410].includes(response.status) ? data.detail : "";
      if (invalid) throw new PhotoError(detail || "링크가 만료됐거나 올바르지 않아요. 새 알림톡을 확인해 주세요.", true);
      if (response.status === 400 || response.status === 413) throw new PhotoError(detail || "20MB 이하의 다른 사진을 선택해 주세요.");
      if (response.status === 429) throw new PhotoError("요청이 많아요. 잠시 후 다시 시도해 주세요.");
      throw new Error();
    }
    if ((data?.status !== "submitted" && (file || data?.status !== "ready")) || typeof data.exam_label !== "string" || !data.exam_label.trim()) {
      throw new Error();
    }
    return { status: data.status, exam_label: data.exam_label };
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    throw new PhotoError(file
      ? "제출 결과를 확인할 수 없어요. 연결을 확인하고 같은 사진으로 다시 시도해 주세요."
      : "제출 링크를 확인할 수 없어요. 연결을 확인하고 다시 시도해 주세요.");
  }
}
