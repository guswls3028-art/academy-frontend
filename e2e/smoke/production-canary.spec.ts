import { appScreenFiles, verifyRoleScreenFiles } from "../helpers/appAssetAccess";
import { verifyTeacherHandbook } from "../helpers/teacherHandbook";
import { type Locator, type Page, type TestInfo } from "@playwright/test";
import { test, expect } from "../fixtures/strictTest";
import { getApiBaseUrl, getBaseUrl, loginViaUI } from "../helpers/auth";
import { assertInteractiveSurface } from "../helpers/assertInteractiveSurface";
import { captureGuideEvidence } from "../helpers/guideEvidence";
import { verifyFeatureGuideImages } from "../helpers/featureGuideEvidence";
import { verifyStudentLearningSummary } from "../helpers/studentLearningSummary";
import { verifyStudentHomeGuide } from "../helpers/studentHomeGuide";
import type { StudentGradeReportLayout } from "../../src/shared/api/contracts/studentGradeReportLayout";

const BASE = getBaseUrl("admin").replace(/\/+$/, "");
const API_BASE = getApiBaseUrl().replace(/\/+$/, "");

async function verifyStudentAnalysisAndVideo(page: Page) {
  const [gradeResponse] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/student/grades/" && response.ok()),
    page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" }),
  ]);
  const { report_layout: layout } = await gradeResponse.json() as { report_layout?: StudentGradeReportLayout };
  const analysis = page.getByRole("tab", { name: "추이 분석", exact: true });
  const hasComparison = layout?.sections.some((section) => section.visible
    && ["score_comparison", "lecture_average", "improvement_priority"].includes(section.id)) ?? true;
  if (hasComparison) {
    await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/student/grades/analytics/" && response.ok()),
      analysis.click(),
    ]);
  } else {
    await analysis.click();
  }
  await expect(analysis).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "성장 그래프", exact: true })).toBeVisible();
  if (layout?.sections.find((section) => section.id === "score_trend")?.visible !== false) {
    await expect(page.getByRole("region", { name: "회차별 성적 추이", exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "비교 분석 다시 시도" })).toHaveCount(0);

  await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded" });
  const examAnalysis = page.getByRole("tab", { name: "결과 분석", exact: true });
  await examAnalysis.click();
  const examResult = page.getByRole("tabpanel", { name: "결과 분석", exact: true });
  const examReady = examResult.getByText("총 시험", { exact: true })
    .or(examResult.getByText("시험 데이터가 없습니다.", { exact: true }));
  await expect(examReady).toBeVisible();
  await page.reload();
  await expect(examAnalysis).toHaveAttribute("aria-selected", "true");
  await expect(examReady).toBeVisible();

  const [videoResponse] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/student/video/me/" && response.ok()),
    page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "영상", exact: true }).click(),
  ]);
  await expect(page).toHaveURL(`${BASE}/student/video`);
  const catalog = page.getByRole("tabpanel", { name: "강의", exact: true });
  await expect(catalog.locator(".video-course-grid").or(catalog.getByText("등록된 영상이 없습니다", { exact: true }))).toBeVisible();
  const videoCatalog = await videoResponse.json() as {
    public?: { thumbnail_url?: string | null } | null;
    lectures?: { thumbnail_url?: string | null }[];
  };
  if ([videoCatalog.public, ...(videoCatalog.lectures ?? [])].some((item) =>
    /^https:\/\/cdn\.hakwonplus\.com\/tenants\/\d+\/video\/hls\/\d+\/thumbnail\.jpg\?/.test(item?.thumbnail_url ?? ""))) {
    const poster = catalog.locator('img[src^="https://cdn.hakwonplus.com/"][src*="/thumbnail.jpg?"]').first();
    await poster.scrollIntoViewIfNeeded();
    await expect.poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  }
  await page.getByRole("tab", { name: "통계", exact: true }).click();
  const videoStats = page.getByRole("tabpanel", { name: "통계", exact: true });
  await expect(videoStats.getByText("학습 완주율", { exact: true })
    .or(videoStats.getByText("시청 기록이 없습니다", { exact: true }))).toBeVisible();
  expect(await page.locator("html").evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

async function capturePopup(popup: Locator, testInfo: TestInfo, scope: string, width: number) {
  await expect(popup).toBeInViewport({ ratio: 0.99 });
  expect(await popup.evaluate(el => {
    const article = el.querySelector("article");
    return article && [el, article].every(node => node.scrollWidth <= node.clientWidth + 1);
  })).toBe(true);
  // Only the static help surface, excluding the underlying account and roster.
  await popup.screenshot({
    path: testInfo.outputPath(`live-guide-${scope}-${width}-popup.png`),
    animations: "disabled", style: "dialog, .guidebook-popup { border-radius: 0 !important; }",
  });
}

async function verifyGuideJourney(
  page: Page,
  testInfo: TestInfo,
  guide: { scope: string; path: string; topic: string; title: string; target: string; targetReady: Locator },
) {
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const guideUrl = `${BASE}${guide.path}?topic=${guide.topic}`;
    await page.goto(guideUrl, { waitUntil: "domcontentloaded" });
    const article = page.getByRole("article", { name: guide.title });
    await expect(article.getByRole("heading", { name: "여기까지 확인하면 완료" })).toBeVisible();
    if (guide.scope === "admin" && process.env.E2E_RELEASE_API_MODE === "readonly" && process.env.E2E_TENANT_CODE === "hakwonplus") {
      const sidebar = page.locator("#admin-workspace-sidebar");
      if (width === 390) {
        await expect(sidebar).toHaveCount(0);
        await expect(page.getByRole("button", { name: "메뉴 열기", exact: true })).toBeVisible();
      } else {
        await expect(sidebar.getByText("학생·수업", { exact: true })).toBeVisible();
        const current = sidebar.getByRole("link", { name: "가이드", exact: true });
        await expect(current).toHaveAttribute("aria-current", "page");
        await expect(current).toHaveCSS("flex-direction", "row");
      }
    }
    const action = article.getByRole("link", { name: `${guide.title} 화면 열기` });
    await assertInteractiveSurface(page, article, action);
    await captureGuideEvidence(article, action, testInfo, `live-guide-${guide.scope}-${width}`);
    const media = article.getByRole("region", { name: "화면으로 따라하기" });
    await expect(media).toBeVisible();
    const photo = media.locator("figure img");
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const firstPhoto = await photo.getAttribute("src");
    await media.getByRole("button", { name: "다음 화면 →", exact: true }).click();
    await expect(photo).not.toHaveAttribute("src", firstPhoto!);
    await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await testInfo.attach(`live-guide-${guide.scope}-${width}-photo`, {
      body: await photo.screenshot({ path: testInfo.outputPath(`live-guide-${guide.scope}-${width}-photo.png`) }), contentType: "image/png",
    });
    await media.locator("summary").click();
    const video = media.locator("video");
    await video.scrollIntoViewIfNeeded();
    await video.evaluate((element: HTMLVideoElement) => element.play());
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.2);
    await video.evaluate((element: HTMLVideoElement) => { element.currentTime = Math.min(5, element.duration / 2); });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.seeking)).toBe(false);
    await video.evaluate((element: HTMLVideoElement) => { element.textTracks[0].mode = "hidden"; });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.textTracks[0].cues?.length ?? 0)).toBeGreaterThan(1);
    await testInfo.attach(`live-guide-${guide.scope}-${width}-video`, {
      body: await video.screenshot({ path: testInfo.outputPath(`live-guide-${guide.scope}-${width}-video.png`) }), contentType: "image/png",
    });
    await media.locator("summary").click();
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
    await action.click();
    await expect(page).toHaveURL(`${BASE}${guide.target}`);
    await expect(guide.targetReady).toBeVisible();
    if (process.env.E2E_RELEASE_API_MODE === "readonly" && process.env.E2E_TENANT_CODE === "hakwonplus") {
      if (guide.scope === "admin") {
        await expect(page.getByRole("tab", { name: /^강의목록 \d+개$/ })).toHaveAttribute("aria-selected", "true");
        await expect(page.locator(".domain-list-toolbar").getByRole("textbox", { name: "강의 검색" })).toBeVisible();
        await expect(page.getByRole("region", { name: "현재 수업" })).toBeVisible();
        await expect(page.locator("main .lecture-overview")).toHaveCount(0);
      } else if (guide.scope === "student") {
        await expect(page.locator('[data-guide="submit-target"]').getByText("1. 제출 대상 선택", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "과제 제출 도움말", exact: true }).click();
        const help = page.getByRole("dialog", { name: "과제 제출 안내", exact: true });
        await expect(help.getByRole("article")).toContainText("24시간");
        await capturePopup(help, testInfo, "student", width);
        await help.getByRole("button", { name: "도움말 닫기" }).click();
        await expect(help).toHaveCount(0);
      } else if (guide.scope === "teacher") {
        await page.getByRole("button", { name: "가이드북", exact: true }).click();
        const book = page.getByRole("dialog", { name: /가이드북/ });
        await book.getByRole("button", { name: "출결", exact: true }).click();
        await expect(book.getByRole("heading", { name: "모바일 출결 입력" })).toBeVisible();
        const fullGuide = book.getByRole("button", { name: "선생님 전체 가이드", exact: true });
        await expect(fullGuide).toBeInViewport({ ratio: 0.99 });
        await fullGuide.click({ trial: true });
        await capturePopup(book, testInfo, "teacher", width);
        await page.keyboard.press("Escape");
        await expect(book).toBeHidden();
        await page.getByRole("button", { name: "가이드북", exact: true }).click();
        await fullGuide.click();
        await expect(page).toHaveURL(`${BASE}/workspace/mobile/guide`);
        await expect(page.getByRole("heading", { name: "현장 업무를 한 흐름으로", exact: true })).toBeVisible();
        await page.goBack();
        await expect(guide.targetReady).toBeVisible();
      }
      await expect(page).toHaveURL(`${BASE}${guide.target}`);
      await expect(page.locator("html[data-jsw-workspace], [data-jsw-student]")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await page.goBack();
    await expect(page).toHaveURL(guideUrl);
    await expect(article).toBeVisible();
    await page.reload();
    await expect(article).toBeVisible();
    await expect(photo).toHaveAttribute("src", firstPhoto!);
    if (guide.scope !== "student") {
      const handbook = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
      await expect(handbook.getByRole("heading", { name: "학생 한 명 등록하기" })).toBeVisible();
      await verifyTeacherHandbook(page, testInfo, `live-handbook-${guide.scope}-${width}`);
      await handbook.getByRole("button", { name: "학생앱 가이드", exact: true }).click();
      await handbook.getByRole("button", { name: "다음 쪽 →" }).click();
      await expect(handbook.getByRole("heading", { name: "교실 QR로 출석하기" })).toBeVisible();
      await expect.poll(() => handbook.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await expect(handbook.getByRole("link", { name: "학생앱 가이드 PDF 다운로드" })).toHaveAttribute("download", /\.pdf$/);
      await page.getByText("알림톡·영상·엑셀·정오표 상세 설명서", { exact: true }).click();
      await verifyFeatureGuideImages(page, testInfo, `live-guide-${guide.scope}-${width}-feature-reader`);
    }
  }
}

async function verifyStudentClinicSchedule(page: Page) {
  const completedClinicRead = (path: string) => page.waitForResponse((response) =>
    new URL(response.url()).pathname === path && response.request().method() === "GET" && response.status() === 200);
  await Promise.all([
    completedClinicRead("/api/v1/clinic/sessions/"),
    completedClinicRead("/api/v1/clinic/participants/"),
    page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" }),
  ]);
  await expect(page.getByRole("grid", { name: "클리닉 월간 일정" })).toBeVisible();
  const schedule = page.getByRole("tab", { name: /^내 일정(?:\s+\d+)?$/ });
  await schedule.click();
  await expect(schedule).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "내 일정", exact: true })).toBeVisible();
  expect(await page.locator("html").evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

function trackedHostnames(): Set<string> {
  const hosts = new Set<string>();
  for (const url of [BASE, API_BASE]) {
    try {
      hosts.add(new URL(url).hostname);
    } catch {
      // Ignore malformed env input; the actual navigation/API assertions will fail.
    }
  }
  return hosts;
}

function attachProductionRequestGuard(page: Page) {
  const hostnames = trackedHostnames();
  const defects: string[] = [];

  function shouldTrack(url: string): boolean {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" && hostnames.has(parsed.hostname);
    } catch {
      return false;
    }
  }

  page.on("requestfailed", (request) => {
    const url = request.url();
    if (!shouldTrack(url)) return;
    const errorText = request.failure()?.errorText || "unknown";
    if (errorText === "net::ERR_ABORTED") return;
    defects.push(`${request.method()} ${url} failed: ${errorText}`);
  });

  page.on("response", (response) => {
    const url = response.url();
    if (!shouldTrack(url)) return;
    const request = response.request();
    const status = response.status();
    const resourceType = request.resourceType();
    const isApiResponse = (() => {
      try {
        return new URL(url).hostname === new URL(API_BASE).hostname;
      } catch {
        return false;
      }
    })();
    const isCriticalFrontAsset = ["document", "script", "stylesheet", "fetch", "xhr"].includes(resourceType);
    if (status >= 500 || (status >= 400 && (isApiResponse || isCriticalFrontAsset))) {
      defects.push(`${status} ${request.method()} ${resourceType} ${url}`);
    }
  });

  return {
    assertClean() {
      expect(defects, `Production request defects:\n${defects.join("\n")}`).toEqual([]);
    },
  };
}

