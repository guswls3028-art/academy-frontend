import { useState, type PointerEvent } from "react";
import { marks, type PrintBox, type PrintBoxes } from "@/shared/api/contracts/wrongNoteDocument";
import { Button } from "@/shared/ui/ds";
import { PagePicture } from "./WorkbookPreview";
import { normaliseCrop } from "./manualPdfCrop";
import styles from "./WorkbookOptions.module.css";

type Placement = { active: string; boxes: PrintBoxes; onChange: (b: PrintBoxes) => void };
const mainFields = ["문제", "해설"];
const defaults: PrintBoxes = { 문제: [0.12, 0.2, 0.76, 0.32], 해설: [0.12, 0.64, 0.76, 0.21] };

export function PlacementControls({ active, boxes, onChange, onSelect }: Placement & {
  onSelect: (field: string) => void;
}) {
  const current: PrintBox = boxes[active] ?? defaults[active] ?? [0.1, 0.1, 0.3, 0.05];
  function adjust(index: number, value: number) {
    if (!Number.isFinite(value)) return;
    const box: PrintBox = [...current];
    box[index] = Math.max(index < 2 ? 0 : 0.02, Math.min(1 - current[(index + 2) % 4], value / 100));
    onChange({ ...boxes, [active]: box });
  }
  function remove() {
    const copy = { ...boxes };
    delete copy[active];
    onChange(copy);
  }
  return <div className={styles.placement}>
    <div className={styles.shortcuts} role="group" aria-label="문제와 해설 위치">
      {mainFields.map(field =>
        <button key={field} type="button" aria-pressed={active === field} onClick={() => onSelect(field)}>
          <strong>{field}</strong>
          <span>{boxes[field] ? "지정됨" : field === "문제" ? "필수" : "선택"}</span>
        </button>)}
    </div>
    <div className={styles.bar}>
      <label>학생명 등 추가 항목
      <select aria-label="배치할 항목" value={mainFields.includes(active) ? "" : active} onChange={e => onSelect(e.target.value)}>
        <option value="" disabled>항목 선택</option>
        {marks.filter(field => !mainFields.includes(field)).map(field => <option key={field} value={field}>
          {field}{boxes[field] ? " · 지정됨" : ""}
        </option>)}
      </select></label>
      {boxes[active] && <Button size="sm" intent="ghost" aria-label={active + " 영역 지우기"} onClick={remove}>영역 지우기</Button>}
    </div>
    <p role="status">{!boxes.문제 && active !== "문제" ? "저장하려면 문제 영역도 지정하세요." :
      "원본에서 " + active + " 영역을 드래그하세요. 다시 그리면 위치가 바뀝니다."}</p>
    <details className={styles.precision}>
      <summary>{active} 위치와 크기 직접 입력</summary>
      <div className={styles.numbers}>
        {["왼쪽", "위", "너비", "높이"].map((label, i) =>
          <label key={label}>{label} %
            <input type="number" step={0.1} min={i > 1 ? 2 : 0} max={100}
              value={Number((current[i] * 100).toFixed(1))}
              onChange={e => adjust(i, e.target.valueAsNumber)} />
          </label>)}
      </div>
      {!boxes[active] && <Button size="sm" onClick={() => onChange({ ...boxes, [active]: current })}>이 값으로 영역 추가</Button>}
    </details>
  </div>;
}

function point(e: PointerEvent<HTMLDivElement>) {
  const bounds = e.currentTarget.getBoundingClientRect();
  return { x: (e.clientX - bounds.left) / bounds.width, y: (e.clientY - bounds.top) / bounds.height };
}

export function PlacementSheet({ picture, label, active, boxes, onChange }: Placement & {
  picture: Blob; label: string;
}) {
  const [start, setStart] = useState<ReturnType<typeof point>>();
  const [drawing, setDrawing] = useState<PrintBox>();
  const [tooSmall, setTooSmall] = useState(false);
  function rect(e: PointerEvent<HTMLDivElement>): PrintBox | undefined {
    const box = start && normaliseCrop(1, start, point(e), active);
    return box ? [box.x, box.y, box.width, box.height] : undefined;
  }
  function reset() { setStart(undefined); setDrawing(undefined); }
  return <>
    <div className={styles.sheet} role="group" aria-label={label + " 영역 편집"}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setStart(point(e));
        setTooSmall(false);
      }}
      onPointerMove={e => { if (start && e.isPrimary) setDrawing(rect(e)); }}
      onPointerCancel={reset}
      onPointerUp={e => {
        if (!e.isPrimary || !start) return;
        const result = rect(e);
        if (result) onChange({ ...boxes, [active]: result });
        else setTooSmall(true);
        reset();
      }}>
      <PagePicture picture={picture} />
      {Object.entries(drawing ? { ...boxes, [active]: drawing } : boxes).map(([key, [x,y,w,h]]) => {
        const bounds = { left: x*100+"%", top: y*100+"%", width: w*100+"%", height: h*100+"%" };
        return <span key={key} data-current={key === active} style={bounds}><b>{key}</b></span>;
      })}
    </div>
    {tooSmall && <p role="alert">영역을 조금 더 크게 그려 주세요. 가로와 세로 모두 용지의 2% 이상이어야 합니다.</p>}
  </>;
}
