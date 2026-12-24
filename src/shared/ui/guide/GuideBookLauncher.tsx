import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, BookOpen, HelpCircle, X } from "lucide-react";
import { ProductUpdateDialog } from "@/shared/product/ProductUpdateDialog";
import type { GuideBookPreset, GuideBookScope } from "./GuideBookPresets";
import { ScreenGuide } from "./ScreenGuide";
import { useScreenTopics } from "./useScreenTopics";
import "./GuideBookLauncher.css";

type Props = {
  preset: GuideBookPreset;
  tone: GuideBookScope;
  onNavigate: (path: string) => void;
  ariaLabel?: string;
  align?: "left" | "right";
  buttonClassName?: string;
  buttonStyle?: CSSProperties;
  iconSize?: number;
  productUpdate?: { isUnread: boolean; markRead: () => void };
  supportAction?: {
    label: string;
    onClick: () => void;
  };
};

export function GuideBookLauncher({
  preset,
  tone,
  onNavigate,
  ariaLabel = "가이드북",
  align = "right",
  buttonClassName = "",
  buttonStyle,
  iconSize = 20,
  productUpdate,
  supportAction,
}: Props) {
  const [open, setOpen] = useState(false);
  const topics = useScreenTopics(tone);
  const [showIndex, setShowIndex] = useState(false);
  const showGuide = topics.length > 0 && !showIndex;
  const [showPatchNotes, setShowPatchNotes] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useMemo(() => `guidebook-title-${tone}`, [tone]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("touchstart", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("touchstart", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const go = (path?: string) => {
    if (!path) return;
    setOpen(false);
    onNavigate(path);
  };

  return (
    <div
      ref={rootRef}
      className="guidebook-launcher"
      data-tone={tone}
      data-align={align}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`guidebook-trigger ${buttonClassName}`.trim()}
        style={buttonStyle}
        aria-label={open ? "가이드북 닫기" : ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={ariaLabel}
        onClick={() => { setShowIndex(false); setOpen((value) => !value); }}
      >
        <HelpCircle size={iconSize} strokeWidth={2.2} aria-hidden />
      </button>

      {open && (
        <section
          className="guidebook-popup"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
        >
          <header className="guidebook-popup__header">
            <span className="guidebook-popup__mark" aria-hidden>
              <BookOpen size={18} strokeWidth={2.2} />
            </span>
            <span className="guidebook-popup__heading">
              <strong id={titleId}>{preset.title}</strong>
              <span>{showGuide ? "현재 화면에서 하는 일을 안내합니다." : preset.subtitle}</span>
            </span>
            <button
              type="button"
              className="guidebook-popup__close"
              aria-label="가이드북 닫기"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <X size={16} aria-hidden />
            </button>
          </header>

          {topics.length > 0 && (
            <div role="group" aria-label="가이드 범위" className="guidebook-popup__mode">
              <button type="button" aria-pressed={showGuide} onClick={() => setShowIndex(false)}>현재 화면</button>
              <button type="button" aria-pressed={showIndex} onClick={() => setShowIndex(true)}>전체 목차</button>
            </div>
          )}
          <div className="guidebook-popup__body" key={showGuide ? topics.join("/") : "index"}>
            {productUpdate && (
              <button
                type="button"
                className="guidebook-popup__item guidebook-popup__update"
                data-clickable="true"
                aria-haspopup="dialog"
                aria-label={productUpdate.isUnread ? "패치노트 보기, 새 글" : undefined}
                onClick={() => {
                  setOpen(false);
                  setShowPatchNotes(true);
                  productUpdate.markRead();
                }}
              >
                <strong>패치노트 보기</strong>
                <em aria-hidden>
                  {productUpdate.isUnread && <span className="guidebook-popup__unread" />}
                  <ArrowRight size={13} strokeWidth={2.5} />
                </em>
              </button>
            )}
            {showGuide ? <ScreenGuide scope={tone} topics={topics} /> : preset.sections.map((section) => (
              <section key={section.title} className="guidebook-popup__section">
                <h3>{section.title}</h3>
                <div className="guidebook-popup__items">
                  {section.items.map((item) => (
                    <button
                      key={`${section.title}-${item.title}`}
                      type="button"
                      className="guidebook-popup__item"
                      data-clickable={item.path ? "true" : undefined}
                      onClick={() => go(item.path)}
                      disabled={!item.path}
                    >
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.description}</small>
                      </span>
                      {item.path ? (
                        <em>
                          {item.actionLabel ?? "열기"}
                          <ArrowRight size={13} strokeWidth={2.5} aria-hidden />
                        </em>
                      ) : null}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <footer className="guidebook-popup__footer">
            <button type="button" className="guidebook-popup__primary" onClick={() => go(preset.fullGuidePath)}>
              {preset.fullGuideLabel}
            </button>
            {supportAction ? (
              <button
                type="button"
                className="guidebook-popup__secondary"
                onClick={() => {
                  setOpen(false);
                  supportAction.onClick();
                }}
              >
                {supportAction.label}
              </button>
            ) : null}
          </footer>
        </section>
      )}
      {showPatchNotes && (
        <ProductUpdateDialog
          onClose={() => {
            setShowPatchNotes(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
