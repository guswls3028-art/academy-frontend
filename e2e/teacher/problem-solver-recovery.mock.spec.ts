import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const jwt = () => `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.sig`;

test.skip(!/^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE), "local route mock only");
test.use({ serviceWorkers: "block" });

for (const width of [390, 1100, 1366]) {
  test(`${width}px 풀이 사진별 확인과 새로고침·조회 실패 복구`, async ({ page }) => {
    let posts = 0;
    let reads = 0;
    let outcome: "running" | "denied" | "offline" | "done" = "running";
    const job = { job_id: "synthetic-solver-1", error: "" };
    await page.setViewportSize({ width, height: 900 });
    await installTenantOneInitScript(page);
    await page.addInitScript((token) => {
      localStorage.setItem("access", token);
      localStorage.setItem("refresh", token);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text: string) => { document.body.dataset.draft = text; } },
      });
    }, jwt());
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
      if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "테스트 학원", is_active: true });
      if (path === "/core/me/") return json({ id: 7, username: "teacher", is_staff: true, tenantRole: "teacher", must_change_password: false });
      if (path === "/tools/problem-solver/jobs/" && route.request().method() === "POST") {
        posts++;
        return json({ ...job, status: "PENDING" }, 202);
      }
      if (path === `/tools/problem-solver/jobs/${job.job_id}/`) {
        reads++;
        if (outcome === "denied") return json({}, 404);
        if (outcome === "offline") return json({}, 503);
        if (outcome === "running") return json({ ...job, status: "RUNNING", result: null });
        return json({ ...job, status: "DONE", result: {
          answer: "합성 정답", explanation: "긴 한국어 문장입니다. ".repeat(30),
          confidence: width === 390 ? "low" : "high", answer_check: width === 390 ? "" : "원문 대조" + "검수".repeat(100), review_status: "teacher_review_required",
        } });
      }
      return json({ count: 0, results: [] });
    });
    if (width === 1366) await page.clock.install();
    await page.goto(`${BASE}/workspace/mobile/tools/problem-solver`, { waitUntil: "domcontentloaded" });
    const file = page.locator('input[type="file"]');
    const check = page.getByRole("checkbox", { name: /개인정보가 없는 사진/ });
    const start = page.getByRole("button", { name: "풀이·해설 초안 만들기" });
    const photo = async (size: number) => ({
      name: "one.png", mimeType: "image/png",
      buffer: Buffer.from(await page.evaluate((side) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = side;
        return canvas.toDataURL().split(",")[1];
      }, size), "base64"),
    });
    await expect(file).toBeAttached({ timeout: 30_000 });
    await file.setInputFiles(await photo(319));
    await expect(page.getByRole("alert").filter({ hasText: "320px" })).toBeVisible();
    await expect(start).toBeDisabled();
    expect(posts).toBe(0);
    const valid = await photo(320);
    await file.setInputFiles(valid);
    await check.check();
    await file.setInputFiles({ ...valid, name: "two.png" });
    await expect(check).not.toBeChecked();
    await expect(start).toBeDisabled();
    await check.check();
    await start.click();
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(file).toBeDisabled();
    if (width === 1366) {
      await page.clock.fastForward(301_000);
      const retry = page.getByRole("button", { name: "기존 풀이 다시 확인" });
      await expect(retry).toBeVisible();
      outcome = "done";
      await retry.click();
      await expect(page.getByText("합성 정답")).toBeVisible();
      await page.getByText("원본 사진과 대조하기").click();
      await expect(page.getByAltText("풀이에 사용한 원본 문제 사진")).toBeVisible();
      await page.getByRole("button", { name: "풀이·해설 초안 복사" }).click();
      await expect(page.getByText("검수 안내와 함께 초안을 복사했습니다.")).toBeVisible();
      expect(await page.evaluate(() => document.body.dataset.draft)).toMatch(/강사 검수 필요[\s\S]*합성 정답[\s\S]*원문 대조/);
    }
    outcome = width === 390 ? "offline" : "done";
    await page.reload({ waitUntil: "domcontentloaded" });
    if (width === 390) {
      const retry = page.getByRole("button", { name: "기존 풀이 다시 확인" });
      await expect(retry).toBeVisible({ timeout: 30000 });
      outcome = "done";
      await retry.click();
    }
    await expect(page.getByText("합성 정답")).toBeVisible();
    await expect(page.getByText(/이전 풀이입니다/)).toBeVisible();
    await expect(page.getByAltText("풀이에 사용한 원본 문제 사진")).toHaveCount(0);
    await expect(page.getByText("강사 검수 필요")).toBeVisible();
    if (width === 390) await expect(page.getByText(/원문 조건과 정답 근거/)).toBeVisible();
    await page.getByRole("button", { name: "복사할 풀이 수정" }).click();
    const answer = page.getByRole("textbox", { name: "정답", exact: true });
    await answer.fill("");
    const copyEdit = page.getByRole("button", { name: "수정한 풀이 복사" });
    await expect(copyEdit).toBeDisabled();
    await answer.fill("0");
    await page.getByRole("textbox", { name: "단계별 해설" }).fill("교사 수정 해설");
    const reason = page.getByRole("textbox", { name: "정답 확인 근거" });
    await reason.fill("");
    await expect(page.getByText(/원문 조건과 정답 근거/)).toBeVisible();
    await copyEdit.click();
    expect(await page.evaluate(() => document.body.dataset.draft)).toContain("원문 조건과 정답 근거");
    await reason.fill("대입해서 확인");
    await copyEdit.click();
    expect(await page.evaluate(() => document.body.dataset.draft)).toMatch(/강사 검수 필요[\s\S]+정답\n0[\s\S]+교사 수정 해설[\s\S]+대입해서 확인/);
    await page.getByRole("button", { name: "수정 취소하고 원래 풀이 보기" }).click();
    await expect(page.getByText("합성 정답")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("교사 수정 해설");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toMatch(/합성 정답|two.png/);
    if (width === 1100) {
      outcome = "denied";
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText(/이 계정에서 풀이 결과/)).toBeVisible();
      await expect(file).toBeEnabled();
    } else {
      await page.getByRole("button", { name: "새 문제 풀기" }).click();
    }
    const count = reads;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(file).toBeEnabled();
    await expect(check).not.toBeChecked();
    expect(reads).toBe(count);
    expect(posts).toBe(1);
  });
}
