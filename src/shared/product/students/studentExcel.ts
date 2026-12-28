// PATH: src/shared/product/students/studentExcel.ts
// 학생 일괄 등록 + 강의 수강생 엑셀 업로드. @see docs/EXCEL-WORKFLOWS.md

import {
  addArrayWorksheet,
  createWorkbook,
  downloadArrayWorksheet,
  downloadWorkbook,
  readExcelWorkbook,
  readWorksheetRows,
} from "@/shared/utils/excelWorkbook";
import type {
  ClientStudentCustomFieldDefinition,
  StudentCustomFieldValues,
} from "@/shared/api/contracts/students";
import { normalizeExcelPhone as toRawPhone } from "@/shared/utils/excelPhone";

/** 엑셀 양식 컬럼 — 구분(예시여부), 필수 우선, 선택옵션 뒤로 */
export const EXCEL_HEADERS = [
  { key: "remark", label: "구분", required: false },
  { key: "name", label: "이름", required: true },
  { key: "parentPhone", label: "학부모전화번호", required: true },
  { key: "studentPhone", label: "학생전화번호", required: false },
  { key: "gender", label: "성별", required: false },
  { key: "schoolType", label: "학교유형", required: false },
  { key: "school", label: "학교", required: false },
  { key: "grade", label: "학년", required: false },
  { key: "schoolClass", label: "반", required: false },
  { key: "major", label: "계열", required: false },
  { key: "memo", label: "메모", required: false },
] as const;

export type ExcelRowKey = Exclude<(typeof EXCEL_HEADERS)[number]["key"], "remark">;

export interface ParsedStudentRow {
  name: string;
  gender: string;
  studentPhone: string;
  parentPhone: string;
  /** 학생 전화가 없어 식별자(010+8자리)로 대체한 경우 true */
  usesIdentifier?: boolean;
  schoolType: "HIGH" | "MIDDLE" | "ELEMENTARY";
  school: string;
  grade: string;
  schoolClass: string;
  major: string;
  memo: string;
}

/**
 * 학원별 양식 대응 — 헤더 별칭 매핑
 * 각 필드에 매칭 가능한 대체 라벨 목록
 */
const HEADER_ALIASES: Record<string, readonly string[]> = {
  name: ["이름", "성명", "학생명", "학생 이름", "이름(학생)", "성함", "학생성명", "수강생", "name", "student name"],
  parentPhone: ["학부모전화번호", "부모핸드폰", "부모 전화", "학부모 전화", "보호자 전화", "보호자전화", "학부모연락처", "부모 연락처", "보호자 연락처", "연락처(학부모)", "전화(학부모)", "휴대폰", "핸드폰", "연락처", "전화번호", "전화", "폰", "폰번호", "부모핸드", "학부모", "보호자", "parent phone", "parent mobile", "guardian phone", "guardian mobile", "emergency contact"],
  studentPhone: ["학생전화번호", "학생핸드폰", "학생 전화", "학생연락처", "학생 연락처", "연락처(학생)", "전화(학생)", "학생폰", "학생 폰", "학생핸드", "학생전화", "student phone", "student mobile"],
  schoolType: ["학교유형", "학교 유형", "school type"],
  school: ["학교", "학교(학년)", "학교명", "출신학교", "school", "school / grade"],
  grade: ["학년", "학년도", "grade"],
  gender: ["성별", "남자", "여자", "남성", "여성", "남", "여", "녀"],
  schoolClass: ["반", "학급"],
  major: ["계열", "이과", "문과"],
  memo: ["메모", "비고", "특이사항", "비고2"],
  remark: ["구분", "체크", "비고", "비고2", "출석", "현장"],
  /** 엑셀 내 강의명 — 강의 일치 확인용(선택) */
  lectureName: ["강의명", "강의", "과목", "수업명"],
};

const PARENT_KEYWORDS = ["부모", "학부모", "보호자", "guardian", "parent", "emergency"];
const STUDENT_KEYWORDS = ["학생", "student"];

