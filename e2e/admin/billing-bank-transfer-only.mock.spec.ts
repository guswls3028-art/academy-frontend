import type { Locator, Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle, waitForRenderSettled } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const emptySummary = {
  overdue_count: 0, overdue_amount: 0, review_count: 0, review_amount: 0, paid_amount: 0, refunded_amount: 0,
};

function localJwt(): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function installApi(page: Page, role = "owner") {
  let cardEndpointRequests = 0;
  let popbillEnabled = false;
  let submittedReceipt: Record<string, unknown> | null = null;
  let receivedKind: unknown = null;

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204 });
    }
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: false,
        display_name: "테스트 학원",
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 12,
        username: "billing-owner",
        name: "결제 담당자",
        is_staff: true,
        is_superuser: false,
        tenantRole: role,
        must_change_password: false,
        first_login_guide_required: false,
      });
    }
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/billing/overdue-notices/") return json({ count: 0, next: null, results: [] });
    if (path === "/billing/statement/") return json({ count: 0, next: null, summary: emptySummary, results: [] });
    if (path === "/lectures/attendance/arrival-overview/") {
      return json({ summary: {}, items: [], range_days: 7 });
    }
    if (path === "/core/subscription/") {
      return json({
        plan: "all",
        plan_display: "전체 기능",
        monthly_price: 180_000,
        monthly_supply_amount: 180_000,
        monthly_tax_amount: 18_000,
        monthly_total_amount: 198_000,
        monthly_price_includes_tax: false,
        vat_rate_percent: 10,
        original_price: 180_000,
        list_monthly_total_amount: 198_000,
        is_promo: false,
        discount_rate: 0,
        subscription_status: "active",
        subscription_status_display: "이용 중",
        subscription_started_at: "2026-08-01",
        subscription_expires_at: "2026-09-01",
        is_subscription_active: true,
        days_remaining: 30,
        billing_email: "",
        billing_mode: "INVOICE_REQUEST",
        next_billing_at: "2026-09-01",
        cancel_at_period_end: false,
        canceled_at: null,
        tenant_code: "hakwonplus",
        tenant_name: "테스트 학원",
      });
    }
    if (path === "/billing/bank-transfer/notices/" && request.method() === "POST") {
      const body = request.postDataJSON();
      receivedKind = body.receipt_kind;
      submittedReceipt = {
        id: 18, status: "SUBMITTED", receipt_kind: body.receipt_kind, automatic_receipt: true,
        depositor_name: body.depositor_name, deposited_at: body.deposited_at,
        tax_invoice_requested: true, tax_invoice_status: "REQUESTED", tax_invoice_issue_number: "",
      };
      return json(submittedReceipt, 201);
    }
    if (path === "/billing/bank-transfer/") {
      return json({
        popbill_enabled: popbillEnabled,
        bank_account: {
          enabled: true,
          bank_name: "테스트은행",
          account_number: "0000-00-0000000",
          account_holder: "테스트예금주",
        },
        billing_mode: "INVOICE_REQUEST",
        business_profile: null,
        invoices: [
          {
            id: 91,
            invoice_number: "INV-TEST-001",
            billing_mode: "INVOICE_REQUEST",
            total_amount: 198_000,
            supply_amount: 180_000,
            tax_amount: 18_000,
            period_start: "2026-09-01",
            period_end: "2026-09-30",
            due_date: "2026-09-15",
            status: "PENDING",
            status_display: "납부 대기",
            bank_transfer_notice: submittedReceipt,
          },
        ],
      });
    }
    if (path.startsWith("/billing/cards/") || path.startsWith("/billing/card/")) {
      cardEndpointRequests += 1;
      return json([]);
    }
    return json({ count: 0, results: [] });
  });

  return {
    cardEndpointRequests: () => cardEndpointRequests,
    receivedKind: () => receivedKind,
    enablePopbill: () => { popbillEnabled = true; },
  };
}

const overdueBill = {
  tenant_name: "테스트 학원", state: "UNPAID", days_overdue: 12, total_amount: 198_000,
  period_start: "2026-09-01", period_end: "2026-09-30", due_date: "2026-09-15",
};

