import { useState, type Ref } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Badge, Button } from "@/shared/ui/ds";
import {
  downloadBatchItem, downloadBatchZip, updateBatchItem, type PptBatch, type PptBatchItem,
} from "../api/pptBatch.api";
import { triggerPptDownload } from "../pptDownload";
import { usePptSession } from "../usePptSession";
import styles from "./PdfBatch.module.css";

const labels = {
  WAITING: ["대기 중", "neutral"],
  RUNNING: ["생성 중", "primary"],
  DONE: ["완료", "success"],
  FAILED: ["실패", "danger"],
  CANCELLED: ["취소됨", "muted"],
} as const;

function active(item: PptBatchItem) {
  return item.status === "WAITING" || item.status === "RUNNING";
}

function BatchResult({ batch, latest, refresh }: { batch: PptBatch; latest: boolean; refresh: () => void }) {
  const session = usePptSession();
  const [busy, setBusy] = useState("");
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [error, setError] = useState("");
  const count = batch.items.length;
  const done = batch.items.filter((item) => item.status === "DONE").length;
  const failed = batch.items.filter((item) => item.status === "FAILED").length;
  const finished = count - batch.items.filter(active).length;
  const cancelled = finished - done - failed;
  const date = new Date(batch.created_at).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });

  async function run(action: "download" | "cancel" | "retry", item?: PptBatchItem) {
    if (busy || !session.isCurrent()) return;
    setBusy(item?.id ?? "zip");
    setError("");
    try {
      if (!item) {
        const blob = await downloadBatchZip(batch.id, session.requestConfig());
        if (!session.isCurrent()) return;
        const url = URL.createObjectURL(blob);
        triggerPptDownload({ download_url: url, filename: "PPT_일괄.zip" });
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else if (action === "download") {
        const result = await downloadBatchItem(batch.id, item, session.requestConfig());
        if (session.isCurrent()) triggerPptDownload(result);
      } else {
        await updateBatchItem(batch.id, item, action, session.requestConfig());
        if (action === "retry" && failed === 1) setFailuresOnly(false);
      }
    } catch (err) {
      if (!session.isCurrent()) return;
      const denied = isAxiosError(err) && [401, 403, 404].includes(err.response?.status ?? 0);
      setError(denied ? "이 작업에 접근할 수 없습니다. 계정과 학원을 확인해 주세요."
        : action === "download" ? "다운로드에 실패했습니다. 다시 시도해 주세요. ZIP이 2GB를 넘으면 개별 파일로 받으세요."
        : "요청을 처리하지 못했습니다. 현재 진행 상태를 확인해 주세요.");
    } finally {
      setBusy("");
      if (session.isCurrent() && action !== "download") refresh();
    }
  }

  return (
    <details className={styles.card} open={latest || finished < count}>
      <summary>
        {date} · 처리 {finished}/{count} · 완료 {done}/{count}개{failed > 0 && ` · 실패 ${failed}개`}
        {cancelled > 0 && ` · 취소 ${cancelled}개`}{finished < count && " · 진행 중"}
      </summary>
      <progress value={finished} max={count} aria-label="일괄 작업 전체 진행률" aria-valuetext={`전체 ${count}개 중 ${finished}개 처리`} />
      <div className={styles.header}>
        <span role="status">{finished < count ? "접수 완료 · 창을 닫아도 순서대로 생성됩니다." : "처리가 끝났습니다."}</span>
        {done > 0 && (
          <Button size="sm" intent="primary" loading={busy === "zip"} disabled={!!busy}
            onClick={() => void run("download")}>완료본 ZIP ({done}개)</Button>
        )}
      </div>
      {failed > 0 && (
        <div className={styles.header}>
          <Button size="sm" aria-pressed={failuresOnly} onClick={() => setFailuresOnly(!failuresOnly)}>
            {failuresOnly ? "전체 보기" : "실패만 보기"}
          </Button>
          {batch.items.some((item) => item.can_retry) && <span>실패한 파일은 7일 안에 다시 시도할 수 있습니다.</span>}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <ol>
        {batch.items.map((item, i) => {
          if (failuresOnly && failed > 0 && item.status !== "FAILED") return null;
          const [label, tone] = labels[item.status];
          const btn = (action: "download" | "cancel" | "retry", text: string) => (
            <Button size="sm" disabled={!!busy} loading={busy === item.id}
              onClick={() => void run(action, item)}>{text}</Button>
          );
          return (
            <li key={item.id} className={styles.row}>
              <div className={styles.name}>
                <strong>{i + 1}. {item.filename}</strong>
                {item.status === "DONE" && !!item.slide_count && <span>슬라이드 {item.slide_count}장</span>}
                {item.mode === "page" && <span>문항을 찾지 못한 쪽은 원본 페이지로 넣었습니다.</span>}
                {item.status === "FAILED" && !item.can_retry && <span>원본을 다시 선택해 주세요.</span>}
              </div>
              <div className={styles.actions}>
                <Badge tone={tone} size="md">{label}</Badge>
                {item.status === "DONE" && btn("download", "PPT 다운로드")}
                {item.status === "WAITING" && btn("cancel", "대기 취소")}
                {item.status === "FAILED" && item.can_retry && btn("retry", "다시 시도")}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

export default function PdfBatchHistory({ query, historyRef }: {
  query: UseQueryResult<PptBatch[]>;
  historyRef: Ref<HTMLElement>;
}) {
  const session = usePptSession();
  const refresh = () => { void query.refetch(); };
  return (
    <section ref={historyRef} tabIndex={-1} className={styles.history} aria-label="일괄 작업 내역">
      <div className={styles.header}>
        <strong>일괄 작업 내역</strong>
        <Button size="sm" disabled={query.isFetching} onClick={refresh}>새로고침</Button>
      </div>
      {query.isPending && <p role="status">작업 내역을 확인하고 있습니다.</p>}
      {query.isError && <p role="alert">작업 내역을 불러오지 못했습니다. 계정과 연결 상태를 확인하고 새로고침해 주세요.</p>}
      {query.isSuccess && !query.data.length && <p>아직 접수한 일괄 작업이 없습니다.</p>}
      {query.isSuccess && session.isCurrent() && query.data.map((batch, i) => (
        <BatchResult key={batch.id} batch={batch} latest={i === 0} refresh={refresh} />
      ))}
    </section>
  );
}
