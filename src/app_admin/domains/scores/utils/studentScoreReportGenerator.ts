import { reportRankingForScore, type ReportComparisons } from "./studentScoreReportComparison";
import { REPORT_STYLE } from "./studentScoreReportStyle";
import { escapeHtml, formatNumber, formatPercent } from "./reportFormat";
import type { ReportUnits } from "./reportUnits";
import { EXTRA_UNITS_PER_PAGE, renderUnitAnalysis, summarizeUnits, UNITS_PER_CHART } from "./reportUnitAnalysis";
import type {
  AssessmentTotal,
  ScoreBlock,
  SessionScoreMeta,
  SessionScoreRow,
} from "@/shared/api/contracts/sessionScores";
import { isSubjectivePendingScoreBlock } from "@/shared/scoring/subjectivePending";
import type {
  StudentExamGrade,
  StudentExamTrendPoint,
  StudentGradesResponse,
} from "@/shared/api/contracts/studentGrades";
import { deriveAchievement, deriveFinalPass, type AchievementInput } from "@/shared/scoring/achievement";
import {
  filterStudentScoreTrend,
  summarizeStudentScoreTrend,
  type StudentScoreTrendDisplayPoint,
} from "@/shared/scoring/studentScoreTrend";
import { downloadBlob } from "@/shared/utils/safeDownload";
import { getScoreBlockOmrReviewStatus, isHomeworkReviewComplete, outstandingHomeworkSubmission } from "./sessionScoreRowVerdict";
import {
  resolveStudentScoreReportTheme,
  type StudentScoreReportTheme,
} from "./studentScoreReportTheme";

export type StudentScoreReportMode = "summary" | "detailed";

export type ReportPrintLayout = {
  hideTrend?: boolean; commentBelow?: boolean; qr?: string; left?: boolean; large?: boolean;
};

export type StudentScoreReportParams = {
  printLayout?: ReportPrintLayout;
  row: SessionScoreRow;
  meta: SessionScoreMeta;
  grades?: StudentGradesResponse | null;
  sessionTitle: string;
  lectureTitle: string;
  attendanceStatus?: string | null;
  date?: string;
  tenantName?: string;
  tenantCode?: string;
  tenantLogoUrl?: string;
  primaryColor?: string;
  mode?: StudentScoreReportMode;
  teacherComment?: string;
  units?: ReportUnits;
  comparisons?: ReportComparisons;
};

const ATTENDANCE_LABEL: Record<string, string> = {
  PRESENT: "출석",
  ONLINE: "영상",
  LATE: "지각",
  ABSENT: "결석",
  EARLY_LEAVE: "조퇴",
  SUPPLEMENT: "보강",
  RUNAWAY: "출튀",
  MATERIAL: "자료",
  INACTIVE: "부재",
  SECESSION: "퇴원",
};

