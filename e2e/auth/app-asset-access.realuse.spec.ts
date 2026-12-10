import { appScreenFiles, verifyRoleScreenFiles } from "../helpers/appAssetAccess";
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
  const files = appScreenFiles(process.env.E2E_ASSET_ACCESS_MAP!, QA_BASE);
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
      for (const asset of Object.values(files))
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
      // Dashboard content also carries data-app="admin". Only the outer app owns the profile menu.
      const shell = role === "admin"
        ? page.locator('[data-app="admin"]').filter({
            has: page.getByRole("button", { name: "프로필 메뉴", exact: true, includeHidden: true }),
          })
        : page.locator('[data-app="student"]');
      const check = async () => {
        await expect(shell).toBeVisible({ timeout: 45_000 });
        await verifyRoleScreenFiles(context.request, files, role);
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
      expect((await context.request.get(files[role])).status()).toBe(403);
    } finally {
      await context.close();
    }
  }
});
