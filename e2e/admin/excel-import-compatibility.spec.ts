import ExcelJS from "exceljs";
import JSZip from "jszip";
import { File as NodeFile } from "node:buffer";

import { expect, test } from "../fixtures/strictTest";
import { loadImportWorkbook, MAX_IMPORT_BYTES } from "../../src/shared/utils/excelImport";
import { readFirstWorksheetRows } from "../../src/shared/utils/excelWorkbook";
import { parseStudentExcel, schoolLevelSummary, studentExcelPasswordOptions } from "../../src/shared/product/students/studentExcel";
import { normalizeExcelPhone } from "../../src/shared/utils/excelPhone";
import { readWorksheetRows } from "../../src/shared/utils/excelWorkbook";

test("전화 관계표시는 허용된 한쪽 라벨과 단일 번호만 정규화한다", () => {
  const labels = ["부", "모", "아버지", "어머니", "아빠", "엄마", "부친", "모친", "부모", "학부모", "보호자", "학생", "본인", "father", "MOTHER", "parent", "guardian"];
  for (const label of labels) {
    for (const wrapped of [label, `(${label})`, `[${label}]`, `( ${label} )`, `[ ${label} ]`]) {
      for (const input of [`${wrapped}: 010-1234-5678`, `010-1234-5678 ${wrapped}`]) {
        expect(normalizeExcelPhone(input), input).toBe("01012345678");
      }
    }
  }
  for (const input of ["０１０－１２３４－５６７８（부）", "010–1234−5678", "010.1234.5678", "10 1234 5678", "(010)1234-5678", "0101234-5678", "010-12345678", "(010)-12345678", 1012345678]) {
    expect(normalizeExcelPhone(input), String(input)).toBe("01012345678");
  }
  expect(normalizeExcelPhone("12345678")).toBe("12345678");
  expect(normalizeExcelPhone("")).toBe("");
  for (const input of ["abc01012345678", "01012345678abc", "부 01012345678 모", "01012345678/01087654321", "01012345678 01087654321", "0101234567.8", "1012345678.0", "1.012345678e9", 1012345678.5, "010-12-345678", "010--1234-5678", "010..1234.5678", "010(1234)5678", "01012345678(미확인)", "01012345678(부)(모)"]) {
    expect(normalizeExcelPhone(input), String(input)).not.toMatch(/^(?:010[0-9]{8}|[0-9]{8})$/);
    expect(normalizeExcelPhone(input)).not.toBe("");
  }
});

test("행 수와 활성 여부가 달라도 여러 명단이면 직접 선택한다", async () => {
  const workbook = new ExcelJS.Workbook();
  for (const count of [50, 60]) {
    const sheet = workbook.addWorksheet(`명단${count}`);
    sheet.addRow(["이름", "학부모전화번호"]);
    for (let i = 0; i < count; i += 1) sheet.addRow([`학생${count}-${i}`, "01012345678"]);
  }
  const file = new NodeFile([await workbook.xlsx.writeBuffer()], "명단선택.xlsx") as unknown as File;
  await expect(parseStudentExcel(file)).rejects.toThrow("시트가 여러 개");
  const parsed = await parseStudentExcel(file, true, false, async (names) => {
    expect(names).toEqual(["명단50", "명단60"]);
    return names[0];
  });
  expect(parsed.worksheetName).toBe("명단50");
  expect(parsed.rows).toHaveLength(50);
  expect(parsed.rows[0].name).toBe("학생50-0");
});

test("100번째 행의 헤더도 선택 대상에 포함한다", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("적은명단").addRows([["이름", "학부모전화번호"], ["적은학생", "01012345678"]]);
  const sheet = workbook.addWorksheet("뒤쪽헤더");
  sheet.getRow(100).values = ["이름", "학부모전화번호"];
  for (let i = 0; i < 5; i += 1) sheet.addRow([`선택학생${i}`, "01012345678"]);
  const parsed = await parseStudentExcel(new NodeFile([await workbook.xlsx.writeBuffer()], "뒤쪽헤더.xlsx") as unknown as File,
    true, false, async (names) => names[1]);
  expect(parsed.rows).toHaveLength(5);
  expect(parsed.rows[0].name).toBe("선택학생0");
});

