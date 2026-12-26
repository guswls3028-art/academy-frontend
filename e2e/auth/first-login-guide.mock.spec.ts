import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, test } from "../fixtures/strictTest";
import { dismissDevelopmentFirstLoginGuide } from "../helpers/auth";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { gotoAndSettle } from "../helpers/wait";
import { assertInteractiveSurface } from "../helpers/assertInteractiveSurface";
import { captureGuideEvidence } from "../helpers/guideEvidence";
import { verifyParentHandbookShortcut } from "../helpers/teacherHandbook";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

type TenantRole = "owner" | "admin" | "teacher" | "staff" | "student" | "parent";

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function createE2eJwt(identity = "first-login"): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400, identity }),
  ).toString("base64url");
  return `e30.${payload}.e2e`;
}

type SwitchAccount = {
  id: number;
  username: string;
  password: string;
  role: "admin" | "student" | "parent";
};

const SWITCH_ACCOUNTS: SwitchAccount[] = [
  { id: 811, username: "omr.admin", password: "Admin-Password", role: "admin" },
  { id: 812, username: "omr.student", password: "Student-Password", role: "student" },
  { id: 813, username: "01087654321", password: "Student-Password", role: "parent" },
];

async function stubAccountSwitchingApp(page: Page, tenantCode: string) {
  const accountsByUsername = new Map(SWITCH_ACCOUNTS.map((account) => [account.username, account]));
  const tokensByUsername = new Map(SWITCH_ACCOUNTS.map((account) => [account.username, {
    access: createE2eJwt(account.username),
    refresh: `refresh-${account.role}`,
  }]));
  const accountsByAccess = new Map(
    SWITCH_ACCOUNTS.map((account) => [tokensByUsername.get(account.username)!.access, account]),
  );
  const guideRequired = new Map(SWITCH_ACCOUNTS.map((account) => [account.username, true]));
  const loginUsernames: string[] = [];

  const accountForRequest = (authorization: string | undefined) => {
    const access = String(authorization || "").replace(/^Bearer\s+/i, "");
    return accountsByAccess.get(access);
  };

  await page.route("**/api/v1/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.route("**/api/v1/core/program/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode,
        display_name: "OMR 계정 전환 점검",
        ui_config: { login_title: "OMR 계정 전환 점검", primary_color: "#2563eb" },
        feature_flags: {},
        is_active: true,
      }),
    });
  });
  await page.route("**/api/v1/token/", async (route) => {
    const body = route.request().postDataJSON() as {
      username?: string;
      password?: string;
      tenant_code?: string;
    };
    const account = accountsByUsername.get(String(body.username || ""));
    expect(body.tenant_code).toBe(tenantCode);
    expect(account).toBeDefined();
    expect(body.password).toBe(account?.password);
    loginUsernames.push(String(body.username));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(tokensByUsername.get(account!.username)),
    });
  });
  await page.route("**/api/v1/core/me/", async (route) => {
    const account = accountForRequest(route.request().headers().authorization);
    if (!account) {
      await route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: account.id,
        username: account.username,
        name: `OMR ${account.role}`,
        phone: account.role === "parent" ? account.username : null,
        is_staff: account.role === "admin",
        is_superuser: false,
        tenantRole: account.role,
        linkedStudents: account.role === "parent" ? [{ id: 812, name: "OMR student" }] : null,
        must_change_password: account.role !== "admin",
        first_login_guide_required: guideRequired.get(account.username),
      }),
    });
  });
  await page.route("**/api/v1/core/me/first-login-guide/complete/", async (route) => {
    const account = accountForRequest(route.request().headers().authorization);
    expect(account).toBeDefined();
    guideRequired.set(account!.username, false);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ first_login_guide_required: false }),
    });
  });

  return {
    accountByRole: (role: SwitchAccount["role"]) => SWITCH_ACCOUNTS.find((account) => account.role === role)!,
    loginUsernames,
  };
}

async function readTokenSessionMetadata(page: Page) {
  return page.evaluate(() => {
    const generation = localStorage.getItem("academy:auth-active-generation:v1");
    const raw = generation
      ? localStorage.getItem(`academy:auth-tokens:v1:${generation}`)
      : null;
    let envelope: { access?: unknown; refresh?: unknown; generation?: unknown } | null = null;
    try { envelope = raw ? JSON.parse(raw) : null; } catch { envelope = null; }
    return {
      generation,
      envelopeGeneration: envelope?.generation ?? null,
      hasAccess: typeof envelope?.access === "string" && envelope.access.length > 0,
      hasRefresh: typeof envelope?.refresh === "string" && envelope.refresh.length > 0,
      hasLegacyAccess: localStorage.getItem("access") !== null,
      hasLegacyRefresh: localStorage.getItem("refresh") !== null,
    };
  });
}

