import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

test("학원플러스 PC 로그인은 키보드 제출과 오류 복구 중 입력 위치를 유지한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await stubLoginBootstrap(page, "hakwonplus");
  let attempts = 0;
  let release!: () => void;
  const responseGate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/token/", async (route) => {
    attempts++;
    await responseGate;
    await route.fulfill({ status: 401, json: { detail: "Invalid credentials" } });
  });
  await gotoAndSettle(page, `${BASE}/login/hakwonplus`);
  const username = page.getByTestId("login-username");
  const password = page.getByTestId("login-password");
  const submit = page.getByTestId("login-submit");
  const alert = page.getByRole("form").getByRole("alert");
  await expect(username).toBeFocused();
  const initialTop = await submit.evaluate((button) => button.getBoundingClientRect().top);
  await page.keyboard.press("Enter");
  await expect(username).toHaveAccessibleDescription("아이디 또는 학부모 휴대폰 번호를 입력해 주세요.");
  await username.fill("synthetic-account");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(password).toHaveAccessibleDescription("비밀번호를 입력해 주세요.");
  expect(attempts).toBe(0);
  await password.fill("synthetic-input");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "비밀번호 보기" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(submit).toBeDisabled();
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  release();
  await expect(alert).toHaveText("아이디 또는 비밀번호가 올바르지 않습니다.");
  await expect(password).toBeFocused();
  expect(await submit.evaluate((button) => button.getBoundingClientRect().top)).toBeCloseTo(initialTop, 0);
  await page.keyboard.type("corrected");
  await expect(password).toHaveValue("corrected");
  await expect(username).toHaveValue("synthetic-account");
  await expect(alert).toHaveCount(0);
  expect(attempts).toBe(1);
});

