import { Check, Download } from "lucide-react";
import { ICON } from "@/shared/ui/ds/iconSize";
import { showInstallGuide, useA2HS } from "./useA2HS";
import styles from "./Pwa.module.css";

type Props = {
  className?: string;
  role?: "menuitem";
  onSelect?: () => void;
  showStatus?: boolean;
  compact?: boolean;
};

export function InstallAppButton({ className, role, onSelect, showStatus, compact }: Props) {
  const { canInstall, isInstalled, isPrompting, promptInstall } = useA2HS();
  if (isInstalled) {
    return showStatus ? (
      <span role="status" className={styles.installed}>
        <Check size={ICON.sm} aria-hidden /> 앱이 설치되어 있습니다
      </span>
    ) : null;
  }

  return (
    <button
      type="button"
      role={role}
      className={className ?? styles.install}
      aria-haspopup={canInstall ? undefined : "dialog"}
      disabled={isPrompting}
      onClick={() => {
        onSelect?.();
        if (canInstall) void promptInstall();
        else showInstallGuide();
      }}
    >
      {!compact && <Download size={ICON.sm} aria-hidden />}
      <span>{isPrompting ? "설치 확인 중…" : "앱 설치"}</span>
    </button>
  );
}