async function loginAccountThroughForm(
  page: Page,
  tenantCode: string,
  account: SwitchAccount,
  previousGeneration: string | null,
): Promise<string> {
  await gotoAndSettle(page, `${BASE}/login/${tenantCode}`, { timeout: 20_000 });
  await expect(page.getByRole("form", { name: "로그인 폼" })).toBeVisible();
  await page.getByTestId("login-username").fill(account.username);
  await page.getByTestId("login-password").fill(account.password);
  const loginResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/v1/token/"
  ));
  const meResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "GET"
    && new URL(response.url()).pathname === "/api/v1/core/me/"
    && response.status() === 200
  ));
  await page.getByTestId("login-submit").click();
  expect((await loginResponsePromise).status()).toBe(200);
  const currentUser = await (await meResponsePromise).json() as {
    tenantRole?: string;
    must_change_password?: boolean;
    first_login_guide_required?: boolean;
  };
  expect(currentUser.tenantRole).toBe(account.role);
  expect(typeof currentUser.must_change_password).toBe("boolean");
  expect(typeof currentUser.first_login_guide_required).toBe("boolean");

  const session = await readTokenSessionMetadata(page);
  expect(session.generation).toBeTruthy();
  expect(session.envelopeGeneration).toBe(session.generation);
  expect(session.hasAccess).toBe(true);
  expect(session.hasRefresh).toBe(true);
  expect(session.hasLegacyAccess).toBe(false);
  expect(session.hasLegacyRefresh).toBe(false);
  if (previousGeneration) expect(session.generation).not.toBe(previousGeneration);

  const landingPath = account.role === "admin" ? "/workspace/guide" : "/student/guide";
  await gotoAndSettle(page, `${BASE}${landingPath}`, { timeout: 20_000 });
  const passwordDialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
  if (currentUser.must_change_password) {
    await expect(passwordDialog).toBeVisible();
    await passwordDialog
      .getByRole("button", { name: "위험을 이해했고 나중에", exact: true })
      .click();
    await expect(passwordDialog).toBeHidden();
  } else {
    await expect(passwordDialog).toBeHidden();
  }

  const guideDialog = page.getByRole("dialog", { name: "계정 안내" });
  if (currentUser.first_login_guide_required) {
    await expect(guideDialog).toBeVisible();
    const completionResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/v1/core/me/first-login-guide/complete/"
    ));
    await guideDialog.getByRole("button", { name: "확인", exact: true }).click();
    const completionResponse = await completionResponsePromise;
    expect(completionResponse.status()).toBe(200);
    expect((await completionResponse.json()).first_login_guide_required).toBe(false);
  } else {
    await expect(guideDialog).toBeHidden();
  }

  const reloadedMeResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "GET"
    && new URL(response.url()).pathname === "/api/v1/core/me/"
    && response.status() === 200
  ));
  await page.reload();
  const reloadedUser = await (await reloadedMeResponsePromise).json() as {
    tenantRole?: string;
    first_login_guide_required?: boolean;
  };
  expect(reloadedUser.tenantRole).toBe(account.role);
  expect(reloadedUser.first_login_guide_required).toBe(false);
  await expect(passwordDialog).toBeHidden();
  await expect(guideDialog).toBeHidden();
  expect((await readTokenSessionMetadata(page)).generation).toBe(session.generation);
  return String(session.generation);
}

async function stubAuthenticatedApp(
  page: Page,
  {
    role,
    required = true,
    mustChangePassword = false,
    tenantCode = "movementhui",
    completionStatus = 200,
  }: {
    role: TenantRole;
    required?: boolean;
    mustChangePassword?: boolean;
    tenantCode?: string;
    completionStatus?: number;
  },
) {
  let guideRequired = required;
  let completionCount = 0;
  const access = createE2eJwt();

  await page.addInitScript(({ code, token }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "mock-first-login-refresh");
    localStorage.setItem("tenant_code", code);
    sessionStorage.setItem("tenantCode", code);
  }, { code: tenantCode, token: access });

  await page.route("**/api/v1/**", async (route) => {
    if (route.request().method() === "GET" && new URL(route.request().url()).pathname === "/api/v1/billing/overdue-notices/") {
      return route.fulfill({ json: { count: 0, next: null, results: [] } });
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{}",
    });
  });

  await page.route("**/api/v1/core/program/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode,
        display_name: "동휘원소 과학연구소",
        ui_config: {
          login_title: "동휘원소 과학연구소",
          primary_color: "#e7bd2f",
        },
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
        id: 72,
        username: "t10_dlehdgnl0728",
        name: "이동휘",
        phone: null,
        is_staff: role !== "student" && role !== "parent",
        is_superuser: false,
        tenantRole: role,
        linkedStudents: role === "parent" ? [{ id: 101, name: "테스트 학생" }] : null,
        must_change_password: mustChangePassword,
        first_login_guide_required: guideRequired,
      }),
    });
  });

  await page.route("**/api/v1/core/me/first-login-guide/complete/", async (route) => {
    completionCount += 1;
    if (completionStatus !== 200) {
      await route.fulfill({
        status: completionStatus,
        contentType: "application/json",
        body: JSON.stringify({ detail: "temporary failure" }),
      });
      return;
    }
    guideRequired = false;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        first_login_guide_required: false,
        completed_at: "2026-07-30T12:00:00Z",
      }),
    });
  });

  return {
    completionCount: () => completionCount,
  };
}

test.use({ serviceWorkers: "block" });
test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