test("숨김 명단을 제외하고 학부모 번호가 있는 행만 학부모 비밀번호 방식을 확인한다", async () => {
  const workbook = new ExcelJS.Workbook();
  const roster = workbook.addWorksheet("현재");
  roster.addRows([
    ["이름", "학생전화번호", "학부모전화번호", "학교"],
    ["현재학생", "01012345678", "", "고양중학교"],
    ["학생", "01066779988", "01023456789", "중앙고등학교"],
  ]);
  for (const state of ["hidden", "veryHidden"] as const) {
    workbook.addWorksheet(state, { state }).addRows([
      ["이름", "학생전화번호", "학부모전화번호"],
      ["이전학생", "01033334444", "01022223333"],
    ]);
  }
  const file = new NodeFile([await workbook.xlsx.writeBuffer()], "현재.xlsx") as unknown as File;
  const parsed = await parseStudentExcel(file, true, true);
  expect(parsed.worksheetName).toBe("현재");
  expect(parsed.rows.map((row) => row.schoolType)).toEqual(["MIDDLE", "HIGH"]);
  expect(studentExcelPasswordOptions(parsed.rows, true)).toMatchObject({
    studentPhoneAvailable: true, skipParent: false, parentPhoneAvailable: true, parentAccountRowCount: 1,
  });
  expect(studentExcelPasswordOptions(parsed.rows.slice(0, 1), true).skipParent).toBe(true);
});

test("병합된 연락처는 복사하지 않고 셀 위치를 알려 준다", async () => {
  const workbook = new ExcelJS.Workbook();
  const roster = workbook.addWorksheet("학생목록");
  roster.addRows([
    ["작성 안내"],
    ["이름", "학생전화번호", "학부모전화번호"],
    ["학생1", "01012345678", "01023456789"],
    ["학생2", "01066779988", ""],
  ]);
  roster.mergeCells("A1:C1");
  roster.mergeCells("C3:C4");
  const file = async () => new NodeFile([await workbook.xlsx.writeBuffer()], "병합.xlsx") as unknown as File;
  for (const studentFirst of [true, false]) {
    await expect(parseStudentExcel(await file(), true, studentFirst)).rejects.toThrow(/학생목록.*C3.*병합/);
  }
  roster.unMergeCells("C3:C4");
  roster.getCell("C4").value = "01023456789";
  expect((await parseStudentExcel(await file())).rows).toHaveLength(2);
});

test("관계표시 전화는 등록하고 소수·복수 번호 행은 위치를 보존해 수정한다", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("학생목록");
  sheet.addRows([
    ["이름", "학부모전화번호", "학생전화번호"],
    ["보호자표시", "010-0000-0000(부)", ""],
    ["전각표시", "（어머니）：０１０－１２３４－５６７８", "８７６５４３２１"],
    ["소수오류", "0101234567.8", ""],
    ["복수오류", "01012345678 / 01087654321", ""],
  ]);
  const parsed = await parseStudentExcel(new NodeFile([await workbook.xlsx.writeBuffer()], "관계표시.xlsx") as unknown as File);
  expect(parsed.rows.map((row) => row.parentPhone)).toEqual(["01000000000", "01012345678"]);
  expect(parsed.rows[1]).toMatchObject({ studentPhone: "01087654321", usesIdentifier: true });
  expect(parsed.issues?.map((issue) => issue.row)).toEqual([4, 5]);
});

