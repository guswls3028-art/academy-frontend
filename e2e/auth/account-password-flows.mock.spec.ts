import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";
import { assertInteractiveSurface } from "../helpers/assertInteractiveSurface";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const AUTH_ACTIVE_GENERATION_KEY = "academy:auth-active-generation:v1";
const AUTH_GENERATION_PREFIX = "academy:auth-tokens:v1:";

async function readAuthEnvelope(page: Page) {
  return page.evaluate(({ pointerKey, generationPrefix }) => {
    const storage = window["localStorage"];
    const generation = storage.getItem(pointerKey);
    const raw = generation ? storage.getItem(`${generationPrefix}${generation}`) : null;
    return raw ? JSON.parse(raw) as { access: string; refresh: string; generation: string } : null;
  }, { pointerKey: AUTH_ACTIVE_GENERATION_KEY, generationPrefix: AUTH_GENERATION_PREFIX });
}

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function createE2eJwt(expiresInSeconds = 86400): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expiresInSeconds }),
  ).toString("base64url");
  return `e30.${payload}.e2e`;
}

async function stubConcurrentRefresh(
  context: BrowserContext,
  {
    disableWebLocks = false,
    failSecondRefresh = false,
  }: {
    disableWebLocks?: boolean;
    failSecondRefresh?: boolean;
  } = {},
) {
  const expiredAccess = createE2eJwt(-60);
  const rotatedAccess = createE2eJwt();
  let refreshCount = 0;
  let meCount = 0;

  // Seed the shared session once before either tab starts. Per-document
  // check-then-set seeding can overwrite a rotation completed by the other tab.
  const generation = "same-account-generation";
  await context.setStorageState({
    cookies: [],
    origins: [{
      origin: new URL(BASE).origin,
      localStorage: [
        { name: `${AUTH_GENERATION_PREFIX}${generation}`, value: JSON.stringify({
          access: expiredAccess,
          refresh: "shared-stale-refresh",
          generation,
        }) },
        { name: AUTH_ACTIVE_GENERATION_KEY, value: generation },
        { name: "tenant_code", value: "hakwonplus" },
      ],
    }],
  });

  await context.addInitScript(({ disableLocks }) => {
    if (location.protocol !== "http:" && location.protocol !== "https:") return;
    if (disableLocks) {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    }
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, {
    disableLocks: disableWebLocks,
  });

  await context.route("**/api/v1/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await context.route("**/api/v1/core/program/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode: "hakwonplus",
        display_name: "학원플러스",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      }),
    });
  });
  await context.route("**/api/v1/token/refresh/", async (route) => {
    refreshCount += 1;
    const requestNumber = refreshCount;
    if (failSecondRefresh && requestNumber === 1) {
      const deadline = Date.now() + 5_000;
      while (refreshCount < 2 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, requestNumber === 1 ? 200 : 400));
    if (failSecondRefresh && requestNumber > 1) {
      await route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ access: rotatedAccess, refresh: "shared-rotated-refresh" }),
    });
  });
  await context.route("**/api/v1/core/me/", async (route) => {
    meCount += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: 12,
        username: "t1_admin97",
        name: "관리자",
        phone: "01012345678",
        is_staff: true,
        is_superuser: false,
        tenantRole: "admin",
        linkedStudents: null,
        must_change_password: false,
        first_login_guide_required: false,
      }),
    });
  });

  return {
    rotatedAccess,
    counts: () => ({ refresh: refreshCount, me: meCount }),
  };
}

