import { useMemo, useState } from "react";
import { Bell, BellOff, BellRing, Smartphone, X } from "lucide-react";

import { ICON } from "@/shared/ui/ds";
import { usePushSubscription } from "@/shared/pwa/usePushSubscription";

import styles from "./DevPushControl.module.css";

// A browser can expose the API but block the worker, leaving ready pending indefinitely.
async function waitForPlatformWorker() {
  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("Push registration unavailable")), 6000);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function DevPushControl() {
  const push = usePushSubscription({
    endpointPrefix: "/teacher-app/push/platform",
    waitForRegistration: waitForPlatformWorker,
  });
  const [checking, setChecking] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const device = useMemo(() => {
    const userAgent = navigator.userAgent;
    return {
      isIos: /iPad|iPhone|iPod/.test(userAgent),
      isStandalone:
        window.matchMedia("(display-mode: standalone)").matches
        || Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
    };
  }, []);

  const needsIosInstall = device.isIos && !device.isStandalone;
  const blocked = push.permission === "denied";

  async function handleToggle() {
    if (needsIosInstall || !push.supported || blocked || push.error) {
      setShowGuide(true);
      return;
    }
    if (push.subscribed) {
      const success = await push.unsubscribe();
      if (!success) setShowGuide(true);
    } else {
      const success = await push.subscribe();
      if (!success) setShowGuide(true);
    }
  }

  const label = push.loading || checking
    ? "알림 확인 중"
    : push.error || !push.supported || blocked || needsIosInstall
      ? "알림 설정 안내"
      : push.subscribed
        ? "알림 켜짐"
        : "알림 켜기";
  const Icon = push.error || blocked || !push.supported ? BellOff : push.subscribed ? BellRing : Bell;

  return (
    <div className={styles.control}>
      <button
        type="button"
        className={styles.button}
        data-active={push.subscribed ? "true" : undefined}
        onClick={handleToggle}
        title={label}
        disabled={push.loading || checking}
        aria-expanded={showGuide}
      >
        <Icon size={ICON.sm} />
        {label}
      </button>

      {showGuide && (
        <div className={styles.guide} role="status">
          <button
            type="button"
            className={styles.close}
            onClick={() => setShowGuide(false)}
            aria-label="안내 닫기"
          >
            <X size={ICON.xs} />
          </button>
          <div className={styles.guideIcon}>
            <Smartphone size={ICON.md} />
          </div>
          <div>
            <strong>
              {blocked ? "알림 허용이 필요합니다" : needsIosInstall ? "홈 화면 앱에서 알림을 켜세요" : "브라우저 알림 확인"}
            </strong>
            {blocked ? (
              <p>{device.isIos ? "iPhone 설정에서 ‘학원플러스 콘솔’" : "브라우저의 사이트 설정에서 이 주소의"} 알림을 허용한 뒤 다시 열어 주세요.</p>
            ) : needsIosInstall ? (
              <ol>
                <li>Safari 하단의 공유 버튼을 누릅니다.</li>
                <li>‘홈 화면에 추가’를 선택합니다.</li>
                <li>추가된 학원플러스 아이콘으로 열고 ‘알림 켜기’를 누릅니다.</li>
              </ol>
            ) : push.error ? (
              <>
                <p>{push.error} 브라우저의 사이트 데이터 차단 설정도 확인해 주세요.</p>
                <button type="button" className={styles.retry} disabled={checking} onClick={async () => {
                  setChecking(true);
                  try { await push.refresh(); } finally { setChecking(false); setShowGuide(false); }
                }}>{checking ? "확인 중…" : "알림 상태 다시 확인"}</button>
              </>
            ) : (
              <p>
                {push.error
                  || (push.permission === "default"
                    ? "알림 권한 팝업에서 ‘허용’을 선택해 주세요."
                    : "이 브라우저에서는 웹 앱 푸시 알림을 사용할 수 없습니다.")}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
