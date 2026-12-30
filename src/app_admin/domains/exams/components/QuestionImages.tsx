import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import {
  getImageFile, getQuestionImages, saveQuestionImage, type ImageKind, type ImageRow,
} from "../api/questionImages";
import { adminExamsQueryKeys as keys } from "../queryKeys";
import PaperCut from "./PaperCut";
import styles from "./QuestionImages.module.css";

type Target = {
  row?: ImageRow; kind: ImageKind; attachment?: string;
  preview?: React.ReactNode; previewRatio?: number;
};
type Props = {
  examId: number;
  initial?: Target;
  onClose: () => void;
  onSaved?: (id: number, kind: ImageKind) => void;
  onReview?: () => void;
};
const labels = { problem: "문제", explanation: "해설" };

function SavedImage({ examId, row, kind }: { examId: number; row: ImageRow; kind: ImageKind }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!anchor.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "320px" });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, []);
  const image = useQuery({
    queryKey: keys.imagePreview(examId, row.id, row.image_version, kind),
    queryFn: () => getImageFile(examId, row, kind, "current"),
    enabled: visible, retry: 1, staleTime: Infinity, gcTime: 30_000,
  });
  useEffect(() => {
    if (!image.data) return;
    const source = URL.createObjectURL(image.data);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [image.data]);
  return <span ref={anchor} className={styles.saved}>
    {image.isError ? "미리보기를 불러오지 못했습니다. 눌러 다시 확인하세요." : url
      ? <img src={url} alt={row.number + "번 " + labels[kind]} /> : "이미지 준비 중…"}
  </span>;
}

export default function QuestionImages({ examId, initial, onClose, onSaved, onReview }: Props) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: keys.questionImages(examId), queryFn: () => getQuestionImages(examId),
    refetchOnWindowFocus: false, staleTime: 0, gcTime: 0, retry: false,
  });
  const [target, setTarget] = useState<Target | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [discard, setDiscard] = useState(false);
  const dirty = useRef(false);
  const conflict = useRef(false);
  const lastOriginal = useRef<{ examId: number; snapshot: number; source: ImageKind; file: File } | null>(null);
  const rows = list.data?.items ?? [];
  const review = list.data?.status === "review_required";
  const next = rows.reduce((max, row) => Math.max(max, row.number), 0) + 1;
  const canAdd = list.data?.can_add ?? (review || (!rows.length && list.data?.status !== "ready"));
  async function originalFile({ kind, row }: Target) {
    // Only share a download within this open dialog and list revision. Two separate
    // PDFs can use the same page numbers, even when the question ID is the same.
    const snapshot = list.dataUpdatedAt;
    const source = list.data?.explanation_uses_problem_source ? "problem" : kind;
    const cached = lastOriginal.current;
    if (cached?.examId === examId && cached.snapshot === snapshot && cached.source === source) {
      return cached.file;
    }
    const file = await getImageFile(examId, row, kind, "original");
    lastOriginal.current = { examId, snapshot, source, file };
    return file;
  }
  function refresh() {
    const queries = [keys.questionImages, keys.adminExam, keys.examQuestions, keys.examExplanations, keys.segmentationReview];
    lastOriginal.current = null;
    conflict.current = false;
    return Promise.all(queries.map(key => client.invalidateQueries({ queryKey: key(examId) })));
  }
  function leave() {
    if (busy) return;
    if (dirty.current && !discard) { setDiscard(true); return; }
    dirty.current = false;
    setDiscard(false);
    if (conflict.current) void refresh();
    if (target && !initial) setTarget(null);
    else onClose();
  }
  async function saved(id: number, number: number, kind: ImageKind, status: string) {
    dirty.current = false;
    setDiscard(false);
    setNotice(`${number}번 ${labels[kind]} 이미지를 저장했습니다.${status === "review_required" ? " 검수 후 문항을 확정해 주세요." : ""}`);
    await refresh();
    onSaved?.(id, kind);
    if (initial) onClose();
    else setTarget(null);
  }
  return (
    <AdminModal open type="action" width={MODAL_WIDTH.full} onClose={leave} closeDisabled={busy || discard} trapFocus noMinimize>
      <ModalHeader type="action"
        title={target ? `${target.row ? target.row.number + "번" : "새 문항"} ${labels[target.kind]} 이미지` : "문제·해설 이미지"}
        description={target ? "저장하면 이 이미지 한 장만 바뀝니다. 정답과 배점은 유지됩니다." : "문제나 해설을 눌러 확대하고, 캡처를 붙여넣거나 원하는 부분만 잘라 저장하세요."} />
      <ModalBody>
        <div className={styles.body}>
          {list.isError && <div role="alert">문항 목록을 갱신하지 못했습니다.
            <Button size="sm" onClick={() => void list.refetch()}>목록 다시 불러오기</Button>
          </div>}
          {target ? (
            <Editor examId={examId} target={target} next={next} busy={busy} setBusy={setBusy}
              original={list.data?.sources.includes(target.kind) ? originalFile : undefined}
              onConflict={() => { conflict.current = true; }}
              onDirty={(value) => { dirty.current = value; setDiscard(false); }}
              onSaved={saved} />
          ) : (
            <>
              {notice && <p className={styles.notice} role="status">{notice}</p>}
              {list.isLoading && <p role="status">문항 불러오는 중…</p>}
              {list.data && <>
                {review && onReview && <div className={styles.notice}>
                  <p>새로 분리한 이미지 후보입니다. 기존 문항은 검수를 마칠 때까지 유지됩니다.</p>
                  <Button intent="primary" disabled={list.isError} onClick={onReview}>새 이미지 검수</Button>
                </div>}
                {canAdd && <div className={styles.actions}>
                  <Button intent="primary" disabled={list.isError} onClick={() => setTarget({ kind: "problem" })}>문항 추가</Button>
                  <span>문제를 먼저 등록한 뒤 같은 번호에 해설을 추가하세요.</span>
                </div>}
                {!rows.length && !canAdd && <p>등록된 문항이 없습니다. 답안 등록에서 문항을 먼저 만들어 주세요.</p>}
                {rows.map(row => (
                  <div className={styles.pair} key={row.id}>
                    <strong>{row.number}번</strong>
                    {(["problem", "explanation"] as const).map(kind => {
                      const url = row[`${kind}_image_url`];
                      return <button className={styles.tile} key={kind} type="button" disabled={list.isError}
                        aria-label={`${row.number}번 ${labels[kind]} ${url ? "확대·수정" : "등록"}`}
                        onClick={() => setTarget({ row, kind })}>
                        {url && <SavedImage key={row.image_version} examId={examId} row={row} kind={kind} />}
                        <span>{labels[kind]} {url ? "확대·수정" : "등록"}</span>
                      </button>;
                    })}
                  </div>
                ))}
              </>}
            </>
          )}
        </div>
      </ModalBody>
      <ModalFooter right={discard ? <div className={styles.actions} role="alert">
          <span>저장하지 않은 이미지 편집을 취소할까요?</span>
          <Button onClick={() => setDiscard(false)}>계속 편집</Button>
          <Button onClick={leave}>편집 취소</Button>
        </div> : <Button disabled={busy} onClick={leave}>{target && !initial ? "목록으로" : "닫기"}</Button>} />
    </AdminModal>
  );
}