async function captureLedger(page: Page, surface: Locator, step: string) {
  const name = `board-layout-staff-board-payment-ledger-${step}-${page.viewportSize()?.width}`;
  const path = test.info().outputPath(`${name}.png`);
  await surface.scrollIntoViewIfNeeded();
  await page.screenshot({ path, animations: "disabled" });
  await test.info().attach(name, { path, contentType: "image/png" });
  expect(await surface.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

async function installReminders(page: Page, role: "staff" | "owner") {
  await installApi(page, role);
  const state = { failed: role === "staff", items: [overdueBill], statements: 0, billingWrites: 0 };
  page.on("request", request => {
    if (!request.url().includes("/api/v1/billing/") || request.method() === "OPTIONS") return;
    if (request.method() !== "GET") state.billingWrites++;
    if (request.url().includes("/statement/")) state.statements++;
  });
  await page.route("**/api/v1/billing/overdue-notices/**", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (state.failed) return route.fulfill({ status: 503, json: { detail: "temporary_failure" } });
    return route.fulfill({ json: { count: state.items.length, next: null, results: state.items } });
  });
  return state;
}

async function installStatement(page: Page) {
  const state = { failed: true, queries: [] as URLSearchParams[] };
  const bills = Array.from({ length: 9 }, (_, index) => {
    const month = `2026-0${9 - index}`;
    const refund = index === 2;
    const review = index === 1;
    const paidAt = refund ? "2026-07-08T11:43:00+09:00" : null;
    return {
      id: 91 - index, invoice_number: `INV-TEST-00${index + 1}`, tenant_name: "테스트 학원",
      period_start: `${month}-01`, period_end: `${month}-28`, due_date: `${month}-15`,
      total_amount: 198_000, supply_amount: 180_000, tax_amount: 18_000,
      billing_mode: refund ? "AUTO_CARD" : "INVOICE_REQUEST",
      status: refund ? "PAID" : index < 2 ? "PENDING" : "VOID",
      created_at: `${month}-01T09:00:00+09:00`, paid_at: paidAt,
      paid_amount: refund ? 198_000 : 0, refunded_amount: refund ? 33_000 : 0,
      notice_status: review ? "SUBMITTED" : null, days_overdue: index === 0 ? 12 : 0,
      deposited_at: review ? "2026-08-09T10:21:00+09:00" : null,
      submitted_at: review ? "2026-08-09T10:36:00+09:00" : null, reviewed_at: null,
      transactions: refund ? [{
        status: "PARTIALLY_REFUNDED", amount: 198_000, processed_at: paidAt,
        refunded_amount: 33_000, refunded_at: "2026-07-09T11:46:00+09:00",
      }] : [],
    };
  });
  await page.route("**/api/v1/billing/statement/**", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    const params = new URL(route.request().url()).searchParams;
    state.queries.push(params);
    if (state.failed) return route.fulfill({ status: 503, json: { detail: "temporary_failure" } });
    const status = params.get("status");
    const filtered = bills.filter(row => {
      if (status === "overdue" && !row.days_overdue) return false;
      if (status === "review" && !row.notice_status) return false;
      if (status === "refunded" && !row.refunded_amount) return false;
      return row.invoice_number.includes(params.get("q") || "")
        && row.period_start >= (params.get("from") || "") && row.period_start <= (params.get("to") || "9999");
    });
    const start = (Number(params.get("page")) - 1) * 8;
    const summary = { ...emptySummary };
    for (const row of filtered) {
      if (row.days_overdue) { summary.overdue_count++; summary.overdue_amount += row.total_amount; }
      if (row.notice_status) { summary.review_count++; summary.review_amount += row.total_amount; }
      summary.paid_amount += row.paid_amount;
      summary.refunded_amount += row.refunded_amount;
    }
    return route.fulfill({ json: {
      count: filtered.length, next: filtered.length > start + 8 ? "?page=2" : null, summary,
      results: filtered.slice(start, start + 8),
    } });
  });
  return state;
}

