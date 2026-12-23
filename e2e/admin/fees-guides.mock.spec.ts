import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
test.use({ serviceWorkers: "block", timezoneId: "Asia/Seoul" });
test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(BASE), "Local synthetic API only");

async function setup(page: Page, role: "owner" | "student" | "parent") {
  await installTenantOneInitScript(page);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const jwt = `${encode({ alg: "none" })}.${encode({ exp: 2_000_000_000, tenant_code: "hakwonplus", user_id: 12 })}.sig`;
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => { throw new Error("clipboard unavailable"); } },
    });
  }, jwt);

  const state = {
    paid: false, noted: false, conflict: false, calls: [] as { items: { id: number }[] }[],
    account: { version: "v1", bank: "합성은행", holder: "검증 학원", number: "000-000-000" },
    bookNote: "긴 교재 안내 ".repeat(20), receipt: "영수증-004", headers: [] as (string | undefined)[],
  };
  const time = "2026-10-03T09:00:00+09:00";
  const invoice = () => ({
    id: 701, invoice_number: "QA-701", student: 71, student_name: "검증 학생",
    billing_year: 2026, billing_month: 9, total_amount: 100000, due_date: "2026-09-30",
    paid_amount: state.paid ? 100000 : 40000, outstanding_amount: state.paid ? 0 : 60000,
    status: state.paid ? "PAID" : "PARTIAL", status_display: state.paid ? "완납" : "부분납",
    created_at: time, has_textbooks: true, version: state.noted ? "v2" : "v1", can_remind: !state.paid,
    active_reminder_at: !state.paid && state.noted ? time : null, reminder_count: Number(state.noted),
    reminder_history: state.noted ? [{ at: time, amount: 60000, requested_by_id: 12, requested_by_name: "검증 사용자" }] : [], memo: "",
    items: [
      { id: 8, description: "수강료", amount: 80000 },
      { id: 9, description: "수학 교재", amount: 20000, is_textbook: true, textbook_note: state.bookNote },
    ],
    payments: [{ id: 5, invoice_number: "QA-701", payment_method_display: "현금", amount: 40000,
      paid_at: time, public_receipt: state.receipt }],
    deposit_account: state.paid ? null : state.account,
  });
  const rows = () => [
    { ...invoice(), id: 702, invoice_number: "QA-702", created_at: "2026-10-01T09:00:00+09:00",
      billing_month: 10, can_remind: false, outstanding_amount: 0, status: "PAID", status_display: "완납",
      has_textbooks: false, active_reminder_at: null, reminder_count: 0 },
    invoice(),
  ];
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "검증 학원", is_active: true,
      isPlatformAdmin: false, feature_flags: { fee_management: true }, ui_config: {} });
    if (path === "/core/me/") return json({ id: 12, username: "fee-guide", name: "검증 사용자", tenantRole: role,
      is_staff: role === "owner", linkedStudents: role === "parent" ? [{ id: 71, name: "검증 학생" }] : [],
      must_change_password: false, first_login_guide_required: false, is_superuser: false });
    if (path === "/core/subscription/") return json({ plan: "all", subscription_status: "active", is_subscription_active: true, days_remaining: 30 });
    if (path === "/staffs/me/") return json({ id: 12, can_manage_staff: true });
    if (path === "/fees/deposit-account/") {
      if (req.method() === "PUT") {
        const data = req.postDataJSON();
        expect(data.expected_version).toBe(state.account.version);
        state.account = { ...data, version: "v2" };
      }
      return json(state.account);
    }
    if (path === "/fees/invoices/reminders/") {
      state.calls.push(req.postDataJSON());
      if (state.conflict) return json({ detail: "잔액 변경" }, 409);
      state.noted = true;
      return json({ count: 1, replayed: false });
    }
    if (path === "/fees/invoices/701/guide/") {
      const data = req.postDataJSON();
      state.bookNote = data.items[0].textbook_note;
      state.receipt = data.payments[0].public_receipt;
      return json(invoice());
    }
    if (path === "/fees/invoices/") return json({ count: 2, next: null, results: rows() });
    if (path.startsWith("/student/fees/")) state.headers.push(req.headers()["x-student-id"]);
    if (path === "/student/fees/invoices/") return json(rows());
    if (path === "/student/fees/payments/") return json(invoice().payments);
    if (path.endsWith("/fees/invoices/701/")) return json(invoice());
    return json({ count: 0, next: null, results: [] });
  });
  return state;
}

