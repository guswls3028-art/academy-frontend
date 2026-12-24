import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleHelp, X } from "lucide-react";
import { ICON } from "@/shared/ui/ds/iconSize";
import { lockBodyScroll } from "@/shared/ui/overlays/bodyScrollLock";
import type { GuideBookScope } from "./GuideBookPresets";
import { InlineHelp } from "./InlineHelp";
import { ScreenGuide } from "./ScreenGuide";
import { useScreenTopics } from "./useScreenTopics";
import styles from "./ScreenGuide.module.css";

type Props = {
  title: ReactNode;
  ariaLabel: string;
  tone: GuideBookScope;
  topic?: string;
  className?: string;
  children?: ReactNode;
};

export function FeatureHelp({ topic, ...props }: Props) {
  const topics = useScreenTopics(props.tone, topic);
  if (!topics.length) return props.children ? <InlineHelp {...props}>{props.children}</InlineHelp> : null;
  return <FeatureDialog key={topics.join("/")} {...props} topics={topics} />;
}

function FeatureDialog({ title, tone, ariaLabel, children, className = "", topics }: Props & { topics: string[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const sheet = dialog.current;
    const button = trigger.current;
    if (!open || !sheet) return;
    const unlock = lockBodyScroll();
    const native = typeof sheet.showModal === "function";
    if (native) sheet.showModal();
    else {
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("open", "");
      sheet.classList.add(styles.fallback);
      sheet.querySelector("button")?.focus();
    }
    return () => {
      if (native) sheet.close();
      else sheet.removeAttribute("open");
      unlock();
      if (button?.isConnected) button.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <span className={`inline-help ${className}`} data-tone={tone}>
      <button type="button" ref={trigger} className={`inline-help__trigger ${styles.trigger}`}
        title={ariaLabel} aria-label={ariaLabel} aria-expanded={open} aria-haspopup="dialog"
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); setOpen(true); }}>
        <CircleHelp size={ICON.md} strokeWidth={2.1} aria-hidden />
      </button>
      {open && createPortal(
        <dialog ref={dialog} data-dialog-popover="" data-scope={tone} className={styles.dialog}
          aria-labelledby={titleId} aria-modal="true"
          onCancel={event => { event.preventDefault(); setOpen(false); }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape" && typeof event.currentTarget.showModal !== "function") {
              event.preventDefault();
              setOpen(false);
              return;
            }
            if (event.key !== "Tab") return;
            const items = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, a[href], summary");
            const first = items[0];
            const last = items[items.length - 1];
            if (document.activeElement === (event.shiftKey ? first : last)) {
              event.preventDefault();
              (event.shiftKey ? last : first)?.focus();
            }
          }}
          onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) setOpen(false); }}>
          <div className={styles.frame}>
            <div className={styles.bar}>
              <strong id={titleId}>{title}</strong>
              <button type="button" aria-label="도움말 닫기" onClick={() => setOpen(false)}>
                <X size={ICON.md} aria-hidden />
              </button>
            </div>
            <div className={styles.body}>
              {children && <div className={styles.local}>{children}</div>}
              <ScreenGuide scope={tone} topics={topics} />
            </div>
          </div>
        </dialog>,
        trigger.current?.closest(".student-layout, [data-app='teacher']") ?? document.body,
      )}
    </span>
  );
}