for (const width of [390, 1366]) {
  test(`가입 입력 보존과 중복 확인 응답 순서를 지킨다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubLoginBootstrap(page, "hakwonplus");
    let releaseOld: (() => void) | undefined;
    const oldResponse = new Promise<void>((resolve) => { releaseOld = resolve; });
    await page.route("**/api/v1/students/registration_requests/check_duplicate/**", async (route) => {
      if (route.request().postDataJSON()?.username === "old-id") {
        await oldResponse;
        return route.fulfill({ json: { username: { available: false, reason: "이전 아이디 중복" } } });
      }
      return route.fulfill({ json: { username: { available: true } } });
    });
    await gotoAndSettle(page, `${BASE}/login/hakwonplus`);
    const logo = page.locator('[data-auth-part="brand-artwork"] img');
    await expect(logo).toHaveAttribute("src", "/tenants/hakwonplus/logo.png?v=20261119");
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const logoBox = (await logo.boundingBox())!;
    const panelBox = (await page.locator('[data-auth-part="login-panel"]').boundingBox())!;
    expect(logoBox.y + logoBox.height).toBeLessThanOrEqual(panelBox.y);
    expect(logoBox.x).toBeGreaterThanOrEqual(panelBox.x - 1);
    expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
    expect(panelBox.width).toBeLessThanOrEqual(440);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const trigger = page.getByRole("button", { name: "회원가입", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "학생 회원가입" });
    await expect(dialog.locator("#signup-name")).toBeFocused();
    const close = dialog.getByRole("button", { name: "닫기", exact: true });
    const help = dialog.getByRole("button", { name: "회원가입 안내 보기", exact: true });
    const touchLayout = await page.evaluate(() => matchMedia("(max-width: 1023px), (pointer: coarse)").matches);
    const controlHeight = touchLayout ? "44px" : "40px";
    await expect(close).toHaveCSS("height", "44px");
    await expect(help).toHaveCSS("height", touchLayout ? "44px" : "32px");
    const gender = dialog.getByRole("button", { name: "남", exact: true });
    await expect(gender).toHaveCSS("height", controlHeight);
    await expect(gender.locator("..")).toHaveCSS("height", controlHeight);
    for (const control of [
      dialog.locator("#signup-name"),
      dialog.getByLabel("휴대전화 앞 4자리"),
      dialog.getByLabel("휴대전화 뒤 4자리"),
      dialog.getByRole("button", { name: "가입 신청", exact: true }),
      dialog.getByRole("button", { name: "취소", exact: true }),
    ]) await expect(control).toHaveCSS("height", controlHeight);
    await expect(dialog.getByLabel("휴대전화 앞 4자리")).toHaveCSS("font-size", touchLayout ? "16px" : "14px");
    if (width === 390) await expect(trigger).toHaveCSS("min-height", "44px");
    await help.click();
    await expect(dialog.locator("#signup-guide-panel")).toBeVisible();
    await help.click();
    await expect(dialog.locator("#signup-guide-panel")).toHaveCount(0);
    await dialog.locator("#signup-name").fill("입력 보존 학생");
    await dialog.locator("#signup-username").fill("old-id");
    const oldRequest = page.waitForRequest((request) => request.url().includes("check_duplicate") && request.postDataJSON()?.username === "old-id");
    await dialog.locator("#signup-pw").focus();
    await oldRequest;
    await dialog.locator("#signup-username").fill("new-id");
    await dialog.locator("#signup-pw").focus();
    await expect(dialog.getByText("사용 가능한 아이디입니다.")).toBeVisible();
    const oldFinished = page.waitForResponse((response) => response.url().includes("check_duplicate") && response.request().postDataJSON()?.username === "old-id");
    releaseOld?.();
    await oldFinished;
    await expect(dialog.getByText("이전 아이디 중복")).toHaveCount(0);
    await expect(dialog.getByText("사용 가능한 아이디입니다.")).toBeVisible();
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`signup-form-${width}.png`) });
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const discard = page.getByRole("alertdialog", { name: "가입 작성을 그만둘까요?" });
    await discard.getByRole("button", { name: "계속 작성" }).click();
    await expect(dialog.locator("#signup-name")).toHaveValue("입력 보존 학생");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await discard.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

function textContrast(foreground: number[], background: number[]) {
  const luminance = (rgb: number[]) => rgb.slice(0, 3).reduce((sum, value, index) => {
    const channel = value / 255;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
  const values = [luminance(foreground), luminance(background)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

function rgbValues(color: string) {
  return color.match(/[\d.]+/g)!.map(Number);
}

async function stubLoginBootstrap(page: Page, tenantCode: string) {
  await page.route("**/api/v1/core/program/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode,
        display_name: tenantCode,
        ui_config: { login_title: tenantCode, logo_url: tenantCode === "hakwonplus" ? "/tenants/hakwonplus/logo.png?v=20260727" : undefined },
        feature_flags: {},
        is_active: true,
      }),
    });
  });
  await page.route("**/api/v1/core/landing/has-published/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ has_published: false }),
    });
  });
}

for (const tenantCode of ["godmin", "tchul"] as const) {
  test(`${tenantCode} 로그인은 유지하고 회원가입 진입은 숨긴다`, async ({ page }) => {
    await stubLoginBootstrap(page, tenantCode);

    await gotoAndSettle(page, `${BASE}/login/${tenantCode}`, { timeout: 20_000 });

    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(page.getByTestId("login-password")).toBeVisible();
    await expect(page.getByTestId("login-submit")).toBeVisible();
    await expect(page.getByRole("button", { name: "아이디 찾기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "비밀번호 찾기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "회원가입", exact: true })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "학생 회원가입" })).toHaveCount(0);
  });
}

test("회원가입 사용 테넌트는 기존 진입과 모달을 유지한다", async ({ page }) => {
  await stubLoginBootstrap(page, "hakwonplus");
  await gotoAndSettle(page, `${BASE}/login/hakwonplus`, { timeout: 20_000 });

  await page.getByRole("button", { name: "회원가입", exact: true }).click();

  await expect(page.getByRole("dialog", { name: "학생 회원가입" })).toBeVisible();
});

async function openFilledSignup(page: Page) {
  await stubLoginBootstrap(page, "hakwonplus");
  await page.route("**/api/v1/students/registration_requests/check_duplicate/", (route) =>
    route.fulfill({ json: { username: { available: true }, phone: { available: true } } }),
  );
  await gotoAndSettle(page, `${BASE}/login/hakwonplus`, { timeout: 20_000 });
  await page.getByRole("button", { name: "회원가입", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 회원가입" });
  await dialog.locator("#signup-name").fill("가입검증학생");
  await dialog.getByRole("button", { name: "남", exact: true }).click();
  await dialog.locator("#signup-username").fill("signup-feedback-mock");
  await dialog.locator("#signup-pw").fill("Local-mock-only-0913!");
  await dialog.locator("#signup-pw-confirm").fill("Local-mock-only-0913!");
  await dialog.getByLabel("휴대전화 앞 4자리").fill("0000");
  await dialog.getByLabel("휴대전화 뒤 4자리").fill("0913");
  await dialog.getByLabel("학부모 연락처 앞 4자리").fill("0000");
  await dialog.getByLabel("학부모 연락처 뒤 4자리").fill("0914");
  await dialog.locator("#signup-high").fill("검증고등학교");
  await dialog.locator("#signup-grade").selectOption("1");
  if (await dialog.locator("#signup-origin").isVisible()) {
    await dialog.locator("#signup-origin").fill("검증중학교");
  }
  await dialog.locator("#signup-address").fill("로컬 모의 검증 주소");
  return dialog;
}

async function submitSignupWithParentPhone(page: Page) {
  const dialog = page.getByRole("dialog", { name: "학생 회원가입" });
  await dialog.getByRole("button", { name: "가입 신청", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "가입 신청 최종 확인" });
  await confirmation.getByRole("radio", { name: "전화번호 뒤 4자리", exact: true }).check();
  await confirmation.getByRole("button", { name: "가입 신청", exact: true }).click();
}

for (const width of [390, 1366]) {
  test(`학부모와 같은 번호는 중복 조회에서 제외하고 이전 조회 결과를 무시한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    const dialog = await openFilledSignup(page);
    const phone = dialog.getByLabel("휴대전화 뒤 4자리");
    const parent = dialog.getByLabel("학부모 연락처 뒤 4자리");
    const shared = "같은 번호는 학부모 연락처로만 사용합니다.";
    const available = "사용 가능한 전화번호입니다.";
    await expect(phone).toHaveAccessibleDescription(available);

    const checked: string[] = [];
    let release!: () => void;
    const oldResponse = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/v1/students/registration_requests/check_duplicate/", async (route) => {
      const number = route.request().postDataJSON()?.phone;
      if (!number) return route.fallback();
      checked.push(number);
      if (checked.length === 1) {
        await oldResponse;
        return route.fulfill({ json: { phone: { available: false, reason: "이전 전화번호 중복" } } });
      }
      return route.fulfill({ json: { phone: { available: true } } });
    });
    try {
      await parent.fill("0913");
      await expect(phone).toHaveAccessibleDescription(shared);
      await expect(parent).toHaveAccessibleDescription(shared);
      await expect(dialog.getByText(available)).toHaveCount(0);
      await phone.focus();
      await phone.blur();
      await parent.fill("0915");
      await expect(dialog.getByText(shared)).toHaveCount(0);
      await expect(dialog.getByText(available)).toHaveCount(0);
      expect(checked).toEqual([]);
      await parent.blur();
      await expect.poll(() => checked).toEqual(["01000000913"]);
      await parent.fill("0913");
      await expect(phone).toHaveAccessibleDescription(shared);
      await phone.fill("0916");
      await phone.blur();
      await expect(phone).toHaveAccessibleDescription(available);
      const finished = page.waitForResponse((response) =>
        response.url().includes("check_duplicate") && response.request().postDataJSON()?.phone === "01000000913",
      );
      release();
      await finished;
    } finally {
      release();
    }
    await expect(dialog.getByText("이전 전화번호 중복")).toHaveCount(0);
    await expect(phone).toHaveAccessibleDescription(available);
    await phone.fill("0913");
    await phone.blur();
    await expect(phone).toHaveAccessibleDescription(shared);
    await expect(phone).not.toHaveAttribute("aria-invalid", "true");
    expect(checked).toEqual(["01000000913", "01000000916"]);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });

  test(`기존 승인 대기와 계정 안내 요청을 구분하고 직접 재시도한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    let submissions = 0;
    let requests = 0;
    let release!: () => void;
    const requestGate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/v1/students/registration_requests/", (route) => {
      submissions += 1;
      return route.fulfill({
        status: 409,
        json: submissions === 1
          ? { code: "registration_pending", detail: "승인 대기 중인 신청이 있습니다. 선생님의 승인을 기다려 주세요." }
          : { code: "already_registered", student_name: "다른가입학생", student_phone: "01000001111" },
      });
    });
    await page.route("**/api/v1/students/send_existing_credentials/", async (route) => {
      requests += 1;
      expect(route.request().method()).toBe("POST");
      expect(route.request().headers()["x-tenant-code"]).toBe("hakwonplus");
      expect(route.request().headers()["authorization"]).toBeUndefined();
      expect(route.request().postDataJSON()).toEqual({ name: "가입검증학생", phone: "01000000913" });
      if (requests === 1) {
        await requestGate;
        return route.fulfill({ status: 400, json: { detail: "요청을 처리하지 못했습니다." } });
      }
      return route.fulfill({ json: { message: "알림톡이 발송되었습니다." } });
    });
    const dialog = await openFilledSignup(page);
    const back = dialog.getByRole("button", { name: "돌아가기", exact: true });
    const request = dialog.getByRole("button", { name: "카카오 알림톡으로 계정 안내 요청", exact: true });
    await expect(dialog.getByText("사용 가능한 아이디입니다.")).toBeVisible();
    await submitSignupWithParentPhone(page);
    const pending = dialog.getByText("승인 대기 중인 신청이 있습니다.");
    await expect(pending).toBeFocused();
    await expect(pending).toBeInViewport({ ratio: 1 });
    await expect(dialog).toContainText("선생님의 승인을 기다려 주세요.");
    await expect(dialog).not.toContainText(/로그인할 수 있습니다|완료되었습니다|알림톡/);
    await expect(request).toHaveCount(0);
    await back.click();
    const username = dialog.locator("#signup-username");
    await expect(username).toBeFocused();
    await expect(username).toHaveValue("signup-feedback-mock");
    await expect(dialog.getByText(/사용 가능한 (아이디|전화번호)입니다/)).toHaveCount(0);
    await expect(dialog.locator("#signup-address")).toHaveValue("로컬 모의 검증 주소");
    await username.fill("signup-edited");
    await submitSignupWithParentPhone(page);
    await expect(request).toBeVisible();
    await expect(dialog).not.toContainText(/다른가입학생|01000001111/);
    expect(requests).toBe(0);
    try {
      await request.click();
      await expect(dialog.getByRole("button", { name: "요청 중..." })).toBeDisabled();
      await expect(back).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
    } finally {
      release();
    }
    await expect(dialog.getByRole("alert")).toBeFocused();
    await expect(dialog.getByRole("alert")).toContainText("다시 요청해 주세요.");
    expect(requests).toBe(1);
    await request.click();
    await expect(dialog.getByText("계정 안내를 요청했습니다.")).toBeFocused();
    await expect(dialog).toContainText("등록 정보와 일치하면");
    await expect(dialog.getByRole("status")).toContainText("알림톡이 오지 않으면");
    await expect(dialog).not.toContainText(/발송되었습니다|발송했습니다|다른가입학생|01000001111/);
    await expect(request).toHaveCount(0);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await back.click();
    await expect(username).toBeFocused();
    await expect(username).toHaveValue("signup-edited");
    expect(submissions).toBe(2);
    expect(requests).toBe(2);
  });

  test(`가입 오류를 해당 입력 옆에서 고치고 중복 계정 안내에서 돌아올 수 있다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    let submissions = 0;
    await page.route("**/api/v1/students/registration_requests/", (route) => {
      submissions += 1;
      const fields = { username: ["이미 사용 중인 아이디입니다."], phone: ["휴대전화 번호를 확인해 주세요."] };
      if (submissions === 1) return route.fulfill({ status: 400, json: width === 390 ? { detail: fields } : fields });
      if (submissions === 2) return route.fulfill({ status: 409, json: { code: "already_registered" } });
      return route.fulfill({ status: 201, json: { id: 915, status: "pending" } });
    });
    const dialog = await openFilledSignup(page);
    const submit = dialog.getByRole("button", { name: "가입 신청", exact: true });
    const name = dialog.locator("#signup-name");
    const username = dialog.locator("#signup-username");
    const phone = dialog.getByLabel("휴대전화 앞 4자리");
    const parent = dialog.getByLabel("학부모 연락처 앞 4자리");

    await page.route("**/api/v1/students/registration_requests/check_duplicate/", (route) => {
      if (route.request().postDataJSON()?.username !== "reserved-signup") return route.fallback();
      return route.fulfill({ json: { username: { available: false, reason: "승인 대기 중인 아이디입니다." } } });
    });
    await username.fill("reserved-signup");
    await username.blur();
    await expect(username).toHaveAccessibleDescription("승인 대기 중인 아이디입니다.");
    await username.fill("signup-feedback-mock");
    await expect(dialog.getByText("승인 대기 중인 아이디입니다.")).toHaveCount(0);

    await name.clear();
    await submit.click();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toHaveAccessibleDescription("이름을 입력해 주세요.");
    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await name.fill("입력검증 학생");
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    await dialog.getByLabel("학부모 연락처 뒤 4자리").fill("12");
    await submit.click();
    await expect(dialog.getByLabel("학부모 연락처 뒤 4자리")).toBeFocused();
    await expect(parent).toHaveAccessibleDescription("학부모 전화번호를 010 뒤 8자리로 입력해 주세요.");
    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await dialog.getByLabel("학부모 연락처 뒤 4자리").fill("0914");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    expect(submissions).toBe(0);

    await submitSignupWithParentPhone(page);
    await expect(username).toBeFocused();
    await expect(username).toHaveAccessibleDescription("이미 사용 중인 아이디입니다.");
    await expect(dialog.getByText("이미 사용 중인 아이디입니다.")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("사용 가능한 아이디입니다.")).toHaveCount(0);
    await username.fill("edited-signup-id");
    await expect(dialog.getByText("이미 사용 중인 아이디입니다.")).toHaveCount(0);
    await expect(phone).toHaveAccessibleDescription("휴대전화 번호를 확인해 주세요.");
    await expect(dialog.getByLabel("휴대전화 뒤 4자리")).toHaveAttribute("aria-invalid", "true");
    await dialog.getByLabel("휴대전화 뒤 4자리").fill("0915");
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    await submitSignupWithParentPhone(page);
    await expect(dialog.getByText("이미 등록된 정보가 있습니다.")).toBeFocused();
    await dialog.getByRole("button", { name: "돌아가기" }).click();
    await expect(username).toBeFocused();
    await expect(username).toHaveValue("edited-signup-id");
    await expect(dialog.locator("#signup-address")).toHaveValue("로컬 모의 검증 주소");
    await username.fill("new-signup-id");
    await submitSignupWithParentPhone(page);
    await expect(dialog.getByText("신청이 완료되었습니다. 승인 후 로그인해 주세요.")).toBeVisible();
    expect(submissions).toBe(3);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });
}