async function stubAccountApp(
  page: Page,
  {
    mustChangePassword = false,
    tenantRole = "admin",
    onProfileUpdate,
    onPasswordChange,
    onLegacyPasswordChange,
    onStaffPasswordReset,
    onProgramTenantHeader,
  }: {
    mustChangePassword?: boolean;
    tenantRole?: "owner" | "admin" | "teacher" | "staff";
    onProfileUpdate?: (body: Record<string, unknown>) => void;
    onPasswordChange?: (body: Record<string, unknown>) => void;
    onLegacyPasswordChange?: () => void;
    onStaffPasswordReset?: (body: Record<string, unknown>) => void;
    onProgramTenantHeader?: (tenantCode: string) => void;
  } = {},
) {
  const access = createE2eJwt();
  await page.addInitScript(({ token, pointerKey, generationPrefix }) => {
    if (sessionStorage.getItem("account_auth_seeded") !== "1") {
      const storage = window["localStorage"];
      if (!storage.getItem(pointerKey)) {
        const generation = "account-app-generation";
        storage.setItem(`${generationPrefix}${generation}`, JSON.stringify({
          access: token,
          refresh: "mock-account-refresh",
          generation,
        }));
        storage.setItem(pointerKey, generation);
      }
      storage.setItem("tenant_code", "hakwonplus");
      sessionStorage.setItem("tenantCode", "hakwonplus");
      sessionStorage.setItem("account_auth_seeded", "1");
    }
  }, {
    token: access,
    pointerKey: AUTH_ACTIVE_GENERATION_KEY,
    generationPrefix: AUTH_GENERATION_PREFIX,
  });

  await page.route("**/api/v1/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{}",
    });
  });

  await page.route("**/api/v1/core/program/**", async (route) => {
    onProgramTenantHeader?.(route.request().headers()["x-tenant-code"] || "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode: "hakwonplus",
        display_name: "학원플러스",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      }),
    });
  });

  await page.route("**/api/v1/core/me/", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: 12,
        username: "t1_admin97",
        name: "관리자",
        phone: "01012345678",
        is_staff: true,
        is_superuser: false,
        tenantRole,
        linkedStudents: null,
        must_change_password: mustChangePassword,
        first_login_guide_required: false,
      }),
    });
  });

  await page.route("**/api/v1/token/", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access: createE2eJwt(),
        refresh: "mock-account-relogin-refresh",
      }),
    });
  });

  await page.route("**/api/v1/core/profile/update_me/", async (route) => {
    onProfileUpdate?.(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: 12,
        username: "admin97",
        name: "관리자 수정",
        phone: "01012345678",
      }),
    });
  });

  await page.route("**/api/v1/core/change-password/", async (route) => {
    onPasswordChange?.(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ message: "비밀번호가 변경되었습니다." }),
    });
  });

  await page.route("**/api/v1/core/profile/change-password/", async (route) => {
    onLegacyPasswordChange?.();
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ detail: "legacy password endpoint must not be used" }),
    });
  });

  await page.route("**/api/v1/staffs/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        count: 1,
        results: [{
          id: 31,
          username: "teacher31",
          name: "담당 강사",
          phone: "01022223333",
          role: "TEACHER",
          is_active: true,
        }],
      }),
    });
  });

  await page.route("**/api/v1/staffs/31/change-password/", async (route) => {
    onStaffPasswordReset?.(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ message: "비밀번호가 변경되었습니다." }),
    });
  });
}

test.use({ serviceWorkers: "block" });
test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

