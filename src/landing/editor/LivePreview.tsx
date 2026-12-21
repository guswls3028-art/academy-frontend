import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LandingConfig, TemplateKey } from "../types";
import NoticePopup from "../components/NoticePopup";
import { hasStudioContent } from "../templates/studio";
import { getTemplateComponent } from "../templates";
import styles from "./LandingEditorPage.module.css";

interface Props {
  draft: LandingConfig;
  template: TemplateKey;
  focus: string;
  edit: (area: string) => void;
  expanded: boolean;
  toggle: () => void;
}

export default function LivePreview({ draft, template, focus, edit, expanded, toggle }: Props) {
  const [width, setWidth] = useState(() => window.innerWidth < 1200 ? 390 : 1280);
  const [root, setRoot] = useState<HTMLElement>();
  const frame = useRef<HTMLIFrameElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const Template = getTemplateComponent(template, draft);
  const focused = draft.sections.find(s => s.type === focus);
  const visible = Boolean(focused?.enabled && hasStudioContent(focused));

  useLayoutEffect(() => {
    const el = frame.current!;
    const parent = host.current!;
    const doc = el.contentDocument!;
    doc.documentElement.lang = "ko";
    const sheets = Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'), node => node.cloneNode(true));
    if (!doc.head.childElementCount) doc.head.replaceChildren(...sheets);
    doc.body.style.cssText = "margin:0;display:block;height:auto;overflow:visible;background:white";
    doc.documentElement.style.cssText = "height:auto;overflow:auto";
    setRoot(doc.body);
    const resize = new ResizeObserver(() => {
      if (!parent.clientWidth) return;
      const scale = Math.min(1, parent.clientWidth / width);
      el.style.width = width + "px";
      el.style.height = Math.floor(parent.clientHeight / scale) + "px";
      el.style.transform = "scale(" + scale + ")";
      el.style.left = Math.max(0, (parent.clientWidth - width) / 2) + "px";
    });
    resize.observe(parent);
    return () => resize.disconnect();
  }, [width]);

  useEffect(() => {
    if (!root) return;
    const frameId = requestAnimationFrame(() => {
      const area = Array.from(root.querySelectorAll<HTMLElement>("section[data-stype]")).find(el => el.dataset.stype === focus);
      root.ownerDocument.defaultView?.scrollTo(0, area ? Math.max(0, area.offsetTop - 100) : 0);
    });
    return () => cancelAnimationFrame(frameId);
  }, [focus, root, width, visible, expanded]);

  return (
    <div className={styles.preview}>
      <div className={styles.devices}>
        <button className={styles.back} onClick={toggle}>{expanded ? "편집으로" : "크게 보기"}</button>
        <span>초안 미리보기</span>
        {([1280, 768, 390] as const).map(size =>
          <button key={size} aria-pressed={width === size} onClick={() => setWidth(size)}>
            {size === 1280 ? "PC" : size === 768 ? "태블릿" : "모바일"}
          </button>)}
      </div>
      <div ref={host} className={styles.viewport}>
        <iframe ref={frame} title="홈페이지 미리보기" />
        {root && createPortal(
          <div className={styles.canvas}
            onClickCapture={event => {
              event.preventDefault();
              event.stopPropagation();
              const node = event.target as Element;
              const section = node.closest("[data-stype]")?.getAttribute("data-stype");
              edit(node.closest("nav") ? "menu" : node.closest("[role=dialog]") ? "popup" : section || "hero");
            }}
            onAuxClickCapture={event => event.preventDefault()}
            onSubmitCapture={event => { event.preventDefault(); event.stopPropagation(); }}>
            <Template config={draft} isPreview />
            {focus === "popup" && <NoticePopup notice={draft.notice_popup} preview />}
          </div>, root)}
      </div>
      <p>편집할 부분을 눌러 보세요. 링크 이동과 실제 신청은 공개 화면에서만 가능합니다.</p>
    </div>
  );
}
