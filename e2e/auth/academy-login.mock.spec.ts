import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { TENANTS } from "../../src/shared/tenant/tenants";
import { JEONGSEONGWON_LAB_DOMAIN } from "../../src/shared/tenant/tenants/jeongseongwon-lab";

const BASE = new URL(process.env.E2E_BASE_URL || "http://127.0.0.1:5174");
const publicHost = "https://hakwonplus.com";
const academy = "https://parkhong.hakwonplus.com";
const jswHosts = [`https://${JEONGSEONGWON_LAB_DOMAIN}`, `https://www.${JEONGSEONGWON_LAB_DOMAIN}`];
const challenge = "11111111-1111-4111-8111-111111111111";
test.skip(!["127.0.0.1", "localhost"].includes(BASE.hostname), "Built loopback assets only");
test.use({ serviceWorkers: "block" });

async function intercept(page: Page) {
  const posts: { tenant: string; path: string; body: Record<string, string> }[] = [];
  let reject = true;
  // Emulate the browser's real origin without touching any external tenant or adapter.
  await page.routeWebSocket("**/*", () => {});
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (path.startsWith("/api/v1/")) {
      const tenant = req.headers()["x-tenant-code"];
      const headers = {
        "Access-Control-Allow-Origin": req.headers().origin || academy,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": req.headers()["access-control-request-headers"] || "content-type,x-tenant-code",
      };
      if (req.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
      if (req.method() === "POST") posts.push({ tenant, path, body: req.postDataJSON() });
      if (path.endsWith("/core/program/")) {
        return route.fulfill({ headers, json: {
          tenantCode: tenant, display_name: "QA", ui_config: {}, feature_flags: {}, is_active: true,
        } });
      }
      if (path.endsWith("/auth/owner-recovery/")) {
        return route.fulfill({ headers, json: req.method() === "GET" ? { available: tenant === "parkhong" } : { challenge } });
      }
      if (path.endsWith("/owner-recovery/confirm/")) {
        if (reject) {
          reject = false;
          return route.fulfill({ headers, status: 400, json: { detail: "다시 확인해 주세요." } });
        }
        return route.fulfill({ headers, json: { username: "qa-owner" } });
      }
      if (path.endsWith("/token/")) return route.fulfill({ headers, status: 401, json: { detail: "Invalid credentials" } });
      return route.fulfill({ headers, json: { has_published: false, count: 0, results: [] } });
    }
    if (![publicHost, "https://www.hakwonplus.com", academy, ...jswHosts].includes(url.origin) || req.method() !== "GET") {
      return route.fulfill({ status: 204 });
    }
    const response = await page.request.get(BASE.origin + path + url.search, { maxRedirects: 0, maxRetries: 2 });
    await route.fulfill({ response });
  });
  return posts;
}

test("등록된 각 학원의 검색 결과가 정확한 전용 주소를 사용한다", async ({ page }) => {
  const posts = await intercept(page);
  await page.goto(publicHost + "/login");
  await page.getByRole("button", { name: "내 학원 로그인 찾기" }).click();
  for (const school of TENANTS.filter(({ id }) => id !== 1 && id !== 9999)) {
    await page.getByRole("searchbox").fill(school.code);
    const domain = school.hostnames.find((host) => !host.startsWith("www."));
    await expect(page.getByRole("dialog").locator('a[href="https://' + domain + '/login"]')).toBeVisible();
  }
  await page.getByRole("searchbox").fill("https://invalid.example");
  await expect(page.getByRole("dialog").getByRole("link")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("login-username").fill("qa-common");
  await page.getByTestId("login-password").fill("synthetic");
  await page.getByTestId("login-submit").click();
  await expect(page.getByText(/다른 학원 계정이라면/)).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].tenant).toBe("hakwonplus");
});