function normalizeHeader(s: string): string {
  return String(s ?? "").trim().replace(/\s/g, "")
    .replace(/[！-～]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
    .toLowerCase();
}

/** 헤더 라벨이 특정 필드에 매칭되는지 확인 */
function headerMatches(label: string, key: string): boolean {
  const normalized = normalizeHeader(label);
  if (!normalized || (key === "name" && PARENT_KEYWORDS.some((keyword) => normalized.includes(keyword)))) return false;
  if ((key === "parentPhone" || key === "studentPhone") && ["이름", "성명", "name"].some((word) => normalized.includes(word))) return false;
  const aliases = HEADER_ALIASES[key];
  if (!aliases) return false;
  const labels = EXCEL_HEADERS.filter((h) => h.key === key).map((h) => h.label);
  const allLabels = [...new Set([...aliases, ...labels])];
  return allLabels.some((alias) => {
    const value = normalizeHeader(alias);
    return normalized === value
      || (value.length >= 3 && normalized.includes(value))
      || (value.length >= 2 && normalized.startsWith(value) && normalized.length <= value.length + 4);
  });
}

/** 헤더 인덱스 매핑 (첫 행 기준) — 별칭 포함 */
function buildHeaderMap(headers: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  const used = new Set<number>();
  headers.forEach((header, index) => {
    const label = normalizeHeader(header);
    if (!headerMatches(label, "parentPhone") && !headerMatches(label, "studentPhone")) return;
    const parent = PARENT_KEYWORDS.some((keyword) => label.includes(keyword));
    const student = STUDENT_KEYWORDS.some((keyword) => label.includes(keyword));
    const role = parent && !student ? "parentPhone" : student && !parent ? "studentPhone" : null;
    if (role && map[role] === undefined) {
      map[role] = index;
      used.add(index);
    }
  });
  for (const key of ["parentPhone", "studentPhone"]) {
    if (map[key] !== undefined) continue;
    const index = headers.findIndex((header, i) => !used.has(i) && headerMatches(header, key));
    if (index >= 0) {
      map[key] = index;
      used.add(index);
    }
  }
  headers.forEach((h, i) => {
    const label = String(h ?? "").trim();
    if (!label) return;
    for (const key of Object.keys(HEADER_ALIASES) as (keyof typeof HEADER_ALIASES)[]) {
      if (key === "parentPhone" || key === "studentPhone") continue;
      if (headerMatches(label, key) && map[key] === undefined) {
        map[key] = i;
        break;
      }
    }
  });
  return map;
}

function findStudentHeader(rows: unknown[][]): number {
  const strict = rows.slice(0, 100).findIndex((row) =>
    row.some((cell) => headerMatches(String(cell ?? ""), "name"))
    && row.some((cell) => headerMatches(String(cell ?? ""), "parentPhone") || headerMatches(String(cell ?? ""), "studentPhone"))
  );
  if (strict >= 0) return strict;
  return rows.slice(0, 10).findIndex((row) => {
    const map = buildHeaderMap(row.map((cell) => String(cell ?? "")));
    return map.name !== undefined || map.parentPhone !== undefined || map.studentPhone !== undefined;
  });
}

/** Use the worker's worksheet ranking so preview and the uploaded file refer to the same roster. */
async function readStudentWorksheetRows(file: File): Promise<unknown[][]> {
  const workbook = await readExcelWorkbook(file);
  const activeTab = workbook.views?.[0]?.activeTab ?? 0;
  const sheets = workbook.worksheets.map((sheet, index) => ({
    sheet,
    name: sheet.name,
    active: index === activeTab,
    rows: readWorksheetRows(sheet, { preserveEmptyRows: true, sampleRows: 150 }),
  }));
  const candidates = sheets.flatMap((sheet) => {
    const header = findStudentHeader(sheet.rows);
    if (header < 0) return [];
    const headerRow = sheet.rows[header].map((cell) => String(cell ?? ""));
    const map = buildHeaderMap(headerRow);
    const strict = headerRow.some((cell) => headerMatches(cell, "name"))
      && headerRow.some((cell) => headerMatches(cell, "parentPhone") || headerMatches(cell, "studentPhone"));
    const phoneColumns = new Set<number>();
    let meaningfulRows = 0;
    for (const row of sheet.rows.slice(header + 1, header + 51)) {
      let hasPhone = false;
      row.forEach((cell, index) => {
        if (/^010[0-9]{8}$/.test(toRawPhone(cell))) {
          hasPhone = true;
          phoneColumns.add(index);
        }
      });
      if (hasPhone) meaningfulRows += 1;
    }
    return [{ ...sheet, score: [Number(strict), Number(map.parentPhone !== undefined), Number(map.name !== undefined), meaningfulRows, phoneColumns.size] }];
  });
  candidates.sort((left, right) => {
    for (let index = 0; index < left.score.length; index += 1) {
      if (left.score[index] !== right.score[index]) return right.score[index] - left.score[index];
    }
    return Number(right.active) - Number(left.active);
  });
  const best = candidates[0];
  if (!best) throw new Error("양식이 맞지 않습니다. 첫 100행 안에 이름·전화번호 컬럼을 넣어 주세요.");
  const tied = candidates.filter((candidate) => candidate.score.every((value, index) => value === best.score[index]));
  if (tied.length > 1 && !best.active) {
    throw new Error(`명단으로 보이는 시트가 여러 개입니다. 등록할 시트를 Excel에서 활성화한 뒤 다시 업로드해 주세요: ${tied.map((sheet) => sheet.name).join(", ")}`);
  }
  return readWorksheetRows(best.sheet, { preserveEmptyRows: true });
}

/** 셀 값 → 문자열 */
function cellStr(map: Record<string, number>, row: unknown[], key: ExcelRowKey): string {
  const i = map[key];
  if (i == null) return "";
  const v = row[i];
  return String(v ?? "").trim();
}

/** 헤더에만 있는 키(예: lectureName)용 셀 값 */
function cellStrOptional(map: Record<string, number>, row: unknown[], key: string): string {
  const i = map[key];
  if (i == null) return "";
  const v = (row as unknown[])[i];
  return String(v ?? "").trim();
}

function isKnownTemplateExampleRow(map: Record<string, number>, row: unknown[]): boolean {
  const name = cellStr(map, row, "name");
  const parentPhone = toRawPhone(cellStr(map, row, "parentPhone"));
  const studentPhone = toRawPhone(cellStr(map, row, "studentPhone"));

  return (
    name === "홍길동" &&
    parentPhone === "01087654321" &&
    studentPhone === "01012345678"
  ) || (
    name === "김영희" &&
    parentPhone === "01011112222" &&
    studentPhone === ""
  );
}

function isTemplateExampleRow(map: Record<string, number>, row: unknown[]): boolean {
  return /예시/.test(cellStrOptional(map, row, "remark")) || isKnownTemplateExampleRow(map, row);
}

/**
 * "학교(학년)" 형식 파싱 — 예: 숙명여고(０), 휘문중(3)
 * 전각 숫자 ０→0 변환, 학교명과 학년 분리
 */
function parseSchoolGrade(value: string): { school: string; grade: string } {
  const s = String(value ?? "").trim();
  if (!s) return { school: "", grade: "" };
  const m = s.match(/^(.+?)\(([０-９0-9]+)\s*(?:학년)?\)\s*$/);
  if (!m) return { school: s, grade: "" };
  const school = m[1].trim();
  const gradeFullwidth = m[2].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const grade = gradeFullwidth.replace(/\D/g, "") || "";
  return { school, grade };
}

/** 학교명에서 학교유형 추론 (초등학교/초→ELEMENTARY, 중→MIDDLE, 고→HIGH) */
function inferSchoolType(school: string, fallback: ParsedStudentRow["schoolType"] = "HIGH"): ParsedStudentRow["schoolType"] {
  const s = school.trim();
  if (s.includes("초등학교") || (s.endsWith("초") && !s.includes("고") && !s.includes("중"))) return "ELEMENTARY";
  if (s.includes("고")) return "HIGH";
  if (s.includes("중")) return "MIDDLE";
  return fallback;
}

function parseSchoolTypeFromCell(raw: string): "ELEMENTARY" | "MIDDLE" | "HIGH" | null {
  const u = String(raw ?? "").trim().toUpperCase();
  if (u === "ELEMENTARY" || u === "MIDDLE" || u === "HIGH") return u;
  return null;
}

/**
 * 엑셀 양식 다운로드 — 상단 안내문, 헤더, 예시 행
 */
export async function downloadStudentExcelTemplate(
  mode?: "middle_high" | "elementary_middle",
  customFieldDefinitions: ClientStudentCustomFieldDefinition[] = [],
  studentFirst = false,
): Promise<void> {
  const isElemMode = mode === "elementary_middle";
  const workbook = createWorkbook();
  const customHeaders = customFieldDefinitions
    .filter((definition) => definition.active)
    .map((definition) => definition.label);

  // ── 헤더 & 데이터 구성 ──
  const baseHeaders = isElemMode
    ? ["구분", "이름", "학부모전화번호", "학생전화번호", "성별", "학교", "학년", "반", "메모"]
    : ["구분", "이름", "학부모전화번호", "학생전화번호", "성별", "학교", "학년", "반", "계열", "메모"];
  const headers = [...baseHeaders, ...customHeaders];
  const baseExampleRow1 = isElemMode
    ? ["예시", "홍길동", "01087654321", "01012345678", "M", "한빛초등학교", "3", "2", ""]
    : ["예시", "홍길동", "01087654321", "01012345678", "M", "한국고등학교", "1", "3", "이과", ""];
  const baseExampleRow2 = isElemMode
    ? ["예시", "김영희", "01011112222", "", "F", "서울중학교", "2", "1", ""]
    : ["예시", "김영희", "01011112222", "", "F", "서울중학교", "2", "1", "", ""];
  const exampleRow1 = [...baseExampleRow1, ...customHeaders.map(() => "")];
  const exampleRow2 = [...baseExampleRow2, ...customHeaders.map(() => "")];

  const schoolHint = isElemMode ? "학교 입력 시 초/중 자동 판별" : "학교 입력 시 고/중 자동 판별";
  const guide = [
    ["학생 일괄 등록 양식"],
    [""],
    ["작성 안내"],
    [studentFirst ? "  이름과 학생전화번호 필수 (휴대폰이 없으면 학생전화번호를 비우고 학부모전화번호 입력)" : "  필수 항목: 이름, 학부모전화번호 (나머지는 선택)"],
    ["  학생전화번호가 있으면 학생 아이디로 사용됩니다. 없으면 자동 부여."],
    ["  신규 학생·학부모 계정 비밀번호는 업로드할 때 직접 입력하거나 안전한 임시 비밀번호 생성을 선택합니다."],
    [`  성별: M(남) 또는 F(여)  |  ${schoolHint}`],
    ["  구분이 '예시'인 행은 등록되지 않습니다. 실제 학생 행은 구분을 비워두세요."],
    [""],
  ];

  const data = [...guide, headers, exampleRow1, exampleRow2];
  const baseWidths = isElemMode
    ? [8, 10, 16, 16, 6, 14, 6, 6, 16]
    : [8, 10, 16, 16, 6, 14, 6, 6, 8, 16];
  const widths = [...baseWidths, ...customHeaders.map(() => 14)];
  const sheet = addArrayWorksheet(workbook, "학생목록", data, widths);

  // ── 셀 스타일 (xlsx 기본 지원 범위) ──
  sheet.mergeCells(1, 1, 1, headers.length); // 제목
  sheet.mergeCells(3, 1, 3, headers.length); // "작성 안내"
  // 안내문 행 병합 (각 행)
  for (let r = 3; r <= 7; r++) {
    sheet.mergeCells(r + 1, 1, r + 1, headers.length);
  }
  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.getRow(10).font = { bold: true };

  await downloadWorkbook(workbook, "학생_일괄등록_양식.xlsx");
}

/** parseStudentExcel 반환 타입 — 강의명은 엑셀 내 컬럼/첫 행에서 추출(선택) */
export interface ParseStudentExcelResult {
  rows: ParsedStudentRow[];
  issues?: { row: number; name: string; reason: string }[];
  /** 엑셀에 적힌 강의명(강의 일치 확인용). 없으면 undefined */
  lectureNameFromExcel?: string;
}

/**
 * 엑셀 파일 파싱 → 학생 행 + 엑셀 강의명(있을 경우)
 */
export async function parseStudentExcel(file: File, validateProfile = true, studentFirst = false): Promise<ParseStudentExcelResult> {
  try {
        const rows = await readStudentWorksheetRows(file);
        if (!rows.length) {
          throw new Error("데이터가 없습니다.");
        }
        // 헤더 행 찾기 — 이름 + (학생전화 또는 학부모전화) 포함된 첫 행
        const hasName = (r: unknown[]) =>
          (r || []).some((c) => headerMatches(String(c ?? ""), "name"));
        const hasPhone = (r: unknown[]) =>
          (r || []).some(
            (c) => headerMatches(String(c ?? ""), "studentPhone") || headerMatches(String(c ?? ""), "parentPhone")
          );
        let headerRowIndex = -1;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i] as unknown[];
          if (hasName(row) && hasPhone(row)) {
            headerRowIndex = i;
            break;
          }
        }
        if (headerRowIndex < 0) {
          throw new Error("양식이 맞지 않습니다. 이름·전화번호 컬럼이 있는 행을 찾을 수 없습니다.");
        }
        const headerRow = rows[headerRowIndex] as string[];
        const map = buildHeaderMap(headerRow);
        if (studentFirst && (map.studentPhone === undefined ||
          !STUDENT_KEYWORDS.some(word => normalizeHeader(headerRow[map.studentPhone]).includes(word)))) {
          throw new Error("‘학생전화번호’ 열이 필요합니다. 휴대폰이 없는 학생은 번호 칸만 비워 주세요.");
        }

        // 엑셀 강의명: (1) 헤더 위 행에서 "강의명"/"강의" 라벨 옆 셀 (2) 강의명 컬럼의 첫 값
        let lectureNameFromExcel: string | undefined;
        for (let r = 0; r < headerRowIndex; r++) {
          const row = rows[r] as unknown[];
          const arr = row ?? [];
          for (let c = 0; c < arr.length - 1; c++) {
            const label = String(arr[c] ?? "").trim();
            const next = String(arr[c + 1] ?? "").trim();
            if (
              (normalizeHeader(label) === "강의명" || normalizeHeader(label) === "강의") &&
              next
            ) {
              lectureNameFromExcel = next;
              break;
            }
          }
          if (lectureNameFromExcel) break;
        }

        const result: ParsedStudentRow[] = [];
        const issues: NonNullable<ParseStudentExcelResult["issues"]> = [];
        for (let r = headerRowIndex + 1; r < rows.length; r++) {
          const row = rows[r] as unknown[];
          if (isTemplateExampleRow(map, row)) continue;
          if (!lectureNameFromExcel && map["lectureName"] != null) {
            const v = cellStrOptional(map, row, "lectureName");
            if (v) lectureNameFromExcel = v;
          }
          const name = cellStr(map, row, "name");
          const rawStudent = toRawPhone(cellStr(map, row, "studentPhone"));
          let studentPhone = rawStudent;
          const parentPhone = toRawPhone(cellStr(map, row, "parentPhone"));
          let usesIdentifier = false;

          if (!name && !rawStudent && !parentPhone) continue;
          const reason = !name
            ? "학생 이름을 입력해 주세요."
            : studentFirst && (rawStudent || cellStr(map, row, "studentPhone").trim()) && !/^010[0-9]{8}$/.test(rawStudent)
              ? "학생 전화번호를 010 포함 11자리로 입력해 주세요."
            : studentFirst && rawStudent && rawStudent === parentPhone
              ? "학생 휴대폰이 없으면 학부모 번호만 입력해 주세요."
            : (!studentFirst || !rawStudent || cellStr(map, row, "parentPhone").trim()) && !/^010[0-9]{8}$/.test(parentPhone)
              ? "학부모 전화번호가 없거나 형식이 잘못되었습니다(010 포함 11자리)."
              : rawStudent && !/^(?:010)?[0-9]{8}$/.test(rawStudent)
                ? "학생 전화번호는 비우거나 010 포함 11자리로 입력해 주세요."
                : "";
          if (reason) {
            issues.push({ row: r + 1, name: name || "(이름 없음)", reason });
            continue;
          }

          // 8자리 숫자만 있으면 식별자(010+8자리)로 해석
          if (rawStudent.length === 8 && /^\d{8}$/.test(rawStudent)) {
            studentPhone = `010${rawStudent}`;
            usesIdentifier = true;
          }
          // 학생 전화 없을 때: 학부모 전화 8자리로 OMR 식별 (백엔드에서 처리)
          else if (!studentPhone) {
            studentPhone = "";
            usesIdentifier = true;
          }
          if (studentPhone === parentPhone) {
            studentPhone = "";
            usesIdentifier = true;
          }

          const schoolCell = cellStr(map, row, "school");
          const gradeCell = cellStr(map, row, "grade");
          const { school: parsedSchool, grade: parsedGrade } = parseSchoolGrade(schoolCell);
          const school = parsedSchool || schoolCell; // 학교(학년) 파싱 결과 또는 원본
          let grade = (parsedGrade || gradeCell).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
            .replace(/^([+-]?[0-9]+)\s*학년$/, "$1").trim();
          const schoolTypeCell = cellStr(map, row, "schoolType");
          const explicitSchoolType = parseSchoolTypeFromCell(schoolTypeCell);
          if (schoolTypeCell && !explicitSchoolType) {
            issues.push({ row: r + 1, name, reason: "학교유형은 ELEMENTARY, MIDDLE, HIGH 중 하나로 입력해 주세요." });
            continue;
          }
          const schoolType = inferSchoolType(school, explicitSchoolType || "HIGH");
          const genderRaw = cellStr(map, row, "gender").toUpperCase();
          const gender = ({ M: "M", MALE: "M", 남: "M", 남자: "M", 남성: "M",
            F: "F", FEMALE: "F", 여: "F", 여자: "F", 여성: "F" } as Record<string, string>)[genderRaw] || "";
          let profileError = "";
          if (grade) {
            if (!/^[+-]?[0-9]+$/.test(grade)) profileError = "학년은 정수 또는 N학년 형식으로 입력해 주세요.";
            else if (Number(grade) < 1 || Number(grade) > (schoolType === "ELEMENTARY" ? 6 : 3)) {
              profileError = "학년은 초등 1~6, 중등·고등 1~3 범위로 입력해 주세요.";
            } else grade = String(Number(grade));
          }
          if (!profileError && genderRaw && !gender) profileError = "성별은 M/F, 남자/여자 또는 공란으로 입력해 주세요.";
          if (profileError && validateProfile) {
            issues.push({ row: r + 1, name, reason: profileError });
            continue;
          }

          result.push({
            name,
            gender,
            studentPhone,
            parentPhone,
            usesIdentifier,
            schoolType,
            school,
            grade,
            schoolClass: cellStr(map, row, "schoolClass"),
            major: cellStr(map, row, "major"),
            memo: cellStr(map, row, "memo"),
          });
        }
        return { rows: result, issues, lectureNameFromExcel: lectureNameFromExcel || undefined };
  } catch (err) {
    throw err instanceof Error ? err : new Error("파일 파싱 실패");
  }
}