for (const role of ["student", "parent"] as const) {
  test(`${role} 제출 카드의 도움말은 제출하거나 다른 화면으로 이동하지 않는다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: role === "student" ? 390 : 1366, height: 850 });
    await stubAuthenticatedApp(page, { role, required: false });
    await gotoAndSettle(page, BASE + "/student/submit");
    const direct = page.getByRole("button", { name: "학교 성적표 직접 입력 도움말", exact: true });
    await expect(direct).toHaveCount(role === "student" ? 1 : 0);
    const url = page.url();
    const help = page.getByRole("button", { name: "틀린 번호 제출 도움말", exact: true });
    await help.click();
    const popup = page.getByRole("dialog", { name: "틀린 번호 제출 안내", exact: true });
    await expect(popup.getByRole("heading", { name: "틀린 번호 제출과 수정" })).toBeVisible();
    await expect(popup).toContainText("학부모는 자녀를 선택하고 제출한 내용만 확인");
    await expect(popup.getByRole("link")).toHaveCount(0);
    await expect(popup).toBeInViewport({ ratio: 0.99 });
    await testInfo.attach(`student-submit-help-${role}`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
    const recovery = popup.locator("details").first();
    await recovery.locator("summary").press("Enter");
    await expect(recovery.locator("p")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(help).toBeFocused();
    await page.getByRole("button", { name: "과제 제출 도움말", exact: true }).click();
    const homework = page.getByRole("dialog", { name: "과제 제출 안내", exact: true });
    await expect(homework).toContainText("24시간");
    await homework.getByRole("button", { name: "도움말 닫기" }).click();
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const [width, height, safeBottom] of [
  [390, 844, 0],
  [561, 620, 24],
  [844, 390, 0],
  [1023, 620, 0],
] as const) {
  test(`학부모는 제출 도움말을 끝까지 읽고 하단 메뉴 위의 전체 가이드를 연다 ${width}×${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await stubAuthenticatedApp(page, { role: "parent", required: false });
    await gotoAndSettle(page, BASE + "/student/submit");
    if (safeBottom) {
      await page.addStyleTag({ content: `[data-app="student"] { --stu-safe-bottom: ${safeBottom}px !important; }` });
    }
    const tabs = page.getByRole("navigation", { name: "하단 메뉴", exact: true });
    await expect(tabs).toBeVisible();
    await page.getByRole("button", { name: "가이드북", exact: true }).click();
    const popup = page.getByRole("dialog", { name: "학생·학부모 가이드북" });
    const article = popup.getByRole("article", { name: "과제 사진·동영상 제출" });
    const recovery = article.locator("details").last();
    await recovery.locator("summary").click();
    await expect(recovery.locator("p")).toBeVisible();

    const fullGuide = popup.getByRole("button", { name: "학생·학부모 전체 가이드" });
    await fullGuide.scrollIntoViewIfNeeded();
    await expect(fullGuide).toBeInViewport({ ratio: 0.99 });
    const tabsTop = await tabs.evaluate(element => element.getBoundingClientRect().top);
    expect(await fullGuide.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(tabsTop);
    await testInfo.attach(`parent-submit-guide-${width}`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
    await fullGuide.click();
    await expect(popup).toBeHidden();
    await expect(page).toHaveURL(/\/student\/guide$/);
    await expect(page.getByRole("searchbox", { name: "어떤 작업이 필요한가요?" })).toBeVisible();
  });
}

test.describe("초기 계정 안내 대기", () => {
  test("학생 화면이 열린 상태에서 비밀번호 변경을 미루고 뒤이어 계정 안내를 확인한다", async ({ page }) => {
    const state = await stubAuthenticatedApp(page, { role: "student", mustChangePassword: true });
    await gotoAndSettle(page, `${BASE}/student/guide`);
    const password = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
    const guide = page.getByRole("dialog", { name: "계정 안내" });
    await expect(page.locator('[data-app="student"]').first()).toBeVisible();
    await expect(password).toBeVisible();
    await expect(guide).toBeHidden();

    await acknowledgeInitialAccountPromptsIfVisible(page);

    await expect(password).toBeHidden();
    await expect(guide).toBeHidden();
    expect(state.completionCount()).toBe(1);
  });

  test("사용자 조회가 늦어도 선생 화면과 함께 뜨는 첫 계정 안내를 확인한다", async ({ page }) => {
    const state = await stubAuthenticatedApp(page, { role: "teacher" });
    let releaseIdentity!: () => void;
    const identityReady = new Promise<void>((resolve) => { releaseIdentity = resolve; });
    await page.route("**/api/v1/core/me/", async (route) => {
      await identityReady;
      await route.fallback();
    });
    const requested = page.waitForRequest("**/api/v1/core/me/");
    await page.goto(`${BASE}/workspace/mobile/guide`, { waitUntil: "domcontentloaded" });
    await requested;
    await expect(page.locator('[data-app="teacher"]')).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "계정 안내" })).toBeHidden();

    const acknowledgement = acknowledgeInitialAccountPromptsIfVisible(page);
    const release = setTimeout(releaseIdentity, 250);
    try {
      await acknowledgement;
      expect(state.completionCount()).toBe(1);
    } finally {
      clearTimeout(release);
      releaseIdentity();
    }
    await expect(page.getByRole("dialog", { name: "계정 안내" })).toBeHidden();
  });

  test("안내가 없는 관리자·선생·학생 화면은 안내 대기 시간을 누적하지 않는다", async ({ page }) => {
    let elapsed = 0;
    for (const [path, app] of [["/workspace", "admin"], ["/workspace/mobile", "teacher"], ["/student", "student"]]) {
      const url = BASE + path;
      await page.route(url, (route) => route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><link rel="icon" href="data:,"><main data-app="${app}">준비 완료</main>`,
      }));
      await page.goto(url);
      await expect(page.getByRole("main")).toBeVisible();
      const started = performance.now();
      await acknowledgeInitialAccountPromptsIfVisible(page);
      elapsed += performance.now() - started;
    }
    // Three ready shells leave room for CI scheduling while catching a 2s wait on each call.
    expect(elapsed).toBeLessThan(5_000);
  });

  test("보호 경로와 이름이 비슷한 공개 화면에서는 뒤늦게 뜨는 안내도 기다린다", async ({ page }) => {
    const url = `${BASE}/workspace-preview`;
    await page.route(url, (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><link rel="icon" href="data:,"><main data-app="admin">미리보기</main>
        <dialog id="password" aria-label="비밀번호 변경 권장">
          나중에 변경해도 계속 이용할 수 있습니다
          <form method="dialog"><button>위험을 이해했고 나중에</button></form>
        </dialog>
        <dialog id="guide" aria-label="계정 안내"><form method="dialog"><button>확인</button></form></dialog>`,
    }));
    await page.goto(url);
    await page.evaluate(() => {
      const password = document.querySelector<HTMLDialogElement>("#password")!;
      const guide = document.querySelector<HTMLDialogElement>("#guide")!;
      password.addEventListener("close", () => guide.showModal());
      guide.addEventListener("close", () => { document.title = "안내 확인됨"; });
      setTimeout(() => password.showModal(), 250);
    });

    await acknowledgeInitialAccountPromptsIfVisible(page);

    await expect(page).toHaveTitle("안내 확인됨");
  });
});