for (const width of [1366, 1100, 390]) {
  test(`${width}px 수납 관리자 계좌·교재 안내 저장과 선택 미납자 재안내 경합`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await setup(page, "owner");
    await gotoAndSettle(page, `${BASE}/workspace/fees/invoices`);
    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "입금 계좌" }).click();
    await dialog.getByLabel("예금주").fill("새 검증 학원");
    await dialog.getByRole("button", { name: "계좌 설정 저장" }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.account.holder).toBe("새 검증 학원");
    await page.getByRole("button", { name: "QA-701" }).click();
    await dialog.getByText("교재 안내 · 납부 증빙 · 내부 메모").click();
    await dialog.getByLabel("수학 교재 · 교재 안내").fill("다음 수업에 지참");
    await dialog.getByLabel(/공개 증빙 번호/).fill("증빙-5");
    await dialog.getByRole("button", { name: "안내와 메모 저장" }).click();
    await expect.poll(() => state.bookNote).toBe("다음 수업에 지참");
    expect(state.receipt).toBe("증빙-5");
    await page.reload();
    const open = async () => {
      await page.getByRole("button", { name: "미납 재안내" }).click();
      await expect(dialog.getByText(/QA-702/)).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: /선택 0건/ })).toBeDisabled();
      await dialog.getByRole("checkbox", { name: /QA-701/ }).check();
      await dialog.getByRole("button", { name: /선택 1건/ }).click();
    };
    state.conflict = true;
    await open();
    await expect(dialog.getByRole("alert")).toContainText("다시 선택");
    await dialog.getByRole("button", { name: "목록 갱신" }).click();
    state.conflict = false;
    await open();
    await expect(dialog).toHaveCount(0);
    expect(state.calls.map((call) => call.items.map((item) => item.id))).toEqual([[701], [701]]);
    await page.reload();
    await page.getByRole("button", { name: "QA-701" }).click();
    await dialog.getByText("미납 앱 안내 이력 · 1회").click();
    await expect(dialog.getByText(/표시 중/)).toBeVisible();
    await expect(dialog.getByText(/요청자 검증 사용자/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}

for (const role of ["student", "parent"] as const) {
  test(`390px ${role} 혼합 교재비와 최신 잔액, 복사 거절·완납 후 회복`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = await setup(page, role);
    state.noted = true;
    await gotoAndSettle(page, `${BASE}/student/fees`);
    await expect(page.getByText(/미납 확인 요청/)).toBeVisible();
    await page.getByRole("button", { name: "최신 청구서 교재비 안내" }).click();
    await expect(page.getByText("수학 교재", { exact: true })).toBeVisible();
    await expect(page.getByText("전체 미납액 60,000원", { exact: true })).toBeVisible();
    await expect(page.getByText(/교재별로 납부액을 나누지/)).toBeVisible();
    await expect(page.getByText(/증빙 번호 영수증-004/)).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "계좌번호 복사" }).click();
    await expect(page.getByText(/복사가 허용되지/)).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (value: string) => { sessionStorage.setItem("qa-only-copied", value); } },
      });
    });
    await page.getByRole("button", { name: "전체 미납액 복사" }).click();
    await expect(page.getByText(/숫자로 복사/)).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("qa-only-copied"))).toBe("60000");
    state.paid = true;
    await page.getByRole("button", { name: "전체 미납액 복사" }).click();
    await expect(page.getByText(/복사하지 않았어요/)).toBeVisible();
    await expect(page.getByRole("button", { name: "계좌번호 복사" })).toHaveCount(0);
    await page.getByRole("button", { name: "청구서 목록으로" }).click();
    await expect(page.getByText(/미납 확인 요청/)).toHaveCount(0);
    if (role === "parent") expect(new Set(state.headers)).toEqual(new Set(["71"]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  });
}
