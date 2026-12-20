import { lazy, Suspense, useState } from "react";
import { useJeongseongwonProgram } from "@/shared/program";
import { journalDefaults, type DocumentOptions, type WorkbookFormat } from "@/shared/api/contracts/wrongNoteDocument";
import { Button } from "@/shared/ui/ds";
import styles from "./WorkbookOptions.module.css";

const WorkbookEditor = lazy(() => import("./WorkbookEditor"));

export default function WorkbookOptions({ value = journalDefaults, onChange, disabled, format, onFormat }: {
  value?: DocumentOptions; onChange: (options: DocumentOptions) => void; disabled: boolean;
  format: WorkbookFormat; onFormat: (format: WorkbookFormat) => void;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  if (!useJeongseongwonProgram()) return null;
  const accent = { backgroundColor: value.accent };
  return <fieldset className={styles.options} disabled={disabled}>
    <legend>오답노트 양식</legend>
    <div className={styles.tabs} role="group" aria-label="문서 형식">
      {(["pdf", "hwpx"] as const).map(kind => <button key={kind} type="button" aria-pressed={format === kind}
        disabled={!!value.template_id && kind !== format} onClick={() => onFormat(kind)}>
        {kind === "hwpx" ? "한글(HWPX)" : "PDF"}
      </button>)}
    </div>
    <div className={styles.summary}>
      <i style={accent} />
      <span>{value.template_id ? label || "학원 파일 양식" : value.layout === "compact" ? "모아보기" : "한 문항씩 · 풀이형"}</span>
      <Button size="sm" onClick={() => setOpen(true)}>양식 편집</Button>
    </div>
    {value.template_id && <Button size="sm" intent="ghost" onClick={() => onChange(journalDefaults)}>기본 양식으로 변경</Button>}
    {open && <Suspense fallback={<span role="status">편집기를 여는 중…</span>}>
      <WorkbookEditor value={value} onClose={() => setOpen(false)}
        onApply={(next, kind, name) => {
          if (kind) onFormat(kind);
          setLabel(name ?? "");
          onChange(next);
          setOpen(false);
        }} />
    </Suspense>}
  </fieldset>;
}