function resolveDate(date?: string): string {
  return date || new Date().toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function scorePercent(score: number | null | undefined, maxScore: number | null | undefined): number | null {
  if (score == null || maxScore == null || maxScore <= 0) return null;
  return Math.round((score / maxScore) * 1000) / 10;
}

function isReportExamPending(block: ScoreBlock | null | undefined): boolean {
  return isSubjectivePendingScoreBlock(block) || block?.is_provisional === true
    || Boolean(block?.grading_pending_reason) || getScoreBlockOmrReviewStatus(block) === "review"
    || block?.lock_reason === "GRADING" || block?.meta?.manual_review_required === true;
}

function examStatus(input: AchievementInput, score: number | null, fallback: string) {
  const achievement = deriveAchievement(input);
  if (achievement === "REMEDIATED") return { text: "보강통과", className: "status--pass" };
  if (achievement === "NOT_SUBMITTED" || input.meta_status === "NOT_SUBMITTED") {
    return { text: "미응시", className: "status--missing" };
  }
  if (score == null) return { text: "미입력", className: "status--missing" };
  const finalPass = deriveFinalPass(input);
  if (finalPass === true) return { text: "통과", className: "status--pass" };
  if (finalPass === false) return { text: "보완필요", className: "status--warn" };
  return { text: fallback, className: "" };
}

function resultLabel(block: ScoreBlock, kind: "exam" | "homework" = "exam") {
  if (kind === "homework" && block.score == null) {
    if (isHomeworkReviewComplete(block)) return { text: "검사 완료", className: "status--pass" };
    if (block.meta?.status === "VIDEO_MAKEUP") return { text: "검사 대기", className: "status--warn" };
    const submission = outstandingHomeworkSubmission(block);
    if (submission === "awaiting_review") return { text: "검수 대기", className: "status--warn" };
    const text = submission === "needs_submission" ? "제출 필요" : block.meta?.status === "NOT_SUBMITTED" ? "미제출" : "미입력";
    return { text, className: "status--missing" };
  }
  if (kind === "exam" && isReportExamPending(block)) {
    const reason = block.grading_pending_reason;
    const text = reason === "manual_review_required" || block.meta?.manual_review_required || getScoreBlockOmrReviewStatus(block)
      ? "검토 필요" : reason === "objective_pending" ? "OMR 매칭 대기"
        : reason === "subjective_pending" || isSubjectivePendingScoreBlock(block) ? "서술형 입력 필요" : "채점 확인 중";
    return { text, className: "status--warn" };
  }
  return examStatus({ ...block, meta_status: block.meta?.status }, block.score, "입력됨");
}

function buildTotalFact(label: string, total: AssessmentTotal | undefined): string {
  if (!total) return "";
  const value = total.selected_count === 0
    ? "합산 없음"
    : `${formatNumber(total.score, total.score != null && !Number.isInteger(total.score) ? 2 : 0)} / ${formatNumber(total.max_score, Number.isInteger(total.max_score) ? 0 : 2)}`;
  const pending = total.selected_count > 0 && !total.complete
    ? `<small>집계 중 · ${total.scored_count}/${total.selected_count}개 입력</small>` : "";
  return `<div class="session-fact session-fact--total"><span>${label}</span><strong>${value}${pending}</strong></div>`;
}

function scopeGrades({ grades, meta, row }: StudentScoreReportParams) {
  const lectureId = meta.lecture_id;
  if (!grades || lectureId == null) return { exams: [], trend: [] };
  // A staff history response may still contain a provisional raw score and trend point.
  const pending = new Set(row.exams.filter(({ block }) => isReportExamPending(block)).map(({ exam_id }) => exam_id));
  const exams = grades.exams
    .filter((item) => item.lecture_id === lectureId && item.enrollment_id === row.enrollment_id)
    .map((item) => {
      if (!pending.has(item.exam_id) && !item.is_provisional && !isSubjectivePendingScoreBlock(item)) return item;
      pending.add(item.exam_id);
      return { ...item, is_provisional: true, total_score: null };
    });
  const trend = filterStudentScoreTrend(grades.exam_trend.filter((point) =>
    point.enrollment_id === row.enrollment_id && !pending.has(point.exam_id)), lectureId);
  return { exams, trend };
}

function buildTrendSvg(points: StudentScoreTrendDisplayPoint[], theme: StudentScoreReportTheme): string {

  const width = 560;
  const height = 176;
  const left = 44;
  const right = 10;
  const top = 34;
  const bottom = 52;
  const chartW = width - left - right;
  const chartH = height - top - bottom;
  const edgePadding = 42;
  const x = (index: number) => left + (points.length === 1
    ? chartW / 2
    : edgePadding + (index / (points.length - 1)) * (chartW - 2 * edgePadding));
  const y = (value: number) => top + ((100 - Math.max(0, Math.min(100, value))) / 100) * chartH;
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(point.score_pct)}`).join(" ");
  const guides = [100, 75, 50, 25, 0].map((value) => `
    <line x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}" stroke="#dbe3ed" stroke-width="1" />
    <text x="${left - 8}" y="${y(value)}" dominant-baseline="central" text-anchor="end">${value}</text>
  `).join("");
  const pointDescriptions = points.map((point) => [
    point.round_label,
    point.session_title,
    point.title,
    point.session_date,
    `${formatNumber(point.score_pct, Number.isInteger(point.score_pct) ? 0 : 1)}점`,
  ].filter(Boolean).join(" · "));
  const pointsMarkup = points.map((point, index) => {
    const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(point.session_date ?? "");
    return `
      <g class="trend-point">
        <title>${escapeHtml(pointDescriptions[index])}</title>
        <circle cx="${x(index)}" cy="${y(point.score_pct)}" r="4" fill="${theme.accent}" stroke="${theme.primary}" stroke-width="3" />
        <text class="trend-score" x="${x(index)}" y="${y(point.score_pct) - 10}" text-anchor="middle">${formatNumber(point.score_pct, Number.isInteger(point.score_pct) ? 0 : 1)}</text>
        <text class="trend-round" x="${x(index)}" y="${y(0) + 22}" text-anchor="middle">${escapeHtml(point.round_label)}</text>
        ${date ? `<text class="trend-date" x="${x(index)}" y="${y(0) + 43}" text-anchor="middle">${date[1]}.${date[2]}</text>` : ""}
      </g>
    `;
  }).join("");

  return `
    <svg class="trend-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="최근 시험 점수 변화" aria-describedby="trend-description">
      <desc id="trend-description">${escapeHtml(pointDescriptions.join(". "))}</desc>
      ${guides}
      <path d="${path}" fill="none" stroke="${theme.primary}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      ${pointsMarkup}
    </svg>
    <div class="trend-note">가로축은 시험 순서와 수업일입니다.</div>
  `;
}

function buildCurrentAssessments(row: SessionScoreRow, meta: SessionScoreMeta) {
  const exams = new Map(row.exams.map((entry) => [entry.exam_id, entry]));
  const homeworks = new Map(row.homeworks.map((entry) => [entry.homework_id, entry]));
  const examRows = meta.exams.flatMap((exam) => {
    const entry = exams.get(exam.exam_id);
    if (!entry) return [];
    const scorePending = isReportExamPending(entry.block);
    const score = scorePending ? null : entry.block.score;
    const maxScore = exam.max_score ?? entry.block.max_score;
    const result = resultLabel(entry.block);
    const scoreParts = [
      "시험",
      exam.pass_score > 0 ? `통과 기준 ${formatNumber(exam.pass_score)}점` : null,
      !scorePending && entry.block.objective_score != null ? `객관 ${formatNumber(entry.block.objective_score)}점` : null,
      !scorePending && entry.block.subjective_score != null ? `주관 ${formatNumber(entry.block.subjective_score)}점` : null,
    ].filter(Boolean).join(" · ");
    return { units: 1 + Math.floor(exam.title.length / 25), html: `
      <div class="assessment-row">
        <div class="assessment-title"><strong>${escapeHtml(exam.title)}</strong><span>${scoreParts}</span></div>
        <div class="assessment-score">${formatNumber(score)} <small>/ ${formatNumber(maxScore)}</small></div>
        <span class="status ${result.className}">${result.text}</span>
      </div>
    ` };
  });
  const homeworkRows = meta.homeworks.flatMap((homework) => {
    const entry = homeworks.get(homework.homework_id);
    if (!entry) return [];
    const score = entry.block.score;
    const maxScore = homework.max_score ?? entry.block.max_score;
    const result = resultLabel(entry.block, "homework");
    const completion = homework.grading_mode === "COMPLETION";
    const completionText = score == null ? (result.text === "미입력" || result.text === "미제출" ? result.text : "-")
      : entry.block.passed === true ? "통과 (O)"
        : entry.block.passed === false ? "미통과 (X)" : "판정 대기";
    const scoreMarkup = completion ? completionText
      : `${formatNumber(score)} <small>/ ${formatNumber(maxScore)}</small>`;
    return { units: 1 + Math.floor((homework.title.length + (homework.unit?.length ?? 0)) / 25), html: `
      <div class="assessment-row">
        <div class="assessment-title"><strong>${escapeHtml(homework.title)}</strong><span>${completion ? "합불형 과제" : "점수형 과제"}${homework.unit ? ` · ${escapeHtml(homework.unit)}` : ""}</span></div>
        <div class="assessment-score">${scoreMarkup}</div>
        <span class="status ${result.className}">${result.text}</span>
      </div>
    ` };
  });
  // Reserve extra space for wrapped Korean titles. The one-page summary and
  // the detailed copy always use the same first page and assignment order.
  const pages: string[][] = [[]];
  let remaining = 6;
  for (const { html, units } of [...examRows, ...homeworkRows]) {
    if (units > remaining && pages[pages.length - 1].length) {
      pages.push([]);
      remaining = 16;
    }
    pages[pages.length - 1].push(html);
    remaining -= units;
  }
  return { pages, count: examRows.length + homeworkRows.length, remaining };
}

function assessmentList(rows: string[], featureScore = false) {
  return `<div class="assessment-list${featureScore ? " single-assessment" : ""}">
    <div class="assessment-table-head"><span>현재 평가</span><span>점수</span><span>판정</span></div>
    ${rows.join("") || '<div class="assessment-row"><div class="assessment-title"><strong>등록된 평가가 없습니다.</strong></div></div>'}
  </div>`;
}

function selectHistoryRows(exams: StudentExamGrade[]): StudentExamGrade[] {
  return [...exams]
    .sort((a, b) => {
      const left = a.recorded_at || a.submitted_at || a.session_date || "";
      const right = b.recorded_at || b.submitted_at || b.session_date || "";
      return right.localeCompare(left);
    })
    .slice(0, 9);
}

function buildHistoryRows(rows: StudentExamGrade[]): string {
  if (rows.length === 0) {
    return `<tr><td class="empty-cell" colspan="5">누적 시험 기록이 없습니다.</td></tr>`;
  }
  return rows.map((exam) => {
    const pending = exam.is_provisional || exam.grading_status === "subjective_pending";
    const pct = pending ? null : scorePercent(exam.total_score, exam.max_score);
    const status = pending ? { text: "채점 중", className: "" }
      : examStatus(exam, exam.total_score, "판정 대기");
    const result = status.text;
    const resultClass = status.className === "status--pass" ? "history-result--pass"
      : status.className === "status--warn" ? "history-result--warn" : "";
    return `
      <tr>
        <td data-label="차시">${escapeHtml(exam.session_title || "-")}</td>
        <td data-label="시험"><strong>${escapeHtml(exam.title)}</strong></td>
        <td class="num" data-label="점수">${pending || exam.total_score == null ? "-" : formatNumber(exam.total_score)} / ${formatNumber(exam.max_score)}</td>
        <td class="num" data-label="환산">${formatPercent(pct)}</td>
        <td class="history-result ${resultClass}" data-label="판정">${result}</td>
      </tr>
    `;
  }).join("");
}

const ITEMS_PER_PAGE = 32;

function reportItems(exam: SessionScoreRow["exams"][number], meta: SessionScoreMeta, units?: ReportUnits) {
  const questions = new Map(meta.exams.find((entry) => entry.exam_id === exam.exam_id)
    ?.questions?.map((q) => [q.question_id, q]));
  return (exam.items ?? []).map((item) => {
    const question = questions.get(item.question_id);
    const kind = item.question_kind ?? question?.kind;
    const valid = Number.isFinite(item.score) && Number.isFinite(item.max_score) && item.max_score > 0
      && item.score >= 0 && item.score <= item.max_score;
    const result = !valid ? "확인 필요" : item.score >= item.max_score ? "만점" : item.score > 0 ? "부분득점" : "0점";
    return {
      ...item,
      number: item.question_number ?? question?.number,
      unit: question && (item.question_number == null || question.number === item.question_number)
        ? units?.[exam.exam_id]?.[item.question_id] : undefined,
      kindLabel: kind === "essay" ? "주관식" : kind === "choice" ? "객관식" : "유형 미확인",
      result,
      valid,
    };
  }).sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

type ReportItem = ReturnType<typeof reportItems>[number];

function buildItemSummary(items: ReportItem[]): string {
  const scored = items.filter((item) => item.valid);
  if (!scored.length) return "";
  const review = scored.filter((item) => item.result !== "만점");
  const numbers = review.flatMap((item) => item.number == null || !Number.isInteger(item.number) ? [] : [item.number]);
  const groups = Array.from(new Set(scored.map((item) => item.kindLabel)));
  const map = items.length <= 20 && items.every(item => item.number != null && Number.isSafeInteger(item.number) && item.number < 100)
    ? `<div class="score-map" aria-label="문항별 득점 표시">${items.map(item => {
      const key = !item.valid ? "unknown" : item.score === item.max_score ? "full" : item.score ? "partial" : "zero";
      return `<span class="mark-${key}" aria-label="${item.number}번 ${item.result}">${item.number}<b>${{ unknown: "–", full: "○", partial: "△", zero: "×" }[key]}</b></span>`;
    }).join("")}</div>` : "";
  return `<div class="item-summary">
    <h3>유형별 득점 <span>${map ? "○ 만점 · △ 부분득점 · × 0점" : "기록된 문항 기준"}</span></h3>
    ${groups.map((label) => {
      const group = scored.filter((item) => item.kindLabel === label);
      const score = group.reduce((sum, item) => sum + item.score, 0);
      const max = group.reduce((sum, item) => sum + item.max_score, 0);
      const pct = scorePercent(score, max) ?? 0;
      return `<div class="kind-row"><span>${label}</span>
        <div class="meter"><div style="width:${Math.min(100, Math.max(0, pct))}%"></div></div>
        <span>${formatNumber(score)} / ${formatNumber(max)}</span><strong>${formatPercent(pct)}</strong></div>`;
    }).join("")}
    <div class="review-note">${review.length
      ? `<strong>다시 볼 문항 ${review.length}개</strong> ${numbers.slice(0, 8).map((n) => `${n}번`).join(", ")}${numbers.length > 8 ? " 외 " + (numbers.length - 8) + "개" : ""}`
      : "기록된 문항에서 모두 만점을 받았습니다."}</div>
    ${map}
  </div>`;
}

function buildComparison({ comparison, score, pct, max, enrollmentId }: ExamSection): string {
  if (!comparison || pct == null) return "";
  const { average, highest, median, counts, rates } = comparison;
  const ranking = reportRankingForScore(comparison, enrollmentId, score, max);
  const delta = Math.round((score - average) * 100) / 100;
  const largest = Math.max(1, ...(counts ?? []));
  const band = ranking || rates?.[enrollmentId] === Math.round(pct * 10) / 10
    ? Math.max(0, Math.min(4, Math.ceil(pct / 20) - 1)) : -1;
  return `<div class="comparison">
    <h3>반 성적 비교 <span>${counts ? `응시 ${counts.reduce((n, count) => n + count, 0)}명` : "원점수 기준"}</span></h3>
    <div class="compare-values"><span>내 점수 <strong>${formatNumber(score)}점</strong></span>
      <span>평균 <strong>${formatNumber(average)}점</strong></span>
      ${median != null ? `<span>중앙값 <strong>${formatNumber(median)}점</strong></span>` : ""}
      <span>최고 <strong>${formatNumber(highest)}점</strong></span></div>
    <div class="compare-line">
      ${ranking ? `<strong class="rank-position">${ranking.rank}등 / ${ranking.cohortSize}명 · 상위 ${formatPercent(ranking.percentile)}</strong>` : ""}
      <span>평균 대비 ${delta > 0 ? "+" : ""}${formatNumber(delta)}점</span>
    </div>
    ${counts ? `<div class="score-bands">${counts.map((count, i) =>
      `<div class="band${i === band ? " band--mine" : ""}">
        <b>${i === band ? "나 · " : ""}${count}명</b><div style="height:${count / largest * 34}px"></div>
        <span>${i === 0 ? "0" : `>${i * 20}`}–${(i + 1) * 20}%</span></div>`).join("")}</div>` : ""}
  </div>`;
}

function buildItemTable(items: ReportItem[], accuracy: Record<number, number>, showAccuracy: boolean, groups: ExamSection["groups"]) {
  const hasUnits = groups.length > 0;
  return `<table class="item-table${hasUnits ? " with-units" : ""}">
    <thead><tr><th>문항</th><th>${hasUnits ? "단원" : "유형"}</th><th class="num">득점</th><th>결과</th>${showAccuracy ? "<th>반 정답률</th>" : ""}</tr></thead>
    <tbody>${items.map((item) => {
      const rate = accuracy[item.question_id];
      const review = item.valid && item.result !== "만점";
      const unit = groups.find(group => group.name === item.unit);
      const unitName = unit ? unit.name.length > 7 ? `단원 ${unit.index}` : escapeHtml(unit.name) : "미배정";
      const marker = !item.valid ? "–" : !review ? "○" : item.score > 0 ? "△" : "×";
      return `<tr${review ? ' class="needs-review"' : ""}>
        <td>${item.number != null ? `${escapeHtml(item.number)}번` : "번호 미확인"}${hasUnits ? `<small>${item.kindLabel}</small>` : ""}</td>
        <td>${hasUnits ? unitName : item.kindLabel}</td>
        <td class="num">${item.valid ? `<strong>${formatNumber(item.score)}</strong> / ${formatNumber(item.max_score)}` : "-"}</td>
        <td class="history-result ${review ? "history-result--warn" : item.valid ? "history-result--pass" : ""}"><b aria-hidden="true">${marker}</b> ${item.result}</td>
        ${showAccuracy ? `<td><div class="accuracy">${rate != null ? `<div class="meter"><div style="width:${rate}%"></div></div>${formatPercent(rate)}` : "-"}</div></td>` : ""}
      </tr>`;
    }).join("")}</tbody></table>`;
}

function reportExamSections({ row, meta, comparisons, units }: StudentScoreReportParams) {
  return row.exams.flatMap((exam) => {
    const info = meta.exams.find((entry) => entry.exam_id === exam.exam_id);
    if (!info || isReportExamPending(exam.block) || exam.block.score == null || exam.block.meta?.status === "NOT_SUBMITTED") return [];
    const items = reportItems(exam, meta, units);
    const comparison = comparisons?.[exam.exam_id];
    if (!items.length && !comparison) return [];
    const max = info.max_score ?? exam.block.max_score;
    const pct = max && max > 0 ? exam.block.score / max * 100 : null;
    const groups = summarizeUnits(items, comparison?.accuracy ?? {});
    return [{ title: info.title, items, groups, comparison, pct, max, score: exam.block.score, enrollmentId: row.enrollment_id }];
  });
}

type ExamSection = ReturnType<typeof reportExamSections>[number];

function buildAnalysis(exam: ExamSection, primary: string): string {
  const summary = buildItemSummary(exam.items);
  const comparison = buildComparison(exam);
  if (!summary && !comparison) return "";
  return `<div class="section analysis">
    <div class="section-heading"><h2>${escapeHtml(exam.title)}</h2><span>${summary
      ? `만점 문항 ${exam.items.filter(item => item.valid && item.result === "만점").length} / ${exam.items.filter(item => item.valid).length}`
      : "원점수 기준"}</span></div>
    <div class="analysis-grid">${summary}${comparison}</div>
  </div>${renderUnitAnalysis(exam.groups, primary, exam.items.length)}`;
}

function buildItemSection(exam: ExamSection, offset: number) {
  const items = exam.items.slice(offset, offset + ITEMS_PER_PAGE);
  if (!items.length) return "";
  const accuracy = exam.comparison?.accuracy ?? {};
  const showAccuracy = items.some((item) => accuracy[item.question_id] != null);
  const split = items.length > 8 ? Math.ceil(items.length / 2) : items.length;
  return `<div class="section detail-grid">
    <div class="section-heading"><h2>현재 시험 문항별 득점</h2>
      <span>${escapeHtml(exam.title)} · ${offset + 1}–${offset + items.length} / ${exam.items.length}문항</span></div>
    <div class="item-columns">
      ${buildItemTable(items.slice(0, split), accuracy, showAccuracy, exam.groups)}
      ${items.length > split ? buildItemTable(items.slice(split), accuracy, showAccuracy, exam.groups) : ""}
    </div></div>`;
}

function shouldSplitDetailedPage(
  historyRows: StudentExamGrade[],
  itemCount: number,
): boolean {
  if (itemCount === 0 || historyRows.length === 0) return false;
  const historyTextLength = historyRows.reduce(
    (total, exam) => total + String(exam.session_title ?? "").length + String(exam.title ?? "").length,
    0,
  );
  // Up to 20 items now occupy at most ten lines in two print columns.
  return (itemCount > 20 && historyRows.length >= 4)
    || (itemCount >= 6 && historyTextLength >= 300);
}

function buildCoachingPoints(
  row: SessionScoreRow,
  trend: StudentExamTrendPoint[],
  summary: ReturnType<typeof summarizeStudentScoreTrend>,
): string[] {
  const points: string[] = [];
  const missingExams = row.exams.filter(({ block }) =>
    block.score == null && !isReportExamPending(block) && deriveAchievement(block) !== "REMEDIATED");
  const openHomework = row.homeworks.filter(({ block }) => block.score == null && !isHomeworkReviewComplete(block));
  const awaiting = openHomework.filter(({ block }) =>
    block.meta?.status === "VIDEO_MAKEUP" || outstandingHomeworkSubmission(block) === "awaiting_review").length;
  const missingCount = missingExams.length + openHomework.length - awaiting;
  const retakeCount = row.exams.reduce((sum, entry) => sum + Math.max(0, Number(entry.attempt_count ?? 0) - 1), 0);

  if (summary.change != null) {
    points.push(summary.change === 0 ? "직전과 같은 득점률을 기록했습니다."
      : `직전 시험보다 득점률이 ${formatNumber(Math.abs(summary.change), 1)}%p ${summary.change > 0 ? "올랐습니다." : "낮아졌습니다."}`);
  } else if (trend.length === 1) {
    points.push("시험 기록이 1회 쌓였습니다. 다음 결과부터 변화 폭을 함께 확인할 수 있습니다.");
  } else {
    points.push("누적 시험 기록이 충분하지 않아 현재 차시 결과를 중심으로 확인합니다.");
  }

  if (missingCount > 0) points.push(`현재 차시에 미응시·미입력 또는 제출이 필요한 평가가 ${missingCount}건 있습니다.`);
  if (awaiting > 0) points.push(`교사 확인을 기다리는 과제가 ${awaiting}건 있습니다.`);
  const provisionalCount = row.exams.filter((entry) => (
    isReportExamPending(entry.block)
  )).length;
  if (provisionalCount > 0) points.push(`채점 확인 중인 시험이 ${provisionalCount}건 있습니다. 확정 후 점수와 문항별 득점을 확인해 주세요.`);
  if (row.clinic_required) points.push("현재 차시 기준 클리닉 보완 대상으로 표시되어 있습니다.");
  if (retakeCount > 0) points.push(`현재 차시에서 재응시 ${retakeCount}회가 기록되어 있습니다.`);
  if (missingCount === 0 && awaiting === 0 && provisionalCount === 0 && !row.clinic_required && retakeCount === 0) {
    points.push("현재 차시의 평가가 모두 입력 또는 확인되었습니다.");
  }
  return points.slice(0, 4);
}

function buildBrandIdentity(tenantName: string, theme: StudentScoreReportTheme): string {
  const displayName = tenantName || "ACADEMY";
  const mark = Array.from(displayName.trim())[0]?.toLocaleUpperCase("ko-KR") || "A";
  const logo = theme.logoUrl
    ? `<img class="report-brand-logo" src="${escapeHtml(theme.logoUrl)}" alt="" crossorigin="anonymous" onerror="this.remove()" />`
    : "";
  const identity = `<span class="report-brand-symbol"><span class="report-brand-mark">${escapeHtml(mark)}</span>${logo}</span>`;

  return `<div class="report-brand">${identity}<span class="report-brand-name">${escapeHtml(displayName)}</span></div>`;
}

function buildThemeStyle(theme: StudentScoreReportTheme): string {
  return [
    `--report-primary:${theme.primary}`,
    `--report-accent:${theme.accent}`,
    `--report-tint:${theme.tint}`,
    `--report-on-primary:${theme.onPrimary}`,
    `--report-on-accent:${theme.onAccent}`,
  ].join(";");
}

function buildFooter(tenantName: string, date: string, page: number, total: number): string {
  return `
    <footer class="report-footer">
      <span>${escapeHtml(tenantName || "Academy")} · 학생 개인 성적표</span>
      <span>${escapeHtml(date)} · ${page} / ${total}</span>
    </footer>
  `;
}

function resolveDetailedLayout(params: StudentScoreReportParams) {
  const scoped = scopeGrades(params);
  const historyRows = selectHistoryRows(scoped.exams);
  const exams = reportExamSections(params);
  const parts = exams.flatMap((exam, index) => {
    const length = Math.max(1, Math.ceil(exam.items.length / ITEMS_PER_PAGE));
    const itemPages = Array.from({ length }, (_, page) => ({
      exam,
      offset: page * ITEMS_PER_PAGE,
      includeSummary: index > 0 && page === 0,
      unitOffset: 0,
    }));
    for (let offset = UNITS_PER_CHART; offset < exam.groups.length; offset += EXTRA_UNITS_PER_PAGE) {
      itemPages.push({ exam, offset: 0, includeSummary: false, unitOffset: offset });
    }
    return itemPages;
  });
  const first = exams[0];
  const splitHistory = first && (shouldSplitDetailedPage(historyRows, first.items.length)
    || (first.groups.length > 0 && first.items.length > 20 && historyRows.length > 1));
  const assessments = buildCurrentAssessments(params.row, params.meta);
  // A short continuation can share the history page when there is no item table.
  const shareHistory = assessments.pages.length > 1 && !parts.length && assessments.remaining >= 11
    && historyRows.every((exam) => exam.title.length <= 24 && (exam.session_title?.length ?? 0) <= 24);
  const historyPage = assessments.pages.length + (shareHistory ? 0 : 1);
  const totalPages = historyPage + (splitHistory ? parts.length : Math.max(0, parts.length - 1));
  return { scoped, historyRows, first, parts, splitHistory, assessments, historyPage, totalPages };
}

export function getStudentScoreReportPageCount(params: StudentScoreReportParams): number {
  if ((params.mode ?? "detailed") === "summary") return 1;
  return resolveDetailedLayout(params).totalPages;
}

export function buildStudentScoreReportHtml(params: StudentScoreReportParams): string {
  const mode = params.mode ?? "detailed";
  const date = resolveDate(params.date);
  const tenantName = (params.tenantName ?? "").trim();
  const theme = resolveStudentScoreReportTheme({
    tenantCode: params.tenantCode,
    primaryColor: params.primaryColor,
    logoUrl: params.tenantLogoUrl,
  });
  const { row, meta } = params;
  const detailedLayout = resolveDetailedLayout(params);
  const { scoped, historyRows, first, parts, splitHistory, assessments } = detailedLayout;
  const [current, ...continued] = assessments.pages;
  const totalPages = mode === "detailed" ? detailedLayout.totalPages : 1;
  const recentTrend = [...scoped.trend]
    .sort((a, b) => a.round_index - b.round_index)
    .slice(-7);
  const windowSize = recentTrend.length;
  const summary = summarizeStudentScoreTrend(recentTrend);
  const currentExamMaxScores = new Map(
    (meta.exams ?? []).map((exam) => [exam.exam_id, exam.max_score]),
  );
  const currentExamScores = row.exams
    .filter((entry) => currentExamMaxScores.has(entry.exam_id) && !isReportExamPending(entry.block))
    .map((entry) => scorePercent(
      entry.block.score,
      currentExamMaxScores.get(entry.exam_id) ?? entry.block.max_score,
    ))
    .filter((value): value is number => value != null);
  const currentExamAverage = currentExamScores.length > 0
    ? currentExamScores.reduce((sum, value) => sum + value, 0) / currentExamScores.length
    : null;
  const currentHomeworkMeta = new Map(meta.homeworks.map((homework) => [homework.homework_id, homework]));
  const currentHomeworkScores = row.homeworks
    .filter((entry) => currentHomeworkMeta.get(entry.homework_id)?.grading_mode === "SCORE")
    .map((entry) => scorePercent(entry.block.score, currentHomeworkMeta.get(entry.homework_id)?.max_score ?? entry.block.max_score))
    .filter((value): value is number => value != null);
  const currentHomeworkAverage = currentHomeworkScores.length > 0
    ? currentHomeworkScores.reduce((sum, value) => sum + value, 0) / currentHomeworkScores.length
    : null;
  const retakeCount = row.exams.reduce((sum, entry) => sum + Math.max(0, Number(entry.attempt_count ?? 0) - 1), 0);
  const changeClass = summary.change == null ? "" : summary.change >= 0 ? "positive" : "negative";
  const changeText = summary.change == null
    ? "-"
    : `${summary.change > 0 ? "+" : ""}${formatNumber(summary.change, 1)}%p`;
  const coachingPoints = buildCoachingPoints(row, recentTrend, summary);

  const comment = params.teacherComment?.trim().replace(/\s+/g, " ");
  const layout = params.printLayout;
  const feedback = comment ? `<aside class="teacher-comment"><strong>선생님 총평</strong><span>${escapeHtml(comment)}</span></aside>` : "";
  const qr = layout?.qr && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(layout.qr)
    ? `<div class="grade-qr${layout.large ? " large" : ""}${layout.left ? " left" : ""}">
        <img src="${layout.qr}" alt="로그인 후 성적 확인 QR" />
        <span>모바일 성적 확인</span></div>` : "";
  const compact = !!qr || assessments.count >= 4 || (first?.title.length ?? 0) > 40 || !!first?.groups.length;
  const pageOne = `
    <section class="student-report-page${compact ? " compact" : ""}${first?.groups.length ? " with-analysis" : ""}" data-page="1">
      <div class="report-topline">
        ${buildBrandIdentity(tenantName, theme)}
        <span>학생 개인 성적표</span>
      </div>
      <div class="report-title-row${qr ? " with-qr" : ""}">
        <div>
          <h1>${escapeHtml(row.student_name)}</h1>
          <div class="report-student-meta">${escapeHtml(params.lectureTitle)}</div>
        </div>
        <div class="report-session-stamp">
          <strong>${escapeHtml(params.sessionTitle)}</strong>
          <span>${escapeHtml(date)} 기준</span>
        </div>
        ${qr}
      </div>
      ${layout?.commentBelow ? "" : feedback}
      <div class="section">
        <div class="section-heading"><h2>현재 차시 결과</h2><span>${continued.length
          ? `총 ${assessments.count}건 중 ${current.length}건 · ${mode === "detailed" ? "다음 쪽에 계속" : "상세 성적표에서 전체 확인"}`
          : "원점수와 최종 판정"}</span></div>
        <div class="current-grid">
          ${assessmentList(current, assessments.count === 1)}
          <aside class="session-summary">
            <div class="session-summary-title">현재 차시 요약</div>
            ${buildTotalFact("시험 총점", row.exam_total)}
            ${buildTotalFact("과제 총점", row.homework_total)}
            <div class="session-fact"><span>시험 평균</span><strong>${formatPercent(currentExamAverage)}</strong></div>
            <div class="session-fact"><span>과제 평균</span><strong>${formatPercent(currentHomeworkAverage)}</strong></div>
            <div class="session-fact"><span>출결</span><strong>${ATTENDANCE_LABEL[params.attendanceStatus ?? ""] ?? "-"}</strong></div>
            <div class="session-fact"><span>재응시</span><strong>${retakeCount}회</strong></div>
          </aside>
        </div>
      </div>
      ${first ? buildAnalysis(first, theme.primary) : ""}
      ${!layout?.hideTrend && recentTrend.length ? `<div class="section">
        <div class="section-heading"><h2>최근 ${windowSize}회 학습 흐름</h2><span>같은 강의의 성적 기록</span></div>
        <div class="flow-band">
          <div class="flow-label"><strong>개인 득점률</strong><span>100점 환산</span></div>
          <div class="flow-metric"><span>최근</span><strong>${formatPercent(summary.latest)}</strong></div>
          <div class="flow-metric"><span>평균</span><strong>${formatPercent(summary.average)}</strong></div>
          <div class="flow-metric"><span>최고</span><strong>${formatPercent(summary.best)}</strong></div>
          <div class="flow-metric"><span>직전 대비</span><strong class="${changeClass}">${changeText}</strong></div>
        </div>
        <div class="trend-panel">${buildTrendSvg(recentTrend, theme)}</div>
      </div>` : ""}
      ${layout?.commentBelow ? feedback : ""}
      ${buildFooter(tenantName, date, 1, totalPages)}
    </section>
  `;

  const history = `
    <div class="section">
      <div class="section-heading"><h2>최근 시험 기록</h2><span>최신순 최대 9건</span></div>
      <table class="history-table">
        <colgroup><col /><col /><col /><col /><col /></colgroup>
        <thead><tr><th>차시</th><th>시험</th><th class="num">점수</th><th class="num">환산</th><th>판정</th></tr></thead>
        <tbody>${buildHistoryRows(historyRows)}</tbody>
      </table>
    </div>`;
  const coaching = `
    <div class="section coaching-box">
      <h3>상담 체크포인트 <span>성적 기록 자동 요약</span></h3>
      <ul>${coachingPoints.map((point) => `<li>${escapeHtml(point)}</li>`).join("")}</ul>
    </div>`;
  const otherPages = Array.from({ length: totalPages - 1 }, (_, index) => {
    const page = index + 2;
    const detailIndex = page - detailedLayout.historyPage;
    const part = parts[detailIndex - (splitHistory ? 1 : 0)];
    const continuation = continued[index];
    return `
      <section class="student-report-page" data-page="${page}">
        <div class="report-topline">
          ${buildBrandIdentity(tenantName, theme)}
          <span>${escapeHtml(row.student_name)} · 상세 학습 기록</span>
        </div>
        ${continuation ? `<div class="section">
          <div class="section-heading"><h2>현재 차시 결과 · 계속</h2><span>${escapeHtml(params.sessionTitle)}</span></div>
          ${assessmentList(continuation)}
        </div>` : ""}
        ${detailIndex === 0 ? history : ""}
        ${part?.includeSummary ? buildAnalysis(part.exam, theme.primary) : ""}
        ${part?.unitOffset ? `<div class="section"><div class="section-heading"><h2>${escapeHtml(part.exam.title)}</h2></div>
          ${Array.from({ length: EXTRA_UNITS_PER_PAGE / UNITS_PER_CHART }, (_, group) =>
            renderUnitAnalysis(part.exam.groups, theme.primary, part.exam.items.length, part.unitOffset + group * UNITS_PER_CHART)).join("")}</div>`
          : part ? buildItemSection(part.exam, part.offset) : ""}
        ${detailIndex === 0 ? coaching : ""}
        ${buildFooter(tenantName, date, page, totalPages)}
      </section>`;
  }).join("");

  return `<!doctype html>
