import ExcelJS from "exceljs";
import type { Locator, Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import {
  installLocalAuthApiStubs,
  installTenantOneInitScript,
} from "../helpers/localAuthApiStubs";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");

async function expectAnimationsSettled(locator: Locator): Promise<void> {
  await expect.poll(
    () => locator.evaluate((element) =>
      element.getAnimations({ subtree: true }).every((animation) => animation.playState === "finished")
    ),
    { timeout: 3_000 },
  ).toBe(true);
}

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function studentWorkbook(allStudentPhonesMissing = false): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("학생목록");
  worksheet.addRow(["이름", "학부모전화번호", "학생전화번호"]);
  worksheet.addRow(["김지우a", "01070001111", allStudentPhonesMissing ? "" : "01080001111"]);
  worksheet.addRow(["김지우1", "01070001111", ""]);
  worksheet.addRow(["김지우(쌍둥이)", "01070001111", ""]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function installStudentPage(
  page: Page,
  options: {
    importResult?: Record<string, unknown>;
    onCreateStudent?: (payload: Record<string, unknown>) => void;
    savedLoginId?: string;
    createStudentError?: { status: number; body: Record<string, unknown> };
  } = {},
): Promise<void> {
  await installLocalAuthApiStubs(page);
  await installTenantOneInitScript(page);
  const token = localJwt();
  await page.addInitScript((access) => {
    localStorage.setItem("access", access);
    localStorage.setItem("refresh", `${access}-refresh`);
  }, token);

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (
      path === "/core/program/"
      || path === "/core/me/"
      || path === "/token/refresh/"
      || path === "/results/admin/clinic-targets/"
    ) {
      return route.fallback();
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, body: "" });
    if (path === "/students/" && request.method() === "GET") {
      return json({ count: 0, page_size: 50, results: [] });
    }
    if (path === "/students/" && request.method() === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      options.onCreateStudent?.(payload);
      if (options.createStudentError) {
        return json(options.createStudentError.body, options.createStudentError.status);
      }
      return json({ id: 101, ...payload, ps_number: options.savedLoginId ?? payload.ps_number }, 201);
    }
    if (path === "/students/bulk_create_from_excel/" && request.method() === "POST") {
      return json({ job_id: "synthetic-student-import", status: "PENDING" }, 202);
    }
    if (path === "/jobs/synthetic-student-import/progress/") {
      return json({
        job_id: "synthetic-student-import",
        job_type: "excel_parsing",
        status: "DONE",
        result: options.importResult ?? {},
      });
    }
    if (path === "/students/custom-fields/") return json([]);
    if (path === "/students/tags/") return json([]);
    if (path === "/landing/has-published/") return json({ has_published: false });
    return json({ count: 0, next: null, previous: null, results: [] });
  });
}

async function openExcelRegistration(
  page: Page,
  options: { allStudentPhonesMissing?: boolean } = {},
): Promise<void> {
  await page.goto(`${BASE}/workspace/students/home`, {
    waitUntil: "commit",
    timeout: 60_000,
  });
  const addStudentButton = page.getByRole("button", { name: "학생 추가" }).first();
  await expect(addStudentButton).toBeVisible({ timeout: 60_000 });
  await addStudentButton.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expectAnimationsSettled(dialog);
  await dialog.getByRole("button", { name: "엑셀 업로드", exact: true }).click();
  await expect(dialog.getByText("학생 명단 선택", { exact: true })).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "동명이인-학생등록.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await studentWorkbook(options.allStudentPhonesMissing),
  });
  await expect(dialog.getByText("파일을 읽었습니다", { exact: true })).toBeVisible();
}

async function confirmStudentImport(page: Page, count = 3): Promise<void> {
  const confirmation = page.getByRole("alertdialog", { name: "학생 일괄 등록 최종 확인" });
  await expect(confirmation.locator(".confirm-dialog__review-list")).toContainText(`${count}명`);
  await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "직접 입력", exact: true }).check();
  await confirmation.getByLabel("학생 직접 입력 비밀번호", { exact: true }).fill("0982");
  await confirmation.getByLabel("학생 비밀번호 확인", { exact: true }).fill("0982");
  await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
  await confirmation.getByRole("button", { name: `${count}명 등록 요청`, exact: true }).click();
}

test.use({ serviceWorkers: "block" });