test.describe("생애 첫 접속 계정 안내", () => {
  test("OMR 실사용 순서의 모든 계정 전환은 로그인 폼으로 새 generation을 만든다", async ({ page }) => {
    const tenantCode = "qa-ymath-realuse-omr-account-switch";
    const state = await stubAccountSwitchingApp(page, tenantCode);
    const roles = ["admin", "student", "parent", "admin", "student", "parent"] as const;
    const generations: string[] = [];
    let previousGeneration: string | null = null;

    for (const role of roles) {
      const account = state.accountByRole(role);
      previousGeneration = await loginAccountThroughForm(
        page,
        tenantCode,
        account,
        previousGeneration,
      );
      generations.push(previousGeneration);
    }

    expect(new Set(generations).size).toBe(roles.length);
    expect(state.loginUsernames).toEqual(roles.map((role) => state.accountByRole(role).username));
  });

  test("신규 관리자는 계정 안내를 확인한 뒤 보호 화면 작업을 이어간다", async ({ page }, testInfo) => {
    const tenantCode = "qa-ymath-realuse-admin-first-login";
    const apiState = await stubAuthenticatedApp(page, { role: "admin", tenantCode });

    await gotoAndSettle(page, `${BASE}/workspace/guide`, { timeout: 20_000 });
    const backgroundAction = page.getByRole("button", {
      name: /내 정보·학원 정보·홈페이지·구독/,
    });
    await expect(backgroundAction).toBeVisible();
    await expect(backgroundAction).toBeEnabled();

    const dialog = page.getByRole("dialog", { name: "계정 안내" });
    await expect(dialog).toBeVisible();
    const overlayScreenshot = testInfo.outputPath("admin-first-login-guide-overlay.png");
    await page.screenshot({ path: overlayScreenshot });
    await testInfo.attach("admin-first-login-guide-overlay", {
      path: overlayScreenshot,
      contentType: "image/png",
    });
    expect(apiState.completionCount()).toBe(0);
    const completionResponse = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && response.url().includes("/api/v1/core/me/first-login-guide/complete/")
    ));
    await dialog.getByRole("button", { name: "확인", exact: true }).click();
    expect((await completionResponse).status()).toBe(200);
    await expect(dialog).toBeHidden();
    expect(apiState.completionCount()).toBe(1);

    const refreshedMeResponse = page.waitForResponse((response) => (
      response.request().method() === "GET"
      && response.url().includes("/api/v1/core/me/")
      && !response.url().includes("/first-login-guide/")
    ));
    await page.reload();
    const refreshedMe = await (await refreshedMeResponse).json() as {
      first_login_guide_required?: boolean;
    };
    expect(refreshedMe.first_login_guide_required).toBe(false);
    await expect(dialog).toBeHidden();
    expect(apiState.completionCount()).toBe(1);
    await expect(backgroundAction).toBeVisible();
    await expect(backgroundAction).toBeEnabled();
    await backgroundAction.click();
    await page.getByRole("link", { name: "내 정보·학원 정보·홈페이지·구독 화면 열기" }).click();
    await expect(page).toHaveURL(/\/workspace\/settings\/profile$/);
    expect(apiState.completionCount()).toBe(1);
  });

  test("개발 배포 실사용 로그인은 일회성 계정 안내를 확인한 뒤 계속한다", async ({ page }) => {
    const tenantCode = "qa-ymath-realuse-first-login-guide";
    const apiState = await stubAuthenticatedApp(page, { role: "student", tenantCode });

    await gotoAndSettle(page, `${BASE}/student/guide`, { timeout: 20_000 });
    await dismissDevelopmentFirstLoginGuide(page, tenantCode, "development");

    await expect(page.getByRole("dialog", { name: "계정 안내" })).not.toBeVisible();
    expect(apiState.completionCount()).toBe(1);
  });

  test("학생은 아이디와 권유형 안내를 한 번 확인하고 다시 보지 않는다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem("hakwonplus:student-theme-mode", "dark");
    });
    const apiState = await stubAuthenticatedApp(page, { role: "student" });

    await gotoAndSettle(page, `${BASE}/student/guide`, { timeout: 20_000 });

    const dialog = page.getByRole("dialog", { name: "계정 안내" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "확인", exact: true })).toBeFocused();
    await expect(dialog.getByText("dlehdgnl0728", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "계정 안내" })).toHaveCSS("font-size", "16px");
    await expect(dialog.getByRole("button", { name: "계정 안내 닫기" })).toHaveCSS("height", "44px");
    await expect(dialog.getByRole("button", { name: "확인", exact: true })).toHaveCSS("height", "44px");
    await expect(dialog.getByText("필요할 때 내 정보에서 언제든 변경할 수 있습니다.")).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await testInfo.attach("student-dark-390-first-login-guide", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await dialog.getByRole("button", { name: "확인", exact: true }).click();

    await expect(dialog).not.toBeVisible();
    expect(apiState.completionCount()).toBe(1);

    await page.reload();
    await expect(dialog).not.toBeVisible();
    expect(apiState.completionCount()).toBe(1);
  });

  test("학부모의 내 정보 버튼은 안내를 완료하고 학생 프로필로 이동한다", async ({ page }) => {
    const apiState = await stubAuthenticatedApp(page, { role: "parent" });

    await gotoAndSettle(page, `${BASE}/student/guide`, { timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "계정 안내" });
    await dialog.getByRole("button", { name: "내 정보 열기" }).click();

    await expect(page).toHaveURL(/\/student\/profile$/);
    await expect(dialog).not.toBeVisible();
    expect(apiState.completionCount()).toBe(1);
  });

  test("선생 모바일 화면의 내 정보 버튼은 모바일 설정으로 이동한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const apiState = await stubAuthenticatedApp(page, { role: "teacher" });

    await gotoAndSettle(page, `${BASE}/workspace/mobile/guide`, { timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "계정 안내" });
    await testInfo.attach("teacher-1366-first-login-guide", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: "내 정보 열기" }).click();

    await expect.poll(apiState.completionCount).toBe(1);
    await expect(page).toHaveURL(/\/workspace\/mobile\/settings$/);
    await expect(dialog).not.toBeVisible();
    expect(apiState.completionCount()).toBe(1);
  });

  test("이미 확인한 계정에는 안내를 표시하지 않는다", async ({ page }) => {
    await stubAuthenticatedApp(page, { role: "staff", required: false });

    await gotoAndSettle(page, `${BASE}/workspace/mobile/guide`, { timeout: 20_000 });

    await expect(page.getByRole("dialog", { name: "계정 안내" })).not.toBeVisible();
  });

  test("완료 저장이 실패하면 안내와 재시도 가능한 오류를 유지한다", async ({ page }) => {
    const apiState = await stubAuthenticatedApp(page, {
      role: "owner",
      completionStatus: 503,
    });

    await gotoAndSettle(page, `${BASE}/workspace/guide`, { timeout: 20_000 });
    const dialog = page.getByRole("dialog", { name: "계정 안내" });
    await dialog.getByRole("button", { name: "확인", exact: true }).click();

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveText(
      "안내 확인을 저장하지 못했습니다. 다시 시도해 주세요.",
    );
    expect(apiState.completionCount()).toBe(1);
  });
});

