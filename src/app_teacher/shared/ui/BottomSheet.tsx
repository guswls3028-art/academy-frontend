// PATH: src/app_teacher/shared/ui/BottomSheet.tsx
// 공용 바텀시트 — Phase 2 소통/메시지 등에서 재사용
import { useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ControlSizeContext } from "@/shared/ui/ds/ControlSizeContext";
import styles from "./BottomSheet.module.css";
import { useVisualViewport } from "@/shared/hooks/useVisualViewport";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";

interface Props {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  closeDisabled?: boolean;
  fillVisibleViewport?: boolean;
}

export default function BottomSheet({ open, onClose, title, children, footer, initialFocusRef, closeDisabled = false, fillVisibleViewport = false }: Props) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const requestClose = () => { if (!closeDisabled) onClose(); };
  useDialogSurface(open, sheetRef, requestClose, initialFocusRef);
  useVisualViewport(sheetRef, open && fillVisibleViewport);

  if (!open) return null;

  return createPortal(
    <ControlSizeContext.Provider value={null}>
      <div className={styles.overlay} aria-hidden="true" onClick={requestClose} />
      <div
        ref={sheetRef}
        className={fillVisibleViewport ? `${styles.sheet} ${styles.viewport}` : styles.sheet}
        data-app="teacher"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-busy={closeDisabled || undefined}
        aria-labelledby={title ? titleId : undefined}
      >
        {/* Handle */}
        <div className={styles.handleWrap}>
          <div className={styles.handle} />
        </div>

        {/* Title */}
        {title && (
          <div className={styles.header}>
            <div id={titleId} className={styles.title}>{title}</div>
            <button
              type="button"
              className={styles.closeButton}
              onClick={requestClose}
              disabled={closeDisabled}
              aria-label="닫기"
              title="닫기"
            >
              ×
            </button>
          </div>
        )}

        {/* Content */}
        <div className={`${styles.content} ${footer ? styles.contentWithFooter : ""}`}>{children}</div>
        {footer && (
          <ControlSizeContext.Provider value="md">
            <div className={styles.footer} data-control-size="md">
              {footer}
            </div>
          </ControlSizeContext.Provider>
        )}
      </div>
    </ControlSizeContext.Provider>,
    document.body,
  );
}
