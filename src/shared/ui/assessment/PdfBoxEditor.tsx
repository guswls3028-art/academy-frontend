import { useState, type PointerEvent } from "react";
import { marks, type PrintBox, type PrintBoxes } from "@/shared/api/contracts/wrongNoteDocument";
import { Button } from "@/shared/ui/ds";
import { PagePicture } from "./WorkbookPreview";
import { normaliseCrop } from "./manualPdfCrop";
import styles from "./WorkbookOptions.module.css";


const initial: PrintBox = [0.1, 0.1, 0.3, 0.05];
type Point = { x: number; y: number };

function point(e: PointerEvent<HTMLDivElement>): Point {
  const rect = e.currentTarget.getBoundingClientRect();
  return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
}

export function PdfBoxEditor({ picture, boxes, onChange }: {
  picture: Blob; boxes: PrintBoxes; onChange: (b: PrintBoxes) => void;
}) {
  const [active, setActive] = useState("문제");
  const [start, setStart] = useState<Point>();
  const [drawing, setDrawing] = useState<PrintBox>();
  const current = boxes[active] ?? initial;
  function rect(end: Point): PrintBox | undefined {
    const box = start && normaliseCrop(1, start, end, active);
    return box ? [box.x, box.y, box.width, box.height] : undefined;
  }
  function adjust(index: number, value: number) {
    const box: PrintBox = [...current];
    box[index] = Math.max(index < 2 ? 0 : 0.02, Math.min(1 - current[(index + 2) % 4], value / 100));
    onChange({ ...boxes, [active]: box });
  }
  return <div className={styles.stack}>
    <div className={styles.bar}>
      <label>배치할 항목
        <select value={active} onChange={e => setActive(e.target.value)}>
          {marks.map(m => <option key={m} value={m}>{m}{boxes[m] ? " ✓" : ""}</option>)}
        </select>
      </label>
      {!boxes[active] && <Button size="sm" onClick={() => onChange({ ...boxes, [active]: initial })}>영역 추가</Button>}
      {active !== "문제" && boxes[active] &&
        <Button size="sm" onClick={() => {
          const copy = { ...boxes };
          delete copy[active];
          onChange(copy);
        }}>이 영역 지우기</Button>}
    </div>
    <p>종이 위를 드래그하거나 아래 수치를 조절하세요. 지정한 항목만 인쇄합니다.</p>
    <div className={styles.numbers}>
      {["왼쪽", "위", "너비", "높이"].map((label, i) =>
        <label key={label}>{label} %
          <input type="number" step={0.1} min={i > 1 ? 2 : 0} max={100}
            value={Number((current[i] * 100).toFixed(1))} onChange={e => adjust(i, Number(e.target.value))} />
        </label>)}
    </div>
    <div className={styles.sheet} aria-label="PDF 영역 편집"
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setStart(point(e));
      }}
      onPointerMove={e => { if (start && e.isPrimary) setDrawing(rect(point(e))); }}
      onPointerCancel={() => { setStart(undefined); setDrawing(undefined); }}
      onPointerUp={e => {
        if (!e.isPrimary) return;
        const result = rect(point(e));
        if (result) onChange({ ...boxes, [active]: result });
        setStart(undefined); setDrawing(undefined);
      }}>
      <PagePicture picture={picture} />
      {Object.entries(drawing ? { ...boxes, [active]: drawing } : boxes).map(([key, [x,y,w,h]]) => {
        const bounds = { left: x*100+"%", top: y*100+"%", width: w*100+"%", height: h*100+"%" };
        return <span key={key} data-current={key === active} style={bounds}>{key}</span>;
      })}
    </div>
  </div>;
}