type EditorProps = {
  examId: number; target: Target; next: number; busy: boolean;
  original?: (target: Target) => Promise<File>;
  onConflict: () => void;
  setBusy: (value: boolean) => void;
  onDirty: (value: boolean) => void;
  onSaved: (id: number, number: number, kind: ImageKind, status: string) => Promise<void>;
};

function Editor({ examId, target, next, original, busy, setBusy, onDirty, onSaved, onConflict }: EditorProps) {
  const { row, kind, attachment, preview } = target;
  const [number, setNumber] = useState(String(row?.number ?? next));
  const [file, setFile] = useState<File>();
  const [blobUrl, setBlobUrl] = useState("");
  const [crop, setCrop] = useState(false);
  const [page, setPage] = useState(1);
  const [imageRatio, setImageRatio] = useState(1);
  const [zoom, setZoom] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const current = attachment || row?.[`${kind}_image_url`];
  const url = file ? blobUrl : current;
  const valid = /^[1-9]\d{0,2}$/.test(number);
  const originalIndex = kind === "problem" ? row?.page_index : row?.explanation_page_index;
  const originalPage = originalIndex != null && Number.isSafeInteger(originalIndex) && originalIndex >= 0
    ? originalIndex + 1 : 1;
  useEffect(() => {
    if (!file || crop) return;
    const objectUrl = URL.createObjectURL(file);
    setBlobUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, crop]);

  function choose(nextFile: File, cutting = false, startPage = 1, heightRatio = 1) {
    const pdf = nextFile.type === "application/pdf" || /\.pdf$/i.test(nextFile.name);
    if (!pdf && !/^image\/(png|jpe?g|webp)$/i.test(nextFile.type)) {
      setError("PNG, JPG, WEBP 또는 PDF를 선택해 주세요.");
      return;
    }
    if (nextFile.size > (pdf || cutting ? 50 : 10) * 1024 * 1024) {
      setError("이미지는 10MB, PDF는 50MB 이하로 선택해 주세요.");
      return;
    }
    setError(""); setFailed(false); setBlobUrl(""); setZoom(false);
    setImageRatio(heightRatio);
    setPage(startPage); setFile(nextFile); setCrop(cutting || pdf); onDirty(true);
  }
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const image = Array.from(event.clipboardData?.files ?? []).find(item => item.type.startsWith("image/"));
      if (!image || busy) return;
      event.preventDefault();
      choose(image);
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  });
  function failedRequest(err: unknown, fallback: string) {
    if (isAxiosError(err) && err.response?.status === 409) {
      onConflict();
      setError(extractApiError(err, "문항이 변경됐습니다.") + " 편집을 닫고 최신 문항을 다시 확인해 주세요.");
    } else {
      setError(extractApiError(err, fallback));
    }
  }
  async function cut(fromOriginal: boolean) {
    if (busy || locked.current) return;
    if (file && !fromOriginal) { setCrop(true); return; }
    locked.current = true;
    setBusy(true); setError("");
    try {
      // The HWP slider previews a fraction of the full endnote before approval.
      const previewRatio = !fromOriginal && preview ? target.previewRatio : undefined;
      const source = fromOriginal && original
        ? await original(target)
        : await getImageFile(examId, row, previewRatio ? "explanation" : kind, attachment ? "attachment" : "current");
      choose(source, true, fromOriginal ? originalPage : 1, previewRatio);
    } catch (err) {
      failedRequest(err, "이미지를 불러오지 못했습니다. 다시 시도하거나 PDF·캡처 파일을 선택해 주세요.");
    } finally { locked.current = false; setBusy(false); }
  }
  async function save(image: File) {
    if (!valid) { setError("문항 번호는 1~999 사이로 입력해 주세요."); return; }
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError("");
    try {
      const result = await saveQuestionImage(examId, row, Number(number), kind, image);
      await onSaved(result.id, result.number, kind, result.status);
    } catch (err) {
      failedRequest(err, "저장하지 못했습니다. 선택한 이미지를 확인한 뒤 다시 시도해 주세요.");
    } finally { locked.current = false; setBusy(false); }
  }

  return <>
    {!row && <label className={styles.number}>문항 번호
      <input type="number" min={1} max={999} value={number} disabled={busy} onChange={e => setNumber(e.target.value)} />
    </label>}
    <div className={styles.actions}>
      <input hidden type="file" ref={input} aria-label="이미지 또는 PDF 선택"
        accept="image/png,image/jpeg,image/webp,application/pdf" disabled={busy}
        onChange={e => { const selected = e.target.files?.[0]; if (selected) choose(selected); e.target.value = ""; }} />
      <Button intent="secondary" disabled={busy} onClick={() => input.current?.click()}>캡처·파일 선택</Button>
      {!crop && url && <Button disabled={busy} onClick={() => void cut(false)}>이 이미지 자르기</Button>}
      {original && <Button disabled={busy} onClick={() => void cut(true)}>등록 원본에서 자르기</Button>}
      {file && <Button disabled={busy} onClick={() => {
        setFile(undefined); setCrop(false); setError(""); setFailed(false); onDirty(false);
      }}>선택 취소</Button>}
    </div>
    <p>캡처 후 Ctrl+V로 붙여넣을 수 있습니다. PNG·JPG·WEBP 10MB 이하, PDF 50MB 이하</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {busy && <p role="status">이미지 처리 중…</p>}
    {crop && file ? (
      <PaperCut key={file.name + file.lastModified} initialFile={file} initialPage={page} imageRatio={imageRatio}
        items={[{ id: row?.id ?? 0, label: number, existing: false }]}
        busy={busy} onBusy={setBusy} examId={examId} onImage={() => undefined} onSaveCut={save} />
    ) : <>
      {url && <div className={styles.actions}>
        <Button size="sm" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? "화면에 맞추기" : "두 배로 확대"}</Button>
        {file && <Button intent="primary" disabled={busy || failed} onClick={() => void save(file)}>이미지 저장</Button>}
      </div>}
      {failed && <p role="alert">미리보기를 열지 못했습니다. 다른 파일을 선택하거나 다시 불러오세요.</p>}
      {url && <div className={styles.viewport} tabIndex={0}>
        <div className={styles.image} data-zoom={zoom}>
          {!file && preview ? preview : !file && row && !attachment
            ? <SavedImage examId={examId} row={row} kind={kind} />
            : <img key={url} src={url} alt={number + "번 " + labels[kind]}
            onError={() => setFailed(true)} onLoad={() => setFailed(false)} />}
        </div>
      </div>}
    </>}
  </>;
}