test.describe("업무별 AtoZ 가이드", () => {
  const cases = [
    { role: "admin" as const, path: "/workspace/guide", topic: "homework", title: "과제 배정·제출 확인·평가", query: "자동 배정", target: "/workspace/lectures" },
    { role: "student" as const, path: "/student/guide", topic: "submit-assignment", title: "과제 사진·동영상 제출", query: "실패한 파일", target: "/student/submit/assignment" },
    { role: "student" as const, path: "/student/guide", topic: "wrong-notes", title: "틀린 번호 제출과 수정", query: "오답노트 전부정답", target: "/student/submit/wrong-notes" },
    { role: "teacher" as const, path: "/workspace/mobile/guide", topic: "attendance", title: "모바일 출결 입력", query: "스와이프", target: "/workspace/mobile/classes" },
  ];

  for (const [role, path, width] of [
    ["admin", "/workspace/guide", 1366],
    ["admin", "/workspace/guide", 1100],
    ["teacher", "/workspace/mobile/guide", 390],
  ] as const) {
    test(`${role} ${width}px 그림책 이동과 두 PDF 다운로드`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await stubAuthenticatedApp(page, { role, required: false });
      await gotoAndSettle(page, BASE + path);
      const handbook = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
      await expect(handbook.getByRole("heading", { name: "학생 한 명 등록하기" })).toBeVisible();
      await expect.poll(() => handbook.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      const figure = handbook.locator("figure");
      const steps = handbook.getByRole("list").filter({ hasText: "동명이인이 있으면" });
      const figureBox = await figure.boundingBox();
      const stepsBox = await steps.boundingBox();
      expect(figureBox).toBeTruthy();
      expect(stepsBox).toBeTruthy();
      if (role === "admin") {
        expect(stepsBox!.x).toBeGreaterThanOrEqual(figureBox!.x + figureBox!.width);
        await expect(handbook.getByRole("link", { name: "학생 메뉴 열기 (새 탭)" })).toBeInViewport();
        await expect(handbook.getByRole("link", { name: "등록 완료 화면 보기 (새 탭)" })).toBeInViewport();
      } else {
        expect(stepsBox!.y).toBeGreaterThanOrEqual(figureBox!.y + figureBox!.height);
      }
      await testInfo.attach(`handbook-${role}-${width}`, {
        body: await handbook.screenshot({ path: testInfo.outputPath("handbook.png") }), contentType: "image/png",
      });
      const search = page.getByRole("searchbox", { name: "어떤 작업이 필요한가요?" });
      await handbook.getByRole("button", { name: "업무 검색", exact: true }).click();
      await expect(search).toBeFocused();
      await expect(search).toBeInViewport();
      if (width === 390) {
        const caption = await figure.locator("figcaption").boundingBox();
        const image = await figure.locator("img").boundingBox();
        expect(caption!.y + caption!.height).toBeLessThanOrEqual(image!.y);
      }
      await handbook.getByRole("button", { name: "다음 쪽 →" }).click();
      await expect(handbook.getByRole("heading", { name: "첫 강의 만들기" })).toBeFocused();
      await handbook.getByRole("button", { name: "학생앱 가이드", exact: true }).click();
      await expect(handbook.getByRole("link", { name: /메뉴 열기 \(새 탭\)/ })).toHaveCount(0);
      await handbook.getByRole("button", { name: "다음 쪽 →" }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(handbook.getByRole("heading", { name: "교실 QR로 출석하기" })).toBeVisible();
      await expect(handbook.getByRole("img")).toBeVisible();
      for (const id of ["학생앱 가이드", "선생님용 가이드"]) {
        await handbook.getByRole("button", { name: id, exact: true }).click();
        const link = handbook.getByRole("link", { name: id + " PDF 다운로드" });
        const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
        expect(download.suggestedFilename()).toMatch(/가이드\.pdf$/);
        const saved = testInfo.outputPath(id + ".pdf");
        await download.saveAs(saved);
        expect((await readFile(saved)).subarray(0, 5).toString()).toBe("%PDF-");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }


  for (const [role, path, width] of [
    ["admin", "/workspace/guide", 1366],
    ["teacher", "/workspace/mobile/guide", 390],
  ] as const) {
    test(`${role} ${width}px 운영서 개선 여정 · 첫 출결 다섯 단계와 학부모 바로가기`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubAuthenticatedApp(page, { role, required: false });
      await gotoAndSettle(page, BASE + path + "?handbook=teacher&chapter=homework&sheet=2");
      const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
      await book.getByRole("navigation", { name: "추천 읽기 순서" })
        .getByRole("button", { name: "첫 출결까지 5단계", exact: true }).click();

      const contents = book.getByRole("navigation", { name: "선생님용 가이드 목차", exact: true });
      if (width === 390) {
        const mobileTasks = contents.getByRole("combobox", { name: "이 단원의 업무" });
        await expect(mobileTasks.locator('optgroup[label="첫 출결까지 · 5단계"] option')).toHaveCount(5);
      } else {
        await expect(contents.getByText("첫 출결까지 · 5단계", { exact: true })).toBeVisible();
        await expect(contents.getByText("수업에 필요할 때 · 과제·시험·알림톡", { exact: true })).toBeVisible();
      }
      const tasks = [
        { title: "학생 한 명 등록하기", result: "등록 완료 화면 보기" },
        { title: "첫 강의 만들기" },
        { title: "학생을 강의에 추가하기", result: "반 명단에 들어간 학생 보기" },
        { title: "첫 차시와 출석부 준비하기", result: "오늘 출석부에 들어간 학생 보기" },
        { title: "수업 중 출결 기록하기" },
      ];
      for (const [index, task] of tasks.entries()) {
        if (index > 0) await book.getByRole("button", { name: "다음 쪽 →" }).click();
        await expect(book.getByRole("heading", { name: task.title, exact: true })).toBeFocused();
        await expect(book.getByRole("navigation", { name: "가이드 쪽 이동" })).toContainText(`${index + 1} / 9쪽`);
        await expect.poll(() => book.locator("figure img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        if (task.result) await expect(book.getByRole("link", { name: task.result + " (새 탭)", exact: true })).toBeVisible();
        if (task.title === "첫 차시와 출석부 준비하기") await expect(book.locator("video")).toHaveCount(0);
      }
      await expect(book.locator("summary").filter({ hasText: "첫 출결 전체 과정" })).toBeVisible();
      if (role === "admin") {
        for (let i = 5; i < 9; i++) await book.getByRole("button", { name: "다음 쪽 →" }).click();
        await expect(book.getByRole("link", { name: "메시지 메뉴 열기 (새 탭)" })).toHaveAttribute("href", "/workspace/message/log");
      }
      await verifyParentHandbookShortcut(book);
      await expect(book.getByRole("combobox", { name: "업무별 목차" })).toHaveValue("student-view");
      expect(new URL(page.url()).searchParams.get("sheet")).toBe("16");
    });

    test(`${role} ${width}px 운영서 개선 여정 · 채점 분기와 모바일 전후 화면`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await stubAuthenticatedApp(page, { role, required: false });
      await gotoAndSettle(page, BASE + path + "?handbook=teacher&chapter=exams&sheet=9");
      const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
      const related = book.getByRole("navigation", { name: "함께 볼 업무", exact: true });
      await expect(book.getByRole("heading", { name: "제출물 검토와 직접 채점", exact: true })).toBeVisible();
      const pager = book.getByRole("navigation", { name: "가이드 쪽 이동" });
      await expect(pager).toContainText("답안 채점");
      await expect(pager).toContainText("9 / 25쪽");
      await expect(pager.getByRole("button", { name: "← 이전 쪽", exact: true })).toHaveAttribute("title", /답안 점검하기/);
      if (width === 390) {
        const pages = book.getByRole("combobox", { name: "이 단원의 업무" });
        await expect(pages.locator("optgroup")).toHaveCount(3);
        await expect(pages.locator('optgroup[label="답안 채점"] option')).toHaveCount(12);
      }
      const essay = "서술형 부분점수를 입력하고 성적 확정하기";
      await expect(related.getByRole("button", { name: essay, exact: true })).toBeVisible();
      for (const [title, sheet] of [
        ["미입력 문항 확인", "12"], [essay, "20"], ["성적표에 반영된 결과를 확인합니다", "18"], ["다시 열어 결과 확인", "14"],
      ]) {
        await related.getByRole("button", { name: title, exact: true }).click();
        await expect(book.getByRole("heading", { name: title, exact: true })).toBeFocused();
        expect(new URL(page.url()).searchParams.get("sheet")).toBe(sheet);
        if (title === essay) {
          await expect(book.getByText(/아직 답안을 받지 않은 학생의 칸은 비워 두세요/)).toBeVisible();
          if (width === 390) {
            const heading = book.getByRole("heading", { name: essay, exact: true });
            await expect(heading).toBeInViewport({ ratio: 0.98 });
            expect(await heading.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            const picker = book.getByRole("combobox", { name: "이 단원의 업무", exact: true });
            expect(await picker.evaluate(el => el.clientWidth)).toBeGreaterThan(285);
          } else {
            const current = book.getByRole("navigation", { name: "선생님용 가이드 목차" }).locator('[aria-current="page"]');
            await expect(current).toContainText(essay);
            await expect(current).toBeInViewport({ ratio: 0.95 });
          }
          await pager.getByRole("button", { name: "다음 쪽 →" }).press("Enter");
          await expect(pager).toContainText("성적표와 출력");
          await expect(pager).toContainText("21 / 25쪽");
          await expect(book.getByRole("heading", { name: "성적 입력·결과·출력" })).toBeFocused();
          await page.goBack();
          await expect(pager).toContainText("답안 채점");
          await expect(pager).toContainText("20 / 25쪽");
        }
      }

      await book.getByRole("combobox", { name: "업무별 목차" }).selectOption("mobile");
      const contents = book.getByRole("navigation", { name: "선생님용 가이드 목차", exact: true });
      for (const sample of [
        { title: "모바일 성적 입력과 확인", sheet: 8, before: /기존 점수 70/, result: "다시 연 85점 화면 보기", after: /85\/100/, id: "score" },
        { title: "알림톡 발송 결과와 재확인", sheet: 12, before: /김바다 학부모.+접수 완료/, result: "최종 전달 확인 화면 보기", after: /최종 전달 확인.+확인 시각/, id: "message" },
      ]) {
        if (width === 390) {
          await contents.getByRole("combobox", { name: "이 단원의 업무" }).selectOption({ label: `${sample.sheet}. ${sample.title}` });
        } else {
          await contents.getByRole("button", { name: new RegExp(sample.title) }).click();
        }
        await expect(book.getByRole("heading", { name: sample.title, exact: true })).toBeFocused();
        const before = book.getByRole("img", { name: sample.before });
        const result = book.getByRole("link", { name: sample.result + " (새 탭)", exact: true });
        const after = result.getByRole("img", { name: sample.after });
        for (const photo of [before, after]) {
          await expect(photo).toBeVisible();
          await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(780);
        }
        const [large] = await Promise.all([page.waitForEvent("popup"), result.click()]);
        try {
          await expect.poll(() => large.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(780);
          expect(large.url()).toBe(await result.evaluate((link: HTMLAnchorElement) => link.href));
        } finally { await large.close(); }
        await testInfo.attach(`mobile-guide-${sample.id}-${width}`, { body: await after.screenshot(), contentType: "image/png" });
      }
    });

    test(`${role} ${width}px 운영서 목차·쪽 주소·방문 기록과 단원 PDF`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await stubAuthenticatedApp(page, { role, required: false });
      await gotoAndSettle(page, BASE + path);
      const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });

      const chapters = book.getByRole("combobox", { name: "업무별 목차", exact: true });
      await expect(chapters.locator("option")).toHaveCount(12);
      await expect(book.getByRole("button", { name: "← 이전 쪽" })).toBeDisabled();
      await chapters.selectOption("homework");
      const chapterHeading = book.getByRole("heading", { name: "과제 배정·제출 확인·평가", exact: true });
      await expect(chapterHeading).toBeFocused();
      await book.getByRole("button", { name: "다음 쪽 →" }).click();
      const sheetHeading = book.getByRole("heading", { name: "차시의 과제 열기", exact: true });
      await expect(sheetHeading).toBeFocused();
      const sheetUrl = new URL(page.url());
      expect(sheetUrl.pathname).toBe(path);
      expect(sheetUrl.searchParams.get("handbook")).toBe("teacher");
      expect(sheetUrl.searchParams.get("chapter")).toBe("homework");
      expect(sheetUrl.searchParams.get("sheet")).toBe("2");

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(sheetHeading).toBeVisible();
      await page.goBack();
      await expect(chapterHeading).toBeVisible();
      await page.goForward();
      await expect(sheetHeading).toBeVisible();

      await book.getByRole("button", { name: "학생앱 가이드", exact: true }).click();
      await expect(sheetHeading).toHaveCount(0);
      await gotoAndSettle(page, sheetUrl.href);
      await expect(sheetHeading).toBeVisible();
      if (width === 390) {
        const sheets = book.getByRole("combobox", { name: "이 단원의 업무", exact: true });
        await expect(sheets).toHaveValue("1");
        await expect(sheets.locator("option").first()).toHaveText("1. 과제 배정·제출 확인·평가");
      } else {
        const selected = book.getByRole("navigation", { name: /목차/ }).getByRole("button", { name: /차시의 과제 열기/ });
        await expect(selected).toHaveAttribute("aria-current", "page");
      }

      await chapters.selectOption("exams");
      await book.getByRole("button", { name: "← 이전 단원" }).click();
      await expect(chapters).toHaveValue("homework");
      const lastSheet = page.url();
      await book.getByRole("button", { name: "다음 단원 →" }).click();
      await expect(chapters).toHaveValue("exams");
      await page.goBack();
      await expect(page).toHaveURL(lastSheet);
      const pdf = book.getByRole("link", { name: "과제와 제출물 편 PDF 다운로드", exact: true });
      const [download] = await Promise.all([page.waitForEvent("download"), pdf.click()]);
      expect(download.suggestedFilename()).toBe("학원플러스_과제와 제출물_가이드.pdf");
      const saved = testInfo.outputPath("homework.pdf");
      await download.saveAs(saved);
      const downloaded = await readFile(saved);
      expect(downloaded.subarray(0, 5).toString()).toBe("%PDF-");
      const chapterPdf = await readFile("src/shared/ui/guide/documents/chapters/homework.pdf");
      expect(downloaded.equals(chapterPdf)).toBe(true);
      await chapters.selectOption("student-view");
      const parentTask = "학부모에게 자녀 선택 안내하기";
      if (width === 390) {
        const sheets = book.getByRole("combobox", { name: "이 단원의 업무", exact: true });
        await sheets.selectOption({ label: "15. " + parentTask });
      } else {
        await book.getByRole("button", { name: new RegExp(parentTask) }).click();
      }
      await expect(book.getByRole("heading", { name: parentTask })).toBeFocused();
      await book.getByRole("button", { name: "다음 쪽 →" }).click();
      await expect(book.getByRole("heading", { name: "학부모가 알림톡에서 주간 리포트 읽기" })).toBeFocused();
      await expect(book.getByRole("button", { name: "다음 쪽 →" })).toBeDisabled();
      await expect.poll(() => book.locator("figure img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await testInfo.attach("학부모 리포트 안내", { body: await book.screenshot({ path: testInfo.outputPath("parent-guide.png") }), contentType: "image/png" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });

    test(`${role} ${width}px 운영서 그림·시연 오류 후 글 읽기와 자막 재생 복구`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await stubAuthenticatedApp(page, { role, required: false });
      let imageAvailable = false;
      let videoAvailable = false;
      await page.route(/\/guide-media\/create-homework-[^/]+\/02\.jpg(?:\?.*)?$/, route => (
        imageAvailable ? route.continue() : route.fulfill({ status: 503, headers: { "Cache-Control": "no-store" } })
      ));
      await page.route(/\/guide-media\/create-homework-[^/]+\/walkthrough\.mp4(?:\?.*)?$/, route => (
        videoAvailable ? route.continue() : route.fulfill({ status: 503, headers: { "Cache-Control": "no-store" } })
      ));
      await gotoAndSettle(page, `${BASE}${path}?handbook=teacher&chapter=homework&sheet=3`);
      const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
      await expect(book.getByRole("heading", { name: "제목과 평가 기준 입력", exact: true })).toBeVisible();
      const instruction = book.getByRole("listitem").filter({ hasText: "만점과 통과 기준의 단위" });
      const retryImage = book.getByRole("button", { name: "그림 다시 보기" });
      await expect(retryImage).toBeVisible();
      await expect(instruction).toBeVisible();
      const demo = book.locator("details").filter({ hasText: "짧은 시연 보기" });
      await demo.locator("summary").click();
      const video = demo.locator("video");
      await video.evaluate((element: HTMLVideoElement) => { void element.play().catch(() => {}); });
      const retryVideo = demo.getByRole("button", { name: "영상 다시 불러오기" });
      await expect(retryVideo).toBeVisible();
      await expect(instruction).toBeVisible();
      await expect(retryImage).toBeVisible();

      imageAvailable = true;
      await retryImage.click();
      await expect.poll(() => book.locator("figure img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      videoAvailable = true;
      await retryVideo.click();
      await expect(video.locator('track[kind="captions"][srclang="ko"]')).toHaveAttribute("label", "한국어 설명");
      await video.scrollIntoViewIfNeeded();
      await video.evaluate((element: HTMLVideoElement) => {
        element.textTracks[0].mode = "showing";
        return element.play();
      });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.3);
      await video.evaluate((element: HTMLVideoElement) => { element.pause(); element.currentTime = 1; });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => {
        const active = element.textTracks[0].activeCues?.[0] as VTTCue | undefined;
        return active?.text ?? "";
      })).toContain("차시의 과제 열기");
      await testInfo.attach(`handbook-captions-${role}-${width}`, { body: await video.screenshot(), contentType: "image/png" });
      await expect(book.getByRole("button", { name: "다음 쪽 →" })).toBeEnabled();
    });
  }

  for (const scenario of cases) {
    for (const width of [390, 1366]) {
      test(`${scenario.role} ${scenario.topic} ${width}px 검색 → 안내 → 복구 → 새로고침 → 다음 안내`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        if (scenario.role === "student" && width === 390) {
          await page.addInitScript(() => localStorage.setItem("hakwonplus:student-theme-mode", "dark"));
        }
        await stubAuthenticatedApp(page, { role: scenario.role, required: false });
        await gotoAndSettle(page, BASE + scenario.path);
        const imageReader = page.getByRole("region", { name: "기능 둘러보기", exact: true });
        if (scenario.role !== "student") {
          await page.getByText("알림톡·영상·엑셀·정오표 상세 설명서", { exact: true }).click();
          await expect(imageReader).toBeVisible();
          await imageReader.getByRole("button", { name: "다음 쪽 →" }).click();
          await expect(imageReader.getByLabel("설명서 페이지")).toHaveValue("2");
          await page.reload();
          await expect(imageReader.getByLabel("설명서 페이지")).toHaveValue("2");
        } else {
          await expect(imageReader).toHaveCount(0);
        }
        const search = page.getByRole("searchbox", { name: "어떤 작업이 필요한가요?" });
        await expect(search).toBeVisible();
        await testInfo.attach(`guide-overview-${scenario.role}-${width}`, {
          body: await page.screenshot(), contentType: "image/png",
        });
        await search.fill(scenario.query);
        await page.getByRole("navigation", { name: "주요 기능 이용 순서" })
          .getByRole("button", { name: new RegExp(scenario.title) }).press("Enter");
        await expect(search).toHaveValue(scenario.query);
        await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(scenario.query);
        const article = page.getByRole("article");
        await expect(article.getByRole("heading", { level: 2, name: scenario.title })).toBeFocused();
        await expect(page).toHaveURL(new RegExp(`topic=${scenario.topic}`));
        await expect(article.getByRole("heading", { name: "시작 전에", exact: true })).toBeVisible();
        await expect(article.getByRole("heading", { name: "여기까지 확인하면 완료", exact: true })).toBeVisible();
        const recovery = article.locator("section").filter({ hasText: "막혔을 때" }).locator("details").first();
        await recovery.locator("summary").click();
        await expect(recovery.locator("p")).toBeVisible();
        const action = article.getByRole("link", { name: scenario.title + " 화면 열기" });
        await expect(action).toHaveAttribute("href", scenario.target);
        await assertInteractiveSurface(page, article, action);
        await captureGuideEvidence(article, action, testInfo, `guide-${scenario.role}-${width}`);

        await page.reload();
        await expect(search).toHaveValue(scenario.query);
        await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText(scenario.title);
        await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toBeFocused();
        await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toBeInViewport();
        const next = page.getByRole("region", { name: "다음 이용 흐름" }).getByRole("button").first();
        await next.click();
        await expect(page.getByRole("article").getByRole("heading", { level: 2 })).not.toHaveText(scenario.title);
        await page.goBack();
        await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText(scenario.title);
        await expect(search).toHaveValue(scenario.query);
        await page.getByRole("button", { name: "목차로 돌아가기" }).click();
        await expect(page.getByRole("navigation", { name: "주요 기능 이용 순서" })).toBeFocused();
        await expect(search).toHaveValue(scenario.query);
        await expect(page.getByRole("article")).toHaveCount(0);
      });
    }
  }

  test("1100px 분류·키보드 탐색과 빈 검색 복구", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await stubAuthenticatedApp(page, { role: "admin", required: false });
    await gotoAndSettle(page, BASE + "/workspace/guide");
    const category = page.getByRole("button", { name: "학습·평가", exact: true });
    await category.click();
    await expect(category).toHaveAttribute("aria-pressed", "true");
    const firstTopic = page.getByRole("navigation", { name: "주요 기능 이용 순서" })
      .getByRole("button", { name: /시험 생성·답안·응시 대상/ });
    await firstTopic.focus();
    await expect(firstTopic).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toBeFocused();
    await assertInteractiveSurface(page, page.getByRole("article"), page.getByRole("article").getByRole("link").first());
    await page.getByRole("searchbox").fill("존재하지않는안내123");
    await expect(page.getByText("일치하는 안내가 없습니다.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "검색 초기화", exact: true }).click();
    await expect(page.getByRole("searchbox")).toHaveValue("");
    await expect(page.getByRole("button", { name: "전체", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("navigation", { name: "주요 기능 이용 순서" }).getByRole("button").first()).toBeVisible();
  });

  test("학부모는 자녀 범위 안내를 읽고 잘못된 안내 주소에서 복구한다", async ({ page }) => {
    await stubAuthenticatedApp(page, { role: "parent", required: false });
    await gotoAndSettle(page, BASE + "/student/guide?topic=daily-routine");
    await expect(page.getByRole("article").getByRole("heading", { name: "학부모는 자녀 확인" })).toBeVisible();
    await gotoAndSettle(page, BASE + "/student/guide?topic=missing-topic");
    await expect(page.getByText("이 안내를 찾을 수 없거나 현재 계정에서 이용할 수 없습니다.")).toBeVisible();
    await page.getByRole("button", { name: "전체 가이드 보기" }).click();
    await expect(page).not.toHaveURL(/topic=/);
    await expect(page.getByRole("button", { name: "첫 단계부터 시작" })).toBeVisible();
  });

  test("직원 관리 권한 조회가 끝나면 직접 연결한 안내를 보여준다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await stubAuthenticatedApp(page, { role: "admin", required: false });
    let releaseStaff!: () => void;
    const staffReady = new Promise<void>((resolve) => { releaseStaff = resolve; });
    await page.route("**/api/v1/staffs/me/", async (route) => {
      await staffReady;
      await route.fulfill({ json: { is_payroll_manager: true } });
    });
    await page.goto(BASE + "/workspace/guide?topic=staff");
    try {
      await expect(page.getByText("이 안내를 찾을 수 없거나 현재 계정에서 이용할 수 없습니다.")).toBeVisible();
      await expect(page.getByRole("article")).toHaveCount(0);
    } finally {
      releaseStaff();
    }
    const heading = page.getByRole("article").getByRole("heading", { level: 2 });
    await expect(heading).toHaveText("직원 계정·근태·비용·월마감");
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(page.getByRole("article").getByRole("link", { name: /화면 열기/ })).toHaveAttribute("href", "/workspace/staff");
  });

  test("일반 교직원에게 권한 밖 수납·직원 바로가기를 제공하지 않는다", async ({ page }) => {
    await stubAuthenticatedApp(page, { role: "staff", required: false });
    await gotoAndSettle(page, BASE + "/workspace/guide?topic=fees");
    await expect(page.getByText("이 안내를 찾을 수 없거나 현재 계정에서 이용할 수 없습니다.")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "주요 기능 이용 순서" }).getByRole("button", { name: /수납 비목|직원 계정/ })).toHaveCount(0);
  });
});
