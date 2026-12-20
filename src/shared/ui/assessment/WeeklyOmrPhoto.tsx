import { useEffect, useRef, useState } from "react";
import { extractApiError } from "@/shared/utils/extractApiError";
import PhotoPreview from "@/shared/ui/media/PhotoPreview";
import styles from "./WeeklyOmr.module.css";

export type WeeklyOmrPhotoSource = { url: string; original_filename?: string; mime_type?: string };

type Props = {
  load: () => Promise<WeeklyOmrPhotoSource | string>;
  openInitially?: boolean;
  onReady?: (ready: boolean) => void;
};

export default function WeeklyOmrPhoto({ load, openInitially = false, onReady }: Props) {
  const [attempt, setAttempt] = useState(openInitially ? 1 : 0);
  const [photo, setPhoto] = useState<WeeklyOmrPhotoSource | null>(null);
  const [loading, setLoading] = useState(openInitially);
  const [error, setError] = useState("");
  const [zoomed, setZoomed] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);

  useEffect(() => {
    if (!attempt) return;
    let active = true;
    setLoading(true);
    setError("");
    setPhoto(null);
    setZoomed(false);
    onReady?.(false);
    void loadRef.current().then((value) => {
      if (!active) return;
      setPhoto(typeof value === "string" ? { url: value } : value);
    }).catch((e) => {
      if (active) setError(extractApiError(e, "사진을 불러오지 못했습니다. 다시 열어 주세요."));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt, onReady]);

  return <section className={styles.photoPane} aria-label="제출한 OMR 사진">
    <div className={styles.actions}>
      {(!photo || error) && <button type="button" className="stu-btn stu-btn--secondary ds-button" disabled={loading} onClick={() => setAttempt((i) => i + 1)}>
        {loading ? "사진 불러오는 중…" : attempt ? "사진 다시 불러오기" : "제출한 OMR 사진 보기"}
      </button>}
      {photo && <>
        <button type="button" className="stu-btn stu-btn--secondary ds-button" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>{zoomed ? "전체 보기" : "사진 확대"}</button>
        <a href={photo.url} target="_blank" rel="noopener noreferrer">원본 열기</a>
      </>}
    </div>
    {photo && <div className={styles.photoViewport} tabIndex={0} aria-label="사진 확대 및 스크롤 영역">
      <PhotoPreview key={attempt} src={photo.url} filename={photo.original_filename ?? ""} mimeType={photo.mime_type}
        className={zoomed ? styles.photoZoom : styles.photo} alt="제출한 OMR 답안지" onLoad={() => onReady?.(true)}
        onError={() => { setError("사진을 표시하지 못했습니다. 다시 불러오거나 원본을 열어 주세요."); onReady?.(false); }} />
    </div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
