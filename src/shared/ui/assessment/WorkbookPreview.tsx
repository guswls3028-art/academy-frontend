import { useEffect, useState } from "react";
import { previewWorkbookFile } from "@/shared/api/workbookForms";
import type { WorkbookFormat } from "@/shared/api/contracts/wrongNoteDocument";
import { Button } from "@/shared/ui/ds";
import { readWorkbook } from "./readWorkbook";
import styles from "./WorkbookOptions.module.css";

export function PagePicture({ picture, page = 1 }: { picture: Blob; page?: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(picture);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [picture]);
  return url ? <img className={styles.image} alt={`문서 ${page}쪽`} src={url} draggable={false} /> : null;
}

export function WorkbookPreview({ id, format, batch = false }: {
  id: number; format: WorkbookFormat; batch?: boolean;
}) {
  const [round, setRound] = useState(0);
  const [page, setPage] = useState(1);
  const [file, setFile] = useState<File>();
  const [image, setImage] = useState<{ picture: Blob; count: number }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFile(undefined);
    setImage(undefined);
    setPage(1);
    setFailed(false);
    previewWorkbookFile(batch ? { batch_id: id } : { job_id: id }, controller.signal)
      .then(blob => { if (!controller.signal.aborted) setFile(new File([blob], "preview." + format)); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [batch, id, format, round]);
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    setImage(undefined);
    readWorkbook(file, page, controller.signal)
      .then(data => { if (!controller.signal.aborted) setImage(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [file, page]);
  return <section className={styles.preview} aria-label="인쇄 미리보기">
    {failed ? <div role="alert">미리보기를 열지 못했습니다. 원본을 내려받거나 범위를 줄여 주세요.
      <Button onClick={() => setRound(i => i + 1)}>다시 시도</Button></div>
      : !image ? <p role="status">완성된 문서를 불러오는 중…</p>
      : <>
        <div className={styles.bar}>
          <strong>인쇄 미리보기</strong>
          <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>이전 쪽</Button>
          <span>{page} / {image.count}</span>
          <Button size="sm" disabled={page >= image.count} onClick={() => setPage(page + 1)}>다음 쪽</Button>
        </div>
        {format === "hwpx" && <p>한글에 설치된 글꼴과 버전에 따라 줄바꿈과 쪽 나눔이 달라질 수 있습니다.</p>}
        <PagePicture page={page} picture={image.picture} />
      </>}
  </section>;
}