<html lang="ko" style="${buildThemeStyle(theme)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(row.student_name)} 개인 성적표</title>
    <style>${REPORT_STYLE}</style>
  </head>
  <body>${pageOne}${otherPages}</body>
</html>`;
}

function safeFilenamePart(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 60);
}

async function waitForIframeDocument(doc: Document): Promise<void> {
  await new Promise<void>((resolve) => {
    const check = () => {
      if (doc.readyState === "complete") resolve();
      else window.setTimeout(check, 50);
    };
    check();
  });
  if ("fonts" in doc) {
    await (doc as Document & { fonts: FontFaceSet }).fonts.ready;
  }
  await new Promise((resolve) => window.setTimeout(resolve, 150));
}

// Preview and PDF use the same measured spacing. Never crop a long comment or drop rows.
export function fitReportPages(doc: Document) {
  if (!doc.defaultView?.matchMedia("(min-width: 601px)").matches) return;
  for (const page of doc.querySelectorAll<HTMLElement>(".student-report-page")) {
    const footer = page.querySelector<HTMLElement>(".report-footer");
    if (!footer) continue;
    const last = footer.previousElementSibling;
    if (!last) continue;
    page.classList.remove("tight", "dense");
    for (const mode of ["tight", "dense"]) {
      if (last.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top - 4) break;
      page.classList.add(mode);
    }
  }
}

function assertPageContentFits(page: HTMLElement): void {
  if (page.scrollWidth > page.clientWidth + 1 || page.scrollHeight > page.clientHeight + 1) {
    throw new Error("성적표 내용이 A4 범위를 넘어 PDF를 만들지 않았습니다. 평가명을 줄이거나 요약 1쪽을 이용해 주세요.");
  }
  const footer = page.querySelector<HTMLElement>(".report-footer");
  if (!footer) return;
  const footerTop = footer.getBoundingClientRect().top;
  const contentBottom = Array.from(page.querySelectorAll<HTMLElement>(":scope > :not(.report-footer)"))
    .reduce((bottom, child) => Math.max(bottom, child.getBoundingClientRect().bottom), 0);
  if (contentBottom > footerTop + 1) {
    throw new Error("성적표 내용이 A4 범위를 넘어 PDF를 만들지 않았습니다. 평가명을 줄이거나 요약 1쪽을 이용해 주세요.");
  }
}

async function isolatePageForCapture(pages: HTMLElement[], targetIndex: number): Promise<void> {
  pages.forEach((page, index) => {
    page.style.display = index === targetIndex ? "block" : "none";
    page.style.marginBottom = "0";
  });
  const captureWindow = pages[targetIndex]?.ownerDocument.defaultView;
  await new Promise<void>((resolve) => {
    if (!captureWindow) {
      resolve();
      return;
    }
    captureWindow.requestAnimationFrame(() => resolve());
  });
}

type ReportExportOptions = {
  signal?: AbortSignal;
  onRendering?: (current: number) => void;
};

async function renderStudentScoreReport(params: StudentScoreReportParams, signal?: AbortSignal) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  await appendStudentScoreReportPages(pdf, params, html2canvas, false, signal);
  return pdf;
}

export async function downloadStudentScoreReportsZip(
  paramsList: StudentScoreReportParams[],
  { signal, onRendering }: ReportExportOptions = {},
): Promise<void> {
  if (!paramsList.length) throw new Error("출력할 학생을 선택해 주세요.");
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  for (const [index, params] of paramsList.entries()) {
    signal?.throwIfAborted();
    onRendering?.(index + 1);
    const pdf = await renderStudentScoreReport(params, signal);
    // The sequence keeps duplicate or sanitized names from overwriting each other.
    const position = String(index + 1).padStart(2, "0");
    const name = safeFilenamePart(params.row.student_name);
    archive.file(`${position}_${name}_개인성적표.pdf`, pdf.output("arraybuffer"));
  }
  const first = paramsList[0];
  const title = safeFilenamePart(first.lectureTitle);
  const date = safeFilenamePart(resolveDate(first.date));
  const blob = await archive.generateAsync({ type: "blob" });
  signal?.throwIfAborted();
  downloadBlob(blob, `개인성적표_${title}_${paramsList.length}명_${date}.zip`);
}

export async function downloadStudentScoreReportPdf(
  params: StudentScoreReportParams,
  { signal, onRendering }: ReportExportOptions = {},
): Promise<void> {
  onRendering?.(1);
  const pdf = await renderStudentScoreReport(params, signal);
  signal?.throwIfAborted();

  const reportDate = resolveDate(params.date).replace(/[.\s/]/g, "");
  const filename = [
    "개인성적표",
    params.tenantName,
    params.lectureTitle,
    params.row.student_name,
    reportDate,
  ].filter(Boolean).map((part) => safeFilenamePart(String(part))).join("_");
  downloadBlob(pdf.output("blob"), `${filename}.pdf`);
}

export async function downloadStudentScoreReportsPdf(
  paramsList: StudentScoreReportParams[],
  { signal, onRendering }: ReportExportOptions = {},
): Promise<void> {
  if (paramsList.length === 0) {
    throw new Error("PDF로 만들 학생을 한 명 이상 선택해 주세요.");
  }
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  for (let index = 0; index < paramsList.length; index += 1) {
    signal?.throwIfAborted();
    onRendering?.(index + 1);
    await appendStudentScoreReportPages(
      pdf,
      paramsList[index],
      html2canvas,
      index > 0,
      signal,
    );
  }

  signal?.throwIfAborted();
  const first = paramsList[0];
  const reportDate = resolveDate(first.date).replace(/[.\s/]/g, "");
  const filename = [
    "개인성적표",
    first.tenantName,
    first.lectureTitle,
    `${paramsList.length}명`,
    reportDate,
  ].filter(Boolean).map((part) => safeFilenamePart(String(part))).join("_");
  downloadBlob(pdf.output("blob"), `${filename}.pdf`);
}

async function appendStudentScoreReportPages(
  pdf: InstanceType<(typeof import("jspdf"))["jsPDF"]>,
  params: StudentScoreReportParams,
  html2canvas: (typeof import("html2canvas"))["default"],
  addPageBefore: boolean,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const html = buildStudentScoreReportHtml(params);
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;left:0;top:0;width:794px;height:2400px;opacity:0;pointer-events:none;z-index:-1";
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) throw new Error("PDF 미리보기 문서를 만들지 못했습니다.");
    doc.open();
    doc.write(html);
    doc.close();
    await waitForIframeDocument(doc);
    fitReportPages(doc);
    if (params.printLayout?.qr) {
      const qr = doc.querySelector<HTMLImageElement>(".grade-qr img");
      if (!qr?.complete || !qr.naturalWidth) throw new Error("QR을 확인하지 못했습니다. 인쇄 배치에서 QR을 다시 선택해 주세요.");
    }

    const pageElements = Array.from(doc.querySelectorAll<HTMLElement>(".student-report-page"));
    if (pageElements.length === 0) throw new Error("PDF로 변환할 성적표 페이지가 없습니다.");
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();

    for (let index = 0; index < pageElements.length; index += 1) {
      signal?.throwIfAborted();
      await isolatePageForCapture(pageElements, index);
      signal?.throwIfAborted();
      assertPageContentFits(pageElements[index]);
      const canvas = await html2canvas(pageElements[index], {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        windowWidth: doc.documentElement.scrollWidth,
        windowHeight: doc.documentElement.scrollHeight,
      });
      signal?.throwIfAborted();
      if (addPageBefore || index > 0) pdf.addPage();
      addPageBefore = false;
      const ratio = canvas.width / canvas.height;
      const imageData = canvas.toDataURL("image/jpeg", 0.94);
      canvas.width = canvas.height = 0;
      let drawWidth = pdfWidth;
      let drawHeight = pdfWidth / ratio;
      if (drawHeight > pdfHeight) {
        drawHeight = pdfHeight;
        drawWidth = pdfHeight * ratio;
      }
      pdf.addImage(imageData, "JPEG", (pdfWidth - drawWidth) / 2, 0, drawWidth, drawHeight, undefined, "FAST");
    }
  } finally {
    document.body.removeChild(iframe);
  }
}