test.describe("Production canary", () => {
  test("API healthz responds", async ({ request }) => {
    const resp = await request.get(`${API_BASE}/healthz`, { timeout: 30_000 });
    expect(resp.status()).toBe(200);
  });

  test("public promo page renders without browser or request defects", async ({ page }) => {
    const guard = attachProductionRequestGuard(page);

    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const response = await page.goto(`${BASE}/promo`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      expect(response?.ok(), `Unexpected /promo status ${response?.status()}`).toBe(true);
      await expect(page.getByRole("heading", { name: /학원의 모든 기록을/ })).toBeVisible();
      const showcase = page.getByTestId("promo-real-product-showcase");
      for (const name of [/합성 학생 출결 상태/, /오늘 수업과 다음 일정/]) {
        const trigger = showcase.getByRole("button", { name });
        await trigger.click();
        const dialog = page.getByRole("dialog", { name: "실제 화면 크게 보기" });
        await expect(dialog.getByRole("img", { name })).toBeVisible();
        await expect.poll(() => dialog.getByRole("img").evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
      expect(await page.locator("html").evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    }
    guard.assertClean();
  });

  test("public feature tab opens the image guide at desktop and mobile widths", async ({ page }, testInfo) => {
    const guard = attachProductionRequestGuard(page);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BASE}/promo/features`, { waitUntil: "domcontentloaded" });
      await page.getByRole("main").getByRole("link", { name: "기능 상세 가이드", exact: true }).click();
      await expect(page).toHaveURL(`${BASE}/promo/features/tour`);
      await verifyFeatureGuideImages(page, testInfo, `live-guide-public-${width}-feature-reader`);
    }
    guard.assertClean();
  });

  test("admin dashboard login survives production edge", async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    const guard = attachProductionRequestGuard(page);

    await loginViaUI(page, "admin", { landingPath: "/workspace/dashboard" });
    if (process.env.E2E_ASSET_ACCESS_MAP) {
      await verifyRoleScreenFiles(page.context().request, appScreenFiles(process.env.E2E_ASSET_ACCESS_MAP, BASE), "admin");
    }

    expect(page.url()).toMatch(/\/(workspace|dev)(\/|$)/);
    await expect(page.locator("nav, [class*='sidebar'], [class*='header'], main").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "오늘 처리할 일", exact: true })).toBeVisible();
    await expect(page.locator("text=Not Found")).not.toBeVisible();

    await page.goto(`${BASE}/admin/dashboard?compat=1#legacy-full`, {
      waitUntil: "domcontentloaded",
      timeout: 45_000,
    });
    await expect(page).toHaveURL(
      `${BASE}/workspace/dashboard?compat=1#legacy-full`,
      { timeout: 15_000 },
    );
    await expect(page.getByRole("heading", { name: "오늘 처리할 일", exact: true })).toBeVisible();

    await page.goto(`${BASE}/teacher/classes?compat=1#legacy-mobile`, {
      waitUntil: "domcontentloaded",
      timeout: 45_000,
    });
    await expect(page).toHaveURL(
      `${BASE}/workspace/mobile/classes?compat=1#legacy-mobile`,
      { timeout: 15_000 },
    );
    // The redirect URL arrives before lazy route chunks and the lecture query.
    // Keep the context alive until the destination is usable; teardown must not
    // manufacture blocked static-asset errors or hide an unfinished route.
    await expect(page.getByRole("heading", { name: "강의 관리", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^강의목록 \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "강의 추가", exact: true })).toBeEnabled();
    await expect(page.locator("text=Not Found")).not.toBeVisible();
    await verifyGuideJourney(page, testInfo, {
      scope: "admin", path: "/workspace/guide", topic: "homework",
      title: "과제 배정·제출 확인·평가", target: "/workspace/lectures",
      targetReady: page.getByRole("button", { name: "강의 추가", exact: true }),
    });
    await verifyGuideJourney(page, testInfo, {
      scope: "teacher", path: "/workspace/mobile/guide", topic: "attendance",
      title: "모바일 출결 입력", target: "/workspace/mobile/classes",
      targetReady: page.getByRole("heading", { name: "강의 관리", exact: true }),
    });
    // PR checks still observe the currently deployed version. The release job runs
    // these assertions only after verifying this candidate's exact live version.
    if (process.env.E2E_RELEASE_API_MODE === "readonly") {
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${BASE}/workspace/clinic/schedule`, { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
        await expect(dialog.getByLabel("가져올 주의 날짜", { exact: true })).toBeVisible();
        await dialog.getByRole("button", { name: "4주 전", exact: true }).click();
        await expect(dialog.locator(".clinic-import__loading")).toHaveCount(0);
        await expect(dialog.getByRole("alert")).toHaveCount(0);
        await expect(dialog.getByRole("button", { name: "선택하세요", exact: true })).toBeDisabled();
        await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeInViewport();
        expect(await page.locator("html").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        // Do not retain production schedule titles, locations, or background data.
        await testInfo.attach(`live-clinic-import-${width}`, {
          body: await dialog.screenshot({ mask: [dialog.locator(".clinic-import__list")] }), contentType: "image/png",
        });
        await dialog.getByRole("button", { name: "취소", exact: true }).click();
        await expect(dialog).toHaveCount(0);

        await page.goto(`${BASE}/workspace/students/home`, { waitUntil: "domcontentloaded" });
        const title = "학생 · 학부모 초기 비밀번호 설정";
        await expect(page.locator("[data-guide=students-search]")).toBeVisible();
        await expect(page.locator("[data-guide=students-add-btn]")).toBeVisible();
        await expect(page.getByText(title, { exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: "학생 관리 도움말", exact: true }).click();
        const guide = page.getByRole("dialog", { name: "학생 관리 안내" });
        await expect(guide.getByRole("article")).toContainText("학생 등록과 계정 안내");
        await capturePopup(guide, testInfo, "admin", width);
        await guide.getByRole("button", { name: "엑셀 등록", exact: true }).click();
        await expect(guide.getByRole("article")).toContainText("엑셀 등록과 학생 명부 정리");
        const link = guide.getByRole("link", { name: title });
        await expect(link).toBeInViewport({ ratio: 0.99 });
        await link.click();
        await expect(page).toHaveURL(`${BASE}/workspace/settings/organization#initial-password`);
        await expect(page.getByLabel("학생 초기 비밀번호 방식", { exact: true })).toBeEnabled();
        await expect(page.getByLabel("학부모 초기 비밀번호 방식", { exact: true })).toBeEnabled();
        await expect(page.locator("summary").filter({ hasText: title })).toBeInViewport();
      }
    }
    guard.assertClean();
  });

  test("student dashboard login survives production edge", async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    const guard = attachProductionRequestGuard(page);

    await loginViaUI(page, "student", { landingPath: "/student/dashboard" });
    if (process.env.E2E_ASSET_ACCESS_MAP) {
      await verifyRoleScreenFiles(page.context().request, appScreenFiles(process.env.E2E_ASSET_ACCESS_MAP, BASE), "student");
    }

    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      if (process.env.E2E_RELEASE_API_MODE === "readonly") {
        await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
        if (process.env.E2E_TENANT_CODE === "hakwonplus") {
          await expect(page.getByRole("heading", { level: 1, name: "오늘", exact: true })).toBeVisible();
          const tabs = page.getByRole("navigation", { name: "하단 메뉴" });
          await expect(tabs.getByRole("link")).toHaveText(["홈", "영상", "자료", "숙제", "메시지"]);
          await expect(tabs.locator("svg.stu-icon")).toHaveCount(5);
        }
        await verifyStudentHomeGuide(page, testInfo, width);
        await page.getByRole("button", { name: "프로필 메뉴", exact: true }).click();
        await page.getByRole("button", { name: "내 정보", exact: true }).click();
        await expect(page).toHaveURL(`${BASE}/student/profile`);
      }
      await verifyStudentLearningSummary(page, BASE);
      await verifyStudentAnalysisAndVideo(page);
      if (process.env.E2E_RELEASE_API_MODE === "readonly") await verifyStudentClinicSchedule(page);
    }

    expect(page.url()).toMatch(/\/student(\/|$)/);
    await expect(page.locator("[class*='tabbar'], [class*='tab-bar'], nav, main").first()).toBeVisible();
    await expect(page.locator("text=Not Found")).not.toBeVisible();
    await verifyGuideJourney(page, testInfo, {
      scope: "student", path: "/student/guide", topic: "submit-assignment",
      title: "과제 사진·동영상 제출", target: "/student/submit/assignment",
      targetReady: page.getByRole("heading", { name: "과제 제출", exact: true }),
    });
    guard.assertClean();
  });
});
