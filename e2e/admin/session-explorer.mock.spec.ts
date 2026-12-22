import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { createLocalJwt, installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const base = getBaseUrl("admin");
const longName = "고등 수학 심화반 중간고사 대비 개념 정리와 실전 문제풀이";
const lectures = [{ id: 11, title: "과학 탐구" }, { id: 21, title: longName }];
const sessions = [
  { id: 21, lecture: 11, title: "1차시", order: 1, date: "2026-08-12" },
  { id: 31, lecture: 21, title: "1차시", order: 1, date: "2026-09-03" },
  { id: 32, lecture: 21, title: "2차시", order: 2, date: "2026-09-10" },
];

function total(score: number | null) {
  return { score, max_score: 100, complete: score != null, selected_count: 1, scored_count: Number(score != null) };
}

async function install(page: Page) {
  await installTenantOneInitScript(page);
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token + "-refresh");
  }, createLocalJwt());
  const state = { fail: true, reads: [] as number[], writes: [] as string[] };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (request.method() !== "GET") {
      state.writes.push(path);
      return reply({}, 405);
    }
    if (path === "/lectures/lectures/") return reply(lectures);
    if (path === "/lectures/sessions/") return reply(sessions);
    const match = path.match(/^\/results\/admin\/sessions\/(\d+)\/scores\/$/);
    if (match) {
      const id = Number(match[1]);
      state.reads.push(id);
      if (id === 32 && state.fail) return reply({ detail: "조회 실패" }, 503);
      const meta = { exams: [{ exam_id: 41, title: "함수의 극한" }], homeworks: [{ homework_id: 51, title: "연습문제" }] };
      const rows = ["김다온", "이하늘", "박지민", "윤서진", "최지우"].map((student_name, index) => ({
        student_name, enrollment_id: 100 + index, lecture_title: longName, lecture_chip_label: "수학",
        exam_total: total([0, 92, null, 83, 100][index]), homework_total: total([80, 100, 75, 50, 95][index]),
        exams: [{ ...meta.exams[0], block: { correction_status: ["PENDING", "COMPLETED", null, "PENDING", "NOT_REQUIRED"][index] } }],
        homeworks: [],
      }));
      return reply({ meta, rows: id === 32 ? rows : [] });
    }
    if (path === "/exams/") return reply([{ id: 41, title: "함수의 극한", max_score: 100, created_at: "2026-09-10" }]);
    if (path === "/media/videos/public-session/") return reply({ lecture_id: 90, session_id: 91 });
    if (path === "/media/videos/folders/") return reply([
      { id: 4, parent_id: null, name: "수업 자료" }, { id: 5, parent_id: 4, name: "풀이 영상" },
    ]);
    if (path === "/media/videos/") {
      const session = Number(url.searchParams.get("session"));
      return reply(["기초 개념 강의", "심화 문제 해설"].map((title, index) => ({
        id: 70 + index, title, session_id: session, folder: session === 91 ? 5 : null,
        status: "READY", duration: 300, source_type: "s3", order: index + 1,
      })));
    }
    if (path === "/staffs/me/") return reply({ id: 12, is_working: false, work_types: [] });
    if (path === "/lectures/attendance/arrival-overview/") return reply({ students: [], sessions: [], summary: {} });
    if (path === "/core/landing/admin/consult/") return reply({ items: [], summary: { total: 0, unread: 0 } });
    return reply({ count: 0, results: [], items: [], homework_review_by_homework: {} });
  });
  await installLocalAuthApiStubs(page);
  return state;
}

async function capture(page: Page, info: TestInfo, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const file = `${name}-${page.viewportSize()!.width}.png`;
  const body = await page.screenshot({ path: info.outputPath(file), animations: "disabled" });
  await info.attach(file, { body, contentType: "image/png" });
}

test.use({ serviceWorkers: "block" });
test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(base), "Local route mocks only");