for (const width of [1366, 1100, 390]) {
  test("기존 학생 정보 갱신은 파일마다 선택하고 행별 결과를 복구한다 " + width, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const unchanged = width === 1100;
    await installStudentPage(page, {
      importResult: {
        created: 0, total: 3,
        updated: unchanged ? [] : [{ row: 2, name: "김지우a", student_id: 101 }],
        duplicates: unchanged ? [{ row: 2, name: "김지우a" }, { row: 3, name: "김지우1" }] : [],
        failed: [
          ...(unchanged ? [] : [{ row: 3, name: "김지우1", reason_code: "invalid_row", error: "연락처를 확인하세요." }]),
          { row: 4, name: "김지우(쌍둥이)", reason_code: "invalid_row", error: "이름을 확인하세요." },
        ],
      },
    });
    await openExcelRegistration(page);
    const dialog = page.getByRole("dialog");
    const options = dialog.getByRole("group", { name: "기존 학생 정보" });
    const keep = options.getByRole("radio", { name: "유지" });
    const update = options.getByRole("radio", { name: "갱신" });
    await expect(keep).toBeChecked();
    await keep.press("ArrowRight");
    await expect(update).toBeChecked();
    await dialog.getByRole("button", { name: "파일 변경", exact: true }).click();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "갱신.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await studentWorkbook(),
    });
    await expect(keep).toBeChecked();
    await update.check();
    await expect(options).toContainText("빈칸과 이름·연락처·로그인 정보는 그대로 둡니다.");
    expect(await options.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await options.scrollIntoViewIfNeeded();
    await expectAnimationsSettled(dialog);
    await page.screenshot({ path: testInfo.outputPath("update-options-" + width + ".png") });
    const submit = dialog.getByRole("button", { name: "3명 등록 요청" });
    await submit.click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation.getByText(/갱신 · 입력한 항목/)).toBeVisible();
    await confirmation.getByRole("button", { name: "다시 확인" }).click();
    await expect(update).toBeChecked();
    await submit.click();
    const upload = page.waitForRequest(req => req.method() === "POST" && req.url().includes("/students/bulk_create_from_excel/"));
    await confirmStudentImport(page);
    expect((await upload).postDataBuffer()?.toString()).toContain('name="existing_student_mode"\r\n\r\nupdate\r\n');
    const result = page.getByRole("dialog", { name: "학생 등록 결과" });
    const summary = result.getByLabel("등록 결과 요약");
    for (const reload of [false, true]) {
      if (reload) await page.reload({ waitUntil: "commit" });
      await expect(result).toBeVisible({ timeout: 30_000 });
      await expect(summary.getByText("정보 갱신").locator("..")).toContainText(unchanged ? "0명" : "1명");
      await expect(summary.getByText("정보 유지").locator("..")).toContainText(unchanged ? "2명" : "0명");
      await expect(result.getByRole("listitem").filter({ hasText: "김지우a" })).toContainText(unchanged ? "유지" : "갱신");
      await expect(result.getByText("이름을 확인하세요.")).toBeVisible();
      await expect(result.getByText(/실패한 행만 수정해/)).toBeVisible();
      expect(await result.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => localStorage.getItem("hakwonplus:excel-job-recovery:v1"))).not.toContain("student_id");
    }
    await expectAnimationsSettled(result);
    await page.screenshot({ path: testInfo.outputPath("update-result-" + width + ".png") });
    await result.getByRole("button", { name: "확인" }).click();
    await page.getByRole("button", { name: "작업박스 열기" }).click();
    await expect(page.locator(".async-status-bar__item").filter({ hasText: "정보 갱신" })).toBeVisible();
    await expect(page.locator(".async-status-bar__item-error")).toHaveCount(0);
  });
}

