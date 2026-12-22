import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { fetchAssessmentPages } from "@/shared/api/contracts/assessmentPages";
import { isApiRecord } from "@/shared/api/response";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";

type ReportRanking = {
  rank: number;
  cohortSize: number;
  percentile: number;
  score: number;
  maxScore: number;
};

export type ReportComparison = {
  average: number;
  highest: number;
  median?: number;
  rankings?: Record<number, ReportRanking>;
  counts: number[] | null;
  accuracy: Record<number, number>;
  rates?: Record<number, number>;
};

export type ReportComparisons = Record<number, ReportComparison>;

function publishedFlag(row: unknown, field: string): boolean {
  return isApiRecord(row) && row[field] === true;
}

function validId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// The session can show a retake. The class ranking always belongs to the first attempt.
export function reportRankingForScore(
  comparison: ReportComparison | undefined,
  enrollmentId: number,
  score: number | null,
  maxScore: number | null,
): ReportRanking | undefined {
  const ranking = comparison?.rankings?.[enrollmentId];
  return ranking && ranking.score === score && ranking.maxScore === maxScore ? ranking : undefined;
}

// The insights and results endpoints can see different rosters during grading.
// Keep the server's ranks only for a complete, matching lecture cohort.
function lectureRankings(
  data: unknown, lectureId: number, cohort: number, average: number, highest: number,
): ReportComparison["rankings"] {
  if (!isApiRecord(data) || data.selected_lecture_id !== lectureId || !Array.isArray(data.results)
    || data.next !== null || data.previous !== null || data.count !== data.results.length) {
    throw new Error("현재 반의 시험 결과를 확인하지 못했습니다. 다시 조회해 주세요.");
  }
  const rankings: Record<number, ReportRanking> = {};
  const seen = new Set<number>();
  let rankedCount = 0;
  let hasHighest = false;
  for (const row of data.results) {
    if (!isApiRecord(row) || row.lecture_id !== lectureId || !validId(row.enrollment_id) || seen.has(row.enrollment_id)) {
      throw new Error("현재 반의 수강 정보를 확인하지 못했습니다. 다시 조회해 주세요.");
    }
    seen.add(row.enrollment_id);
    if (row.result_status !== "DONE") continue;
    const { rank, percentile, ranking_score: score, exam_max_score: maxScore, cohort_avg: cohortAverage } = row;
    // Server means are rounded to two decimals, top percentages to one.
    if (row.is_provisional !== false || row.cohort_size !== cohort
      || !validScore(cohortAverage) || Math.abs(cohortAverage - average) > 0.005001
      || !validScore(score) || row.exam_score !== score || score > highest
      || !validScore(maxScore) || !maxScore || score > maxScore
      || !validId(rank) || rank > cohort || (rank === 1) !== (score === highest)
      || !validScore(percentile) || percentile > 100 || Math.abs(percentile - rank / cohort * 100) > 0.050001) {
      return undefined;
    }
    rankedCount++;
    if (rank === 1) hasHighest = true;
    rankings[row.enrollment_id] = { rank, cohortSize: cohort, percentile, score, maxScore };
  }
  return rankedCount === cohort && hasHighest ? rankings : undefined;
}

function questionAccuracy(data: unknown, cohort: number): Record<number, number> {
  const rows = isApiRecord(data) ? data.results : data;
  if (!Array.isArray(rows)) throw new Error("문항별 정답률을 확인하지 못했습니다. 다시 조회해 주세요.");
  const accuracy: Record<number, number> = {};
  for (const row of rows) {
    if (!isApiRecord(row)) continue;
    const { question_id, attempts, accuracy: ratio } = row;
    if (validId(question_id) && validId(attempts) && attempts > 1 && attempts <= cohort
      && typeof ratio === "number" && ratio >= 0 && ratio <= 1) {
      accuracy[question_id] = Math.round(ratio * 10000) / 100;
    }
  }
  return accuracy;
}

// Only confirmed students with previous results appear in the server's trend list.
function enrollmentRates(trends: unknown): Record<number, number> | undefined {
  if (!Array.isArray(trends)) return undefined;
  const rates: Record<number, number> = {};
  for (const row of trends) {
    if (!isApiRecord(row)) continue;
    const { enrollment_id, current_rate } = row;
    if (validId(enrollment_id) && typeof current_rate === "number" && current_rate >= 0 && current_rate <= 100) {
      rates[enrollment_id] = current_rate;
    }
  }
  return rates;
}

export async function fetchReportComparison(
  sessionId: number,
  lectureId: number,
  examIds: number[],
): Promise<ReportComparisons> {
  const requested = new Set(examIds.filter(validId));
  if (!validId(sessionId) || !validId(lectureId) || !requested.size) return {};
  const session = readAuthTokenEnvelopeSafely();
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant) throw new Error("로그인과 학원 정보를 확인한 뒤 다시 조회해 주세요.");
  const config = {
    ...createAuthSessionBoundConfig(session.generation, undefined, tenant),
    params: { lecture_id: lectureId },
  };

  // Read the original policy flags. The staff editor defaults absent flags to true.
  const exams = await fetchAssessmentPages("/exams/", { session_id: sessionId, lecture_id: lectureId });
  const published = exams.filter((exam) => requested.has(exam.id)
    && publishedFlag(exam, "student_results_published") && publishedFlag(exam, "student_rank_published"));
  const comparisons: ReportComparisons = {};
  // Share one set of lecture statistics across all selected students.
  for (let start = 0; start < published.length; start += 3) {
    await Promise.all(published.slice(start, start + 3).map(async (exam) => {
      const base = `/results/admin/exams/${exam.id}`;
      const { data } = await api.get<unknown>(`${base}/analysis-insights/`, config);
      if (!isApiRecord(data) || typeof data.scored_count !== "number"
        || !Number.isSafeInteger(data.scored_count) || data.scored_count < 0) {
        throw new Error("시험 응시 인원을 확인하지 못했습니다. 다시 조회해 주세요.");
      }
      const cohort = data.scored_count;
      if (cohort < 2) return;
      const summary = data.score_summary;
      if (!isApiRecord(summary)) throw new Error("시험 비교 정보를 확인하지 못했습니다. 다시 조회해 주세요.");
      const { average, highest, median } = summary;
      if (!validScore(average) || !validScore(highest) || average > highest) {
        throw new Error("반 평균과 최고점을 확인하지 못했습니다. 다시 조회해 주세요.");
      }
      const bands = summary.distribution_counts;
      const counts = publishedFlag(exam, "student_cohort_size_published")
        && Array.isArray(bands) && bands.length === 5
        && bands.every((value) => Number.isSafeInteger(value) && value >= 0)
        && bands.reduce((sum, value) => sum + value, 0) === cohort ? bands : null;
      const [questions, results] = await Promise.all([
        api.get<unknown>(`${base}/questions/`, config),
        counts ? api.get<unknown>(`${base}/results/`, config) : undefined,
      ]);
      comparisons[exam.id] = {
        average,
        highest,
        median: counts && cohort >= 3 && validScore(median) && median <= highest ? median : undefined,
        rankings: results ? lectureRankings(results.data, lectureId, cohort, average, highest) : undefined,
        counts,
        rates: counts ? enrollmentRates(data.trends) : undefined,
        accuracy: questionAccuracy(questions.data, cohort),
      };
    }));
  }
  return comparisons;
}
