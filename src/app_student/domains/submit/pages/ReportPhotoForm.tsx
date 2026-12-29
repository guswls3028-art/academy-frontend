import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, Check, ImagePlus, Upload } from "lucide-react";
import { ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds/iconSize";
import { preparePhoto } from "./preparePhoto";
import styles from "./ReportPhoto.module.css";

export function PhotoReceived() {
  return <div role="status" className={styles.received}>
    <span><Check size={ICON.xl} aria-hidden /></span>
    <strong>성적표 제출 완료</strong>
    <p>성적표가 접수됐어요. 점수는 선생님이 확인한 뒤 반영돼요.</p>
  </div>;
}

type Props = {
  upload: (photo: File, signal: AbortSignal) => Promise<void>;
  onBusy?: (busy: boolean) => void;
};

export default function ReportPhotoForm({ upload, onBusy }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [state, setState] = useState<"idle" | "checking" | "sending" | "done">("idle");
  const busy = state === "sending" || state === "checking";
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy || request.current) return;
    setState("checking");
    setError("");
    setPhoto(null);
    setPreview("");
    try {
      setPhoto(await preparePhoto(file));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "사진을 열 수 없어요. 다른 사진을 선택해 주세요.");
    } finally {
      setState("idle");
    }
  }

  async function send() {
    if (!photo || !preview || busy || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setState("sending");
    onBusy?.(true);
    try {
      await upload(photo, controller.signal);
      if (controller.signal.aborted) return;
      setPhoto(null);
      setState("done");
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : "제출하지 못했어요. 다시 시도해 주세요.");
      setState("idle");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) onBusy?.(false);
    }
  }

  if (state === "done") return <PhotoReceived />;
  const selected = !!photo && !!preview;
  return <section className={styles.form} aria-label="성적표 사진 한 장 제출">
    <input hidden ref={camera} type="file" capture="environment" accept="image/jpeg,image/png,image/webp"
      aria-label="성적표 촬영" disabled={busy} onChange={choose} />
    <input hidden ref={album} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
      aria-label="성적표 사진 선택" disabled={busy} onChange={choose} />
    {selected && <img className={styles.preview} src={preview} alt="제출할 성적표 사진 미리보기" />}
    <p className={styles.tip} aria-live="polite">{state === "checking" ? "사진을 확인하는 중…" : selected
      ? "이름과 점수가 선명하게 보이나요?" : "이름과 점수가 한 장에 보이도록 찍어 주세요."}</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {selected && <button type="button" disabled={busy} className="stu-btn stu-btn--primary" onClick={send}>
      <Upload size={ICON_FOR_BUTTON.xl} aria-hidden />{state === "sending" ? "사진 제출 중…" : error ? "다시 제출하기" : "이 사진 제출하기"}
    </button>}
    <div className={styles.pickers}>
      <button type="button" disabled={busy} className={selected ? "stu-btn stu-btn--secondary" : "stu-btn stu-btn--primary"} onClick={() => camera.current?.click()}>
        <Camera size={ICON_FOR_BUTTON.xl} aria-hidden />{selected ? "다시 촬영" : "사진 촬영"}
      </button>
      <button type="button" disabled={busy} className="stu-btn stu-btn--secondary" onClick={() => album.current?.click()}>
        <ImagePlus size={ICON_FOR_BUTTON.xl} aria-hidden />{selected ? "사진 변경" : "앨범에서 선택"}
      </button>
    </div>
    {!selected && <small>JPG, PNG, WebP 한 장 · 최대 20MB</small>}
  </section>;
}