test.use({ serviceWorkers: "block" });
test.skip(
  !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
  "결제 route-mock 검증은 로컬 dev 서버 전용",
);

test.beforeEach(async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
});

for (const width of [1366, 390]) {
  test(`직원 이용료 알림은 조회 실패를 복구하고 숨긴 내역이 바뀌면 다시 알린다 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await installReminders(page, "staff");
    await gotoAndSettle(page, `${BASE}/workspace/settings/appearance`);
    const error = page.getByRole("status").filter({ hasText: "이용료 기한을 확인하지 못했습니다." });
    await expect(error).toBeVisible();
    state.failed = false;
    await error.getByRole("button", { name: "다시 확인" }).click();
    const bar = page.getByRole("complementary", { name: "이용료 기한 알림" });
    await expect(bar).toContainText("이용료 납부 기한 경과 1건");
    await captureLedger(page, bar, "staff-reminder");
    await bar.getByRole("button", { name: /내역 확인/ }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "이용료 납부 기한 경과" });
    await expect(dialog).toContainText("입금 미확인");
    await expect(dialog).toContainText("198,000원");
    await expect(dialog).toContainText("12일 경과");
    await expect(dialog).toContainText("원장 계정");
    await expect(dialog.getByRole("link", { name: "기한 경과 청구서 보기" })).toHaveCount(0);
    await captureLedger(page, dialog, "staff-details");
    await dialog.getByRole("button", { name: "대화상자 종료" }).click();
    await bar.getByRole("button", { name: "오늘 숨기기" }).click();
    await expect(bar).toHaveCount(0);
    const refreshed = page.waitForResponse(res =>
      res.request().method() === "GET" && res.url().includes("/billing/overdue-notices/"),
    );
    await page.reload();
    const response = await refreshed;
    expect(await response.json()).toMatchObject({ count: 1 });
    await waitForRenderSettled(page);
    await expect(bar).toHaveCount(0);
    state.items = [{ ...overdueBill, state: "REJECTED" }];
    await page.reload();
    await bar.getByRole("button", { name: /내역 확인/ }).click();
    await expect(dialog).toContainText("신고 반려");
    expect(state.statements).toBe(0);
    expect(state.billingWrites).toBe(0);
  });

  test(`원장은 기한 알림에서 청구·수납 내역을 조회하고 명세서를 인쇄한다 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await installReminders(page, "owner");
    const statement = await installStatement(page);
    await page.addInitScript(() => {
      window.print = () => { document.documentElement.dataset.printRequested = "yes"; };
    });
    await gotoAndSettle(page, `${BASE}/workspace/settings/appearance`);
    await page.getByRole("complementary", { name: "이용료 기한 알림" })
      .getByRole("button", { name: /내역 확인/ }).click();
    await page.getByRole("link", { name: "기한 경과 청구서 보기" }).click();
    await expect(page).toHaveURL(`${BASE}/workspace/settings/billing?view=overdue`);
    const ledger = page.getByRole("region", { name: "청구·수납 내역" });
    const retry = ledger.getByRole("button", { name: "다시 조회", exact: true });
    await expect(retry).toBeVisible();
    expect(statement.queries[0].get("status")).toBe("overdue");
    statement.failed = false;
    await retry.click();
    const status = ledger.getByRole("combobox", { name: "청구 상태" });
    const bill = (number: number) => ledger.getByRole("button", {
      name: `청구서 INV-TEST-00${number} 상세 보기`, exact: true,
    });
    await expect(bill(1)).toBeVisible();
    await expect(status).toHaveValue("overdue");
    await expect(status.locator("option")).toHaveText(["전체", "기한 경과", "미납", "확인 대기", "납부 완료", "환불", "취소"]);
    await expect(ledger).toContainText("198,000원");
    await expect(ledger).toContainText("12일");
    await captureLedger(page, ledger, "owner-overdue");
    await status.selectOption("review");
    await expect(bill(2)).toBeVisible();
    await expect(bill(1)).toHaveCount(0);
    await bill(2).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "청구·수납 명세서" });
    await expect(dialog.getByRole("heading", { name: "청구·수납 명세서" })).toBeVisible();
    await expect(dialog).toContainText("확인 대기");
    await expect(dialog).toContainText("신고한 입금일시");
    await expect(dialog).toContainText("10:21");
    await expect(dialog).toContainText("신고일시");
    await expect(dialog).toContainText("10:36");
    await captureLedger(page, dialog, "owner-transfer");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await status.selectOption("all");
    await expect(bill(1)).toBeVisible();
    await ledger.getByLabel("청구번호", { exact: true }).fill("TEST-003");
    await ledger.getByLabel("시작일 이후").fill("2026-07-01");
    await ledger.getByLabel("시작일 이전").fill("2026-06-30");
    await expect(ledger.getByRole("alert")).toContainText("조회 종료일");
    await expect(ledger.getByRole("button", { name: "조회", exact: true })).toBeDisabled();
    await ledger.getByLabel("시작일 이전").fill("2026-07-31");
    await ledger.getByRole("button", { name: "조회", exact: true }).click();
    await expect.poll(() => Object.fromEntries(statement.queries.at(-1)!)).toMatchObject({
      q: "TEST-003", from: "2026-07-01", to: "2026-07-31", page: "1", page_size: "8",
    });
    await expect(bill(1)).toHaveCount(0);
    await bill(3).click();
    await expect(dialog).toContainText(/부분\s*환불/);
    await expect(dialog).toContainText("최초 수납");
    await expect(dialog).toContainText("33,000원");
    await expect(dialog).toContainText("실수납액");
    await expect(dialog).toContainText("165,000원");
    await captureLedger(page, dialog, "owner-refund");
    await dialog.getByRole("button", { name: "인쇄 및 PDF 저장" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-print-requested", "yes");
    await page.emulateMedia({ media: "print" });
    const printable = page.locator("body > div").filter({ has: page.locator("h1").filter({ hasText: "학원플러스 청구·수납 명세서" }) });
    await expect(printable).toBeVisible();
    await expect(printable).toContainText("INV-TEST-003");
    await expect(printable).not.toContainText("0000-00-0000000");
    await expect(ledger).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await expect(printable).toBeHidden();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await ledger.getByRole("button", { name: "초기화", exact: true }).click();
    await expect(ledger.getByLabel("청구번호", { exact: true })).toHaveValue("");
    await expect(status).toHaveValue("all");
    await expect(bill(1)).toBeVisible();
    await expect(ledger).toContainText("검색 결과 9건");
    await captureLedger(page, ledger, "owner-all");
    await ledger.getByRole("button", { name: "다음", exact: true }).click();
    await expect(bill(9)).toBeVisible();
    await expect(ledger).toContainText("확인 대기 · 1건");
    await expect(ledger).toContainText("33,000원");
    await ledger.getByRole("button", { name: "이전", exact: true }).click();
    await expect(bill(1)).toBeVisible();
    expect(state.billingWrites).toBe(0);
  });
}

