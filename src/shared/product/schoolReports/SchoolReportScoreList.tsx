import { useState } from "react";
import type { SchoolReportDetail, SchoolReportScore } from "@/shared/api/contracts/schoolReports";
import { Badge } from "@/shared/ui/ds";
import styles from "./SchoolReports.module.css";

function Evidence({ score }: { score: SchoolReportScore }) {
  const [status, setStatus] = useState<"ready" | "busy" | "error">("ready");
  async function open() {
    const viewer = window.open("about:blank", "_blank");
    if (viewer) viewer.opener = null;
    setStatus("busy");
    try {
      const { getPresignedUrl } = await import("@/shared/api/contracts/storage");
      const { url } = await getPresignedUrl(score.evidence_r2_key, 300);
      if (!url || !viewer || viewer.closed) throw new Error();
      viewer.location.replace(url);
      setStatus("ready");
    } catch {
      viewer?.close();
      setStatus("error");
    }
  }
  return (
    <div>
      <button className={styles.link} type="button" disabled={status === "busy"}
        aria-label={score.subject + " 원본 보기"} onClick={() => void open()}>
        {status === "busy" ? "여는 중…" : status === "error" ? "다시 열기" : "원본 보기"}
      </button>
      {status === "error" && <p role="alert">새 창 허용과 연결을 확인해 주세요.</p>}
    </div>
  );
}

const details = [
  ["subject_rank", "과목 석차"], ["school_rank", "전교 석차"],
  ["achievement_level", "성취도"], ["subject_average", "과목 평균"],
  ["standard_deviation", "표준편차"], ["cohort_size", "수강자 수"],
] as const;

function Metrics({ score, other }: { score: SchoolReportScore; other?: SchoolReportScore }) {
  const items = details.filter(([key]) => other ? score[key] !== other[key] : score[key] != null);
  if (!items.length) return null;
  return <div className={styles.metrics}>{items.map(([key, label]) => (
    <span key={key}>{label} {score[key] ?? "미입력"}</span>
  ))}</div>;
}

function Rank({ score }: { score: SchoolReportScore }) {
  if (score.grade_rank == null) return <>—</>;
  return <>{score.grade_rank}등급{score.grade_scale && <small> · {score.grade_scale === "five" ? 5 : 9}등급제</small>}</>;
}

export function ScoreStatus({ score }: { score: SchoolReportScore }) {
  if (score.direct_entry) return <Badge tone="neutral">직접 입력</Badge>;
  return score.status === "verified" ? <Badge tone="success">확인 완료</Badge> : <Badge tone="warning">확인 대기</Badge>;
}

export default function SchoolReportScoreList({ report, staff = false }: {
  report: SchoolReportDetail;
  staff?: boolean;
}) {
  const mock = report.scores.some(row => row.source !== "school_exam" && row.source != null);
  const pending = new Map(report.newer_scores?.map(row => [row.verified_score_id, row]));
  return (
    <div className={styles.results}>
      <div className={styles.scroll}>
        <table className={styles.scores} aria-label="제출한 과목별 성적">
          <thead><tr><th>{mock ? "영역" : "과목"}</th><th>{mock ? "원점수" : "점수"}</th>
            {mock && <><th>표준점수</th><th>백분위</th></>}<th>등급</th><th>확인 상태</th>{staff && <th>원본</th>}
          </tr></thead>
          <tbody>{report.scores.map(row => {
            const newer = pending.get(row.id);
            return (
              <tr key={row.id}>
                <th scope="row">{row.subject}</th>
                <td className={styles.amount}>
                  <strong>{row.score}</strong><small> / {row.max_score}점</small>
                  <Metrics score={row} other={newer} />
                  {newer && (
                    <div className={styles.newValue}>
                      {newer.direct_entry ? "새 입력" : "새 제출"} <b>{newer.score}점</b>
                      {newer.max_score !== row.max_score && <> / {newer.max_score}점</>}
                      {(newer.grade_rank !== row.grade_rank || newer.grade_scale !== row.grade_scale) && <> · {newer.grade_rank == null ? "등급 미입력" : <Rank score={newer} />}</>}
                      {newer.standard_score !== row.standard_score && <> · 표준 {newer.standard_score ?? "미입력"}</>}
                      {newer.percentile !== row.percentile && <> · 백분위 {newer.percentile ?? "미입력"}</>}
                      <Metrics score={newer} other={row} />
                      {staff && newer.evidence_r2_key && <Evidence score={newer} />}
                    </div>
                  )}
                </td>
                {mock && <><td><span>표준점수 </span>{row.standard_score ?? "—"}</td><td><span>백분위 </span>{row.percentile ?? "—"}</td></>}
                <td className={styles.rank} data-empty={row.grade_rank == null}><Rank score={row} /></td>
                <td className={styles.state}>
                  <ScoreStatus score={row} />
                </td>
                {staff && <td className={styles.evidence}>{row.evidence_r2_key ? <Evidence score={row} /> : <small>—</small>}</td>}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className={styles.note}>원본 확인이 끝난 점수만 통계에 반영됩니다.</p>
    </div>
  );
}
