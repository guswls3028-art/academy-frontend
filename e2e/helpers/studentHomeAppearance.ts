import type { APIRequestContext, Page, TestInfo } from "@playwright/test";
import { expect } from "../fixtures/strictTest";
import { acknowledgeInitialAccountPromptsIfVisible } from "./firstLoginGuide";
import { attachStrictBrowserGuards } from "./strictBrowser";
import {
  assertNoHorizontalOverflow, assertQaStudentParentRuntime, expectApi, installQaStudentParentBoundary,
  loginApi, QA_BASE, QA_TENANT, seedBrowserAuth, selectParentStudentThroughUi, type QaFamily,
} from "./qaStudentParentScenario";
import { defaultStudentHome, isStudentHome, type StudentHome } from "../../src/shared/program/studentHome";

const endpoint = "/core/program/student-home/";
type Snapshot = { version: string; settings: StudentHome };
type Bootstrap = { tenantCode: string; ui_config: { student_home?: StudentHome } };

// Only for the isolated release run that owns this fresh tenant. Never run as a route-mock or a live probe.
export async function verifyStudentHomeAppearance(
  page: Page, request: APIRequestContext, testInfo: TestInfo, token: string, family: QaFamily,
) {
  assertQaStudentParentRuntime();
  const ownership = /^qa-ymath-realuse-fe-(\d+)-(\d+)-[0-9a-f]{12}$/.exec(QA_TENANT);
  if (!ownership || ownership[1] !== process.env.GITHUB_RUN_ID || ownership[2] !== process.env.GITHUB_RUN_ATTEMPT ||
      testInfo.config.workers !== 1 || testInfo.config.fullyParallel || testInfo.config.shard) {
    throw new Error("학생 홈 검증에는 이 실행이 만든 전용 학원과 단일 순차 실행이 필요합니다.");
  }
  const read = () => expectApi<Snapshot>(request, "GET", endpoint, token);
  const bootstrap = () => expectApi<Bootstrap>(request, "GET", "/core/program/", token);
  const program = await bootstrap();
  expect(program.tenantCode).toBe(QA_TENANT);
  const before = await read();
  expect(isStudentHome(before.settings)).toBe(true);
  expect(program.ui_config.student_home ?? defaultStudentHome).toEqual(before.settings);
  const selected: StudentHome = {
    accent: before.settings.accent === "green" ? "plum" : "green",
    font_family: "serif", text_size: "extra_large", shortcuts: "list",
  };
  const student = family.students[0];
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(QA_BASE + "/workspace/settings/appearance");
  await acknowledgeInitialAccountPromptsIfVisible(page);
  const editor = page.getByRole("region", { name: "학생 홈", exact: true });
  const expand = () => editor.getByRole("button", { name: "학생 홈 꾸미기" }).click();
  await expand();
  const check = (label: string) => editor.getByRole("radio", { name: label, exact: true }).check();
  await check(selected.accent === "green" ? "숲" : "자두");
  await check("명조");
  await check("아주 크게");
  await check("목록");
  await expect(editor.locator('[data-home-size="extra_large"][data-home-layout="list"]')).toBeVisible();
  await assertNoHorizontalOverflow(page);
  try {
    const result = page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === "/api/v1" + endpoint);
    await editor.getByRole("button", { name: "학생 홈 저장" }).click();
    expect((await result).status()).toBe(200);
    await expect(editor.getByRole("status").filter({ hasText: "저장했습니다" })).toBeVisible();
    expect((await read()).settings).toEqual(selected);
    expect((await bootstrap()).ui_config.student_home).toEqual(selected);
    await page.reload();
    await expand();
    await expect(editor.getByRole("radio", { name: "아주 크게" })).toBeChecked();
    await editor.getByRole("button", { name: "기본값 미리보기" }).click();
    await expect(editor.locator("[data-home-size]")).toHaveCount(0);
    expect((await read()).settings).toEqual(selected);
    await editor.getByRole("button", { name: "변경 취소" }).click();
    await expect(editor.getByRole("radio", { name: "아주 크게" })).toBeChecked();
    for (const role of ["student", "parent"] as const) {
      const context = await page.context().browser()!.newContext({
        viewport: { width: 390, height: 844 }, serviceWorkers: "block",
      });
      try {
        const viewer = await context.newPage();
        const boundary = await installQaStudentParentBoundary(viewer, request);
        const guards = attachStrictBrowserGuards(viewer);
        const credentials = role === "student" ? await loginApi(request, student.ps_number, student.password)
          : await loginApi(request, family.parentPhone, family.parentPassword);
        await seedBrowserAuth(viewer, credentials);
        await viewer.goto(QA_BASE + "/student/dashboard");
        await acknowledgeInitialAccountPromptsIfVisible(viewer);
        if (role === "parent") await selectParentStudentThroughUi(viewer, student);
        const home = viewer.locator('[data-home-font="serif"][data-home-size="extra_large"][data-home-layout="list"]');
        await expect(home).toHaveAttribute("data-home-accent", selected.accent);
        if (role === "student") {
          const shortcuts = home.getByRole("region", { name: "자주 쓰는 일", exact: true });
          await expect(shortcuts).toBeVisible();
          await expect(home.getByRole("region", { name: "학부모 주요 확인" })).toHaveCount(0);
          await expect(shortcuts.locator('a[href="/student/sessions"]')).toBeVisible();
        } else {
          await expect(home.getByRole("region", { name: "학부모 주요 확인" })).toBeVisible();
          await expect(home.getByRole("region", { name: "오늘 할 일" })).toHaveCount(0);
        }
        await assertNoHorizontalOverflow(viewer);
        boundary.assertClean();
        guards.assertZeroDefects();
      } finally {
        await context.close();
      }
    }
  } finally {
    // Recover a lost save response as well. Never overwrite a different concurrent edit.
    if (viewport) await page.setViewportSize(viewport);
    const current = await read();
    if (current.version !== before.version) {
      expect(current.settings).toEqual(selected);
      await expectApi(request, "PUT", endpoint, token, {
        expected_version: current.version, settings: before.settings,
      }, [200]);
    }
    expect((await read()).settings).toEqual(before.settings);
    expect((await bootstrap()).ui_config.student_home).toEqual(program.ui_config.student_home);
  }
}