test("희소 시트는 빈 셀을 생성하지 않고 실제 행 번호와 256열 경계를 유지한다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("희소");
  sheet.getCell("A1").value = "이름";
  sheet.getCell(100, 256).value = "마지막";
  const before = sheet.getRow(1).cellCount;
  const rows = readWorksheetRows(sheet, { preserveEmptyRows: true });
  expect(rows).toHaveLength(100);
  expect(rows[1]).toEqual([]);
  expect(rows[99][255]).toBe("마지막");
  expect(sheet.getRow(1).cellCount).toBe(before);
  expect(sheet.findRow(2)).toBeUndefined();
  sheet.getCell(101, 257).value = "초과";
  expect(() => readWorksheetRows(sheet)).toThrow(/256열/);
});

const WORKBOOK_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const HANCOM_XLSX_MIME = "application/haansoftxlsx";
const MAX_OOXML_XML_MEMBER_CHARS = 16 * 1024 * 1024;
const MAX_OOXML_XML_TOTAL_CHARS = 32 * 1024 * 1024;

test("학교명이 없는 초등 영재반도 학교급을 보존하고 중·고등 학년 오류는 그대로 알린다", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("명단");
  sheet.addRows([
    ["이름", "학부모 전화", "학교급", "학교", "학년"],
    ["저학년", "01070000001", "초등", "", 2],
    ["고학년", "01070000002", "", "", "６학년"],
    ["기존명단", "01070000003", "", "", 3],
    ["중등오류", "01070000004", "중등", "", 4],
    ["고등오류", "01070000005", "HIGH", "", 5],
    ["학교우선", "01070000006", "고등", "가상초", 6],
    ["영문유형", "01070000007", "ELEMENTARY", "", 1],
    ["학교명모호", "01070000008", "", "가상학교", 6],
    ["유형오류", "01070000009", "초증", "", 6],
    ["학년오류", "01070000010", "", "", 7],
    ["중학생", "01070000011", "중등", "", 2],
  ]);
  const parsed = await parseStudentExcel(new NodeFile(
    [await workbook.xlsx.writeBuffer()], "초중고.xlsx",
  ) as unknown as File);
  expect(parsed.rows.map(({ schoolType, grade, school }) => [schoolType, grade, school])).toEqual([
    ["ELEMENTARY", "2", ""], ["ELEMENTARY", "6", ""], ["HIGH", "3", ""],
    ["ELEMENTARY", "6", "가상초"], ["ELEMENTARY", "1", ""], ["MIDDLE", "2", ""],
  ]);
  expect(parsed.issues?.map((issue) => issue.row)).toEqual([5, 6, 9, 10, 11]);
  expect(schoolLevelSummary(parsed.rows)).toBe("초등 4명 · 중등 1명 · 고등 1명");
});

test("학생 내보내기 학년·성별을 다시 읽고 잘못된 행은 수정 후 복구한다", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("학생목록");
  sheet.addRows([
    ["이름", "학부모 전화", "학교", "학년", "성별"],
    ["정상학생", "01070000001", "테스트중", "２ 학년", "여자"],
    ["학년오류", "01070000002", "테스트고", "4", "M"],
    ["성별오류", "01070000003", "테스트중", "3", "Mystery"],
  ]);
  const read = async (validateProfile = true) => parseStudentExcel(new NodeFile(
    [await workbook.xlsx.writeBuffer()], "학생목록.xlsx",
  ) as unknown as File, validateProfile);
  const parsed = await read();
  expect(parsed.rows).toHaveLength(1);
  expect(parsed.rows[0]).toMatchObject({ grade: "2", gender: "F", schoolType: "MIDDLE" });
  expect(parsed.issues?.map((issue) => issue.row)).toEqual([3, 4]);
  expect((await read(false)).rows).toHaveLength(3); // Enrollment only matches an existing name/phone.
  sheet.getCell("D3").value = "1학년";
  sheet.getCell("E4").value = "남자";
  const corrected = await read();
  expect(corrected.issues).toEqual([]);
  expect(corrected.rows).toHaveLength(3);
  expect(corrected.rows[1].grade).toBe("1");
  expect(corrected.rows[2].gender).toBe("M");
});

