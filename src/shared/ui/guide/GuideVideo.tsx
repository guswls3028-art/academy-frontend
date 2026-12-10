import { useRef, useState } from "react";
import type { GuideMediaSource } from "./guideMediaData";
import styles from "./GuideMedia.module.css";

export default function GuideVideo({ source, title, label }: { source: NonNullable<GuideMediaSource["video"]>; title: string; label?: string }) {
  const [videoFailed, setVideoFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  return (
    <details className={styles.videoSection} onToggle={(event) => { if (!event.currentTarget.open) video.current?.pause(); }}>
      <summary>▶ {label ?? "짧은 시연 보기"} <span>{source.duration} · 무음·자막</span></summary>
      {videoFailed ? (
        <div className={styles.failure} role="status">
          <p>영상을 불러오지 못했습니다. 이 페이지의 설명으로도 순서를 따라갈 수 있습니다.</p>
          <button type="button" onClick={() => { setVideoFailed(false); setRetry(retry + 1); }}>영상 다시 불러오기</button>
          <a href={source.src} download={`${title}.mp4`}>영상 파일 내려받기</a>
        </div>
      ) : (
        <video ref={video} key={retry} controls playsInline preload="none" poster={source.poster}
          aria-label={`${title} 시연 영상`} onError={() => setVideoFailed(true)}>
          <source src={source.src} type="video/mp4" onError={() => setVideoFailed(true)} />
          <track kind="captions" src={source.captions} srcLang="ko" label="한국어 설명" />
        </video>
      )}
      <a className={styles.download} href={source.src} download={`${title}.mp4`}>자막 포함 영상 내려받기 ↓</a>
    </details>
  );
}
