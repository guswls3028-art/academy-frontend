import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import ExcelJS from "exceljs";
import type { Download, Page, Route } from "@playwright/test";
import {
  installLocalAuthApiStubs,
  installTenantOneInitScript,
} from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";
import { installWorkspaceReadApiStubs } from "../helpers/workspaceReadApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

test.describe("expense list integrity", () => {
  const expense = (id: number) => ({
    id, staff: 1, staff_name: "김조교", date: "2026-08-22",
    title: `환급 원장 ${id}`, amount: 1000, memo: "", status: "APPROVED",
    approved_at: "2026-08-22T01:00:00Z", approved_by: 12, approved_by_name: "관리자",
    created_at: "2026-08-22T01:00:00Z", updated_at: "2026-08-22T01:00:00Z",
  });
  const routeUrl = `${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`;
  test.beforeEach(async ({ page }) => { await seedAuth(page); });

  for (const width of [1366, 390]) {
    test(`malformed 200 shows error then ordinary create and reload recover at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.clock.setFixedTime(new Date("2026-08-22T12:00:00+09:00"));
      let valid = false;
      const saved: Array<Record<string, unknown>> = [expense(31)];
      await mockStaffApi(page, { expenses: saved, onExpenseCreate: (body) => {
        saved.push({ ...expense(92), ...body, status: "PENDING", approved_at: null,
          approved_by: null, approved_by_name: null });
      } });
      await page.route("**/api/v1/staffs/expense-records/**", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        return route.fulfill({ json: valid ? saved : { detail: "invalid successful envelope" } });
      });
      await gotoAndSettle(page, routeUrl);
      await expect(page.getByText("선결제 환급 내역을 불러오지 못했습니다", { exact: true })).toBeVisible();
      await expect(page.getByText("선결제 환급 없음", { exact: true })).toHaveCount(0);
      await expect(page.getByTestId(/^staff-expense-\d+$/)).toHaveCount(0);
      await expect(page.getByRole("group", { name: "선결제 환급 상태 필터" })).toHaveCount(0);
      await page.screenshot({ path: `test-results/expense-integrity-error-${width}.png`, fullPage: true });
      valid = true;
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      const section = page.getByRole("heading", { name: "직원 선결제 환급" }).locator("xpath=ancestor::section");
      await expect(page.getByTestId("staff-expense-31")).toBeVisible();
      await section.getByRole("button", { name: "추가", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "선결제 환급 추가" });
      await dialog.getByLabel("항목 *", { exact: true }).fill("정상 복구 환급");
      await dialog.getByLabel("금액(원) *", { exact: true }).fill("1500");
      await dialog.getByRole("button", { name: "추가", exact: true }).click();
      await expect(dialog).not.toBeVisible();
      await expect(page.getByTestId("staff-expense-92")).toContainText("정상 복구 환급");
      await page.reload();
      await expect(page.getByTestId("staff-expense-92")).toContainText("1,500원");
      await expect(page.getByRole("group", { name: "선결제 환급 상태 필터" })).toContainText("2건 · 2,500원");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/expense-integrity-recovery-${width}.png`, fullPage: true });
    });

    test(`501 paginated expenses retain every row and exact scope at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockStaffApi(page);
      const rows = Array.from({ length: 501 }, (_, index) => expense(index + 1));
      const pages: number[] = [];
      let firstAuth: string | undefined;
      await page.route("**/api/v1/staffs/expense-records/**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const current = Number(url.searchParams.get("page") || 1);
        expect(Object.fromEntries([...url.searchParams].filter(([key]) => key !== "page"))).toEqual({
          staff: "1", date_from: "2026-08-01", date_to: "2026-08-31", page_size: "500",
        });
        const headers = await request.allHeaders();
        expect(headers["x-tenant-code"]).toBe("hakwonplus");
        expect(headers.authorization).toMatch(/^Bearer /);
        firstAuth ??= headers.authorization;
        expect(headers.authorization).toBe(firstAuth);
        pages.push(current);
        const next = new URL(url);
        next.searchParams.set("page", "2");
        return route.fulfill({ json: { count: 501, next: current === 1 ? next.href : null,
          previous: current === 1 ? null : url.href, results: current === 1 ? rows.slice(0, 500) : rows.slice(500) } });
      });
      await gotoAndSettle(page, routeUrl);
      await expect(page.getByTestId(/^staff-expense-\d+$/)).toHaveCount(501);
      await expect(page.getByTestId("staff-expense-501")).toContainText("환급 원장 501");
      await expect(page.getByRole("group", { name: "선결제 환급 상태 필터" })).toContainText("501건 · 501,000원");
      expect(pages).toEqual([1, 2]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/expense-integrity-501-${width}.png` });
    });
  }
});

async function expectWorkspaceTabsLayout(page: Page, expectedRows: number) {
  const tabs = page.getByRole("tab", { name: "근태 탭", exact: true }).locator("..");
  const layout = await tabs.evaluate((element) => {
    const container = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll<HTMLButtonElement>("[role='tab']")).map((tab) => {
      const bounds = tab.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(tab);
      const textRects = Array.from(range.getClientRects());
      return {
        label: tab.textContent?.trim(),
        top: Math.round(bounds.top),
        height: bounds.height,
        textLines: new Set(textRects.map((rect) => Math.round(rect.top))).size,
        textFits: textRects.every((rect) => rect.left >= bounds.left && rect.right <= bounds.right),
        buttonFits: bounds.left >= Math.max(0, container.left)
          && bounds.right <= Math.min(window.innerWidth, container.right),
      };
    });
  });
  const width = page.viewportSize()!.width;
  await test.info().attach(`staff-workspace-tabs-${width}-layout`, {
    body: JSON.stringify(layout, null, 2),
    contentType: "application/json",
  });
  await page.screenshot({ path: test.info().outputPath(`staff-workspace-tabs-${width}.png`) });
  expect(layout.map((tab) => tab.label)).toEqual(["근태", "비용/경비", "월 마감", "급여 정산", "리포트"]);
  for (const tab of layout) {
    expect(tab.textLines, `${tab.label} is readable on one line`).toBe(1);
    expect(tab.textFits, `${tab.label} text stays inside its button`).toBe(true);
    expect(tab.buttonFits, `${tab.label} is not clipped or horizontally hidden`).toBe(true);
    if (width <= 640) expect(tab.height, `${tab.label} touch height`).toBeGreaterThanOrEqual(44);
  }
  expect(new Set(layout.map((tab) => tab.top)).size).toBe(expectedRows);
}

async function staffWorkbookRows(download: Download): Promise<string[][]> {
  const path = await download.path();
  if (!path) throw new Error("다운로드한 직원 목록의 로컬 경로를 확인할 수 없습니다.");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  const worksheet = workbook.getWorksheet("직원목록") ?? workbook.worksheets[0];
  if (!worksheet) throw new Error("직원 목록에 워크시트가 없습니다.");

  return worksheet.getSheetValues().slice(1).map((row) =>
    (Array.isArray(row) ? row.slice(1) : []).map((value) => String(value ?? "")),
  );
}

