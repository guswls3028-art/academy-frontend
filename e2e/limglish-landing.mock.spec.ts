import { expect, test } from "./fixtures/strictTest";

const base = (process.env.E2E_LOCAL_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const published = {
  has_landing: true, template_key: "minimal_tutor",
  config: { brand_name: "Limglish", sections: [{ type: "contact", enabled: true, order: 0 }] },
};

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("tenant_code", "limglish");
    sessionStorage.setItem("tenantCode", "limglish");
  });
  await page.route("**/api/v1/core/program/**", (route) => route.fulfill({
    json: { tenantCode: "limglish", display_name: "임근혁 영어", ui_config: {}, feature_flags: {}, is_active: true },
  }));
  await page.route("**/api/v1/core/landing/public/**", (route) => route.fulfill({ json: published }));
  await page.route("https://i.ytimg.com/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: "" }));
});

test("학교별 원문과 영상, 키보드 영작 연습, 로그인과 홈페이지 복귀", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${base}/landing`, { waitUntil: "commit" });
  const title = page.getByRole("heading", { name: /읽은 문장을/ });
  await expect(title).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveTitle("임근혁 영어연구소 | 단대부고·언남고 영어 내신");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://limglish.kr/landing");
  for (const width of [1366, 1100, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "학교별 분석 보기" }).click();
  await expect(page.getByRole("link", { name: "학교별 분석", exact: true })).toHaveAttribute("aria-current", "location");
  const video = page.getByRole("link", { name: /YouTube에서 보기/ });
  await expect(video).toHaveAttribute("href", "https://www.youtube.com/watch?v=YukVwrIWkWE");
  await page.getByRole("button", { name: "언남고" }).press("Enter");
  await expect(video).toHaveAttribute("href", "https://www.youtube.com/watch?v=b5tDCzhnudc");
  await expect(video).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("link", { name: "언남고 중간고사 회고" })).toHaveAttribute("href", /224273206074$/);
  const attempt = page.getByLabel("Despite 뒤에 올 표현");
  await attempt.fill("the rain");
  await page.getByRole("button", { name: "예시 답안과 해설 보기" }).press("Space");
  await expect(attempt).toHaveValue("the rain");
  await expect(page.getByText("Despite the rain,", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "다시 풀어보기" }).click();
  await expect(page.getByText("Despite the rain,", { exact: true })).toHaveCount(0);
  await expect(attempt).toBeFocused();
  await page.getByRole("link", { name: "수강생·학부모 로그인" }).click();
  await expect(page).toHaveURL(/\/login\/limglish$/);
  await page.reload();
  await expect(page.getByTestId("login-submit")).toBeVisible();
  await page.getByRole("link", { name: "홈페이지", exact: true }).click();
  await expect(title).toBeVisible();
});

test("공개 설정 오류·복구와 상담 재시도, 미게시 상태의 전용 홈", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let attempts = 0;
  await page.route("**/api/v1/core/landing/public/**", (route) => route.fulfill({
    status: 400, json: { detail: "unavailable" },
  }), { times: 1 });
  await page.route("**/api/v1/core/landing/consult/**", (route) => {
    attempts += 1;
    expect(route.request().postDataJSON()).toMatchObject({ name: "테스트", source: "landing-contact" });
    return attempts === 1
      ? route.fulfill({ status: 400, json: { detail: "상담 접수를 다시 시도해 주세요." } })
      : route.fulfill({ status: 201, json: {} });
  });
  await page.goto(`${base}/landing`, { waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: /읽은 문장을/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "다시 불러오기" }).click();
  await page.getByRole("link", { name: "수강 상담" }).click();
  const name = page.getByLabel(/이름/);
  await name.fill("테스트");
  await page.getByLabel(/전화번호/).fill("01000000000");
  const send = page.getByRole("button", { name: "상담 요청 보내기" });
  await send.click();
  await expect(page.getByText("상담 접수를 다시 시도해 주세요.")).toBeVisible();
  await expect(name).toHaveValue("테스트");
  await send.click();
  await expect(page.getByText("상담 요청이 접수되었습니다")).toBeVisible();
  expect(attempts).toBe(2);
  await page.route("**/api/v1/core/landing/public/**", (route) => route.fulfill({ json: { has_landing: false } }));
  await page.reload();
  await expect(page.getByRole("link", { name: "수강생·학부모 로그인" })).toHaveAttribute("href", "/login/limglish");
  await expect(page.getByRole("link", { name: "수강 상담" })).toHaveCount(0);
});