for (const width of [1366, 1100, 390]) {
  test(`학부모와 같은 번호 8명의 행과 이름을 등록 전 확인하고 수정한다 ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installStudentPage(page);
    await openExcelRegistration(page);
    const dialog = page.getByRole("dialog");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Sheet1");
    sheet.addRows([["학생 명단"], ["이름", "학부모전화번호", "학생전화번호"]]);
    const shared = [3, 6, 12, 21, 24, 30, 47, 53];
    for (let row = 3; row <= 53; row++) {
      const suffix = String(1000 + row);
      sheet.addRow([`학생${row}`, "010-7000-" + suffix,
        shared.includes(row) ? Number("0107000" + suffix) : "0108000" + suffix]);
    }
    const select = async () => dialog.locator('input[type="file"]').setInputFiles({
      name: "연락처-확인.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    await select();
    const review = dialog.getByRole("region", { name: "별도 아이디 대상 학생" });
    await expect(review.getByText("학부모 번호와 동일 8명")).toBeVisible();
    await expect(review.getByRole("listitem")).toHaveText(shared.map(row => `${row}행 학생${row}`));
    await expect(review).not.toContainText("010");
    await expect(dialog.getByText("본인 번호 사용").locator("..")).toContainText("43명");
    await expect(dialog.getByText("별도 아이디 사용").locator("..")).toContainText("8명");
    await review.scrollIntoViewIfNeeded();
    expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`phone-review-${width}.png`) });
    await dialog.getByRole("button", { name: "51명 등록 요청" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText("학부모 번호와 동일 8명")).toBeVisible();
    await confirm.getByRole("button", { name: "다시 확인" }).click();
    for (const row of shared) sheet.getCell("C" + row).value = "0109000" + String(1000 + row);
    await select();
    await expect(dialog.getByText("본인 번호 사용").locator("..")).toContainText("51명");
    await expect(review).toHaveCount(0);
  });
}

test("입력 오류와 같은 번호, 빈칸, 식별번호, 학생 번호 열 누락을 구분한다", async ({ page }) => {
  await installStudentPage(page);
  await openExcelRegistration(page);
  const dialog = page.getByRole("dialog");
  const upload = async (rows: string[][]) => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("목록").addRows(rows);
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "명단.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
  };
  await upload([["이름", "학부모전화번호", "학생전화번호"], [], ["가족", "01070001111", "70001111"],
    ["공란", "01070001111", ""], ["식별", "01070001111", "81234567"], ["오류", "01070001111", "123"]]);
  const region = dialog.getByRole("region", { name: "별도 아이디 대상 학생" });
  for (const [label, person] of [["학부모 번호와 동일", "3행 가족"], ["학생 번호 빈칸", "4행 공란"], ["8자리 식별번호", "5행 식별"]]) {
    await expect(region.locator("details").filter({ hasText: label }).getByRole("listitem")).toHaveText(person);
  }
  await expect(region).not.toContainText("오류");
  await expect(dialog.getByText("입력 확인 필요 1명")).toBeVisible();
  await upload([["이름", "학부모전화번호"], ...Array.from({ length: 51 }, (_, i) => [`학생${i}`, "01070001111"])]);
  const summary = region.locator("summary");
  await expect(summary).toContainText("학생 전화번호 열을 찾지 못함 51명");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(region.getByRole("listitem")).toHaveCount(50);
  await region.getByRole("button", { name: "다음 학생" }).click();
  await expect(region.getByRole("listitem")).toHaveText("52행 학생50");
});

for (const width of [1366, 390]) {
  test(`표지 뒤 영문 명단의 학생·보호자와 오류 행을 구분하고 등록한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installStudentPage(page, { importResult: { created: 1, total: 2, failed: [] } });
    await openExcelRegistration(page);
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("안내").addRow(["학생 등록 안내"]);
    const roster = workbook.addWorksheet("등록 명단");
    roster.addRows([
      [],
      ["Guardian Name", "Student Name", "Student Mobile", "Guardian Phone", "School Type", "Grade"],
      ["보호자이름", "번호없는학생", "", "01077778888", "MIDDLE", 2],
      ["다른보호자", "오류학생", "0101234567", "01033334444", "MIDDLE", 2],
    ]);
    const dialog = page.getByRole("dialog");
    const uploadWorkbook = async () => dialog.locator('input[type="file"]').setInputFiles({
      name: "표지와-영문명단.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    roster.getCell("C3").value = "0101234567.8";
    await uploadWorkbook();
    await expect(dialog.getByText("입력 확인 필요 2명", { exact: true })).toBeVisible();
    await expect(dialog.getByText("등록 가능한 행이 없습니다. 아래 오류를 수정한 뒤 파일을 다시 선택해 주세요.", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/정상 0명만 먼저 등록/)).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "0명 등록 요청", exact: true })).toBeDisabled();
    roster.getCell("C3").value = "";
    await uploadWorkbook();
    await expect(dialog.getByText("입력 확인 필요 1명", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/4행 · 오류학생/)).toBeVisible();
    await expect(dialog.getByText(/정상 1명만 먼저 등록할 수 있습니다/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "1명 등록 요청", exact: true })).toBeEnabled();
    await expect(dialog.getByText("별도 아이디 사용").locator("..")).toContainText("1명");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`multisheet-import-${width}.png`), fullPage: true });
    await dialog.getByRole("button", { name: "1명 등록 요청", exact: true }).click();
    const upload = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/students/bulk_create_from_excel/"));
    await confirmStudentImport(page, 1);
    const multipart = (await upload).postDataBuffer()?.toString();
    expect(multipart).toContain('name="worksheet_name"');
    expect(multipart).not.toContain('name="existing_student_mode"');
  });
}