async function createStandardWorkbook(): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("학생목록");
  worksheet.addRows([
    ["이름", "학부모전화번호"],
    ["합성학생", "01012345678"],
  ]);
  return workbook.xlsx.writeBuffer();
}

// Fully synthetic OOXML: default-namespace drawings are valid but ExcelJS 4.x
// expects an xdr-prefixed drawing model, even when only worksheet cells are read.
async function withSyntheticChart(source: ArrayBuffer, sheetName: string): Promise<ArrayBuffer> {
  const archive = await JSZip.loadAsync(source);
  const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  const drawingNamespace = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
  const chartNamespace = "http://schemas.openxmlformats.org/drawingml/2006/chart";
  const sheet = archive.file("xl/worksheets/sheet1.xml")!;
  archive.file(sheet.name, (await sheet.async("string")).replace(/<\/(?:x:)?worksheet>/,
    closing => `<drawing xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${relationships}" r:id="chartDrawing"/>${closing}`));
  const sheetRels = "xl/worksheets/_rels/sheet1.xml.rels";
  const existingRels = await archive.file(sheetRels)?.async("string")
    ?? `<Relationships xmlns="${packageRelationships}"></Relationships>`;
  archive.file(sheetRels, existingRels.replace("</Relationships>",
    `<Relationship Id="chartDrawing" Type="${relationships}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`));
  archive.file("xl/drawings/drawing1.xml", `<wsDr xmlns="${drawingNamespace}">
    <oneCellAnchor><from><col>8</col><colOff>0</colOff><row>0</row><rowOff>0</rowOff></from>
    <ext cx="3600000" cy="2400000"/><graphicFrame macro=""><nvGraphicFramePr>
    <cNvPr id="1" name="Synthetic chart"/><cNvGraphicFramePr/></nvGraphicFramePr>
    <xfrm><off x="0" y="0"/><ext cx="0" cy="0"/></xfrm>
    <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="${chartNamespace}">
    <c:chart xmlns:c="${chartNamespace}" xmlns:r="${relationships}" r:id="chart1"/>
    </a:graphicData></a:graphic></graphicFrame><clientData/></oneCellAnchor></wsDr>`);
  archive.file("xl/drawings/_rels/drawing1.xml.rels", `<Relationships xmlns="${packageRelationships}">
    <Relationship Id="chart1" Type="${relationships}/chart" Target="../charts/chart1.xml"/></Relationships>`);
  archive.file("xl/charts/chart1.xml", `<chartSpace xmlns="${chartNamespace}"><chart><plotArea><layout/>
    <pieChart><varyColors val="0"/><ser><idx val="0"/><order val="0"/>
    <val><numRef><f>'${sheetName}'!$B$1</f></numRef></val></ser></pieChart>
    </plotArea><plotVisOnly val="1"/></chart></chartSpace>`);
  const types = archive.file("[Content_Types].xml")!;
  archive.file(types.name, (await types.async("string")).replace("</Types>",
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'));
  return archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

test("차트가 있어도 원본을 바꾸지 않고 셀 타입·수식·병합·하이퍼링크를 읽는다", async () => {
  const original = new ExcelJS.Workbook();
  const sheet = original.addWorksheet("Cells");
  sheet.getCell("A1").value = "합성 셀";
  sheet.getCell("B1").value = 12.25;
  sheet.getCell("C1").value = true;
  sheet.getCell("D1").value = new Date("2026-01-02T00:00:00Z");
  sheet.getCell("D1").numFmt = "yyyy-mm-dd";
  sheet.getCell("E1").value = { formula: "B1*2", result: 24.5 };
  sheet.getCell("F1").value = { text: "합성 링크", hyperlink: "https://example.invalid/synthetic" };
  sheet.mergeCells("G1:H1");
  sheet.getCell("G1").value = "병합";
  const plain = await original.xlsx.writeBuffer();
  const chart = await withSyntheticChart(plain, "Cells");
  await expect(new ExcelJS.Workbook().xlsx.load(chart)).rejects.toThrow(/anchors/);
  for (const source of [plain, chart]) {
    const before = Buffer.from(source).toString("base64");
    const loaded = await loadImportWorkbook(source);
    for (const column of ["A", "B", "C", "D", "E", "F", "G", "H"]) {
      expect(loaded.worksheets[0].getCell(`${column}1`).value).toEqual(sheet.getCell(`${column}1`).value);
    }
    expect(loaded.worksheets[0].model.merges).toEqual(["G1:H1"]);
    const rows = await readFirstWorksheetRows(new NodeFile([source], "synthetic-chart.xlsx") as unknown as File);
    expect(rows[0]).toEqual(["합성 셀", 12.25, true, sheet.getCell("D1").value, 24.5, "합성 링크", "병합", "병합"]);
    expect(Buffer.from(source).toString("base64")).toBe(before);
  }
});

test("차트 셀 읽기는 기존 비표준 OOXML 복구 경로에도 적용한다", async () => {
  const source = await withSyntheticChart(await createNonstandardWorkbook(), "학생목록");
  const loaded = await loadImportWorkbook(source);
  expect(loaded.worksheets[0].getCell("A2").value).toBe("합성학생");
  expect(loaded.worksheets[0].getCell("B2").value).toBe("01012345678");
});

test("차트 투영 전에 제거 대상 drawing XML·관계의 위험 선언과 크기도 검사한다", async () => {
  const source = await withSyntheticChart(await createStandardWorkbook(), "학생목록");
  for (const name of ["xl/drawings/drawing1.xml", "xl/drawings/_rels/drawing1.xml.rels"]) {
    const archive = await JSZip.loadAsync(source);
    const xml = await archive.file(name)!.async("string");
    archive.file(name, '<!DOCTYPE wsDr [<!ENTITY probe SYSTEM "file:///synthetic-secret">]>' + xml);
    await expect(loadImportWorkbook(await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })))
      .rejects.toThrow("엑셀 파일의 내부 구조를 읽을 수 없습니다");
  }
  const oversized = await JSZip.loadAsync(source);
  oversized.file("xl/drawings/drawing1.xml", "x".repeat(MAX_OOXML_XML_MEMBER_CHARS + 1));
  await expect(loadImportWorkbook(await oversized.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })))
    .rejects.toThrow("엑셀 파일의 내부 구조를 읽을 수 없습니다");
});

