import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { fetchAssessmentPages } from "@/shared/api/contracts/assessmentPages";
import { isApiRecord } from "@/shared/api/response";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";

export type ReportComparison = {
  average: number;
  highest: number;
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
      const { average, highest } = summary;
      if (typeof average !== "number" || !Number.isFinite(average)
        || typeof highest !== "number" || !Number.isFinite(highest)) {
        throw new Error("반 평균과 최고점을 확인하지 못했습니다. 다시 조회해 주세요.");
      }
      const bands = summary.distribution_counts;
      const counts = publishedFlag(exam, "student_cohort_size_published")
        && Array.isArray(bands) && bands.length === 5
        && bands.every((value) => Number.isSafeInteger(value) && value >= 0)
        && bands.reduce((sum, value) => sum + value, 0) === cohort ? bands : null;
      const questions = await api.get<unknown>(`${base}/questions/`, config);
      comparisons[exam.id] = {
        average,
        highest,
        counts,
        rates: counts ? enrollmentRates(data.trends) : undefined,
        accuracy: questionAccuracy(questions.data, cohort),
      };
    }));
  }
  return comparisons;
}
