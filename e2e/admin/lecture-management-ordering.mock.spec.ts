import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt, installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

type Lecture = {
  id: number;
  title: string;
  name: string;
  subject: string;
  lecture_time: string;
  start_date: string;
  end_date: string | null;
  description?: string;
  color: string;
  chip_label: string;
  is_active: boolean;
  display_order: number;
  active_enrollment_count: number;
};

const initialLectures: Lecture[] = [
  { id: 101, title: "Alpha", name: "관리자", subject: "과학", lecture_time: "09:00~10:00", start_date: "2026-08-01", end_date: "2026-09-01", color: "#3b82f6", chip_label: "A", is_active: true, display_order: 1, active_enrollment_count: 12 },
  { id: 102, title: "Beta", name: "관리자", subject: "수학", lecture_time: "10:00~11:00", start_date: "2026-08-02", end_date: "2026-09-02", color: "#22c55e", chip_label: "B", is_active: true, display_order: 2, active_enrollment_count: 7 },
  { id: 103, title: "Gamma", name: "관리자", subject: "영어", lecture_time: "11:00~12:00", start_date: "2026-08-03", end_date: "2026-09-03", color: "#eab308", chip_label: "G", is_active: true, display_order: 3, active_enrollment_count: 17 },
];

async function seedLectureAdmin(page: Page, options?: {
  failFirstReorder?: boolean;
  failFirstEdit?: boolean;
  failDetail?: boolean;
  includeEmptyLecture?: boolean;
  activeQrLectureId?: number;
  extraLectures?: number;
  preview?: { origin: string; tenantCode: string; learningFeatures?: boolean };
}) {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");
  let lectures = initialLectures.map((lecture) => ({ ...lecture, description: "기존 설명을 보존합니다." }));
  for (let index = 0; index < (options?.extraLectures ?? 0); index++) {
    lectures.push({ ...lectures[0], id: 200 + index, title: `검수 강의 ${index + 1}`, display_order: 4 + index });
  }
  if (options?.includeEmptyLecture) {
    lectures.push({ ...lectures[2], id: 104, title: "잘못 등록한 강의", display_order: 4, active_enrollment_count: 0 });
  }
  let failFirstReorder = options?.failFirstReorder ?? false;
  let failFirstEdit = options?.failFirstEdit ?? false;
  let failDetail = options?.failDetail ?? false;
  const reorderPayloads: Array<{ scope: string; ordered_ids: number[] }> = [];
  const edits: Array<Partial<Lecture>> = [];
  const deletes: number[] = [];

  await page.route("**/api/v1/**", async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/lectures/lectures/reorder/" && route.request().method() === "POST") {
      const payload = route.request().postDataJSON() as { scope: string; ordered_ids: number[] };
      reorderPayloads.push(payload);
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (failFirstReorder) {
        failFirstReorder = false;
        return json({ detail: "temporary failure" }, 503);
      }
      lectures = payload.ordered_ids.map((id, index) => ({
        ...lectures.find((lecture) => lecture.id === id)!,
        display_order: index + 1,
      }));
      return json(lectures);
    }
    if (path === "/lectures/lectures/" && route.request().method() === "GET") return json(lectures);
    const detail = path.match(/^\/lectures\/lectures\/(\d+)\/$/);
    if (detail) {
      const lecture = lectures.find((item) => item.id === Number(detail[1]));
      if (!lecture) return json({ detail: "강의가 없습니다." }, 404);
      if (route.request().method() === "PATCH") {
        const payload = route.request().postDataJSON() as Partial<Lecture>;
        edits.push(payload);
        if (failFirstEdit) { failFirstEdit = false; return json({ detail: "저장 연결을 확인하고 다시 시도해 주세요." }, 400); }
        Object.assign(lecture, payload);
      } else if (route.request().method() === "DELETE") {
        deletes.push(lecture.id);
        if (lecture.id === options?.activeQrLectureId) {
          return json({ detail: "This lecture has active attendance QR points and cannot be deleted." }, 403);
        }
        if (lecture.active_enrollment_count > 0) {
          return json({ detail: "This lecture has lecture enrollments and cannot be deleted." }, 403);
        }
        lectures = lectures.filter((item) => item.id !== lecture.id);
        return route.fulfill({ status: 204 });
      } else if (failDetail) return json({ detail: "강의 조회에 실패했습니다." }, 400);
      return json(lecture);
    }
    if (path === "/lectures/lectures/instructor-options/") return json([{ name: "관리자", type: "owner" }]);
    if (path === "/lectures/sessions/" && url.searchParams.get("lecture") === "101") {
      return json([{ id: 201, lecture: 101, order: 1, regular_order: 1, session_type: "REGULAR", title: "1차시", date: "2026-08-01" }]);
    }
    if (path === "/staffs/me/") {
      return json({ is_authenticated: true, is_superuser: true, is_staff: true, is_payroll_manager: true, is_owner: true, owner_display_name: "관리자" });
    }
    return json({ count: 0, results: [] });
  });

  await installLocalAuthApiStubs(page, {
    webOrigin: options?.preview?.origin,
    programTenantCode: options?.preview?.tenantCode,
    learningFeaturesEnabled: options?.preview?.learningFeatures,
    displayName: options?.preview?.tenantCode === "jeongseongwon-lab" ? "정성원영어" : undefined,
  });
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, createLocalJwt(options?.preview?.origin === "https://xn--oj4bo6fugp3an0c.com" ? "jeongseongwon-lab"
    : options?.preview?.origin === "https://ymath.co.kr" ? "ymath" : "hakwonplus"));

  return { reorderPayloads, edits, deletes, recoverDetail: () => { failDetail = false; }, updateSubject: (subject: string) => { lectures[0].subject = subject; } };
}