async function mutateStandardWorkbookXml(
  entryName: string,
  mutate: (xml: string) => string,
): Promise<ArrayBuffer> {
  const archive = await JSZip.loadAsync(await createStandardWorkbook());
  const entry = archive.file(entryName);
  const xml = entry ? await entry.async("string") : "<?xml version=\"1.0\"?><sst/>";
  archive.file(entryName, mutate(xml));
  return archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

async function createAggregateOversizedWorkbook(): Promise<ArrayBuffer> {
  const archive = await JSZip.loadAsync(await createStandardWorkbook());
  const memberPayload = "x".repeat(Math.floor(MAX_OOXML_XML_TOTAL_CHARS / 3) + 1);
  for (const index of [1, 2, 3]) {
    archive.file(`customXml/aggregate-${index}.xml`, `<root>${memberPayload}</root>`);
  }
  return archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

async function createNonstandardWorkbook(): Promise<ArrayBuffer> {
  const source = await createStandardWorkbook();
  const archive = await JSZip.loadAsync(source);
  const entry = archive.file("[Content_Types].xml");
  if (!entry) throw new Error("테스트 XLSX에 [Content_Types].xml이 없습니다.");

  const contentTypes = await entry.async("string");
  const withoutWorkbookOverride = contentTypes.replace(
    /<Override\b[^>]*PartName=["']\/xl\/workbook\.xml["'][^>]*\/>/i,
    "",
  );
  const nonstandard = withoutWorkbookOverride.replace(
    /<Default\b([^>]*\bExtension=["']xml["'][^>]*)\bContentType=["'][^"']+["']([^>]*)\/>/i,
    `<Default$1 ContentType="${WORKBOOK_CONTENT_TYPE}"$2/>`,
  );
  archive.file("[Content_Types].xml", nonstandard);

  for (const [entryName, entry] of Object.entries(archive.files)) {
    if (entry.dir || !/^xl\/(?:workbook|styles|sharedStrings|worksheets\/[^/]+)\.xml$/i.test(entryName)) {
      continue;
    }
    const xml = await entry.async("string");
    if (!/xmlns=["']http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main["']/i.test(xml)) {
      continue;
    }
    archive.file(
      entryName,
      xml
        .replace(
          /xmlns=["']http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main["']/i,
          'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
        )
        .replace(/<([/]?)([A-Za-z][\w.-]*)(?=[\s>/])/g, "<$1x:$2"),
    );
  }
  return archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

async function createHanCellShapedWorkbook(options: {
  xxe?: boolean;
  oversized?: boolean;
} = {}): Promise<ArrayBuffer> {
  const archive = await JSZip.loadAsync(await createStandardWorkbook());
  const entry = archive.file("docProps/app.xml");
  if (!entry) throw new Error("테스트 XLSX에 docProps/app.xml이 없습니다.");
  const appXml = await entry.async("string");
  const prefixed = appXml
    .replace(
      /<Properties\b([^>]*)xmlns=["']http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/extended-properties["']([^>]*)>/i,
      '<ep:Properties$1xmlns:ep="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"$2>',
    )
    .replace(/<\/Properties>/i, "</ep:Properties>")
    .replace(/<([/]?)(Application|AppVersion|Company)(?=[\s>])/g, "<$1ep:$2");
  const withPayload = options.oversized
    ? prefixed.replace("</ep:Properties>", `${"x".repeat(2 * 1024 * 1024 + 1)}</ep:Properties>`)
    : prefixed;
  archive.file(
    "docProps/app.xml",
    options.xxe
      ? withPayload.replace(
          /<\?xml[^>]*>/i,
          '$&<!DOCTYPE ep:Properties [<!ENTITY probe SYSTEM "file:///synthetic-secret">]>',
        )
      : withPayload,
  );
  return archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

test("비표준 통합 문서 Content-Type으로 재저장된 XLSX를 호환 처리한다", async () => {
  const malformed = await createNonstandardWorkbook();
  const rawWorkbook = new ExcelJS.Workbook();
  await expect(rawWorkbook.xlsx.load(malformed)).rejects.toThrow();

  const repaired = await loadImportWorkbook(malformed);

  expect(repaired.worksheets[0]?.getCell("A2").value).toBe("합성학생");
  expect(repaired.worksheets[0]?.getCell("B2").value).toBe("01012345678");
});

test("표준 OOXML XLSX는 변경 없이 읽는다", async () => {
  const workbook = await loadImportWorkbook(await createStandardWorkbook());
  expect(workbook.worksheets[0]?.getCell("A2").value).toBe("합성학생");
});

test("표준 XLSX의 모든 XML·관계 항목에 안전하지 않은 선언이 있으면 거부한다", async () => {
  for (const entryName of [
    "[Content_Types].xml",
    "docProps/core.xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/worksheets/sheet1.xml",
    "xl/sharedStrings.xml",
  ]) {
    const source = await mutateStandardWorkbookXml(
      entryName,
      (xml) => xml.replace(
        /<\?xml[^>]*>/i,
        '$&<!DOCTYPE worksheet [<!ENTITY probe SYSTEM "file:///synthetic-secret">]>',
      ),
    );
    await expect(loadImportWorkbook(source)).rejects.toThrow(
      "엑셀 파일의 내부 구조를 읽을 수 없습니다",
    );
  }
});

test("표준 XLSX의 worksheet와 sharedStrings 개별 XML이 한도를 넘으면 거부한다", async () => {
  for (const entryName of ["xl/worksheets/sheet1.xml", "xl/sharedStrings.xml"]) {
    const source = await mutateStandardWorkbookXml(
      entryName,
      (xml) => `${xml}${"x".repeat(MAX_OOXML_XML_MEMBER_CHARS + 1)}`,
    );
    await expect(loadImportWorkbook(source)).rejects.toThrow(
      "엑셀 파일의 내부 구조를 읽을 수 없습니다",
    );
  }
});

test("표준 XLSX의 XML·관계 항목 합계가 한도를 넘으면 ExcelJS 전에 거부한다", async () => {
  const source = await createAggregateOversizedWorkbook();
  expect(source.byteLength).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
  await expect(loadImportWorkbook(source)).rejects.toThrow(
    "엑셀 파일의 내부 구조를 읽을 수 없습니다",
  );
});

test("10MiB 이하 한셀식 확장 속성 접두사와 Hancom MIME XLSX를 읽는다", async () => {
  const source = await createHanCellShapedWorkbook();
  const rawWorkbook = new ExcelJS.Workbook();
  await expect(rawWorkbook.xlsx.load(source)).rejects.toThrow();
  const nodeFile = new NodeFile(
    [Buffer.from(source)],
    "synthetic-hancell.xlsx",
    { type: HANCOM_XLSX_MIME },
  );
  const file = {
    name: nodeFile.name,
    type: nodeFile.type,
    size: MAX_IMPORT_BYTES,
    arrayBuffer: () => nodeFile.arrayBuffer(),
  } as File;

  const rows = await readFirstWorksheetRows(file);

  expect(rows[1]).toEqual(["합성학생", "01012345678"]);
});

test("10MiB를 넘는 XLSX는 파일 내용을 읽기 전에 거부한다", async () => {
  let arrayBufferCalled = false;
  const file = {
    name: "oversized-hancell.xlsx",
    type: HANCOM_XLSX_MIME,
    size: MAX_IMPORT_BYTES + 1,
    arrayBuffer: async () => {
      arrayBufferCalled = true;
      return createHanCellShapedWorkbook();
    },
  } as File;

  await expect(readFirstWorksheetRows(file)).rejects.toThrow(
    "엑셀 파일은 최대 10MB까지 업로드할 수 있습니다.",
  );
  expect(arrayBufferCalled).toBe(false);
});

test("손상 파일과 XLSX 위장 ZIP은 거부한다", async () => {
  await expect(loadImportWorkbook(new Uint8Array([1, 2, 3, 4]).buffer)).rejects.toThrow(
    "엑셀 파일의 내부 구조를 읽을 수 없습니다",
  );
  const masquerade = new JSZip();
  masquerade.file("readme.txt", "not-a-workbook");
  await expect(loadImportWorkbook(await masquerade.generateAsync({ type: "arraybuffer" }))).rejects.toThrow(
    "엑셀 파일의 내부 구조를 읽을 수 없습니다",
  );
});

test("XXE 선언과 과대 XML이 있는 한셀식 XLSX는 복구하지 않는다", async () => {
  await expect(loadImportWorkbook(await createHanCellShapedWorkbook({ xxe: true }))).rejects.toThrow(
    "엑셀 파일의 내부 구조를 읽을 수 없습니다",
  );
  await expect(loadImportWorkbook(await createHanCellShapedWorkbook({ oversized: true }))).rejects.toThrow(
    "엑셀 파일의 내부 구조를 읽을 수 없습니다",
  );
});