test.describe("역할별 본인 비밀번호 변경 요청 계약", () => {
  test("로그아웃 뒤 공개 프로그램 조회도 같은 테넌트 경계를 유지한다", async ({ page }) => {
    const programTenantHeaders: string[] = [];
    await stubAccountApp(page, {
      tenantRole: "owner",
      onProgramTenantHeader: (tenantCode) => programTenantHeaders.push(tenantCode),
    });

    await gotoAndSettle(page, `${BASE}/workspace/settings/profile`, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "로그아웃", exact: true })).toBeVisible();
    const beforeLogoutProgramRequests = programTenantHeaders.length;
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page).toHaveURL(/\/(?:login)?$/);
    await gotoAndSettle(page, `${BASE}/login`, { timeout: 20_000 });
    await expect.poll(() => programTenantHeaders.length).toBeGreaterThan(beforeLogoutProgramRequests);
    expect(new Set(programTenantHeaders)).toEqual(new Set(["hakwonplus"]));
    expect(await page.evaluate(() => sessionStorage.getItem("tenantCode"))).toBe("hakwonplus");
    expect(await readAuthEnvelope(page)).toBeNull();

    const beforeTenantSwitchRequests = programTenantHeaders.length;
    await gotoAndSettle(page, `${BASE}/login/limglish`, { timeout: 20_000 });
    await expect.poll(() => programTenantHeaders.length).toBeGreaterThan(beforeTenantSwitchRequests);
    expect(new Set(programTenantHeaders.slice(beforeTenantSwitchRequests))).toEqual(
      new Set(["limglish"]),
    );
    expect(await page.evaluate(() => sessionStorage.getItem("tenantCode"))).toBe("limglish");
  });

  test("로컬 테넌트 로그인에서 만료 세션을 발견해도 같은 테넌트 로그인으로 복구한다", async ({ page }) => {
    const tenantCode = "qa-ymath-realuse-session-expiry";
    const access = createE2eJwt();
    const programTenantHeaders: string[] = [];
    let mainNavigationCount = 0;

    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) mainNavigationCount += 1;
    });

    await page.addInitScript(({ token, code, pointerKey, generationPrefix }) => {
      const seedKey = "e2e.session-expiry.seeded";
      if (sessionStorage.getItem(seedKey) === "1") return;
      sessionStorage.setItem(seedKey, "1");
      const generation = "local-tenant-expiry-generation";
      localStorage.setItem(`${generationPrefix}${generation}`, JSON.stringify({
        access: token,
        refresh: "expired-local-tenant-refresh",
        generation,
      }));
      localStorage.setItem(pointerKey, generation);
      sessionStorage.setItem("tenantCode", code);
    }, {
      token: access,
      code: tenantCode,
      pointerKey: AUTH_ACTIVE_GENERATION_KEY,
      generationPrefix: AUTH_GENERATION_PREFIX,
    });

    await page.route("**/api/v1/**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.route("**/api/v1/core/program/**", async (route) => {
      const header = route.request().headers()["x-tenant-code"] || "";
      programTenantHeaders.push(header);
      if (header !== tenantCode) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Tenant not found" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenantCode,
          display_name: "격리 검증 학원",
          ui_config: {},
          feature_flags: {},
          is_active: true,
        }),
      });
    });
    await page.route("**/api/v1/core/me/", async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "session expired" }),
      });
    });
    await page.route("**/api/v1/token/refresh/", async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "refresh expired" }),
      });
    });

    await page.goto(`${BASE}/login/${tenantCode}`);
    await expect.poll(() => mainNavigationCount).toBeGreaterThanOrEqual(2);
    await expect(page).toHaveURL(`${BASE}/login/${tenantCode}`);
    await expect(page.getByText("세션이 만료되었습니다. 다시 로그인해 주세요.")).toBeVisible();
    expect(programTenantHeaders.length).toBeGreaterThanOrEqual(2);
    expect(new Set(programTenantHeaders)).toEqual(new Set([tenantCode]));
  });

  test("만료 시점에 열린 두 탭은 회전 refresh를 한 번만 사용한다", async ({ page, context }) => {
    const refresh = await stubConcurrentRefresh(context);

    const secondPage = await context.newPage();
    try {
      await Promise.all([
        gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 }),
        gotoAndSettle(secondPage, `${BASE}/workspace/dashboard`, { timeout: 20_000 }),
      ]);

      await expect.poll(() => refresh.counts().refresh, { timeout: 60_000 }).toBe(1);
      await expect.poll(() => refresh.counts().me, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
      await expect.poll(() => readAuthEnvelope(page)).toMatchObject({
        access: refresh.rotatedAccess,
        refresh: "shared-rotated-refresh",
        generation: "same-account-generation",
      });
    } finally {
      await secondPage.close();
    }
  });

  test("Web Lock 미지원 탭의 늦은 refresh 실패가 회전 토큰을 지우지 않는다", async ({ page, context }) => {
    const refresh = await stubConcurrentRefresh(context, {
      disableWebLocks: true,
      failSecondRefresh: true,
    });

    const secondPage = await context.newPage();
    try {
      await Promise.all([
        gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 }),
        gotoAndSettle(secondPage, `${BASE}/workspace/dashboard`, { timeout: 20_000 }),
      ]);

      await expect.poll(() => refresh.counts().refresh, { timeout: 60_000 }).toBe(2);
      await expect.poll(() => refresh.counts().me, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
      await expect.poll(() => readAuthEnvelope(page)).toMatchObject({
        access: refresh.rotatedAccess,
        refresh: "shared-rotated-refresh",
        generation: "same-account-generation",
      });
    } finally {
      await secondPage.close();
    }
  });

  test("refresh 성공 뒤 재요청도 401이면 두 page가 active envelope 제거를 반영한다", async ({ page, context }) => {
    const access = createE2eJwt();
    const rotatedAccess = createE2eJwt(172800);
    let refreshCount = 0;
    let meCount = 0;
    let originalRequests = 0;
    let replayRequests = 0;
    let releaseOriginals!: () => void;
    const bothOriginals = new Promise<void>(resolve => { releaseOriginals = resolve; });
    let releaseFirstReplay!: () => void;
    const firstReplay = new Promise<void>(resolve => { releaseFirstReplay = resolve; });
    let releaseReplayResponses!: () => void;
    const replayResponses = new Promise<void>(resolve => { releaseReplayResponses = resolve; });
    await page.addInitScript(({ token, pointerKey, generationPrefix }) => {
      if (sessionStorage.getItem("stale_refresh_seeded") === "1") return;
      const storage = window["localStorage"];
      const generation = "stale-refresh-generation";
      storage.setItem(`${generationPrefix}${generation}`, JSON.stringify({
        access: token,
        refresh: "stale-refresh-token",
        generation,
      }));
      storage.setItem(pointerKey, generation);
      storage.setItem("tenant_code", "hakwonplus");
      sessionStorage.setItem("tenantCode", "hakwonplus");
      sessionStorage.setItem("stale_refresh_seeded", "1");
    }, {
      token: access,
      pointerKey: AUTH_ACTIVE_GENERATION_KEY,
      generationPrefix: AUTH_GENERATION_PREFIX,
    });

    await page.route("**/api/v1/**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.route("**/api/v1/core/program/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenantCode: "hakwonplus",
          display_name: "학원플러스",
          ui_config: {},
          feature_flags: {},
          is_active: true,
        }),
      });
    });
    await page.route("**/api/v1/token/refresh/", async (route) => {
      refreshCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ access: rotatedAccess, refresh: "rotated-but-stale" }),
      });
    });
    await page.route("**/api/v1/core/me/", async (route) => {
      meCount += 1;
      if (route.request().headers().authorization === `Bearer ${access}`) {
        originalRequests += 1;
        if (originalRequests === 1) await bothOriginals;
        else {
          releaseOriginals();
          // Deliver the late old-token 401 only after the first rotation was published.
          await firstReplay;
        }
      } else {
        expect(route.request().headers().authorization === `Bearer ${rotatedAccess}`).toBe(true);
        replayRequests += 1;
        releaseFirstReplay();
        // Keep the session alive until the late request has chosen refresh vs reuse.
        if (replayRequests >= 2) releaseReplayResponses();
        await replayResponses;
      }
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "session expired" }),
      });
    });

    await page.goto(`${BASE}/robots.txt`);
    const sibling = await context.newPage();
    await stubAccountApp(sibling);
    await gotoAndSettle(sibling, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    await expect(sibling).toHaveURL(/\/workspace\/dashboard(?:\/|$)/);

    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    await page.waitForURL(`${BASE}/login/hakwonplus`, { timeout: 20_000, waitUntil: "domcontentloaded" });
    await expect(page.getByText("세션이 만료되었습니다. 다시 로그인해 주세요.")).toBeVisible();
    await expect(sibling).toHaveURL(/\/login(?:\/|$)/);

    expect(refreshCount).toBe(1);
    expect(originalRequests).toBeGreaterThanOrEqual(2);
    expect(replayRequests).toBeGreaterThanOrEqual(2);
    expect(meCount).toBeGreaterThanOrEqual(2);
    expect(await page.evaluate(({ pointerKey, generationPrefix }) => {
      const storage = window["localStorage"];
      const generation = storage.getItem(pointerKey);
      return {
      envelope: generation ? storage.getItem(`${generationPrefix}${generation}`) : null,
      expired: sessionStorage.getItem("session_expired"),
      returnPath: sessionStorage.getItem("session_return_path"),
      };
    }, {
      pointerKey: AUTH_ACTIVE_GENERATION_KEY,
      generationPrefix: AUTH_GENERATION_PREFIX,
    })).toEqual({
      envelope: null,
      expired: "1",
      returnPath: "/workspace/dashboard",
    });
    await sibling.close();
  });

  test("관리자 내 정보 수정은 개인정보만 저장하고 비밀번호 입력을 섞지 않는다", async ({ page }) => {
    let profileBody: Record<string, unknown> | undefined;
    let passwordChangeCount = 0;
    await stubAccountApp(page, {
      onProfileUpdate: (body) => { profileBody = body; },
      onPasswordChange: () => { passwordChangeCount += 1; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/settings/profile`, { timeout: 20_000 });
    await page.getByRole("button", { name: "수정", exact: true }).first().click();

    const profileSection = page.getByRole("heading", { name: "프로필" }).locator("xpath=ancestor::section");
    await expect(profileSection.getByLabel("현재 비밀번호")).toHaveCount(0);
    await expect(profileSection.getByLabel("새 비밀번호")).toHaveCount(0);
    await profileSection.getByLabel("이름").fill("관리자 수정");
    await profileSection.getByRole("button", { name: "저장" }).click();

    await expect.poll(() => profileBody).toEqual({
      name: "관리자 수정",
      phone: "01012345678",
    });
    expect(passwordChangeCount).toBe(0);
  });

  test("관리자 본인 변경은 공통 API 뒤 두 page의 기존 토큰과 user/cache를 폐기한다", async ({ page, context }) => {
    let passwordBody: Record<string, unknown> | undefined;
    let legacyCount = 0;
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAccountApp(page, {
      onPasswordChange: (body) => { passwordBody = body; },
      onLegacyPasswordChange: () => { legacyCount += 1; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/settings/profile`, { timeout: 20_000 });
    const sibling = await context.newPage();
    await stubAccountApp(sibling);
    await gotoAndSettle(sibling, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    await expect(sibling).toHaveURL(/\/workspace\/dashboard(?:\/|$)/);
    const securitySection = page.getByRole("heading", { name: "보안" }).locator("xpath=ancestor::section");
    await securitySection.getByRole("button", { name: "변경", exact: true }).press("Enter");
    await assertInteractiveSurface(
      page,
      securitySection,
      securitySection.getByRole("button", { name: "변경", exact: true }),
    );
    const currentPasswordInput = securitySection.getByLabel("현재 비밀번호", { exact: true });
    expect(await currentPasswordInput.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(240);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await currentPasswordInput.fill("old-admin-password");
    await securitySection.getByLabel("새 비밀번호", { exact: true }).fill("new-admin-password");
    await securitySection.getByLabel("새 비밀번호 확인", { exact: true }).fill("new-admin-password");
    const checklist = securitySection.getByRole("group", { name: "새 비밀번호 확인 사항" });
    await expect(checklist.getByText("4자 이상")).toBeVisible();
    await expect(checklist.getByText("현재 비밀번호와 다름")).toBeVisible();
    await expect(checklist.getByText("확인 입력과 일치")).toBeVisible();
    await securitySection.getByRole("button", { name: "새 비밀번호 보기" }).click();
    await expect(securitySection.getByLabel("새 비밀번호", { exact: true })).toHaveAttribute("type", "text");
    await securitySection.getByRole("button", { name: "새 비밀번호 숨기기" }).click();
    await expect(securitySection.getByLabel("새 비밀번호", { exact: true })).toHaveAttribute("type", "password");
    await securitySection.getByRole("button", { name: "변경", exact: true }).click();

    await expect.poll(() => passwordBody).toEqual({
      old_password: "old-admin-password",
      new_password: "new-admin-password",
    });
    expect(legacyCount).toBe(0);
    await page.waitForURL(`${BASE}/`, { waitUntil: "domcontentloaded" });
    expect(await readAuthEnvelope(page)).toBeNull();
    await expect(sibling).toHaveURL(/\/login(?:\/|$)/);
    await sibling.close();
  });

  test("강사 모바일 설정도 공통 API와 확인 체크리스트를 사용한 뒤 재로그인한다", async ({ page }) => {
    let passwordBody: Record<string, unknown> | undefined;
    let legacyCount = 0;
    await stubAccountApp(page, {
      tenantRole: "teacher",
      onPasswordChange: (body) => { passwordBody = body; },
      onLegacyPasswordChange: () => { legacyCount += 1; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/mobile/settings`, { timeout: 20_000 });
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "비밀번호 변경", exact: true }).click();
    await main.getByLabel("현재 비밀번호", { exact: true }).fill("old-teacher-password");
    await main.getByLabel("새 비밀번호", { exact: true }).fill("new-teacher-password");
    await main.getByLabel("새 비밀번호 확인", { exact: true }).fill("new-teacher-password");

    const checklist = main.getByRole("group", { name: "새 비밀번호 확인 사항" });
    await expect(checklist).toContainText("4자 이상");
    await expect(checklist).toContainText("현재 비밀번호와 다름");
    await expect(checklist).toContainText("확인 입력과 일치");
    await main.getByRole("button", { name: "새 비밀번호 보기" }).click();
    await expect(main.getByLabel("새 비밀번호", { exact: true })).toHaveAttribute("type", "text");
    await main.getByRole("button", { name: "변경", exact: true }).click();

    await expect.poll(() => passwordBody).toEqual({
      old_password: "old-teacher-password",
      new_password: "new-teacher-password",
    });
    expect(legacyCount).toBe(0);
    await page.waitForURL(`${BASE}/`, { waitUntil: "domcontentloaded" });
    expect(await readAuthEnvelope(page)).toBeNull();
  });

  test("임시 비밀번호 권장을 미루면 현재 인증 세션에서는 계속 이용하고 새 로그인에는 다시 안내한다", async ({ page }) => {
    await stubAccountApp(page, { mustChangePassword: true, tenantRole: "owner" });

    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("다른 사람이 추측할 수 있어요");
    await expect(dialog).not.toContainText("원장님이 직접 변경");
    await expect(dialog.getByRole("heading", { name: "비밀번호 변경 권장" })).toHaveCSS("font-size", "16px");
    await expect(dialog.getByRole("button", { name: "지금 변경", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByLabel("현재/임시 비밀번호", { exact: true })).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("hidden");
    await dialog.getByRole("button", { name: "위험을 이해했고 나중에" }).click();
    await expect(dialog).not.toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("");
    await expect(page).toHaveURL(`${BASE}/workspace/dashboard`);
    expect(await page.evaluate(() => localStorage.getItem(
      "academy:password-recommendation-dismissal:v1:hakwonplus:user:12",
    ))).toBe("account-app-generation");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await gotoAndSettle(page, `${BASE}/workspace/settings/profile`, { timeout: 20_000 });
    await expect(dialog).toHaveCount(0);

    await page.reload();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page).toHaveURL(/\/login(?:\/|$)/);
    await page.getByTestId("login-username").fill("t1_admin97");
    await page.getByTestId("login-password").fill("temporary-password");
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/workspace(?:\/|$)/);
    await expect(page.getByRole("dialog", { name: "비밀번호 변경 권장" })).toBeVisible();
  });

  test("권장 미루기 저장소를 읽을 수 없어도 현재 화면을 막지 않고 새로고침에는 실패 폐쇄한다", async ({ page }) => {
    await stubAccountApp(page, { mustChangePassword: true, tenantRole: "owner" });
    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });

    const dialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const originalGetItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function getItem(key: string) {
        if (key === "academy:auth-active-generation:v1") {
          throw new DOMException("Storage blocked", "SecurityError");
        }
        return originalGetItem.call(this, key);
      };
    });

    await dialog.getByRole("button", { name: "위험을 이해했고 나중에" }).click();
    await expect(dialog).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("dialog", { name: "비밀번호 변경 권장" })).toBeVisible();
  });

  test("화면 표시 뒤 인증 generation이 바뀌면 이전 세션의 미루기로 새 로그인을 숨기지 않는다", async ({ page }) => {
    await stubAccountApp(page, { mustChangePassword: true, tenantRole: "owner" });
    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });

    const dialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
    await expect(dialog).toBeVisible();
    await page.evaluate(({ token, pointerKey, generationPrefix }) => {
      const generation = "replacement-account-generation";
      localStorage.setItem(`${generationPrefix}${generation}`, JSON.stringify({
        access: token,
        refresh: "replacement-account-refresh",
        generation,
      }));
      localStorage.setItem(pointerKey, generation);
    }, {
      token: createE2eJwt(),
      pointerKey: AUTH_ACTIVE_GENERATION_KEY,
      generationPrefix: AUTH_GENERATION_PREFIX,
    });

    await dialog.getByRole("button", { name: "위험을 이해했고 나중에" }).click();
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem(
      "academy:password-recommendation-dismissal:v1:hakwonplus:user:12",
    ))).toBeNull();
  });

  test("권장 화면에서 비밀번호를 바꾸면 공통 API 뒤 재로그인한다", async ({ page }) => {
    let passwordBody: Record<string, unknown> | undefined;
    await stubAccountApp(page, {
      mustChangePassword: true,
      tenantRole: "owner",
      onPasswordChange: (body) => { passwordBody = body; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("현재/임시 비밀번호", { exact: true }).fill("temporary-password");
    await dialog.getByLabel("새 비밀번호", { exact: true }).fill("permanent-password");
    await dialog.getByLabel("새 비밀번호 확인", { exact: true }).fill("permanent-password");
    await expect(dialog.getByRole("group", { name: "새 비밀번호 확인 사항" })).toContainText("확인 입력과 일치");
    await dialog.getByRole("button", { name: "현재/임시 비밀번호 보기" }).click();
    await expect(dialog.getByLabel("현재/임시 비밀번호", { exact: true })).toHaveAttribute("type", "text");
    await dialog.getByRole("button", { name: "지금 변경", exact: true }).click();

    await expect.poll(() => passwordBody).toEqual({
      old_password: "temporary-password",
      new_password: "permanent-password",
    });
    await page.waitForURL(`${BASE}/`, { waitUntil: "domcontentloaded" });
    expect(await readAuthEnvelope(page)).toBeNull();
  });

  test("직원 역할은 과거 변경 권장 상태가 남아 있어도 업무 화면을 바로 사용한다", async ({ page }) => {
    await stubAccountApp(page, { mustChangePassword: true, tenantRole: "admin" });

    await gotoAndSettle(page, `${BASE}/workspace/dashboard`, { timeout: 20_000 });
    await expect(page.getByRole("dialog", { name: "비밀번호 변경 권장" })).toHaveCount(0);
    await expect(page).toHaveURL(`${BASE}/workspace/dashboard`);
  });

  test("390px 직원 편집은 정보 저장과 단일 계정 비밀번호 재설정을 분리한다", async ({ page }) => {
    let resetBody: Record<string, unknown> | undefined;
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAccountApp(page, {
      onStaffPasswordReset: (body) => { resetBody = body; },
    });

    await gotoAndSettle(page, `${BASE}/workspace/mobile/staff`, { timeout: 20_000 });
    await page.getByRole("button", { name: "담당 강사 직원 수정" }).click();

    const dialog = page.getByRole("dialog", { name: "직원 편집" });
    await assertInteractiveSurface(
      page,
      dialog,
      dialog.getByRole("button", { name: "수정", exact: true }),
    );
    await expect(dialog.getByText("직원 정보 저장과 별도 작업입니다.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "수정", exact: true })).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "비밀번호 변경" })).toBeDisabled();

    await dialog.getByRole("button", { name: "안전한 비밀번호 만들기" }).click();
    const generatedPassword = await dialog.getByLabel("새 비밀번호", { exact: true }).inputValue();
    await expect(dialog.getByLabel("비밀번호 확인", { exact: true })).toHaveValue(generatedPassword);
    await expect(dialog.getByRole("group", { name: "새 비밀번호 확인 사항" })).toContainText("확인 입력과 일치");
    await dialog.getByRole("button", { name: "비밀번호 변경" }).click();

    await expect.poll(() => resetBody).toEqual({ password: generatedPassword });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
