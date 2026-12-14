import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { ICON_FOR_BUTTON } from "@/shared/ui/ds";
import PhotoPreview from "./PhotoPreview";
import styles from "./QuestionPhotoReference.module.css";

interface QuestionPhoto {
  id: number;
  original_name: string;
  content_type?: string | null;
  download_url?: string | null;
}

interface Props {
  photos: QuestionPhoto[];
  refreshUrl: (attachmentId: number) => Promise<string>;
  selectedId?: number | null;
  onSelect?: (id: number) => void;
  initialRotation?: number;
}

export default function QuestionPhotoReference({ photos, refreshUrl, selectedId, onSelect, initialRotation }: Props) {
  const [currentId, setCurrentId] = useState<number>();
  const index = Math.max(0, photos.findIndex((item) => item.id === (selectedId ?? currentId)));
  const photo = photos[index];
  if (!photo) return null;

  function select(next: number) {
    setCurrentId(photos[next].id);
    onSelect?.(photos[next].id);
  }

  return (
    <section className={styles.reference} aria-label="질문 사진">
      <PhotoPage key={photo.id} photo={photo} refreshUrl={refreshUrl} initialRotation={initialRotation}>
        {photos.length > 1 ? (
          <>
            <button type="button" aria-label="이전 사진" disabled={index === 0} onClick={() => select(index - 1)}>
              <ChevronLeft size={ICON_FOR_BUTTON.md} aria-hidden />
            </button>
            <span aria-live="polite">{index + 1} / {photos.length}</span>
            <button type="button" aria-label="다음 사진" disabled={index === photos.length - 1} onClick={() => select(index + 1)}>
              <ChevronRight size={ICON_FOR_BUTTON.md} aria-hidden />
            </button>
          </>
        ) : <span className={styles.label}>질문 사진</span>}
      </PhotoPage>
    </section>
  );
}

function PhotoPage({ photo, refreshUrl, children, initialRotation = 0 }: {
  photo: QuestionPhoto;
  refreshUrl: Props["refreshUrl"];
  children: React.ReactNode;
  initialRotation?: number;
}) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [angle, setAngle] = useState(initialRotation);
  const [ratio, setRatio] = useState(1);
  const stage = useRef<HTMLDivElement>(null);
  const src = url || photo.download_url;
  const turned = angle % 180 !== 0;
  // Size the scroll area to the transformed image so every edge stays reachable.
  const frameStyle = {
    "--photo-width": `${zoom}%`,
    "--photo-angle": `${angle}deg`,
    "--photo-ratio": turned ? 1 / ratio : ratio,
    "--photo-source-width": turned ? `${ratio * 100}%` : "100%",
  } as CSSProperties;

  useLayoutEffect(() => {
    stage.current?.scrollTo(0, 0);
  }, [angle]);

  async function retry() {
    setPending(true);
    try {
      const next = await refreshUrl(photo.id);
      setUrl(next);
      setFailed(!next);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className={styles.controls} onMouseDown={(event) => event.preventDefault()}>
        {children}
        <button type="button" aria-label="질문 사진 회전" onClick={() => setAngle(angle + 90)}>
          <RotateCw size={ICON_FOR_BUTTON.md} aria-hidden />
        </button>
        <button type="button" aria-label="질문 사진 축소" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
          <ZoomOut size={ICON_FOR_BUTTON.md} aria-hidden />
        </button>
        <button type="button" aria-label="질문 사진 너비 맞춤" onClick={() => setZoom(100)}>{zoom}%</button>
        <button type="button" aria-label="질문 사진 확대" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
          <ZoomIn size={ICON_FOR_BUTTON.md} aria-hidden />
        </button>
      </div>
      <div className={styles.stage} ref={stage} role="group" aria-label="사진 보기" tabIndex={0}>
        {!src || failed ? (
          <div className={styles.failure}>
            <span role="status">사진을 불러오지 못했습니다.</span>
            <button type="button" disabled={pending} onClick={() => void retry()}>{pending ? "불러오는 중…" : "다시 보기"}</button>
          </div>
        ) : (
          <div
            className={styles.frame}
            style={frameStyle}
            onLoadCapture={(event) => {
              const image = event.target;
              if (image instanceof HTMLImageElement && image.naturalHeight) setRatio(image.naturalWidth / image.naturalHeight);
            }}
          >
            <PhotoPreview src={src} filename={photo.original_name} mimeType={photo.content_type}
              alt={photo.original_name} onError={() => setFailed(true)} />
          </div>
        )}
      </div>
    </>
  );
}