for (const [path, width, role] of [
  ["/workspace/dashboard", 1366, "owner"],
  ["/workspace/dashboard", 1100, "admin"],
  ["/workspace/dashboard", 390, "staff"],
  ["/workspace/mobile", 390, "teacher"],
] as const) {
  test(`${path} ${width}px · ${role} 이용료 입금 내역과 결제 설정 권한`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await installApi(page, role);
    let unavailable = role === "owner";
    let paid = false;
    const requests: URL[] = [];
    const rows = ["SUBMITTED", "UNPAID", "REJECTED"].map((state, index) => ({
      tenant_name: "테스트 학원", state, total_amount: 198_000,
      period_start: `2026-0${9 - index}-01`, period_end: `2026-0${9 - index}-30`,
      due_date: `2026-0${9 - index}-15`,
    }));
    const endpoint = "**/api/v1/billing/payment-notices/**";
    await page.route(endpoint, route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      requests.push(new URL(route.request().url()));
      if (unavailable) return route.fulfill({ status: 503, json: { detail: "temporary_failure" } });
      const results = paid ? [] : rows;
      return route.fulfill({ json: { count: results.length, next: null, results } });
    });
    await gotoAndSettle(page, BASE + path);
    if (unavailable) {
      const error = page.getByRole("alert").filter({ hasText: "이용료 입금 내역을 불러오지 못했습니다." });
      await expect(error).toBeVisible();
      unavailable = false;
      await error.getByRole("button", { name: "다시 조회" }).click();
    }
    const panel = page.getByRole("region", { name: "이용료 입금 내역" });
    const toggle = panel.getByRole("button", { name: "이용료 입금 내역 펼치기" });
    await expect(toggle).toContainText("입금 확인 대기");
    await expect(toggle).not.toContainText("입금 미확인");
    expect(requests[0].searchParams.get("page")).toBe("1");
    expect(requests[0].searchParams.get("page_size")).toBe("5");
    if (role === "owner") await toggle.press("Enter");
    else await toggle.click();
    const items = panel.getByRole("listitem");
    await expect(panel.getByText("입금 완료 건은 추가 이체가 필요 없습니다.")).toBeVisible();
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText("입금 확인 대기");
    await expect(items.nth(0)).toContainText("2026. 09. 01. ~ 2026. 09. 30.");
    await expect(items.nth(0)).toContainText("납부 기한 2026. 09. 15.");
    await expect(items.nth(0)).toContainText("198,000원");
    await expect(items.nth(1)).toContainText("입금 미확인");
    await expect(items.nth(2)).toContainText("신고 반려");
    const billing = panel.getByRole("link", { name: "결제 설정" });
    if (role === "owner") await expect(billing).toHaveAttribute("href", "/workspace/settings/billing");
    else await expect(billing).toHaveCount(0);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await test.info().attach(`payment-notices-${role}-${width}`, {
      body: await panel.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await panel.getByRole("button", { name: "이용료 입금 내역 접기" }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    if (role === "owner") {
      paid = true;
      const response = page.waitForResponse(res =>
        res.request().method() === "GET" && new URL(res.url()).pathname === "/api/v1/billing/payment-notices/",
      );
      await page.reload();
      const settled = await response;
      expect(await settled.json()).toMatchObject({ count: 0 });
      await expect(page.getByText("이용료 입금 내역 확인 중…")).toHaveCount(0);
      await expect(panel).toHaveCount(0);
      await expect(page.getByRole("alert").filter({ hasText: "이용료 입금 내역" })).toHaveCount(0);
    }
  });
}

test("결제 설정은 계좌이체 정보만 노출하고 카드 API를 호출하지 않는다", async ({ page }) => {
  const apiState = await installApi(page);
  await page.route("**/api/v1/billing/overdue-notices/**", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    const results = apiState.receivedKind() ? [] : [overdueBill];
    return route.fulfill({ json: { count: results.length, next: null, results } });
  });

  await gotoAndSettle(page, `${BASE}/workspace/settings/billing`);

  await expect(
    page.getByRole("heading", { name: "계좌이체로 이용료 납부", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("테스트은행", { exact: true })).toBeVisible();
  await expect(page.getByText("신고 대상 INV-TEST-001 · 198,000원", { exact: true })).toBeVisible();
  await expect(page.getByText("0000-00-0000000", { exact: true })).toBeVisible();
  await expect(page.getByText("테스트예금주", { exact: true })).toBeVisible();
  await expect(page.getByText("전자세금계산서 신청", { exact: true })).toBeVisible();
  await expect(page.getByLabel("구독료 결제 증빙")).toHaveCount(0);
  apiState.enablePopbill();
  await page.reload();
  const receiptKind = page.getByLabel("구독료 결제 증빙");
  await expect(receiptKind).toBeVisible();
  await receiptKind.selectOption("CASH");
  await expect(page.getByLabel("현금영수증용 휴대전화번호")).toBeVisible();
  await expect(page.getByLabel("세금계산서용 주민등록번호")).toHaveCount(0);
  await receiptKind.selectOption("PERSONAL_TAX");
  await expect(page.getByLabel("세금계산서용 주민등록번호")).toHaveAttribute("type", "password");
  await expect(page.getByLabel("수신자 성명")).toBeVisible();
  await test.info().attach("desktop-receipt-choice", { body: await page.screenshot(), contentType: "image/png" });
  await receiptKind.selectOption("BUSINESS_TAX");
  await expect(page.getByLabel("사업자등록번호")).toBeVisible();
  await expect(page.getByText(/카드/)).toHaveCount(0);
  expect(apiState.cardEndpointRequests()).toBe(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "계좌이체로 이용료 납부", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("0000-00-0000000", { exact: true })).toBeVisible();
  await receiptKind.selectOption("CASH");
  await page.getByLabel("현금영수증용 휴대전화번호").scrollIntoViewIfNeeded();
  await test.info().attach("mobile-cash-receipt", { body: await page.screenshot(), contentType: "image/png" });
  await page.getByLabel("현금영수증용 휴대전화번호").fill("01000000000");
  await page.getByLabel("입금자명 (통장 표시 이름)").fill("QA");
  const bar = page.getByRole("complementary", { name: "이용료 기한 알림" });
  await expect(bar).toBeVisible();
  const ledgerRefreshed = page.waitForResponse(response => response.request().method() === "GET"
    && response.url().includes("/billing/statement/"));
  await page.getByRole("button", { name: "입금 확인 요청하기" }).click();
  await expect.poll(() => apiState.receivedKind()).toBe("CASH");
  expect((await ledgerRefreshed).ok()).toBe(true);
  await expect(bar).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("입금 확인 요청이 접수되었습니다", { exact: true })).toBeVisible();
  await page.getByText("지난 구독료 증빙 조회").click();
  await expect(page.getByText(/현금영수증 · 발급 대기/)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

const cardCallbackPath = "/workspace/billing/card/callback";
const desktopBilling = "/workspace/settings/billing";
const mobileSettings = "/workspace/mobile/settings";
const mobileBilling = "/workspace/mobile/billing";

async function installCardApi(page: Page) {
  const state = {
    available: true, enrolled: false, saved: false, sdk: 0, deletes: 0,
    subscriptionStatus: "active", cancelAtEnd: false,
    conflict: false, decline: false, cancel: false, calls: [] as unknown[], callbacks: [] as unknown[],
  };
  const card = { id: 84, is_active: true, card_company: "테스트카드", card_number_masked: "****-****-****-1234" };
  await page.route("**/api/v1/core/subscription/", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    return route.fulfill({ json: {
      subscription_status: state.subscriptionStatus, subscription_status_display: "활성",
      is_subscription_active: state.subscriptionStatus !== "expired", cancel_at_period_end: state.cancelAtEnd,
      next_billing_at: "2028-02-29",
      plan_display: "전체 기능", tenant_name: "테스트 학원", tenant_code: "hakwonplus",
      monthly_total_amount: 198_000, monthly_price: 180_000, subscription_started_at: "2028-02-01",
      subscription_expires_at: "2028-02-29", card_registration_available: state.available,
      auto_billing_enrolled: state.enrolled, has_saved_card: state.saved,
      billing_mode: state.enrolled ? "AUTO_CARD" : "INVOICE_REQUEST",
    } });
  });
  await page.route(/\/api\/v1\/billing\/cards?\//, route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/cards/84/") && request.method() === "DELETE") {
      state.saved = false;
      state.enrolled = false;
      state.deletes++;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/cards/")) return route.fulfill({ json: state.saved ? [card] : [] });
    if (path.endsWith("/prepare/")) {
      state.calls.push(request.postDataJSON());
      if (state.conflict) return route.fulfill({ status: 409, json: { detail: "quote_changed" } });
      const base = BASE + cardCallbackPath + "?state=qa-state&status=";
      return route.fulfill({ json: {
        clientKey: "qa-client", customerKey: "qa-customer", successUrl: base + "success", failUrl: base + "fail",
      } });
    }
    if (path.endsWith("/callback/")) {
      state.callbacks.push(request.postDataJSON());
      if (state.decline) return route.fulfill({ status: 409, json: { detail: "already_used" } });
      state.enrolled = true;
      state.saved = true;
      return route.fulfill({ json: card });
    }
    return route.abort();
  });
  await page.route("https://js.tosspayments.com/v2/standard", route => {
    state.sdk++;
    return route.fulfill({ contentType: "application/javascript", body: `
      window.TossPayments = client => ({
        payment: ({customerKey}) => ({
          requestBillingAuth: ({method, windowTarget, successUrl, failUrl}) => {
            if (method !== "CARD" || windowTarget !== "self" || client !== "qa-client") throw new Error("Unexpected SDK request");
            const url = new URL(${state.cancel ? "failUrl" : "successUrl"});
            if (url.searchParams.get("status") === "fail") {
              url.searchParams.set("code", "PAY_PROCESS_CANCELED");
            } else {
              url.searchParams.set("customerKey", customerKey);
              url.searchParams.set("authKey", "qa-auth");
            }
            location.assign(url.toString());
          }
        })
      });
    ` });
  });
  return state;
}

for (const [width, path] of [[1100, desktopBilling], [1366, desktopBilling], [390, mobileSettings], [390, mobileBilling]] as const) {
  test(`원장 자동결제 동의부터 인증 복귀·재조회·삭제까지 ${width}px ${path}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installApi(page);
    const state = await installCardApi(page);
    await gotoAndSettle(page, BASE + path);
    const section = page.getByRole("region", { name: "카드 자동결제" });
    const register = section.getByRole("button", { name: "카드 등록", exact: true });
    await expect(section.getByText("2028-03-01부터 매월 198,000원")).toBeVisible();
    await expect(section.getByText(/등록 시에는 결제되지 않습니다. 미납액이 있다면/)).toBeVisible();
    await expect(section.getByText("등록한 카드를 삭제하면 자동결제가 중단됩니다.")).toBeVisible();
    await expect(page.getByText(/^다음 결제( 예정일)?$/)).toHaveCount(0);
    await expect(register).toBeDisabled();
    expect(state.calls).toHaveLength(0);
    expect(state.sdk).toBe(0);
    await section.getByRole("checkbox").check();
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: test.info().outputPath(`card-${width}.png`), animations: "disabled" });
    expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await register.click();
    await expect(page.getByText(/카드 등록을 마쳤습니다/)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    expect(state.calls).toEqual([{ consent: true, monthly_total_amount: 198_000, next_period_start: "2028-03-01" }]);
    expect(state.callbacks).toEqual([{ customerKey: "qa-customer", authKey: "qa-auth", state: "qa-state" }]);
    await expect(page).toHaveURL(BASE + path);
    await expect(section.getByText("카드 자동결제 이용 중")).toBeVisible();
    state.available = false;
    await page.reload();
    await expect(section.getByText("****-****-****-1234")).toBeVisible();
    await expect(section.getByText("다음 자동결제 2028-03-01 · 198,000원")).toBeVisible();
    await expect(page.getByText(/^다음 결제( 예정일)?$/)).toHaveCount(0);
    expect(state.callbacks).toHaveLength(1);
    await section.getByRole("button", { name: "카드 삭제" }).click();
    await expect(page.getByText(/계좌이체로 변경됩니다. 카드를 삭제/)).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "카드 삭제", exact: true }).click();
    await expect(section).toHaveCount(0);
    expect(state.deletes).toBe(1);
    await page.reload();
    await expect(page.getByRole("button", { name: /계좌이체 및 증빙/ })).toBeVisible();
    await expect(section).toHaveCount(0);
  });
}

test("모바일은 카드 미개통 시 계좌이체를 안내하고 이전 카드는 삭제만 제공한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const local = await installApi(page);
  await gotoAndSettle(page, BASE + mobileSettings);
  await page.getByRole("button", { name: "계좌이체 및 증빙 관리" }).click();
  await expect(page.getByRole("heading", { name: "계좌이체로 이용료 납부" })).toBeVisible();
  expect(local.cardEndpointRequests()).toBe(0);
  const state = await installCardApi(page);
  state.available = false;
  state.saved = true;
  await gotoAndSettle(page, BASE + mobileBilling);
  await expect(page.getByRole("button", { name: "카드 삭제" })).toBeVisible();
  await expect(page.getByRole("button", { name: "카드 등록" })).toHaveCount(0);
  expect(state.sdk).toBe(0);
});

test("자동결제는 변경된 청구 조건에 재동의하고 취소·인증 만료 뒤 새 요청만 처리한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installApi(page);
  const state = await installCardApi(page);
  state.conflict = true;
  await gotoAndSettle(page, BASE + mobileBilling);
  const register = page.getByRole("button", { name: "카드 등록", exact: true });
  const consent = page.getByRole("checkbox", { name: /자동결제/ });
  await consent.check();
  await register.click();
  await expect(page.getByText(/구독 조건이 변경되었거나/)).toBeVisible();
  await expect(consent).not.toBeChecked();
  expect(state.sdk).toBe(0);
  state.conflict = false;
  state.cancel = true;
  await consent.check();
  await register.click();
  await expect(page.getByText("카드 등록이 취소되었습니다.")).toBeVisible();
  expect(state.callbacks).toHaveLength(0);
  await page.getByRole("button", { name: "결제 설정으로 돌아가기" }).click();
  await expect(page).toHaveURL(BASE + mobileBilling);
  state.cancel = false;
  state.decline = true;
  await consent.check();
  await register.click();
  await expect(page.getByText(/인증이 만료되었거나/)).toBeVisible();
  await expect(page).toHaveURL(BASE + cardCallbackPath);
  await page.reload();
  await expect(page.getByText(/이미 사용한 주소/)).toBeVisible();
  expect(state.callbacks).toHaveLength(1);
  await page.getByRole("button", { name: "결제 설정으로 돌아가기" }).click();
  state.decline = false;
  await consent.check();
  await register.click();
  await expect(page.getByText(/카드 등록을 마쳤습니다/)).toBeVisible();
  expect(state.callbacks).toHaveLength(2);
});

test("원장 외 계정은 카드 준비·인증 콜백을 요청하지 않는다", async ({ page }) => {
  await installApi(page, "admin");
  const state = await installCardApi(page);
  await gotoAndSettle(page, BASE + desktopBilling);
  await expect(page.getByText("결제 정보 관리는 원장 계정 전용입니다.")).toBeVisible();
  await expect(page.getByRole("region", { name: "카드 자동결제" })).toHaveCount(0);
  await gotoAndSettle(page, BASE + cardCallbackPath + "?status=success&authKey=qa&customerKey=qa&state=qa");
  await expect(page.getByText("원장 계정에서만 카드를 등록할 수 있습니다.")).toBeVisible();
  expect(new URL(page.url()).search).toBe("");
  expect(state.callbacks).toHaveLength(0);
  expect(state.calls).toHaveLength(0);
});

test("해지 예약·유예·만료에는 등록 카드를 관리하되 자동결제 예고를 하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installApi(page);
  const state = await installCardApi(page);
  state.enrolled = true;
  state.saved = true;
  state.available = false;
  for (const status of ["active", "grace", "expired"]) {
    state.subscriptionStatus = status;
    state.cancelAtEnd = status === "active";
    await gotoAndSettle(page, BASE + mobileBilling);
    await expect(page.getByRole("button", { name: "카드 삭제" })).toBeVisible();
    await expect(page.getByText("다음 자동결제 일정이 없습니다.", { exact: false })).toBeVisible();
    await expect(page.getByText(/다음 자동결제 2028|다음 결제|카드 자동결제 이용 중/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "카드 등록" })).toHaveCount(0);
  }
  expect(state.calls).toHaveLength(0);
  expect(state.sdk).toBe(0);
});