function localJwt(): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
  })}.sig`;
}

const activeStaff = {
  id: 1,
  name: "김조교",
  phone: "01012345678",
  role: "ASSISTANT",
  position: "ASSISTANT",
  position_label: "조교",
  account_role: "STAFF",
  is_active: true,
  is_manager: false,
  can_manage_staff: false,
  pay_type: "HOURLY",
  staff_work_types: [
    {
      id: 11,
      staff: 1,
      work_type: {
        id: 21,
        name: "채점",
        base_hourly_wage: 12000,
        color: "#2563eb",
        is_active: true,
      },
      effective_hourly_wage: 12000,
    },
  ],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
};

const inactiveMonthlyStaff = {
  ...activeStaff,
  id: 2,
  name: "이퇴사",
  phone: "01087654321",
  role: "TEACHER",
  position: "INSTRUCTOR",
  position_label: "강사",
  account_role: "TEACHER",
  is_active: false,
  pay_type: "MONTHLY",
  staff_work_types: [],
};

const adminDirectorStaff = {
  ...activeStaff,
  id: 3,
  name: "박철",
  phone: "01035023313",
  position: "DIRECTOR",
  position_label: "실장",
  account_role: "ADMIN",
  is_manager: false,
  can_manage_staff: true,
  staff_work_types: [],
};

async function seedAuth(page: Page) {
  await installLocalAuthApiStubs(page);
  await installTenantOneInitScript(page);
  const token = localJwt();
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, token);
}

async function mockStaffApi(
  page: Page,
  options?: {
    lockFailure?: boolean;
    onStaffPatch?: (body: Record<string, unknown>) => void;
    onPasswordReset?: (body: Record<string, unknown>) => void;
    workRecords?: Array<Record<string, unknown>>;
    onWorkRecordsFetch?: () => void;
    onWorkRecordCreate?: (body: Record<string, unknown>) => void;
    onWorkRecordPatch?: (id: number, body: Record<string, unknown>) => void;
    expenses?: Array<Record<string, unknown>>;
    onExpensesFetch?: () => void;
    onExpenseCreate?: (body: Record<string, unknown>) => void;
    onExpensePatch?: (id: number, body: Record<string, unknown>) => void;
    onExpenseDelete?: (id: number) => void;
    onWorkMonthLock?: (body: Record<string, unknown>) => void;
    profileExpenses?: Array<Record<string, unknown>>;
    onProfileExpenseCreate?: (body: Record<string, unknown>) => void;
    onProfileExpenseDelete?: (id: number) => void;
    transformPayrollOverview?: (
      overview: Record<string, unknown>,
      context: { year: number; month: number; requestNumber: number },
    ) => Record<string, unknown>;
    payrollOverviewDelayMs?: number;
    enableStaffClock?: boolean;
    onStaffClockStart?: () => void;
    onStaffClockEnd?: () => void;
  },
) {
  let workMonthLocked = false;
  let payrollOverviewRequestNumber = 0;
  let ownClockState: "OFF" | "WORKING" = "OFF";
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    const path = requestUrl.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (path === "/billing/overdue-notices/" && request.method() === "GET") {
      return json({ count: 0, next: null, results: [] });
    }
    if (path === "/core/program/" && request.method() === "GET") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스",
        ui_config: { login_title: "학원플러스", login_subtitle: "학원 관리 시스템" },
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/" && request.method() === "GET") {
      return json({
        id: 12,
        username: "t1_admin97",
        name: "관리자",
        phone: null,
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        linkedStudents: null,
        must_change_password: false,
      });
    }
    if (path === "/staffs/me/" && request.method() === "GET") {
      if (options?.enableStaffClock) {
        return json({
          is_authenticated: true,
          is_superuser: false,
          is_staff: true,
          is_payroll_manager: true,
          is_owner: false,
          staff_id: 1,
          assigned_work_types: [
            { id: 21, name: "채점", hourly_wage: 12000 },
          ],
        });
      }
      return json({
        is_authenticated: true,
        is_superuser: false,
        is_staff: true,
        is_payroll_manager: true,
        is_owner: true,
        owner_display_name: "박원장",
        owner_phone: "01011112222",
      });
    }
    if (path === "/staffs/currently-working/" && request.method() === "GET") {
      return json([]);
    }
    if (options?.enableStaffClock && path === "/staffs/1/work-records/current/" && request.method() === "GET") {
      return ownClockState === "OFF"
        ? json({ status: "OFF" })
        : json({
            status: "WORKING",
            work_record_id: 901,
            date: "2026-08-21",
            started_at: "14:00:00",
            work_type: 21,
            work_type_name: "채점",
            hourly_wage: 12000,
            break_minutes: 0,
            break_total_seconds: 0,
          });
    }
    if (options?.enableStaffClock && path === "/staffs/1/work-records/start-work/" && request.method() === "POST") {
      ownClockState = "WORKING";
      options.onStaffClockStart?.();
      return json({
        id: 901,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-21",
        start_time: "14:00:00",
        end_time: null,
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: null,
        amount: null,
        resolved_hourly_wage: 12000,
        memo: "",
      }, 201);
    }
    if (options?.enableStaffClock && path === "/staffs/work-records/901/end_work/" && request.method() === "POST") {
      ownClockState = "OFF";
      options.onStaffClockEnd?.();
      return json({
        id: 901,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-21",
        start_time: "14:00:00",
        end_time: "15:00:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "1.00",
        amount: 12000,
        resolved_hourly_wage: 12000,
        memo: "",
      });
    }
    if (path === "/lectures/attendance/arrival-overview/" && request.method() === "GET") {
      return json({
        today: "2026-08-21",
        range_end: "2026-08-27",
        range_days: 7,
        summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, time_unset: 0, overdue: 0 },
        items: [],
      });
    }
    if (
      (path === "/clinic/participants/" ||
        path === "/community/admin/posts/" ||
        path === "/students/registration_requests/" ||
        path === "/submissions/submissions/pending/") &&
      request.method() === "GET"
    ) {
      return json({ count: 0, next: null, previous: null, results: [] });
    }
    if (path === "/results/admin/teacher-dashboard-counts/" && request.method() === "GET") {
      return json({ video_failed: 0, qna_pending: 0, counsel_pending: 0, submission_pending: 0, homework_review_pending: 0, homework_review_by_homework: {} });
    }
    if (
      (path === "/community/admin/reports/pending-count/" ||
        path === "/community/notifications/unread-count/") &&
      request.method() === "GET"
    ) {
      return json({ count: 0 });
    }
    if (path === "/results/admin/clinic-targets/" && request.method() === "GET") {
      return json([]);
    }
    if (path === "/staffs/" && request.method() === "GET") {
      return json({
        count: 3,
        next: null,
        previous: null,
        results: [activeStaff, inactiveMonthlyStaff, adminDirectorStaff],
        owner: {
          id: null,
          name: "박원장",
          phone: "01011112222",
          role: "OWNER",
          position: "OWNER",
          position_label: "대표",
          account_role: "OWNER",
          is_owner: true,
          is_manager: true,
          can_manage_staff: true,
        },
      });
    }
    if (path === "/staffs/payroll-overview/" && request.method() === "GET") {
      const overview: Record<string, unknown> = {
        year: 2026,
        month: 8,
        date_from: "2026-08-01",
        date_to: "2026-08-31",
        totals: {
          staff_count: 2,
          work_hours: 28.5,
          work_amount: 342000,
          approved_expense_amount: 18000,
          pending_expense_amount: 30000,
          total_amount: 360000,
          reference_business_income_tax: 10260,
          reference_local_income_tax: 1026,
          reference_deduction_total: 11286,
          reference_net_work_amount: 330714,
          reference_transfer_amount: 348714,
          advisory_issue_count: 0,
          work_type_breakdown: [
            { work_type_id: 21, work_type_name: "채점", color: "#2563EB", record_count: 6, work_hours: 24, work_amount: 288000 },
            { work_type_id: 22, work_type_name: "강의", color: "#16A34A", record_count: 1, work_hours: 4.5, work_amount: 54000 },
          ],
          needs_review_count: 1,
          closed_count: 1,
        },
        rows: [
          {
            staff_id: 1,
            name: "김조교",
            position: "ASSISTANT",
            position_label: "조교",
            account_role: "STAFF",
            is_active: true,
            can_manage_staff: false,
            pay_type: "HOURLY",
            work_hours: 24,
            work_amount: 288000,
            approved_expense_amount: 12000,
            pending_expense_amount: 30000,
            pending_expense_count: 1,
            total_amount: 300000,
            reference_business_income_tax: 8640,
            reference_local_income_tax: 864,
            reference_deduction_total: 9504,
            reference_net_work_amount: 278496,
            reference_transfer_amount: 290496,
            work_type_breakdown: [{ work_type_id: 21, work_type_name: "채점", color: "#2563EB", record_count: 6, work_hours: 24, work_amount: 288000 }],
            open_work_record_count: 0,
            incomplete_work_record_count: 0,
            duplicate_work_record_count: 0,
            abnormal_long_work_record_count: 0,
            manually_edited_work_record_count: 0,
            advisory_issue_count: 0,
            assigned_work_type_count: 1,
            locked: false,
            snapshot_exists: false,
            settlement_status: "NEEDS_REVIEW",
            can_close: false,
          },
          {
            staff_id: 2,
            name: "이퇴사",
            position: "INSTRUCTOR",
            position_label: "강사",
            account_role: "TEACHER",
            is_active: false,
            can_manage_staff: false,
            pay_type: "HOURLY",
            work_hours: 4.5,
            work_amount: 54000,
            approved_expense_amount: 6000,
            pending_expense_amount: 0,
            pending_expense_count: 0,
            total_amount: 60000,
            reference_business_income_tax: 1620,
            reference_local_income_tax: 162,
            reference_deduction_total: 1782,
            reference_net_work_amount: 52218,
            reference_transfer_amount: 58218,
            work_type_breakdown: [{ work_type_id: 22, work_type_name: "강의", color: "#16A34A", record_count: 1, work_hours: 4.5, work_amount: 54000 }],
            open_work_record_count: 0,
            incomplete_work_record_count: 0,
            duplicate_work_record_count: 0,
            abnormal_long_work_record_count: 0,
            manually_edited_work_record_count: 0,
            advisory_issue_count: 0,
            assigned_work_type_count: 0,
            locked: true,
            snapshot_exists: true,
            settlement_status: "CLOSED",
            can_close: false,
          },
        ],
      };
      payrollOverviewRequestNumber += 1;
      if (options?.payrollOverviewDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.payrollOverviewDelayMs));
      }
      return json(options?.transformPayrollOverview?.(overview, {
        year: Number(requestUrl.searchParams.get("year")),
        month: Number(requestUrl.searchParams.get("month")),
        requestNumber: payrollOverviewRequestNumber,
      }) ?? overview);
    }
    if (path === "/staffs/1/" && request.method() === "GET") {
      return json({
        ...activeStaff,
        user: 101,
        user_username: "assistant1",
        user_is_staff: true,
      });
    }
    if (path === "/staffs/3/" && request.method() === "GET") {
      return json({
        ...adminDirectorStaff,
        user: 103,
        user_username: "director-admin",
        user_is_staff: true,
      });
    }
    if (path === "/staffs/1/" && request.method() === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onStaffPatch?.(body);
      return json({ ...activeStaff, ...body });
    }
    if (path === "/staffs/1/change-password/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onPasswordReset?.(body);
      return json({ detail: "비밀번호가 변경되었습니다." });
    }
    if (path === "/staffs/1/summary/" && request.method() === "GET") {
      return json({
        staff_id: 1,
        work_hours: 24,
        work_amount: 288000,
        expense_amount: 12000,
        total_amount: 300000,
        reference_business_income_tax: 8640,
        reference_local_income_tax: 864,
        reference_deduction_total: 9504,
        reference_net_work_amount: 278496,
        reference_transfer_amount: 290496,
      });
    }
    if (path === "/staffs/3/summary/" && request.method() === "GET") {
      return json({
        staff_id: 3,
        work_hours: 0,
        work_amount: 0,
        expense_amount: 0,
        total_amount: 0,
        reference_business_income_tax: 0,
        reference_local_income_tax: 0,
        reference_deduction_total: 0,
        reference_net_work_amount: 0,
        reference_transfer_amount: 0,
      });
    }
    const summaryMatch = path.match(/^\/staffs\/(\d+)\/summary\/$/);
    if (summaryMatch && request.method() === "GET") {
      return json({
        staff_id: Number(summaryMatch[1]),
        work_hours: 0,
        work_amount: 0,
        expense_amount: 0,
        total_amount: 0,
        reference_business_income_tax: 0,
        reference_local_income_tax: 0,
        reference_deduction_total: 0,
        reference_net_work_amount: 0,
        reference_transfer_amount: 0,
      });
    }
    if (path === "/staffs/work-month-locks/" && request.method() === "GET") {
      if (options?.lockFailure) {
        return json({ detail: "temporary failure" }, 503);
      }
      const results = workMonthLocked
        ? [{
            id: 71,
            staff: 1,
            staff_name: "김조교",
            year: 2026,
            month: 8,
            is_locked: true,
            locked_by: 12,
            locked_by_name: "관리자",
            created_at: "2026-08-22T04:00:00Z",
          }]
        : [];
      return json({ count: results.length, next: null, previous: null, results });
    }
    if (path === "/staffs/work-month-locks/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      workMonthLocked = true;
      options?.onWorkMonthLock?.(body);
      return json({
        id: 71,
        staff: 1,
        staff_name: "김조교",
        year: 2026,
        month: 8,
        is_locked: true,
        locked_by: 12,
        locked_by_name: "관리자",
        created_at: "2026-08-22T04:00:00Z",
      }, 201);
    }
    if (path === "/staffs/work-records/" && request.method() === "GET") {
      options?.onWorkRecordsFetch?.();
      const workRecords = options?.workRecords ?? [];
      return json({ count: workRecords.length, next: null, previous: null, results: workRecords });
    }
    if (path === "/staffs/work-records/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onWorkRecordCreate?.(body);
      return json({ id: 91, staff_name: "김조교", work_type_name: "채점", ...body }, 201);
    }
    const workRecordMatch = path.match(/^\/staffs\/work-records\/(\d+)\/$/);
    if (workRecordMatch && request.method() === "PATCH") {
      const id = Number(workRecordMatch[1]);
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onWorkRecordPatch?.(id, body);
      const existing = options?.workRecords?.find((record) => record.id === id) ?? {};
      return json({ ...existing, ...body, id, updated_at: "2026-08-22T03:00:00Z" });
    }
    if (path === "/staffs/expense-records/" && request.method() === "GET") {
      options?.onExpensesFetch?.();
      const expenses = options?.expenses ?? [];
      return json({ count: expenses.length, next: null, previous: null, results: expenses });
    }
    if (path === "/staffs/expense-records/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onExpenseCreate?.(body);
      return json({ id: 92, staff_name: "김조교", status: "PENDING", ...body }, 201);
    }
    const expenseMatch = path.match(/^\/staffs\/expense-records\/(\d+)\/$/);
    if (expenseMatch && request.method() === "PATCH") {
      const id = Number(expenseMatch[1]);
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onExpensePatch?.(id, body);
      const existing = options?.expenses?.find((expense) => expense.id === id) ?? {};
      return json({ ...existing, ...body, id, updated_at: "2026-08-02T09:00:00Z" });
    }
    if (expenseMatch && request.method() === "DELETE") {
      const id = Number(expenseMatch[1]);
      options?.onExpenseDelete?.(id);
      return route.fulfill({ status: 204, body: "" });
    }
    if (path === "/core/profile/expenses/" && request.method() === "GET") {
      return json(options?.profileExpenses ?? []);
    }
    if (path === "/core/profile/expenses/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      options?.onProfileExpenseCreate?.(body);
      return json({ id: 91, ...body }, 201);
    }
    const profileExpenseMatch = path.match(/^\/core\/profile\/expenses\/(\d+)\/$/);
    if (profileExpenseMatch && request.method() === "DELETE") {
      const id = Number(profileExpenseMatch[1]);
      options?.onProfileExpenseDelete?.(id);
      return route.fulfill({ status: 204, body: "" });
    }
    if (path === "/staffs/work-types/" && request.method() === "GET") {
      return json({ count: 0, next: null, previous: null, results: [] });
    }
    if (path === "/staffs/staff-work-types/" && request.method() === "GET") {
      return json({
        count: activeStaff.staff_work_types.length,
        next: null,
        previous: null,
        results: activeStaff.staff_work_types,
      });
    }
    if (path === "/staffs/payroll-snapshots/" && request.method() === "GET") {
      return json({ count: 0, next: null, previous: null, results: [] });
    }
    return route.fallback();
  });
}

test.describe("직원 운영 계약", () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
  });

  test("직원 목록은 두 번째 페이지까지 엑셀과 모바일 검색에 포함한다", async ({ page }) => {
    const cpu = await page.context().newCDPSession(page);
    await mockStaffApi(page);
    const staffRows = Array.from({ length: 501 }, (_, index) => ({
      ...activeStaff,
      id: index + 1,
      name: `검증직원 ${String(index + 1).padStart(3, "0")}`,
      staff_work_types: [],
    }));
    const requestedPages: number[] = [];
    await page.route("**/api/v1/staffs/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname !== "/api/v1/staffs/") return route.fallback();
      const currentPage = Number(url.searchParams.get("page") || "1");
      requestedPages.push(currentPage);
      expect(url.searchParams.get("page_size")).toBe("500");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          count: 501,
          next: currentPage === 1 ? "/api/v1/staffs/?page=2&page_size=500" : null,
          results: staffRows.slice((currentPage - 1) * 500, currentPage * 500),
          owner: currentPage === 1 ? {
            id: null, name: "검증대표", role: "OWNER", account_role: "OWNER",
            position: "OWNER", position_label: "대표", can_manage_staff: true, is_owner: true,
          } : null,
        }),
      });
    });
    await gotoAndSettle(page, `${BASE}/workspace/staff/home`);
    await expect(page.getByRole("checkbox", { name: "검증직원 001 선택" })).toBeVisible();
    // Stress actual roster interactions after the source modules have loaded.
    await cpu.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await expect(page.getByRole("row", { name: "대표", exact: true })).toContainText("검증대표");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "직원 목록 엑셀", exact: true }).click();
    const exported = await staffWorkbookRows(await download);
    expect(exported.slice(1)).toHaveLength(501);
    expect(exported.slice(1).map((row) => row[exported[0].indexOf("이름")])).toContain("검증직원 501");
    expect(requestedPages).toEqual([1, 2]);

    await page.getByRole("checkbox", { name: "검증직원 001 선택" }).check();
    await page.getByRole("navigation", { name: "직원 목록 페이지" }).getByRole("button", { name: "다음", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "검증직원 001 선택" })).toHaveCount(0);
    await page.getByRole("checkbox", { name: "검증직원 051 선택" }).check();
    const selectedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "직원 목록 엑셀", exact: true }).click();
    const selectedExport = await staffWorkbookRows(await selectedDownload);
    expect(selectedExport.slice(1).map((row) => row[selectedExport[0].indexOf("이름")])).toEqual(["검증직원 001", "검증직원 051"]);

    await page.setViewportSize({ width: 390, height: 844 });
    await cpu.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "검증직원 001 선택" })).toBeVisible();
    await cpu.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.getByPlaceholder("이름 / 전화번호 검색").fill("검증직원 501");
    await expect(page.getByRole("checkbox", { name: "검증직원 501 선택" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: test.info().outputPath("staff-search-501-390.png"), fullPage: true });
    expect(requestedPages).toEqual([1, 2, 1, 2]);
  });

  for (const failure of ["조회 실패", "중복 응답", "누락 응답"] as const) {
    test(`직원 목록의 다음 페이지 ${failure}는 부분 엑셀을 막고 다시 조회로 복구한다`, async ({ page }) => {
      await mockStaffApi(page);
      const staffRows = Array.from({ length: 501 }, (_, index) => ({
        ...activeStaff,
        id: index + 1,
        name: `검증직원 ${String(index + 1).padStart(3, "0")}`,
        staff_work_types: [],
      }));
      let failing = true;
      await page.route("**/api/v1/staffs/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname !== "/api/v1/staffs/") return route.fallback();
        const currentPage = Number(url.searchParams.get("page") || "1");
        if (failing && currentPage === 2 && failure === "조회 실패") {
          return route.fulfill({ status: 400, contentType: "application/json", body: '{"detail":"QA page failure"}' });
        }
        const results = failing && currentPage === 2
          ? failure === "중복 응답" ? [staffRows[0]] : []
          : staffRows.slice((currentPage - 1) * 500, currentPage * 500);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ count: 501, next: currentPage === 1 ? "?page=2" : null, results }),
        });
      });
      await gotoAndSettle(page, `${BASE}/workspace/staff/home`);
      await expect(page.getByText("직원 목록을 불러올 수 없습니다", { exact: true })).toBeVisible();
      await expect(page.getByRole("checkbox", { name: "검증직원 001 선택" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "직원 목록 엑셀", exact: true })).toBeDisabled();

      failing = false;
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "검증직원 001 선택" })).toBeVisible();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "직원 목록 엑셀", exact: true }).click();
      expect((await staffWorkbookRows(await download)).slice(1)).toHaveLength(501);
      await page.getByPlaceholder("이름 / 전화번호 검색").fill("검증직원 501");
      await expect(page.getByRole("checkbox", { name: "검증직원 501 선택" })).toBeVisible();
    });
  }

  test("검색에 숨은 선택 직원도 엑셀·비밀번호·퇴사 대상에서 누락하지 않는다", async ({ page }) => {
    let passwordBody: Record<string, unknown> | undefined;
    let staffPatch: Record<string, unknown> | undefined;
    await mockStaffApi(page, {
      onPasswordReset: (body) => { passwordBody = body; },
      onStaffPatch: (body) => { staffPatch = body; },
    });
    await page.goto(`${BASE}/workspace/staff/home`);
    await expect(page.getByRole("checkbox", { name: "김조교 선택" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("checkbox", { name: "김조교 선택" }).check();
    await page.getByPlaceholder("이름 / 전화번호 검색").fill("박철");
    await expect(page.getByRole("checkbox", { name: "김조교 선택" })).toHaveCount(0);

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "직원 목록 엑셀", exact: true }).click();
    const exported = await staffWorkbookRows(await download);
    expect(exported.slice(1).map((row) => row[exported[0].indexOf("이름")])).toEqual(["김조교"]);

    await page.getByRole("button", { name: "비밀번호 변경", exact: true }).click();
    const passwordDialog = page.getByRole("dialog", { name: "비밀번호 설정" });
    await expect(passwordDialog).toContainText("김조교");
    await passwordDialog.getByLabel("새 비밀번호", { exact: true }).fill("StaffPass22");
    await passwordDialog.getByLabel("새 비밀번호 확인", { exact: true }).fill("StaffPass22");
    await passwordDialog.getByRole("button", { name: "변경", exact: true }).click();
    await expect.poll(() => passwordBody).toEqual({ password: "StaffPass22" });
    await expect(passwordDialog).toBeHidden();

    await page.getByRole("button", { name: "퇴사 처리", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "퇴사 처리 확인" });
    await expect(confirmation).toContainText("김조교");
    await confirmation.getByRole("button", { name: "퇴사 처리", exact: true }).click();
    await expect.poll(() => staffPatch).toEqual({ is_active: false });
  });

  test("직원 행에서 활성 시급태그를 필요할 때 조회하고 실패한 목록을 다시 불러온다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await mockStaffApi(page);
    const assigned = { id: 21, name: "채점", base_hourly_wage: 12000, color: "#2563eb", is_active: true };
    const inactive = { ...assigned, id: 22, name: "종료된 수업", is_active: false };
    const scopes: Array<string | null> = [];
    let recover = false;
    let releaseFirst!: () => void;
    const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
    await page.route("**/api/v1/staffs/work-types/**", async (route) => {
      const scope = new URL(route.request().url()).searchParams.get("is_active");
      scopes.push(scope);
      if (scope === "true") {
        await firstResponse;
        if (!recover) return route.fulfill({ status: 400, json: { detail: "태그 조회 실패" } });
      }
      const results = scope === "true" ? [assigned] : [assigned, inactive];
      return route.fulfill({ json: { count: results.length, next: null, previous: null, results } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/staff/home`);
    const first = page.getByRole("button", { name: "김조교 시급태그 추가" });
    await expect(first).toBeVisible();
    expect(scopes).toEqual([]);
    await first.press("Enter");
    await expect(page.getByText("시급태그를 불러오는 중…", { exact: true })).toBeVisible();
    releaseFirst();
    await expect(page.getByText("시급태그를 불러오지 못했습니다.", { exact: true })).toBeVisible();
    recover = true;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(page.getByText("추가할 시급태그가 없습니다.", { exact: true })).toBeVisible();
    await first.click();
    await page.getByRole("button", { name: "박철 시급태그 추가" }).click();
    const option = page.getByRole("button", { name: "채점 (12,000원/시간)", exact: true });
    await option.click({ trial: true });
    await expect(page.getByRole("button", { name: /종료된 수업/ })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("staff-rate-menu-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "시급태그 생성 / 관리" }).click();
    const manager = page.getByRole("dialog", { name: "시급태그 관리" });
    await expect(manager.getByText("종료된 수업", { exact: true })).toBeVisible();
    await expect(manager.getByText("비활성", { exact: true })).toBeVisible();
    expect(scopes).toContain(null);
    await page.keyboard.press("Escape");
    await expect(manager).toBeHidden();
    await page.getByRole("checkbox", { name: "박철 선택" }).check();
    await page.getByRole("button", { name: "시급 태그 추가", exact: true }).click();
    const bulk = page.getByRole("dialog", { name: "시급 태그 추가" });
    await bulk.getByRole("button", { name: "채점 (12,000원/시간)" }).click();
    await expect(bulk.getByRole("button", { name: "1명에게 추가" })).toBeEnabled();
    await expect(bulk.getByRole("button", { name: /종료된 수업/ })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("staff-rate-assignment-390.png") });
  });

  test("시급 일괄 배정은 정확한 원 단위와 대상을 보여 주고 실패한 직원만 재시도한다", async ({ page }) => {
    await mockStaffApi(page);
    const calls: number[] = [];
    const workType = { id: 42, name: "수업 지원", base_hourly_wage: 12345, color: "#2563eb", is_active: true };
    await page.route("**/api/v1/staffs/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/v1/staffs/work-types/" && request.method() === "GET") {
        return route.fulfill({ json: { count: 1, next: null, previous: null, results: [workType] } });
      }
      if (path === "/api/v1/staffs/staff-work-types/" && request.method() === "POST") {
        const body = request.postDataJSON();
        calls.push(body.staff);
        expect(body.work_type_id).toBe(42);
        if (body.staff === 3 && calls.filter((id) => id === 3).length === 1) {
          return route.fulfill({ status: 400, json: { detail: "시급 배정을 확인한 후 다시 시도해 주세요." } });
        }
        return route.fulfill({ status: 201, json: { id: body.staff + 100, staff: body.staff, work_type: workType, effective_hourly_wage: 12345 } });
      }
      return route.fallback();
    });
    await page.goto(`${BASE}/workspace/staff/home`);
    await expect(page.getByRole("checkbox", { name: "김조교 선택" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("checkbox", { name: "김조교 선택" }).check();
    await page.getByRole("checkbox", { name: "박철 선택" }).check();
    await page.getByPlaceholder("이름 / 전화번호 검색").fill("박철");
    await page.getByRole("button", { name: "시급 태그 추가", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "시급 태그 추가" });
    await expect(dialog).toContainText("대상: 김조교, 박철");
    await dialog.getByRole("button", { name: "수업 지원 (12,345원/시간)", exact: true }).click();
    expect(calls).toEqual([]);
    await dialog.getByRole("button", { name: "2명에게 추가" }).click();
    await expect(dialog.getByRole("alert")).toContainText("추가 완료 1명 · 실패 1명");
    await expect(dialog.getByRole("alert")).toContainText("박철: 시급 배정을 확인한 후 다시 시도해 주세요.");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: test.info().outputPath("bulk-partial-failure-390.png") });
    await dialog.getByRole("button", { name: "실패한 1명 다시 시도" }).click();
    await expect(dialog).toBeHidden();
    expect(calls).toEqual([1, 3, 3]);
  });

  test("마감 급여와 이력의 기본 공제·이체 예정액 및 다운로드 실패 재시도를 표시한다", async ({ page }) => {
    await mockStaffApi(page);
    let exportAttempts = 0;
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("급여").addRow(["이체 예정액", 300940]);
    const xlsxBytes = Buffer.from(await workbook.xlsx.writeBuffer());
    await page.route("**/api/v1/jobs/qa-payroll-export-*/", (route) => route.fulfill({ json:
      exportAttempts === 1
        ? { job_id: "qa-payroll-export-1", status: "FAILED", error_message: "정산 파일 생성에 실패했습니다. 다시 시도해 주세요." }
        : { job_id: "qa-payroll-export-2", status: "DONE", result: { download_url: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${xlsxBytes.toString("base64")}`, filename: "payroll.xlsx" } },
    }));
    await page.route("**/api/v1/staffs/payroll-snapshots/**", async (route) => {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toEqual({ year: 2026, month: 8, force_rerun: true });
        exportAttempts += 1;
        return route.fulfill({ status: 202, json: { job_id: `qa-payroll-export-${exportAttempts}`, status: "PENDING" } });
      }
      return route.fulfill({ json: { count: 1, next: null, previous: null, results: [{
        id: 51, staff: 1, staff_name: "김조교", year: 2026, month: 8, work_hours: "25.00",
        work_amount: 308625, approved_expense_amount: 2500, total_amount: 311125,
        default_deduction: { business_income_tax: 9259, local_income_tax: 926,
          deduction_total: 10185, net_work_amount: 298440, transfer_amount: 300940 },
        generated_by_name: "원장", created_at: "2026-09-01T00:00:00Z",
      }] } });
    });
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${BASE}/workspace/staff/payroll-snapshot?staffId=1&year=2026&month=8`);
      await expect(page.getByText("기본 공제 3.3%", { exact: true }).last()).toBeVisible();
      for (const amount of ["-10,185원", "298,440원", "300,940원"]) {
        await expect(page.getByText(amount, { exact: true }).last()).toBeVisible();
      }
      await page.reload();
      await expect(page.getByText("300,940원", { exact: true }).last()).toBeVisible();
      await page.locator(".staff-payroll-card").last().scrollIntoViewIfNeeded();
      await expect(page.getByText("300,940원", { exact: true }).last()).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath(`deduction-snapshot-${width}.png`), fullPage: true });
      await page.getByRole("tab", { name: "리포트 탭", exact: true }).click();
      const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "급여 이력", exact: true }) });
      await expect(history).toBeVisible();
      const plannedTransfer = history.getByText("이체 예정액", { exact: true });
      await expect(plannedTransfer).toBeVisible();
      await expect(plannedTransfer.locator("..")).toContainText("300,940원");
      await plannedTransfer.scrollIntoViewIfNeeded();
      await expect(plannedTransfer).toBeInViewport();
      const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(documentWidth).toBeLessThanOrEqual(width);
      await page.screenshot({ path: test.info().outputPath(`deduction-history-${width}.png`), fullPage: true });
    }
    const xlsx = page.getByRole("button", { name: "XLSX", exact: true });
    await xlsx.click();
    await expect(page.getByText("정산 파일 생성에 실패했습니다. 다시 시도해 주세요.", { exact: true }).last()).toBeVisible();
    await expect(xlsx).toBeEnabled();
    expect(exportAttempts).toBe(1);
    const downloaded = page.waitForEvent("download");
    await xlsx.click();
    expect(await staffWorkbookRows(await downloaded)).toEqual([["이체 예정액", "300940"]]);
    await expect(xlsx).toBeEnabled();
    expect(exportAttempts).toBe(2);
  });

  test("급여 첫 화면에서 전 직원의 합계와 검토 항목을 바로 비교한다", async ({ page }) => {
    await mockStaffApi(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const overview = page.getByTestId("staff-payroll-overview");
    await expect(overview.getByRole("heading", { name: "2026년 8월 급여판" })).toBeVisible();
    await expect(overview.getByRole("button", { name: "이전 달" })).toContainText("이전");
    await expect(overview.getByRole("button", { name: "다음 달" })).toContainText("다음");
    await expect(overview.getByText("342,000원", { exact: true }).first()).toBeVisible();
    const monthTotals = overview.getByRole("region", { name: "월 급여 합계" });
    await expect(monthTotals).toContainText("기본 공제 −11,286원 (3.3%)");
    await expect(monthTotals).toContainText("330,714원");
    await expect(monthTotals).toContainText("승인 환급 18,000원");
    await expect(overview.getByText("기본 공제 3.3%").first()).toBeVisible();
    const reviewMetric = overview.getByText("확인 필요 인원", { exact: true }).locator("..");
    await expect(reviewMetric.getByText("1명", { exact: true })).toBeVisible();
    await expect(reviewMetric).toContainText("기록 점검 0건");
    await expect(reviewMetric).toContainText("비용 대기 30,000원");
    const overviewTable = overview.getByRole("table");
    await expect(overviewTable.getByRole("columnheader", { name: "기본 공제 3.3%" })).toBeVisible();
    await expect(overviewTable.getByRole("columnheader", { name: "공제 후 급여", exact: true })).toBeVisible();
    await expect(overviewTable.getByText("비용 대기 1건")).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toBeVisible();
    await page.screenshot({
      path: "test-results/staff-payroll-overview-1366.png",
      fullPage: true,
    });

    const payrollFilter = overview.getByRole("group", { name: "급여 직원 필터" });
    await payrollFilter.getByRole("button", { name: "확인 필요", exact: true }).click();
    await expect(overviewTable.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);
    await overview.getByRole("button", { name: "다음 달" }).click();
    await expect(page).toHaveURL(/year=2026&month=9/);
    await expect(overview.getByRole("heading", { name: "2026년 9월 급여판" })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);
    await expect(payrollFilter.getByRole("button", { name: "확인 필요", exact: true })).toHaveAttribute("aria-pressed", "true");
    await overview.getByRole("button", { name: "이전 달" }).click();
    await expect(page).toHaveURL(/year=2026&month=8/);
    await expect(overviewTable.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);
    await expect(payrollFilter.getByRole("button", { name: "확인 필요", exact: true })).toHaveAttribute("aria-pressed", "true");

    await payrollFilter.getByRole("button", { name: "전체", exact: true }).click();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toBeVisible();

    await overviewTable.getByRole("button", { name: /김조교/ }).click();
    await expect(page).toHaveURL(/staffId=1/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });
    const mobileOverview = page.getByTestId("staff-payroll-overview");
    await expect(mobileOverview).toBeVisible();
    await expect(mobileOverview.getByText("348,714원", { exact: true }).first()).toBeVisible();
    const kimPayrollCard = mobileOverview.getByRole("button", { name: /김조교/ });
    await expect(kimPayrollCard).toContainText("재직");
    await expect(kimPayrollCard).toContainText("승인 환급");
    await expect(kimPayrollCard).toContainText("기본 공제 3.3%");
    await expect(kimPayrollCard).toContainText("공제 후 급여");
    await expect(kimPayrollCard).toContainText("12,000원");
    await expect(mobileOverview.getByRole("button", { name: /이퇴사/ })).toContainText("퇴사");
    const mobileControlReadback = await mobileOverview.evaluate((node) => {
      const metricLabels = Array.from(node.querySelectorAll<HTMLElement>("[data-testid='payroll-headline-metric'] > span"));
      const actionButtons = Array.from(node.querySelectorAll<HTMLElement>("[aria-label='이전 달'], [aria-label='다음 달']"));
      return {
        minimumMetricLabelFontSize: Math.min(...metricLabels.map((label) => Number.parseFloat(getComputedStyle(label).fontSize))),
        minimumActionHeight: Math.min(...actionButtons.map((button) => button.getBoundingClientRect().height)),
      };
    });
    expect(mobileControlReadback.minimumMetricLabelFontSize).toBeGreaterThanOrEqual(11);
    expect(mobileControlReadback.minimumActionHeight).toBeGreaterThanOrEqual(40);
    const mobileLayout = await page.evaluate(() => {
      const overview = document.querySelector<HTMLElement>("[data-testid='staff-payroll-overview']");
      return {
        fitsViewport: document.documentElement.scrollWidth <= window.innerWidth,
        overviewTop: overview?.getBoundingClientRect().top ?? Number.MAX_SAFE_INTEGER,
        panelCount: document.querySelectorAll(".staff-workspace-grid > .staff-panel").length,
      };
    });
    expect(mobileLayout.fitsViewport).toBe(true);
    expect(mobileLayout.overviewTop).toBeLessThan(Number.MAX_SAFE_INTEGER);
    expect(mobileLayout.panelCount).toBe(1);
    await kimPayrollCard.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: "test-results/staff-payroll-overview-390.png",
      fullPage: false,
    });
  });

  test("관리자가 실제 퇴근 날짜를 저장하면 목록과 새로고침 후에도 날짜를 보존한다", async ({ page }) => {
    const record: Record<string, unknown> = {
      id: 401, staff: 1, staff_name: "김조교", work_type: 21, work_type_name: "채점",
      date: "2026-08-20", start_time: "09:00", end_time: "10:00", end_date: "2026-08-21",
      break_minutes: 0, meal_minutes: 0, work_hours: "25.00", amount: 300000,
      resolved_hourly_wage: 12000, adjustment_amount: 0, is_manually_edited: false, memo: "",
    };
    let saved: Record<string, unknown> | undefined;
    await mockStaffApi(page, {
      workRecords: [record],
      onWorkRecordPatch: (_id, body) => {
        saved = body;
        Object.assign(record, body, { work_hours: "49.00", amount: 588000 });
      },
    });
    await gotoAndSettle(page, `${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, { timeout: 30_000 });
    const row = page.getByTestId("staff-work-record-401");
    await expect(row).toContainText("2026-08-21 퇴근");
    await row.getByRole("button", { name: "수정", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await dialog.locator("#work-record-end-date").click();
    const calendar = page.getByRole("dialog", { name: "날짜 선택" });
    await calendar.getByRole("button", { name: "22", exact: true }).click();
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => saved?.end_date).toBe("2026-08-22");
    await expect(row).toContainText("2026-08-22 퇴근");
    await page.reload();
    await expect(row).toContainText("2026-08-22 퇴근");
    await expect(row).toContainText("588,000");
    await page.setViewportSize({ width: 390, height: 844 });
    await row.getByRole("button", { name: "수정", exact: true }).click();
    await expect(dialog.locator("#work-record-end-date")).toContainText("2026");
    await page.screenshot({ path: test.info().outputPath("work-end-date-390.png") });
  });

  test("급여판 검색 직후 필터를 눌러도 아직 렌더 중인 검색 URL을 보존한다", async ({ page }) => {
    await mockStaffApi(page);
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8&payrollSort=amount-desc`, {
      waitUntil: "domcontentloaded",
    });
    const overview = page.getByTestId("staff-payroll-overview");
    await expect(overview.getByRole("searchbox", { name: "직원 이름 검색" })).toBeVisible();
    // Deliver both UI events before React can commit the router transition.
    // This deterministically reproduces a quick filter click on a busy browser.
    await overview.evaluate((element) => {
      const search = element.querySelector<HTMLInputElement>('input[type="search"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "김");
      search.dispatchEvent(new Event("input", { bubbles: true }));
      const filter = Array.from(element.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent === "확인 필요")!;
      filter.click();
    });
    await expect(page).toHaveURL((url) => (
      url.searchParams.get("payrollSearch") === "김"
      && url.searchParams.get("payrollFilter") === "review"
      && url.searchParams.get("payrollSort") === "amount-desc"
      && url.searchParams.get("year") === "2026"
      && url.searchParams.get("month") === "8"
    ));
    await expect(overview.getByRole("searchbox", { name: "직원 이름 검색" })).toHaveValue("김");
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);
  });

  test("급여판 검색·상태 필터와 명시적 복귀가 같은 월과 URL 문맥을 유지한다", async ({ page }) => {
    await mockStaffApi(page, {
      transformPayrollOverview: (overview) => {
        const rows = overview.rows as Array<Record<string, unknown>>;
        return {
          ...overview,
          totals: {
            ...(overview.totals as Record<string, unknown>),
            staff_count: 3,
            closed_count: 1,
          },
          rows: [
            ...rows,
            {
              ...rows[0],
              staff_id: 3,
              name: "박철",
              position: "DIRECTOR",
              position_label: "실장",
              account_role: "ADMIN",
              advisory_issue_count: 0,
              pending_expense_amount: 0,
              pending_expense_count: 0,
              settlement_status: "OPEN",
              can_close: true,
            },
          ],
        };
      },
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const overview = page.getByTestId("staff-payroll-overview");
    const filter = overview.getByRole("group", { name: "급여 직원 필터" });
    const search = overview.getByRole("searchbox", { name: "직원 이름 검색" });
    const sort = overview.getByRole("combobox", { name: "급여 직원 정렬" });
    await expect(filter.getByRole("button", { name: "전체", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(sort).toHaveValue("default");
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: /이퇴사/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: /박철/ })).toBeVisible();

    await sort.selectOption("amount-asc");
    await expect(page).toHaveURL(/payrollSort=amount-asc/);
    await expect(overview.locator("tbody tr").nth(0)).toContainText("이퇴사");
    await expect(overview.locator("tbody tr").nth(1)).toContainText("김조교");
    await expect(overview.locator("tbody tr").nth(2)).toContainText("박철");
    await sort.selectOption("amount-desc");
    await expect(page).toHaveURL(/payrollSort=amount-desc/);
    await expect(overview.locator("tbody tr").nth(0)).toContainText("김조교");
    await expect(overview.locator("tbody tr").nth(1)).toContainText("박철");
    await expect(overview.locator("tbody tr").nth(2)).toContainText("이퇴사");

    await search.fill("김");
    await expect(page).toHaveURL(/payrollSearch=%EA%B9%80/);
    await filter.getByRole("button", { name: "확인 필요", exact: true }).click();
    await expect(page).toHaveURL(/payrollFilter=review/);
    await expect(page).toHaveURL(/payrollSearch=%EA%B9%80/);
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: /이퇴사|박철/ })).toHaveCount(0);

    await overview.getByRole("button", { name: /김조교/ }).click();
    await expect(page).toHaveURL(/staffId=1/);
    await expect(page).toHaveURL(/year=2026&month=8/);
    await expect(page).toHaveURL(/payrollFilter=review/);
    await expect(page).toHaveURL(/payrollSearch=%EA%B9%80/);
    await expect(page).toHaveURL(/payrollSort=amount-desc/);

    await expect(page.getByRole("heading", { name: "선택 날짜 근무 상세", exact: true })).toBeVisible();
    await expectWorkspaceTabsLayout(page, 1);

    const detailRoutes = [
      ["근태", "/workspace/staff/attendance"],
      ["월 마감", "/workspace/staff/month-lock"],
      ["급여 정산", "/workspace/staff/payroll-snapshot"],
      ["리포트", "/workspace/staff/reports"],
      ["비용/경비", "/workspace/staff/expenses"],
    ] as const;
    for (const [tabName, pathname] of detailRoutes) {
      const tab = page.getByRole("tab", { name: `${tabName} 탭` });
      await tab.click();
      await expect(page).toHaveURL((url) => (
        url.pathname === pathname
        && url.searchParams.get("staffId") === "1"
        && url.searchParams.get("year") === "2026"
        && url.searchParams.get("month") === "8"
        && url.searchParams.get("payrollFilter") === "review"
        && url.searchParams.get("payrollSearch") === "김"
        && url.searchParams.get("payrollSort") === "amount-desc"
      ));
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }

    const overviewReturn = page.getByRole("button", { name: "전체 급여판", exact: true });
    await overviewReturn.focus();
    await expect(overviewReturn).toBeFocused();
    await overviewReturn.click();
    await expect(page).toHaveURL(/\/workspace\/staff\/attendance\?/);
    await expect(page).not.toHaveURL(/staffId=/);
    await expect(page).toHaveURL(/year=2026&month=8/);
    await expect(page).toHaveURL(/payrollFilter=review/);
    await expect(page).toHaveURL(/payrollSearch=%EA%B9%80/);
    await expect(page).toHaveURL(/payrollSort=amount-desc/);
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeFocused();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(filter.getByRole("button", { name: "확인 필요", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("김");
    await expect(sort).toHaveValue("amount-desc");
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: /이퇴사|박철/ })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await overview.getByRole("button", { name: /김조교/ }).click();
    const detailHeader = page.getByTestId("staff-workspace-detail-header");
    await expect(detailHeader).toBeFocused();
    const detailHeaderBounds = await detailHeader.boundingBox();
    expect(detailHeaderBounds).not.toBeNull();
    expect(detailHeaderBounds!.y).toBeGreaterThanOrEqual(0);
    expect(detailHeaderBounds!.y + detailHeaderBounds!.height).toBeLessThanOrEqual(844);
    const mobileOverviewReturn = page.getByRole("button", { name: "전체 급여판", exact: true });
    await expect(mobileOverviewReturn).toBeVisible();
    await expect.poll(async () => (await mobileOverviewReturn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(40);
    const mobileReturnLayout = await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll<HTMLElement>("button"))
        .find((node) => node.textContent?.includes("전체 급여판"));
      const bounds = button?.getBoundingClientRect();
      return {
        documentFits: document.documentElement.scrollWidth <= window.innerWidth,
        buttonFits: Boolean(bounds && bounds.left >= 0 && bounds.right <= window.innerWidth),
      };
    });
    expect(mobileReturnLayout).toEqual({ documentFits: true, buttonFits: true });
    await mobileOverviewReturn.focus();
    await expect(mobileOverviewReturn).toBeFocused();
    await expect(detailHeader).toContainText("근무기록 288,000원");
    await expect(page.getByRole("heading", { name: "선택 날짜 근무 상세", exact: true })).toBeVisible();
    await expectWorkspaceTabsLayout(page, 2);
    await page.screenshot({
      path: "test-results/staff-payroll-detail-return-390.png",
      fullPage: false,
    });
    for (const [tabName, pathname] of detailRoutes) {
      const tab = page.getByRole("tab", { name: `${tabName} 탭`, exact: true });
      await tab.focus();
      await expect(tab).toBeFocused();
      await tab.press("Enter");
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveURL((url) => (
        url.pathname === pathname
        && url.searchParams.get("staffId") === "1"
        && url.searchParams.get("year") === "2026"
        && url.searchParams.get("month") === "8"
        && url.searchParams.get("payrollFilter") === "review"
        && url.searchParams.get("payrollSearch") === "김"
        && url.searchParams.get("payrollSort") === "amount-desc"
      ));
    }
    await mobileOverviewReturn.press("Enter");
    await expect(page).not.toHaveURL(/staffId=/);
    await expect(page).toHaveURL(/year=2026&month=8/);
    await expect(page).toHaveURL(/payrollFilter=review/);
    await expect(page).toHaveURL(/payrollSearch=%EA%B9%80/);
    await expect(page).toHaveURL(/payrollSort=amount-desc/);
    await expect(overview.getByRole("button", { name: /김조교/ })).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("390px 급여판은 20명의 긴 이름·큰 금액·혼합 상태를 장부형으로 탐색한다", async ({ page }) => {
    const payrollStaffs = Array.from({ length: 20 }, (_, index) => {
      const id = 100 + index;
      const name = index === 0 ? "김민서윤하늘장기근무조교" : `직원 ${String(index + 1).padStart(2, "0")}`;
      const workAmount = 12_345_678 + index * 123_456;
      const approvedExpense = 98_765 + index * 1_000;
      const needsReview = index % 3 === 0;
      const workRecords = Array.from({ length: 10 }, (_, recordIndex) => {
        const amount = Math.floor(workAmount / 10) + (recordIndex < workAmount % 10 ? 1 : 0);
        const workHours = 8 + index / 20;
        return {
          id: id * 100 + recordIndex,
          staff: id,
          staff_name: name,
          work_type: 21,
          work_type_name: "채점",
          date: `2026-08-${String(needsReview && recordIndex === 1 ? 1 : recordIndex + 1).padStart(2, "0")}`,
          start_time: "09:00",
          end_time: `17:${String(index * 3).padStart(2, "0")}`,
          break_minutes: 0,
          meal_minutes: 0,
          work_hours: workHours,
          amount,
          adjustment_amount: amount - workHours * 12_000,
          resolved_hourly_wage: 12_000,
          is_manually_edited: false,
          memo: `${name} 8월 근무 ${recordIndex + 1}`,
          created_at: "2026-08-20T09:00:00Z",
          updated_at: "2026-08-20T09:00:00Z",
        };
      });
      const expenses = [
        {
          id: id * 100 + 81,
          staff: id,
          staff_name: name,
          date: "2026-08-12",
          title: `${name} 8월 승인 환급`,
          amount: approvedExpense,
          memo: "선택 직원의 승인된 선결제",
          status: "APPROVED",
          approved_at: "2026-08-12T09:00:00Z",
          approved_by: 12,
          approved_by_name: "관리자",
          created_at: "2026-08-12T08:00:00Z",
          updated_at: "2026-08-12T09:00:00Z",
        },
        ...(needsReview ? [{
          id: id * 100 + 82,
          staff: id,
          staff_name: name,
          date: "2026-08-13",
          title: `${name} 8월 대기 환급`,
          amount: 250_000,
          memo: "지급 전 확인할 선결제",
          status: "PENDING",
          approved_at: null,
          approved_by: null,
          approved_by_name: null,
          created_at: "2026-08-13T08:00:00Z",
          updated_at: "2026-08-13T08:00:00Z",
        }] : []),
      ];
      return {
        staff: {
          ...activeStaff,
          id,
          name,
          staff_work_types: activeStaff.staff_work_types.map((workType) => ({ ...workType, id: id * 100, staff: id })),
        },
        workAmount,
        approvedExpense,
        needsReview,
        closed: index % 3 === 1,
        workRecords,
        expenses,
      };
    });
    await mockStaffApi(page, {
      payrollOverviewDelayMs: 300,
      transformPayrollOverview: (overview) => {
        const base = (overview.rows as Array<Record<string, unknown>>)[0];
        const rows = payrollStaffs.map(({ staff, workAmount, approvedExpense, needsReview, closed, workRecords }, index) => {
          const businessIncomeTax = Math.floor(workAmount * 0.03);
          const localIncomeTax = Math.floor(businessIncomeTax * 0.1);
          const deductionTotal = businessIncomeTax + localIncomeTax;
          return {
            ...base,
            staff_id: staff.id,
            name: staff.name,
            work_hours: 80 + index / 2,
            work_amount: workAmount,
            approved_expense_amount: approvedExpense,
            pending_expense_amount: needsReview ? 250_000 : 0,
            pending_expense_count: needsReview ? 1 : 0,
            total_amount: workAmount + approvedExpense,
            reference_business_income_tax: businessIncomeTax,
            reference_local_income_tax: localIncomeTax,
            reference_deduction_total: deductionTotal,
            reference_net_work_amount: workAmount - deductionTotal,
            reference_transfer_amount: workAmount - deductionTotal + approvedExpense,
            work_type_breakdown: [{
              work_type_id: 21,
              work_type_name: "채점",
              color: "#2563EB",
              record_count: workRecords.length,
              work_hours: 80 + index / 2,
              work_amount: workAmount,
            }],
            duplicate_work_record_count: needsReview ? 1 : 0,
            advisory_issue_count: needsReview ? 1 : 0,
            assigned_work_type_count: 1,
            locked: closed,
            snapshot_exists: closed,
            settlement_status: needsReview ? "NEEDS_REVIEW" : closed ? "CLOSED" : "OPEN",
            can_close: !needsReview && !closed,
          };
        });
        return {
          ...overview,
          totals: {
            ...(overview.totals as Record<string, unknown>),
            staff_count: 20,
            closed_count: rows.filter((row) => row.settlement_status === "CLOSED").length,
            needs_review_count: rows.filter((row) => row.settlement_status === "NEEDS_REVIEW").length,
            work_hours: rows.reduce((sum, row) => sum + row.work_hours, 0),
            work_amount: rows.reduce((sum, row) => sum + row.work_amount, 0),
            approved_expense_amount: rows.reduce((sum, row) => sum + row.approved_expense_amount, 0),
            pending_expense_amount: rows.reduce((sum, row) => sum + row.pending_expense_amount, 0),
            total_amount: rows.reduce((sum, row) => sum + row.total_amount, 0),
            advisory_issue_count: rows.reduce((sum, row) => sum + row.advisory_issue_count, 0),
            reference_business_income_tax: rows.reduce((sum, row) => sum + row.reference_business_income_tax, 0),
            reference_local_income_tax: rows.reduce((sum, row) => sum + row.reference_local_income_tax, 0),
            reference_deduction_total: rows.reduce((sum, row) => sum + row.reference_deduction_total, 0),
            reference_net_work_amount: rows.reduce((sum, row) => sum + row.reference_net_work_amount, 0),
            reference_transfer_amount: rows.reduce((sum, row) => sum + row.reference_transfer_amount, 0),
            work_type_breakdown: [{
              work_type_id: 21,
              work_type_name: "채점",
              color: "#2563EB",
              record_count: payrollStaffs.reduce((sum, entry) => sum + entry.workRecords.length, 0),
              work_hours: rows.reduce((sum, row) => sum + row.work_hours, 0),
              work_amount: rows.reduce((sum, row) => sum + row.work_amount, 0),
            }],
          },
          rows,
        };
      },
    });
    await page.route("**/api/v1/staffs/**", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      const list = (results: unknown[]) => json({ count: results.length, next: null, previous: null, results });
      if (path === "/staffs/") return list(payrollStaffs.map((entry) => entry.staff));

      const summaryMatch = path.match(/^\/staffs\/(\d+)\/summary\/$/);
      const staffId = Number(summaryMatch?.[1] ?? url.searchParams.get("staff"));
      const selected = payrollStaffs.find((entry) => entry.staff.id === staffId);
      if (!selected) return route.fallback();
      const dateFrom = url.searchParams.get("date_from");
      const dateTo = url.searchParams.get("date_to");
      const inRange = (record: { date: string }) => Boolean(dateFrom && dateTo && record.date >= dateFrom && record.date <= dateTo);
      const workRecords = selected.workRecords.filter(inRange);
      const expenses = selected.expenses.filter(inRange);
      if (summaryMatch) {
        const workAmount = workRecords.reduce((sum, record) => sum + record.amount, 0);
        const approvedExpense = expenses.filter((expense) => expense.status === "APPROVED").reduce((sum, expense) => sum + expense.amount, 0);
        const businessIncomeTax = Math.floor(workAmount * 0.03);
        const localIncomeTax = Math.floor(businessIncomeTax * 0.1);
        const deductionTotal = businessIncomeTax + localIncomeTax;
        return json({
          staff_id: staffId,
          work_hours: workRecords.reduce((sum, record) => sum + record.work_hours, 0),
          work_amount: workAmount,
          expense_amount: approvedExpense,
          total_amount: workAmount + approvedExpense,
          reference_business_income_tax: businessIncomeTax,
          reference_local_income_tax: localIncomeTax,
          reference_deduction_total: deductionTotal,
          reference_net_work_amount: workAmount - deductionTotal,
          reference_transfer_amount: workAmount - deductionTotal + approvedExpense,
        });
      }
      if (path === "/staffs/work-records/") return list(workRecords);
      if (path === "/staffs/expense-records/") return list(expenses);
      if (path === "/staffs/work-month-locks/") {
        return list(selected.closed && url.searchParams.get("year") === "2026" && url.searchParams.get("month") === "8" ? [{
          id: staffId,
          staff: staffId,
          staff_name: selected.staff.name,
          year: 2026,
          month: 8,
          is_locked: true,
          locked_by: 12,
          locked_by_name: "관리자",
          created_at: "2026-08-22T04:00:00Z",
        }] : []);
      }
      return route.fallback();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const overview = page.getByTestId("staff-payroll-overview");
    const headlineTotal = overview.getByText("이체 예정 총액", { exact: true }).locator("..");
    const reviewTotal = overview.getByText("확인 필요 인원", { exact: true }).locator("..");
    await expect(headlineTotal).toContainText("263,613,302원");
    const allTotals = overview.getByRole("region", { name: "월 급여 합계" });
    await expect(allTotals).toContainText("270,370,200원");
    await expect(allTotals).toContainText("기본 공제 −8,922,198원 (3.3%)");
    await expect(headlineTotal).toContainText("승인 환급 2,165,300원");
    await expect(reviewTotal).toContainText("7명");
    await expect(overview.getByRole("searchbox", { name: "직원 이름 검색" })).toBeVisible();
    await expect(overview.getByRole("group", { name: "급여 직원 필터" })).toBeVisible();

    const initialLayout = await page.evaluate(() => {
      const total = Array.from(document.querySelectorAll<HTMLElement>("[data-testid='payroll-headline-metric']"));
      return {
        documentFits: document.documentElement.scrollWidth <= window.innerWidth,
        overviewFits: (document.querySelector<HTMLElement>("[data-testid='staff-payroll-overview']")?.scrollWidth ?? 0)
          <= (document.querySelector<HTMLElement>("[data-testid='staff-payroll-overview']")?.clientWidth ?? 0),
        headlineMetricsInFirstViewport: total.every((node) => {
          const bounds = node.getBoundingClientRect();
          return bounds.top >= 0 && bounds.bottom <= window.innerHeight;
        }),
      };
    });
    expect(initialLayout).toEqual({
      documentFits: true,
      overviewFits: true,
      headlineMetricsInFirstViewport: true,
    });

    const mobileRows = overview.getByTestId("payroll-mobile-row");
    await expect(mobileRows).toHaveCount(20);
    const statusFilter = overview.getByRole("group", { name: "급여 직원 필터" });
    await statusFilter.getByRole("button", { name: "확인 필요", exact: true }).click();
    await expect(mobileRows).toHaveCount(7);
    await statusFilter.getByRole("button", { name: "마감", exact: true }).click();
    await expect(mobileRows).toHaveCount(7);
    await statusFilter.getByRole("button", { name: "전체", exact: true }).click();
    await expect(mobileRows).toHaveCount(20);

    const bottomNav = page.getByRole("navigation", { name: "하단 메뉴" });
    for (const rowIndex of [0, 9, 19]) {
      const row = mobileRows.nth(rowIndex);
      await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const [rowBounds, navBounds] = await Promise.all([row.boundingBox(), bottomNav.boundingBox()]);
      expect(rowBounds, `row ${rowIndex + 1} bounds`).not.toBeNull();
      expect(navBounds, "fixed bottom navigation bounds").not.toBeNull();
      expect(rowBounds!.y).toBeGreaterThanOrEqual(0);
      expect(rowBounds!.y + rowBounds!.height).toBeLessThanOrEqual(navBounds!.y);
    }

    const mobileMain = page.locator("main").first();
    for (const rowIndex of [9, 19]) {
      const row = mobileRows.nth(rowIndex);
      const selected = payrollStaffs[rowIndex];
      const staffName = `직원 ${String(rowIndex + 1).padStart(2, "0")}`;
      const workAmount = 12_345_678 + rowIndex * 123_456;
      const approvedExpense = 98_765 + rowIndex * 1_000;
      const detailHeader = page.getByTestId("staff-workspace-detail-header");
      const assertSelectedMonth = async () => {
        await expect(detailHeader.getByRole("button", { name: `${staffName} 직원 상세 열기`, exact: true })).toBeVisible();
        await expect(detailHeader.getByText("2026년 8월", { exact: true })).toBeVisible();
        await expect(detailHeader.getByText(`근무기록 ${workAmount.toLocaleString()}원`, { exact: true })).toBeVisible();
        await expect(detailHeader.getByText(`승인 선결제 환급 ${approvedExpense.toLocaleString()}원`, { exact: true })).toBeVisible();
        await expect(detailHeader.getByText(`공제 전 합계 ${(workAmount + approvedExpense).toLocaleString()}원`, { exact: true })).toBeVisible();
      };
      const assertSelectedWorkRecords = async () => {
        await expect(page.getByTestId(/^staff-work-record-\d+$/)).toHaveCount(10);
        const firstRecord = page.getByTestId(`staff-work-record-${selected.workRecords[0].id}`);
        await expect(firstRecord).toContainText(`${staffName} 8월 근무 1`);
        await expect(firstRecord).toContainText(`${selected.workRecords[0].amount.toLocaleString()}원`);
        await expect(page.getByLabel("지급 전 확인 항목").getByText("중복 의심", { exact: true })).toHaveCount(selected.needsReview ? 2 : 0);
        if (selected.needsReview) {
          await expect(page.getByRole("button", { name: "확인 기록만", exact: true })).toBeVisible();
        }
      };
      const assertSelectedExpenses = async () => {
        await expect(page.getByTestId(/^staff-expense-\d+$/)).toHaveCount(selected.expenses.length);
        const approved = page.getByTestId(`staff-expense-${selected.staff.id * 100 + 81}`);
        await expect(approved).toContainText(`2026-08-12 · ${staffName} 8월 승인 환급`);
        await expect(approved).toContainText(`${approvedExpense.toLocaleString()}원`);
        await expect(approved).toHaveAttribute("data-expense-status", "APPROVED");
        const pending = page.getByTestId(`staff-expense-${selected.staff.id * 100 + 82}`);
        if (selected.needsReview) {
          await expect(pending).toContainText(`2026-08-13 · ${staffName} 8월 대기 환급`);
          await expect(pending).toContainText("250,000원");
          await expect(pending).toHaveAttribute("data-expense-status", "PENDING");
        } else {
          await expect(pending).toHaveCount(0);
        }
      };
      await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const scrollTopBeforeDetail = await mobileMain.evaluate((element) => element.scrollTop);
      await row.click();
      await expect(detailHeader).toBeFocused();
      await assertSelectedMonth();
      await assertSelectedWorkRecords();
      const [detailBounds, navBounds] = await Promise.all([detailHeader.boundingBox(), bottomNav.boundingBox()]);
      expect(detailBounds).not.toBeNull();
      expect(navBounds).not.toBeNull();
      expect(detailBounds!.y).toBeGreaterThanOrEqual(0);
      expect(detailBounds!.y + detailBounds!.height).toBeLessThanOrEqual(navBounds!.y);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("staff-workspace-detail-header")).toBeFocused();
      await assertSelectedMonth();
      await assertSelectedWorkRecords();
      const expensesTab = page.getByRole("tab", { name: "비용/경비 탭", exact: true });
      await expensesTab.click();
      await expect(expensesTab).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveURL((url) => (
        url.pathname === "/workspace/staff/expenses"
        && url.searchParams.get("staffId") === String(selected.staff.id)
        && url.searchParams.get("year") === "2026"
        && url.searchParams.get("month") === "8"
      ));
      await assertSelectedMonth();
      await assertSelectedExpenses();
      await page.reload({ waitUntil: "domcontentloaded" });
      await assertSelectedMonth();
      await assertSelectedExpenses();
      await page.getByRole("button", { name: "전체 급여판", exact: true }).click();
      await expect(page).not.toHaveURL(/staffId=/);
      await expect(row).toBeFocused();
      const scrollTopAfterReturn = await mobileMain.evaluate((element) => element.scrollTop);
      expect(Math.abs(scrollTopAfterReturn - scrollTopBeforeDetail)).toBeLessThanOrEqual(2);
      const [returnedRowBounds, returnedNavBounds] = await Promise.all([row.boundingBox(), bottomNav.boundingBox()]);
      expect(returnedRowBounds).not.toBeNull();
      expect(returnedNavBounds).not.toBeNull();
      expect(returnedRowBounds!.y).toBeGreaterThanOrEqual(0);
      expect(returnedRowBounds!.y + returnedRowBounds!.height).toBeLessThanOrEqual(returnedNavBounds!.y);
      await expect(row).toContainText(staffName);
      await expect(row).toContainText(`${workAmount.toLocaleString()}원`);
      await expect(row).toContainText(selected.needsReview ? "중복 의심 1건 · 비용 대기 1건" : "마감");
    }
    await mobileRows.first().evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.screenshot({
      path: "test-results/staff-payroll-overview-20-staff-390.png",
      fullPage: false,
    });

    const search = overview.getByRole("searchbox", { name: "직원 이름 검색" });
    await search.fill("김민서윤하늘");
    const longNameRow = overview.getByRole("button", { name: /김민서윤하늘장기근무조교/ });
    await expect(longNameRow).toBeVisible();
    await expect(longNameRow).toContainText("중복 의심 1건");
    await expect(longNameRow.getByText("공제 전", { exact: true }).locator("..")).toContainText("12,345,678원");
    await expect(longNameRow.getByText("승인 환급", { exact: true }).locator("..")).toContainText("98,765원");
    await expect(longNameRow).toContainText("이체 예정액");
    await expect(longNameRow).toContainText("12,037,036원");
    await longNameRow.evaluate((element) => element.scrollIntoView({ block: "center" }));

    const filter = overview.getByRole("group", { name: "급여 직원 필터" });
    await filter.getByRole("button", { name: "확인 필요", exact: true }).focus();
    await expect(filter.getByRole("button", { name: "확인 필요", exact: true })).toBeFocused();
    await page.screenshot({
      path: "test-results/staff-payroll-overview-long-name-search-390.png",
      fullPage: false,
    });
  });

  test("상단 출근과 퇴근 성공은 열린 급여판을 각각 즉시 갱신한다", async ({ page }) => {
    let payrollRequests = 0;
    let clockStarted = false;
    let clockEnded = false;
    await mockStaffApi(page, {
      enableStaffClock: true,
      onStaffClockStart: () => {
        clockStarted = true;
      },
      onStaffClockEnd: () => {
        clockEnded = true;
      },
      transformPayrollOverview: (overview, { requestNumber }) => {
        payrollRequests = requestNumber;
        const totals = overview.totals as Record<string, unknown>;
        const workAmount = clockEnded ? 354000 : clockStarted ? 343000 : 342000;
        return {
          ...overview,
          totals: {
            ...totals,
            work_amount: workAmount,
          },
        };
      },
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const overview = page.getByTestId("staff-payroll-overview");
    await expect(overview.getByText("342,000원", { exact: true }).first()).toBeVisible();
    const beforeStart = payrollRequests;
    await page.getByRole("button", { name: "출근", exact: true }).click();
    await expect.poll(() => clockStarted).toBe(true);
    await expect.poll(() => payrollRequests).toBeGreaterThan(beforeStart);
    await expect(overview.getByText("343,000원", { exact: true }).first()).toBeVisible();

    const beforeEnd = payrollRequests;
    await page.getByRole("button", { name: "퇴근", exact: true }).click();
    await expect.poll(() => clockEnded).toBe(true);
    await expect.poll(() => payrollRequests).toBeGreaterThan(beforeEnd);
    await expect(overview.getByText("354,000원", { exact: true }).first()).toBeVisible();
  });

  test("근무 저장·환급 승인·월 마감 뒤 급여판으로 돌아오면 합계와 상태를 다시 조회한다", async ({ page }) => {
    const workRecords = [
      {
        id: 41,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-21",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "4.00",
        amount: 48000,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: true,
        memo: "출근 입력 누락 보정",
        created_at: "2026-08-21T09:00:00Z",
        updated_at: "2026-08-21T09:00:00Z",
      },
    ];
    const expenses = [
      {
        id: 31,
        staff: 1,
        staff_name: "김조교",
        date: "2026-08-01",
        title: "교재 구입",
        amount: 30000,
        memo: "영수증 있음",
        status: "PENDING",
        approved_at: null,
        approved_by: null,
        approved_by_name: null,
        created_at: "2026-08-01T01:00:00Z",
        updated_at: "2026-08-01T01:00:00Z",
      },
    ];
    let payrollRequests = 0;
    let workSaved = false;
    let expenseApproved = false;
    let monthLocked = false;
    await mockStaffApi(page, {
      workRecords,
      expenses,
      onWorkRecordPatch: () => {
        workSaved = true;
      },
      onExpensePatch: (_id, body) => {
        expenseApproved = body.status === "APPROVED";
      },
      onWorkMonthLock: () => {
        monthLocked = true;
      },
      transformPayrollOverview: (overview, { requestNumber }) => {
        payrollRequests = requestNumber;
        const totals = overview.totals as Record<string, unknown>;
        const rows = overview.rows as Array<Record<string, unknown>>;
        return {
          ...overview,
          totals: {
            ...totals,
            work_hours: workSaved ? 29.5 : 28.5,
            work_amount: workSaved ? 354000 : 342000,
            approved_expense_amount: expenseApproved ? 48000 : 18000,
            pending_expense_amount: expenseApproved ? 0 : 30000,
            total_amount: (workSaved ? 354000 : 342000) + (expenseApproved ? 48000 : 18000),
            reference_transfer_amount:
              (workSaved ? 360318 : 348714) + (expenseApproved ? 30000 : 0),
            needs_review_count: monthLocked ? 0 : 1,
            closed_count: monthLocked ? 2 : 1,
          },
          rows: rows.map((row) => row.staff_id === 1
            ? {
                ...row,
                work_hours: workSaved ? 25 : 24,
                work_amount: workSaved ? 300000 : 288000,
                approved_expense_amount: expenseApproved ? 42000 : 12000,
                pending_expense_amount: expenseApproved ? 0 : 30000,
                pending_expense_count: expenseApproved ? 0 : 1,
                reference_transfer_amount:
                  (workSaved ? 302100 : 290496) + (expenseApproved ? 30000 : 0),
                locked: monthLocked,
                snapshot_exists: monthLocked,
                settlement_status: monthLocked ? "CLOSED" : "NEEDS_REVIEW",
                can_close: !monthLocked && expenseApproved,
              }
            : row),
        };
      },
    });

    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });
    const overview = page.getByTestId("staff-payroll-overview");
    const openKim = () => overview.getByRole("button", { name: /김조교/ }).first().click();
    await expect(overview.getByText("342,000원", { exact: true }).first()).toBeVisible();

    await openKim();
    const workRow = page.getByTestId("staff-work-record-41");
    await workRow.getByRole("button", { name: "수정" }).click();
    const workDialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await workDialog.getByLabel("종료 시간 *", { exact: true }).fill("19:30");
    await workDialog.getByLabel("휴게시간(분)", { exact: true }).fill("30");
    await workDialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => workSaved).toBe(true);
    const beforeWorkReturn = payrollRequests;
    await page.goBack();
    await expect.poll(() => payrollRequests).toBeGreaterThan(beforeWorkReturn);
    await expect(overview.getByText("354,000원", { exact: true }).first()).toBeVisible();

    await openKim();
    await page.getByRole("tab", { name: "비용/경비 탭" }).click();
    const pendingExpense = page.getByTestId("staff-expense-31");
    await pendingExpense.getByRole("button", { name: "승인", exact: true }).click();
    await page.getByRole("alertdialog", { name: "선결제 환급 승인" })
      .getByRole("button", { name: "승인", exact: true })
      .click();
    await expect.poll(() => expenseApproved).toBe(true);
    const beforeExpenseReturn = payrollRequests;
    await page.goBack();
    await page.goBack();
    await expect.poll(() => payrollRequests).toBeGreaterThan(beforeExpenseReturn);
    await expect(overview.getByText("+48,000원", { exact: true }).first()).toBeVisible();
    await expect(overview.getByText("390,318원", { exact: true }).first()).toBeVisible();

    await openKim();
    await page.getByRole("tab", { name: "월 마감 탭" }).click();
    await page.getByRole("button", { name: "월 마감", exact: true }).click();
    await page.getByRole("alertdialog", { name: "2026년 8월 마감" })
      .getByRole("button", { name: "월 마감", exact: true })
      .click();
    await expect.poll(() => monthLocked).toBe(true);
    const beforeLockReturn = payrollRequests;
    await page.goBack();
    await page.goBack();
    await expect.poll(() => payrollRequests).toBeGreaterThan(beforeLockReturn);
    await expect(overview.getByText(/대상 2명 · 마감 2명/)).toBeVisible();
    const kimRow = overview.getByRole("table").getByRole("row").filter({ hasText: "김조교" });
    await expect(kimRow.getByText("마감", { exact: true })).toBeVisible();
  });

  test("자문 점검만 있는 직원도 KPI와 필터에 포함하고 0건이어도 선택 필터를 조용히 바꾸지 않는다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-21T12:00:00+09:00") });
    let payrollMode: "advisory" | "none" = "advisory";
    let payrollRequestCount = 0;
    await mockStaffApi(page, {
      transformPayrollOverview: (overview, requestContext) => {
        payrollRequestCount = requestContext.requestNumber;
        const totals = overview.totals as Record<string, unknown>;
        const rows = overview.rows as Array<Record<string, unknown>>;
        const hasAdvisory = payrollMode === "advisory";
        return {
          ...overview,
          totals: {
            ...totals,
            needs_review_count: 0,
            advisory_issue_count: hasAdvisory ? 1 : 0,
            pending_expense_amount: 0,
          },
          rows: rows.map((row) => row.staff_id === 1
            ? {
                ...row,
                pending_expense_amount: 0,
                pending_expense_count: 0,
                manually_edited_work_record_count: hasAdvisory ? 1 : 0,
                advisory_issue_count: hasAdvisory ? 1 : 0,
                settlement_status: "OPEN",
                can_close: true,
              }
            : row),
        };
      },
    });

    await page.goto(`${BASE}/workspace/staff/attendance?year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const overview = page.getByTestId("staff-payroll-overview");
    const overviewTable = overview.getByRole("table");
    const reviewMetric = overview.getByText("확인 필요 인원", { exact: true }).locator("..");
    await expect(reviewMetric.getByText("1명", { exact: true })).toBeVisible();
    await expect(reviewMetric).toContainText("마감 차단 0명");
    await expect(reviewMetric).toContainText("기록 점검 1건");
    await expect(reviewMetric).toHaveAttribute("data-warning", "true");
    await expect(overview.getByRole("status")).toBeVisible();

    const payrollFilter = overview.getByRole("group", { name: "급여 직원 필터" });
    await payrollFilter.getByRole("button", { name: "확인 필요", exact: true }).click();
    await expect(overviewTable.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);

    const refetchPayroll = async () => {
      const previousRequestCount = payrollRequestCount;
      await page.clock.fastForward(11_000);
      // Exercise reconnect refetch without interrupting unrelated shell polling.
      await page.evaluate(() => {
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
      });
      await expect.poll(() => payrollRequestCount).toBeGreaterThan(previousRequestCount);
    };

    payrollMode = "none";
    await refetchPayroll();
    await expect(overview.getByRole("status")).toHaveCount(0);
    await expect(overview.getByText("조건에 맞는 직원이 없습니다", { exact: true })).toBeVisible();
    await expect(payrollFilter.getByRole("button", { name: "확인 필요", exact: true })).toHaveAttribute("aria-pressed", "true");

    payrollMode = "advisory";
    await refetchPayroll();
    await expect(reviewMetric.getByText("1명", { exact: true })).toBeVisible();
    await expect(payrollFilter.getByRole("button", { name: "확인 필요", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(overviewTable.getByRole("button", { name: /김조교/ })).toBeVisible();
    await expect(overviewTable.getByRole("button", { name: /이퇴사/ })).toHaveCount(0);
  });

  test("실장 직위와 관리자 계정을 분리하고 고정 권한을 오해시키지 않는다", async ({ page }) => {
    await mockStaffApi(page);
    await page.goto(`${BASE}/workspace/staff/home`, {
      waitUntil: "domcontentloaded",
    });

    const directorRow = page.getByText("박철", { exact: true }).first().locator("xpath=ancestor::tr");
    await expect(directorRow.getByText("실장", { exact: true })).toBeVisible();
    await expect(directorRow.getByText("관리자 계정", { exact: true })).toBeVisible();
    await expect(directorRow.getByText("ON", { exact: true })).toBeVisible();
    await expect(directorRow.getByRole("button", { name: /권한/ })).toHaveCount(0);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "직원 목록 엑셀" }).click();
    const workbookRows = await staffWorkbookRows(await downloadPromise);
    const headers = workbookRows[0];
    const directorExport = workbookRows.find((row) => row[headers.indexOf("이름")] === "박철");
    expect(directorExport?.[headers.indexOf("직위")]).toBe("실장");
    expect(directorExport?.[headers.indexOf("직원관리권한")]).toBe("ON");

    await directorRow.getByText("박철", { exact: true }).click();
    const detail = page.getByTestId("staff-detail-overlay");
    await expect(detail.getByText("실장", { exact: true })).toBeVisible();
    await detail.getByRole("button", { name: "직원 정보·계정" }).click();
    await expect(detail.getByText("관리자 계정", { exact: true })).toBeVisible();
    await expect(detail.getByRole("button", { name: "퇴사 처리" })).toHaveCount(0);
    await expect(detail.getByRole("button", { name: /권한 부여|권한 회수/ })).toHaveCount(0);

    await detail.getByRole("button", { name: "정보 수정" }).click();
    const editDialog = page.getByRole("dialog", { name: "직원 수정" });
    await expect(editDialog.getByText("관리자 계정", { exact: true })).toBeVisible();
    await expect(editDialog.getByText(/직원 화면에서 변경할 수 없습니다/)).toBeVisible();
    await page.screenshot({
      path: "test-results/staff-admin-director-edit-1366.png",
      fullPage: false,
    });
  });

  test("직원 추가에서 직위·계정·직원관리 권한을 분리해 선택한다", async ({ page }) => {
    await mockStaffApi(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/home`, {
      waitUntil: "domcontentloaded",
    });

    await page.getByRole("button", { name: "직원 추가", exact: true }).click();
    const createDialog = page.getByRole("dialog", { name: "직원 추가" });
    await expect(createDialog.getByRole("radiogroup", { name: "직위 선택" })).toBeVisible();
    await expect(createDialog.getByRole("radio", { name: /실장/ })).toBeVisible();
    await expect(createDialog.getByRole("radio", { name: /직원 계정/ })).toBeVisible();
    await expect(createDialog.getByText("직원관리 권한", { exact: true })).toBeVisible();
    await page.screenshot({
      path: "test-results/staff-create-identity-1366.png",
      fullPage: false,
    });

    await page.keyboard.press("Escape");
    await expect(createDialog).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("박철", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("실장 · 관리자 계정", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({
      path: "test-results/staff-home-identity-390.png",
      fullPage: false,
    });
    await page.getByRole("button", { name: "직원 추가", exact: true }).click();
    await expect(createDialog).toBeVisible();
    const bounds = await createDialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(390);
    await createDialog.evaluate((node) => {
      const body = node.querySelector<HTMLElement>(".ds-modal-body");
      if (body) body.scrollTop = 0;
    });
    await page.screenshot({
      path: "test-results/staff-create-identity-390.png",
      fullPage: false,
    });
  });

  test("퇴사·월급·정산 표시가 이력 보존형 계약을 따른다", async ({ page }) => {
    let patchBody: Record<string, unknown> | null = null;
    await mockStaffApi(page, {
      onStaffPatch: (body) => {
        patchBody = body;
      },
    });

    await gotoAndSettle(page, `${BASE}/workspace/staff/home`, {
      timeout: 30_000,
    });

    await expect(page.getByText("김조교", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("이퇴사", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("월급(수동 확인)", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "직원 목록 엑셀" })).toBeVisible();
    await expect(page.getByRole("button", { name: "이번 달 정산 엑셀" })).toBeVisible();
    await expect(page.getByText(/실지급|3\.3%/)).toHaveCount(0);

    await page.getByText("김조교", { exact: true }).first().click();
    const staffDetail = page.getByTestId("staff-detail-overlay");
    await expect(staffDetail).toBeVisible();
    await staffDetail.getByRole("button", { name: "직원 정보·계정" }).click();
    await expect(staffDetail.getByRole("button", { name: "퇴사 처리" })).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: "잘못 등록한 직원 삭제" })).toHaveCount(0);

    await staffDetail.getByRole("button", { name: "퇴사 처리" }).click();
    await page.getByRole("button", { name: "퇴사 처리" }).last().click();
    await expect.poll(() => patchBody).toEqual({ is_active: false });
  });

  test("직원 상세가 목록 위 팝업으로 열리고 동일한 위치로 닫힌다", async ({ page }) => {
    await mockStaffApi(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/home`, {
      waitUntil: "domcontentloaded",
    });

    const staffName = page.getByText("김조교", { exact: true }).first();
    const staffRow = staffName.locator("xpath=ancestor::tr");
    await expect(staffRow).toBeVisible();
    await staffName.click();

    await expect(page).toHaveURL(/\/workspace\/staff\/1$/);
    const staffDetail = page.getByTestId("staff-detail-overlay");
    await expect(staffDetail).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: "닫기" })).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("hidden");
    await expect(staffRow).toBeVisible();
    await expect(staffDetail.getByText("재직", { exact: true })).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: "정보 수정" })).toBeVisible();
    const employeeInfo = staffDetail.getByRole("button", { name: "직원 정보·계정" });
    await expect(employeeInfo).toHaveAttribute("aria-expanded", "false");
    await expect(staffDetail.getByText("공제 전 합계", { exact: true })).toHaveCount(1);
    const managerToggle = staffDetail.getByRole("button", { name: "직원관리 권한 없음, 권한 부여" });
    await expect(managerToggle).toBeHidden();
    await employeeInfo.click();
    await expect(managerToggle).toBeVisible();
    await expect(managerToggle).toHaveAttribute("title", "눌러서 직원관리 권한 부여");
    const summaryTab = staffDetail.getByRole("tab", { name: "요약", exact: true });
    const workTypeTab = staffDetail.getByRole("tab", { name: "시급·근무유형", exact: true });
    await expect(summaryTab).toHaveAttribute("aria-selected", "true");
    await summaryTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(workTypeTab).toHaveAttribute("aria-selected", "true");
    await expect(workTypeTab).toBeFocused();
    await page.screenshot({
      path: "test-results/staff-detail-overlay-1366.png",
      fullPage: true,
    });

    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/workspace\/staff\/home$/);
    await expect(page.getByTestId("staff-detail-overlay")).toHaveCount(0);
    await expect(staffRow).toBeVisible();
    await expect(staffRow).toBeFocused();

    await page.setViewportSize({ width: 390, height: 844 });
    await staffName.click();
    const mobileOverlay = page.getByTestId("staff-detail-overlay");
    await expect(mobileOverlay).toBeVisible();
    await expect(mobileOverlay.getByRole("heading", { name: "김조교" })).toBeVisible();
    const mobileLayout = await mobileOverlay.evaluate((overlay) => {
      const body = overlay.querySelector<HTMLElement>(".ds-overlay-body");
      const rect = overlay.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        overflowY: body ? getComputedStyle(body).overflowY : "missing",
      };
    });
    expect(mobileLayout.left).toBeGreaterThanOrEqual(0);
    expect(mobileLayout.right).toBeLessThanOrEqual(390);
    expect(mobileLayout.overflowY).toBe("auto");
    await expect(mobileOverlay.getByRole("tab", { name: "시급·근무유형" })).toHaveCSS("white-space", "nowrap");
    await page.screenshot({
      path: "test-results/staff-detail-overlay-390.png",
      fullPage: false,
    });
    await page.getByRole("button", { name: "닫기" }).click();
    await expect(page).toHaveURL(/\/workspace\/staff\/home$/);

    await page.goto(`${BASE}/workspace/staff/1`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByTestId("staff-detail-overlay")).toBeVisible();
    await expect(page.getByText("김조교", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "닫기" }).click();
    await expect(page).toHaveURL(/\/workspace\/staff\/home$/);

    await page.goto(`${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });
    const workspaceDetailEntry = page.getByRole("button", { name: "김조교 직원 상세 열기" });
    await expect(workspaceDetailEntry).toBeVisible();
    await workspaceDetailEntry.click();
    await expect(page).toHaveURL(/\/workspace\/staff\/1$/);
    await expect(page.getByTestId("staff-detail-overlay")).toBeVisible();
    await page.getByTestId("staff-detail-overlay").getByRole("button", { name: "닫기" }).click();
    await expect(page).toHaveURL(/\/workspace\/staff\/attendance\?staffId=1&year=2026&month=8$/);
  });

  test("직원 상세 근무기록에서도 잘못 입력한 기록을 바로 수정한다", async ({ page }) => {
    const workRecords = [
      {
        id: 42,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-21",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "4.00",
        amount: 48000,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: true,
        memo: "출근 입력 누락 보정",
        created_at: "2026-08-21T09:00:00Z",
        updated_at: "2026-08-21T09:00:00Z",
      },
    ];
    let patched: { id: number; body: Record<string, unknown> } | null = null;
    await mockStaffApi(page, {
      workRecords,
      onWorkRecordPatch: (id, body) => { patched = { id, body }; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, {
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "김조교 직원 상세 열기" }).click();

    const staffDetail = page.getByTestId("staff-detail-overlay");
    await staffDetail.getByRole("tab", { name: "근무기록", exact: true }).click();
    const row = staffDetail.getByTestId("staff-work-record-42");
    await expect(row).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: "추가", exact: true })).toBeVisible();
    await row.getByRole("button", { name: "수정", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("메모", { exact: true }).fill("퇴근 기록 보정");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();

    await expect.poll(() => patched).toEqual({
      id: 42,
      body: {
        work_type: 21,
        date: "2026-08-21",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        memo: "퇴근 기록 보정",
      },
    });
    await expect(dialog).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverlayBody = staffDetail.locator(".ds-overlay-body");
    const mobileOverlayOverflow = await mobileOverlayBody.evaluate((node) => ({
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
    }));
    expect(mobileOverlayOverflow.scrollWidth).toBeLessThanOrEqual(
      mobileOverlayOverflow.clientWidth,
    );
    const mobileRowLayout = await row.evaluate((node) => {
      const rowRect = node.getBoundingClientRect();
      const summary = node.querySelector<HTMLElement>(
        '[data-testid="staff-work-record-summary"]',
      );
      const summaryRect = summary?.getBoundingClientRect();
      return {
        height: rowRect.height,
        summaryWidth: summaryRect?.width ?? 0,
      };
    });
    expect(mobileRowLayout.height).toBeLessThanOrEqual(240);
    expect(mobileRowLayout.summaryWidth).toBeGreaterThanOrEqual(200);
    await page.screenshot({
      path: "test-results/staff-detail-work-records-390.png",
      fullPage: false,
    });
    await row.getByRole("button", { name: "수정", exact: true }).click();
    const mobileDialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await expect(mobileDialog).toBeVisible();
    const mobileBounds = await mobileDialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(mobileBounds.left).toBeGreaterThanOrEqual(0);
    expect(mobileBounds.right).toBeLessThanOrEqual(390);
    expect(mobileBounds.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: "test-results/staff-detail-work-record-edit-390.png",
      fullPage: false,
    });
  });

  test("퇴근했지만 계산되지 않은 기록도 지급 전 확인 필터에 포함한다", async ({ page }) => {
    const workRecords = [
      {
        id: 43,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-20",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: null,
        amount: 48000,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: false,
        memo: "",
        created_at: "2026-08-20T09:00:00Z",
        updated_at: "2026-08-20T09:00:00Z",
      },
      {
        id: 45,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-18",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "4.00",
        amount: null,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: false,
        memo: "",
        created_at: "2026-08-18T09:00:00Z",
        updated_at: "2026-08-18T09:00:00Z",
      },
      {
        id: 44,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-19",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "4.00",
        amount: 48000,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: false,
        memo: "",
        created_at: "2026-08-19T09:00:00Z",
        updated_at: "2026-08-19T09:00:00Z",
      },
    ];
    await mockStaffApi(page, { workRecords });

    await gotoAndSettle(page, `${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, {
      timeout: 30_000,
    });

    const incompleteRow = page.getByTestId("staff-work-record-43");
    const incompleteAmountRow = page.getByTestId("staff-work-record-45");
    const completeRow = page.getByTestId("staff-work-record-44");
    await expect(incompleteRow.getByText("계산 미완료", { exact: true })).toBeVisible();
    await expect(incompleteRow.getByText("근무 계산 전 · 적용 시급 12,000원", { exact: true })).toBeVisible();
    await expect(incompleteAmountRow.getByText("계산 미완료", { exact: true })).toBeVisible();
    await expect(incompleteAmountRow.getByText("근무 4.00시간 · 적용 시급 12,000원", { exact: true })).toBeVisible();
    await expect(page.getByText("지급 전 확인할 기록 2건", { exact: false })).toBeVisible();

    await page.getByRole("button", { name: "확인 기록만", exact: true }).click();
    await expect(incompleteRow).toBeVisible();
    await expect(incompleteAmountRow).toBeVisible();
    await expect(completeRow).toHaveCount(0);
  });

  test("직원 상세 비용에서도 대기 환급을 본 화면과 같은 계약으로 수정한다", async ({ page }) => {
    const expenses = [
      {
        id: 34,
        staff: 1,
        staff_name: "김조교",
        date: "2026-08-02",
        title: "교재 배송비",
        amount: 12000,
        memo: "영수증 확인",
        status: "PENDING",
        approved_at: null,
        approved_by: null,
        approved_by_name: null,
        created_at: "2026-08-02T01:00:00Z",
        updated_at: "2026-08-02T01:00:00Z",
      },
    ];
    let patched: { id: number; body: Record<string, unknown> } | null = null;
    await mockStaffApi(page, {
      expenses,
      onExpensePatch: (id, body) => { patched = { id, body }; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`, {
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "김조교 직원 상세 열기" }).click();

    const staffDetail = page.getByTestId("staff-detail-overlay");
    await staffDetail.getByRole("tab", { name: "비용", exact: true }).click();
    const row = staffDetail.getByTestId("staff-expense-34");
    await expect(row).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: "추가", exact: true })).toBeVisible();
    await expect(staffDetail.getByRole("button", { name: /전체 1건 · 12,000원/ })).toBeVisible();
    await row.getByRole("button", { name: "수정", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "선결제 환급 수정" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("금액(원) *").fill("15000");
    await dialog.getByLabel("항목 *").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => patched).toEqual({
      id: 34,
      body: {
        date: "2026-08-02",
        title: "교재 배송비",
        amount: 15000,
        memo: "영수증 확인",
      },
    });
    await expect(dialog).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = await row.evaluate((node) => {
      const rowRect = node.getBoundingClientRect();
      const summary = node.querySelector<HTMLElement>('[data-testid="staff-expense-summary"]');
      const summaryRect = summary?.getBoundingClientRect();
      return {
        height: rowRect.height,
        summaryWidth: summaryRect?.width ?? 0,
      };
    });
    expect(mobileLayout.height).toBeLessThanOrEqual(420);
    expect(mobileLayout.summaryWidth).toBeGreaterThanOrEqual(200);
    const mobileOverlayBody = staffDetail.locator(".ds-overlay-body");
    const mobileOverflow = await mobileOverlayBody.evaluate((node) => ({
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
    }));
    expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.clientWidth);
    await page.screenshot({
      path: "test-results/staff-detail-expenses-390.png",
      fullPage: false,
    });
  });

  test("월 마감 뒤 필터 키를 포함한 근태·비용 목록을 즉시 갱신한다", async ({ page }) => {
    let workRecordFetches = 0;
    let expenseFetches = 0;
    let lockBody: Record<string, unknown> | null = null;
    await mockStaffApi(page, {
      onWorkRecordsFetch: () => {
        workRecordFetches += 1;
      },
      onExpensesFetch: () => {
        expenseFetches += 1;
      },
      onWorkMonthLock: (body) => {
        lockBody = body;
      },
    });

    const query = "staffId=1&year=2026&month=8";
    await gotoAndSettle(page, `${BASE}/workspace/staff/attendance?${query}`, {
      timeout: 30_000,
    });
    await expect(page.getByRole("heading", { name: "월 전체 근무 기록" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => workRecordFetches).toBeGreaterThan(0);

    await page.getByRole("tab", { name: "비용/경비 탭" }).click();
    await expect(page.getByRole("heading", { name: "직원 선결제 환급" })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => expenseFetches).toBeGreaterThan(0);

    await page.getByRole("tab", { name: "월 마감 탭" }).click();
    const monthLockButton = page.getByRole("button", { name: "월 마감", exact: true });
    await expect(monthLockButton).toBeVisible({ timeout: 30_000 });
    const workFetchesBeforeLock = workRecordFetches;
    const expenseFetchesBeforeLock = expenseFetches;
    await monthLockButton.click();
    const confirmDialog = page.getByRole("alertdialog", { name: "2026년 8월 마감" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "월 마감", exact: true }).click();
    await expect.poll(() => lockBody).toEqual({ staff: 1, year: 2026, month: 8 });
    await expect(page.getByText("이 달은 마감되었습니다.")).toBeVisible();
    await expect.poll(() => workRecordFetches).toBeGreaterThan(workFetchesBeforeLock);
    await expect.poll(() => expenseFetches).toBeGreaterThan(expenseFetchesBeforeLock);
  });

  test("직원 비밀번호 설정은 선택한 한 계정의 재설정 API만 호출한다", async ({ page }) => {
    let passwordBody: Record<string, unknown> | undefined;
    await mockStaffApi(page, {
      onPasswordReset: (body) => {
        passwordBody = body;
      },
    });

    await page.goto(`${BASE}/workspace/staff/home`, {
      waitUntil: "domcontentloaded",
    });
    const staffCheckbox = page.getByRole("checkbox", { name: "김조교 선택" });
    await expect(staffCheckbox).toBeVisible({ timeout: 20_000 });
    await staffCheckbox.check();
    await expect(staffCheckbox).toBeChecked();
    await page.getByRole("button", { name: "비밀번호 변경", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "비밀번호 설정" });
    await expect(dialog.getByText(/변경하면 기존 로그인은 만료됩니다/)).toBeVisible();
    await expect(dialog.getByText(/즉시 로그인에 계속 사용할 수 있습니다/)).toBeVisible();
    await dialog.getByRole("button", { name: "안전한 비밀번호 만들기" }).click();
    const generatedPassword = await dialog.getByLabel("새 비밀번호", { exact: true }).inputValue();
    await expect(dialog.getByLabel("새 비밀번호 확인", { exact: true })).toHaveValue(generatedPassword);
    expect(generatedPassword).toHaveLength(12);
    expect(generatedPassword).toMatch(/[A-Z]/);
    expect(generatedPassword).toMatch(/[a-z]/);
    expect(generatedPassword).toMatch(/[2-9]/);
    expect(generatedPassword).not.toMatch(/[0O1Il]/);
    await dialog.getByRole("button", { name: "변경", exact: true }).click();

    await expect.poll(() => passwordBody).toEqual({
      password: generatedPassword,
    });
  });

  test("직원 상세에서 선택 단계 없이 해당 계정 비밀번호를 변경한다", async ({ page }) => {
    let passwordBody: Record<string, unknown> | undefined;
    await mockStaffApi(page, {
      onPasswordReset: (body) => {
        passwordBody = body;
      },
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/staff/home`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "김조교 직원 상세 열기" }).click();

    const detail = page.getByTestId("staff-detail-overlay");
    const passwordButton = detail.getByRole("button", {
      name: "비밀번호 변경",
      exact: true,
    });
    await expect(passwordButton).toBeHidden();
    await detail.getByRole("button", { name: "직원 정보·계정" }).click();
    await expect(passwordButton).toBeVisible();
    await passwordButton.click();

    const dialog = page.getByRole("dialog", { name: "비밀번호 설정" });
    await dialog.getByLabel("새 비밀번호", { exact: true }).fill("StaffPass22");
    await dialog.getByLabel("새 비밀번호 확인", { exact: true }).fill("StaffPass22");
    await dialog.getByRole("button", { name: "변경", exact: true }).click();

    await expect.poll(() => passwordBody).toEqual({ password: "StaffPass22" });
    await expect(detail).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("선결제 환급은 상태 합계·필터와 대기 건 수정·삭제를 한 흐름에서 처리한다", async ({ page }) => {
    const expenses = [
      {
        id: 31,
        staff: 1,
        staff_name: "김조교",
        date: "2026-08-01",
        title: "교재 구입",
        amount: 30000,
        memo: "영수증 있음",
        status: "PENDING",
        approved_at: null,
        approved_by: null,
        approved_by_name: null,
        created_at: "2026-08-01T01:00:00Z",
        updated_at: "2026-08-01T01:00:00Z",
      },
      {
        id: 32,
        staff: 1,
        staff_name: "김조교",
        date: "2026-08-02",
        title: "교통비",
        amount: 12000,
        memo: "",
        status: "APPROVED",
        approved_at: "2026-08-02T02:00:00Z",
        approved_by: 9,
        approved_by_name: "박원장",
        created_at: "2026-08-02T01:00:00Z",
        updated_at: "2026-08-02T02:00:00Z",
      },
      {
        id: 33,
        staff: 1,
        staff_name: "김조교",
        date: "2026-08-03",
        title: "개인 물품",
        amount: 5000,
        memo: "환급 대상 아님",
        status: "REJECTED",
        approved_at: "2026-08-03T02:00:00Z",
        approved_by: 9,
        approved_by_name: "박원장",
        created_at: "2026-08-03T01:00:00Z",
        updated_at: "2026-08-03T02:00:00Z",
      },
    ];
    let patched: { id: number; body: Record<string, unknown> } | null = null;
    let deletedId: number | null = null;
    let nativeDialogCount = 0;
    page.on("dialog", async (dialog) => {
      nativeDialogCount += 1;
      await dialog.dismiss();
    });
    await mockStaffApi(page, {
      expenses,
      onExpensePatch: (id, body) => { patched = { id, body }; },
      onExpenseDelete: (id) => { deletedId = id; },
    });

    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    await expect(page.getByRole("button", { name: /전체 3건 · 47,000원/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /대기 1건 · 30,000원/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /승인 1건 · 12,000원/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /반려 1건 · 5,000원/ })).toBeVisible();

    await page.getByRole("button", { name: /대기 1건/ }).click();
    await expect(page.getByTestId("staff-expense-31")).toBeVisible();
    await expect(page.getByTestId("staff-expense-32")).toHaveCount(0);

    const pendingRow = page.getByTestId("staff-expense-31");
    await pendingRow.getByRole("button", { name: "수정" }).click();
    const editModal = page.getByRole("dialog", { name: "선결제 환급 수정" });
    await expect(editModal).toBeVisible();
    await editModal.getByLabel("금액(원) *").fill("35000");
    await editModal.getByLabel("항목 *").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => patched).toEqual({
      id: 31,
      body: {
        date: "2026-08-01",
        title: "교재 구입",
        amount: 35000,
        memo: "영수증 있음",
      },
    });

    await pendingRow.getByRole("button", { name: "삭제" }).click();
    const confirmDialog = page.getByRole("alertdialog", { name: "선결제 환급 삭제" });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog.getByRole("button", { name: "취소" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(confirmDialog.getByRole("button", { name: "삭제" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(confirmDialog.getByRole("button", { name: "취소" })).toBeFocused();
    await confirmDialog.getByRole("button", { name: "삭제" }).click();
    await expect.poll(() => deletedId).toBe(31);
    expect(nativeDialogCount).toBe(0);

    await page.getByRole("button", { name: /전체 3건/ }).click();
    const approvedRow = page.getByTestId("staff-expense-32");
    await expect(approvedRow.getByText("처리 완료된 환급은 이력 보존을 위해 수정·삭제할 수 없습니다.")).toBeVisible();
    await expect(approvedRow.getByRole("button", { name: "수정" })).toHaveCount(0);
    await expect(approvedRow.getByPlaceholder("메모")).toHaveCount(0);
    await page.screenshot({
      path: "test-results/staff-expenses-optimized-1366.png",
      fullPage: true,
    });
  });

  test("확인창의 지연 초기 포커스는 사용자가 Tab으로 선택한 동작을 빼앗지 않는다", async ({ page }) => {
    await page.addInitScript(() => {
      const requestFrame = window.requestAnimationFrame.bind(window);
      const cancelFrame = window.cancelAnimationFrame.bind(window);
      const held = new Map<number, FrameRequestCallback>();
      // Only defer this component's initial-focus frame, not application animation.
      window.requestAnimationFrame = (callback) => {
        if (new Error().stack?.includes("/src/shared/ui/confirm/ConfirmDialog.tsx")) {
          const id = requestFrame(() => {});
          held.set(id, callback);
          return id;
        }
        return requestFrame(callback);
      };
      window.cancelAnimationFrame = (id) => {
        held.delete(id);
        cancelFrame(id);
      };
      Object.assign(window, {
        confirmFocusFrames: () => held.size,
        releaseConfirmFocusFrames: () => {
          const callbacks = [...held.values()];
          held.clear();
          callbacks.forEach((callback) => callback(performance.now()));
          return callbacks.length;
        },
      });
    });
    let deletedId: number | null = null;
    await mockStaffApi(page, {
      expenses: [{
        id: 31, staff: 1, staff_name: "김조교", date: "2026-08-01",
        title: "교재 구입", amount: 30000, memo: "영수증 있음", status: "PENDING",
        approved_at: null, approved_by: null, approved_by_name: null,
        created_at: "2026-08-01T01:00:00Z", updated_at: "2026-08-01T01:00:00Z",
      }],
      onExpenseDelete: (id) => { deletedId = id; },
    });
    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });
    const trigger = page.getByTestId("staff-expense-31").getByRole("button", { name: "삭제" });
    await trigger.click();
    const dialog = page.getByRole("alertdialog", { name: "선결제 환급 삭제" });
    const confirm = dialog.getByRole("button", { name: "삭제" });
    const cancel = dialog.getByRole("button", { name: "취소" });
    await expect(cancel).toBeFocused();
    await expect.poll(() => page.evaluate(() => (
      window as unknown as { confirmFocusFrames: () => number }
    ).confirmFocusFrames())).toBe(1);
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    expect(await page.evaluate(() => (
      window as unknown as { releaseConfirmFocusFrames: () => number }
    ).releaseConfirmFocusFrames())).toBe(1);
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    expect(deletedId).toBeNull();

    // The deferred correction must still recover focus that escaped the card.
    await trigger.click();
    await expect(cancel).toBeFocused();
    await cancel.evaluate((button) => button.blur());
    expect(await page.evaluate(() => (
      window as unknown as { releaseConfirmFocusFrames: () => number }
    ).releaseConfirmFocusFrames())).toBe(1);
    await expect(cancel).toBeFocused();
    await cancel.click();
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    expect(deletedId).toBeNull();
  });

  test("일반 확인창은 Escape와 취소 후 진입 버튼으로 포커스를 복구한다", async ({ page }) => {
    let deletedId: number | null = null;
    await mockStaffApi(page, {
      expenses: [{
        id: 31, staff: 1, staff_name: "김조교", date: "2026-08-01",
        title: "교재 구입", amount: 30000, memo: "영수증 있음", status: "PENDING",
        approved_at: null, approved_by: null, approved_by_name: null,
        created_at: "2026-08-01T01:00:00Z", updated_at: "2026-08-01T01:00:00Z",
      }],
      onExpenseDelete: (id) => { deletedId = id; },
    });
    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });
    const trigger = page.getByTestId("staff-expense-31").getByRole("button", { name: "삭제" });
    const dialog = page.getByRole("alertdialog", { name: "선결제 환급 삭제" });
    for (const closeWithEscape of [true, false]) {
      await trigger.click();
      await expect(dialog.getByRole("button", { name: "취소" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "삭제" })).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(dialog.getByRole("button", { name: "취소" })).toBeFocused();
      if (closeWithEscape) await page.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: "취소" }).click();
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      expect(deletedId).toBeNull();
    }
    await trigger.click();
    await expect(dialog).toBeVisible();
    await trigger.evaluate((button) => button.remove());
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toHaveCount(0);
    expect(deletedId).toBeNull();
  });

  test("미마감 월의 조교 근무 기록을 수정하면 기존 PATCH 계약으로 저장한다", async ({ page }) => {
    const workRecords = [
      {
        id: 41,
        staff: 1,
        staff_name: "김조교",
        work_type: 21,
        work_type_name: "채점",
        date: "2026-08-21",
        start_time: "14:00",
        end_time: "18:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "4.00",
        amount: 48000,
        adjustment_amount: 0,
        resolved_hourly_wage: 12000,
        is_manually_edited: true,
        memo: "출근 입력 누락 보정",
        created_at: "2026-08-21T09:00:00Z",
        updated_at: "2026-08-21T09:00:00Z",
      },
    ];
    let patched: { id: number; body: Record<string, unknown> } | null = null;
    await mockStaffApi(page, {
      workRecords,
      onWorkRecordPatch: (id, body) => { patched = { id, body }; },
    });

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    const row = page.getByTestId("staff-work-record-41");
    await expect(row).toBeVisible();
    await expect(row.getByText("8/21(금) · 채점", { exact: true })).toBeVisible();
    await expect(row.getByText("근무 4.00시간 · 적용 시급 12,000원", { exact: true })).toBeVisible();
    await expect(row.getByText("관리자 수정", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await row.getByRole("button", { name: "수정" }).click();

    const dialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("근무유형 *", { exact: true })).toHaveValue("21");
    await page.screenshot({
      path: "test-results/staff-work-record-edit-1366.png",
      fullPage: false,
    });
    await dialog.getByLabel("종료 시간 *", { exact: true }).fill("19:30");
    await dialog.getByLabel("휴게시간(분)", { exact: true }).fill("30");
    await dialog.getByLabel("메모", { exact: true }).fill("퇴근 기록 보정");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();

    await expect.poll(() => patched).toEqual({
      id: 41,
      body: {
        work_type: 21,
        date: "2026-08-21",
        start_time: "14:00",
        end_time: "19:30",
        break_minutes: 30,
        memo: "퇴근 기록 보정",
      },
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await row.getByRole("button", { name: "수정" }).click();
    const mobileDialog = page.getByRole("dialog", { name: "근무 기록 수정" });
    await expect(mobileDialog).toBeVisible();
    const mobileBounds = await mobileDialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(mobileBounds.left).toBeGreaterThanOrEqual(0);
    expect(mobileBounds.right).toBeLessThanOrEqual(390);
    expect(mobileBounds.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: "test-results/staff-work-record-edit-390.png",
      fullPage: false,
    });
  });

  for (const width of [1366, 390]) {
    test(`${width}px 실제 소수초 출퇴근은 읽을 수 있고 메모 수정이 원래 시간·금액을 보존한다`, async ({ page }) => {
      const record: Record<string, unknown> = {
        id: 402, staff: 1, staff_name: "김조교", work_type: 21, work_type_name: "채점",
        date: "2026-08-21", start_time: "14:00:00.123456", end_time: "14:00:45.987654",
        break_minutes: 0, meal_minutes: 0, work_hours: "2.00", amount: 24719,
        resolved_hourly_wage: 12000, adjustment_amount: 0, is_manually_edited: true, memo: "직접 확정",
      };
      let saved: Record<string, unknown> | undefined;
      await mockStaffApi(page, { workRecords: [record], onWorkRecordPatch: (_id, body) => {
        saved = body;
        Object.assign(record, body);
      } });
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`);
      const row = page.getByTestId("staff-work-record-402");
      await row.getByRole("button", { name: "수정", exact: true }).click();
      const edit = page.getByRole("dialog", { name: "근무 기록 수정" });
      await expect(edit.getByLabel("시작 시간 *", { exact: true })).toHaveValue("14:00");
      await expect(edit.getByLabel("종료 시간 *", { exact: true })).toHaveValue("14:00");
      await edit.getByLabel("메모", { exact: true }).fill("확정 금액 설명 추가");
      await edit.getByRole("button", { name: "저장", exact: true }).click();
      await expect(edit).toBeHidden();
      expect(saved).toMatchObject({ start_time: "14:00:00.123456", end_time: "14:00:45.987654", memo: "확정 금액 설명 추가" });
      expect(saved).not.toHaveProperty("amount");
      expect(saved).not.toHaveProperty("work_hours");
      await page.reload();
      await expect(row).toContainText("24,719");
      await expect(row).toContainText("근무 2.00시간");
      await expect(row).toContainText("확정 금액 설명 추가");
    });
  }

  test("과거 월 근무기록 추가는 월 1일을 자동 입력하지 않고 실제 날짜를 명시 선택한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-10T12:00:00+09:00") });
    let createdBody: Record<string, unknown> | null = null;
    await mockStaffApi(page, {
      workRecords: [],
      onWorkRecordCreate: (body) => { createdBody = body; },
    });
    await page.goto(`${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    await page.getByRole("button", { name: "추가", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "근무 기록 추가" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#work-record-date")).toContainText("날짜 선택");

    await dialog.getByLabel("근무유형 *", { exact: true }).selectOption("21");
    await dialog.getByLabel("시작 시간 *", { exact: true }).fill("14:00");
    await dialog.getByLabel("종료 시간 *", { exact: true }).fill("18:00");
    await dialog.getByRole("button", { name: "추가", exact: true }).click();
    expect(createdBody).toBeNull();
    await expect(page.getByText("날짜를 선택해 주세요.", { exact: true })).toBeVisible();

    await dialog.locator("#work-record-date").click();
    const calendar = page.getByRole("dialog", { name: "날짜 선택" });
    await expect(calendar.getByText("2026년 08월", { exact: true })).toBeVisible();
    await calendar.getByRole("button", { name: "9", exact: true }).click();
    await dialog.getByRole("button", { name: "추가", exact: true }).click();

    await expect.poll(() => createdBody).toEqual({
      staff: 1,
      work_type: 21,
      date: "2026-08-09",
      start_time: "14:00",
      end_time: "18:00",
      break_minutes: 0,
      memo: "",
    });

    await page.goto(`${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=9`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "추가", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "근무 기록 추가" }).locator("#work-record-date"),
    ).toContainText("2026년 09월 10일");
    await page
      .getByRole("dialog", { name: "근무 기록 추가" })
      .getByRole("button", { name: "닫기" })
      .click();

    await page.goto(`${BASE}/workspace/staff/attendance?staffId=1&year=2026&month=10`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "추가", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "근무 기록 추가" }).locator("#work-record-date"),
    ).toContainText("날짜 선택");
  });

  test("과거 월 선결제 환급 추가도 실제 날짜를 명시 선택한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-10T12:00:00+09:00") });
    let createdBody: Record<string, unknown> | null = null;
    await mockStaffApi(page, {
      expenses: [],
      onExpenseCreate: (body) => { createdBody = body; },
    });
    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=8`, {
      waitUntil: "domcontentloaded",
    });

    await page.getByRole("button", { name: "추가", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "선결제 환급 추가" });
    await expect(dialog.locator("#staff-expense-date")).toContainText("날짜 선택");
    await dialog.getByLabel("항목 *", { exact: true }).fill("교통비");
    await dialog.getByLabel("금액(원) *", { exact: true }).fill("5000");
    await dialog.getByRole("button", { name: "추가", exact: true }).click();
    expect(createdBody).toBeNull();
    await expect(page.getByText("날짜를 선택해 주세요.", { exact: true })).toBeVisible();

    await dialog.locator("#staff-expense-date").click();
    const calendar = page.getByRole("dialog", { name: "날짜 선택" });
    await expect(calendar.getByText("2026년 08월", { exact: true })).toBeVisible();
    await calendar.getByRole("button", { name: "9", exact: true }).click();
    await dialog.getByRole("button", { name: "추가", exact: true }).click();
    await expect.poll(() => createdBody).toEqual({
      staff: 1,
      date: "2026-08-09",
      title: "교통비",
      amount: 5000,
      memo: "",
    });

    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=9`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "추가", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "선결제 환급 추가" }).locator("#staff-expense-date"),
    ).toContainText("2026년 09월 10일");
    await page
      .getByRole("dialog", { name: "선결제 환급 추가" })
      .getByRole("button", { name: "닫기" })
      .click();

    await page.goto(`${BASE}/workspace/staff/expenses?staffId=1&year=2026&month=10`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "추가", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "선결제 환급 추가" }).locator("#staff-expense-date"),
    ).toContainText("날짜 선택");
  });

  test("개인 지출 등록을 열어도 선택한 과거 월과 기본 날짜를 유지한다", async ({ page }) => {
    await mockStaffApi(page, { profileExpenses: [] });

    await gotoAndSettle(page, `${BASE}/workspace/profile/expense`, {
      timeout: 30_000,
    });
    const monthInput = page.locator('input[type="month"]');
    await monthInput.evaluate((input: HTMLInputElement) => {
      input.value = "2026-08";
    });
    await monthInput.focus();
    await page.keyboard.press("Tab");
    await expect(monthInput).toHaveValue("2026-08");

    await page.getByRole("button", { name: "지출 등록", exact: true }).click();

    await expect(monthInput).toHaveValue("2026-08");
    const dialog = page.getByRole("dialog", { name: "지출 등록" });
    await expect(dialog.locator("#profile-expense-date")).toContainText("2026년 08월 01일");
  });

  test("개인 지출도 공용 모달의 이름·Enter 저장·확인창 계약을 따른다", async ({ page }) => {
    let createdBody: Record<string, unknown> | null = null;
    let deletedId: number | null = null;
    await mockStaffApi(page, {
      profileExpenses: [
        {
          id: 81,
          date: "2026-08-01",
          title: "개인 교통비",
          amount: 8000,
          memo: "버스",
        },
      ],
      onProfileExpenseCreate: (body) => { createdBody = body; },
      onProfileExpenseDelete: (id) => { deletedId = id; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/profile/expense`, {
      timeout: 30_000,
    });
    await page.locator('input[type="month"]').fill("2026-08");
    await expect(page.getByText("개인 교통비", { exact: true })).toBeVisible();
    const createTrigger = page.getByRole("button", { name: "지출 등록" });
    await createTrigger.click();

    const createDialog = page.getByRole("dialog", { name: "지출 등록" });
    await expect(createDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(createDialog).toHaveCount(0);
    await expect(createTrigger).toBeFocused();

    await createTrigger.click();
    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel("항목").fill("교재 배송비");
    await createDialog.getByLabel("금액").fill("4500");
    await createDialog.getByLabel("메모 (선택)").fill("택배");
    await createDialog.getByLabel("금액").focus();
    await page.keyboard.press("Enter");

    await expect.poll(() => createdBody).toEqual({
      date: expect.stringMatching(/^2026-08-\d{2}$/),
      title: "교재 배송비",
      amount: 4500,
      memo: "택배",
    });
    await expect(createDialog).toHaveCount(0);

    await page.getByRole("button", { name: "개인 교통비 지출 삭제" }).click();
    const deleteDialog = page.getByRole("alertdialog", { name: "지출 삭제" });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole("button", { name: "삭제" }).click();
    await expect.poll(() => deletedId).toBe(81);
  });

  test("마감 상태 조회 실패 시 쓰기를 막고 반응형으로 쌓인다", async ({ page }) => {
    await mockStaffApi(page, { lockFailure: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(
      `${BASE}/workspace/staff/month-lock?staffId=1&year=2026&month=7`,
      { waitUntil: "domcontentloaded" },
    );

    await expect(
      page.getByText("마감 상태를 확인하지 못해 안전을 위해 작업을 막았습니다."),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "다시 확인" })).toBeVisible();
    await expect(page.getByText("공제 전 합계 300,000원")).toBeVisible();
    await page.getByRole("tab", { name: "비용/경비 탭" }).click();
    await expect(page.getByText("마감 상태를 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.")).toBeVisible();
    await expect(page.getByRole("button", { name: "추가" }).first()).toBeDisabled();
    await expect(page.getByText(/실지급|3\.3%/)).toHaveCount(0);

    await page.screenshot({
      path: "test-results/staff-operations-1366.png",
      fullPage: true,
    });

    await page.setViewportSize({ width: 1024, height: 900 });
    const columns = await page.locator(".staff-workspace-grid").evaluate((node) =>
      getComputedStyle(node).gridTemplateColumns,
    );
    expect(columns.trim().split(/\s+/)).toHaveLength(1);
    await page.screenshot({
      path: "test-results/staff-operations-1024.png",
      fullPage: true,
    });

    await page.setViewportSize({ width: 1100, height: 900 });
    const mediumColumns = await page.locator(".staff-workspace-grid").evaluate((node) =>
      getComputedStyle(node).gridTemplateColumns,
    );
    expect(mediumColumns.trim().split(/\s+/)).toHaveLength(1);
    await page.screenshot({
      path: "test-results/staff-operations-1100.png",
      fullPage: true,
    });
  });
});