for (const width of [390, 1366]) {
  test(`학년·성별 오류 수정과 키보드 파일 재선택 ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installStudentPage(page);
    await openExcelRegistration(page);
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "파일 변경", exact: true }).click();
    const zone = dialog.locator(".excel-upload-zone");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("학생목록");
    sheet.addRows([
      ["이름", "학부모 전화", "학교", "학년", "성별"],
      ["정상학생", "01070000001", "테스트중", "2학년", "여자"],
      ["학년오류", "01070000002", "테스트고", "4", "남자"],
      ["성별오류", "01070000003", "테스트중", "3", "Mystery"],
    ]);
    for (const corrected of [false, true]) {
      await zone.focus();
      const chooserPromise = page.waitForEvent("filechooser");
      await zone.press(corrected ? "Enter" : "Space");
      const chooser = await chooserPromise;
      await chooser.setFiles({ name: "같은-학생목록.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
      await expect(dialog.getByRole("button", { name: `${corrected ? 3 : 1}명 등록 요청`, exact: true })).toBeEnabled();
      await expect(zone).not.toHaveAttribute("role", "button");
      await expect(zone.locator('input[type="file"]')).toHaveAttribute("tabindex", "-1");
      if (!corrected) {
        await expect(dialog.getByText("입력 확인 필요 2명", { exact: true })).toBeVisible();
        await expect(dialog.getByText(/3행 · 학년오류/)).toBeVisible();
        await expect(dialog.getByText(/4행 · 성별오류/)).toBeVisible();
      } else await expect(dialog.getByText(/입력 확인 필요/)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`field-import-${width}-${corrected}.png`), fullPage: true });
      if (!corrected) {
        sheet.getCell("D3").value = "1학년";
        sheet.getCell("E4").value = "남자";
        await dialog.getByRole("button", { name: "파일 변경", exact: true }).press("Enter");
      }
    }
    await dialog.getByRole("button", { name: "3명 등록 요청", exact: true }).click();
    await confirmStudentImport(page, 3);
    await expect(page.getByRole("dialog", { name: "학생 등록 결과" })).toBeVisible();
  });
}

test("파일을 읽는 동안 숨겨진 입력도 비활성이고 완료 후 다시 선택할 수 있다", async ({ page }) => {
  await installStudentPage(page);
  await openExcelRegistration(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "파일 변경", exact: true }).click();
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === "읽기-대기.xlsx") {
        await new Promise<void>((resolve) => {
          (window as unknown as { finishWorkbookRead: () => void }).finishWorkbookRead = resolve;
        });
      }
      return original.call(this);
    };
  });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "읽기-대기.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await studentWorkbook(),
  });
  await expect(dialog.locator('input[type="file"]')).toBeDisabled();
  await expect(dialog.getByRole("status")).toHaveText("엑셀 파일을 읽고 있습니다…");
  await expect(dialog.locator(".excel-upload-zone")).toHaveAttribute("aria-disabled", "true");
  await expect(dialog.locator(".excel-upload-zone")).toHaveAttribute("tabindex", "-1");
  await page.evaluate(() => (window as unknown as { finishWorkbookRead: () => void }).finishWorkbookRead());
  await expect(dialog.getByRole("button", { name: "3명 등록 요청", exact: true })).toBeEnabled();
  await expect(dialog.getByText("엑셀 파일을 읽고 있습니다…", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "파일 변경", exact: true }).click();
  await expect(dialog.locator('input[type="file"]')).toBeEnabled();
  await expect(dialog.locator(".excel-upload-zone")).toHaveAttribute("tabindex", "0");
});

test.describe("신규 학생 Excel 등록 확인 화면", () => {
  test("병합된 전화번호는 시트와 셀을 알리고 수정한 같은 파일로 다시 진행한다", async ({ page }) => {
    await installStudentPage(page);
    await openExcelRegistration(page);
    const dialog = page.getByRole("dialog");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("현재");
    sheet.addRows([["이름", "학부모전화번호"], ["첫째", "01070001111"], ["둘째", ""]]);
    sheet.mergeCells("B2:B3");
    const upload = async () => dialog.locator('input[type="file"]').setInputFiles({
      name: "형제.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    await upload();
    await expect(dialog.getByRole("alert")).toContainText(/현재.*B2.*병합/);
    await expect(dialog.getByRole("button", { name: /명 등록 요청/ })).toHaveCount(0);
    sheet.unMergeCells("B2:B3");
    sheet.getCell("B3").value = "01070001111";
    await upload();
    await expect(dialog.getByRole("button", { name: "2명 등록 요청" })).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  test("여러 명단은 시트 선택을 취소하고 다시 선택해 같은 시트로 등록한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installStudentPage(page);
    await openExcelRegistration(page);
    const dialog = page.getByRole("dialog");
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("안내").addRow(["등록할 명단을 선택하세요."]);
    for (const name of ["첫째반", "둘째반"]) {
      workbook.addWorksheet(name).addRows([
        ["Guardian Name", "Student Name", "Guardian Phone", "Student Mobile"],
        ["보호자", name, "01070001111", name === "첫째반" ? "01080001111" : ""],
      ]);
    }
    const upload = async () => dialog.locator('input[type="file"]').setInputFiles({
      name: "여러명단.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    await upload();
    await expect(page.getByText(/명단으로 보이는 시트가 여러 개입니다/)).toBeVisible();
    const picker = page.getByRole("alertdialog", { name: "명단 시트 선택" });
    await picker.getByRole("button", { name: "취소" }).click();
    await expect(dialog.locator('input[type="file"]')).toBeEnabled();
    await expect(dialog.getByRole("button", { name: /명 등록 요청/ })).toHaveCount(0);
    await upload();
    await picker.getByRole("combobox", { name: "명단 시트" }).selectOption("둘째반");
    await picker.getByRole("button", { name: "선택한 시트 확인" }).click();
    await expect(dialog.getByText("명단 시트 · 둘째반")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "1명 등록 요청", exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: "1명 등록 요청", exact: true }).click();
    await expect(page.getByRole("alertdialog").getByText("둘째반", { exact: true })).toBeVisible();
    const request = page.waitForRequest((req) => req.method() === "POST" && req.url().includes("/students/bulk_create_from_excel/"));
    await confirmStudentImport(page, 1);
    expect((await request).postDataBuffer()?.toString()).toMatch(/name="worksheet_name"\r\n\r\n둘째반\r\n/);
    await expect(page.getByRole("dialog", { name: "학생 등록 결과" })).toBeVisible();
  });

  test("이름 표기를 보존하고 누락 전화번호의 실제 등록 인원을 먼저 보여준다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await installStudentPage(page);
    await openExcelRegistration(page);

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("읽은 학생").locator("..")).toContainText("3명");
    await expect(dialog.getByText("본인 번호 사용").locator("..")).toContainText("1명");
    await expect(dialog.getByText("별도 아이디 사용").locator("..")).toContainText("2명");
    await expect(dialog.getByText("학생 번호 빈칸 2명")).toBeVisible();
    await expect(dialog.getByText(/등록 마지막 확인창/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "3명 등록 요청" })).toBeEnabled();
    await expect(dialog.getByText("김지우a·김지우1·괄호 표기도 이름 그대로")).toBeVisible();
    await expect(dialog.getByText("형제·자매는 학부모 번호가 같아도 됩니다.")).toBeVisible();

    await expect(dialog.getByRole("region", { name: "별도 아이디 대상 학생" }).getByRole("listitem")).toHaveText(["3행 김지우1", "4행 김지우(쌍둥이)"]);
    await expect(dialog.getByRole("button", { name: "3명 등록 요청" })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("student-import-review-desktop.png") });
  });

  test("390px에서도 단계·인원·등록 버튼이 가로로 잘리지 않는다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installStudentPage(page);
    await openExcelRegistration(page);

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "3명 등록 요청" })).toBeEnabled();
    await expect(dialog.getByText("3명 확인 · 전원 등록 요청 가능")).not.toBeVisible();

    const overflow = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const buttonBox = await dialog.getByRole("button", { name: "3명 등록 요청" }).boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(buttonBox!.x).toBeGreaterThanOrEqual(-1);
    expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(391);
    await dialog.locator(".modal-scroll-body").evaluate((element) => {
      element.scrollTop = 0;
    });
    await dialog.getByRole("button", { name: "3명 등록 요청" }).click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 일괄 등록 최종 확인" });
    await expect(confirmation.getByText("동명이인-학생등록.xlsx", { exact: true })).toBeVisible();
    await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeFocused();
    expect(await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await confirmation.getByRole("button", { name: "다시 확인" }).click();
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("student-import-review-mobile-390.png") });
  });

  for (const width of [1366, 1100, 390]) {
    test(`학교명 없는 초등 등록과 추가 정보 접기 ${width}`, async ({ page }, info) => {
      const requests: Record<string, unknown>[] = [];
      await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
      await installStudentPage(page, { onCreateStudent: payload => requests.push(payload) });
      await page.goto(`${BASE}/workspace/students/home`, { waitUntil: "commit" });
      await page.getByRole("button", { name: "학생 추가" }).first().click({ timeout: 60_000 });
      const dialog = page.getByRole("dialog", { name: "학생 등록" });
      await dialog.getByText("1명만 등록", { exact: true }).click();
      const extra = dialog.getByRole("button", { name: /^추가 정보/ });
      const level = dialog.getByRole("combobox", { name: "학교급", exact: true });
      const grade = dialog.getByRole("combobox", { name: "학년", exact: true });
      const submit = dialog.getByRole("button", { name: "등록", exact: true });
      await expect(level).toHaveValue("HIGH");
      await expect(extra).toHaveAttribute("aria-expanded", "false");
      await expect(dialog.getByPlaceholder("메모")).toBeHidden();
      await expect(extra).toBeInViewport({ ratio: 0.98 });
      await expect(grade).toBeInViewport({ ratio: 0.98 });
      await expect(submit).toBeInViewport({ ratio: 0.98 });
      expect(await dialog.locator(".modal-scroll-body").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await dialog.getByPlaceholder("이름").fill("영재반 테스트");
      await dialog.getByLabel("학부모 전화 앞 4자리").fill("70001111");
      await level.selectOption("ELEMENTARY");
      await grade.selectOption("6");
      await level.selectOption("MIDDLE");
      await expect(grade).toHaveValue("");
      await level.selectOption("ELEMENTARY");
      await grade.selectOption("5");
      const school = dialog.getByRole("textbox", { name: "학교명", exact: true });
      await school.fill("중");
      await school.fill("중앙초등학교");
      await expect(grade).toHaveValue("5");
      await school.clear();
      await expect(level).toHaveValue("ELEMENTARY");
      await expect(grade).toHaveValue("5");
      await page.screenshot({ path: info.outputPath(`elementary-${width}.png`), animations: "disabled" });
      await grade.selectOption("2");
      await school.fill("고양중학교");
      await expect(level).toHaveValue("MIDDLE");
      await level.selectOption("ELEMENTARY");
      await expect(level).toHaveAttribute("aria-invalid", "true");
      await submit.click();
      await expect(page.getByRole("alertdialog", { name: "학생 등록 최종 확인" })).toHaveCount(0);
      expect(requests).toHaveLength(0);
      const match = dialog.getByRole("button", { name: "중등으로 맞추기" });
      await match.press("Enter");
      await expect(school).toBeFocused();
      await expect(level).toHaveValue("MIDDLE");
      await expect(grade).toHaveValue("2");
      await level.selectOption("ELEMENTARY");
      await page.screenshot({ path: info.outputPath(`school-recovery-${width}.png`), animations: "disabled" });
      expect(await dialog.locator(".modal-scroll-body").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await dialog.getByRole("button", { name: "학교명 지우기" }).click();
      await expect(school).toHaveValue("");
      await expect(level).toHaveValue("ELEMENTARY");
      await expect(grade).toHaveValue("2");
      await expect(level).toHaveAttribute("aria-invalid", "false");
      await grade.selectOption("5");
      await extra.press("Enter");
      await expect(extra).toHaveAttribute("aria-expanded", "true");
      await expect(dialog.getByPlaceholder("계열")).toBeHidden();
      await dialog.getByPlaceholder("메모").fill("토요일 영재반");
      await extra.click();
      await expect(extra).toContainText("1개 입력");
      await submit.click();
      const review = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
      await expect(review.getByText("초등 · 5학년", { exact: true })).toBeVisible();
      await review.getByRole("button", { name: "다시 확인" }).click();
      expect(requests).toHaveLength(0);
      await extra.click();
      await expect(dialog.getByPlaceholder("메모")).toHaveValue("토요일 영재반");
      await expect(submit).toBeInViewport({ ratio: 0.98 });
      await submit.click();
      for (const role of ["학생", "학부모"]) {
        await review.getByRole("group", { name: role + " 초기 비밀번호", exact: true })
          .getByRole("radio", { name: "랜덤 번호", exact: true }).check();
      }
      await review.getByRole("button", { name: "확인하고 등록" }).click();
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toMatchObject({
        school_type: "ELEMENTARY", elementary_school: null, grade: 5,
        high_school: null, major: null, memo: "토요일 영재반",
      });
    });
  }

  test("390px 학생 단건 등록은 비밀번호를 숨긴 검토표 뒤에만 저장한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installStudentPage(page);
    await page.goto(`${BASE}/workspace/students/home`, { waitUntil: "commit" });
    const addStudentButton = page.getByRole("button", { name: "학생 추가" }).first();
    await expect(addStudentButton).toBeVisible({ timeout: 60_000 });
    await addStudentButton.click();
    const dialog = page.getByRole("dialog", { name: "학생 등록" });
    await dialog.getByText("1명만 등록", { exact: true }).click();
    await dialog.getByPlaceholder("이름").fill("최종확인 학생");
    await dialog.getByLabel("학부모 전화 앞 4자리").fill("70001111");
    await dialog.getByRole("button", { name: "등록", exact: true }).click();

    const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    await expect(confirmation.getByText("최종확인 학생", { exact: true })).toBeVisible();
    await expect(confirmation.getByText("010-7000-1111", { exact: true })).toBeVisible();
    await expect(confirmation).not.toContainText("never-show-this-value");
    await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeFocused();
    expect(await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await confirmation.getByRole("button", { name: "다시 확인" }).click();
    await expect(dialog).toBeVisible();
  });

  test("학생 전화번호가 있으면 확인 화면과 생성 요청의 로그인 ID로 고정한다", async ({ page }) => {
    let createPayload: Record<string, unknown> | null = null;
    await installStudentPage(page, {
      onCreateStudent: (payload) => {
        createPayload = payload;
      },
    });
    await page.goto(`${BASE}/workspace/students/home`, { waitUntil: "commit" });
    const addStudentButton = page.getByRole("button", { name: "학생 추가" }).first();
    await expect(addStudentButton).toBeVisible({ timeout: 60_000 });
    await addStudentButton.click();

    const dialog = page.getByRole("dialog", { name: "학생 등록" });
    await dialog.getByText("1명만 등록", { exact: true }).click();
    await dialog.getByPlaceholder("이름").fill("전화아이디 학생");
    await dialog.getByLabel("학부모 전화 앞 4자리").fill("70001111");
    await dialog.getByLabel("학생 전화 앞 4자리").fill("80001111");
    await dialog.getByRole("button", { name: "등록", exact: true }).click();

    const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    await expect(confirmation.getByText("01080001111", { exact: true })).toBeVisible();
    await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await confirmation.getByRole("button", { name: "확인하고 등록" }).click();

    await expect.poll(() => createPayload).not.toBeNull();
    expect(createPayload).toMatchObject({
      phone: "01080001111",
      ps_number: "01080001111",
    });
    await expect(page.getByText("학생 계정 등록·ID 확인 완료", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "학생 화면 바로 검수" })).toBeVisible();
  });

  for (const scenario of [
    { name: "학부모와 번호가 같으면 ID 자동 부여", entered: "", expected: "", saved: "A12345", width: 390 },
    { name: "학부모와 번호가 같아도 별도 ID 유지", entered: "qa.01-02", expected: "qa.01-02", saved: "qa.01-02", width: 1366 },
    { name: "직접 입력한 휴대폰 ID의 하이픈 제거", entered: "010-8000-1111", expected: "01080001111", saved: "01080001111", width: 390 },
    { name: "저장된 ID가 실제로 다르면 경고", entered: "qa-100", expected: "qa-100", saved: "qa-101", width: 1366 },
  ]) {
    test(`학생 단건 등록 · ${scenario.name}`, async ({ page }) => {
      await page.setViewportSize({ width: scenario.width, height: 900 });
      const requests: Record<string, unknown>[] = [];
      await installStudentPage(page, {
        onCreateStudent: (payload) => requests.push(payload),
        savedLoginId: scenario.saved,
      });
      await page.goto(`${BASE}/workspace/students/home`, { waitUntil: "commit" });
      await page.getByRole("button", { name: "학생 추가" }).first().click({ timeout: 60_000 });
      const dialog = page.getByRole("dialog", { name: "학생 등록" });
      await dialog.getByText("1명만 등록", { exact: true }).click();
      await dialog.getByPlaceholder("이름").fill("공유번호 학생");
      if (scenario.entered) await dialog.getByPlaceholder(/로그인 아이디/).fill(scenario.entered);
      await dialog.getByLabel("학부모 전화 앞 4자리").fill("70001111");
      await dialog.getByLabel("학생 전화 앞 4자리").fill("70001111");
      await dialog.getByRole("button", { name: "등록", exact: true }).click();

      const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
      await expect(confirmation.getByText(scenario.expected || "자동 부여", { exact: true })).toBeVisible();
      await expect(confirmation.getByText("없음 (학부모와 동일)", { exact: true })).toBeVisible();
      expect(await confirmation.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const student = confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true });
      const parent = confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true });
      await expect(student.getByLabel("전화번호 뒤 4자리")).toBeDisabled();
      await student.getByLabel("랜덤 번호").check();
      await parent.getByLabel("전화번호 뒤 4자리").check();
      await confirmation.getByRole("button", { name: "확인하고 등록" }).click();

      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toMatchObject({
        parent_phone: "01070001111", no_phone: true,
        initial_password_mode: "random", parent_initial_password_mode: "phone_last4",
      });
      expect(requests[0]).not.toHaveProperty("phone");
      if (scenario.expected) expect(requests[0].ps_number).toBe(scenario.expected);
      else expect(requests[0]).not.toHaveProperty("ps_number");

      if (scenario.expected && scenario.saved !== scenario.expected) {
        const warning = page.getByRole("alertdialog", { name: /로그인 ID 불일치/ });
        await expect(warning).toContainText(scenario.expected);
        await expect(warning).toContainText(scenario.saved);
      } else {
        await expect(page.getByText("학생 계정 등록·ID 확인 완료", { exact: true })).toBeVisible();
        await expect(page.getByText(`로그인 ID: ${scenario.saved}`)).toBeVisible();
      }
    });
  }

  test("로그인 ID 충돌 오류는 등록 화면 안에 남아 즉시 확인할 수 있다", async ({ page }) => {
    await installStudentPage(page, {
      createStudentError: {
        status: 400,
        body: { ps_number: ["이미 사용 중인 아이디입니다. 다른 아이디를 입력해 주세요."] },
      },
    });
    const dialog = page.getByRole("dialog", { name: "학생 등록" });
    await page.goto(`${BASE}/workspace/students/home`, {
      waitUntil: "commit",
      timeout: 60_000,
    });
    const addStudentButton = page.getByRole("button", { name: "학생 추가" }).first();
    await expect(addStudentButton).toBeVisible({ timeout: 60_000 });
    await addStudentButton.click({ timeout: 60_000 });
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await dialog.getByText("1명만 등록", { exact: true }).click();
    await dialog.getByPlaceholder("이름").fill("충돌확인 학생");
    await dialog.getByLabel("학부모 전화 앞 4자리").fill("70001111");
    await dialog.getByLabel("학생 전화 앞 4자리").fill("80001111");
    await dialog.getByRole("button", { name: "등록", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await confirmation.getByRole("button", { name: "확인하고 등록" }).click();

    const persistentError = dialog.getByRole("alert");
    await expect(persistentError).toContainText("등록 결과를 확인해 주세요.");
    await expect(persistentError).toContainText("이미 사용 중인 아이디입니다.");
    await expect(dialog).toBeVisible();
  });

  test("학생 전화가 없으면 최종 확인에서 다른 방식을 명시 선택한다", async ({ page }) => {
    await installStudentPage(page);
    await openExcelRegistration(page, { allStudentPhonesMissing: true });

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("학생 번호 빈칸 3명")).toBeVisible();
    const registerButton = dialog.getByRole("button", { name: "3명 등록 요청" });
    await expect(dialog.getByText(/등록 마지막 확인창/)).toBeVisible();
    await expect(registerButton).toBeEnabled();
    await registerButton.click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 일괄 등록 최종 확인" });
    await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "전화번호 뒤 4자리", exact: true })).toBeDisabled();
    await confirmation.getByRole("button", { name: "다시 확인" }).click();
    await expect(registerButton).toBeEnabled();
    await expect(registerButton).toBeEnabled();
  });

  test("완료 뒤 큰 결과창에서 신규·기존·실패 행과 안전한 사유를 보여주고 새로고침 뒤 복구한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await installStudentPage(page, {
      importResult: {
        total: 3,
        created: 1,
        created_rows: [{ row: 2, name: "합성신규학생", student_id: 101 }],
        duplicates: [{ row: 3, name: "합성기존학생", student_id: 102 }],
        restored: [],
        failed: [{
          row: 4,
          name: "합성확인학생",
          error: "이미 사용 중인 전화번호입니다.",
          reason_code: "phone_in_use",
        }],
      },
    });
    await openExcelRegistration(page);

    const uploadDialog = page.getByRole("dialog");
    await uploadDialog.getByRole("button", { name: "3명 등록 요청" }).click();
    await confirmStudentImport(page);

    let resultDialog = page.getByRole("dialog", { name: "학생 등록 결과" });
    await expect(resultDialog).toBeVisible({ timeout: 15_000 });
    await expect(resultDialog.getByText("전체 3명")).toBeVisible();
    const summary = resultDialog.getByLabel("등록 결과 요약");
    await expect(summary.getByText("신규 등록", { exact: true }).locator("..")).toContainText("1명");
    await expect(summary.getByText("이미 등록", { exact: true }).locator("..")).toContainText("1명");
    await expect(summary.getByText("확인 필요", { exact: true }).locator("..")).toContainText("1명");
    await expect(resultDialog.getByText("2행")).toBeVisible();
    await expect(resultDialog.getByText("합성신규학생")).toBeVisible();
    await expect(resultDialog.getByText("합성기존학생")).toBeVisible();
    await expect(resultDialog.getByText("합성확인학생")).toBeVisible();
    await expect(resultDialog.getByText("이미 사용 중인 전화번호입니다.")).toBeVisible();
    await expectAnimationsSettled(resultDialog);
    await page.screenshot({ path: testInfo.outputPath("student-import-result-desktop.png") });

    await page.reload({ waitUntil: "commit" });
    resultDialog = page.getByRole("dialog", { name: "학생 등록 결과" });
    await expect(resultDialog).toBeVisible({ timeout: 15_000 });

    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await resultDialog.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectAnimationsSettled(resultDialog);
    await page.screenshot({ path: testInfo.outputPath("student-import-result-mobile-390.png") });

    await resultDialog.getByRole("button", { name: "확인" }).click();
    await page.getByRole("button", { name: "작업박스 열기" }).click();
    const workboxTask = page.locator(".async-status-bar__item").filter({
      hasText: "학생 일괄 등록 — 신규 등록 1명, 이미 등록된 학생 1명, 실패 1명",
    });
    const workboxOverlay = page.locator(".app-header__profileDropdownOverlay").filter({
      has: workboxTask,
    });
    await expect(workboxOverlay).toBeVisible();
    const workboxBounds = await workboxOverlay.boundingBox();
    expect(workboxBounds).not.toBeNull();
    expect(workboxBounds!.x).toBeGreaterThanOrEqual(11);
    expect(workboxBounds!.x).toBeLessThanOrEqual(13);
    expect(workboxBounds!.x + workboxBounds!.width).toBeLessThanOrEqual(379);
    expect(await workboxOverlay.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1);
    await workboxTask.click();
    await expect(page.getByRole("dialog", { name: "학생 등록 결과" })).toBeVisible();

    const redPartialFailure = page.locator(".async-status-bar__item-error");
    await expect(redPartialFailure).toHaveCount(0);
  });

  test("500명을 넘는 결과도 전체 건수와 최대 500명 표본을 분리해 보존한다", async ({ page }) => {
    const rows = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({
      row: index + 2,
      name: `${prefix}${index + 1}`,
    }));
    const failed = rows(603, "실패학생").map((row) => ({
      ...row,
      error: "입력값을 확인해 주세요.",
      reason_code: "invalid_row",
    }));
    await installStudentPage(page, {
      importResult: {
        total: 2406,
        created: 600,
        created_rows: rows(600, "신규학생"),
        duplicates: rows(601, "기존학생"),
        restored: rows(602, "복원학생"),
        failed,
      },
    });
    await openExcelRegistration(page);

    const uploadDialog = page.getByRole("dialog");
    await uploadDialog.getByRole("button", { name: "3명 등록 요청" }).click();
    await confirmStudentImport(page);

    let resultDialog = page.getByRole("dialog", { name: "학생 등록 결과" });
    await expect(resultDialog).toBeVisible({ timeout: 15_000 });
    await expect(resultDialog.getByText("전체 2,406명", { exact: true })).toBeVisible();
    const summary = resultDialog.getByLabel("등록 결과 요약");
    await expect(summary.getByText("신규 등록", { exact: true }).locator("..")).toContainText("600명");
    await expect(summary.getByText("복원", { exact: true }).locator("..")).toContainText("602명");
    await expect(summary.getByText("이미 등록", { exact: true }).locator("..")).toContainText("601명");
    await expect(summary.getByText("확인 필요", { exact: true }).locator("..")).toContainText("603명");
    await expect(resultDialog.getByText("행별 목록은 유형별 최대 500명의 표본이며, 위 요약은 전체 처리 건수입니다.", { exact: true })).toBeVisible();
    await expect(resultDialog.getByText("신규 전체 600명 중 500명 표본을 표시합니다.", { exact: true })).toBeVisible();
    await expect(resultDialog.getByText("복원 전체 602명 중 500명 표본을 표시합니다.", { exact: true })).toBeVisible();
    await expect(resultDialog.getByText("전체 601명 중 500명 표본을 표시합니다.", { exact: true })).toBeVisible();
    await expect(resultDialog.getByText("전체 603명 중 500명 표본을 표시합니다.", { exact: true })).toBeVisible();

    await page.reload({ waitUntil: "commit" });
    resultDialog = page.getByRole("dialog", { name: "학생 등록 결과" });
    await expect(resultDialog).toBeVisible({ timeout: 15_000 });
    await expect(resultDialog.getByLabel("등록 결과 요약")).toContainText("600명");
    await expect(resultDialog.getByLabel("등록 결과 요약")).toContainText("602명");
    await expect(resultDialog.getByLabel("등록 결과 요약")).toContainText("601명");
    await expect(resultDialog.getByLabel("등록 결과 요약")).toContainText("603명");
    await resultDialog.getByRole("button", { name: "확인" }).click();
    await page.getByRole("button", { name: "작업박스 열기" }).click();
    await expect(page.getByText(/신규 등록 600명, 이미 등록된 학생 601명, 복원 602명, 실패 603명/)).toBeVisible();
    await expect(page.locator(".async-status-bar__item-error")).toHaveCount(0);
  });
});