// ========== 차시 수강생 엑셀 (이름·전화 매칭 + N차시 출결 컬럼) ==========

/** 차시 수강생 엑셀 한 행 — 이름·학부모전화로 매칭, 선택 차시 출결 값 */
export interface SessionEnrollParsedRow {
  name: string;
  parentPhone: string;
  /** 차시 order → 셀 값 (출, 영상, 결 등) */
  sessionAttendance: Record<number, string>;
}

/** 헤더에서 "N차시" 컬럼 인덱스 → order 매핑 (1차시→1, 2차시→2, …) */
function buildSessionColumnMap(headerRow: string[]): Record<number, number> {
  const map: Record<number, number> = {};
  headerRow.forEach((label, i) => {
    const s = String(label ?? "").trim();
    const m = s.match(/^제?\s*(\d+)\s*차시$/) || s.match(/^(\d+)\s*차시$/);
    if (m) {
      const order = parseInt(m[1], 10);
      if (Number.isFinite(order)) map[order] = i;
    }
  });
  return map;
}

/** 출결 셀 값 → API status (출/출석/현장→PRESENT, 영상/온라인→ONLINE 등) */
export function mapAttendanceCellToStatus(cell: string): string | null {
  const s = String(cell ?? "").trim();
  if (!s) return null;
  const n = s.replace(/\s/g, "");
  if (/^(출|출석|현장|O|○|ㅇ)$/i.test(n)) return "PRESENT";
  if (/^(영상|온라인|VOD|V)$/i.test(n)) return "ONLINE";
  if (/^(결|결석|X|×|ㄴ)$/i.test(n)) return "ABSENT";
  if (/^(지각|L)$/i.test(n)) return "LATE";
  if (/^(보강|B)$/i.test(n)) return "SUPPLEMENT";
  if (/^(조퇴|E)$/i.test(n)) return "EARLY_LEAVE";
  if (/^(출튀|R)$/i.test(n)) return "RUNAWAY";
  if (/^(자료|M)$/i.test(n)) return "MATERIAL";
  if (/^(부재|I)$/i.test(n)) return "INACTIVE";
  if (/^(탈퇴|S)$/i.test(n)) return "SECESSION";
  return null;
}

