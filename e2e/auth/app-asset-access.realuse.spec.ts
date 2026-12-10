import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures/strictTest";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";

import {
  assertQaStudentParentRuntime,
  installQaStudentParentBoundary,
  loginThroughUi,
  logoutStudentApp,
  QA_BASE,
  QA_ADMIN_USER,
  QA_ADMIN_PASSWORD,
  QA_STUDENT_PASSWORD,
} from "../helpers/qaStudentParentScenario";

test.use({ trace: "off", video: "off", screenshot: "off" });

test("학원 계정 역할별 화면 파일 접근과 새로고침", async ({ browser }) => {
  assertQaStudentParentRuntime();
  const manifest = JSON.parse(
    readFileSync(process.env.E2E_ASSET_ACCESS_MAP!, "utf8"),
  ) as Record<string, number>;
  function screen(name: string, mask: number) {
    const file = Object.keys(manifest).find(
      (key) =>
        key.includes(name + "-") &&
        key.endsWith(".js") &&
        manifest[key] === mask,
    );
    expect(file, name).toBeTruthy();
    return new URL(file!, QA_BASE).href;
  }
  const staff = screen("AdminRouter", 2),
    student = screen("StudentRouter", 4);
  for (const role of ["admin", "student"] as const) {
    const context = await browser.newContext({
      viewport:
        role === "admin"
          ? { width: 1366, height: 900 }
          : { width: 390, height: 844 },
    });
    try {
      const page = await context.newPage();
      await installQaStudentParentBoundary(page, context.request);
      for (const asset of [staff, student])
        expect((await context.request.head(asset)).status()).toBe(403);
      if (role === "student") {
        await loginThroughUi(
          page,
          process.env.E2E_STUDENT_USER!,
          QA_STUDENT_PASSWORD,
        );
      } else {
        await page.goto(QA_BASE + "/login/" + process.env.E2E_TENANT_CODE);
        await page.getByTestId("login-username").fill(QA_ADMIN_USER);
        await page.getByTestId("login-password").fill(QA_ADMIN_PASSWORD);
        await page.getByTestId("login-submit").click();
      }
      await expect(page).toHaveURL(
        role === "admin" ? /\/workspace/ : /\/student/,
      );
      const own = role === "admin" ? staff : student,
        other = role === "admin" ? student : staff;
      const shell = page.locator(role === "admin" ? '[data-app="admin"]' : '[data-app="student"]');
      const check = async () => {
        await expect(shell).toBeVisible({ timeout: 45_000 });
        const response = await context.request.get(own);
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        expect(response.headers()["content-type"]).toMatch(/javascript/);
        expect((await context.request.get(other)).status()).toBe(403);
      };
      await check();
      await page.reload();
      await expect(page).not.toHaveURL(/\/login(?:\/|$)/);
      await check();
      await acknowledgeInitialAccountPromptsIfVisible(page);
      if (role === "student") {
        await logoutStudentApp(page);
      } else {
        await page.getByRole("button", { name: "프로필 메뉴", exact: true }).click();
        await page.getByRole("menuitem", { name: "로그아웃", exact: true }).click();
        await expect(page).toHaveURL(/\/login(?:\/|$)/, { timeout: 45_000 });
      }
      expect((await context.request.get(own)).status()).toBe(403);
    } finally {
      await context.close();
    }
  }
});
