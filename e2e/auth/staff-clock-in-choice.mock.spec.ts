import type { Page, Route } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { assertInteractiveSurface } from "../helpers/assertInteractiveSurface";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 77,
  })}.sig`;
}

type ClockMock = {
  startBodies: Array<Record<string, unknown>>;
  endCount: number;
  recordRanges: Array<{ from: string | null; to: string | null }>;
  summaryRanges: Array<{ from: string | null; to: string | null }>;
};

type ClockFailureOptions = {
  staffMe?: boolean;
  currentlyWorking?: boolean;
  showWorkingStaff?: boolean;
  mustChangePassword?: boolean;
  monthAwareHistory?: boolean;
  incompleteHistory?: boolean;
  mealHistory?: boolean;
  summary?: boolean;
};

async function installClockApp(
  page: Page,
  returnPath: string,
  tenantRole: "staff" | "admin" = "staff",
  failures: ClockFailureOptions = {},
): Promise<ClockMock> {
  const calls: ClockMock = {
    startBodies: [],
    endCount: 0,
    recordRanges: [],
    summaryRanges: [],
  };
  let current: "OFF" | "WORKING" = "OFF";
  let activeWorkType = 41;
  let recordClosed = false;
  const closedHistory = {
    id: 800,
    staff: 77,
    staff_name: "김조교",
    work_type: 42,
    work_type_name: "현장 조교",
    date: "2026-08-18",
    start_time: failures.mealHistory ? "23:00:00" : "13:00:00",
    end_time: failures.mealHistory ? "03:00:00" : "17:00:00",
    end_date: failures.mealHistory ? "2026-08-19" : null,
    break_minutes: 0,
    meal_minutes: failures.mealHistory ? 30 : 0,
    work_hours: failures.mealHistory ? "3.50" : "4.00",
    amount: failures.mealHistory ? 45500 : 52000,
    resolved_hourly_wage: 13000,
    memo: "",
    created_at: "2026-08-18T04:00:00Z",
    updated_at: "2026-08-18T08:00:00Z",
  };
  const septemberHistory = {
    ...closedHistory,
    id: 801,
    work_type: 41,
    work_type_name: "클리닉 조교",
    date: "2026-09-06",
    start_time: "10:00:00",
    end_time: "12:30:00",
    work_hours: "2.50",
    amount: 37500,
    resolved_hourly_wage: 15000,
    created_at: "2026-09-06T01:00:00Z",
    updated_at: "2026-09-06T03:30:00Z",
  };

  await page.addInitScript(({ path }) => {
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
    sessionStorage.setItem("session_return_path", path);
    sessionStorage.setItem("session_return_tenant", "hakwonplus");
  }, { path: returnPath });

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    const pathname = requestUrl.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, body: "" });
    if (pathname === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        display_name: "학원플러스",
        ui_config: { login_title: "학원플러스" },
        feature_flags: {},
        is_active: true,
      });
    }
    if (pathname === "/token/" && request.method() === "POST") {
      return json({ access: localJwt(), refresh: `${localJwt()}-refresh` });
    }
    if (pathname === "/token/refresh/") {
      return json({ access: localJwt(), refresh: `${localJwt()}-refresh` });
    }
    if (pathname === "/core/me/") {
      return json({
        id: 77,
        username: "t1_assistant77",
        name: "김조교",
        phone: "01012345678",
        is_staff: true,
        is_superuser: false,
        tenantRole,
        must_change_password: Boolean(failures.mustChangePassword),
        first_login_guide_required: false,
        linkedStudents: null,
      });
    }
    if (pathname === "/staffs/me/") {
      if (failures.staffMe) return json({ detail: "staff identity unavailable" }, 503);
      return json({
        is_authenticated: true,
        is_superuser: false,
        is_staff: true,
        is_payroll_manager: false,
        is_owner: false,
        staff_id: 77,
        assigned_work_types: [
          { id: 41, name: "클리닉 조교", hourly_wage: 15000 },
          { id: 42, name: "현장 조교", hourly_wage: 13000 },
        ],
      });
    }
    if (pathname === "/staffs/77/work-records/current/") {
      if (current === "OFF") return json({ status: "OFF" });
      const isClinic = activeWorkType === 41;
      return json({
        status: "WORKING",
        work_record_id: 901,
        date: "2026-08-20",
        started_at: "00:05:00",
        work_type: activeWorkType,
        work_type_name: isClinic ? "클리닉 조교" : "현장 조교",
        hourly_wage: isClinic ? 15000 : 13000,
        break_minutes: 0,
        break_total_seconds: 0,
      });
    }
    if (pathname === "/staffs/77/work-records/start-work/" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      calls.startBodies.push(body);
      activeWorkType = Number(body.work_type);
      current = "WORKING";
      recordClosed = false;
      const isClinic = activeWorkType === 41;
      return json({
        id: 901,
        staff: 77,
        staff_name: "김조교",
        work_type: activeWorkType,
        work_type_name: isClinic ? "클리닉 조교" : "현장 조교",
        date: "2026-08-20",
        start_time: "00:05:00",
        end_time: null,
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: null,
        amount: null,
        resolved_hourly_wage: isClinic ? 15000 : 13000,
        memo: "",
        created_at: "2026-08-19T15:05:00Z",
        updated_at: "2026-08-19T15:05:00Z",
      }, 201);
    }
    if (pathname === "/staffs/work-records/901/end_work/" && request.method() === "POST") {
      calls.endCount += 1;
      current = "OFF";
      recordClosed = true;
      return json({
        id: 901,
        staff: 77,
        staff_name: "김조교",
        work_type: activeWorkType,
        work_type_name: activeWorkType === 41 ? "클리닉 조교" : "현장 조교",
        date: "2026-08-20",
        start_time: "00:05:00",
        end_time: "01:05:00",
        break_minutes: 0,
        meal_minutes: 0,
        work_hours: "1.00",
        amount: activeWorkType === 41 ? 15000 : 13000,
        resolved_hourly_wage: activeWorkType === 41 ? 15000 : 13000,
        memo: "",
        created_at: "2026-08-19T15:05:00Z",
        updated_at: "2026-08-19T16:05:00Z",
      });
    }
    if (pathname === "/staffs/77/work-records/" && request.method() === "GET") {
      const range = {
        from: requestUrl.searchParams.get("date_from"),
        to: requestUrl.searchParams.get("date_to"),
      };
      calls.recordRanges.push(range);
      if (failures.monthAwareHistory) {
        const records = range.from === "2026-09-01"
          ? [septemberHistory]
          : range.from === "2026-08-01"
            ? [closedHistory]
            : [];
        return json({ count: records.length, next: null, previous: null, results: records });
      }
      const records: Array<Record<string, unknown>> = failures.incompleteHistory
        ? [
            { ...closedHistory, id: 802, date: "2026-08-19", work_hours: null },
            { ...closedHistory, id: 803, amount: null },
          ]
        : [closedHistory];
      if (current === "WORKING" || recordClosed) {
        records.unshift({
          ...closedHistory,
          id: 901,
          work_type: activeWorkType,
          work_type_name: activeWorkType === 41 ? "클리닉 조교" : "현장 조교",
          date: "2026-08-20",
          start_time: "00:05:00",
          end_time: recordClosed ? "01:05:00" : null,
          work_hours: recordClosed ? "1.00" : null,
          amount: recordClosed ? (activeWorkType === 41 ? 15000 : 13000) : null,
          resolved_hourly_wage: activeWorkType === 41 ? 15000 : 13000,
        });
      }
      return json({ count: records.length, next: null, previous: null, results: records });
    }
    if (pathname === "/staffs/77/summary/" && request.method() === "GET") {
      if (failures.summary) return json({ detail: "summary unavailable" }, 503);
      const range = {
        from: requestUrl.searchParams.get("date_from"),
        to: requestUrl.searchParams.get("date_to"),
      };
      calls.summaryRanges.push(range);
      if (failures.monthAwareHistory) {
        const isSeptember = range.from === "2026-09-01";
        const workAmount = isSeptember ? 37500 : 52000;
        const businessIncomeTax = Math.round(workAmount * 0.03);
        const deductionTotal = Math.round(workAmount * 0.033);
        return json({
          staff_id: 77,
          work_hours: isSeptember ? 2.5 : 4,
          work_amount: workAmount,
          expense_amount: 0,
          total_amount: workAmount,
          reference_business_income_tax: businessIncomeTax,
          reference_local_income_tax: deductionTotal - businessIncomeTax,
          reference_deduction_total: deductionTotal,
          reference_net_work_amount: workAmount - deductionTotal,
          reference_transfer_amount: workAmount - deductionTotal,
        });
      }
      const extraHours = recordClosed ? 1 : 0;
      const extraAmount = recordClosed ? (activeWorkType === 41 ? 15000 : 13000) : 0;
      const baseHours = failures.mealHistory ? 3.5 : 4;
      const baseAmount = failures.mealHistory ? 45500 : 52000;
      const workAmount = baseAmount + extraAmount;
      const businessIncomeTax = Math.round(workAmount * 0.03);
      const deductionTotal = Math.round(workAmount * 0.033);
      return json({
        staff_id: 77,
        work_hours: baseHours + extraHours,
        work_amount: workAmount,
        expense_amount: 0,
        total_amount: workAmount,
        reference_business_income_tax: businessIncomeTax,
        reference_local_income_tax: deductionTotal - businessIncomeTax,
        reference_deduction_total: deductionTotal,
        reference_net_work_amount: workAmount - deductionTotal,
        reference_transfer_amount: workAmount - deductionTotal,
      });
    }
    if (pathname === "/staffs/currently-working/") {
      if (failures.currentlyWorking) return json({ detail: "working list unavailable" }, 503);
      if (failures.showWorkingStaff) {
        return json([{
          staff_id: 88,
          staff_name: "박강사",
          role: "TEACHER",
          date: "2026-08-20",
          started_at: "00:05:00",
          break_started_at: null,
          break_total_seconds: 0,
        }]);
      }
      return json([]);
    }
    if (pathname === "/core/profile/expenses/") return json([]);
    if (pathname === "/landing/has-published/") return json({ has_published: false });
    return json({ count: 0, next: null, previous: null, results: [] });
  });

  return calls;
}

test.use({ serviceWorkers: "block" });
test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

test.describe("조교 로그인 출근 선택", () => {
  for (const width of [1366, 390]) {
    test(`${width}px에서 지연 로그인과 계정 안내를 마친 뒤 성적 화면을 준비한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const calls = await installClockApp(page, "/workspace/profile/attendance");
      const scorePath = "/workspace/lectures/17/sessions/41/scores";
      let releaseMe!: () => void;
      const meGate = new Promise<void>((resolve) => { releaseMe = resolve; });
      let releaseScores!: () => void;
      const scoresGate = new Promise<void>((resolve) => { releaseScores = resolve; });
      let needsGuide = true;
      await page.route("**/api/v1/**", async (route) => {
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
        const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        if (path === "/core/me/") {
          await meGate;
          return json({ id: 77, username: "assistant77", name: "QA 조교", tenantRole: "staff", is_staff: true,
            must_change_password: false, first_login_guide_required: needsGuide, linkedStudents: null });
        }
        if (path === "/core/me/first-login-guide/complete/") {
          needsGuide = false;
          return json({ tenantRole: "staff", must_change_password: false, first_login_guide_required: false });
        }
        if (path === "/lectures/sessions/41/") return json({ id: 41, lecture: 17, title: "QA 1차시", order: 1 });
        if (path === "/lectures/lectures/17/") return json({ id: 17, title: "QA 강의" });
        if (path === "/results/admin/sessions/41/scores/") {
          await scoresGate;
          return json({ session_id: 41, meta: { exams: [{ exam_id: 71, title: "QA OMR", max_score: 50, grading_mode: "mixed", questions: [] }], homeworks: [] }, rows: [] });
        }
        return route.fallback();
      });
      await page.goto(`${BASE}/login`, { waitUntil: "commit", timeout: 30_000 });
      await expect(page.getByTestId("login-username")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("login-username").fill("assistant77");
      await page.getByTestId("login-password").fill("password");
      const meRequested = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/core/me/");
      await page.getByTestId("login-submit").click();
      await meRequested;
      await expect(page.getByRole("form", { name: "로그인 폼" })).toBeVisible();
      releaseMe();
      await expect(page).toHaveURL(/\/workspace(?:\/|$)/);
      const guide = page.getByRole("dialog", { name: "계정 안내", exact: true });
      await expect(guide).toBeVisible();
      await guide.getByRole("button", { name: "확인", exact: true }).click();
      await expect(guide).toBeHidden();
      const choice = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?", exact: true });
      await expect(choice).toBeVisible();
      await choice.getByRole("button", { name: /^출근하지 않고 로그인/ }).click();
      await expect(choice).toBeHidden();

      const scoresRequested = page.waitForRequest(
        (request) => new URL(request.url()).pathname === "/api/v1/results/admin/sessions/41/scores/",
        { timeout: 30_000 },
      );
      const scoresBody = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/v1/results/admin/sessions/41/scores/",
        { timeout: 30_000 },
      )
        .then(async (response) => {
          expect(response.status()).toBe(200);
          return await response.json() as { meta: { exams: Array<{ exam_id: number }> } };
        });
      await page.goto(`${BASE}${scorePath}`, { waitUntil: "commit", timeout: 30_000 });
      await scoresRequested;
      const options = page.getByRole("button", { name: /표시 옵션/ });
      await expect(options).toHaveCount(0);
      releaseScores();
      await expect(options).toBeVisible();
      // The login helper reloads before its caller inspects the score metadata.
      await page.reload({ waitUntil: "domcontentloaded" });
      expect((await scoresBody).meta.exams.some((exam) => exam.exam_id === 71)).toBe(true);
      await expect(page).toHaveURL(`${BASE}${scorePath}`);
      await options.click();
      await expect(options).toHaveAttribute("aria-expanded", "true");
      await expect(choice).toBeHidden();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(`${BASE}${scorePath}`);
      await expect(options).toBeVisible();
      await expect(choice).toBeHidden();
      expect(calls.startBodies).toHaveLength(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test("직원의 과거 비밀번호 권장 상태는 출근 선택을 막지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(
      page,
      "/workspace/profile/attendance",
      "staff",
      { mustChangePassword: true },
    );

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    await expect(page.getByRole("dialog", { name: "비밀번호 변경 권장" })).toHaveCount(0);
    const clockDialog = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" });
    await expect(clockDialog).toBeVisible();
    await expect(clockDialog.getByRole("button", { name: "클리닉 조교 근무 시작" })).toBeVisible();
  });

  test("비근무 로그인은 출근 API를 호출하지 않고 새로고침에도 반복되지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const calls = await installClockApp(page, "/workspace/profile/attendance");

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    const dialog = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("로그인만으로는 근무시간이 시작되지 않습니다.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "클리닉 조교 근무 시작" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "현장 조교 근무 시작" })).toBeVisible();
    expect(calls.startBodies).toHaveLength(0);
    await page.screenshot({ path: "test-results/staff-clock-choice-desktop.png", fullPage: false });

    await dialog.getByRole("button", { name: /출근하지 않고 로그인/ }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls.startBodies).toHaveLength(0);
    await expect(page.getByRole("tab", { name: "근무 기록" })).toBeVisible();
    await expect(page.getByText("총 근무액 (공제 전)")).toBeVisible();
    await expect(page.getByText("52,000원").first()).toBeVisible();
    await expect(page.getByText("기본 공제 3.3%", { exact: true })).toBeVisible();
    await expect(page.getByText("50,284원").first()).toBeVisible();
    await expect(page.getByText("8/18(화)", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "출근 유형 선택" })).toBeVisible();
    await page.screenshot({ path: "test-results/staff-my-records-payroll-desktop.png", fullPage: false });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "근무 기록" })).toBeVisible();
  });

  test("PC·모바일 본인 근무 기록은 익일 퇴근과 유급 시간을 함께 표시한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(
      page,
      "/workspace/profile/attendance",
      "staff",
      { mealHistory: true },
    );

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();
    await page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" })
      .getByRole("button", { name: /출근하지 않고 로그인/ })
      .click();

    const record = page.getByRole("row").filter({ hasText: "현장 조교" });
    await expect(record).toContainText("총 3.5시간 · 휴게 30분");
    await expect(page.getByText("45,500원").first()).toBeVisible();
    await expect(record).toContainText("2026-08-19 퇴근");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile/my-records`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("2026-08-19 퇴근", { exact: true })).toBeVisible();
    await expect(page.getByText("45,500원").first()).toBeVisible();
  });

  test("본인 급여 합계 조회 실패를 0원 합계로 표시하지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(
      page,
      "/workspace/profile/attendance",
      "staff",
      { summary: true },
    );

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();
    await page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" })
      .getByRole("button", { name: /출근하지 않고 로그인/ })
      .click();

    await expect(page.getByText("근무 기록을 불러오지 못했습니다", { exact: true })).toBeVisible();
    await expect(page.getByText("총 근무액 (공제 전)", { exact: true })).toHaveCount(0);
  });

  test("계산되지 않은 종료 기록을 PC와 모바일에서 0원으로 오해시키지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(
      page,
      "/workspace/profile/attendance",
      "staff",
      { incompleteHistory: true },
    );

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();
    await page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" })
      .getByRole("button", { name: /출근하지 않고 로그인/ })
      .click();

    const pcHoursRow = page.getByRole("row").filter({ hasText: "8/19(수)" });
    await expect(pcHoursRow).toContainText("총 계산 전");
    await expect(pcHoursRow.getByText("52,000원", { exact: true })).toBeVisible();
    const pcAmountRow = page.getByRole("row").filter({ hasText: "8/18(화)" });
    await expect(pcAmountRow).toContainText("총 4시간");
    await expect(pcAmountRow.getByText("계산 전", { exact: true })).toBeVisible();
    await expect(pcAmountRow.getByText("0원", { exact: true })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile/my-records`, { waitUntil: "domcontentloaded" });
    const mobileHoursCard = page.getByText("8/19(수) · 현장 조교", { exact: true })
      .locator("..")
      .locator("..");
    await expect(mobileHoursCard).toContainText("계산 전");
    await expect(mobileHoursCard).toContainText("계산 미완료");
    await expect(mobileHoursCard.getByText("52,000원", { exact: true })).toBeVisible();
    const mobileAmountCard = page.getByText("8/18(화) · 현장 조교", { exact: true })
      .locator("..")
      .locator("..");
    await expect(mobileAmountCard).toContainText("4시간");
    await expect(mobileAmountCard).toContainText("계산 전");
    await expect(mobileAmountCard).toContainText("계산 미완료");
    await expect(mobileAmountCard.getByText("0원", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("모바일에서 유형 출근 후 상태 확인과 퇴근까지 이어진다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const calls = await installClockApp(page, "/workspace/mobile/my-records");

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    const choiceDialog = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" });
    await expect(choiceDialog).toBeVisible();
    await assertInteractiveSurface(
      page,
      choiceDialog,
      choiceDialog.getByRole("button", { name: "클리닉 조교 근무 시작" }),
    );
    await page.screenshot({ path: "test-results/staff-clock-choice-mobile-390.png", fullPage: false });
    await choiceDialog.getByRole("button", { name: "클리닉 조교 근무 시작" }).click();
    await expect(choiceDialog).toHaveCount(0);
    expect(calls.startBodies).toEqual([{ work_type: 41 }]);

    const clockButton = page.getByRole("button", { name: /클리닉 조교 근무 중/ });
    await expect(clockButton).toBeVisible();
    await clockButton.click();
    const statusDialog = page.getByRole("dialog", { name: "근무 상태" });
    await expect(statusDialog.getByText("클리닉 조교", { exact: true })).toBeVisible();
    await expect(statusDialog.getByText("15,000원/시간 · 퇴근 시 최종 금액 계산")).toBeVisible();
    await statusDialog.getByRole("button", { name: "퇴근" }).click();
    await expect(statusDialog).toHaveCount(0);
    expect(calls.endCount).toBe(1);
    await expect(page.getByRole("button", { name: "출근하지 않음, 근무 상태 열기" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "근무 기록 / 지출" })).toBeVisible();
    await expect(page.getByText("클리닉 조교", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("67,000원").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/staff-clock-mobile-390.png", fullPage: false });
  });

  test("조교가 모바일 메뉴에서 본인 근무기록을 열고 월별 시간과 금액을 확인한다", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-09-10T12:00:00+09:00"));
    await page.setViewportSize({ width: 390, height: 844 });
    const calls = await installClockApp(
      page,
      "/workspace/mobile",
      "staff",
      { monthAwareHistory: true },
    );
    let signalClinicPendingRequest!: () => void;
    const clinicPendingRequested = new Promise<void>((resolve) => {
      signalClinicPendingRequest = resolve;
    });
    let releaseClinicPendingResponse!: () => void;
    const clinicPendingResponseReleased = new Promise<void>((resolve) => {
      releaseClinicPendingResponse = resolve;
    });
    await page.route("**/api/v1/clinic/participants/**", async (route) => {
      signalClinicPendingRequest();
      await clinicPendingResponseReleased;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ count: 0, next: null, previous: null, results: [] }),
      });
    });

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("assistant77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();
    const choice = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" });
    await expect(choice).toBeVisible();
    await choice.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await choice.getByRole("button", { name: /출근하지 않고 로그인/ }).click();
    await expect(choice).toHaveCount(0);

    await page.getByRole("button", { name: "메뉴", exact: true }).click();
    const menu = page.getByRole("navigation", { name: "선생님 메뉴" });
    await expect(menu).toBeVisible();
    await clinicPendingRequested;
    const loadingBadge = menu.getByLabel("오늘 업무 집계 중");
    await expect(loadingBadge).toBeVisible();
    const accountGroupButton = menu.getByRole("button", { name: /내 계정/ });
    await accountGroupButton.click();
    await expect(page).toHaveURL(/\/workspace\/mobile\/menu\?group=account$/);
    const recordsButton = page.getByRole("region", { name: "내 계정", exact: true }).getByRole("button", { name: "근무 기록 / 지출", exact: true });
    await expect(recordsButton).toBeVisible();
    releaseClinicPendingResponse();
    await expect(loadingBadge).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "내 계정", exact: true })).toBeVisible();
    await expect(recordsButton).toBeVisible();
    await recordsButton.click();

    await expect(page).toHaveURL(/\/workspace\/mobile\/my-records$/);
    await expect(page.getByRole("heading", { name: "근무 기록 / 지출" })).toBeVisible();
    await expect(page.getByText("기본 공제 3.3%", { exact: true }).locator("..")).toContainText("-1,238원");
    await expect(page.getByText("공제 후 급여", { exact: true }).locator("..")).toContainText("36,262원");
    await expect(page.getByText("승인 환급비", { exact: true }).first().locator("..")).toContainText("0원");
    await expect(page.getByText("이체 예정액", { exact: true }).locator("..")).toContainText("36,262원");
    await expect(page.getByText("9/6(일) · 클리닉 조교", { exact: true })).toBeVisible();
    await expect(page.getByText("10:00 ~ 12:30 · 2.5시간 · 휴게 0분", { exact: true })).toBeVisible();
    await expect(page.getByText("적용 시급 15,000원", { exact: true })).toBeVisible();
    await expect(page.getByText("37,500원").first()).toBeVisible();

    await page.getByLabel("조회 월").fill("2026-08");
    await expect(page.getByText("8/18(화) · 현장 조교", { exact: true })).toBeVisible();
    await expect(page.getByText("13:00 ~ 17:00 · 4시간 · 휴게 0분", { exact: true })).toBeVisible();
    await expect(page.getByText("적용 시급 13,000원", { exact: true })).toBeVisible();
    await expect(page.getByText("52,000원").first()).toBeVisible();
    expect(calls.recordRanges).toEqual(expect.arrayContaining([
      { from: "2026-09-01", to: "2026-09-30" },
      { from: "2026-08-01", to: "2026-08-31" },
    ]));
    expect(calls.summaryRanges).toEqual(expect.arrayContaining([
      { from: "2026-09-01", to: "2026-09-30" },
      { from: "2026-08-01", to: "2026-08-31" },
    ]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/staff-my-records-payroll-390.png", fullPage: true });
  });

  test("조교가 아닌 로그인은 근무 선택 세션을 만들지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const calls = await installClockApp(page, "/workspace/dashboard", "admin");

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("admin77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    await expect(page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?" })).toHaveCount(0);
    await expect(page).toHaveURL(/\/workspace\/dashboard/);
    expect(calls.startBodies).toHaveLength(0);
    expect(await page.evaluate(() => sessionStorage.getItem("staff.clock-in-choice.pending.v1"))).toBeNull();
  });

  test("근무 현황 API 실패를 빈 명단으로 숨기지 않고 다시 시도를 제공한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(page, "/workspace/dashboard", "admin", { currentlyWorking: true });

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("admin77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    await expect(page.getByRole("button", { name: "근무 현황 오류 · 다시 시도" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "문제가 발생했습니다" })).toHaveCount(0);
  });

  test("모바일에서 직원 식별 실패를 숨기지 않고 복구 화면을 연다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installClockApp(page, "/workspace/dashboard", "admin", { staffMe: true });

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("admin77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    const clockButton = page.getByRole("button", { name: "근무 상태를 불러오지 못함, 자세히 보기" });
    await expect(clockButton).toBeVisible();
    await clockButton.click();
    await expect(page.getByRole("dialog", { name: "근무 상태" }).getByText("근무 상태를 불러오지 못했습니다")).toBeVisible();
  });

  test("유형이 해제된 근무도 한국 시간으로 표시하고 늦게 온 조회가 퇴근을 되돌리지 않는다", async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1366, height: 900 });
    const calls = await installClockApp(page, "/workspace/dashboard", "admin");
    await page.route("**/api/v1/staffs/me/", route => route.fulfill({ json: {
      is_authenticated: true, is_superuser: false, is_staff: true, is_payroll_manager: false,
      is_owner: false, staff_id: 77, assigned_work_types: [],
    } }));
    const currentPath = "**/api/v1/staffs/77/work-records/current/";
    let releasePoll!: () => void;
    const pending = new Promise<void>(resolve => { releasePoll = resolve; });
    let holdPoll = false;
    await page.route(currentPath, async route => {
      if (calls.endCount) return route.fulfill({ json: { status: "OFF" } });
      if (holdPoll) await pending;
      await route.fulfill({ json: {
        status: "BREAK", work_record_id: 901, date: "2026-08-20", started_at: "00:05:00",
        break_started_at: "2026-08-20T01:06:02+09:00", break_total_seconds: 60,
        work_type: 41, work_type_name: "클리닉 조교", hourly_wage: 15000,
      } });
    });
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("admin77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();
    const elapsed = page.locator(".app-header__centerClockValue");
    await expect(elapsed).toHaveText("1:00:02");
    holdPoll = true;
    const poll = page.waitForRequest(currentPath);
    await page.clock.fastForward(32_000);
    const request = await poll;
    try {
      await page.getByRole("button", { name: "퇴근", exact: true }).click();
      await expect(elapsed).toHaveText("0:00");
      expect(calls.endCount).toBe(1);
    } finally {
      releasePoll();
    }
    await (await request.response())?.finished();
    await page.clock.runFor(100);
    await expect(elapsed).toHaveText("0:00");
    await expect(page.locator(".app-header__centerClockActions")).toHaveCount(0);
  });

  test("근무자 아바타는 키보드 Enter로 상세를 연다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await installClockApp(page, "/workspace/dashboard", "admin", { showWorkingStaff: true });

    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("login-username").fill("admin77");
    await page.getByTestId("login-password").fill("password");
    await page.getByTestId("login-submit").click();

    const avatar = page.getByRole("button", { name: "박강사 근무 정보 보기" });
    await avatar.focus();
    await avatar.press("Enter");
    await expect(page.getByText("근무시간", { exact: true })).toBeVisible();
  });
});
