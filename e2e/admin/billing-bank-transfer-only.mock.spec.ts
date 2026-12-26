import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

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
    await expect(panel.getByText("이미 이체했다면 다시 입금하지 마세요.")).toBeVisible();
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

  await gotoAndSettle(page, `${BASE}/workspace/settings/billing`);

  await expect(
    page.getByRole("heading", { name: "계좌이체로 이용료 납부", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("테스트은행", { exact: true })).toBeVisible();
  await expect(page.getByText("0000-00-0000000", { exact: true })).toBeVisible();
  await expect(page.getByText("테스트예금주", { exact: true })).toBeVisible();
  await expect(page.getByText("전자세금계산서가 필요해요")).toBeVisible();
  await expect(page.getByLabel("구독료 결제 증빙")).toHaveCount(0);
  apiState.enablePopbill();
  await page.reload();
  const receiptKind = page.getByLabel("구독료 결제 증빙");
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
  await page.getByRole("button", { name: "입금 확인 요청하기" }).click();
  await expect.poll(() => apiState.receivedKind()).toBe("CASH");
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