/**
 * 차시 수강생 엑셀 파싱 — 학생 도메인 엑셀과 동일하게 이름·학부모전화 컬럼 찾고,
 * 추가로 "N차시" 컬럼에서 출결 값 수집. 양식이 달라도 이름+전화 있으면 처리.
 */
export async function parseSessionEnrollExcel(file: File): Promise<SessionEnrollParsedRow[]> {
  try {
        const rows = await readStudentWorksheetRows(file);
        if (!rows.length) {
          throw new Error("데이터가 없습니다.");
        }
        const hasName = (r: unknown[]) =>
          (r || []).some((c) => headerMatches(String(c ?? ""), "name"));
        const hasPhone = (r: unknown[]) =>
          (r || []).some(
            (c) =>
              headerMatches(String(c ?? ""), "studentPhone") ||
              headerMatches(String(c ?? ""), "parentPhone")
          );
        let headerRowIndex = -1;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i] as unknown[];
          if (hasName(row) && hasPhone(row)) {
            headerRowIndex = i;
            break;
          }
        }
        if (headerRowIndex < 0) {
          throw new Error("양식이 맞지 않습니다. 이름·전화번호 컬럼이 있는 행을 찾을 수 없습니다.");
        }
        const headerRow = rows[headerRowIndex] as string[];
        const map = buildHeaderMap(headerRow);
        const sessionColMap = buildSessionColumnMap(headerRow);
        const result: SessionEnrollParsedRow[] = [];
        for (let r = headerRowIndex + 1; r < rows.length; r++) {
          const row = rows[r] as unknown[];
          if (isTemplateExampleRow(map, row)) continue;
          const name = cellStr(map, row, "name");
          const parentPhone = toRawPhone(cellStr(map, row, "parentPhone"));
          if (!parentPhone || parentPhone.length !== 11 || !parentPhone.startsWith("010")) {
            if (!name) continue;
          }
          if (!name && !parentPhone) continue;
          const sessionAttendance: Record<number, string> = {};
          for (const [orderStr, colIndex] of Object.entries(sessionColMap)) {
            const order = parseInt(orderStr, 10);
            const v = row[colIndex];
            const cell = String(v ?? "").trim();
            if (cell) sessionAttendance[order] = cell;
          }
          result.push({
            name: name.trim(),
            parentPhone: parentPhone || "",
            sessionAttendance,
          });
        }
        return result;
  } catch (err) {
    throw err instanceof Error ? err : new Error("파일 파싱 실패");
  }
}

