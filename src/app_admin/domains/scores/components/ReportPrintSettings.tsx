import { QRCode } from "antd";
import { useRef, useState } from "react";
import { Button } from "@/shared/ui/ds";
import type { ReportPrintLayout } from "../utils/studentScoreReportGenerator";
import styles from "./ReportPrintSettings.module.css";

function gradeLink() {
  // The authenticated grade page selects the viewer. Never encode a student,
  // report id, score, access token or return URL from the current page.
  return new URL("/student/grades", window.location.origin).href;
}

export default function ReportPrintSettings({ value, onChange, disabled }: {
  value: ReportPrintLayout;
  onChange: (layout: ReportPrintLayout) => void;
  disabled: boolean;
}) {
  const qr = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  function toggleCode(enabled: boolean) {
    setError(false);
    if (!enabled) {
      onChange({ ...value, qr: undefined });
      return;
    }
    try {
      const canvas = qr.current?.querySelector("canvas");
      if (!canvas?.width || !canvas.height) throw new Error();
      const png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;base64,")) throw new Error();
      onChange({ ...value, qr: png });
    } catch { setError(true); }
  }
  return <details className={styles.panel}>
    <summary>인쇄 배치와 성적 확인 QR{value.qr ? " · QR 포함" : ""}</summary>
    <div ref={qr} hidden aria-hidden="true">
      <QRCode type="canvas" value={gradeLink()} size={300} bordered={false} marginSize={4} level="M"
        color="#000000" bgColor="#ffffff" />
    </div>
    <fieldset disabled={disabled} className={styles.options}>
      <legend>선택한 성적표에 공통으로 적용</legend>
      <label><input type="checkbox" checked={!value.hideTrend}
        onChange={e => onChange({ ...value, hideTrend: !e.target.checked })} />최근 학습 흐름</label>
      <label>총평 위치
        <select value={value.commentBelow ? "bottom" : "top"}
          onChange={e => onChange({ ...value, commentBelow: e.target.value === "bottom" })}>
          <option value="top">이름 아래</option><option value="bottom">첫 쪽 하단</option>
        </select>
      </label>
      <label><input type="checkbox" checked={!!value.qr} onChange={e => toggleCode(e.target.checked)} />성적 확인 QR</label>
      {value.qr && <>
        <label>QR 위치
          <select value={value.left ? "left" : "right"} onChange={e => onChange({ ...value, left: e.target.value === "left" })}>
            <option value="right">오른쪽 위</option><option value="left">왼쪽 위</option>
          </select>
        </label>
        <label>QR 크기
          <select value={value.large ? "large" : "normal"} onChange={e => onChange({ ...value, large: e.target.value === "large" })}>
            <option value="normal">20 mm</option><option value="large">25 mm</option>
          </select>
        </label>
      </>}
      <Button type="button" size="sm" disabled={disabled} onClick={() => { setError(false); onChange({}); }}>배치 초기화</Button>
    </fieldset>
    {error && <p role="alert">QR을 만들지 못했습니다. 성적 확인 QR을 다시 선택해 주세요.</p>}
    <p>이번 출력에만 적용합니다. QR은 학원 성적 화면을 엽니다. 로그인한 학생이나 보호자가 선택한 자녀의 공개 성적만 보입니다.</p>
  </details>;
}
