import type { SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";

export const SCHOOL_REPORT_PERIODS = [
  { semester: 1, exam_round: "first" },
  { semester: 1, exam_round: "second" },
  { semester: 2, exam_round: "first" },
  { semester: 2, exam_round: "second" },
] as const;

export function currentSchoolReportPeriod(now = new Date()): Extract<SchoolReportPeriod, { semester: number }> {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric" });
  const parts = date.formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  if (month < 3) return { academic_year: year - 1, semester: 2, exam_round: "second" };
  return {
    academic_year: year,
    semester: month < 8 ? 1 : 2,
    exam_round: month === 6 || month === 7 || month >= 11 ? "second" : "first",
  };
}

export function schoolReportPeriodLabel(period: Omit<SchoolReportPeriod, "academic_year">) {
  if (period.source) return `${period.exam_month}월 ${period.source === "kice_mock" ? "평가원 모의평가" : "전국연합학력평가"}`;
  return `${period.semester}학기 ${period.exam_round === "first" ? "중간" : "기말"}`;
}

export function parseSchoolReportPeriod(values: Record<string, unknown>): SchoolReportPeriod | null {
  const academic_year = Number(values.academic_year);
  const semester = Number(values.semester);
  const exam_round = values.exam_round;
  if (!Number.isInteger(academic_year) || academic_year < 2000 || academic_year > 2100) return null;
  if (values.source === "national_mock" || values.source === "kice_mock") {
    const exam_month = Number(values.exam_month);
    if (!Number.isInteger(exam_month) || exam_month < 1 || exam_month > 12 || values.semester != null || exam_round != null) return null;
    return { academic_year, source: values.source, exam_month };
  }
  if (values.source != null || values.exam_month != null) return null;
  if ((semester !== 1 && semester !== 2) || (exam_round !== "first" && exam_round !== "second")) return null;
  return { academic_year, semester, exam_round };
}

export function schoolReportParams(period: SchoolReportPeriod): Record<string, string> {
  if (period.source) return {
    academic_year: String(period.academic_year),
    source: period.source,
    exam_month: String(period.exam_month),
  };
  return {
    academic_year: String(period.academic_year),
    semester: String(period.semester),
    exam_round: period.exam_round,
  };
}

export function periodKey(period: SchoolReportPeriod) {
  return new URLSearchParams(schoolReportParams(period)).toString();
}

export const collectionPath = "/workspace/students/surveys/collection";
export const studentSchoolReportPath = "/student/submit/school-report";

export function studentSchoolReportLink(period: SchoolReportPeriod) {
  return `${studentSchoolReportPath}?${new URLSearchParams(schoolReportParams(period))}`;
}
