import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/ds";
import { groupParts, packetFront, parseMarker, type Part } from "./group";
import styles from "./PacketPanel.module.css";

function Preview({ blob }: { blob: Blob }) {
  const anchor = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    if (anchor.current) anchor.current.href = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <a ref={anchor} target="_blank" rel="noopener noreferrer">스캔 확인</a>;
}

type Props = { examId: number; disabled: boolean; files: File[]; capacity: number; add: (files: File[]) => void };

export function PacketPanel({ examId, disabled, files, capacity, add }: Props) {
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState<Part[]>([]);
  const [reading, setReading] = useState("");
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const { groups, rejected } = groupParts(parts, examId, files.map((file) => parseMarker(packetFront(file))?.id ?? ""));
  const ready = groups.filter((group) => !group.issues.length);
  const blocked = disabled || !!reading;
  useEffect(() => () => controller.current?.abort(), [disabled, capacity]);
  const scan = async (file: File) => {
    if (controller.current || disabled) return;
    const job = new AbortController();
    controller.current = job;
    setReading("파일 여는 중…");
    setError("");
    try {
      const { readPacketScan } = await import("./read");
      const found = await readPacketScan(file, 60 - parts.length, String(++sequence.current), job.signal,
        (page, count) => { if (!job.signal.aborted) setReading(page + " / " + count + "쪽 확인 중…"); });
      if (!job.signal.aborted) setParts((prev) => [...prev, ...found]);
    } catch (err) {
      if (!job.signal.aborted) setError(err instanceof Error && /[가-힣]/.test(err.message) ? err.message
        : "PDF를 확인하지 못했습니다. 잠금이 없는 스캔 파일로 다시 시도하세요.");
    } finally {
      if (controller.current === job) { controller.current = null; setReading(""); }
    }
  };
  const finish = async () => {
    if (blocked || controller.current || !ready.length || ready.length > capacity) return;
    const job = new AbortController();
    controller.current = job;
    setReading("묶음 만드는 중…");
    setError("");
    try {
      const { assemblePacket } = await import("./read");
      const output = [];
      for (const group of ready) {
        job.signal.throwIfAborted();
        output.push(await assemblePacket(group.pages));
      }
      if (job.signal.aborted) return;
      add(output);
      const completed = new Set(ready.flatMap((group) => group.pages));
      setParts((prev) => prev.filter((part) => !completed.has(part)));
    } catch (err) {
      if (!job.signal.aborted) setError(err instanceof Error ? err.message : "묶음을 다시 확인해 주세요.");
    } finally {
      if (controller.current === job) { controller.current = null; setReading(""); }
    }
  };
  const pageRow = (part: Part) => <div key={part.key} className={styles.row}>
    <span>{part.marker ? part.marker.page + "쪽" : "번호 판독 실패"} · {part.name}</span>
    <Preview blob={part.jpeg} />
    <Button type="button" size="sm" intent="ghost" disabled={blocked}
      onClick={() => setParts((prev) => prev.filter((item) => item !== part))}>빼기</Button>
  </div>;
  return <details className={styles.panel} onToggle={(event) => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>여러 쪽 답안지 조립 · Beta</summary>
    <p>묶음 번호가 인쇄된 가로 A4 전용입니다. 200dpi 이상으로 스캔한 PDF를 선택하세요. 첫 쪽은 자동 판독하고 추가 답안은 교사가 확인합니다.</p>
    <p>스캔 순서는 상관없습니다. 다른 시험과 판독 실패는 보류합니다. 중복 쪽은 빼고, 빠진 쪽은 새 PDF로 추가하세요. 조립 중인 쪽은 이 화면을 닫으면 사라집니다.</p>
    <div className={styles.row}>
      {open && <input aria-label="묶음 스캔 PDF" type="file" disabled={blocked} accept=".pdf,application/pdf" onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void scan(file);
      }} />}
      <small>최대 60쪽 · PDF당 80MB · 한 묶음 10MB</small>
    </div>
    {reading && <div role="status">{reading} <Button type="button" size="sm" intent="secondary" onClick={() => controller.current?.abort()}>중단</Button></div>}
    {error && <div role="alert">{error}</div>}
    {rejected.length > 0 && <div className={styles.card}><strong>다른 시험 또는 번호 확인 필요 · {rejected.length}쪽</strong>
      {rejected.map(pageRow)}
    </div>}
    {groups.map((group) => <details key={group.id} className={styles.card}>
      <summary>묶음 {group.id} · {group.issues.join(", ") || group.total + "쪽 확인 완료"}</summary>
      {group.pages.map(pageRow)}
    </details>)}
    {parts.length > 0 && <>
      {ready.length > capacity && <p role="alert">등록 목록에는 {capacity}개까지 더 추가할 수 있습니다.</p>}
      <div className={styles.row}>
        <Button type="button" intent="secondary" disabled={blocked || !ready.length || ready.length > capacity}
          onClick={() => void finish()}>완성된 {ready.length}부를 등록 목록에 추가</Button>
        <Button type="button" intent="ghost" disabled={blocked} onClick={() => { setParts([]); setError(""); }}>조립 목록 비우기</Button>
      </div>
    </>}
  </details>;
}
