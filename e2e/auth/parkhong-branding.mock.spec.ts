import { expect, test } from "../fixtures/strictTest";
import { installBuiltAssetAccess } from "../helpers/builtAssetAccess";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const name = "박홍단과학원";

for (const width of [1366, 390]) {
  test(`박홍단과학원 로그인 오류 복구와 학생 상단 브랜드를 유지한다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    const tenants: string[] = [];
    const logins: string[] = [];
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    const access = `e30.${payload}.e2e`;
    await installBuiltAssetAccess(page, BASE, { token: access, tenant: "parkhong", role: "student" });
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/v1/core/program/") {
        tenants.push(request.headers()["x-tenant-code"]);
        return route.fulfill({ json: {
          tenantCode: "parkhong", display_name: name, ui_config: {}, feature_flags: {}, is_active: true,
        } });
      }
      if (path === "/api/v1/token/") {
        logins.push(request.postDataJSON().tenant_code);
        if (logins.length === 1) return route.fulfill({ status: 401, json: { detail: "Invalid credentials" } });
        return route.fulfill({ json: { access, refresh: "mock-refresh" } });
      }
      if (path === "/api/v1/core/me/") {
        return route.fulfill({ json: {
          id: 901, username: "synthetic-student", name: "확인 학생", tenantRole: "student",
          is_staff: false, is_superuser: false, must_change_password: false, first_login_guide_required: false,
        } });
      }
      return route.fulfill({ json: { has_published: false, count: 0, results: [] } });
    });
    let landscapeLoaded = false;
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === "/tenants/parkhong/spring-morning.webp") {
        landscapeLoaded = response.ok();
      }
    });
    await page.goto(`${BASE}/login/parkhong`, { waitUntil: "commit" });
    const username = page.getByTestId("login-username");
    const password = page.getByTestId("login-password");
    const submit = page.getByTestId("login-submit");
    const logo = page.locator('[data-auth-part="brand-artwork"] img');
    await expect(username).toBeFocused({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.locator('[data-app="auth"]')).toHaveCSS("background-color", "rgb(246, 239, 223)");
    await expect.poll(() => landscapeLoaded).toBe(true);
    await expect(page.locator('[data-auth-part="brand-subtitle"]')).toHaveText("PARKHONG ACADEMY");
    await expect(logo).toHaveAttribute("src", "/tenants/parkhong/logo.png");
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(submit).toBeInViewport();
    const card = (await page.locator('[data-auth-part="card"]').boundingBox())!;
    if (width === 1366) expect(card.x).toBeGreaterThan(width / 2);
    else expect(card.y).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath(`parkhong-login-${width}.png`), fullPage: true });

    await username.fill("synthetic-student");
    await password.fill("synthetic-input");
    await page.getByRole("button", { name: "비밀번호 보기" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "비밀번호 숨기기" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("synthetic-input");
    const buttonTop = (await submit.boundingBox())!.y;
    await password.press("Enter");
    await expect(page.getByRole("alert")).toHaveText("아이디 또는 비밀번호가 올바르지 않습니다.");
    await expect(password).toBeFocused();
    expect((await submit.boundingBox())!.y).toBeCloseTo(buttonTop, 0);
    await password.fill("synthetic-corrected");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await submit.click();
    await expect(page).toHaveURL(/\/student(?:\/|$)/);
    expect(logins).toEqual(["parkhong", "parkhong"]);
    const home = page.getByTestId("stu-topbar-brand-home");
    await expect(home).toHaveAccessibleName(`${name} 홈`);
    await expect(home.locator("img")).toHaveAttribute("src", "/tenants/parkhong/icon.png");
    await expect(page.locator('[data-app="student"]')).toHaveAttribute("data-student-theme", "parkhong");
    await home.click();
    await page.reload();
    await expect(home).toHaveAccessibleName(`${name} 홈`);
    await expect.poll(() => home.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(tenants.length).toBeGreaterThanOrEqual(2);
    expect(new Set(tenants)).toEqual(new Set(["parkhong"]));
    await page.screenshot({ path: info.outputPath(`parkhong-student-${width}.png`), fullPage: true });
  });
}