test.describe("원장 직원 정보 자동 복구", () => {
  for (const width of [1366, 390]) {
    for (const initiallyInvalid of [false, "staff_id", "permission"] as const) {
      test(`누락 정보 연결·저장·재진입${initiallyInvalid ? ` ${initiallyInvalid} 실패 복구` : ""} ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await seedAuth(page);
        await installWorkspaceReadApiStubs(page);
        await mockStaffApi(page);
        await page.route("**/api/v1/core/me/", route => route.fulfill({ json: {
          id: 12, username: "t1_owner", name: "원장 계정", phone: null,
          is_staff: true, is_superuser: false, tenantRole: "owner", linkedStudents: null,
          must_change_password: false,
        } }));
        let prepared = false;
        let invalid: false | "staff_id" | "permission" = initiallyInvalid;
        let setupPosts = 0;
        await page.route("**/api/v1/staffs/me/", async route => {
          const request = route.request();
          const headers = await request.allHeaders();
          expect(headers["x-tenant-code"]).toBe("hakwonplus");
          expect(headers.authorization).toMatch(/^Bearer /);
          const snapshot = {
            is_authenticated: true, is_superuser: false, is_staff: true,
            is_payroll_manager: true, is_owner: true,
            owner_display_name: "박원장", owner_phone: "01011112222",
            owner_setup_required: !prepared,
            ...(prepared ? { staff_id: 1, default_work_type_id: 21 } : {}),
          };
          if (request.method() === "GET") return route.fulfill({ json: snapshot });
          if (request.method() !== "POST") return route.fallback();
          expect(request.postDataJSON()).toEqual({});
          setupPosts++;
          if (invalid) return route.fulfill({ json: { ...snapshot, owner_setup_required: false,
            ...(invalid === "permission" ? { staff_id: 1, is_payroll_manager: undefined } : {}) } });
          prepared = true;
          return route.fulfill({ json: { ...snapshot, owner_setup_required: false,
            staff_id: 1, default_work_type_id: 21 } });
        });
        await gotoAndSettle(page, `${BASE}/workspace/staff/home`);
        if (initiallyInvalid) {
          const warning = page.getByRole("alert").filter({ hasText: "직원 정보 연결 결과를 확인하지 못했습니다" });
          await expect(warning).toBeVisible();
          if (width === 390) {
            expect((await warning.getByRole("button", { name: "연결 다시 확인", exact: true }).boundingBox())!.height)
              .toBeGreaterThanOrEqual(44);
          }
          await expect(page.getByRole("heading", { name: "직원 관리", exact: true })).toBeVisible();
          await expect(page.getByText("박원장", { exact: true }).first()).toBeVisible();
          await test.info().attach(`owner-setup-error-${width}`, {
            body: await page.screenshot({ path: test.info().outputPath(`owner-setup-error-${width}.png`),
              fullPage: true, animations: "disabled" }), contentType: "image/png",
          });
          invalid = false;
          await warning.getByRole("button", { name: "연결 다시 확인", exact: true }).click();
          await expect(warning).toHaveCount(0);
        }
        await expect(page.getByRole("heading", { name: "직원 관리", exact: true })).toBeVisible();
        await expect(page.getByText("박원장", { exact: true }).first()).toBeVisible();
        expect(prepared).toBe(true);
        if (!initiallyInvalid) expect(setupPosts).toBe(1);
        const postsAfterSetup = setupPosts;
        await page.reload();
        await expect(page.getByRole("heading", { name: "직원 관리", exact: true })).toBeVisible();
        await expect(page.getByText("박원장", { exact: true }).first()).toBeVisible();
        expect(setupPosts).toBe(postsAfterSetup);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await test.info().attach(`owner-setup-recovered-${width}-${initiallyInvalid}`, {
          body: await page.screenshot({ path: test.info().outputPath(`owner-setup-recovered-${width}-${initiallyInvalid}.png`),
            fullPage: true, animations: "disabled" }), contentType: "image/png",
        });
      });
    }
  }
});

test.describe("정성원영어 직원 관리", () => {
  test.use({ serviceWorkers: "block" });
  for (const width of [390, 1366]) test(`정성원영어 직위와 휴식 링 · 퇴근 대조 ${width}px`, async ({ page }, testInfo) => {
    const tenant = "jeongseongwon-lab";
    const token = createLocalJwt(tenant);
    const origin = await installPreviewOrigin(page, BASE, undefined, { token, role: "teacher" });
    await page.addInitScript(({ token, tenant }) => {
      localStorage.setItem("access", token);
      localStorage.setItem("refresh", token);
      localStorage.setItem("tenant_code", tenant);
    }, { token, tenant });
    await page.setViewportSize({ width: 1366, height: 880 });
    await installWorkspaceReadApiStubs(page);
    await mockStaffApi(page);
    const row = { staff_id: 71, staff_name: "모의조교", role: "ASSISTANT", date: "2026-08-21",
      started_at: "14:00:00", work_type: 21, break_started_at: "2026-08-21T15:00:00+09:00" };
    let ends = 0, creates = 0, checks = 0;
    await page.route("**/api/v1/core/program/", route => route.fulfill({ json: {
      tenantCode: tenant, display_name: "QA", ui_config: {}, feature_flags: {}, is_active: true,
    } }));
    await page.route("**/api/v1/core/me/", route => route.fulfill({ json: {
      id: 12, name: "QA", username: "qa-owner", tenantRole: "owner", is_staff: true, must_change_password: false,
    } }));
    await page.route("**/api/v1/staffs/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path.endsWith("/currently-working/")) return route.fulfill({ json: ends ? [] : [
        row, { ...row, staff_id: 72, staff_name: "모의실장", break_started_at: null },
      ] });
      if (path.endsWith("/71/work-records/current/")) {
        checks++;
        return route.fulfill({ json: { ...row, status: "BREAK", work_record_id: 811, started_at: checks === 1 ? "13:50:00" : row.started_at } });
      }
      if (path.endsWith("/work-records/811/end_work/")) {
        expect(route.request().method()).toBe("POST");
        expect(checks).toBe(2);
        ends++;
        return route.fulfill({ json: { id: 811, end_time: "17:30:00" } });
      }
      if (path === "/api/v1/staffs/" && route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toMatchObject({ position: "DIRECTOR", role: "ASSISTANT", is_manager: false });
        creates++;
        return route.fulfill({ status: 201, json: { id: 77 } });
      }
      return route.fallback();
    });
    await page.goto(origin + "/workspace/staff/home", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "직원 추가", exact: true })).toBeVisible({ timeout: 30_000 });
    await page.setViewportSize({ width, height: 880 });
    await page.getByRole("button", { name: "직원 추가", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "직원 추가" });
    await expect(dialog.getByRole("radiogroup", { name: "직위 선택" }).getByRole("radio")).toHaveCount(3);
    await dialog.getByRole("radio", { name: /실장/ }).click();
    await page.screenshot({ path: testInfo.outputPath(`position-${width}.png`), animations: "disabled" });
    await expect(dialog.getByRole("radio", { name: /일반 계정/ })).toHaveAttribute("aria-checked", "true");
    await expect(dialog.getByText("관리 권한", { exact: true })).toBeVisible();
    await dialog.locator("#staff-create-name").fill("모의실장");
    await dialog.locator("#staff-create-username").fill("qa-director");
    await dialog.locator("#staff-create-password").fill("qa-initial");
    await dialog.getByRole("button", { name: "등록", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(creates).toBe(1);
    if (width === 390) await page.getByLabel("메뉴 열기").first().click();
    const avatar = page.getByRole("button", { name: "모의조교 휴식 중 근무 정보 보기" });
    await expect(avatar).toHaveCSS("border-top-color", "rgb(217, 105, 18)");
    await expect(page.getByRole("button", { name: "모의실장 근무 중 근무 정보 보기" })).toHaveCSS("border-top-color", /^(?!rgb\(217, 105, 18\)).+/);
    await avatar.click();
    const end = page.getByRole("button", { name: "모의조교 퇴근", exact: true });
    await expect(end).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`shift-${width}.png`), animations: "disabled" });
    await end.click();
    await expect.poll(() => checks).toBe(1);
    await expect(page.getByText(/근무 기록이 바뀌었어요/)).toBeVisible();
    expect(ends).toBe(0);
    if (!(await end.isVisible())) await avatar.click();
    await end.click();
    await expect(avatar).toHaveCount(0);
    expect(ends).toBe(1);
    await page.reload();
    await expect(page.getByRole("button", { name: "직원 추가", exact: true })).toBeVisible();
    await expect(avatar).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
