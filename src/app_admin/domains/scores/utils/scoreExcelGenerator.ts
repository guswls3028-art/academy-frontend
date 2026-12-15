import type { Row } from "exceljs";
import type { ScoreBlock, SessionScoreMeta, SessionScoreRow } from "@/shared/api/contracts/sessionScores";
import { createWorkbook, downloadWorkbook } from "@/shared/utils/excelWorkbook";

const MAX_ASSESSMENTS_PER_PAGE = 7;

function displayScore(block: ScoreBlock | undefined, completion = false): string | number {
  if (!block) return "미배정";
  if (block.grading_status === "subjective_pending") return "서술형 입력 필요";
  if (block.is_provisional) return "채점 확인 중";
  if (block.meta?.status === "NOT_SUBMITTED") return "미제출";
  if (block.score == null) return "미입력";
  return completion ? (block.score >= 1 ? "O" : "X") : block.score;
}

function wrappedLines(text: string, width: number): number {
  // Excel column widths use digit units. Reserve about two units per Korean glyph.
  return text.split(/\r\n?|\n/).reduce((total, line) => {
    const units = line.replace(/[\u0080-\uffff]/g, "xx").length;
    return total + Math.max(1, Math.ceil(units / (width - 3)));
  }, 0);
}

function styleRow(row: Row, lines: number) {
  const header = row.number === 1;
  row.height = Math.min(409, Math.max(header ? 34 : 25, lines * 17 + 8));
  row.font = { name: "맑은 고딕", size: 11, bold: header, color: { argb: header ? "FFFFFFFF" : "FF172B43" } };
  row.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  row.fill = {
    type: "pattern", pattern: "solid",
    fgColor: { argb: header ? "FF203F63" : row.number % 2 ? "FFF0F5FA" : "FFFFFFFF" },
  };
  row.border = { bottom: { style: "thin", color: { argb: "FFCAD6E2" } } };
}

/** Export only individual assessments, in the order returned by the session. */
export async function downloadScoreExcel(meta: SessionScoreMeta, rows: SessionScoreRow[]): Promise<void> {
  const workbook = createWorkbook();
  const titles = [
    ...meta.exams.map(exam => `${exam.title ?? "시험"} (점수)`),
    ...meta.homeworks.map(homework => `${homework.title ?? "과제"} (${homework.grading_mode === "COMPLETION" ? "O/X" : "점수"})`),
  ];
  // Keep one sortable grid. Excel repeats the name column when printing across pages.
  const landscape = titles.length > 4;
  const pagesWide = Math.max(1, Math.ceil(titles.length / MAX_ASSESSMENTS_PER_PAGE));
  const assessmentsPerPage = Math.max(1, Math.ceil(titles.length / pagesWide));
  const nameWidth = titles.length <= 2 ? 28 : 20;
  const scoreWidth = Math.floor(((landscape ? 144 : 100) - nameWidth) / assessmentsPerPage);
  const sheet = workbook.addWorksheet("성적", {
    views: [{ state: "frozen", xSplit: 1, ySplit: 1, showGridLines: false }],
    headerFooter: { oddFooter: "&C&A   &P / &N" },
  });
  sheet.columns = [{ width: nameWidth }, ...titles.map(() => ({ width: scoreWidth }))];
  sheet.pageSetup = {
    paperSize: 9, // A4
    orientation: landscape ? "landscape" : "portrait",
    fitToPage: true, fitToWidth: pagesWide, fitToHeight: 0, pageOrder: "overThenDown",
    horizontalCentered: true,
    margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.55, header: 0.2, footer: 0.25 },
    printTitlesRow: "1:1", printTitlesColumn: "A:A",
    printArea: `A1:${sheet.getColumn(titles.length + 1).letter}${rows.length + 1}`,
  };
  // ExcelJS writes strings as text, including names and titles that begin with "=".
  styleRow(sheet.addRow(["이름", ...titles]), Math.max(1, ...titles.map(title => wrappedLines(title, scoreWidth))));

  for (const row of rows) {
    const exams = new Map(row.exams.map(entry => [entry.exam_id, entry.block]));
    const homeworks = new Map(row.homeworks.map(entry => [entry.homework_id, entry.block]));
    const scores = [
      ...meta.exams.map(exam => displayScore(exams.get(exam.exam_id))),
      ...meta.homeworks.map(homework => displayScore(homeworks.get(homework.homework_id), homework.grading_mode === "COMPLETION")),
    ];
    const name = row.student_name ?? "";
    const lines = Math.max(wrappedLines(name, nameWidth), ...scores.map(value =>
      typeof value === "string" ? wrappedLines(value, scoreWidth) : 1));
    styleRow(sheet.addRow([name, ...scores]), lines);
  }
  await downloadWorkbook(workbook, `성적_${rows.length}명.xlsx`);
}
