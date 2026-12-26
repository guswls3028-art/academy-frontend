import type { Page, Route } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function createE2eJwt(): string {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 })).toString("base64url");
  return `e30.${payload}.e2e`;
}

async function stubDashboard(page: Page, superuser = false) {
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "mock-platform-refresh");
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, createE2eJwt());

  await page.route("**/api/v1/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "{}",
  }));
  await page.route("**/api/v1/core/program/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      tenantCode: "hakwonplus",
      display_name: "학원플러스",
      ui_config: { primary_color: "#2563eb" },
      feature_flags: {},
      is_active: true,
      isPlatformAdmin: true,
    }),
  }));
  await page.route("**/api/v1/core/me/", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      id: 1,
      username: "platform-owner",
      name: "Platform Owner",
      is_staff: true,
      is_superuser: superuser,
      tenantRole: "owner",
      must_change_password: false,
      first_login_guide_required: false,
    }),
  }));
  await page.route("**/api/v1/core/dev/dashboard/", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      latest_check: {
        created_at: new Date().toISOString(), result: "success", triggered_rule_count: 2,
        summary: "운영 점검 완료 · 메시지 전달 1건 · 24시간 이상 대기 2건",
      },
      tenants: {
        total: 42,
        active: 38,
        inactive: 4,
        new_7d: 3,
        signup_series_30d: [
          { date: new Date().toISOString().slice(0, 10), count: 2 },
        ],
      },
      billing: {
        mrr: 12800000,
        mrr_supply_amount: 12800000,
        expiring_7d: 4,
        overdue_invoices: 2,
        paid_30d: 15400000,
      },
      inbox: { total: 17, unanswered: 5 },
      users: { total: 4218, signups_7d: 86 },
      audit: {
        failed_24h: 1,
        recent: [
          {
            id: 901,
            created_at: new Date(Date.now() - 7 * 60000).toISOString(),
            actor: "platform-owner",
            action: "tenant.subscription.extend",
            summary: "godmin 구독을 365일 연장",
            result: "success",
            tenant_code: "godmin",
            tenant_name: "신과함께",
          },
          {
            id: 902,
            created_at: new Date(Date.now() - 24 * 60000).toISOString(),
            actor: "system",
            action: "cron.cleanup",
            summary: "잔재 정리 작업 실패",
            result: "failed",
            tenant_code: null,
            tenant_name: null,
          },
        ],
      },
      maintenance: { enabled_for_all: false, enabled_count: 1, total: 42 },
    }),
  }));
}

test.use({ serviceWorkers: "block" });
test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

