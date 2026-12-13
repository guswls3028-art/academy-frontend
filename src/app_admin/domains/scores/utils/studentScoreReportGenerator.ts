import type { ReportComparisons } from "./studentScoreReportComparison";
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

export type StudentScoreReportParams = {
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

const REPORT_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: #d9e1ec;
    color: #172033;
    font-variant-numeric: tabular-nums;
    font-family: "Pretendard", "Malgun Gothic", "맑은 고딕", "Apple SD Gothic Neo", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .student-report-page {
    position: relative;
    width: 210mm;
    height: 297mm;
    margin: 0 auto 8mm;
    padding: 0 14mm 12mm;
    overflow: hidden;
    background: #fff;
    page-break-after: always;
  }
  .student-report-page:last-child { margin-bottom: 0; page-break-after: auto; }
  .report-topline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 14mm;
    margin: 0 -14mm;
    padding: 3.5mm 14mm;
    border-bottom: 1.1mm solid var(--report-accent);
    background: var(--report-primary);
    color: var(--report-on-primary);
    font-size: 11px;
    letter-spacing: 0.03em;
  }
  .report-brand {
    display: inline-flex;
    align-items: center;
    gap: 2.5mm;
    font-weight: 800;
    color: var(--report-on-primary);
    min-width: 0;
  }
  .report-brand-symbol {
    position: relative;
    display: inline-flex;
    min-width: 8mm;
    height: 8mm;
    max-width: 28mm;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 0.8mm 1.2mm;
    border-radius: 1.8mm;
    background: #fff;
  }
  .report-brand-logo {
    position: absolute;
    inset: 0;
    display: block;
    width: auto;
    max-width: 25mm;
    height: 6.2mm;
    margin: auto;
    background: #fff;
    object-fit: contain;
  }
  .report-brand-mark {
    display: inline-flex;
    width: 6.2mm;
    height: 6.2mm;
    align-items: center;
    justify-content: center;
    border-radius: 1.2mm;
    background: var(--report-accent);
    color: var(--report-on-accent);
    font-size: 11px;
    letter-spacing: -0.04em;
  }
  .report-brand-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .report-title-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 8mm;
    padding: 6mm 0 4mm;
    border-bottom: 0.45mm solid #172033;
  }
  h1 {
    margin: 0;
    color: #111827;
    font-size: 25px;
    line-height: 1.1;
    letter-spacing: -0.045em;
    overflow-wrap: anywhere;
  }
  .report-student-meta {
    margin-top: 2.5mm;
    color: #667085;
    font-size: 10px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .report-session-stamp {
    max-width: 53%;
    overflow-wrap: anywhere;
    text-align: right;
    color: #334155;
  }
  .report-session-stamp strong {
    display: block;
    margin-bottom: 1mm;
    color: #172033;
    font-size: 11px;
  }
  .report-session-stamp span { font-size: 11px; }
  .flow-band {
    display: grid;
    grid-template-columns: 34mm repeat(4, 1fr);
    min-height: 16mm;
    overflow: hidden;
    border: 0.25mm solid #ced8e6;
    border-top: 0.45mm solid #253654;
  }
  .flow-label {
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0 4mm;
    background: var(--report-primary);
    color: var(--report-on-primary);
  }
  .flow-label strong { font-size: 11px; }
  .flow-label span { margin-top: 1mm; color: var(--report-on-primary); font-size: 10.5px; opacity: 0.74; }
  .flow-metric {
    position: relative;
    display: grid;
    grid-template-rows: 6.5mm 1fr;
    border-left: 0.25mm solid #d9e0e8;
  }
  .flow-metric span {
    display: flex;
    align-items: center;
    padding: 0 3mm;
    border-bottom: 0.25mm solid var(--report-accent);
    background: var(--report-tint);
    color: #5f6470;
    font-size: 10.5px;
  }
  .flow-metric strong {
    display: flex;
    align-items: center;
    padding: 0 3mm;
    color: #172033;
    font-size: 17px;
    letter-spacing: -0.03em;
  }
  .flow-metric strong.positive { color: #0f766e; }
  .flow-metric strong.negative { color: #c2413b; }
  .section { margin-top: 5mm; }
  .section-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4mm;
    margin-bottom: 2.5mm;
  }
  .section-heading h2 {
    display: inline-flex;
    align-items: center;
    gap: 2mm;
    margin: 0;
    color: #172033;
    font-size: 14px;
    overflow-wrap: anywhere;
    line-height: 1.4;
    letter-spacing: -0.02em;
  }
  .section-heading h2::before {
    width: 2.8mm;
    height: 2.8mm;
    flex: 0 0 auto;
    background: var(--report-primary);
    content: "";
  }
  .section-heading span { flex-shrink: 0; max-width: 60%; text-align: right; overflow-wrap: anywhere; color: #526176; font-size: 10.5px; }
  .current-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 52mm;
    overflow: hidden;
    border: 0.25mm solid #ced8e6;
    border-top: 0.45mm solid #253654;
  }
  @media (min-width: 601px) {
    .single-assessment .assessment-title strong { font-size: 16px; }
    .single-assessment .assessment-title span { margin-top: 2mm; font-size: 11px; }
    .single-assessment .assessment-score { font-size: 20px; line-height: 1.3; }
    .single-assessment .assessment-score small { display: block; font-size: 11px; }
    .single-assessment .assessment-row { background: linear-gradient(90deg, var(--report-tint), #fff 88%); }
  }
  .assessment-list { display: flex; flex-direction: column; min-width: 0; }
  .assessment-table-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 23mm 24mm;
    min-height: 8mm;
    align-items: center;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-size: 10.5px;
    font-weight: 800;
  }
  .assessment-table-head span { padding: 0 3mm; }
  .assessment-table-head span:not(:first-child) { text-align: right; }
  .assessment-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 23mm 24mm;
    align-items: center;
    min-height: 11.5mm;
    flex: 1;
    border-bottom: 0.25mm solid #e2e8f0;
    font-size: 11px;
  }
  .assessment-row:last-child { border-bottom: 0; }
  .assessment-title { padding: 0 3mm; min-width: 0; }
  .assessment-title strong {
    display: block;
    color: #1f2937;
    font-size: 12px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .assessment-title span {
    display: block;
    margin-top: 0.5mm;
    color: #526176;
    font-size: 10.5px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .assessment-score {
    padding-right: 2mm;
    color: #172033;
    font-size: 14px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .assessment-score small { color: #526176; font-size: 9px; font-weight: 500; }
  .status {
    justify-self: end;
    min-width: 18mm;
    padding: 1.1mm 1.6mm;
    margin-right: 2mm;
    border-radius: 1mm;
    background: #edf2f7;
    color: #516078;
    font-size: 10px;
    font-weight: 800;
    text-align: center;
  }
  .status--pass { background: #dcfce7; color: #166534; }
  .status--warn { background: #fff1e8; color: #b54708; }
  .status--missing { background: #f1f5f9; color: #64748b; }
  .session-summary {
    display: grid;
    grid-auto-rows: minmax(9mm, auto);
    grid-template-rows: 8mm;
    border-left: 0.25mm solid #cbd5e1;
    background: #f7f9fc;
  }
  .session-summary-title {
    display: flex;
    min-height: 8mm;
    align-items: center;
    justify-content: center;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-size: 10.5px;
    font-weight: 800;
  }
  .session-fact {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 9mm;
    padding: 0 3mm;
    border-bottom: 0.25mm solid #e2e8f0;
    color: #68758a;
    font-size: 10.5px;
  }
  .session-fact:last-child { border-bottom: 0; }
  .session-fact strong { color: #172033; font-size: 11px; }
  .session-fact small { display: block; font-size: 9px; font-weight: 500; text-align: right; }
  .compact .section { margin-top: 3mm; }
  .compact .trend-chart { height: 38mm; }
  .compact .report-title-row { padding: 4mm 0 3mm; }
  .trend-panel {
    padding: 2mm 0 0;
    background: #fff;
  }
  .trend-chart { width: 100%; height: 46mm; overflow: visible; }
  .trend-chart text { fill: #526176; font-size: 11px; }
  .trend-chart .trend-score { fill: #172033; font-size: 13px; font-weight: 800; }
  .trend-chart .trend-round { fill: #283044; font-size: 12px; font-weight: 700; }
  .trend-note {
    margin-top: 1mm;
    color: #526176;
    font-size: 11px;
    text-align: right;
  }
  .history-table, .item-table {
    width: 100%;
    border-collapse: collapse;
    border-top: 0.45mm solid #172033;
    font-size: 10.5px;
  }
  .history-table { table-layout: fixed; }
  .history-table col:nth-child(1) { width: 34%; }
  .history-table col:nth-child(2) { width: 33%; }
  .history-table col:nth-child(3) { width: 14%; }
  .history-table col:nth-child(4) { width: 9%; }
  .history-table col:nth-child(5) { width: 10%; }
  .history-table th, .item-table th {
    padding: 1.8mm 1.6mm;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-weight: 800;
    text-align: left;
  }
  .history-table td, .item-table td {
    padding: 1.8mm 1.6mm;
    border-bottom: 0.22mm solid #e2e8f0;
    color: #334155;
  }
  .history-table th { white-space: nowrap; }
  .history-table td {
    line-height: 1.4;
    overflow-wrap: anywhere;
    vertical-align: top;
  }
  .history-table td:nth-child(n + 3) {
    white-space: nowrap;
    vertical-align: middle;
  }
  .history-table th.num, .history-table td.num,
  .item-table th.num, .item-table td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .history-table td strong, .item-table td strong { color: #172033; }
  .history-result { font-weight: 800; }
  .history-result--pass { color: #15803d; }
  .history-result--warn { color: #c2413b; }
  .teacher-comment {
    display: flex;
    gap: 5mm;
    margin-top: 4mm;
    padding: 3mm 4mm;
    font-size: 12px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    background: var(--report-tint);
    border-left: 1mm solid var(--report-primary);
  }
  .teacher-comment strong { flex: none; }
  .analysis-grid, .item-columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5mm;
    align-items: start;
  }
  .analysis-grid > :only-child, .item-columns > :only-child { grid-column: 1 / -1; }
  .analysis-grid > div {
    border-top: 0.45mm solid #253654;
    font-size: 11px;
    color: #42526b;
  }
  .analysis-grid h3, .coaching-box h3 {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 3mm;
    margin: 0;
    font-size: 12px;
    color: #172033;
  }
  .analysis-grid h3 { padding: 2.5mm 0; }
  .analysis-grid h3 span, .coaching-box h3 span { font-size: 10.5px; font-weight: 500; }
  .kind-row {
    display: grid;
    grid-template-columns: 61px 1fr auto 48px;
    align-items: center;
    gap: 8px;
    margin-bottom: 2.5mm;
  }
  .kind-row strong { text-align: right; color: #172033; }
  .meter { height: 6px; background: #e8edf4; }
  .meter div { height: 100%; background: var(--report-primary); }
  .review-note { padding: 2mm 3mm; background: #f3f6fa; line-height: 1.5; }
  .review-note strong { color: #9c3c13; margin-right: 2mm; }
  .compare-values { display: flex; gap: 1mm; justify-content: space-between; align-items: center; }
  .compare-values strong { color: #172033; font-size: 13px; }
  .score-bands { display: flex; align-items: flex-end; margin-top: 2mm; }
  .band { flex: 1; text-align: center; font-size: 10px; }
  .band div { background: #a3b4c9; width: 64%; margin: 3px auto 0; }
  .band span { display: block; padding-top: 3px; border-top: 1px solid #bbc8d8; }
  .band--mine div { background: var(--report-primary); }
  .band--mine span { font-weight: 800; color: #172033; }
  .item-table tr.needs-review { background: #fff4ed; }
  .item-table td, .item-table th { padding: 1.9mm 1.1mm; }
  .item-table td { overflow-wrap: anywhere; }
  .item-table td:nth-child(4), .item-table th:nth-child(4) { padding-left: 3mm; }
  .item-table .num { white-space: nowrap; }
  .item-table .history-result--warn { color: #9c3c13; }
  .item-table th:last-child { text-align: right; }
  .item-table td:last-child { text-align: right; }
  .accuracy { display: flex; gap: 4px; align-items: center; justify-content: flex-end; }
  .accuracy .meter { flex: 1; max-width: 60px; min-width: 20px; }
  .accuracy .meter div { background: #7c94b1; }
  .needs-review .accuracy .meter div { background: #ce724c; }
  .coaching-box {
    margin-top: 5mm;
    padding: 4mm 5mm;
    border: 0.3mm solid var(--report-accent);
    border-left: 1.2mm solid var(--report-accent);
    background: var(--report-tint);
  }
  .coaching-box h3 { margin-bottom: 2mm; }
  .coaching-box ul {
    margin: 0;
    padding-left: 4mm;
    color: #40506a;
    font-size: 11.5px;
    line-height: 1.65;
  }
  .empty-cell { color: #526176 !important; text-align: center !important; }
  .report-footer {
    position: absolute;
    right: 14mm;
    bottom: 7mm;
    left: 14mm;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2.5mm;
    border-top: 0.25mm solid #cbd5e1;
    color: #526176;
    font-size: 10px;
  }
  @media screen and (max-width: 600px) {
    body { background: #e9eef4; }
    .student-report-page {
      width: 100%;
      height: auto;
      min-height: 0;
      margin: 0 0 10px;
      padding: 0 18px 24px;
      overflow: visible;
    }
    .report-topline {
      min-height: 56px;
      margin: 0 -18px;
      padding: 10px 18px;
      gap: 12px;
      font-size: 10px;
    }
    .report-brand { max-width: 72%; }
    .report-brand-symbol { min-width: 34px; height: 34px; max-width: 112px; padding: 4px 6px; }
    .report-brand-logo { max-width: 100px; height: 26px; }
    .report-brand-mark { width: 26px; height: 26px; }
    .report-title-row {
      align-items: stretch;
      flex-direction: column;
      gap: 14px;
      padding: 18px 0 12px;
    }
    h1 { font-size: clamp(27px, 9vw, 36px); }
    .report-student-meta { margin-top: 8px; font-size: 12px; }
    .report-session-stamp {
      display: flex;
      width: 100%;
      max-width: none;
      min-width: 0;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0;
      text-align: left;
    }
    .report-session-stamp strong { margin: 0; font-size: 12px; overflow-wrap: anywhere; }
    .report-session-stamp span { flex: 0 0 auto; font-size: 10px; }
    .flow-band {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      min-height: 0;
      margin-bottom: 6px;
      border-radius: 9px;
    }
    .flow-label {
      grid-column: 1 / -1;
      min-height: 58px;
      padding: 12px 14px;
    }
    .flow-label strong { font-size: 13px; }
    .flow-label span { font-size: 10px; }
    .flow-metric {
      min-height: 70px;
      grid-template-rows: 30px 1fr;
      border-top: 1px solid #d9e0e8;
    }
    .flow-metric:nth-child(even) { border-left: 0; }
    .flow-metric span { padding: 0 12px; font-size: 10px; }
    .flow-metric strong { padding: 0 12px; font-size: 19px; }
    .section { margin-top: 24px; }
    .section-heading {
      align-items: flex-start;
      flex-direction: column;
      gap: 5px;
      margin-bottom: 10px;
    }
    .section-heading h2 { gap: 8px; font-size: 15px; }
    .section-heading h2::before { width: 10px; height: 10px; }
    .section-heading span { padding-left: 18px; font-size: 10px; line-height: 1.4; }
    .current-grid {
      grid-template-columns: minmax(0, 1fr);
      border-radius: 9px;
    }
    .assessment-table-head,
    .assessment-row {
      grid-template-columns: minmax(0, 1fr) 64px 70px;
    }
    .assessment-table-head { min-height: 34px; font-size: 10px; }
    .assessment-table-head span { padding: 0 10px; }
    .assessment-row { min-height: 58px; font-size: 10px; }
    .assessment-title { padding: 9px 10px; }
    .assessment-title strong { font-size: 12px; }
    .assessment-title span { font-size: 11px; }
    .assessment-score { padding-right: 4px; font-size: 13px; }
    .status { min-width: 0; margin-right: 8px; padding: 5px 6px; font-size: 11px; word-break: keep-all; }
    .session-summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      border-top: 1px solid #cbd5e1;
      border-left: 0;
    }
    .session-summary-title { grid-column: 1 / -1; min-height: 34px; font-size: 10px; }
    .session-fact {
      min-height: 38px;
      padding: 0 10px;
      font-size: 10px;
    }
    .session-fact:nth-child(even) { border-right: 1px solid #e2e8f0; }
    .session-fact strong { font-size: 11px; }
    .session-fact--total { grid-column: 1 / -1; min-height: 44px; gap: 12px; }
    .session-fact--total:nth-child(even) { border-right: 0; }
    .session-fact small { font-size: 10px; line-height: 1.5; }
    .trend-panel { min-height: 0; padding: 14px 10px 8px; border-radius: 9px; }
    .trend-chart, .compact .trend-chart { height: auto; }
    .trend-chart text { font-size: 17px; }
    .trend-chart .trend-score, .trend-chart .trend-round { font-size: 19px; }
    .trend-note { margin-top: 4px; font-size: 10px; }
    .analysis-grid, .item-columns { grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .section-heading span { max-width: 100%; text-align: left; }
    .teacher-comment { flex-direction: column; gap: 4px; font-size: 13px; }
    .item-table th, .item-table td { padding: 8px 2px; }
    .item-table { font-size: 11px; }
    .item-table td:nth-child(4), .item-table th:nth-child(4) { padding-left: 6px; }
    .item-table .accuracy .meter { display: none; }
    .compare-values strong { font-size: 12px; }
    .flow-label { flex-direction: row; justify-content: space-between; min-height: 0; }
    .trend-chart .trend-round, .trend-chart .trend-date { font-size: 17px; }
    .trend-chart .trend-score { font-size: 17px; }
    .history-table { display: block; border-top: 0; font-size: 12px; }
    .history-table colgroup { display: none; }
    .history-table td:nth-child(2) { grid-column: 1 / -1; grid-row: 1; }
    .history-table td:nth-child(1) { grid-column: 1 / -1; }
    .history-table td:nth-child(5) { grid-column: 1 / -1; }
    .history-table thead { display: none; }
    .history-table tbody { display: grid; gap: 9px; }
    .history-table tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0;
      overflow: hidden;
      border: 1px solid #dce3eb;
      border-top: 3px solid var(--report-accent);
      border-radius: 8px;
      background: #fff;
    }
    .history-table td {
      display: flex;
      min-width: 0;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-bottom: 1px solid #eef2f6;
      text-align: right;
      overflow-wrap: anywhere;
    }
    .history-table td::before {
      flex: 0 0 auto;
      color: #526176;
      font-size: 11px;
      font-weight: 700;
      content: attr(data-label);
    }
    .history-table td:nth-last-child(-n + 2) { border-bottom: 0; }
    .empty-cell { grid-column: 1 / -1; justify-content: center !important; }
    .empty-cell::before { display: none; }
    .coaching-box { margin-top: 24px; padding: 15px 16px; }
    .coaching-box h3 { margin-bottom: 8px; font-size: 12px; }
    .coaching-box ul { padding-left: 18px; font-size: 11px; line-height: 1.7; }
    .report-footer {
      position: static;
      gap: 12px;
      margin-top: 30px;
      padding-top: 12px;
      font-size: 11px;
    }
  }
  @media print {
    body { background: #fff; }
    .student-report-page { margin: 0; }
  }
`;

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatNumber(value: number | null | undefined, digits?: number): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return value.toLocaleString("ko-KR", {
    minimumFractionDigits: digits ?? 0,
    maximumFractionDigits: digits ?? 2,
  });
}

function formatPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${formatNumber(value, Number.isInteger(value) ? 0 : 1)}%`;
}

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
      exam.pass_score > 0 ? `통과 ${formatNumber(exam.pass_score)}점` : null,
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

function reportItems(exam: SessionScoreRow["exams"][number], meta: SessionScoreMeta) {
  const questions = new Map(meta.exams.find((entry) => entry.exam_id === exam.exam_id)
    ?.questions?.map((q) => [q.question_id, q]));
  return (exam.items ?? []).map((item) => {
    const question = questions.get(item.question_id);
    const kind = item.question_kind ?? question?.kind;
    const valid = Number.isFinite(item.score) && Number.isFinite(item.max_score) && item.max_score > 0;
    const result = !valid ? "확인 필요" : item.score >= item.max_score ? "만점" : item.score > 0 ? "부분득점" : "0점";
    return {
      ...item,
      number: item.question_number ?? question?.number,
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
  return `<div class="item-summary">
    <h3>유형별 득점 <span>만점 문항 ${scored.length - review.length} / ${scored.length}</span></h3>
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
  </div>`;
}

function buildComparison({ comparison, score, pct, enrollmentId }: ExamSection): string {
  if (!comparison || pct == null) return "";
  const { average, highest, counts, rates } = comparison;
  const largest = Math.max(1, ...(counts ?? []));
  const band = rates?.[enrollmentId] === Math.round(pct * 10) / 10
    ? Math.max(0, Math.min(4, Math.ceil(pct / 20) - 1)) : -1;
  return `<div class="comparison">
    <h3>반 성적 비교 <span>${counts ? `응시 ${counts.reduce((n, count) => n + count, 0)}명` : "원점수 기준"}</span></h3>
    <div class="compare-values"><span>내 점수 <strong>${formatNumber(score)}점</strong></span>
      <span>평균 <strong>${formatNumber(average)}점</strong></span><span>최고 <strong>${formatNumber(highest)}점</strong></span></div>
    ${counts ? `<div class="score-bands">${counts.map((count, i) =>
      `<div class="band${i === band ? " band--mine" : ""}">
        <b>${i === band ? "나 · " : ""}${count}명</b><div style="height:${count / largest * 34}px"></div>
        <span>${i === 0 ? "0" : `>${i * 20}`}–${(i + 1) * 20}%</span></div>`).join("")}</div>` : ""}
  </div>`;
}

function buildItemTable(items: ReportItem[], accuracy: Record<number, number>, showAccuracy: boolean) {
  return `<table class="item-table">
    <thead><tr><th>문항</th><th>유형</th><th class="num">득점</th><th>결과</th>${showAccuracy ? "<th>반 정답률</th>" : ""}</tr></thead>
    <tbody>${items.map((item) => {
      const rate = accuracy[item.question_id];
      const review = item.valid && item.result !== "만점";
      return `<tr${review ? ' class="needs-review"' : ""}>
        <td>${item.number != null ? `${escapeHtml(item.number)}번` : "번호 미확인"}</td>
        <td>${item.kindLabel}</td>
        <td class="num">${item.valid ? `<strong>${formatNumber(item.score)}</strong> / ${formatNumber(item.max_score)}` : "-"}</td>
        <td class="history-result ${review ? "history-result--warn" : item.valid ? "history-result--pass" : ""}">${item.result}</td>
        ${showAccuracy ? `<td><div class="accuracy">${rate != null ? `<div class="meter"><div style="width:${rate}%"></div></div>${formatPercent(rate)}` : "-"}</div></td>` : ""}
      </tr>`;
    }).join("")}</tbody></table>`;
}

function reportExamSections({ row, meta, comparisons }: StudentScoreReportParams) {
  return row.exams.flatMap((exam) => {
    const info = meta.exams.find((entry) => entry.exam_id === exam.exam_id);
    if (!info || isReportExamPending(exam.block) || exam.block.score == null || exam.block.meta?.status === "NOT_SUBMITTED") return [];
    const items = reportItems(exam, meta);
    const comparison = comparisons?.[exam.exam_id];
    if (!items.length && !comparison) return [];
    const max = info.max_score ?? exam.block.max_score;
    const pct = max && max > 0 ? exam.block.score / max * 100 : null;
    return [{ title: info.title, items, comparison, pct, score: exam.block.score, enrollmentId: row.enrollment_id }];
  });
}

type ExamSection = ReturnType<typeof reportExamSections>[number];

function buildAnalysis(exam: ExamSection): string {
  const summary = buildItemSummary(exam.items);
  const comparison = buildComparison(exam);
  if (!summary && !comparison) return "";
  return `<div class="section analysis">
    <div class="section-heading"><h2>${escapeHtml(exam.title)}</h2><span>${summary ? "기록된 문항 기준" : "원점수 기준"}</span></div>
    <div class="analysis-grid">${summary}${comparison}</div>
  </div>`;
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
      ${buildItemTable(items.slice(0, split), accuracy, showAccuracy)}
      ${items.length > split ? buildItemTable(items.slice(split), accuracy, showAccuracy) : ""}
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
    return Array.from({ length }, (_, page) => ({
      exam,
      offset: page * ITEMS_PER_PAGE,
      includeSummary: index > 0 && page === 0,
    }));
  });
  const first = exams[0];
  const splitHistory = first && shouldSplitDetailedPage(historyRows, first.items.length);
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
  const compact = assessments.count >= 4 || (first?.title.length ?? 0) > 40;
  const pageOne = `
    <section class="student-report-page${compact ? " compact" : ""}" data-page="1">
      <div class="report-topline">
        ${buildBrandIdentity(tenantName, theme)}
        <span>학생 개인 성적표</span>
      </div>
      <div class="report-title-row">
        <div>
          <h1>${escapeHtml(row.student_name)}</h1>
          <div class="report-student-meta">${escapeHtml(params.lectureTitle)}</div>
        </div>
        <div class="report-session-stamp">
          <strong>${escapeHtml(params.sessionTitle)}</strong>
          <span>${escapeHtml(date)} 기준</span>
        </div>
      </div>
      ${comment ? `<aside class="teacher-comment"><strong>선생님 총평</strong><span>${escapeHtml(comment)}</span></aside>` : ""}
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
      ${first ? buildAnalysis(first) : ""}
      ${recentTrend.length ? `<div class="section">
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
        ${part?.includeSummary ? buildAnalysis(part.exam) : ""}
        ${part ? buildItemSection(part.exam, part.offset) : ""}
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
