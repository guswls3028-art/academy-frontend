import { test, expect } from "../fixtures/strictTest";
import type { Locator, Page } from "@playwright/test";
import { apiCall } from "../helpers/api";
import { loginViaUI } from "../helpers/auth";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { waitForRenderSettled } from "../helpers/wait";

test.use({ screenshot: "off", trace: "off", video: "off" });

const VISIBLE_DIALOG = "[role='dialog']:visible, .admin-modal-overlay:visible";

type ListEnvelope<T> = T[] | { results?: T[]; items?: T[] };

type LectureApiRow = {
  id?: unknown;
  title?: unknown;
  is_active?: unknown;
};

type SessionApiRow = {
  id?: unknown;
};

type TargetLecture = {
  id: number;
  title: string;
};

function rows<T>(value: ListEnvelope<T> | unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value != null && typeof value === "object") {
    const record = value as { results?: unknown; items?: unknown };
    if (Array.isArray(record.results)) return record.results as T[];
    if (Array.isArray(record.items)) return record.items as T[];
  }
  return [];
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeLecture(row: LectureApiRow): TargetLecture | null {
  const id = numberOrNull(row.id);
  if (id == null || row.is_active === false) return null;
  const title = typeof row.title === "string" && row.title.trim()
    ? row.title.trim()
    : `Lecture ${id}`;
  return { id, title };
}

async function findActiveLectureWithSession(page: Page): Promise<TargetLecture | null> {
  const lecturesRes = await apiCall<ListEnvelope<LectureApiRow>>(page, "GET", "/lectures/lectures/");
  expect(lecturesRes.status, "read active lecture candidates").toBe(200);

  const lectures = rows<LectureApiRow>(lecturesRes.body)
    .map(normalizeLecture)
    .filter((lecture): lecture is TargetLecture => lecture != null);

  for (const lecture of lectures) {
    const sessionsRes = await apiCall<ListEnvelope<SessionApiRow>>(
      page,
      "GET",
      `/lectures/sessions/?lecture=${lecture.id}`,
    );
    expect(sessionsRes.status, `read sessions for lecture ${lecture.id}`).toBe(200);

    const sessions = rows<SessionApiRow>(sessionsRes.body)
      .filter((session) => numberOrNull(session.id) != null);
    if (sessions.length > 0) return lecture;
  }

  return null;
}

function sessionTab(page: Page, label: "성적" | "시험" | "과제"): Locator {
  return page.getByRole("tab", { name: label, exact: true }).first();
}

async function openLectureFromList(page: Page, lecture: TargetLecture): Promise<void> {
  const lecturesLink = page.locator('nav a[href="/workspace/lectures"], aside a[href="/workspace/lectures"], [class*=sidebar] a[href="/workspace/lectures"]')
    .filter({ hasText: "강의" })
    .first();
  await expect(lecturesLink, "sidebar lectures link").toBeVisible({ timeout: 10_000 });
  await lecturesLink.click();
  await waitForRenderSettled(page, { timeout: 15_000 });
  await expect(page).toHaveURL(/\/workspace\/lectures(?:\/)?$/);
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);

  const table = page.locator('[data-guide="lectures-table"]');
  await expect(table, "admin lecture table").toBeVisible({ timeout: 15_000 });

  const lectureRow = table.locator("tbody tr").filter({ hasText: lecture.title }).first();
  await expect(lectureRow, `lecture row "${lecture.title}"`).toBeVisible({ timeout: 10_000 });
  const lectureOpenButton = lectureRow.getByRole("link", {
    name: `${lecture.title} 강의 열기`,
    exact: true,
  });
  await expect(lectureOpenButton, `lecture open button "${lecture.title}"`).toBeVisible({ timeout: 10_000 });
  // This same read-only journey also runs after promotion against the live bundle.
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const grip = lectureRow.getByRole("button", { name: `${lecture.title} 순서 이동`, exact: true });
    await expect(grip).toBeVisible();
    await expect(grip).toHaveCSS("width", "40px");
    await expect(grip).toHaveCSS("border-top-width", "0px");
    const settings = lectureRow.getByRole("button", { name: `${lecture.title} 설정`, exact: true });
    await settings.scrollIntoViewIfNeeded();
    await settings.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "강의 수정", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "강의 삭제", exact: true })).toBeVisible();
    const bounds = await menu.evaluate((element) => ({ left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right }));
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(width + 1);
    await menu.getByRole("menuitem", { name: "강의 수정", exact: true }).press("Escape");
    await expect(settings).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await lectureOpenButton.click();

  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${lecture.id}(?:[/?#]|$)`), { timeout: 10_000 });
  await waitForRenderSettled(page, { timeout: 15_000 });
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);
}