/** 목록에서 선택한 학생 내보내기용 행 타입 */
export interface StudentExportRow {
  name: string;
  parentPhone: string | null;
  studentPhone: string | null;
  school: string | null;
  grade: number | null;
  schoolClass: string | null;
  major: string | null;
  gender: string | null;
  omrCode: string;
  registeredAt: string | null;
  tags: { name: string }[];
  customFields?: StudentCustomFieldValues;
}

export interface StudentInitialPasswordCredential {
  name: string;
  login_id: string;
  password: string;
}

/** 학생별 랜덤 초기 비밀번호 목록 다운로드. 워커 완료 직후 한 번만 호출한다. */
export async function downloadStudentInitialPasswordCredentials(
  credentials: StudentInitialPasswordCredential[],
): Promise<void> {
  if (!credentials.length) return;
  await downloadArrayWorksheet({
    filename: `학생_초기비밀번호_${new Date().toISOString().slice(0, 10)}.xlsx`,
    sheetName: "초기비밀번호",
    rows: [
      ["이름", "학생 아이디", "초기 비밀번호"],
      ...credentials.map((credential) => [
        credential.name,
        credential.login_id,
        credential.password,
      ]),
    ],
    columnWidths: [14, 18, 16],
  });
}

/** 선택한 학생 목록을 엑셀로 다운로드 */
export async function downloadStudentsExcel(
  rows: StudentExportRow[],
  filename = "학생목록.xlsx",
  customFieldDefinitions: ClientStudentCustomFieldDefinition[] = [],
): Promise<void> {
  const activeCustomFields = customFieldDefinitions.filter((definition) => definition.active);
  const headers = [
    "이름",
    "학부모 전화",
    "학생 전화",
    "학교",
    "학년",
    "반",
    "계열",
    "성별",
    "식별코드",
    "등록일",
    "태그",
    ...activeCustomFields.map((definition) => definition.label),
  ];
  const genderLabel = (g: string | null) => (g === "M" ? "남자" : g === "F" ? "여자" : g ?? "");
  const data = [
    headers,
    ...rows.map((r) => [
      r.name ?? "",
      r.parentPhone ?? "",
      r.studentPhone ?? "",
      r.school ?? "",
      r.grade != null ? `${r.grade}학년` : "",
      r.schoolClass ?? "",
      r.major ?? "",
      genderLabel(r.gender),
      r.omrCode ?? "",
      r.registeredAt ?? "",
      (r.tags ?? []).map((t) => t.name).join(", "),
      ...activeCustomFields.map((definition) => r.customFields?.[definition.key] ?? ""),
    ]),
  ];
  await downloadArrayWorksheet({
    filename,
    sheetName: "학생목록",
    rows: data,
    columnWidths: headers.map((_, i) => (i === 0 ? 12 : i === 9 ? 18 : 14)),
  });
}
