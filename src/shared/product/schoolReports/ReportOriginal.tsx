import { useEffect, useRef, useState } from "react";
import { FileText, Image as Photo } from "lucide-react";
import { fetchPresignedMediaBlob } from "@/shared/api/axios";
import { getPresignedUrl } from "@/shared/api/contracts/storage";
import type { ReportEvidence } from "@/shared/api/contracts/schoolReports";
import styles from "./Roster.module.css";

export default function ReportOriginal({ file }: { file: ReportEvidence }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const image = ["image/jpeg", "image/png"].includes(file.content_type);
  const Icon = image ? Photo : FileText;
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function open() {
    if (url) { setUrl(""); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const signed = await getPresignedUrl(file.r2_key, 300, undefined, true, file.id);
      if (controller.signal.aborted) return;
      const blob = await fetchPresignedMediaBlob(signed.url, controller.signal);
      if (controller.signal.aborted) return;
      if (blob.size !== file.size_bytes) throw new Error();
      const src = URL.createObjectURL(blob.slice(0, blob.size, image ? file.content_type : "application/octet-stream"));
      if (image) setUrl(src);
      else {
        const anchor = document.createElement("a");
        anchor.href = src;
        anchor.download = file.original_name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(src), 1000);
      }
    } catch {
      if (!controller.signal.aborted) setError("원본을 열지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const action = image ? (url ? "접기" : "미리보기") : "다운로드";
  return <div className={styles.original}>
    <button type="button" className={styles.expand} disabled={busy} onClick={() => void open()}
      aria-expanded={image ? !!url : undefined} aria-label={file.original_name + " " + action}>
      <Icon size={15} aria-hidden />{file.original_name} · {busy ? "불러오는 중…" : action}
    </button>
    <span>{file.status === "verified" ? "확인 완료" : "확인 대기"}</span>
    {url && <>
      <a href={url} download={file.original_name}>원본 저장</a>
      <img src={url} alt={file.original_name + " 원본"} onError={() => {
        setUrl(""); setError("사진을 표시할 수 없습니다. 원본 묶음 받기를 이용해 주세요.");
      }} />
    </>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