test.describe("개발자 콘솔 엔터프라이즈 운영 셸", () => {
  test("슈퍼유저는 운영 대시보드에서 학원별 입금 상태와 다음 청구 내역을 확인한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await stubDashboard(page, true);
    const rows = Array.from({ length: 6 }, (_, index) => ({
      tenant_name: index === 0 ? "긴 이름을 가진 테스트 수학전문학원 본원" : `테스트 학원 ${index + 1}`,
      period_start: "2026-09-01", period_end: "2026-09-30", due_date: "2026-09-15",
      total_amount: 198_000, state: index === 0 ? "SUBMITTED" : "UNPAID",
    }));
    await page.route("**/api/v1/billing/admin/payment-notices/**", route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      const url = new URL(route.request().url());
      const second = url.searchParams.get("page") === "2";
      url.searchParams.set("page", "2");
      return route.fulfill({ json: {
        count: rows.length, next: second ? null : url.href,
        results: second ? rows.slice(5) : rows.slice(0, 5),
      } });
    });
    await gotoAndSettle(page, `${BASE}/dev/dashboard`);
    const panel = page.getByRole("region", { name: "이용료 입금 내역" });
    const toggle = panel.getByRole("button", { name: "이용료 입금 내역 펼치기" });
    await expect(toggle).toContainText("입금 확인 대기");
    await toggle.click();
    const items = panel.getByRole("listitem");
    await expect(items).toHaveCount(5);
    await expect(items.first()).toContainText(rows[0].tenant_name);
    await expect(items.first()).toContainText("입금 확인 대기");
    await expect(items.nth(1)).toContainText("입금 미확인");
    await expect(panel.getByRole("link", { name: "결제 관리" })).toHaveAttribute("href", "/dev/billing");
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(panel).toBeVisible();
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await test.info().attach(`dev-payment-notices-${width}`, {
        body: await panel.screenshot({ animations: "disabled" }), contentType: "image/png",
      });
    }
    await panel.getByRole("button", { name: "다음", exact: true }).click();
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText(rows[5].tenant_name);
    await panel.getByRole("button", { name: "이전", exact: true }).click();
    await expect(items).toHaveCount(5);
  });

  test("데스크톱에서 운영 상태와 우선 조치를 한 화면에 제공한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await stubDashboard(page);
    const noticeRequests: string[] = [];
    page.on("request", request => {
      if (request.url().includes("/payment-notices/")) noticeRequests.push(request.url());
    });
    await gotoAndSettle(page, `${BASE}/dev/dashboard`);

    await expect(page.getByRole("heading", { name: "운영 대시보드", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "운영 환경 상태" })).toContainText("LOCAL PREVIEW");
    await expect(page.getByRole("heading", { name: "우선 확인 항목" })).toBeVisible();
    await expect(page.getByText("4개 항목을 우선 확인하세요")).toBeVisible();
    await expect(page.getByRole("link", { name: /감지된 항목 2종/ })).toHaveAttribute("href", "/dev/automation?view=checks");
    await expect(page.getByText("연체 인보이스", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("미처리 문의", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "최근 활동" })).toBeVisible();

    await expect(page.getByRole("link", { name: /연체 인보이스/ })).toHaveCount(0);
    await expect(page.getByText(/슈퍼유저 전용/).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "이용료 입금 내역" })).toHaveCount(0);
    expect(noticeRequests).toEqual([]);

    const widths = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);

    const screenshot = testInfo.outputPath("developer-console-enterprise-desktop.png");
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("developer-console-enterprise-desktop", { path: screenshot, contentType: "image/png" });
  });

  test("390px에서 핵심 탭과 전체 메뉴를 분리하고 가로 넘침이 없다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubDashboard(page);
    await gotoAndSettle(page, `${BASE}/dev/dashboard`);

    const bottomNav = page.getByRole("navigation", { name: "핵심 개발자 메뉴" });
    await expect(bottomNav.getByText("대시보드", { exact: true })).toBeVisible();
    await expect(bottomNav.getByText("테넌트", { exact: true })).toBeVisible();
    await expect(bottomNav.getByText("문의함", { exact: true })).toBeVisible();
    await expect(bottomNav.getByText("전체", { exact: true })).toBeVisible();
    await bottomNav.getByRole("button", { name: "전체 메뉴" }).click();

    const fullNav = page.getByRole("navigation", { name: "전체 개발자 메뉴" });
    await expect(fullNav.getByText("결제", { exact: true })).toBeVisible();
    await expect(fullNav.getByText("기능 사용 신호", { exact: true })).toBeVisible();
    await expect(fullNav.getByText("자동화", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "전체 메뉴 닫기" }).click();
    const widths = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);

    const screenshot = testInfo.outputPath("developer-console-enterprise-mobile-390.png");
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("developer-console-enterprise-mobile-390", { path: screenshot, contentType: "image/png" });
  });

  test("운영 목록 조회 실패를 빈 상태로 오인하지 않고 쓰기 기능을 잠근다", async ({ page }) => {
    await stubDashboard(page, true);
    const unavailable = (route: Route) => route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "temporary_failure" }),
    });
    await page.route("**/api/v1/billing/admin/tenants/", unavailable);
    await page.route("**/api/v1/billing/admin/dashboard/", unavailable);
    await page.route("**/api/v1/billing/admin/invoices/**", unavailable);
    await page.route("**/api/v1/core/dev/audit/**", unavailable);
    await page.route("**/api/v1/core/dev/cron/", unavailable);

    await gotoAndSettle(page, `${BASE}/dev/billing`);
    await expect(page.getByRole("alert").filter({ hasText: "기간 연장 기능을 잠갔습니다" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "연장", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "인보이스", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "입금 확인 기능을 잠갔습니다" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "입금 확인", exact: true })).toHaveCount(0);

    await gotoAndSettle(page, `${BASE}/dev/automation`);
    await expect(page.getByRole("alert").filter({ hasText: "기록이 없는 것으로 간주하지 않습니다" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "크론", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "실행 기능을 잠갔습니다" })).toBeVisible({ timeout: 15_000 });
  });
});