for (const width of [390, 1366]) {
  for (const outcome of ["approved", "pending"] as const) {
    test(`가입 결과 ${outcome} 안내와 로그인 복귀를 구분한다 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const unexpectedApiPaths: string[] = [];
      await page.route("**/api/v1/**", (route) => {
        unexpectedApiPaths.push(new URL(route.request().url()).pathname);
        return route.fulfill({ status: 500, json: { detail: "Unexpected mock API request" } });
      });
      let submissions = 0;
      const chosenParentPassword = " synthetic initial 42 ";
      await page.route("**/api/v1/students/registration_requests/", async (route) => {
        submissions += 1;
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["x-tenant-code"]).toBe("hakwonplus");
        expect(route.request().headers()["authorization"]).toBeUndefined();
        const payload = route.request().postDataJSON();
        expect(payload.password_confirmation === payload.initial_password).toBe(true);
        expect(payload.parent_initial_password_mode).toBe(outcome === "approved" ? "fixed" : "phone_last4");
        if (outcome === "approved") {
          expect(payload.parent_initial_password === chosenParentPassword, "exact parent password survives public signup").toBe(true);
        }
        await route.fulfill({
          status: outcome === "approved" ? 200 : 201,
          json: outcome === "approved" ? { id: 913, name: "가입검증학생" } : { id: 914, status: "pending" },
        });
      });
      const dialog = await openFilledSignup(page);
      await (async () => {
      await dialog.getByRole("button", { name: "가입 신청", exact: true }).click();
      const passwordChoice = page.getByRole("alertdialog", { name: "가입 신청 최종 확인" });
      await expect(passwordChoice.getByRole("radio", { checked: true })).toHaveCount(0);
      await passwordChoice.getByRole("radio", { name: outcome === "approved" ? "직접 입력" : "전화번호 뒤 4자리", exact: true }).check();
      if (outcome === "approved") {
        await passwordChoice.getByLabel("학부모 직접 입력 비밀번호", { exact: true }).fill(chosenParentPassword);
      }
      await passwordChoice.getByRole("button", { name: "가입 신청", exact: true }).click();
    })();
      const message = outcome === "approved"
        ? "가입이 완료되었습니다. 지금 로그인할 수 있습니다."
        : "신청이 완료되었습니다. 승인 후 로그인해 주세요.";
      const status = dialog.getByText(message, { exact: true });
      await expect(status).toBeVisible();
      await expect(dialog.locator("form")).toHaveCount(0);
      const confirmation = dialog.getByRole("button", {
        name: outcome === "approved" ? "로그인하기" : "확인", exact: true,
      });
      await expect(confirmation).toBeVisible();
      // The submitted form and its focused control have been removed.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "닫기", exact: true })).toBeFocused();
      const colors = await dialog.evaluate((element) => {
        const card = getComputedStyle(element.firstElementChild!);
        return {
          surface: card.backgroundColor,
          title: getComputedStyle(element.querySelector("#signup-modal-title")!).color,
          status: getComputedStyle(element.querySelector('[role="status"]')!).color,
        };
      });
      const buttonColors = await confirmation.evaluate((button) => {
        const style = getComputedStyle(button);
        return { text: style.color, background: style.backgroundImage, filter: style.filter };
      });
      const gradientColors = [...buttonColors.background.matchAll(/rgba?\(([^)]+)\)/g)]
        .map((match) => rgbValues(match[1]));
      expect(gradientColors.length).toBeGreaterThanOrEqual(2);
      // The signup-only contrast layer is a uniform translucent first gradient.
      const overlay = gradientColors[0].length === 4 ? gradientColors[0] : null;
      if (overlay) expect(gradientColors[1]).toEqual(overlay);
      const stops = overlay ? gradientColors.slice(2) : gradientColors;
      expect(stops.length).toBeGreaterThanOrEqual(2);
      const brightness = Number(buttonColors.filter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1);
      const contrast = {
        title: textContrast(rgbValues(colors.title), rgbValues(colors.surface)),
        status: textContrast(rgbValues(colors.status), rgbValues(colors.surface)),
        button: Math.min(...stops.map((stop) => textContrast(rgbValues(buttonColors.text),
          stop.slice(0, 3).map((channel, index) => Math.min(255, brightness * (overlay
            ? overlay[index] * overlay[3] + channel * (1 - overlay[3])
            : channel))),
        ))),
      };
      for (const [target, ratio] of Object.entries(contrast)) {
        expect(ratio, `${target} text contrast`).toBeGreaterThanOrEqual(4.5);
      }
      if (outcome === "approved") {
        await expect(dialog.getByText(/승인 후 로그인|승인까지 기다려/)).toHaveCount(0);
      }
      const bounds = { status: await status.boundingBox(), confirmation: await confirmation.boundingBox() };
      for (const box of Object.values(bounds)) {
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(width === 390 ? 844 : 900);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`signup-${outcome}-${width}.png`), fullPage: true });
      await testInfo.attach("signup-result-dom", {
        body: JSON.stringify({ outcome, width, message, bounds, colors, buttonColors, contrast, submissions, evidence: "local route mock; no server persistence" }),
        contentType: "application/json",
      });
      await confirmation.click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("login-username")).toBeVisible();
      await expect(page.getByTestId("login-password")).toBeVisible();
      await page.getByRole("button", { name: "회원가입", exact: true }).click();
      await expect(dialog.locator("#signup-name")).toHaveValue("");
      await expect(dialog.getByText(message, { exact: true })).toHaveCount(0);
      expect(submissions).toBe(1);
      expect(unexpectedApiPaths).toEqual([]);
    });
  }
}

for (const response of [
  { name: "승인 실패", status: 503, json: { detail: "가입 승인 처리를 완료하지 못했습니다." }, error: "가입 승인 처리를 완료하지 못했습니다." },
  { name: "불완전한 성공 응답", status: 200, json: {}, error: "가입 처리 결과를 확인하지 못했습니다." },
]) {
  test(`${response.name} 시 완료 안내 없이 입력을 보존하고 재시도할 수 있다`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let submissions = 0;
    await page.route("**/api/v1/**", (route) => route.fulfill({ status: 500, json: { detail: "Unexpected mock API request" } }));
    await page.route("**/api/v1/students/registration_requests/", (route) => {
      submissions += 1;
      return route.fulfill(submissions === 1
        ? { status: response.status, json: response.json }
        : { status: 200, json: { id: 913, name: "가입검증학생" } });
    });
    const dialog = await openFilledSignup(page);
    await (async () => {
      await dialog.getByRole("button", { name: "가입 신청", exact: true }).click();
      const passwordChoice = page.getByRole("alertdialog", { name: "가입 신청 최종 확인" });
      await expect(passwordChoice.getByRole("radio", { checked: true })).toHaveCount(0);
      await passwordChoice.getByRole("radio", { name: "전화번호 뒤 4자리", exact: true }).check();
      await passwordChoice.getByRole("button", { name: "가입 신청", exact: true }).click();
    })();
    await expect(dialog.getByRole("alert")).toContainText(response.error);
    await expect(dialog.getByRole("alert")).toBeFocused();
    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText(/완료되었습니다/)).toHaveCount(0);
    await expect(dialog.locator("#signup-username")).toHaveValue("signup-feedback-mock");
    await expect(dialog.locator("#signup-high")).toHaveValue("검증고등학교");
    await expect(dialog.getByRole("button", { name: "가입 신청", exact: true })).toBeEnabled();
    expect(submissions).toBe(1);
    await (async () => {
      await dialog.getByRole("button", { name: "가입 신청", exact: true }).click();
      const passwordChoice = page.getByRole("alertdialog", { name: "가입 신청 최종 확인" });
      await expect(passwordChoice.getByRole("radio", { checked: true })).toHaveCount(0);
      await passwordChoice.getByRole("radio", { name: "전화번호 뒤 4자리", exact: true }).check();
      await passwordChoice.getByRole("button", { name: "가입 신청", exact: true }).click();
    })();
    await expect(dialog.getByText("가입이 완료되었습니다. 지금 로그인할 수 있습니다.", { exact: true })).toBeVisible();
    expect(submissions).toBe(2);
  });
}