test("공용 코드 링크와 전용 호스트의 인증 범위를 분리한다", async ({ page }) => {
  const posts = await intercept(page);
  await page.goto("https://www.hakwonplus.com/login/ParkHong?next=untrusted#ignored", { waitUntil: "commit" });
  await expect(page).toHaveURL(academy + "/login", { timeout: 30_000 });
  await expect(page.getByTestId("login-username")).toHaveValue("", { timeout: 30_000 });
  await page.goto(academy + "/login/ymath");
  await expect(page).toHaveURL(academy + "/login");
  await expect(page.getByRole("button", { name: "내 학원 로그인 찾기" })).toHaveCount(0);
  await page.goto(publicHost + "/login/unregistered?tenant=parkhong");
  await expect(page.getByText("학원 주소를 확인해 주세요")).toBeVisible();
  await expect(page.getByTestId("login-password")).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

for (const width of [1366, 390]) {
  test(`정성원영어 로그인에서 공통 가이드의 제공자와 목적지를 확인한다 (${width}px)`, async ({ page }) => {
    const posts = await intercept(page);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    const guide = page.getByRole("link", { name: "학원플러스 공통 가이드", exact: true });
    for (const host of jswHosts) {
      await page.goto(host + "/login");
      await expect(page.getByTestId("login-username")).toBeVisible();
      await expect(guide).toBeVisible();
      await expect(guide).toHaveAttribute("href", "https://hakwonplus.com/promo/guide?role=student");
      await expect(page.getByRole("link", { name: "사용 가이드", exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    }
    await page.goto(academy + "/login");
    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(guide).toHaveCount(0);
    expect(posts).toHaveLength(0);
  });

  test(`학원 찾기와 대표 계정 인증 실패 후 재시도 (${width}px)`, async ({ page }, info) => {
    const posts = await intercept(page);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    await page.goto(publicHost + "/login");
    await page.getByTestId("login-username").fill("qa-unused");
    await page.getByTestId("login-password").fill("never-forward");
    await page.getByRole("button", { name: "내 학원 로그인 찾기" }).click();
    await page.getByRole("searchbox").fill("박홍");
    await page.getByRole("link", { name: /박홍단과학원/ }).click();
    await expect(page).toHaveURL(academy + "/login");
    await expect(page.getByTestId("login-password")).toHaveValue("");
    await expect(page.getByTestId("login-username")).toHaveValue("");
    expect(posts).toHaveLength(0);
    const reset = width === 390;
    const mode = reset ? "password" : "username";
    await page.getByRole("button", { name: reset ? "비밀번호 찾기" : "아이디 찾기" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "학원 대표" }).click();
    await dialog.getByLabel("대표자 이름").fill("확인 대표");
    await dialog.getByLabel("대표 휴대폰 번호 앞 4자리").fill("0000");
    await dialog.getByLabel("대표 휴대폰 번호 뒤 4자리").fill("0001");
    await dialog.getByRole("button", { name: "인증번호 받기" }).click();
    const code = dialog.getByLabel("인증번호 8자리");
    await expect(code).toBeFocused();
    expect(posts[0]).toEqual({ tenant: "parkhong", path: "/api/v1/auth/owner-recovery/",
      body: { mode, name: "확인 대표", phone: "01000000001" } });
    await code.fill("10000000");
    if (reset) {
      await dialog.getByLabel("새 비밀번호 (10자 이상)").fill("qa-new-value");
      await dialog.getByLabel("새 비밀번호 확인").fill("qa-new-value");
    }
    const submit = dialog.getByRole("button", { name: reset ? "비밀번호 변경" : "아이디 확인" });
    await submit.click();
    await expect(dialog.getByRole("alert")).toBeInViewport();
    await expect(dialog.getByRole("alert")).toContainText("인증번호를 확인");
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("recovery-" + width + ".png") });
    await code.fill("20000000");
    await submit.click();
    await dialog.getByRole("button", { name: "로그인으로" }).click();
    await expect(page.getByTestId("login-username")).toHaveValue("qa-owner");
    await expect(page.getByTestId("login-password")).toHaveValue("");
    expect(posts).toHaveLength(3);
    expect(posts[2].body).toEqual({ mode, code: "20000000", challenge,
      ...(reset ? { password: "qa-new-value" } : {}) });
    expect(posts.every(({ tenant }) => tenant === "parkhong")).toBe(true);
    await page.getByRole("button", { name: "비밀번호 찾기" }).click();
    await dialog.getByRole("button", { name: "학원 대표" }).click();
    await expect(dialog.getByRole("button", { name: /초 뒤 요청/ })).toBeDisabled();
  });
}
