// 명예의 전당 미리보기 + 인쇄 (A4 세로, 교실 게시용)
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, Printer, Trophy, X } from "lucide-react";
import { Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { loadPdfModules } from "@/shared/utils/pdfModules";
import { buildHallOfFameHtml, sheetCount } from "./hallOfFameHtml";
import { topRanked, type PeriodRankingEntry } from "./periodRanking";
import styles from "./LectureRankingsPage.module.css";

const TOP_OPTIONS = [3, 5, 10] as const;

type Props = {
  open: boolean;
  onClose: () => void;
  entries: PeriodRankingEntry[];
  lectureTitle: string;
  periodLabel: string;
  scopeLabel: string;
};

export default function HallOfFamePrintModal({
  open,
  onClose,
  entries,
  lectureTitle,
  periodLabel,
  scopeLabel,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [topN, setTopN] = useState<number>(3);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showScores, setShowScores] = useState(true);
  const selected = useMemo(() => topRanked(entries, topN), [entries, topN]);
  const html = useMemo(() => buildHallOfFameHtml({
    lectureTitle,
    periodLabel,
    scopeLabel,
    topN,
    showScores,
    entries: selected,
    printedAt: new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" }),
  }), [lectureTitle, periodLabel, scopeLabel, topN, showScores, selected]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    setSaveFailed(false);
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const frame = iframeRef.current;
    const doc = frame?.contentDocument ?? frame?.contentWindow?.document;
    if (!doc || !frame) return;
    doc.open();
    doc.write(html);
    doc.close();
    const paper = frame.parentElement!;
    const viewport = paper.parentElement!;
    // Measure in original sheet units. Long labels wrap, large totals stay on one line.
    for (const label of doc.querySelectorAll<HTMLElement>(".subtitle, .name, .score")) {
      const maxHeight = label.className === "subtitle" ? 135 : label.parentElement!.clientHeight - 4;
      let size = parseFloat(getComputedStyle(label).fontSize);
      while (size > 5 && (label.scrollWidth > label.clientWidth || label.offsetHeight > maxHeight)) {
        size *= 0.9;
        label.style.fontSize = size + "px";
      }
    }
    const height = Math.ceil(doc.body.getBoundingClientRect().height);
    frame.style.height = height + "px";
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const scale = Math.min(1, contentRect.width / frame.offsetWidth, contentRect.height / Math.ceil(297 * 96 / 25.4));
      paper.style.width = frame.offsetWidth * scale + "px";
      paper.style.height = height * scale + "px";
      frame.style.transform = `scale(${scale})`;
    });
    viewport.scrollTop = 0;
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [open, html]);

  if (!open) return null;

  const handlePrint = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) {
      feedback.error("인쇄 화면을 준비하지 못했습니다. 다시 시도해 주세요.");
      return;
    }
    win.focus();
    win.print();
  };

  const savePdf = async () => {
    const frame = iframeRef.current;
    const pages = Array.from(frame?.contentDocument?.querySelectorAll<HTMLElement>(".page") ?? []);
    setSaveFailed(false);
    setSaving(true);
    try {
      if (!pages.length) throw new Error("Missing poster");
      const { html2canvas, jsPDF } = await loadPdfModules();
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      for (const [index, page] of pages.entries()) {
        if (frame !== iframeRef.current || !page.isConnected) return;
        const canvas = await html2canvas(page, {
          scale: 3, useCORS: false, backgroundColor: "#ffffff", logging: false,
        });
        if (index > 0) pdf.addPage();
        pdf.addImage(canvas.toDataURL("image/jpeg", 0.96), "JPEG", 0, 0, 210, 297);
        canvas.width = canvas.height = 0;
      }
      if (frame === iframeRef.current && pages[0].isConnected) pdf.save("명예의 전당.pdf");
    } catch {
      if (frame === iframeRef.current) setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.modalBackdrop}
      aria-labelledby="hall-of-fame-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className={styles.modalPanel}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitle}>
            <Trophy size={ICON.md} aria-hidden />
            <h2 id="hall-of-fame-title">명예의 전당 출력</h2>
          </div>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="닫기">
            <X size={ICON.md} aria-hidden />
          </button>
        </div>
        <div className={styles.modalControls}>
          <div className={styles.segment} role="group" aria-label="출력할 등수">
            {TOP_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={styles.segmentButton}
                disabled={saving}
                aria-pressed={topN === value}
                onClick={() => setTopN(value)}
              >
                1~{value}등
              </button>
            ))}
          </div>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              disabled={saving}
              checked={showScores}
              onChange={(event) => setShowScores(event.target.checked)}
            />
            점수 표시
          </label>
          <span className={styles.modalHint}>
            {selected.length}명 출력 · A4 {sheetCount(selected.length)}장
          </span>
          <Button
            intent="secondary"
            size="sm"
            onClick={handlePrint}
            disabled={saving || selected.length === 0}
            leftIcon={<Printer size={ICON_FOR_BUTTON.sm} aria-hidden />}
          >
            인쇄
          </Button>
          <Button
            intent="primary"
            size="sm"
            onClick={savePdf}
            disabled={saving || selected.length === 0}
            leftIcon={<Download size={ICON_FOR_BUTTON.sm} aria-hidden />}
          >
            {saving ? "PDF 준비 중…" : "PDF 저장"}
          </Button>
        </div>
        {saveFailed && <div role="alert" className={styles.modalControls}>
          PDF를 저장하지 못했습니다. 다시 시도하거나 인쇄를 이용해 주세요.
        </div>}
        <div className={styles.previewViewport}>
          <div className={styles.previewPaper}>
            <iframe ref={iframeRef} title="명예의 전당 미리보기" className={styles.previewFrame} />
          </div>
        </div>
      </div>
    </dialog>
  );
}