test.describe("공통 강의 현황", () => {
  test.use({ serviceWorkers: "block" });
  for (const width of [1366, 1100, 390]) {
    test("학원플러스의 현재 수업에서 해당 차시 출결로 이동한다 " + width + "px", async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.clock.install({ time: new Date("2026-08-02T15:10:00Z") });
      const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com");
      await seedLectureAdmin(page, { preview: { origin, tenantCode: "hakwonplus", learningFeatures: true } });
      const session = { id: 201, lecture: 101, title: "수학 1차시", date: "2026-08-03",
        start_time: "00:00:00", end_time: "00:20:00", section_label: "기본반" };
      await page.route("**/api/v1/lectures/sessions/?*", route =>
        new URL(route.request().url()).searchParams.get("date") === session.date
          ? route.fulfill({ json: [session] }) : route.fallback());
      await page.route("**/api/v1/lectures/sessions/201/", route => route.fulfill({ json: session }));
      await page.goto(origin + "/workspace/lectures", { waitUntil: "domcontentloaded" });
      const live = page.getByRole("region", { name: "현재 수업" });
      const current = live.getByRole("link", { name: /Alpha.*기본반.*수학 1차시/ });
      await expect(current).toHaveAccessibleName(/종료까지 10분/);
      await expect(live.getByRole("progressbar")).toHaveAttribute("value", /^5\d$/);
      await expect(page.locator("html[data-jsw-workspace]")).toHaveCount(0);
      await expect(page.locator("main .lecture-overview, html[data-learning-workspace]")).toHaveCount(0);
      await expect(page.getByRole("tab", { name: "강의목록 3개" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tab", { name: "지난강의 0개" })).toBeVisible();
      await expect(page.locator(".domain-list-toolbar").getByRole("button", { name: "강의 추가" })).toBeVisible();
      await expect(live.getByText("LIVE", { exact: true })).toHaveCount(0);
      await expect(current).toContainText("출결 열기");
      await expect(page.getByRole("link", { name: "Alpha 강의 열기" })).toContainText("수업 중");
      expect(await live.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const sidebar = page.locator("#admin-workspace-sidebar");
      const table = page.getByRole("region", { name: "강의 목록과 설정" });
      if (width === 390) {
        await expect(page.getByText("과학 · 기본 09:00~10:00", { exact: true })).toBeVisible();
        expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
        await expect(sidebar).toHaveCount(0);
        await page.getByRole("button", { name: "메뉴 열기", exact: true }).click();
        const drawer = page.getByRole("dialog", { name: "메뉴", exact: true });
        await expect(drawer.getByRole("link", { name: "강의", exact: true })).toHaveAttribute("aria-current", "page");
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
      } else {
        await expect(sidebar).toHaveCSS("width", "184px");
        expect(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await expect(table.getByRole("button", { name: "Alpha 설정", exact: true })).toBeInViewport({ ratio: 1 });
        await expect(sidebar.getByText("운영 현황", { exact: true })).toBeVisible();
        await expect(sidebar.getByText("학생·수업", { exact: true })).toBeVisible();
        const lectures = sidebar.getByRole("link", { name: "강의", exact: true });
        await expect(lectures).toHaveCSS("flex-direction", "row");
        await expect(lectures).toHaveAttribute("aria-current", "page");
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath("academy-current-session-" + width + ".png"), animations: "disabled" });
      await current.click();
      await expect(page).toHaveURL(/\/workspace\/lectures\/101\/sessions\/201\/attendance(?:[?#]|$)/);
    });
  }

  test("다른 학원도 공통 메뉴를 유지하고 일정 오류 후 재시도와 강의 순서 저장이 가능하다", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    const origin = await installPreviewOrigin(page, BASE, "ymath.co.kr");
    const { reorderPayloads } = await seedLectureAdmin(page, {
      preview: { origin, tenantCode: "ymath", learningFeatures: true },
    });
    let fail = true;
    await page.route("**/api/v1/lectures/sessions/?*", route => {
      if (!new URL(route.request().url()).searchParams.has("date")) return route.fallback();
      return fail ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: [] });
    });
    await page.goto(origin + "/workspace/lectures", { waitUntil: "domcontentloaded" });
    const live = page.getByRole("region", { name: "현재 수업" });
    await expect(live.getByRole("alert")).toBeVisible();
    await expect(page.locator("#admin-workspace-sidebar")).toHaveCSS("width", "184px");
    await expect(page.locator("html[data-jsw-workspace], main .lecture-overview")).toHaveCount(0);
    const search = page.getByRole("textbox", { name: "강의 검색" });
    await search.fill("Beta");
    await expect(page.getByText("강의 1개 · 수강 등록 7명", { exact: true })).toBeVisible();
    fail = false;
    await live.getByRole("button", { name: "오늘 일정 다시 불러오기" }).click();
    await expect(live).toContainText("지금 수업 중인 강의가 없습니다");
    await expect(search).toHaveValue("Beta");
    await expect(page.getByRole("tab", { name: "강의목록 3개" })).toBeVisible();
    await search.clear();
    const handle = page.getByRole("button", { name: "Alpha 순서 이동" });
    await handle.press("ArrowDown");
    await expect.poll(() => reorderPayloads).toEqual([{ scope: "ACTIVE", ordered_ids: [102, 101, 103] }]);
    await expect(handle).toHaveAttribute("draggable", "true");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Beta", "Alpha", "Gamma"]);
    await page.getByRole("tab", { name: "지난강의 0개" }).click();
    await expect(page.getByText("지난 강의가 없습니다.", { exact: true })).toBeVisible();
    await expect(live).toHaveCount(0);
  });

  test("학원플러스 사이드바 접기를 기억하고 분류 선택 시 가로형으로 돌아간다", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 768 });
    const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com");
    await seedLectureAdmin(page, { preview: { origin, tenantCode: "hakwonplus", learningFeatures: true } });
    await page.goto(origin + "/workspace/lectures", { waitUntil: "domcontentloaded" });
    const sidebar = page.locator("#admin-workspace-sidebar");
    const learning = sidebar.getByRole("button", { name: "학습·운영", exact: true });
    await page.getByRole("button", { name: "사이드바 토글" }).click();
    await expect(sidebar).toHaveCSS("width", "60px");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(sidebar).toHaveCSS("width", "60px");
    await page.setViewportSize({ width: 1023, height: 768 });
    await expect(sidebar).toHaveCount(0);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(sidebar).toHaveCSS("width", "60px");
    await learning.press("Enter");
    await expect(sidebar).toHaveCSS("width", "184px");
    await expect(learning).toHaveAttribute("aria-expanded", "true");
    const exams = sidebar.getByRole("link", { name: "시험", exact: true });
    await expect(exams).toHaveCSS("flex-direction", "row");
    await exams.click();
    await expect(page).toHaveURL(/\/workspace\/exams(?:[/?#]|$)/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(sidebar).toHaveCSS("width", "184px");
    await expect(exams).toHaveAttribute("aria-current", "page");
  });
});

test.describe("정성원영어 개발 강의 현황", () => {
  test.use({ serviceWorkers: "block" });
  for (const width of [1366, 390]) {
    test("정성원영어 강의 수정은 과목과 강사 입력 없이 기존 정보를 유지한다 " + width + "px @jsw-lecture-edit", async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE);
      const { edits } = await seedLectureAdmin(page, { preview: { origin, tenantCode: "jeongseongwon-lab" } });
      await page.goto(origin + "/workspace/lectures");
      await page.getByRole("button", { name: "Alpha 설정", exact: true }).click();
      await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "강의 수정", exact: true });
      await expect(dialog.getByLabel("강의 이름 (필수)")).toHaveValue("Alpha");
      await expect(dialog.getByText(/^(과목|강사)/)).toHaveCount(0);
      await dialog.getByLabel("강의 이름 (필수)").fill("독해반");
      await dialog.getByRole("button", { name: "수정", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(edits[0]).toMatchObject({ title: "독해반", name: "관리자", subject: "과학" });
      await page.reload();
      await expect(page.getByRole("link", { name: "독해반 강의 열기" })).toBeVisible();
    });
  }
  for (const width of [1366, 1100, 390]) {
    test(`한국시간 현재 차시·분반·진행과 수업 바로가기 ${width}px @jsw-current-session`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.clock.install({ time: new Date("2026-08-02T15:10:00Z") });
      const origin = await installPreviewOrigin(page, BASE);
      await seedLectureAdmin(page, { preview: { origin, tenantCode: "jeongseongwon-lab" } });
      const date = "2026-08-03";
      const base = { lecture: 101, id: 201, title: "독해 2차시", section_label: "심화반", date,
        start_time: "00:00:00", end_time: "00:20:00" };
      const session = { ...base, date: "2026-08-01", schedule_dates: [
        { id: 77, date, label: "월요 수업", start_time: "00:00:00", end_time: "00:20:00" },
        { id: 78, date: "2026-08-02", label: "어제", start_time: "00:00:00", end_time: "00:20:00" },
      ] };
      const rows = [
        session,
        { ...base, id: 202, lecture: 102, title: "오전 차시", section_label: "정규반", start_time: "00:30:00", end_time: "01:00:00" },
        { ...base, id: 203, title: "종료한 수업", end_time: "00:10:00" },
        { ...base, id: 204, title: "시간 미정", schedule_dates: [{ id: 90, date, label: "시간 확인", start_time: null, end_time: null }] },
        { ...base, id: 205, lecture: 9999, title: "비활성 강의" },
      ];
      const dates: string[] = [];
      let failDate = true;
      await page.route("**/api/v1/lectures/sessions/?*", route => {
        const params = new URL(route.request().url()).searchParams;
        if (!params.has("date")) return route.fallback();
        dates.push(params.get("date")!);
        return route.fulfill(failDate
          ? { status: 400, json: { detail: "합성 일정 오류" } }
          : { json: params.get("date") === date ? rows : [] });
      });
      await page.route("**/api/v1/lectures/sessions/201/", route => route.fulfill({ json: session }));
      await page.goto(`${origin}/workspace/lectures`, { waitUntil: "domcontentloaded" });
      const card = page.getByRole("region", { name: "현재 수업" });
      await expect(card.getByRole("alert")).toBeVisible();
      await expect(card.getByRole("link")).toHaveCount(0);
      failDate = false;
      await card.getByRole("button", { name: "오늘 일정 다시 불러오기" }).click();
      const active = card.getByRole("link", { name: /Alpha.*심화반.*독해 2차시.*월요 수업/ });
      await expect(active).toHaveAttribute("href", "/workspace/lectures/101/sessions/201/attendance?schedule=77");
      await expect(card.getByRole("link")).toHaveCount(1);
      await expect(card).toContainText("00:00–00:20");
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", /^5\d$/);
      expect(dates.every(day => day === date)).toBeTruthy();
      expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
      await expect(active).toHaveAccessibleName(/00:00–00:20.*종료까지 10분/);
      await expect(card.getByText("LIVE", { exact: true })).toBeVisible();
      const alpha = page.getByRole("link", { name: "Alpha 강의 열기" });
      const beta = page.getByRole("link", { name: "Beta 강의 열기" });
      await expect(alpha).toContainText("수업 중");
      await expect(beta).toContainText("오늘 00:30 시작");
      if (width === 390) {
        await expect(alpha.getByText(/기본 09:00~10:00/)).toBeVisible();
      } else {
        await expect(page.getByRole("columnheader", { name: /기본 시간/ })).toBeVisible();
        await expect(page.getByRole("columnheader", { name: /강사|과목/ })).toHaveCount(0);
        await expect(card.getByText("00:00", { exact: true })).toBeVisible();
        await expect(card.getByText("00:20", { exact: true })).toBeVisible();
      }
      await page.mouse.move(0, 0);
      await page.screenshot({ path: testInfo.outputPath(`jsw-lecture-live-${width}.png`), animations: "disabled" });
      await card.screenshot({ path: testInfo.outputPath(`jsw-current-session-${width}.png`), animations: "disabled" });
      await active.click();
      await expect(page).toHaveURL(/\/workspace\/lectures\/101\/sessions\/201\/attendance\?schedule=77$/);
      await page.goBack();
      await expect(card.getByRole("link")).toHaveCount(1);
      await page.clock.fastForward("00:10:01");
      await expect(card.getByRole("link")).toHaveCount(0);
      await expect(card).toContainText("시간 미확정 1건");
      await expect(card).toContainText("다음 수업");
      await expect(card).toContainText("오늘 00:30 시작");
      await expect(alpha).not.toContainText("수업 중");
      await expect(card.getByText("LIVE", { exact: true })).toHaveCount(0);
      await page.clock.fastForward("00:10:00");
      await expect(beta).toContainText("수업 중");
      await expect(card.getByRole("link", { name: /Beta.*정규반/ })).toHaveAttribute("href", "/workspace/lectures/102/sessions/202/attendance");
    });

    test(`강의 현황·검색·지난 강의·상세·재조회 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const origin = await installPreviewOrigin(page, BASE);
      await seedLectureAdmin(page, { preview: { origin, tenantCode: "jeongseongwon-lab" } });
      let failList = true;
      const lectures = initialLectures.map(lecture => ({ ...lecture, is_active: lecture.id !== 103 }));
      await page.route("**/api/v1/lectures/lectures/", route =>
        route.fulfill(failList ? { status: 400, json: { detail: "합성 조회 오류" } } : { json: lectures }),
      );
      await page.goto(`${origin}/workspace/lectures`, { waitUntil: "domcontentloaded" });
      const summary = page.getByRole("region", { name: "강의 현황" });
      await expect(page.getByText("강의를 불러오지 못했습니다.", { exact: true })).toBeVisible();
      await expect(summary).toContainText(/진행 중\s*—/);
      await expect(summary).toContainText(/지난 강의\s*—/);
      failList = false;
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(summary).toContainText(/진행 중\s*2개/);
      await expect(summary).toContainText(/지난 강의\s*1개/);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await expect(summary.locator('a[aria-current="page"]')).toContainText("진행 중");
      await expect(page.getByRole("heading", { name: "강의 관리", exact: true })).toHaveCount(1);
      await expect(page.locator("main .domain-header__tabs-wrap")).toHaveCount(0);
      const row = page.getByRole("link", { name: "Alpha 강의 열기" });
      await expect(row).toBeVisible();
      if (width >= 1100) {
        expect((await row.boundingBox())!.y).toBeLessThan(420);
        const rail = page.locator("#admin-workspace-sidebar");
        await expect(rail).toHaveCSS("width", "96px");
        await expect(rail.getByRole("link", { name: "강의", exact: true })).toHaveCSS("flex-direction", "column");
        await expect(rail.getByRole("link", { name: "강의", exact: true })).toHaveAttribute("aria-current", "page");
      }
      await expect(page.getByRole("button", { name: "강의 추가", exact: true })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath(`lecture-summary-${width}.png`) });
      const search = page.getByRole("textbox", { name: "강의 검색" });
      await search.fill("Beta");
      await expect(page.getByRole("link", { name: "Beta 강의 열기" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Alpha 강의 열기" })).toHaveCount(0);
      await expect(summary).toContainText(/진행 중\s*2개/);
      await search.fill("");
      await page.getByRole("link", { name: "Alpha 강의 열기" }).click();
      await expect(page.getByRole("button", { name: "차시 설정", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`jsw-lecture-detail-${width}.png`), animations: "disabled" });
      await page.goBack();
      await summary.getByRole("link", { name: /지난 강의/ }).click();
      await expect(page.getByRole("link", { name: "Gamma 강의 열기" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("link", { name: "Gamma 강의 열기" })).toBeVisible();
      await expect(summary).toContainText(/지난 강의\s*1개/);
    });
  }
  test("강의 순서 저장 실패 복구·새로고침과 메뉴 열기 @jsw-current-session", async ({ page }, testInfo) => {
    const origin = await installPreviewOrigin(page, BASE);
    await page.setViewportSize({ width: 1366, height: 900 });
    const { reorderPayloads } = await seedLectureAdmin(page, {
      preview: { origin, tenantCode: "jeongseongwon-lab" }, failFirstReorder: true,
    });
    await page.goto(`${origin}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    const handle = page.getByRole("button", { name: "Alpha 순서 이동" });
    await handle.press("ArrowDown");
    await expect.poll(() => reorderPayloads.length).toBe(1);
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Alpha", "Beta", "Gamma"]);
    await handle.press("ArrowDown");
    await expect.poll(() => reorderPayloads.length).toBe(2);
    await expect(handle).toBeEnabled();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Beta", "Alpha", "Gamma"]);
    const rail = page.locator("#admin-workspace-sidebar");
    const toggle = rail.getByRole("button", { name: "학습·운영" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(rail.locator("ul:not([hidden]) a").first()).toBeVisible();
    expect(await rail.locator(".sidebar-scroll").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath("jsw-sidebar-open.png"), animations: "disabled" });
    await toggle.click();
    await page.getByRole("button", { name: "강의 이름 정렬" }).click();
    await expect(handle).toBeDisabled();
    await page.getByRole("button", { name: "기본 순서로 돌아가기" }).click();
    await expect(handle).toBeEnabled();
  });

  for (const { wrong, learningFeatures } of [
    { wrong: "host" }, { wrong: "tenant" },
    { wrong: "host", learningFeatures: true }, { wrong: "tenant", learningFeatures: true },
  ]) {
    test(`다른 ${wrong}에서 전용 강의를 열지 않는다 · 기능 ${learningFeatures ? "활성" : "미지정"} @jsw-current-session`, async ({ page }) => {
      const origin = await installPreviewOrigin(page, BASE, wrong === "host" ? new URL(BASE).host : undefined);
      const tenantCode = wrong === "tenant" ? "hakwonplus" : "jeongseongwon-lab";
      await seedLectureAdmin(page, { preview: { origin, tenantCode, learningFeatures } });
      const dayQueries: string[] = [];
      page.on("request", request => {
        const url = new URL(request.url());
        if (url.pathname.endsWith("/lectures/sessions/") && url.searchParams.has("date")) dayQueries.push(url.href);
      });
      await page.goto(`${origin}/workspace/lectures`, { waitUntil: "domcontentloaded" });
      if (wrong === "tenant") {
        await expect(page.getByText(/접속한 주소와 학원 정보가 일치하지 않습니다/)).toBeVisible();
        await expect(page.getByRole("link", { name: "Alpha 강의 열기" })).toHaveCount(0);
        expect(dayQueries).toEqual([]);
        await page.route("**/api/v1/core/program/", route => route.fulfill({ json: {
          tenantCode: "jeongseongwon-lab", display_name: "정성원영어", is_active: true, ui_config: {}, feature_flags: {},
        } }));
        await page.getByRole("button", { name: "다시 시도" }).click();
        await expect(page.locator("html[data-jsw-workspace]")).toHaveCount(1);
        await expect(page.getByRole("region", { name: "강의 현황" })).toBeVisible();
        return;
      }
      await expect(page.getByRole("link", { name: "Alpha 강의 열기" })).toBeVisible();
      await expect(page.getByRole("region", { name: "강의 현황" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "현재 수업" })).toHaveCount(0);
      await expect(page.locator("main .lecture-overview")).toHaveCount(0);
      await expect(page.locator("main .domain-header__tabs-wrap")).toBeVisible();
      expect(dayQueries).toEqual([]);
    });
  }
});

async function rowTitles(page: Page) {
  return page.locator("main tbody tr").evaluateAll((rows) => rows.map((row) => row.querySelectorAll("td")[1]?.textContent?.trim() ?? ""));
}

async function normalizedRowTitles(page: Page) {
  return (await rowTitles(page)).map((title) => title.includes("Alpha") ? "Alpha" : title.includes("Beta") ? "Beta" : "Gamma");
}

test.describe("강의 관리 영구 순서와 레이아웃", () => {
  test("기존 강의를 다시 열어도 입력값을 유지하며 저장 실패 복구·종료일 해제를 저장한다 @dialog-journey", async ({ page }, testInfo) => {
    const { edits, updateSubject } = await seedLectureAdmin(page, { failFirstEdit: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    const settings = page.getByRole("button", { name: "Alpha 설정", exact: true });
    const modal = page.getByRole("dialog", { name: "강의 수정", exact: true });
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await settings.scrollIntoViewIfNeeded();
      // Preserve the browser's own tab order (WebKit may skip links).
      await settings.focus();
      await page.keyboard.press("Shift+Tab");
      const previousFocus = await page.evaluateHandle(() => document.activeElement);
      await settings.click();
      await expect(page.getByRole("dialog", { name: "강의 설정", exact: true })).toHaveCount(0);
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await menu.getByRole("menuitem", { name: "강의 수정", exact: true }).press("Escape");
      await expect(menu).toBeHidden();
      await expect(settings).toBeFocused();
      await settings.press("ArrowDown");
      await expect(menu.getByRole("menuitem", { name: "강의 수정", exact: true })).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(menu).toBeHidden();
      await expect.poll(() => previousFocus.evaluate((element) => element === document.activeElement)).toBe(true);
      await previousFocus.dispose();
      await settings.click();
      await expect(menu).toBeVisible();
      await expect(page.locator(".lecture-actions-dropdown:visible")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: testInfo.outputPath(`lecture-menu-${width}.png`), animations: "disabled" });
      await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
      await expect(menu).toBeHidden();
      await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("Alpha");
      const appearance = modal.getByRole("button", { name: "목록 표기 및 색상" });
      const chip = modal.getByLabel("아이콘(딱지 2글자)");
      await expect(appearance).toHaveAttribute("aria-expanded", "false");
      await expect(chip).toBeHidden();
      await appearance.click();
      await expect(chip).toHaveValue("A");
      const customColor = modal.getByLabel("직접 색상 선택");
      await expect(customColor).toHaveValue("#3b82f6");
      await modal.getByRole("button", { name: "색상 #22c55e 선택", exact: true }).click();
      await chip.fill("수학");
      await appearance.click();
      await expect(chip).toBeHidden();
      await appearance.press("Enter");
      await expect(chip).toHaveValue("수학");
      await expect(customColor).toHaveValue("#22c55e");
      await expect(customColor).toHaveAttribute("type", "color");
      await expect(customColor).toBeEnabled();
      await chip.fill("A");
      await modal.getByRole("button", { name: "색상 #3b82f6 선택", exact: true }).click();
      await appearance.click();
      await modal.getByLabel("강의 이름 (필수)").scrollIntoViewIfNeeded();
      await expect(modal.getByLabel("과목 (필수)")).toHaveValue(width === 1366 ? "과학" : "물리");
      await expect(modal.getByLabel("설명", { exact: true })).toHaveValue("기존 설명을 보존합니다.");
      await expect(modal.getByLabel("담당 강사 (필수)")).toContainText("관리자");
      await expect(modal.locator(".shared-date-picker-trigger").first()).toContainText("2026");
      await expect(modal.getByRole("button", { name: "시작 시간 선택", exact: true })).toContainText("오전 9:00");
      await page.screenshot({ path: testInfo.outputPath(`lecture-edit-${width}.png`), animations: "disabled" });
      if (width === 390) {
        const instructor = await modal.getByLabel("담당 강사 (필수)").boundingBox();
        const subject = await modal.getByLabel("과목 (필수)").boundingBox();
        expect(subject!.y).toBeGreaterThan(instructor!.y + instructor!.height);
      }
      const dimensions = await modal.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
      await modal.getByLabel("강의 이름 (필수)").fill("취소할 초안");
      await modal.getByRole("button", { name: "취소", exact: true }).click();
      updateSubject("물리");
    }
    await settings.click();
    await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("Alpha");
    await modal.getByLabel("강의 이름 (필수)").fill("수정된 과학 강의");
    await modal.getByRole("button", { name: "종료일 지우기", exact: true }).click();
    await modal.getByRole("button", { name: "수정", exact: true }).click();
    await expect(modal.getByRole("alert")).toContainText("다시 시도");
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("수정된 과학 강의");
    await modal.getByRole("button", { name: "수정", exact: true }).click();
    await expect(modal).toHaveCount(0);
    expect(edits).toHaveLength(2);
    expect(edits[1]).toMatchObject({ title: "수정된 과학 강의", name: "관리자", subject: "물리", description: "기존 설명을 보존합니다.", start_date: "2026-08-01", end_date: null, lecture_time: "09:00~10:00", color: "#3b82f6", chip_label: "A" });
    await page.reload();
    await expect(page.getByRole("link", { name: "수정된 과학 강의 강의 열기", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "수정된 과학 강의 설정", exact: true }).click();
    await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("수정된 과학 강의");
    await expect(modal.getByRole("button", { name: "종료일 지우기", exact: true })).toHaveCount(0);
  });

  test("조회 실패는 재시도하고 메뉴의 종료 취소·종료·복원은 대상 강의에만 반영한다", async ({ page }) => {
    const { edits, recoverDetail } = await seedLectureAdmin(page, { failDetail: true });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    const settings = page.getByRole("button", { name: "Alpha 설정", exact: true });
    await settings.focus();
    await settings.press("ArrowDown");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "강의 수정", exact: true })).toBeFocused();
    await page.getByRole("menuitem", { name: "강의 수정", exact: true }).press("Escape");
    await expect(settings).toBeFocused();
    await settings.click();
    await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "강의 수정", exact: true });
    await expect(modal.getByText("강의 정보를 불러오지 못했습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(modal.getByRole("button", { name: "수정", exact: true })).toBeDisabled();
    recoverDetail();
    await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("Alpha");
    await modal.getByRole("button", { name: "취소", exact: true }).click();
    await settings.click();
    await page.getByRole("menuitem", { name: "강의 종료", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "강의 종료", exact: true });
    await expect(confirmation).toContainText("Alpha");
    await confirmation.getByRole("button", { name: "취소", exact: true }).click();
    expect(edits).toHaveLength(0);
    await settings.click();
    await page.getByRole("menuitem", { name: "강의 종료", exact: true }).click();
    await confirmation.getByRole("button", { name: "종료", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/lectures\/past/);
    await page.reload();
    await expect(settings).toBeVisible();
    await settings.click();
    await page.getByRole("menuitem", { name: "강의 복원", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/lectures\/?$/);
    await page.reload();
    await expect(page.getByRole("link", { name: "Alpha 강의 열기", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Beta 강의 열기", exact: true })).toBeVisible();
    expect(edits).toEqual([{ is_active: false }, { is_active: true }]);
  });

  test("강의 삭제는 취소를 기본으로 두고 연결 기록을 보호하며 빈 강의만 삭제한다 @dialog-journey", async ({ page }, testInfo) => {
    const { deletes } = await seedLectureAdmin(page, { includeEmptyLecture: true, activeQrLectureId: 102 });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    const confirmation = page.getByRole("alertdialog", { name: "강의 삭제", exact: true });
    const cancel = confirmation.getByRole("button", { name: "취소", exact: true });
    const confirmDelete = confirmation.getByRole("button", { name: "영구 삭제", exact: true });
    const alphaSettings = page.getByRole("button", { name: "Alpha 설정", exact: true });
    const alphaLink = page.getByRole("link", { name: "Alpha 강의 열기", exact: true });

    const menu = page.getByRole("menu");
    async function openDeleteConfirmation(title: string) {
      // A closed dropdown stays in the accessibility tree during its exit animation.
      await expect(menu).toHaveCount(0);
      const trigger = page.getByRole("button", { name: `${title} 설정`, exact: true });
      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(menu).toHaveCount(1);
      await menu.getByRole("menuitem", { name: "강의 삭제", exact: true }).click();
      await expect(confirmation).toContainText(`“${title}” 강의`);
    }

    await openDeleteConfirmation("Alpha");
    await expect(confirmation).toContainText("복구할 수 없습니다");
    await expect(confirmation).toContainText("사용을 중지한 출결 QR");
    await expect(confirmation).toContainText("강의 종료");
    await expect(cancel).toBeFocused();
    await cancel.press("Enter");
    await expect(confirmation).toBeHidden();
    await expect(alphaSettings).toBeFocused();
    expect(deletes).toEqual([]);

    await openDeleteConfirmation("Alpha");
    await confirmDelete.click();
    await expect(page.getByText("연결된 기록이 있어 강의를 삭제할 수 없습니다.", { exact: false }).first()).toBeVisible();
    await expect(alphaLink).toBeVisible();
    expect(deletes).toEqual([101]);

    await expect(alphaSettings).toBeFocused();
    await openDeleteConfirmation("Beta");
    await confirmDelete.click();
    await expect(page.getByText(/출결 도구 → 출결 QR 출력에서 해당 QR을 선택해 사용을 중지하세요/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Beta 강의 열기", exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const emptySettings = page.getByRole("button", { name: "잘못 등록한 강의 설정", exact: true });
    await openDeleteConfirmation("잘못 등록한 강의");
    await expect(confirmDelete).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("lecture-delete-390.png"), animations: "disabled" });
    await confirmDelete.click();
    await expect(emptySettings).toHaveCount(0);
    expect(deletes).toEqual([101, 102, 104]);
    await page.reload();
    await expect(alphaLink).toBeVisible();
    await expect(page.getByRole("link", { name: "잘못 등록한 강의 강의 열기", exact: true })).toHaveCount(0);
  });

  test("목록은 작은 순서 손잡이와 강의별·전체 수강 등록 요약을 보여 준다", async ({ page }, testInfo) => {
    await seedLectureAdmin(page);
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });

    await expect(page.getByText("강의 3개 · 수강 등록 36명", { exact: true })).toBeVisible();
    const alphaRow = page.getByRole("link", { name: "Alpha 강의 열기", exact: true }).locator("xpath=ancestor::tr");
    await expect(alphaRow.getByText("12명", { exact: true })).toBeVisible();

    const alphaHandle = page.getByRole("button", { name: "Alpha 순서 이동", exact: true });
    const handleSize = await alphaHandle.evaluate((element) => element.getBoundingClientRect().width);
    expect(handleSize).toBeLessThanOrEqual(40);
    await expect(alphaHandle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(alphaHandle).toHaveCSS("border-top-width", "0px");
    await page.screenshot({ path: testInfo.outputPath("lecture-list-compact.png"), animations: "disabled" });
    await expect(page.getByRole("button", { name: "Alpha 아래로", exact: true })).toBeHidden();
    await alphaHandle.click();
    await expect(page.getByRole("group", { name: "Alpha 순서 변경", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Alpha 아래로", exact: true })).toBeVisible();
    await alphaHandle.press("Escape");
    await expect(page.getByRole("button", { name: "Alpha 아래로", exact: true })).toBeHidden();
  });

  test("키보드 순서 변경은 낙관 반영 후 실패 시 정확히 rollback하고 재시도한다", async ({ page }) => {
    const { reorderPayloads } = await seedLectureAdmin(page, { failFirstReorder: true });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });

    const alphaHandle = page.getByRole("button", { name: "Alpha 순서 이동", exact: true });
    await expect(alphaHandle).toHaveAttribute("draggable", "true");
    await alphaHandle.focus();
    await alphaHandle.press("ArrowDown");
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Beta", "Alpha", "Gamma"]);
    await expect.poll(() => reorderPayloads.length).toBe(1);
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Alpha", "Beta", "Gamma"]);

    await alphaHandle.press("ArrowDown");
    await expect.poll(() => reorderPayloads.length).toBe(2);
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Beta", "Alpha", "Gamma"]);
    expect(reorderPayloads[1]).toEqual({ scope: "ACTIVE", ordered_ids: [102, 101, 103] });

    const gammaHandle = page.getByRole("button", { name: "Gamma 순서 이동", exact: true });
    await expect(gammaHandle).toHaveAttribute("draggable", "true");
    await gammaHandle.dragTo(page.locator("main tbody tr").first());
    await expect.poll(() => reorderPayloads.length).toBe(3);
    expect(reorderPayloads[2]).toEqual({ scope: "ACTIVE", ordered_ids: [103, 102, 101] });
    await expect.poll(() => normalizedRowTitles(page)).toEqual(["Gamma", "Beta", "Alpha"]);

    await page.getByPlaceholder("강의 검색 (강의명/과목/강사/기간)").fill("Alpha");
    await expect(page.getByRole("button", { name: "Alpha 순서 이동", exact: true })).toBeDisabled();
    await expect(page.getByText("검색 또는 열 정렬 중에는 순서를 변경할 수 없습니다.")).toBeVisible();
  });

  test("스크롤한 강의 행에서 수정하면 저장 후 같은 위치의 설정 버튼으로 돌아온다 @dialog-journey", async ({ page }) => {
    const { edits } = await seedLectureAdmin(page, { extraLectures: 24 });
    await page.goto(`${BASE}/workspace/lectures`);
    for (const width of [1366, 1100, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      const trigger = page.getByRole("button", { name: "검수 강의 20 설정", exact: true });
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      const position = await trigger.boundingBox();
      expect(position).not.toBeNull();
      await page.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "강의 수정", exact: true });
      const subject = `수학 ${width}`;
      await expect(dialog.getByLabel("강의 이름 (필수)")).toHaveValue("검수 강의 20");
      await dialog.getByLabel("과목 (필수)").fill(subject);
      await dialog.getByRole("button", { name: "수정", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect.poll(async () => {
        const current = await trigger.boundingBox();
        return current ? Math.max(Math.abs(current.x - position!.x), Math.abs(current.y - position!.y)) : Infinity;
      }).toBeLessThanOrEqual(1);
      expect(edits[edits.length - 1]?.subject).toBe(subject);
    }
  });

  test("1100px 생성 모달은 세로 과밀 없이 보이고 시간 picker가 modal과 충돌하지 않는다", async ({ page }) => {
    await seedLectureAdmin(page);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "강의 추가", exact: true }).click();

    const modal = page.getByRole("dialog", { name: "강의 추가" });
    await expect(modal).toBeVisible();
    await expect.poll(() => modal.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(680);
    const metrics = await modal.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const form = element.querySelector<HTMLElement>(".lecture-create-modal-form")!;
      return { width: rect.width, height: rect.height, formClientHeight: form.clientHeight, formScrollHeight: form.scrollHeight };
    });
    expect(metrics.width).toBeGreaterThanOrEqual(680);
    expect(metrics.height).toBeLessThanOrEqual(720);
    expect(metrics.formScrollHeight).toBeLessThanOrEqual(metrics.formClientHeight + 1);
    await expect(modal.locator(".modal-footer")).toBeInViewport({ ratio: 1 });
    const footerHeight = await page.evaluate(() => matchMedia("(pointer: coarse)").matches ? 44 : 40);
    expect(await modal.locator(".modal-footer__actions .ds-button").evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().height),
    )).toEqual([footerHeight, footerHeight]);
    await expect(modal.locator(".modal-header__title")).toHaveCSS("font-size", "16px");
    await expect(modal.getByRole("button", { name: "목록 표기 및 색상" })).toHaveAttribute("aria-expanded", "false");
    const fieldSize = await page.evaluate(() => matchMedia("(max-width: 1023px), (pointer: coarse)").matches ? 44 : 40);
    await expect(modal.getByLabel("과목 (필수)")).toHaveCSS("height", `${fieldSize}px`);
    for (const name of ["과목 저장", "저장된 과목 불러오기"]) {
      const utility = modal.getByRole("button", { name, exact: true });
      await expect(utility).toHaveCSS("width", `${fieldSize}px`);
      await expect(utility).toHaveCSS("height", `${fieldSize}px`);
    }
    await page.screenshot({ path: test.info().outputPath("lecture-modal-1100.png"), animations: "disabled" });

    await page.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
    const popover = page.getByRole("dialog", { name: "시간 선택" });
    const collision = await popover.evaluate((element) => {
      const pop = element.getBoundingClientRect();
      const modalRect = document.querySelector(".admin-modal")!.getBoundingClientRect();
      return { popLeft: pop.left, popRight: pop.right, modalLeft: modalRect.left, modalRight: modalRect.right };
    });
    expect(collision.popLeft).toBeGreaterThanOrEqual(collision.modalLeft);
    expect(collision.popRight).toBeLessThanOrEqual(collision.modalRight);
  });

  test("390px 생성 모달과 portaled 시간 picker는 viewport를 벗어나지 않는다", async ({ page }) => {
    await seedLectureAdmin(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Alpha 순서 이동", exact: true }).click();
    await expect(page.getByRole("button", { name: "Alpha 아래로", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "강의 추가", exact: true }).click();

    const modal = page.getByRole("dialog", { name: "강의 추가" });
    await expect(modal).toBeVisible();
    await expect.poll(() => modal.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(360);
    await expect(modal.locator(".modal-footer")).toBeInViewport({ ratio: 1 });
    expect(await modal.locator(".modal-footer__actions .ds-button").evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().height),
    )).toEqual([44, 44]);
    await expect(modal.getByRole("button", { name: "목록 표기 및 색상" })).toHaveAttribute("aria-expanded", "false");
    const fieldSize = await page.evaluate(() => matchMedia("(max-width: 1023px), (pointer: coarse)").matches ? 44 : 40);
    await expect(modal.getByLabel("과목 (필수)")).toHaveCSS("height", `${fieldSize}px`);
    for (const name of ["과목 저장", "저장된 과목 불러오기"]) {
      const utility = modal.getByRole("button", { name, exact: true });
      await expect(utility).toHaveCSS("width", `${fieldSize}px`);
      await expect(utility).toHaveCSS("height", `${fieldSize}px`);
    }
    await page.screenshot({ path: test.info().outputPath("lecture-modal-390.png"), animations: "disabled" });
    await page.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
    const popover = page.getByRole("dialog", { name: "시간 선택" });
    const bounds = await popover.evaluate((element) => {
      const pop = element.getBoundingClientRect();
      const modalRect = document.querySelector(".admin-modal")!.getBoundingClientRect();
      return {
        popLeft: pop.left,
        popRight: pop.right,
        popTop: pop.top,
        popBottom: pop.bottom,
        modalLeft: modalRect.left,
        modalRight: modalRect.right,
      };
    });
    expect(bounds.popLeft).toBeGreaterThanOrEqual(bounds.modalLeft);
    expect(bounds.popRight).toBeLessThanOrEqual(bounds.modalRight);
    expect(bounds.popTop).toBeGreaterThanOrEqual(8);
    expect(bounds.popBottom).toBeLessThanOrEqual(844 - 8);
  });

  test("강의 표는 1100·1366·1920에서 가용 폭을 쓰고 390px에서는 표 안에서만 스크롤한다", async ({ page }) => {
    await seedLectureAdmin(page);
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });

    const table = page.locator("main table");
    await expect(table).toBeVisible({ timeout: 60_000 });
    for (const width of [1100, 1366, 1920]) {
      await page.setViewportSize({ width, height: width === 1100 ? 800 : 900 });
      await expect(table).toBeVisible({ timeout: 60_000 });
      const metrics = await table.evaluate((tableElement) => {
        const rect = tableElement.getBoundingClientRect();
        const owner = tableElement.parentElement!;
        return {
          tableWidth: rect.width,
          ownerWidth: owner.getBoundingClientRect().width,
          gripColumnWidth: tableElement.querySelector(".lecture-reorder-cell")!.getBoundingClientRect().width,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      }, undefined, { timeout: 60_000 });
      expect(metrics.tableWidth).toBeGreaterThanOrEqual(metrics.ownerWidth - 1);
      expect(metrics.gripColumnWidth).toBeCloseTo(40, 0);
      expect(metrics.documentScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileGrip = page.getByRole("button", { name: "Alpha 순서 이동", exact: true });
    await expect(table).toBeVisible({ timeout: 60_000 });
    await expect(mobileGrip).toBeVisible({ timeout: 60_000 });
    const mobile = await table.evaluate((tableElement) => {
      const owner = tableElement.parentElement!;
      return {
        tableWidth: tableElement.getBoundingClientRect().width,
        ownerWidth: owner.getBoundingClientRect().width,
        ownerScrollWidth: owner.scrollWidth,
        documentScrollWidth: document.documentElement.scrollWidth,
      };
    }, undefined, { timeout: 60_000 });
    const gripBounds = await mobileGrip.evaluate((grip) => {
      const rect = grip.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }, undefined, { timeout: 60_000 });
    expect(mobile.tableWidth).toBeGreaterThan(mobile.ownerWidth);
    expect(mobile.ownerScrollWidth).toBeGreaterThan(mobile.ownerWidth);
    expect(mobile.documentScrollWidth).toBeLessThanOrEqual(390);
    expect(gripBounds.width).toBeGreaterThanOrEqual(40);
    expect(gripBounds.height).toBeGreaterThanOrEqual(40);
  });

  test("차시 편집 dialog는 1100px main 영역 안에서 trigger 방향으로 열린다", async ({ page }) => {
    await seedLectureAdmin(page);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(`${BASE}/workspace/lectures/101`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "차시 설정", exact: true }).click();
    await page.getByRole("button", { name: "수정", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "차시 설정 편집" });
    const result = await dialog.evaluate((element) => {
      const main = document.querySelector("main")!.getBoundingClientRect();
      const trigger = document.querySelector('[aria-label="차시 설정"]')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return { dialogLeft: rect.left, dialogRight: rect.right, mainLeft: main.left, triggerLeft: trigger.left };
    });
    expect(result.dialogLeft).toBeGreaterThanOrEqual(result.mainLeft);
    expect(result.dialogLeft).toBeGreaterThanOrEqual(result.triggerLeft - 1);
    expect(result.dialogRight).toBeLessThanOrEqual(1100 - 8);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "차시 설정", exact: true })).toBeFocused();
  });
});
