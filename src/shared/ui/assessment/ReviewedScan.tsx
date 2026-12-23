import { useCallback, useEffect, useState } from "react";
import api from "@/shared/api/axios";
import styles from "./ReviewedScan.module.css";

type Review = { version: string; pages: number };
type Props = {
  examId: number;
  review: Review;
  staff?: { enrollmentId: number; published: boolean; studentName: string };
  reload: () => Promise<unknown>;
};

function PageImage({ path, version, page, onSeen }: {
  path: string; version: string; page: number; onSeen: () => void;
}) {
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    api.get<Blob>(path + page + "/", {
      responseType: "blob", signal: controller.signal, params: { version },
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!(data instanceof Blob) || !/^image\/(jpeg|png)$/.test(data.type)) throw new Error();
      url = URL.createObjectURL(data);
      setImage(url);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [page, path, version]);
  if (failed) return <p role="alert">공개 상태가 변경됐거나 원본을 읽을 수 없습니다. 결과를 새로고침해 주세요.</p>;
  if (!image) return <p role="status">답안지 확인 중…</p>;
  return <div className={styles.image}>
    <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
      <img src={image} alt={"채점 원본 " + page + "쪽"} onLoad={onSeen} onError={() => setFailed(true)} />
    </button>
  </div>;
}

function ReviewPanel({ path, review, reload, staff, close }: Props & { path: string; close: () => void }) {
  const [page, setPage] = useState(1);
  const [seen, setSeen] = useState<number[]>([]);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const published = staff?.published;
  const save = async () => {
    if (!staff || busy) return;
    setBusy(true);
    try {
      await api.put(path, { published: !published, verified, expected_version: review.version });
      await reload();
      close();
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (staff) return;
    const hide = () => { if (document.hidden) close(); };
    const timeout = window.setTimeout(close, 120_000);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
    };
  }, [close, staff]);
  return <>
    <p>{staff ? "첫 응시 답안입니다. 성적과 정답을 볼 수 있는 학생 본인에게만 표시됩니다."
      : "그림을 누르면 확대합니다. 화면을 떠나거나 2분이 지나면 닫힙니다."}</p>
    <div className={styles.row}>
      {Array.from({ length: review.pages }, (_, i) => (
        <button type="button" key={i} aria-pressed={page === i + 1} onClick={() => setPage(i + 1)}>
          {i + 1}쪽{staff && seen.includes(i + 1) ? " 확인" : ""}
        </button>
      ))}
      <button type="button" disabled={busy} onClick={() => { close(); void reload(); }}>결과 새로고침</button>
    </div>
    <PageImage key={page} path={path} version={review.version} page={page}
      onSeen={() => setSeen((items) => items.includes(page) ? items : [...items, page])} />
    {staff && <>
      {!published && <label>
        <input type="checkbox" checked={verified} disabled={seen.length !== review.pages || busy}
          onChange={(event) => setVerified(event.target.checked)} />
        모든 쪽이 {staff.studentName} 학생의 답안이며 다른 학생의 정보가 없음을 확인했습니다.
      </label>}
      <button type="button" disabled={busy || failed || (!published && !verified)} onClick={() => void save()}>
        {published ? "원본 공개 철회" : "본인에게 원본 공개"}
      </button>
      {failed && <p role="alert">변경 결과를 확인할 수 없습니다. 결과를 새로고침하고 다시 확인하세요.</p>}
    </>}
  </>;
}

export function ReviewedScan(props: Props) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { staff, examId, review } = props;
  const path = staff ? "/results/admin/exams/" + examId + "/enrollments/" + staff.enrollmentId + "/scan/"
    : "/results/me/exams/" + examId + "/scan/";
  return <section className={styles.box} aria-label="채점 원본">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {staff ? "채점 원본 · " + (staff.published ? "본인 공개 설정됨" : "비공개") : "내 답안지 원본"}
      {" · "}{review.pages}쪽 {open ? "닫기" : "보기"}
    </button>
    {open && <ReviewPanel {...props} path={path} close={close} />}
  </section>;
}
