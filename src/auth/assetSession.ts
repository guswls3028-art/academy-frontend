import { getFreshAssetAccessToken } from "@/shared/api/axios";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import {
  getStudentSupportSessionInfo,
  isStudentSupportWindow,
} from "@/shared/auth/supportPreviewSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { bindAssetSession } from "./assetSessionBinding";

let current: {
  key: string;
  expiresAt: number;
  role: string;
  publisher: boolean;
} | null = null;
let pending: { key: string; promise: Promise<void> } | null = null;
function context() {
  const session = readAuthTokenEnvelopeSafely();
  const support = isStudentSupportWindow()
    ? getStudentSupportSessionInfo()
    : null;
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant || (isStudentSupportWindow() && !support))
    return null;
  return {
    generation: session.generation,
    supportId: support?.sessionId,
    tenant,
    key: JSON.stringify([session.generation, support?.sessionId, tenant]),
  };
}
async function prepare(requirePublisher: boolean, observedRole?: string) {
  if (import.meta.env.DEV) return;
  const ctx = context();
  if (!ctx) throw new Error("로그인 세션을 확인할 수 없습니다.");
  if (
    current?.key === ctx.key &&
    current.expiresAt > Date.now() + 35_000 &&
    (!requirePublisher || current.publisher) &&
    (!observedRole || current.role === observedRole)
  )
    return;
  if (pending?.key === ctx.key) {
    await pending.promise;
    if (
      (!requirePublisher || current?.publisher) &&
      (!observedRole || current?.role === observedRole)
    )
      return;
  }
  const wantPublisher =
    requirePublisher || (current?.key === ctx.key && current.publisher);
  const exchange = async () => {
    const token = await getFreshAssetAccessToken();
    if (!token || context()?.key !== ctx.key)
      throw new Error("로그인 세션이 변경되었습니다.");
    bindAssetSession(ctx.generation, ctx.supportId);
    const response = await fetch("/__app-session", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "X-Tenant-Code": ctx.tenant,
        ...(wantPublisher ? { "X-App-Publisher": "1" } : {}),
      },
    });
    if (!response.ok)
      throw new Error(
        "화면 접근 권한을 확인하지 못했습니다. 다시 시도해주세요.",
      );
    const grant = await response.json();
    if (context()?.key !== ctx.key || !Number.isFinite(grant.expiresAt))
      throw new Error("로그인 세션이 변경되었습니다.");
    current = {
      key: ctx.key,
      role: grant.role,
      expiresAt: grant.expiresAt,
      publisher: grant.publisher === true,
    };
    if (requirePublisher && !current.publisher)
      throw new Error("게시 권한이 없습니다.");
  };
  const promise = exchange();
  pending = { key: ctx.key, promise };
  try {
    await promise;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}
export const ensureAppAssetAccess = (observedRole?: string) =>
  prepare(false, observedRole);
export const ensurePublisherAssetAccess = () => prepare(true);