async function openFirstSessionFromLecture(page: Page): Promise<void> {
  const sessionBlock = page.locator("button.session-block:not(.session-block--add)").first();
  await expect(sessionBlock, "lecture detail should expose at least one session block").toBeVisible({ timeout: 15_000 });
  await sessionBlock.click();

  await expect(page).toHaveURL(/\/workspace\/lectures\/\d+\/sessions\/\d+\/attendance(?:[/?#]|$)/, {
    timeout: 10_000,
  });
  await waitForRenderSettled(page, { timeout: 15_000 });
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);
}

async function exerciseAttendanceTools(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  const url = page.url();
  const trigger = page.getByRole("button", { name: "출결 도구", exact: true });
  const dialog = page.getByRole("dialog", { name: "출결 도구", exact: true });
  const close = dialog.getByRole("button", { name: "대화상자 종료" });
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await trigger.click();
    await expect(dialog.getByRole("heading", { name: "출결 도구", exact: true })).toBeInViewport();
    await expect(close).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "엑셀 다운로드", exact: true })).toBeVisible();
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    const path = test.info().outputPath(`attendance-tools-${width}.png`);
    await dialog.screenshot({ path, animations: "disabled" });
    await test.info().attach(`attendance-tools-${width}`, { path, contentType: "image/png" });
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  if (viewport) await page.setViewportSize(viewport);
}

async function assertCoreSessionTabs(page: Page): Promise<void> {
  for (const label of ["성적", "시험", "과제"] as const) {
    await expect(sessionTab(page, label), `${label} tab should be visible`).toBeVisible({ timeout: 10_000 });
  }
}