for (const width of [1366, 1100, 390]) {
  test(`성적 트리 검색·오류 복구·정렬과 경로 복원 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await install(page);
    await gotoAndSettle(page, `${base}/workspace/results/tree`);
    const nav = page.getByRole("navigation", { name: "강의 차시 트리" });
    await expect(page.getByText("이 차시에 등록된 학생이 없습니다")).toBeVisible();
    const picker = nav.getByRole("button", { name: "강의·차시 찾기" });
    if (width === 390) await picker.click();
    await expect(nav.getByRole("button", { name: /수학.*펼치기/ })).toBeVisible();
    const search = nav.getByRole("searchbox");
    await search.fill("수학 09.10");
    await expect(nav.getByText("과학 탐구")).toHaveCount(0);
    await nav.getByRole("button", { name: /^2차시/ }).press("Enter");
    await expect(page.getByText("이 차시의 성적을 불러오지 못했습니다")).toBeVisible();
    if (width === 390) {
      await expect(picker).toHaveAttribute("aria-expanded", "false");
      await picker.click();
    }
    await expect(search).toHaveValue("수학 09.10");
    state.fail = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    const table = page.getByRole("table", { name: "학생별 성적" });
    await expect(table.getByRole("row").filter({ hasText: "김다온" })).toContainText("0 / 100");
    await expect(table).toContainText("집계 중");
    await search.press("Escape");
    await expect(nav.locator('[aria-current="page"]')).toContainText("2차시");
    if (width === 390) {
      await capture(page, info, "results-picker");
      await picker.click();
      await expect(table.locator("tbody tr").first()).toBeInViewport();
    }
    await capture(page, info, "results-tree");
    await table.getByRole("button", { name: "시험 합계" }).click();
    await expect(table.locator("tbody tr").first()).toContainText("최지우");
    await expect(table.locator("tbody tr").last()).toContainText("박지민");
    await page.getByRole("button", { name: /오답 미완료 2/ }).click();
    await page.getByRole("searchbox", { name: /초성/ }).fill("ㄱㄷㅇ");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("searchbox", { name: /초성/ }).fill("없는학생");
    await page.getByRole("button", { name: "검색·필터 초기화" }).click();
    await expect(table.locator("tbody tr")).toHaveCount(5);
    await page.reload();
    await expect(table).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toContainText("2차시");
    await page.getByRole("navigation", { name: "경로" }).getByRole("button", { name: longName }).click();
    await expect(page).toHaveURL(/tree=31$/);
    await gotoAndSettle(page, `${base}/workspace/results/tree?tree=99999`);
    await expect(page.getByText("선택한 차시를 찾을 수 없습니다")).toBeVisible();
    expect(state.reads).not.toContain(99999);
    expect(state.writes).toEqual([]);
  });
}

for (const width of [1366, 390]) {
  test(`공개 영상 하위 폴더·제목 검색과 시험 트리 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await install(page);
    await gotoAndSettle(page, `${base}/workspace/videos/tree`);
    const nav = page.getByRole("navigation", { name: "영상 폴더 트리" });
    if (width === 390) await nav.getByRole("button", { name: "폴더·차시 찾기" }).click();
    await nav.getByRole("searchbox").fill("자료 풀이");
    await nav.getByTitle("풀이 영상", { exact: true }).click();
    await expect(page).toHaveURL(/tree=folder-5$/);
    await page.reload();
    await expect(nav.getByTitle("풀이 영상", { exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "심화 문제 해설" })).toBeVisible();
    await capture(page, info, "video-tree");
    await page.getByRole("searchbox", { name: "이 폴더에서 영상 검색" }).fill("기초");
    await expect(page.getByRole("button", { name: "심화 문제 해설" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "기초 개념 강의" })).toBeVisible();
    await page.getByRole("navigation", { name: "경로" }).getByRole("button", { name: "수업 자료" }).click();
    await expect(page.getByText("등록된 영상이 없습니다", { exact: true })).toBeVisible();
    await gotoAndSettle(page, `${base}/workspace/exams?tree=32`);
    await expect(page.getByText("함수의 극한", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "강의 차시 트리" }).locator('[aria-current="page"]')).toContainText("2차시");
    await capture(page, info, "exam-tree");
    expect(state.writes).toEqual([]);
  });
}
