import { useRef, useState } from "react";
import type { GuideMediaSource } from "./guideMediaData";
import GuideVideo from "./GuideVideo";
import { frameFocus } from "./content/frameFocus";
import styles from "./GuideMedia.module.css";

export default function GuideMedia({ media, scope, topic }: { media: GuideMediaSource; scope?: string; topic?: string }) {
  const [current, setCurrent] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = media.screens[current];
  const detail = scope && topic ? frameFocus(scope, topic, current) : undefined;
  const [enlarged, setEnlarged] = useState(false);
  const [originalFailed, setOriginalFailed] = useState(false);

  function selectScreen(index: number) {
    setCurrent(index);
    setImageFailed(false);
  }

  function enlargePhoto() {
    if (typeof dialog.current?.showModal === "function") {
      setOriginalFailed(false);
      setEnlarged(true);
      dialog.current.showModal();
    }
    else window.open(screen.src, "_blank", "noopener,noreferrer");
  }

  return (
    <section className={styles.media} aria-label="화면으로 따라하기">
      <div className={styles.heading}>
        <h3>화면으로 따라하기</h3>
        <p>예시 데이터로 촬영한 실제 프로그램 화면입니다.</p>
      </div>
      {media.video && <GuideVideo source={media.video} title={media.title} />}
      <div className={styles.screenChoices} role="group" aria-label="따라할 화면 선택">
        {media.screens.map((item, index) => (
          <button key={item.src} type="button" aria-pressed={current === index}
            onClick={() => selectScreen(index)}>
            <span aria-hidden="true">{index + 1}</span>{item.title}
          </button>
        ))}
      </div>
      <figure className={styles.figure}>
        {imageFailed ? (
          <div className={styles.failure} role="status">
            <p>사진을 불러오지 못했습니다. 아래 글 안내를 확인하거나 다시 불러와 주세요.</p>
            <button type="button" onClick={() => { setImageFailed(false); setRetry(retry + 1); }}>사진 다시 불러오기</button>
          </div>
        ) : (
          <button type="button" className={styles.imageButton} onClick={enlargePhoto}
            aria-label={`${screen.title} 사진 크게 보기`}>
            <img key={`${screen.src}-${retry}`} src={detail ?? screen.src} alt={screen.alt} loading="lazy"
              decoding="async" onError={() => setImageFailed(true)} />
            <span className={styles.enlarge}>{detail ? "전체 화면 크게 보기" : "사진 크게 보기"} ↗</span>
          </button>
        )}
        <figcaption aria-live="polite">
          <strong>{current + 1}. {screen.title}</strong>
          <span>{screen.description}</span>
        </figcaption>
      </figure>
      <div className={styles.controls}>
        <button type="button" disabled={current === 0} onClick={() => selectScreen(current - 1)}>← 이전 화면</button>
        <span>{current + 1} / {media.screens.length}</span>
        <button type="button" disabled={current === media.screens.length - 1} onClick={() => selectScreen(current + 1)}>다음 화면 →</button>
      </div>
      <dialog ref={dialog} className={styles.lightbox} aria-label={`${screen.title} 사진 확대`} onClose={() => setEnlarged(false)}>
        <div className={styles.lightboxHeader}>
          <strong>{screen.title}</strong>
          <button type="button" onClick={() => dialog.current?.close()}>닫기 ✕</button>
        </div>
        <div className={styles.zoomScroll}>
          {enlarged && (originalFailed
            ? <div className={styles.failure} role="status">
                <p>전체 사진을 불러오지 못했습니다. 아래 설명을 읽거나 다시 시도하세요.</p>
                <button type="button" onClick={() => setOriginalFailed(false)}>전체 사진 다시 불러오기</button>
              </div>
            : <img src={screen.src} alt={screen.alt} onError={() => setOriginalFailed(true)} />)}
        </div>
        <p>{screen.description}</p>
        <a href={screen.src} download={`${media.title} - ${current + 1} ${screen.title}.jpg`}>사진 파일 내려받기</a>
      </dialog>
    </section>
  );
}
