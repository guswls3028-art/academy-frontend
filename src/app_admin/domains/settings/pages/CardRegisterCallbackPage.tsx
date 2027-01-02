// PATH: src/app_admin/domains/settings/pages/CardRegisterCallbackPage.tsx
// Toss Payments 카드 등록 콜백 페이지 — 리다이렉트 후 authKey 처리

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import useAuth from "@/auth/hooks/useAuth";
import { subscriptionQueryKeys } from "@/shared/api/queryKeys/subscription";
import { processCardCallback } from "@/shared/payments/subscription";
import { billingReturnPaths, takeBillingCallback } from "@/shared/payments/billingCallback";
import styles from "./CardRegisterCallbackPage.module.css";

type CallbackResult = {
  status: "loading" | "success" | "error";
  message: string;
};

export default function CardRegisterCallbackPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const calledRef = useRef(false);
  const [returnPath, setReturnPath] = useState<string>(billingReturnPaths.desktop);
  const [result, setResult] = useState<CallbackResult>({
    status: "loading", message: "카드 등록 결과를 확인하고 있습니다…",
  });

  useEffect(() => {
    if (!user || calledRef.current) return;
    calledRef.current = true;
    const params = takeBillingCallback();
    const target = params?.get("return");
    if (target === "settings" || target === "mobile") setReturnPath(billingReturnPaths[target]);
    const fail = (message: string) => setResult({ status: "error", message });
    if (user.tenantRole !== "owner") return fail("원장 계정에서만 카드를 등록할 수 있습니다.");
    if (params?.get("status") === "fail") {
      return fail(params.get("code") === "PAY_PROCESS_CANCELED"
        ? "카드 등록이 취소되었습니다."
        : "카드를 인증하지 못했습니다. 결제 설정에서 다시 시도해 주세요.");
    }

    const authKey = params?.get("authKey");
    const customerKey = params?.get("customerKey");
    const state = params?.get("state");
    if (!authKey || !customerKey || !state || params?.get("status") !== "success") {
      return fail("인증 정보가 없거나 이미 사용한 주소입니다. 결제 설정에서 등록 상태를 확인해 주세요.");
    }

    // No automatic retry or mutation cache for one-time credentials.
    void processCardCallback({ authKey, customerKey, state }).then(() => {
      setResult({ status: "success", message: "카드 등록을 마쳤습니다. 다음 이용 기간부터 자동결제됩니다." });
    }).catch((error: unknown) => {
      fail(isAxiosError(error) && error.response?.status === 409
        ? "인증이 만료되었거나 구독 조건이 바뀌었습니다. 결제 설정에서 확인 후 다시 시작해 주세요."
        : "카드 등록 결과를 확인할 수 없습니다. 다시 등록하기 전에 결제 설정에서 상태를 확인해 주세요.");
    }).finally(() => {
      for (const queryKey of Object.values(subscriptionQueryKeys)) {
        void queryClient.invalidateQueries({ queryKey });
      }
    });
  }, [user, queryClient]);

  const handleGoBack = () => navigate(returnPath, { replace: true });

  useEffect(() => {
    if (result.status !== "success") return;
    const timer = setTimeout(() => navigate(returnPath, { replace: true }), 3000);
    return () => clearTimeout(timer);
  }, [result.status, navigate, returnPath]);

  return (
    <div className={styles.root}>
      <div className={styles.card} role={result.status === "error" ? "alert" : "status"}>
        {result.status === "loading" && (
          <>
            <div className={styles.spinner} />
            <p className={styles.message}>{result.message}</p>
          </>
        )}

        {result.status === "success" && (
          <>
            <div className={styles.iconSuccess}>
              <CheckIcon />
            </div>
            <p className={styles.messageSuccess}>{result.message}</p>
            <p className={styles.subMessage}>
              잠시 후 결제 설정 페이지로 이동합니다.
            </p>
            <button
              type="button"
              className={styles.backBtn}
              onClick={handleGoBack}
            >
              결제 설정으로 돌아가기
            </button>
          </>
        )}

        {result.status === "error" && (
          <>
            <div className={styles.iconError}>
              <XIcon />
            </div>
            <p className={styles.messageError}>{result.message}</p>
            <button
              type="button"
              className={styles.backBtn}
              onClick={handleGoBack}
            >
              결제 설정으로 돌아가기
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── Inline SVG icons ──

function CheckIcon() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
