import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { SourceTextModule, SyntheticModule } from "node:vm";

function load(path) {
  return new SourceTextModule(stripTypeScriptTypes(readFileSync(new URL("../../src/" + path, import.meta.url), "utf8")));
}

const base = "/results/admin/exams/42/";
async function fixture() {
  const exam = { id: 42, student_results_published: true, student_rank_published: true, student_cohort_size_published: true };
  const summary = { average: 200 / 3, highest: 100, median: 100, distribution_counts: [1, 0, 0, 0, 2] };
  const insights = { scored_count: 3, score_summary: summary, trends: [{ enrollment_id: 101, current_rate: 100 }] };
  const rows = [100, 100, 0].map((score, i) => ({
    lecture_id: 7, enrollment_id: 101 + i, result_status: "DONE", is_provisional: false,
    exam_score: score, exam_max_score: 100, ranking_score: score, rank: i < 2 ? 1 : 3,
    percentile: i < 2 ? 33.3 : 100, cohort_size: 3, cohort_avg: 66.67,
  }));
  rows.push({ lecture_id: 7, enrollment_id: 104, result_status: "NOT_SUBMITTED" });
  const result = { selected_lecture_id: 7, count: 4, next: null, previous: null, results: rows };
  const responses = {
    "/exams/": [exam, { ...exam, id: 43 }],
    [base + "analysis-insights/"]: insights,
    [base + "questions/"]: [{ question_id: 11, attempts: 3, accuracy: 2 / 3 }],
    [base + "results/"]: result,
  };
  const calls = [];
  const imports = {
    "@/shared/api/axios": {
      createAuthSessionBoundConfig: (generation, _, tenant) => ({ generation, tenant }),
      default: { async get(path, { params, generation, tenant }) {
        assert.equal(params.lecture_id, 7);
        assert.equal(generation, "first");
        assert.equal(tenant, "qa-report");
        if (path === "/exams/") assert.equal(params.session_id, 8);
        calls.push(path);
        assert.ok(path in responses, path);
        return { data: responses[path] };
      } },
    },
    "@/shared/auth/tokenSession": { readAuthTokenEnvelopeSafely: () => ({ generation: "first" }) },
    "@/shared/tenant": { getTenantCodeForApiRequest: () => "qa-report" },
  };
  const module = load("app_admin/domains/scores/utils/studentScoreReportComparison.ts");
  await module.link((name) => {
    if (name === "@/shared/api/contracts/assessmentPages") return load("shared/api/contracts/assessmentPages.ts");
    if (name === "@/shared/api/response") return load("shared/api/response.ts");
    const exports = imports[name];
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    });
  });
  await module.evaluate();
  const { fetchReportComparison, reportRankingForScore } = module.namespace;
  return { exam, summary, insights, result, rows, calls, reportRankingForScore,
    read: async () => (await fetchReportComparison(8, 7, [42, 42]))[42] };
}

test("one scoped read supplies tied ranks and zero scores only for the exact printed score and maximum", async () => {
  const { read, calls, reportRankingForScore: ranking } = await fixture();
  const comparison = await read();
  assert.equal(calls.filter(path => path === base + "results/").length, 1);
  assert.equal(comparison.median, 100);
  assert.equal(comparison.accuracy[11], 66.67);
  assert.deepEqual(ranking(comparison, 102, 100, 100), { rank: 1, percentile: 33.3, cohortSize: 3, score: 100, maxScore: 100 });
  assert.equal(ranking(comparison, 103, 0, 100).rank, 3);
  assert.equal(ranking(comparison, 104, 0, 100), undefined);
  assert.equal(ranking(comparison, 103, 70, 100), undefined);
  assert.equal(ranking(comparison, 102, 100, 120), undefined);
});

test("unpublished scores or ranks, hidden counts and single-student cohorts never request rankings", async () => {
  const { exam, calls, insights, read } = await fixture();
  exam.student_results_published = false;
  assert.equal(await read(), undefined);
  exam.student_results_published = true;
  delete exam.student_rank_published;
  assert.equal(await read(), undefined);
  assert.deepEqual(calls, ["/exams/", "/exams/"]);
  exam.student_rank_published = true;
  exam.student_cohort_size_published = false;
  const comparison = await read();
  assert.equal(comparison.average, 200 / 3);
  assert.equal(comparison.counts, null);
  assert.equal(comparison.rankings, undefined);
  assert.equal(comparison.median, undefined);
  exam.student_cohort_size_published = true;
  insights.scored_count = 1;
  assert.equal(await read(), undefined);
  assert.ok(!calls.includes(base + "results/"));
});

test("a published pair can show ranks but does not expose a median", async () => {
  const { read, insights, summary, result, rows } = await fixture();
  insights.scored_count = 2;
  Object.assign(summary, { average: 100, distribution_counts: [0, 0, 0, 0, 2] });
  result.results = rows.slice(0, 2);
  result.count = 2;
  for (const row of result.results) Object.assign(row, { cohort_size: 2, cohort_avg: 100, percentile: 50 });
  const comparison = await read();
  assert.equal(comparison.median, undefined);
  assert.equal(comparison.rankings[102].rank, 1);
});

test("mixed lecture, ambiguous enrollment or incomplete responses stop the comparison for retry", async () => {
  const { read, result, rows } = await fixture();
  result.selected_lecture_id = 9;
  await assert.rejects(read, /현재 반/);
  result.selected_lecture_id = 7;
  rows[2].lecture_id = 9;
  await assert.rejects(read, /현재 반/);
  rows[2].lecture_id = 7;
  rows[2].enrollment_id = 101;
  await assert.rejects(read, /현재 반/);
  rows[2].enrollment_id = 103;
  result.next = "page-2";
  await assert.rejects(read, /현재 반/);
  result.next = null;
  assert.equal((await read()).rankings[103].rank, 3);
});

test("inconsistent or pending rankings stay out of otherwise valid class statistics", async () => {
  const { read, rows, summary } = await fixture();
  const first = rows[0];
  for (const change of [
    { result_status: "PARTIAL" }, { is_provisional: true }, { exam_score: 70 }, { exam_max_score: 80 },
    { cohort_avg: 69 }, { cohort_size: 4 }, { rank: 0 }, { percentile: 20 },
  ]) {
    rows[0] = { ...first, ...change };
    assert.equal((await read()).rankings, undefined);
  }
  rows[0] = first;
  summary.median = 101;
  assert.equal((await read()).median, undefined);
  summary.distribution_counts = [2, 0, 0, 0, 2];
  assert.equal((await read()).rankings, undefined);
});
