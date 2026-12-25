/** Disposable staff accounts and payroll facts in the isolated development tenant. */
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { test, expect } from "../fixtures/strictTest";
import {
  api, assertNoHorizontalOverflow, assertQaStudentParentRuntime,
  installQaStudentParentBoundary, loginAdmin, loginApi,
  QA_ADMIN_PASSWORD, QA_ADMIN_USER, QA_BASE, QA_STUDENT_PASSWORD, QA_TENANT,
  STUDENT_PARENT_REALUSE_ENABLED,
} from "../helpers/qaStudentParentScenario";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { gotoAndSettle } from "../helpers/wait";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";

test.setTimeout(300_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type Staff = { id: number; name: string; is_active: boolean };
type RecordRow = { id: number; date: string; start_time: string; work_hours: string; end_date: string; end_time: string; amount: number; resolved_hourly_wage: number };
type OverviewRow = { staff_id: number; work_amount: number; reference_deduction_total: number;
  reference_net_work_amount: number; approved_expense_amount: number; reference_transfer_amount: number;
  settlement_status: string; is_active: boolean };

test.describe("[real-use] 직원 계정·근태·급여", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Requires the isolated qa-* development runner.");
  test.beforeAll(() => assertQaStudentParentRuntime());

  test("계정 생성·본인 출퇴근·일괄 시급·날짜 정정·공제 전후·월마감·퇴사 이력을 검증한다", async ({ page, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const admin = (await loginAdmin(request)).access;
    const suffix = Date.now().toString(36);
    const program = await api<{ display_name: string; ui_config: Record<string, unknown> }>(request, "GET", "/core/program/", admin);
    expect(program.status).toBe(200);
    expect((await api(request, "PATCH", "/core/program/", admin, { ui_config: ["invalid"] })).status).toBe(400);
    try {
      const renamed = await api(request, "PATCH", "/core/program/", admin, { display_name: `QA 설정 ${suffix}` });
      expect(renamed.status).toBe(200);
      const reloaded = await api(request, "GET", "/core/program/", admin);
      expect(reloaded.status).toBe(200);
      expect(reloaded.body).toMatchObject({ display_name: `QA 설정 ${suffix}`, ui_config: program.body.ui_config });
    } finally {
      expect((await api(request, "PATCH", "/core/program/", admin, { display_name: program.body.display_name })).status).toBe(200);
    }
    const firstName = `QA 급여 갑 ${suffix}`;
    const secondName = `QA 급여 을 ${suffix}`;
    const username = `staff-payroll-${suffix}`;
    const first = await api<Staff>(request, "POST", "/staffs/", admin, {
      name: firstName, phone: "", role: "ASSISTANT", position: "ASSISTANT", pay_type: "HOURLY",
      username, password: QA_STUDENT_PASSWORD,
    });
    expect(first.status).toBe(201);
    const second = await api<Staff>(request, "POST", "/staffs/", admin, {
      name: secondName, phone: "", role: "ASSISTANT", position: "ASSISTANT", pay_type: "HOURLY",
    });
    expect(second.status).toBe(201);
    const workTypeName = `QA 시급 ${suffix}`;
    const workType = await api<{ id: number }>(request, "POST", "/staffs/work-types/", admin, {
      name: workTypeName, base_hourly_wage: 12345, is_active: true, color: "#2563eb",
    });
    expect(workType.status).toBe(201);
    const inactiveName = `QA 비활성 ${suffix}`;
    const inactive = await api<{ is_active: boolean }>(request, "POST", "/staffs/work-types/", admin, {
      name: inactiveName, base_hourly_wage: 11900, is_active: false, color: "#64748b",
    });
    expect(inactive.status).toBe(201);
    expect(inactive.body.is_active).toBe(false);
    const rowTypeName = `QA 개인 ${suffix}`;
    expect((await api(request, "POST", "/staffs/work-types/", admin, {
      name: rowTypeName, base_hourly_wage: 12000, is_active: true, color: "#2563eb",
    })).status).toBe(201);

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/login/${QA_TENANT}`, { timeout: 45_000 });
    await page.getByTestId("login-username").fill(QA_ADMIN_USER);
    await page.getByTestId("login-password").fill(QA_ADMIN_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
    await acknowledgeInitialAccountPromptsIfVisible(page);
    let tagReads = 0;
    page.on("request", (req) => {
      if (req.method() === "GET" && new URL(req.url()).pathname === "/api/v1/staffs/work-types/") tagReads++;
    });
    await gotoAndSettle(page, `${QA_BASE}/workspace/staff/home`);
    const rowTrigger = page.getByRole("button", { name: `${secondName} 시급태그 추가`, exact: true });
    await expect(rowTrigger).toBeVisible();
    expect(tagReads).toBe(0);
    await page.getByRole("button", { name: "시급태그 생성 / 관리" }).click();
    const manager = page.getByRole("dialog", { name: "시급태그 관리" });
    await expect(manager.getByText(inactiveName, { exact: true })).toBeVisible();
    await expect(manager.getByText(workTypeName, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(manager).toBeHidden();
    await rowTrigger.click();
    const rowOption = page.getByRole("button", { name: `${rowTypeName} (12,000원/시간)`, exact: true });
    await expect(rowOption).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp(inactiveName) })).toHaveCount(0);
    await rowOption.click();
    const row = page.getByRole("button", { name: `${secondName} 직원 상세 열기`, exact: true });
    await expect(row.getByText(`${rowTypeName} 12,000원/시간`, { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(row.getByText(`${rowTypeName} 12,000원/시간`, { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: `${firstName} 선택`, exact: true }).check();
    await page.getByRole("checkbox", { name: `${secondName} 선택`, exact: true }).check();
    await page.getByPlaceholder("이름 / 전화번호 검색").fill(secondName);
    await page.getByRole("button", { name: "시급 태그 추가", exact: true }).click();
    const assignment = page.getByRole("dialog", { name: "시급 태그 추가" });
    await expect(assignment).toContainText(firstName);
    await expect(assignment).toContainText(secondName);
    await expect(assignment.getByRole("button", { name: new RegExp(inactiveName) })).toHaveCount(0);
    await assignment.getByRole("button", { name: `${workTypeName} (12,345원/시간)`, exact: true }).click();
    await assignment.getByRole("button", { name: "2명에게 추가", exact: true }).click();
    await expect(assignment).toBeHidden();

    const staffToken = (await loginApi(request, username, QA_STUDENT_PASSWORD)).access;
    expect((await api(request, "GET", "/staffs/payroll-overview/?year=2026&month=8", staffToken)).status).toBe(403);
    const { started, ended } = await (async () => {
      const context = await page.context().browser()!.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
      const staffPage = await context.newPage();
      const staffBoundary = await installQaStudentParentBoundary(staffPage, request);
      const guards = attachStrictBrowserGuards(staffPage);
      try {
        await gotoAndSettle(staffPage, `${QA_BASE}/login/${QA_TENANT}`);
        await staffPage.getByTestId("login-username").fill(username);
        await staffPage.getByTestId("login-password").fill(QA_STUDENT_PASSWORD);
        await staffPage.getByTestId("login-submit").click();
        await expect(staffPage).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
        await acknowledgeInitialAccountPromptsIfVisible(staffPage);
        const choice = staffPage.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?", exact: true });
        const startResponse = staffPage.waitForResponse((response) => response.request().method() === "POST"
          && new URL(response.url()).pathname === `/api/v1/staffs/${first.body.id}/work-records/start-work/`);
        await choice.getByRole("button", { name: `${workTypeName} 근무 시작`, exact: true }).click();
        const start = await startResponse;
        expect([200, 201]).toContain(start.status());
        const started = { body: await start.json() as RecordRow };
        await expect(choice).toBeHidden();
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/profile/attendance`);
        await staffPage.reload({ waitUntil: "domcontentloaded" });
        const current = await api<{ status: string; work_record_id: number }>(request, "GET", `/staffs/${first.body.id}/work-records/current/`, staffToken);
        expect(current.status).toBe(200);
        expect(current.body).toMatchObject({ status: "WORKING", work_record_id: started.body.id });
        const openPath = `/staffs/work-records/${started.body.id}/`;
        expect((await api(request, "PATCH", openPath, admin, { memo: "QA 근무 중 메모" })).status).toBe(200);
        await page.setViewportSize({ width: 390, height: 844 });
        await gotoAndSettle(page, `${QA_BASE}/workspace/mobile/staff/${first.body.id}`);
        const clockMonth = started.body.date.slice(0, 7);
        await page.locator('input[type="month"]').fill(clockMonth);
        await page.getByRole("button", { name: `${started.body.date} 근태 편집` }).click();
        const openForm = page.getByRole("dialog", { name: "근태 편집" });
        await expect(openForm.getByLabel("종료", { exact: true })).toHaveValue("");
        await expect(openForm.getByLabel("메모")).toHaveValue("QA 근무 중 메모");
        await openForm.getByLabel("메모").fill("");
        await openForm.getByRole("button", { name: "수정", exact: true }).click();
        await expect(openForm).toBeHidden();
        await page.reload();
        await page.locator('input[type="month"]').fill(clockMonth);
        await expect(page.getByText(/~ 근무 중/)).toBeVisible();
        await assertNoHorizontalOverflow(page);
        const afterEdit = await api(request, "GET", openPath, admin);
        expect(afterEdit.status).toBe(200);
        expect(afterEdit.body).toMatchObject({ memo: "", start_time: started.body.start_time, end_time: null });
        await staffPage.reload();
        await page.setViewportSize({ width: 1366, height: 900 });
        const endResponse = staffPage.waitForResponse((response) => response.request().method() === "POST"
          && new URL(response.url()).pathname === `/api/v1/staffs/work-records/${started.body.id}/end_work/`);
        await staffPage.getByRole("button", { name: "퇴근", exact: true }).click();
        const end = await endResponse;
        expect(end.status()).toBe(200);
        const ended = { body: await end.json() as RecordRow };
        await staffPage.reload({ waitUntil: "domcontentloaded" });
        await expect(staffPage.getByRole("button", { name: "퇴근", exact: true })).toHaveCount(0);
        staffBoundary.assertClean(); guards.assertZeroDefects();
        return { started, ended };
      } finally { await context.close(); }
    })();
    expect(ended.body.end_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ended.body.resolved_hourly_wage).toBe(12345);
    const [clockYear, clockMonth] = ended.body.date.split("-");
    await gotoAndSettle(page, `${QA_BASE}/workspace/staff/attendance?staffId=${first.body.id}&year=${clockYear}&month=${Number(clockMonth)}`);
    const clockRow = page.getByTestId(`staff-work-record-${started.body.id}`);
    await clockRow.getByRole("button", { name: "수정", exact: true }).click();
    const clockEdit = page.getByRole("dialog", { name: "근무 기록 수정" });
    await expect(clockEdit.getByLabel("시작 시간 *", { exact: true })).toHaveValue(ended.body.start_time.slice(0, 5));
    await expect(clockEdit.getByLabel("종료 시간 *", { exact: true })).toHaveValue(ended.body.end_time.slice(0, 5));
    await clockEdit.getByLabel("메모", { exact: true }).fill("QA 실제 출퇴근 시각 보존");
    await clockEdit.getByRole("button", { name: "저장", exact: true }).click();
    await expect(clockEdit).toBeHidden();
    const preservedClock = await api<RecordRow>(request, "GET", `/staffs/work-records/${started.body.id}/`, admin);
    expect(preservedClock.status).toBe(200);
    expect(preservedClock.body).toMatchObject({ start_time: ended.body.start_time, end_time: ended.body.end_time,
      end_date: ended.body.end_date, work_hours: ended.body.work_hours, amount: ended.body.amount });
    // Remove only this exact synthetic clock record before deterministic monthly arithmetic.
    expect((await api(request, "DELETE", `/staffs/work-records/${started.body.id}/`, admin)).status).toBe(204);

    const record = await api<RecordRow>(request, "POST", "/staffs/work-records/", admin, {
      staff: first.body.id, work_type: workType.body.id,
      date: "2026-08-20", start_time: "09:00", end_time: "10:00", break_minutes: 0,
    });
    expect(record.status).toBe(201);
    expect(record.body.amount).toBe(12345);
    const recordPath = `/staffs/work-records/${record.body.id}/`;
    expect((await api(request, "PATCH", recordPath, admin, { break_minutes: 61 })).status).toBe(400);
    const unchanged = await api<RecordRow>(request, "GET", recordPath, admin);
    expect(unchanged.status).toBe(200);
    expect(unchanged.body).toMatchObject({ amount: 12345, break_minutes: 0 });
    const halfHour = await api<RecordRow>(request, "PATCH", recordPath, admin, { break_minutes: 30 });
    expect(halfHour.status).toBe(200);
    expect(halfHour.body).toMatchObject({ amount: 6173, break_minutes: 30 });
    expect((await api(request, "PATCH", recordPath, admin, { break_minutes: 0 })).status).toBe(200);
    const restored = await api<RecordRow>(request, "GET", recordPath, admin);
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ amount: 12345, break_minutes: 0 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/staff/attendance?staffId=${first.body.id}&year=2026&month=8`);
    const recordRow = page.getByTestId(`staff-work-record-${record.body.id}`);
    await recordRow.getByRole("button", { name: "수정", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "근무 기록 수정" });
    await edit.locator("#work-record-end-date").click();
    await page.getByRole("dialog", { name: "날짜 선택" }).getByRole("button", { name: "21", exact: true }).click();
    await edit.getByRole("button", { name: "저장", exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(recordRow).toContainText("2026-08-21 퇴근");
    await expect(recordRow).toContainText("308,625");
    await page.reload();
    await expect(recordRow).toContainText("2026-08-21 퇴근");

    const expense = await api<{ id: number; status: string }>(request, "POST", "/staffs/expense-records/", admin, {
      staff: first.body.id, date: "2026-08-20", title: "QA 개인 선결제 환급", amount: 2500,
    });
    expect(expense.status).toBe(201);
    expect(expense.body.status).toBe("PENDING");
    expect((await api(request, "PATCH", `/staffs/expense-records/${expense.body.id}/`, admin, { status: "APPROVED" })).status).toBe(200);
    const overview = await api<{ rows: OverviewRow[] }>(request, "GET", "/staffs/payroll-overview/?year=2026&month=8", admin);
    expect(overview.status).toBe(200);
    expect(overview.body.rows.find((row) => row.staff_id === first.body.id)).toMatchObject({
      work_amount: 308625, reference_deduction_total: 10185, reference_net_work_amount: 298440,
      approved_expense_amount: 2500, reference_transfer_amount: 300940,
    });
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${QA_BASE}/workspace/staff/attendance?year=2026&month=8`);
      const payroll = page.getByTestId("staff-payroll-overview");
      await payroll.getByRole("searchbox", { name: "직원 이름 검색" }).fill(firstName);
      const staffRow = width === 390
        ? payroll.getByTestId("payroll-mobile-row").filter({ hasText: firstName })
        : payroll.getByRole("row").filter({ hasText: firstName });
      for (const value of ["308,625원", "10,185원", "298,440원", "2,500원", "300,940원"]) {
        await expect(staffRow).toContainText(value);
      }
      await expect(payroll).toContainText("기본 공제 3.3%");
      await expect(payroll).toContainText("이체 예정액");
      await assertNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`staff-payroll-${width}.png`) });
    }
    await gotoAndSettle(page, `${QA_BASE}/workspace/staff/attendance?staffId=${first.body.id}&year=2026&month=8`);
    await page.getByRole("tab", { name: "월 마감 탭", exact: true }).click();
    await page.getByRole("button", { name: "월 마감", exact: true }).click();
    const closeResponse = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/staffs/work-month-locks/"));
    await page.getByRole("alertdialog", { name: "2026년 8월 마감" }).getByRole("button", { name: "월 마감", exact: true }).click();
    expect((await closeResponse).ok()).toBe(true);
    await page.reload();
    const closed = await api<{ rows: OverviewRow[] }>(request, "GET", "/staffs/payroll-overview/?year=2026&month=8", admin);
    expect(closed.body.rows.find((row) => row.staff_id === first.body.id)).toMatchObject({ settlement_status: "CLOSED", work_amount: 308625 });
    await page.getByRole("tab", { name: "급여 정산 탭", exact: true }).click();
    await expect(page.getByText("기본 공제 3.3%", { exact: true }).last()).toBeVisible();
    await expect(page.getByText("300,940원", { exact: true }).last()).toBeVisible();
    const pdfPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "PDF 명세", exact: true }).click();
    const pdf = await pdfPromise;
    const pdfPath = testInfo.outputPath("payroll.pdf");
    await pdf.saveAs(pdfPath);
    expect((await readFile(pdfPath)).subarray(0, 5).toString()).toBe("%PDF-");
    await page.getByRole("tab", { name: "리포트 탭", exact: true }).click();
    await expect(page.getByText("이체 예정액", { exact: true }).last()).toBeVisible();
    const excelPromise = page.waitForEvent("download", { timeout: 120_000 });
    await page.getByRole("button", { name: "XLSX", exact: true }).click();
    const excel = await excelPromise;
    const excelPath = testInfo.outputPath("payroll.xlsx");
    await excel.saveAs(excelPath);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(excelPath);
    const sheet = workbook.worksheets[0];
    const exported = sheet.getRows(2, sheet.rowCount - 1)?.find((row) => row.getCell(1).value === firstName);
    expect(exported).toBeDefined();
    expect([5, 6, 7, 8, 9].map((column) => exported!.getCell(column).value))
      .toEqual([308625, 10185, 298440, 2500, 300940]);
    await assertNoHorizontalOverflow(page);
    expect((await api(request, "PATCH", `/staffs/work-records/${record.body.id}/`, admin, { end_date: "2026-08-20" })).status).toBe(400);
    // A separate QA employee closes a different period directly from mobile payroll.
    const mobileShift = await api(request, "POST", "/staffs/work-records/", admin, {
      staff: second.body.id, work_type: workType.body.id, date: "2026-07-10",
      start_time: "09:00", end_time: "11:00", break_minutes: 0,
    });
    expect(mobileShift.status).toBe(201);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/mobile/staff/${second.body.id}`);
    await page.locator('input[type="month"]').fill("2026-07");
    await page.getByRole("button", { name: "급여", exact: true }).click();
    await expect(page.getByText("월을 마감하면 근태·환급 정산이 고정됩니다")).toBeVisible();
    await page.getByRole("button", { name: "월 마감", exact: true }).click();
    await page.getByRole("button", { name: "마감", exact: true }).click();
    for (const reload of [false, true]) {
      if (reload) {
        await page.reload();
        await page.locator('input[type="month"]').fill("2026-07");
        await page.getByRole("button", { name: "급여", exact: true }).click();
      }
      await expect(page.getByRole("button", { name: "마감됨" })).toBeVisible();
      await expect(page.getByText("정산 합계(공제 전)").locator("..")).toContainText("24,690원");
      await assertNoHorizontalOverflow(page);
    }
    const selfContext = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const selfPage = await selfContext.newPage();
    const selfBoundary = await installQaStudentParentBoundary(selfPage, request);
    const selfGuards = attachStrictBrowserGuards(selfPage);
    try {
      await gotoAndSettle(selfPage, `${QA_BASE}/login/${QA_TENANT}`);
      await selfPage.getByTestId("login-username").fill(username);
      await selfPage.getByTestId("login-password").fill(QA_STUDENT_PASSWORD);
      await selfPage.getByTestId("login-submit").click();
      await expect(selfPage).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
      await acknowledgeInitialAccountPromptsIfVisible(selfPage);
      await selfPage.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?", exact: true })
        .getByRole("button", { name: /^출근하지 않고 로그인/ }).click();
      await gotoAndSettle(selfPage, `${QA_BASE}/workspace/mobile/my-records`);
      for (const reload of [false, true]) {
        if (reload) await selfPage.reload({ waitUntil: "domcontentloaded" });
        await selfPage.getByLabel("조회 월").fill("2026-08");
        await expect(selfPage.getByText("이체 예정액", { exact: true }).locator("..")).toContainText("300,940원");
        await expect(selfPage.getByText("공제 후 급여", { exact: true }).locator("..")).toContainText("298,440원");
        await expect(selfPage.getByText("적용 시급 12,345원", { exact: true })).toBeVisible();
        await assertNoHorizontalOverflow(selfPage);
      }
      await selfPage.screenshot({ path: testInfo.outputPath("staff-self-payroll-390.png") });
      selfBoundary.assertClean(); selfGuards.assertZeroDefects();
    } finally { await selfContext.close(); }
    expect((await api(request, "PATCH", `/staffs/${first.body.id}/`, admin, { is_active: false })).status).toBe(200);
    const retired = await api<{ rows: OverviewRow[] }>(request, "GET", "/staffs/payroll-overview/?year=2026&month=8", admin);
    expect(retired.body.rows.find((row) => row.staff_id === first.body.id)).toMatchObject({
      is_active: false, settlement_status: "CLOSED", reference_transfer_amount: 300940,
    });
    expect([401, 403]).toContain((await api(request, "GET", "/staffs/me/", staffToken)).status);
    // Financial/audit history remains immutable. The existing SSM scenario teardown
    // deletes this exact disposable tenant's bounded payroll graph and verifies user/tenant zero.
    boundary.assertClean();
  });
});