test("운영 요약에서 실제 실패 목록과 청구 대상 필터로 이동한다", async ({ page }) => {
  await stubDashboard(page, true);
  const queries: URL[] = [];
  await page.route("**/api/v1/core/dev/audit/**", route => {
    queries.push(new URL(route.request().url()));
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  await page.route("**/api/v1/billing/admin/**", route => {
    const url = new URL(route.request().url());
    queries.push(url);
    if (url.pathname.endsWith("/tenants/")) return route.fulfill({ json: [] });
    if (url.pathname.endsWith("/dashboard/")) return route.fulfill({ json: {
      mrr: 0, total_tenants: 1, expiring_soon: 0, overdue_invoices: 0,
    } });
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  await gotoAndSettle(page, `${BASE}/dev/dashboard`);
  await page.getByRole("link", { name: /실패 작업/ }).click();
  await expect(page.getByRole("heading", { name: /실패 기록/ })).toBeVisible();
  await expect.poll(() => queries.find(q => q.searchParams.get("result") === "failed")?.searchParams.get("since")).toBeTruthy();
  await page.goBack();
  await page.getByRole("link", { name: /연체 인보이스/ }).click();
  await expect(page.getByLabel("인보이스 상태")).toHaveValue("ATTENTION");
  await expect.poll(() => queries.some(q => q.searchParams.get("status") === "ATTENTION")).toBe(true);
  await page.goBack();
  await page.getByRole("link", { name: /구독 만료 예정/ }).click();
  await expect.poll(() => queries.some(q => q.searchParams.get("expiring") === "7")).toBe(true);
});

for (const width of [390, 1100, 1366]) {
  test(`초안 분리와 재시도, 저장 후 재조회, 운영 현황 복구 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await stubDashboard(page);
    let broken = true;
    let memo = "";
    let status = "open";
    const ordering: string[] = [];
    const changes: Record<string, string>[] = [];
    const replies: { content: string; idempotency_key: string }[] = [];
    await page.route("**/api/v1/core/dev/dashboard/", route => broken
      ? route.fulfill({ status: 403, json: { detail: "denied" } }) : route.fallback());
    await page.route("**/api/v1/community/platform/inbox/**", route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      if (pathname.endsWith("/incidents/1/") && request.method() === "PATCH") {
        changes.push(request.postDataJSON());
        if (changes.length === 1) {
          memo = "다른 탭에서 남긴 메모";
          return route.fulfill({ status: 409, json: { detail: "conflict" } });
        }
        memo = request.postDataJSON().admin_memo;
        status = request.postDataJSON().status;
        return route.fulfill({ json: { status, admin_memo: memo } });
      }
      if (pathname.endsWith("/1/replies/") && request.method() === "POST") {
        replies.push(request.postDataJSON());
        return replies.length === 1 ? route.fulfill({ status: 409, json: { detail: "retry" } })
          : route.fulfill({ status: 201, json: { id: 13 } });
      }
      ordering.push(searchParams.get("ordering") ?? "latest");
      const common = {
        id: 1, source_label: "신고", created_at: "2026-01-01T01:01:00Z", inquiry_type: "bug",
        content: "과제 화면", status: "open", context: {}, attachments: [], replies: [],
      };
      const items = [
        { ...common, source: "support", subject: "과제 복구", status: replies.length >= 2 ? "resolved" : "open" },
        { ...common, source: "incident", subject: "과제 입력", admin_memo: memo, status },
      ];
      const results = items.filter(item => item.status === searchParams.get("status"));
      return route.fulfill({ json: { results, page: 1, count: results.length, summary: { open: items.filter(item => item.status === "open").length } } });
    });
    await gotoAndSettle(page, `${BASE}/dev/inbox`);
    const support = page.getByTestId("inbox-item-support-1");
    const incident = page.getByTestId("inbox-item-incident-1");
    const detail = page.getByTestId("inbox-detail");
    const close = () => detail.getByRole("button", { name: "상세 닫기" }).click();
    await expect(support).toBeInViewport();
    const unavailable = width === 390
      ? page.getByRole("link", { name: /운영 현황 확인 실패/ })
      : page.getByRole("alert").filter({ hasText: "운영 현황을 확인하지 못했습니다." });
    await expect(unavailable).toBeVisible({ timeout: 15_000 });
    broken = false;
    await page.getByRole("button", { name: "새로고침" }).click();
    await expect(unavailable).toHaveCount(0);
    await expect(page.getByRole("link", { name: width === 390 ? /실패 24시간/ : /실패 작업/ })).toBeVisible();
    await page.getByLabel("문의 정렬").selectOption("oldest");
    await expect.poll(() => ordering.at(-1)).toBe("oldest");
    await support.click();
    await detail.getByRole("textbox").fill("확인했습니다.");
    await close();
    await incident.click();
    await expect(detail.getByRole("textbox")).toHaveValue("");
    await detail.getByRole("textbox").fill("재현 후 확인");
    await close();
    await support.click();
    await expect(detail.getByRole("textbox")).toHaveValue("확인했습니다.");
    const send = detail.getByRole("button", { name: "답변 등록" });
    await send.click();
    await expect.poll(() => replies.length).toBe(1);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(support).toHaveCount(0);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toEqual(replies[1]);
    await incident.click();
    await expect(detail.getByRole("textbox")).toHaveValue("재현 후 확인");
    const resolve = detail.getByRole("button", { name: "처리 완료" });
    await resolve.click();
    await expect(detail.getByRole("alert")).toContainText("다른 탭에서 남긴 메모");
    await expect(detail.getByRole("textbox")).toHaveValue("재현 후 확인");
    await expect(resolve).toBeDisabled();
    await detail.getByRole("button", { name: "내 초안으로 계속 편집" }).click();
    await detail.getByRole("textbox").fill("가".repeat(2001));
    await expect(detail.getByRole("alert")).toContainText("1자를 줄여");
    await expect(resolve).toBeDisabled();
    await detail.getByRole("textbox").fill("가".repeat(1999) + "🌿");
    await expect(resolve).toBeEnabled();
    await detail.getByRole("textbox").fill("재현 후 확인");
    await resolve.click();
    await expect(page.getByText("처리할 문의가 없습니다")).toBeVisible();
    expect(changes).toEqual(["", "다른 탭에서 남긴 메모"].map(expected_admin_memo => ({
      expected_status: "open", expected_admin_memo, status: "resolved", admin_memo: "재현 후 확인",
    })));
    await page.reload();
    await page.getByLabel("처리 상태").selectOption("resolved");
    await incident.click();
    await expect(detail.getByRole("textbox")).toHaveValue("재현 후 확인");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("소유자는 통합 검색으로 허용된 메뉴만 열고 입금 신고만 조회한다", async ({ page }) => {
  await stubDashboard(page);
  const paths = new Set<string>();
  await page.route("**/api/v1/billing/admin/**", route => {
    paths.add(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { results: [], count: 0 } });
  });
  await gotoAndSettle(page, `${BASE}/dev/dashboard`);
  await page.getByTitle("글로벌 검색 (Cmd/Ctrl+K)").click();
  await expect(page.getByText("바로 이동 · ↑↓ 선택 후 Enter")).toBeVisible();
  await expect(page.locator("#dev-results")).not.toContainText("AI 작업 상황판");
  await page.locator("#dev-results").getByText("결제", { exact: true }).click();
  await expect(page.getByText("구독과 인보이스 상세는", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "테넌트 구독" })).toHaveCount(0);
  await expect.poll(() => paths.size).toBe(1);
  expect([...paths][0]).toMatch(/bank-transfer/);
});

test("브라우저가 알림 준비를 차단해도 문의함을 쓰고 권한 요청 없이 복구한다", async ({ page }) => {
  await stubDashboard(page);
  await page.route("**/api/v1/community/platform/inbox/**", route => route.fulfill({
    json: { results: [], count: 0, page: 1, page_size: 30, summary: { open: 0 } },
  }));
  await page.addInitScript(() => {
    const blocked = new Promise<never>(() => {});
    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "default" } });
    Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
    Object.defineProperty(navigator.serviceWorker, "ready", {
      configurable: true,
      get: () => document.documentElement.hasAttribute("data-qa-ready")
        ? Promise.resolve({ pushManager: { getSubscription: async () => null } }) : blocked,
    });
  });
  await gotoAndSettle(page, `${BASE}/dev/inbox`);
  await expect(page.getByText("처리할 문의가 없습니다")).toBeVisible();
  const guide = page.getByRole("button", { name: "알림 설정 안내" });
  await expect(guide).toBeVisible({ timeout: 12_000 });
  await guide.click();
  await expect(page.getByText(/사이트 데이터 차단/)).toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute("data-qa-ready", ""));
  await page.getByRole("button", { name: "알림 상태 다시 확인" }).click();
  await expect(page.getByRole("button", { name: "알림 켜기" })).toBeVisible();
});
