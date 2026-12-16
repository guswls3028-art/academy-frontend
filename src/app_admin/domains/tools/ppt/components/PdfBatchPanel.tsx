import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useIsMobile } from "@/shared/hooks/useIsMobile";
import { type BatchFile, uploadBatchFile, submitBatch, listBatches } from "../api/pptBatch.api";
import type { PptSettings } from "../api/ppt.api";
import { usePptDraftState, usePptSession } from "../usePptSession";
import { pptBytesText } from "../pptFileSize";
import SlideSettingsPanel from "./SlideSettingsPanel";
import PdfUploadArea from "./PdfUploadArea";
import PdfBatchHistory from "./PdfBatchHistory";
import page from "../pages/PptGeneratorPage.module.css";
import styles from "./PdfBatch.module.css";

function changedSettings(common: PptSettings, row: BatchFile, next: PptSettings) {
  const previous = { ...common, ...row.overrides };
  const overrides = { ...row.overrides };
  for (const field of Object.keys(next) as (keyof PptSettings)[]) {
    if (previous[field] === next[field]) continue;
    if (next[field] === common[field]) delete overrides[field];
    else Object.assign(overrides, { [field]: next[field] });
  }
  return overrides;
}

export default function PdfBatchPanel({ modeTabs }: { modeTabs: ReactNode }) {
  const session = usePptSession();
  const client = useQueryClient();
  const mobile = useIsMobile();
  const historyRef = useRef<HTMLElement>(null);
  const queryKey = ["ppt-batches", session.key];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => listBatches(session.requestConfig(), signal),
    enabled: session.isCurrent(),
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) => state.status !== "error"
      && state.data?.some((b) => b.items.some((item) => item.status === "WAITING" || item.status === "RUNNING")) ? 3000 : false,
  });

  const [rows, setRows] = usePptDraftState("batchFiles");
  const [request, setRequest] = usePptDraftState("batchRequest");
  const [error, setError] = usePptDraftState("batchError");
  const [settings, setCommon] = usePptDraftState("settings");
  const [pending, setPending] = usePptDraftState("generating");
  const [progress, setProgress] = usePptDraftState("progressLabel");
  const [editing, setEditing] = useState<string>();
  const common = request?.settings ?? settings;
  const locked = pending || !!request;
  const totalBytes = rows.reduce((sum, row) => sum + row.file.size, 0);

  function add(files: File[]) {
    const next = [...rows];
    const rejected: string[] = [];
    let bytes = totalBytes;
    for (const file of files) {
      if (!file.name.toLowerCase().endsWith(".pdf") || !file.size) rejected.push(file.name + " (PDF 확인 필요)");
      else if (file.size > 100 * 1024 * 1024) rejected.push(file.name + " (100MB 초과)");
      else if (next.length >= 30) rejected.push(file.name + " (30개 초과)");
      else if (bytes + file.size > 1024 ** 3) rejected.push(file.name + " (총 1GB 초과)");
      else {
        bytes += file.size;
        next.push({ file, key: crypto.randomUUID(), overrides: {} });
      }
    }
    setRows(next);
    setError(rejected.length ? `추가하지 못한 파일 ${rejected.length}개 · ${rejected.slice(0, 3).join(", ")}` : "");
  }

  function move(index: number, offset: number) {
    const next = [...rows];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    setRows(next);
  }

  function change(key: string, overrides: Partial<PptSettings>) {
    setRows((old) => old.map((row) => row.key === key ? { ...row, overrides } : row));
  }

  async function submit() {
    if (rows.length < 2 || !session.claim()) return;
    setError("");
    setEditing(undefined);
    const uploaded = [...rows];
    let uploading = "";
    try {
      for (const [i, row] of rows.entries()) {
        if (row.token) continue;
        uploading = row.file.name;
        const label = (pct: number) => setProgress(`PDF 업로드 ${i + 1}/${rows.length} · ${pct}%`);
        label(0);
        const token = await uploadBatchFile(row.file, label, session.requestConfig());
        if (!session.isCurrent()) return;
        uploaded[i] = { ...row, token };
        setRows([...uploaded]);
      }
      uploading = "";
      setProgress("일괄 작업 접수 중…");
      // Reuse the exact payload when the server may already have accepted this request.
      const id = request?.id ?? crypto.randomUUID();
      setRequest({ id, settings: common });
      const batch = await submitBatch(id, uploaded, common, session.requestConfig());
      if (!session.isCurrent()) return;
      feedback.success("일괄 작업을 접수했습니다. 창을 닫아도 계속 진행됩니다.");
      setRows([]);
      setRequest(null);
      await client.cancelQueries({ queryKey });
      if (!session.isCurrent()) return;
      client.setQueryData<typeof batch[]>(queryKey, (old) => [batch, ...(old ?? []).filter((b) => b.id !== batch.id)]);
      void client.invalidateQueries({ queryKey });
      requestAnimationFrame(() => {
        if (!session.isCurrent()) return;
        historyRef.current?.focus({ preventScroll: true });
        historyRef.current?.scrollIntoView({ block: "start" });
      });
    } catch (err) {
      if (!session.isCurrent()) return;
      const status = isAxiosError(err) ? err.response?.status : undefined;
      if (uploading) {
        setError(`${uploading} 업로드 실패 · 파일을 확인하거나 다시 시도해 주세요. 앞서 올린 파일은 유지됩니다.`);
      } else if (status === 401 || status === 403) {
        setRequest(null);
        setError("접수 권한을 확인할 수 없습니다. 로그인 계정과 학원을 확인해 주세요.");
      } else if (status && [400, 404, 409, 410, 413, 422].includes(status)) {
        setRows(rows.map((row) => ({ ...row, token: undefined })));
        setRequest(null);
        setError(isAxiosError(err) && err.response?.data?.code === "invalid_upload"
          ? "업로드한 파일을 확인할 수 없습니다. 선택한 파일을 다시 올려 주세요."
          : "작업을 접수하지 못했습니다. 파일과 설정을 확인한 뒤 다시 올려 주세요.");
      } else {
        setError("접수 여부를 확인하지 못했습니다. 같은 요청으로 다시 확인하면 중복 생성되지 않습니다.");
      }
    } finally {
      setPending(false);
      setProgress("");
    }
  }

  return (
    <div className={styles.layout}>
      <div className={styles.picker}>
        {modeTabs}
        <PdfUploadArea onBatchAdd={add} compact={rows.length > 0 || !!query.data?.length} disabled={locked} />
      </div>
      <details className={page.settingsCard} open={!mobile}>
        <summary className={styles.common}>공통 슬라이드 설정</summary>
        <SlideSettingsPanel settings={common} onChange={setCommon} disabled={locked} />
      </details>
      <div className={styles.draft}>
        {error && <p role="alert">{error}</p>}
        {rows.length > 0 && (
          <div className={styles.submit}>
            <div role="status">{rows.length < 2 ? "PDF를 한 개 이상 더 추가해 주세요." : "접수가 끝날 때까지 이 화면을 열어 두세요."}</div>
            <button type="button" className={page.generateButton} disabled={pending || rows.length < 2}
              onClick={() => void submit()}>
              {pending ? progress : request ? "접수 다시 확인" : `PPT ${rows.length}개 만들기`}
            </button>
          </div>
        )}
        {rows.length > 0 && (
          <section className={styles.card} aria-label="변환 순서">
            <div className={styles.header}>
              <strong>변환 순서 · {rows.length}개</strong>
              <span>{pptBytesText(totalBytes)}</span>
            </div>
            <ol>
              {rows.map((row, i) => {
                const number = i + 1;
                const selected = editing === row.key;
                const custom = Object.keys(row.overrides).length > 0;
                const button = (label: string, icon: ReactNode, click: () => void, disabled?: boolean) => (
                  <Button size="sm" iconOnly leftIcon={icon} title={label}
                    aria-label={`${number}번 ${label}`} onClick={click} disabled={locked || disabled} />
                );
                return (
                  <li key={row.key}>
                    <div className={styles.row}>
                      <div className={styles.name}>
                        <strong>{number}. {row.file.name}</strong>
                        <span>{pptBytesText(row.file.size)} · {row.token ? "업로드 완료" : custom ? "개별 설정" : "공통 설정"}</span>
                      </div>
                      <div className={styles.actions}>
                        <Button size="sm" aria-label={`${number}번 파일 설정`} aria-expanded={selected}
                          onClick={() => setEditing(selected ? undefined : row.key)} disabled={locked}>
                          {selected ? "닫기" : "파일 설정"}
                        </Button>
                        {button("위로", <ArrowUp size={ICON_FOR_BUTTON.sm} />, () => move(i, -1), i === 0)}
                        {button("아래로", <ArrowDown size={ICON_FOR_BUTTON.sm} />, () => move(i, 1), i === rows.length - 1)}
                        {button("제거", <X size={ICON_FOR_BUTTON.sm} />, () => {
                          setRows(rows.filter((other) => other !== row));
                          setError("");
                        })}
                      </div>
                    </div>
                    {selected && (
                      <div className={styles.editor} role="group" aria-label={`${number}번 파일 슬라이드 설정`}>
                        <div className={styles.header}>
                          <span>바꾼 항목만 이 파일에 따로 적용합니다.</span>
                          {custom && <Button size="sm" onClick={() => change(row.key, {})}>공통 설정으로 복원</Button>}
                        </div>
                        <SlideSettingsPanel settings={{ ...common, ...row.overrides }} disabled={locked}
                          onChange={(next) => change(row.key, changedSettings(common, row, next))} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </div>
      <PdfBatchHistory query={query} historyRef={historyRef} />
    </div>
  );
}
