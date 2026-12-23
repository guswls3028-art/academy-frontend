import { useEffect, useRef, useState } from "react";
import { ScanText } from "lucide-react";
import type { ScoreProposal } from "./scoreProposals";
import styles from "./EvidenceReader.module.css";

type Props = {
  file: File;
  disabled: boolean;
  onApply: (proposal: ScoreProposal, scale: "" | "five" | "nine") => string;
};

export default function EvidenceReader({ file, disabled, onApply }: Props) {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const image = useRef<HTMLImageElement>(null);
  const request = useRef<AbortController | null>(null);
  const [page, setPage] = useState("1");
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [proposal, setProposal] = useState<ScoreProposal>();
  const [scale, setScale] = useState<"" | "five" | "nine">("");
  useEffect(() => {
    const preview = image.current;
    const url = preview ? URL.createObjectURL(file) : "";
    if (preview) preview.src = url;
    return () => {
      request.current?.abort();
      request.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  async function read() {
    if (running || request.current || disabled) return;
    if (!/^[1-9]\d{0,3}$/.test(page)) { setMessage("읽을 페이지 번호를 확인해 주세요."); return; }
    setRunning(true);
    setMessage("");
    setScale("");
    setProposal(undefined);
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => {
      if (request.current !== controller) return;
      controller.abort();
      request.current = null;
      setRunning(false);
      setMessage("읽는 시간이 길어졌어요. 다시 시도하거나 아래에 직접 입력하세요.");
    }, 45000);
    try {
      const { readScorePhoto } = await import("./readScorePhoto");
      if (controller.signal.aborted) return;
      const values = await readScorePhoto(file, Number(page), controller.signal);
      if (controller.signal.aborted) return;
      if (values.subjects.length || values.schoolRank) setProposal(values);
      else setMessage("읽을 수 있는 점수나 석차를 찾지 못했어요. 더 선명한 사진을 선택하거나 직접 입력하세요.");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof RangeError && pdf
        ? "PDF 페이지 번호를 확인해 주세요."
        : "원본을 읽지 못했어요. 파일은 그대로 두고 아래에 직접 입력하거나 다시 시도하세요.");
    } finally {
      window.clearTimeout(timeout);
      controller.abort();
      if (request.current === controller) {
        request.current = null;
        setRunning(false);
      }
    }
  }

  return <div className={styles.reader}>
    {!pdf && <img ref={image} alt="선택한 성적표 미리보기" className={styles.preview}
      onError={event => { event.currentTarget.hidden = true; }} />}
    <div className={styles.controls}>
      {pdf && <label>읽을 페이지
        <input className="stu-input" inputMode="numeric" maxLength={4} disabled={running || disabled} value={page}
          onChange={event => { setPage(event.target.value); setProposal(undefined); setMessage(""); }} />
      </label>}
      {running
        ? <button type="button" className="stu-btn stu-btn--secondary" onClick={() => {
          request.current?.abort(); request.current = null; setRunning(false);
          setMessage("읽기를 중단했어요. 아래에 직접 입력할 수 있어요.");
        }}>읽기 취소</button>
        : <button type="button" className="stu-btn stu-btn--secondary" disabled={disabled} onClick={() => void read()}>
          <ScanText size={18} aria-hidden />{pdf ? "PDF에서 읽기" : "사진에서 읽기"} · OCR
        </button>}
    </div>
    <small>이 기기에서만 읽어요. 처음에는 인식 파일을 내려받습니다. 원본은 보내기를 눌러야 제출됩니다.</small>
    {running && <div className={styles.activity} role="status">과목과 점수, 석차를 읽는 중…</div>}
    {message && <p role="status">{message}</p>}
    {proposal && <section className={styles.proposal} aria-label="인식한 내용 확인">
      <strong>원본과 비교해 주세요</strong>
      {proposal.schoolRank && <div>전교 석차 {proposal.schoolRank}등</div>}
      {proposal.subjects.map(row => <div className={styles.line} key={row.subject}>
        <strong>{row.subject}</strong>
        <span>{row.score}{row.maxScore && " / " + row.maxScore}점</span>
        {row.gradeRank && <span>{row.gradeRank}등급</span>}
        {row.subjectRank && <span>과목 {row.subjectRank}등</span>}
      </div>)}
      {proposal.subjects.some(row => row.gradeRank) && <label>원본의 등급 체계
        <select className="stu-input" disabled={disabled} value={scale} onChange={event => setScale(event.target.value as typeof scale)}>
          <option value="">등급 제외</option>
          {!proposal.subjects.some(row => Number(row.gradeRank) > 5) && <option value="five">5등급제</option>}
          <option value="nine">9등급제</option>
        </select>
      </label>}
      <small>직접 적은 값은 유지됩니다. 빠진 과목이나 잘못 읽힌 값은 아래에서 고치세요.</small>
      <button type="button" className="stu-btn stu-btn--primary" disabled={disabled} onClick={() => {
        setMessage(onApply(proposal, scale)); setProposal(undefined);
      }}>입력란에 반영</button>
    </section>}
  </div>;
}
