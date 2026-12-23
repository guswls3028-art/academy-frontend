import type { AdminExamResultRow } from "../types/results.types";

export type Comparison = "all" | "paper" | "online" | "unknown";
export const methodLabels = { all: "전체", paper: "종이 OMR", online: "온라인", unknown: "방식 미확인" };

/** The results endpoint returns the complete lecture roster. Re-rank before name or state filters. */
export function compareFirstAttempts(rows: AdminExamResultRow[], method: Comparison) {
  const members = method === "all" ? rows : rows.filter(row => (row.first_submission_method ?? "unknown") === method);
  const ranked = members.filter(row => row.rank != null && row.result_status === "DONE" &&
    !row.is_provisional && typeof row.ranking_score === "number" && Number.isFinite(row.ranking_score))
    .sort((a, b) => b.ranking_score! - a.ranking_score!);
  const count = ranked.length;
  const ranks = new Map<number, number>();
  const bins = [0, 0, 0, 0, 0];
  let withMax = 0;
  let sum = 0;
  let rank = 0;
  for (const [index, row] of ranked.entries()) {
    if (index === 0 || row.ranking_score !== ranked[index - 1].ranking_score) rank = index + 1;
    ranks.set(row.enrollment_id, rank);
    sum += row.ranking_score!;
    if (row.exam_max_score != null && row.exam_max_score > 0 && row.ranking_score! >= 0) {
      bins[Math.min(4, Math.floor(row.ranking_score! * 5 / row.exam_max_score))]++;
      withMax++;
    }
  }
  const average = count ? Number((sum / count).toFixed(2)) : null;
  const middle = Math.floor(count / 2);
  const median = count ? Number(((ranked[middle].ranking_score! + ranked[Math.floor((count - 1) / 2)].ranking_score!) / 2).toFixed(2)) : null;
  return {
    count, average, median, bins: withMax && withMax === count ? bins : null, highest: ranked[0]?.ranking_score ?? null, lowest: ranked[count - 1]?.ranking_score ?? null,
    rows: method === "all" ? rows : members.map(row => {
      const position = ranks.get(row.enrollment_id);
      return { ...row, rank: position ?? null, cohort_size: position ? count : null, cohort_avg: position ? average : null,
        percentile: position ? count === 1 ? 100 : Number((position / count * 100).toFixed(1)) : null };
    }),
  };
}