async function clickSessionTab(page: Page, label: "성적" | "시험" | "과제", path: string): Promise<void> {
  const tab = sessionTab(page, label);
  await expect(tab, `${label} tab should be clickable`).toBeVisible({ timeout: 10_000 });
  await tab.click();

  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/\\d+/sessions/\\d+/${path}(?:\\?.*)?$`), {
    timeout: 10_000,
  });
  await waitForRenderSettled(page, { timeout: 15_000 });
  await expect(sessionTab(page, label), `${label} tab active state`).toHaveClass(/is-active/);
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);
}

async function visibleDialog(page: Page): Promise<Locator> {
  const dialog = page.locator(VISIBLE_DIALOG).first();
  await expect(dialog, "assessment dialog").toBeVisible({ timeout: 10_000 });
  return dialog;
}

async function closeDialog(page: Page): Promise<void> {
  const dialog = page.locator(VISIBLE_DIALOG).first();
  const cancel = dialog.getByRole("button", { name: /^취소$/ }).first();
  if (await cancel.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await cancel.click();
  } else {
    const close = dialog.getByRole("button", { name: /닫기|Close/ }).first();
    if (await close.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await close.click();
    } else {
      await page.keyboard.press("Escape");
    }
  }
  await expect(page.locator(VISIBLE_DIALOG).first()).toBeHidden({ timeout: 5_000 });
}

async function openCreateAssessmentModal(page: Page, trigger: Locator, kind: "시험" | "과제"): Promise<void> {
  await expect(trigger, `${kind} create trigger`).toBeVisible({ timeout: 10_000 });
  await trigger.click();

  const dialog = await visibleDialog(page);
  await expect(dialog).toContainText(kind);
  await expect(dialog).toContainText("어떻게 만들까요?");

  const directCreateLabel = kind === "시험" ? "빠르게 여러 개 만들기" : "처음부터 만들기";
  const fromScratch = dialog.getByRole("button", { name: new RegExp(directCreateLabel) }).first();
  await expect(fromScratch, `${kind} from-scratch option`).toBeVisible({ timeout: 5_000 });
  await fromScratch.click();

  if (kind === "시험") {
    await expect(dialog).toContainText("커트라인");
  } else {
    await expect(dialog.getByRole("group", { name: "커트라인 기준" })).toBeVisible();
  }
  const submit = dialog.getByRole("button", { name: new RegExp(`${kind} 만들기`) });
  await expect(submit).toBeDisabled();

  // Only blank, unsaved rows are added. The production check never enters data or submits.
  const viewport = page.viewportSize();
  const inputMode = await page.evaluate(() => /Win/i.test(navigator.platform) ? "text" : "decimal");
  try {
    for (const [row, width] of [[1, 1366], [2, 390]] as const) {
      await page.setViewportSize({ width, height: 900 });
      const title = dialog.getByLabel(`${kind} ${row} 제목`, { exact: true });
      await expect(title).toHaveValue("");
      for (const label of ["만점", "커트라인"]) {
        const score = dialog.getByLabel(`${kind} ${row} ${label}`, { exact: true });
        await expect(score).toBeVisible();
        await expect(score).toHaveAttribute("type", "text");
        await expect(score).toHaveAttribute("inputmode", inputMode);
      }
      await dialog.getByRole("button", { name: "+ 추가", exact: true }).click();
      const next = dialog.getByLabel(`${kind} ${row + 1} 제목`, { exact: true });
      await expect(next).toBeFocused();
      await expect(next).toBeInViewport();
      await expect(submit).toBeDisabled();
      await expect.poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      console.log(JSON.stringify({ assessmentBlankRow: kind, width, inputMode }));
    }
  } finally {
    if (viewport) await page.setViewportSize(viewport);
  }

  await closeDialog(page);
}

async function exerciseScoresMoreMenu(page: Page): Promise<void> {
  const moreButton = page.getByRole("button", { name: "성적 도구" }).first();
  await expect(moreButton, "scores more menu button").toBeVisible({ timeout: 10_000 });
  await moreButton.click();

  const menu = page.locator(".scores-more-menu").first();
  await expect(menu).toBeVisible({ timeout: 5_000 });
  await expect(page.getByRole("button", { name: "시험 추가", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "과제 추가", exact: true }).first()).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /성적표 출력/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /클리닉 대상/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /수강생 일괄배정/ })).toBeVisible();

  await moreButton.click();
  await expect(menu).toBeHidden({ timeout: 5_000 });
}

async function inspectIndividualScoreReport(page: Page): Promise<void> {
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 390) {
      // The viewport changes before React moves the score tools into the mobile disclosure.
      const management = page.locator(".scores-management > summary").filter({ hasText: "차시·성적 작업" });
      const firstAssessment = page.getByRole("region", { name: "첫 시험 시작", exact: true });
      await expect(management.or(firstAssessment)).toBeVisible();
      await revealScoreManagement(page);
    }
    const tools = page.getByRole("button", { name: "성적 도구", exact: true });
    await tools.click();
    const entry = page.getByRole("menuitem", { name: /^개인 성적표/ });
    await expect(entry).toBeVisible();
    if (await entry.isDisabled()) {
      await page.getByRole("button", { name: "성적 도구 닫기", exact: true }).click();
      await expect(entry).toBeHidden();
      console.log(JSON.stringify({ individualScoreReport: "entry-unavailable", width }));
      continue;
    }

    await entry.click();
    const report = page.locator(".student-score-report-modal");
    await expect(report).toBeVisible();
    let view = "loading";
    await expect.poll(async () => {
      view = await report.evaluate((dialog) => {
        const frame = dialog.querySelector<HTMLIFrameElement>(".student-score-report-preview__iframe");
        if (frame?.contentDocument?.querySelector(".student-report-page")) return "preview";
        if (dialog.querySelector(".student-score-report-preview__empty")) return "empty";
        return "loading";
      });
      return view;
    }).not.toBe("loading");
    await expect(report.locator(".student-score-report-modal__title")).toBeInViewport({ ratio: 1 });
    await expect(report.getByRole("button", { name: "개인 성적표 PDF 다운로드", exact: true }))
      .toBeInViewport({ ratio: 1 });
    if (view === "preview") {
      const preview = report.getByRole("region", { name: "성적표 미리보기" });
      await expect.poll(() => preview.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
    console.log(JSON.stringify({ individualScoreReport: view, width }));
    await report.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(report).toBeHidden();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function openScoresToolAssessmentModal(page: Page, kind: "시험" | "과제"): Promise<void> {
  await openCreateAssessmentModal(page, page.getByRole("button", { name: `${kind} 추가`, exact: true }).first(), kind);
}

async function exerciseOmrIfAvailable(page: Page): Promise<"opened" | "not-rendered"> {
  const omrButton = page.getByRole("button", { name: /OMR 스캔 등록/ }).first();
  if (!(await omrButton.isVisible({ timeout: 1_500 }).catch(() => false))) {
    return "not-rendered";
  }

  await omrButton.click();

  const picker = page.locator(".scores-omr-picker").first();
  if (await picker.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await expect(picker).toContainText("시험 선택");
    const firstExam = picker.locator("button").first();
    await expect(firstExam, "OMR exam picker option").toBeVisible({ timeout: 5_000 });
    await firstExam.click();
  }

  const dialog = await visibleDialog(page);
  await expect(dialog).toContainText("OMR 스캔 등록");
  await closeDialog(page);
  return "opened";
}

function assessmentSection(page: Page, label: "시험" | "과제"): Locator {
  return assessmentRemote(page).locator("section").filter({ hasText: label }).first();
}

function assessmentRemote(page: Page): Locator {
  return page.locator('[data-testid="session-assessment-remote"]').first();
}

test.describe("admin real-use session assessment flow", () => {
  test.setTimeout(420_000);
  test.use({ viewport: { width: 1440, height: 900 } });

  test("clicks from lectures to a session and verifies assessment tabs/buttons read-only", async ({ page }) => {
    await loginViaUI(page, "admin");

    const targetLecture = await findActiveLectureWithSession(page);
    if (targetLecture == null) {
      throw new Error(
        "release E2E tenant has no active lecture with a session; this required assessment flow cannot be counted as passed",
      );
    }

    await openLectureFromList(page, targetLecture);
    await openFirstSessionFromLecture(page);
    await exerciseAttendanceTools(page);
    await assertCoreSessionTabs(page);

    await clickSessionTab(page, "성적", "scores");
    await expect(page.getByRole("button", { name: "성적 도구" }), "scores tools button").toBeVisible({
      timeout: 10_000,
    });
    await expect(assessmentRemote(page), "성적 탭은 시험/과제 리모컨을 렌더하지 않는다").toHaveCount(0);
    await exerciseScoresMoreMenu(page);
    await inspectIndividualScoreReport(page);
    await exerciseOmrIfAvailable(page);
    await openScoresToolAssessmentModal(page, "시험");
    await openScoresToolAssessmentModal(page, "과제");

    await clickSessionTab(page, "시험", "exams");
    await expect(assessmentRemote(page), "시험 탭은 시험/과제 리모컨을 유지한다").toBeVisible({ timeout: 10_000 });
    const examSection = assessmentSection(page, "시험");
    await expect(examSection, "시험 side panel section").toBeVisible({ timeout: 10_000 });
    await expect(examSection.getByText("시험", { exact: true }).first()).toBeVisible();
    await openCreateAssessmentModal(page, examSection.getByRole("button", { name: /^시험 추가$/ }).first(), "시험");

    await clickSessionTab(page, "과제", "assignments");
    await expect(assessmentRemote(page), "과제 탭은 시험/과제 리모컨을 유지한다").toBeVisible({ timeout: 10_000 });
    const homeworkSection = assessmentSection(page, "과제");
    await expect(homeworkSection, "과제 side panel section").toBeVisible({ timeout: 10_000 });
    await expect(homeworkSection.getByText("과제", { exact: true }).first()).toBeVisible();
    await openCreateAssessmentModal(page, homeworkSection.getByRole("button", { name: /^과제 추가$/ }).first(), "과제");
  });
});
