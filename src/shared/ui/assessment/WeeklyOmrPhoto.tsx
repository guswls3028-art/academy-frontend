import { useState } from "react";
import { extractApiError } from "@/shared/utils/extractApiError";
import styles from "./WeeklyOmr.module.css";

export default function WeeklyOmrPhoto({ load }: { load: () => Promise<string> }) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function preview() {
    setLoading(true);
    setError("");
    try { setUrl(await load()); }
    catch (e) { setError(extractApiError(e, "사진을 불러오지 못했습니다. 다시 열어 주세요.")); }
    finally { setLoading(false); }
  }
  return <div>
    <button type="button" className="stu-btn stu-btn--secondary ds-button" disabled={loading} onClick={() => void preview()}>
      {loading ? "사진 불러오는 중…" : "제출한 OMR 사진 보기"}
    </button>
    {url && <a href={url} target="_blank" rel="noopener noreferrer">원본 열기<img className={styles.photo} src={url} alt="제출한 OMR 답안지" /></a>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </div>;
}
