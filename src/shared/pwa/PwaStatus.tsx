import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download, WifiOff, X } from "lucide-react";
import { ICON } from "@/shared/ui/ds/iconSize";
import { lockBodyScroll } from "@/shared/ui/overlays/bodyScrollLock";
import { selectManifest, useA2HS } from "./useA2HS";
import styles from "./Pwa.module.css";

function installationSteps() {
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    return ["Safari에서 이 페이지를 열고 공유 버튼을 누르세요.", "‘홈 화면에 추가’를 선택하고 ‘추가’를 누르세요."];
  }
  if (/Android/.test(navigator.userAgent)) {
    return ["Chrome에서 이 페이지를 열고 오른쪽 위 메뉴를 누르세요.", "‘홈 화면에 추가’ 또는 ‘앱 설치’를 선택한 뒤 확인하세요."];
  }
  if (/Macintosh/.test(navigator.userAgent) && !/Chrome|Edg/.test(navigator.userAgent)) {
    return ["Safari에서 이 페이지를 열고 파일 메뉴를 선택하세요.", "‘Dock에 추가’를 선택하고 이름을 확인한 뒤 추가하세요."];
  }
  return ["Chrome이나 Edge에서 이 페이지를 여세요.", "주소창의 설치 아이콘이나 브라우저 메뉴에서 앱 설치를 선택하세요."];
}

function InstallGuide({ failed, close }: { failed: boolean; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { canInstall, isInstalled, promptInstall } = useA2HS();
  useEffect(() => {
    const dialog = ref.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    const unlock = lockBodyScroll();
    return () => {
      unlock();
      if (dialog.open) dialog.close?.();
    };
  }, []);

  return (
    <dialog ref={ref} className={styles.guide} aria-labelledby="install-heading" onCancel={close}>
      <div className={styles.heading}>
        <Download size={ICON.lg} aria-hidden />
        <h2 id="install-heading">앱 설치 방법</h2>
        <button type="button" aria-label="닫기" className={styles.close} onClick={close}><X size={ICON.md} /></button>
      </div>
      {failed && <p role="alert">설치 창을 열지 못했어요. 브라우저에서 직접 추가해 주세요.</p>}
      <ol>{installationSteps().map((step) => <li key={step}>{step}</li>)}</ol>
      <p>메뉴가 없다면 이미 설치됐는지 확인해 주세요. 설치를 지원하지 않는 기기에서는 웹으로 계속 이용할 수 있어요.</p>
      <button className={styles.done} type="button" onClick={() => {
        close();
        if (canInstall) void promptInstall();
      }}>{isInstalled ? "설치 완료" : canInstall ? "지금 설치" : "확인"}</button>
    </dialog>
  );
}

async function registerRootWorker() {
  try {
    await navigator.serviceWorker?.register("/sw.js", { scope: "/", updateViaCache: "none" });
  } catch {
    // Private browsing or an offline first visit must not block the web app.
  }
}

export function PwaStatus({ path }: { path: string }) {
  const [guide, setGuide] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(!navigator.onLine);
  const notice = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const banner = notice.current;
    if (!offline || !banner) return;
    // Use the actual wrapped height, including the device's safe area, without the entrance animation.
    const root = document.documentElement;
    const reserveSpace = () => root.style.setProperty("--offline-notice-space", `${banner.offsetTop + banner.offsetHeight + 8}px`);
    reserveSpace();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(reserveSpace) : null;
    observer?.observe(banner);
    window.addEventListener("resize", reserveSpace);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", reserveSpace);
      root.style.removeProperty("--offline-notice-space");
    };
  }, [offline]);

  useLayoutEffect(() => {
    selectManifest(path);
    setGuide(null);
  }, [path]);

  useEffect(() => {
    const show = (event: Event) => setGuide(Boolean((event as CustomEvent).detail));
    const lost = () => setOffline(true);
    const resume = () => {
      setOffline(false);
      void registerRootWorker();
    };
    if (document.readyState === "complete") void registerRootWorker();
    else window.addEventListener("load", registerRootWorker, { once: true });
    window.addEventListener("academy:install-guide", show);
    window.addEventListener("offline", lost);
    window.addEventListener("online", resume);
    return () => {
      window.removeEventListener("load", registerRootWorker);
      window.removeEventListener("academy:install-guide", show);
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", resume);
    };
  }, []);

  return (
    <>
      {guide !== null && <InstallGuide failed={guide} close={() => setGuide(null)} />}
      {offline && (
        <aside role="status" className={styles.offline} ref={notice}>
          <WifiOff size={ICON.md} aria-hidden />
          <span>연결이 끊겼어요. 다시 연결된 후 저장해 주세요.</span>
          <button type="button" aria-label="연결 안내 닫기" className={styles.close} onClick={() => setOffline(false)}>
            <X size={ICON.sm} aria-hidden />
          </button>
        </aside>
      )}
    </>
  );
}
