import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PostAttachment } from "@/shared/api/contracts/community";
import { isPhotoFile } from "@/shared/ui/media/photoType";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { downloadBlob } from "@/shared/utils/safeDownload";
import api from "@student/shared/api/student.api";
import styles from "./ResourceFiles.module.css";

type Attachment = { id: number; original_name: string; content_type: string; can_preview?: boolean; unread?: boolean };

function PdfPage({ file }: { file: File }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [number, setNumber] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const [doc, setDoc] = useState<import("pdfjs-dist").PDFDocumentProxy>();
  useEffect(() => {
    let active = true;
    let destroy: (() => void) | undefined;
    void import("@/shared/ui/assessment/manualPdfCrop").then(({ openLocalPdf }) => openLocalPdf(file)).then((pdf) => {
      destroy = () => { void pdf.loadingTask.destroy(); };
      if (!active) { destroy(); return; }
      setTotal(pdf.numPages);
      setDoc(pdf);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; destroy?.(); };
  }, [file]);
  useEffect(() => {
    const element = canvas.current;
    if (!doc || !element) return;
    let active = true;
    let cancel: (() => void) | undefined;
    void doc.getPage(number).then(async (page) => {
      if (!active) return;
      const viewport = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: 1800 / Math.max(viewport.width, viewport.height) });
      const context = element.getContext("2d");
      if (!context) throw new Error();
      element.width = Math.max(1, Math.floor(view.width));
      element.height = Math.max(1, Math.floor(view.height));
      const task = page.render({ canvas: element, canvasContext: context, viewport: view });
      cancel = () => task.cancel();
      await task.promise;
      page.cleanup();
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; cancel?.(); };
  }, [doc, number]);
  if (error) return <p role="alert">문서를 표시할 수 없습니다. 다시 열거나 파일을 내려받아 확인하세요.</p>;
  return <div>
    {!doc && <p role="status">문서 여는 중…</p>}
    <canvas ref={canvas} aria-label={file.name + " " + number + "쪽"} />
    {total > 1 && <div className={styles.row}>
      <button type="button" disabled={number <= 1} onClick={() => setNumber(number - 1)}>이전 쪽</button>
      <span>{number} / {total}</span>
      <button type="button" disabled={number >= total} onClick={() => setNumber(number + 1)}>다음 쪽</button>
    </div>}
  </div>;
}

function Preview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (!image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (file.type === "application/pdf") return <PdfPage file={file} />;
  if (failed) return <p role="alert">이미지 형식을 확인한 뒤 다시 열어 주세요.</p>;
  return <div className={styles.scroll}>
    <button type="button" aria-pressed={zoom} className={styles.image} onClick={() => setZoom(!zoom)}>
      <img alt={file.name} ref={image} onError={() => setFailed(true)} />
    </button>
  </div>;
}

function FileRow({ root, file }: { root: string; file: Attachment }) {
  const [preview, setPreview] = useState<File>();
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  const [child] = useState(getParentStudentId);
  useEffect(() => () => active.current?.abort(), []);
  const open = async (action: "preview" | "download") => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(false);
    try {
      if (getParentStudentId() !== child) throw new Error();
      const { data } = await api.post<Blob>(root + "attachments/" + file.id + "/open/", { action },
        { responseType: "blob", signal: controller.signal });
      if (controller.signal.aborted || getParentStudentId() !== child) return;
      if (!(data instanceof Blob) || !data.size) throw new Error();
      if (action === "download") downloadBlob(data, file.original_name);
      else {
        if (!/^(application\/pdf|image\/(jpeg|png))$/.test(data.type)) throw new Error();
        setPreview(new File([data], file.original_name, { type: data.type }));
      }
      setRead(true);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally { active.current = null; setBusy(false); }
  };
  return <div className={styles.file}>
    <strong>{file.unread && !read ? "미확인 · " : ""}{file.original_name}</strong>
    <div className={styles.row}>
      {file.can_preview && <button type="button" disabled={busy}
        onClick={() => preview ? setPreview(undefined) : void open("preview")}>{preview ? "미리보기 닫기" : "미리보기"}</button>}
      <button type="button" disabled={busy} onClick={() => void open("download")}>다운로드</button>
    </div>
    {busy && <p role="status">파일 확인 중…</p>}
    {error && <p role="alert">파일을 열지 못했습니다. 수강 권한과 선택한 학생을 확인하고 다시 시도하세요.</p>}
    {preview && <Preview file={preview} />}
  </div>;
}

export function ResourceFiles({ postId, attachments = [] }: { postId: number; attachments?: Attachment[] }) {
  const root = "/community/posts/" + postId + "/";
  const [state, setState] = useState<"idle" | "saving" | "read" | "error">("idle");
  const [child] = useState(getParentStudentId);
  const read = async () => {
    setState("saving");
    try {
      if (getParentStudentId() !== child) throw new Error();
      await api.post(root + "read/");
      setState("read");
    } catch { setState("error"); }
  };
  return <div className={styles.files}>
    <button type="button" disabled={state === "saving" || state === "read"} onClick={() => void read()}>
      {state === "read" ? "본문 확인 완료" : "본문 읽음 표시"}
    </button>
    {state === "error" && <p role="alert">읽음으로 표시하지 못했습니다. 다시 시도하세요.</p>}
    {attachments.length > 0 && <p>미리보기와 다운로드는 각각 기록됩니다. 개인별 워터마크가 포함될 수 있습니다.</p>}
    {attachments.map((file) => <FileRow key={file.id} file={file} root={root} />)}
  </div>;
}

export function ResourceSection({ postId, attachments, children }: {
  postId: number; attachments?: PostAttachment[]; children: (files: PostAttachment[]) => ReactNode;
}) {
  const { supported, legacy } = useMemo(() => {
    const supported: PostAttachment[] = [];
    const legacy: PostAttachment[] = [];
    for (const item of attachments ?? []) {
      const original = !item.resource_open || (!item.can_preview && isPhotoFile(item.original_name, item.content_type));
      (original ? legacy : supported).push(item);
    }
    return { supported, legacy };
  }, [attachments]);
  return <>
    <ResourceFiles postId={postId} attachments={supported} />
    {legacy.length > 0 && children(legacy)}
  </>;
}
