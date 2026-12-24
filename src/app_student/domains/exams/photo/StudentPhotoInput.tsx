import { useEffect, useRef, useState } from "react";
import { fetchPhotoQuestions, type StudentExamQuestion } from "../api/exams.api";
import type { Reading } from "./readSheet";
import styles from "./StudentPhotoInput.module.css";
import { useJeongseongwonProgram } from "@/shared/program";

async function photoPixels(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.round(image.naturalWidth * scale);
    const height = canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas not available");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const bytes = ctx.getImageData(0, 0, width, height).data;
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (bytes[4 * i] + 2 * bytes[4 * i + 1] + bytes[4 * i + 2]) >> 2;
    canvas.width = canvas.height = 0;
    return { width, height, pixels };
  } catch {
    throw new Error("사진을 열 수 없습니다. JPG 또는 PNG 원본 사진을 다시 고르거나 직접 입력해 주세요.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Props = {
  examId: number;
  questions: StudentExamQuestion[];
  answers: Record<number, string>;
  onApply: (readings: Reading[]) => void;
  disabled: boolean;
};

export default function StudentPhotoInput({ examId, questions, answers, onApply, disabled }: Props) {
  const jsw = useJeongseongwonProgram();
  const [readings, setReadings] = useState<Reading[]>([]);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  const choices = questions.filter(q => q.question_kind === "choice");
  if (choices.length === 0 || choices.length > 60) return null;
  const inspect = async (file: File) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setReadings([]);
    setSkipped(new Set());
    setError("");
    setNotice("");
    try {
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type) || !file.size || file.size > 12 * 1024 * 1024) {
        throw new Error("12MB 이하의 JPG, PNG 또는 WebP 사진을 골라 주세요.");
      }
      const [layout, { readSheet }] = await Promise.all([
        fetchPhotoQuestions(examId, controller.signal).catch(() => {
          throw new Error("응시 권한과 양식을 확인할 수 없습니다. 시험 정보를 다시 확인해 주세요.");
        }),
        import("./readSheet"),
      ]);
      if (controller.signal.aborted) return;
      const rows = choices.map(q => {
        const row = layout.find(item => item.id === q.id && item.number === q.number && item.question_kind === "choice");
        if (row?.photo_choices?.length !== 5) throw new Error("이 시험의 사진 양식을 확인하지 못했습니다. 답을 직접 입력해 주세요.");
        return { id: q.id, number: q.number, photo_choices: row.photo_choices };
      });
      if (layout.length !== questions.length) throw new Error("문항 구성이 바뀌었습니다. 시험을 다시 열어 주세요.");
      const scan = await photoPixels(file);
      if (!controller.signal.aborted) setReadings(readSheet(scan, rows));
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "사진을 읽지 못했습니다. 직접 입력해 주세요.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const ready = readings.filter(row => row.answer && !answers[row.id]?.trim() && !skipped.has(row.id));
  const needsReview = readings.filter(row => row.reason && !answers[row.id]?.trim());
  return (
    <details className={styles.panel}>
      <summary>OMR 사진으로 답 입력 <span>Beta</span></summary>
      <div className={styles.body}>
        <p>{jsw ? "기본 A4 가로 답안지" : "학원플러스 A4 가로"} 한 장의 객관식만 읽습니다. 네 모서리의 검은 표시를 모두 담고 종이를 평평하게 놓아 주세요.</p>
        {jsw && <p>정성원 모의고사 전용 30문항 답안지는 여기서 읽을 수 없어요. 아래에서 답을 직접 선택해 주세요.</p>}
        <p className="stu-muted">사진은 이 기기에서만 처리합니다. 식별번호와 교사 채점란은 읽지 않습니다. 취소선과 연한 표시는 잘못 읽힐 수 있어요.</p>
        <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp"
          aria-label="OMR 답안지 사진" disabled={disabled || busy}
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void inspect(file);
          }} />
        <button type="button" className="stu-btn" disabled={disabled || busy} onClick={() => input.current?.click()}>
          {busy ? "사진 확인 중…" : readings.length || error ? "사진 다시 선택" : "답안지 촬영 또는 사진 선택"}
        </button>
        {error && <p role="alert">{error} 아래에서 직접 답을 입력할 수 있습니다.</p>}
        {notice && <p role="status">{notice}</p>}
        {readings.length > 0 && <>
          <strong role="status">반영 가능 {ready.length}개 · 직접 확인 {needsReview.length}개</strong>
          <p>원본과 대조하고 틀린 제안은 선택을 해제하세요. 이미 입력한 답은 유지합니다.</p>
          <ul className={styles.rows} aria-label="사진에서 읽은 답">
            {readings.map(row => (
              <li key={row.id}>
                {answers[row.id]?.trim() ? <span>{row.number}번 · 입력 유지</span> :
                  row.reason ? <span className={styles.warning}>{row.number}번 · {row.reason}</span> :
                    <label>
                      <input type="checkbox" disabled={disabled} checked={!skipped.has(row.id)}
                        onChange={event => {
                          const next = new Set(skipped);
                          if (event.target.checked) next.delete(row.id); else next.add(row.id);
                          setSkipped(next);
                        }} />
                      {row.number}번 → {row.answer}
                    </label>}
              </li>
            ))}
          </ul>
          <button type="button" className="stu-btn stu-btn--primary" disabled={disabled || !ready.length} onClick={() => {
            onApply(ready);
            setNotice(`${ready.length}개 답을 반영했습니다. 아래 답안을 확인하고 제출해 주세요.`);
            setReadings([]);
          }}>확인한 답 {ready.length}개 반영</button>
          <button type="button" className="stu-btn" onClick={() => setReadings([])}>제안 지우고 직접 입력</button>
        </>}
      </div>
    </details>
  );
}
