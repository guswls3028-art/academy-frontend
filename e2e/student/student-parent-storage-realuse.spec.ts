/** Admin storage and student/parent selected-child inventory/score writes in isolated qa-* development. */
import { expect, test } from "../fixtures/strictTest";
import type { Page, Request, Response, TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import type { InventoryFile, InventoryFolder, InventoryListResponse } from "../../src/shared/api/contracts/storage";
import {
  api,
  assertNoHorizontalOverflow,
  assertQaStudentParentRuntime,
  cleanupQaFamily,
  createQaFamily,
  installQaStudentParentBoundary,
  loginAdmin,
  loginThroughUi,
  logoutStudentApp,
  QA_BASE,
  reloadStudentApp,
  seedBrowserAuth,
  selectParentStudentThroughUi,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
} from "../helpers/qaStudentParentScenario";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { installReleaseContextGuard, releaseBoundaryFromEnv, type ReleaseContextGuard } from "../helpers/releaseApiBoundary";
import { gotoAndSettle } from "../helpers/wait";

test.setTimeout(360_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

let family: QaFamily | null = null;
let adminAccess = "";
const fileIds: string[] = [];
const folderIds: string[] = [];
const adminItems: { kind: "files" | "folders"; id: string }[] = [];
const runStamp = Date.now();
const studentFile = `qa-student-inventory-${runStamp}.pdf`;
const parentFile = `qa-parent-inventory-${runStamp}.pdf`;
const scoreFile = `qa-parent-score-${runStamp}.pdf`;
const evidencePhoto = "qa-school-report.png";
const folderName = `QA 학부모 폴더 ${runStamp}`;

async function submitSchoolReportPhoto(page: Page, primary: QaFamily["students"][number], testInfo: TestInfo) {
  const notice = page.getByRole("complementary", { name: "미제출 성적 안내" });
  await gotoAndSettle(page, QA_BASE + "/student/submit", { timeout: 30_000 });
  await notice.getByRole("link", { name: /2학기 중간 성적표 원본을 제출해 주세요/ }).click();
  await expect(notice).toContainText("원본 필수");
  await expect(page.getByText("선생님이 성적표 원본을 요청했어요", { exact: true })).toBeVisible();
  await expect(page.getByText("92.5", { exact: true })).toBeVisible();
  const reportUrl = page.url();
  await page.getByRole("link", { name: "성적표 사진·PDF 제출" }).click();
  await expect(page).toHaveURL(/\/student\/submit\/score\?academic_year=\d{4}&semester=2&exam_round=first/);
  const renderPhoto = async (final: boolean) => Buffer.from(await page.evaluate((complete) => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = complete ? 190 : 112;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "32px Arial, sans-serif";
    context.fillText(complete ? "Math: 89/100" : "Math: 88/100", 48, 68);
    if (complete) {
      context.fillText("English: 90/100", 48, 114);
      context.font = "18px Arial, sans-serif";
      context.fillText("Math rank: 2, avg: 76.5 / School rank: 3", 48, 157);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  }, final), "base64");
  const isUpload = (request: Request) => request.method() === "POST"
    && new URL(request.url()).pathname.endsWith("/api/v1/storage/inventory/upload/");
  let uploads = 0;
  const track = (request: Request) => { if (isUpload(request)) uploads += 1; };
  page.on("request", track);
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "사진 촬영", exact: true }).click();
  const chooser = await choosing;
  expect(await chooser.element().getAttribute("capture")).toBe("environment");
  await chooser.setFiles({ name: evidencePhoto, mimeType: "image/png", buffer: await renderPhoto(false) });
  await page.getByRole("button", { name: "사진에서 읽기 · OCR" }).click();
  const proposal = page.getByRole("region", { name: "인식한 내용 확인" });
  await expect(proposal).toContainText("88", { timeout: 50_000 });
  const score = page.getByLabel("받은 점수", { exact: true });
  await expect(score).toHaveValue("");
  await proposal.getByRole("button", { name: "입력란에 반영" }).click();
  await expect(score).toHaveValue("88");
  await expect(page.getByLabel("만점", { exact: true })).toHaveValue("100");
  await page.getByLabel("전교 석차").fill("3");
  await page.getByLabel("과목 석차").fill("2");
  // Reject the replacement locally. The old OCR score must not survive or be sent.
  const input = page.getByLabel("성적표 원본", { exact: true });
  await input.setInputFiles({ name: evidencePhoto, mimeType: "image/png", buffer: Buffer.alloc(0) });
  await expect(page.getByText(/내용이 있는 JPG/)).toBeVisible();
  await expect(score).toHaveValue("");
  await expect(page.getByRole("button", { name: "성적표 보내기" })).toBeDisabled();
  const photo = await renderPhoto(true);
  await input.setInputFiles({ name: evidencePhoto, mimeType: "image/png", buffer: photo });
  await expect(page.getByLabel("전교 석차")).toHaveValue("3");
  await expect(page.getByLabel("과목 석차")).toHaveValue("2");
  await score.fill("89");
  await page.locator("summary").filter({ hasText: "성적표의 상세 지표 입력" }).click();
  await page.getByLabel("과목 평균 선택", { exact: true }).fill("76.5");
  await page.getByRole("button", { name: /같은 성적표의 과목 추가/ }).click();
  const english = page.getByTestId("score-item").nth(1);
  await english.getByPlaceholder("예: 수학").fill("영어");
  await english.getByLabel("받은 점수").fill("90");
  await assertNoHorizontalOverflow(page);
  expect(uploads).toBe(0);
  const uploading = page.waitForResponse(response => isUpload(response.request()));
  await page.getByRole("button", { name: "성적표 보내기" }).click();
  const uploaded = await uploading;
  expect(uploaded.ok()).toBe(true);
  expect(uploaded.request().headers()["x-student-id"]).toBeUndefined();
  const file = await uploaded.json();
  const fileId = Number(file.id);
  expect(file).toMatchObject({ name: evidencePhoto, sizeBytes: photo.length, contentType: "image/png" });
  expect(file.r2Key.includes(`/students/${primary.ps_number}/inventory/`)).toBe(true);
  expect(file.scoreSubmission).toMatchObject({
    student_id: primary.id, semester: 2, exam_round: "first", subject: "수학", score: 89,
    subject_rank: 2, school_rank: 3, status: "pending",
    evidence_file_id: fileId, evidence_r2_key: file.r2Key,
  });
  expect(file.scoreSubmissions).toMatchObject([
    { subject: "수학", subject_average: 76.5, subject_rank: 2 },
    { subject: "영어", score: 90, subject_average: null, subject_rank: null, school_rank: 3, evidence_file_id: fileId },
  ]);
  await expect(page.getByText("성적표를 보냈습니다.", { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
  page.off("request", track);
  expect(uploads).toBe(1);

  // The evidence now supplies math. The student's earlier zero and the untouched science grade must both survive.
  const reloading = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith("/results/school-reports/me/") && url.searchParams.get("semester") === "2"
      && url.searchParams.get("exam_round") === "first" && response.request().method() === "GET";
  });
  await gotoAndSettle(page, reportUrl, { timeout: 30_000 });
  const saved = await (await reloading).json();
  expect(saved).toMatchObject({ student_id: primary.id, status: "submitted", require_evidence: true, has_evidence: true });
  expect(saved.evidence_files).toMatchObject([{ id: fileId, r2_key: file.r2Key, status: "pending" }]);
  expect(saved.direct_scores).toEqual(expect.arrayContaining([
    expect.objectContaining({ subject: "수학", score: 0 }), expect.objectContaining({ subject: "과학", score: 92.5 }),
  ]));
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("89", { exact: true })).toBeVisible();
  await expect(page.getByText("92.5", { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("real-exam-school-report-photo-390.png") });
  return { studentId: primary.id, fileId, r2Key: file.r2Key, bytes: photo };
}

async function verifySchoolReportFlow(
  studentPage: Page, teacherPage: Page, primary: QaFamily["students"][number],
  testInfo: TestInfo, teacherBoundary: ReleaseContextGuard,
) {
  let teacherRequests = 0;
  teacherPage.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/results/school-reports/requests/")) {
      teacherRequests += 1;
    }
  });
  await gotoAndSettle(teacherPage, QA_BASE + "/workspace/mobile", { timeout: 30_000 });
  const summary = teacherPage.getByRole("region", { name: "성적 취합", exact: true });
  await summary.getByText("시험 변경", { exact: true }).click();
  await summary.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await expect(teacherPage).toHaveURL(/semester=2&exam_round=first/);
  const selectedDashboard = teacherPage.url();
  const submitted = summary.getByRole("progressbar", { name: "성적표 제출" });
  await expect(submitted).toBeVisible();
  const beforeSubmission = Number(await submitted.getAttribute("value"));
  await assertNoHorizontalOverflow(teacherPage);
  const midterm = teacherPage.getByRole("button", { name: "2학기 중간", exact: true });
  const search = teacherPage.getByRole("searchbox", { name: "학생 검색", exact: true });
  const openCollection = async (mobile: boolean) => {
    await summary.getByRole("button", { name: "성적 취합 요청", exact: true }).click();
    // The dashboard and the roster share the period picker. A URL change can
    // precede the route commit, so don't operate the outgoing dashboard picker.
    await expect(summary).toHaveCount(0, { timeout: 20_000 });
    await expect(search).toBeEditable({ timeout: 20_000 });
    await expect(teacherPage).toHaveURL(mobile
      ? /mobile\/results\?tab=school-report&academic_year=\d{4}&semester=2&exam_round=first/
      : /students\/surveys\/collection\?academic_year=\d{4}&semester=2&exam_round=first/);
    await expect(midterm).toHaveAttribute("aria-pressed", "true");
  };
  await openCollection(true);
  await search.fill(primary.name);
  const target = teacherPage.getByRole("checkbox", { name: `${primary.name} 선택` });
  await target.check();
  const requestButton = teacherPage.getByRole("button", { name: "앱으로 제출 요청" });
  await requestButton.click();
  const confirm = teacherPage.getByRole("alertdialog", { name: "성적표 제출 요청" });
  await expect(confirm.getByText(/학생 1명에게/)).toBeVisible();
  await confirm.getByRole("button", { name: "취소" }).click();
  expect(teacherRequests).toBe(0);

  await requestButton.click();
  await confirm.getByRole("button", { name: "앱 알림 보내기" }).click();
  await expect(teacherPage.getByText("앱 요청함", { exact: true })).toBeVisible();
  expect(teacherRequests).toBe(1);
  await assertNoHorizontalOverflow(teacherPage);

  const notice = studentPage.getByRole("complementary", { name: "미제출 성적 안내" });
  await gotoAndSettle(studentPage, QA_BASE + "/student/submit", { timeout: 30_000 });
  await expect(notice).toContainText("2학기 중간");
  await assertNoHorizontalOverflow(studentPage);
  await studentPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-request-390.png") });
  await gotoAndSettle(studentPage, `${QA_BASE}/student/notifications`, { timeout: 30_000 });
  await studentPage.getByRole("link", { name: /2학기 중간 성적표 제출/ }).click();
  await expect(studentPage).toHaveURL(/\/student\/submit\/school-report\?academic_year=\d{4}&semester=2&exam_round=first/);
  await studentPage.getByRole("button", { name: "점수 직접 입력" }).click();
  await studentPage.getByRole("textbox", { name: "과목 1" }).fill("수학");
  await studentPage.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(studentPage.getByRole("alert")).toContainText("1번째 과목명과 점수");
  await expect(notice).toBeVisible();
  await studentPage.getByRole("textbox", { name: "받은 점수 1" }).fill("0");
  await studentPage.getByRole("button", { name: "+ 과목 추가" }).click();
  await studentPage.getByRole("textbox", { name: "과목 2" }).fill("과학");
  await studentPage.getByRole("textbox", { name: "받은 점수 2" }).fill("92.5");
  await studentPage.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(studentPage.getByText("성적표를 제출했습니다.", { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await assertNoHorizontalOverflow(studentPage);
  await reloadStudentApp(studentPage);
  await expect(studentPage.getByText("92.5", { exact: true })).toBeVisible();
  await expect(studentPage.getByText("0", { exact: true })).toBeVisible();

  await gotoAndSettle(teacherPage, selectedDashboard, { timeout: 30_000 });
  await expect(submitted).toHaveAttribute("value", String(beforeSubmission + 1));
  await teacherPage.reload();
  await expect(submitted).toHaveAttribute("value", String(beforeSubmission + 1));
  await summary.scrollIntoViewIfNeeded();
  await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-summary-390.png") });
  await openCollection(true);
  await search.fill(primary.name);
  await expect(teacherPage.getByText("제출 · 2과목", { exact: true })).toBeVisible();
  await expect(teacherPage.getByText("검색 결과 1명", { exact: true })).toBeVisible();
  await teacherPage.getByRole("button", { name: primary.name + " 점수 보기", exact: true }).click();
  const reportScores = teacherPage.getByRole("list", { name: primary.name + " 과목별 점수" });
  await expect(reportScores.getByText("0", { exact: true })).toBeVisible();
  await expect(reportScores.getByText("92.5", { exact: true })).toBeVisible();
  await expect(reportScores.getByText("직접 입력", { exact: true })).toHaveCount(2);
  await assertNoHorizontalOverflow(teacherPage);
  await reportScores.scrollIntoViewIfNeeded();
  await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-collection-390.png") });
  await teacherPage.getByRole("button", { name: primary.name + " 점수 접기", exact: true }).click();
  await teacherPage.getByRole("button", { name: `${primary.name} 성적표 보기` }).click();
  const detail = teacherPage.getByRole("dialog", { name: primary.name });
  await expect(detail.getByText("92.5", { exact: true })).toBeVisible();
  await detail.getByRole("link", { name: "학생 상세에서 보기" }).click();
  await expect(teacherPage).toHaveURL(/\/workspace\/mobile\/students\/\d+\?tab=school-report/);
  await expect(teacherPage.getByRole("region", { name: "학교 성적표", exact: true }).getByText("수학", { exact: true })).toBeVisible();
  expect(teacherRequests).toBe(1);
  await teacherPage.getByRole("region", { name: "학교 성적표", exact: true }).scrollIntoViewIfNeeded();
  await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-detail-390.png") });
  await teacherPage.setViewportSize({ width: 1366, height: 900 });
  await gotoAndSettle(teacherPage, QA_BASE + "/workspace/dashboard", { timeout: 30_000 });
  await summary.getByText("시험 변경", { exact: true }).click();
  await summary.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await expect(submitted).toHaveAttribute("value", String(beforeSubmission + 1));
  await summary.getByText("시험 변경", { exact: true }).click();
  await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-summary-1366.png") });
  await openCollection(false);
  await teacherPage.getByRole("button", { name: "모의고사", exact: true }).click();
  await teacherPage.getByLabel("시행 월", { exact: true }).selectOption("10");
  await search.fill(primary.name);
  await target.check();
  await requestButton.click();
  await confirm.getByRole("button", { name: "앱 알림 보내기" }).click();
  await expect(teacherPage.getByText("앱 요청함", { exact: true })).toBeVisible();
  await teacherPage.getByRole("button", { name: "재알림 1명", exact: true }).click();
  await target.check();
  await teacherPage.getByRole("button", { name: "앱으로 다시 알림" }).click();
  await teacherPage.getByRole("button", { name: "다시 알림 보내기" }).click();
  await expect(teacherPage.getByText("1명에게 앱 알림을 보냈습니다.", { exact: true })).toBeVisible();
  expect(teacherRequests).toBe(3);
  await gotoAndSettle(studentPage, QA_BASE + "/student/submit", { timeout: 30_000 });
  await expect(notice.getByRole("link")).toHaveCount(1);
  await expect(notice).toContainText("10월 전국연합학력평가");
  await notice.getByRole("link").click();
  await studentPage.getByRole("link", { name: "모의고사 성적표 제출" }).click();
  await expect(studentPage.getByTestId("score-exam-month")).toHaveValue("10");
  await studentPage.getByLabel("받은 점수").fill("87.5");
  await studentPage.locator('input[type="file"]').setInputFiles({
    name: "qa-mock-report.pdf", mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"),
  });
  await studentPage.getByRole("button", { name: "성적표 보내기" }).click();
  await expect(studentPage.getByText("성적표를 보냈습니다.", { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await reloadStudentApp(studentPage);
  await expect(notice).toHaveCount(0);
  await teacherPage.reload();
  await search.fill(primary.name);
  await expect(teacherPage.getByText("제출 · 1과목", { exact: true })).toBeVisible();
  await expect(teacherPage.getByText("검색 결과 1명", { exact: true })).toBeVisible();
  await teacherPage.getByRole("button", { name: primary.name + " 점수 보기", exact: true }).click();
  await expect(reportScores.getByText("87.5", { exact: true })).toBeVisible();
  await expect(reportScores.getByText("확인 대기", { exact: true })).toBeVisible();
  for (const width of [1100, 1366]) {
    await teacherPage.setViewportSize({ width, height: 900 });
    await assertNoHorizontalOverflow(teacherPage);
    await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-collection-" + width + ".png") });
  }
  await teacherPage.getByRole("button", { name: primary.name + " 점수 접기", exact: true }).click();
  await teacherPage.getByRole("button", { name: primary.name + " 성적표 보기", exact: true }).click();
  const overlay = teacherPage.getByRole("dialog", { name: "학생 상세", exact: true });
  await expect(overlay.getByRole("tab", { name: "학교 성적표" })).toHaveAttribute("aria-selected", "true");
  await expect(overlay.getByText("87.5", { exact: true })).toBeVisible();
  await expect(overlay.getByText("확인 대기", { exact: true })).toBeVisible();
  for (const width of [1366, 1100]) {
    await teacherPage.setViewportSize({ width, height: 900 });
    await assertNoHorizontalOverflow(teacherPage);
    await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-detail-" + width + ".png") });
  }
  await overlay.getByRole("button", { name: /취합 현황/ }).click();
  await expect(search).toHaveValue(primary.name);

  await teacherPage.getByRole("button", { name: "내신", exact: true }).click();
  await midterm.click();
  await search.fill(primary.name);
  await expect(teacherPage.getByText("제출 · 2과목", { exact: true })).toBeVisible();
  await teacherPage.getByRole("checkbox", { name: /원본 필수/ }).check();
  await teacherPage.getByRole("button", { name: "첫 요청 1명", exact: true }).click();
  await teacherPage.getByRole("button", { name: "조건에 맞는 1명 전체 선택" }).click();
  await expect(target).toBeChecked();
  await requestButton.click();
  await expect(confirm.getByText(/학생 1명에게/)).toBeVisible();
  const requesting = teacherPage.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname.endsWith("/results/school-reports/requests/"));
  await confirm.getByRole("button", { name: "앱 알림 보내기" }).click();
  const requested = await requesting;
  expect(requested.request().postDataJSON()).toMatchObject({
    student_ids: [primary.id], require_evidence: true, semester: 2, exam_round: "first",
  });
  expect(await requested.json()).toEqual({ requested: 1, skipped: 0 });
  await expect(teacherPage.getByText("재알림 1명", { exact: true })).toBeVisible();
  expect(teacherRequests).toBe(4);
  const original = await submitSchoolReportPhoto(studentPage, primary, testInfo);
  teacherBoundary.registerSchoolReportOriginal(original);
  await teacherPage.reload();
  await search.fill(primary.name);
  await expect(teacherPage.getByText("검색 결과 1명", { exact: true })).toBeVisible();
  await teacherPage.getByRole("button", { name: primary.name + " 점수 보기", exact: true }).click();
  const math = reportScores.getByRole("listitem").filter({ hasText: "수학" });
  await expect(math.getByText("89", { exact: true })).toBeVisible();
  await expect(math).toContainText("전교 3등");
  await expect(math).toContainText("과목 2등");
  await expect(math).toContainText("확인 대기");
  await expect(reportScores.getByText("92.5", { exact: true })).toBeVisible();
  await expect(reportScores.getByText("직접 입력", { exact: true })).toHaveCount(1);
  await teacherPage.getByRole("button", { name: evidencePhoto + " 미리보기", exact: true }).click();
  const preview = teacherPage.getByRole("img", { name: evidencePhoto + " 원본", exact: true });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty("naturalWidth", original.bytes.readUInt32BE(16));
  await expect(preview).toHaveJSProperty("naturalHeight", original.bytes.readUInt32BE(20));
  await teacherPage.locator("summary").filter({ hasText: "원본 묶음 받기" }).click();
  await assertNoHorizontalOverflow(teacherPage);
  const downloading = teacherPage.waitForEvent("download");
  await teacherPage.getByRole("button", { name: "묶음 1 · 1개", exact: true }).click();
  const downloaded = await downloading;
  expect(await downloaded.failure()).toBeNull();
  const archive = await JSZip.loadAsync(await readFile((await downloaded.path())!));
  const files = Object.values(archive.files).filter(file => !file.dir);
  expect(files).toHaveLength(1);
  expect(files[0].name).toBe(`${primary.name}-${primary.id}/${original.fileId}-${evidencePhoto}`);
  expect(await files[0].async("nodebuffer")).toEqual(original.bytes);
  await teacherPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-bundle-1100.png") });
  await gotoAndSettle(teacherPage, QA_BASE + "/workspace/results", { timeout: 30_000 });
  const review = teacherPage.getByTestId("reported-score-review-queue").getByRole("article")
    .filter({ hasText: primary.name }).filter({ hasText: "89/100점" }).filter({ hasText: "90/100점" });
  await expect(review).toHaveCount(1);
  await expect(review).toContainText("2과목");
  const reviewing = teacherPage.waitForResponse(response => response.request().method() === "PATCH"
    && /\/results\/admin\/reported-scores\/\d+\/review\/$/.test(new URL(response.url()).pathname));
  await review.getByRole("button", { name: "전체 확인·반영" }).click();
  const reviewed = await reviewing;
  expect(reviewed.ok()).toBe(true);
  expect(reviewed.request().postDataJSON()).toMatchObject({ action: "verify", review_all_evidence: true });
  expect((await reviewed.json()).score_submissions).toMatchObject([
    { student_id: primary.id, evidence_file_id: original.fileId, subject: "수학", status: "verified" },
    { student_id: primary.id, evidence_file_id: original.fileId, subject: "영어", status: "verified" },
  ]);
  await expect(review).toHaveCount(0);
  await reloadStudentApp(studentPage);
  const results = studentPage.getByRole("table", { name: "제출한 과목별 성적" });
  await expect(results.getByText("확인 완료", { exact: true })).toHaveCount(2);
  await expect(results.getByText("직접 입력", { exact: true })).toHaveCount(1);
  await assertNoHorizontalOverflow(studentPage);
  await studentPage.screenshot({ path: testInfo.outputPath("real-exam-school-report-approved-390.png") });
  return { id: String(original.fileId), sizeBytes: original.bytes.length };
}

function waitForInventory(page: Page, studentPs?: string) {
  return page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === "GET" && url.pathname === "/api/v1/storage/inventory/"
      && url.searchParams.get("scope") === (studentPs ? "student" : "admin")
      && url.searchParams.get("student_ps") === (studentPs ?? null);
  });
}

async function createAdminFolder(page: Page, name: string, parentId: string | null) {
  await page.getByTestId("storage-add").click();
  await page.getByRole("button", { name: /^폴더 생성/ }).click();
  await page.getByPlaceholder("이름 입력", { exact: true }).fill(name);
  const creating = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/v1/storage/inventory/folders/");
  await page.getByRole("button", { name: "생성", exact: true }).click();
  const created = await creating;
  expect(created.ok()).toBe(true);
  const folder = await created.json() as InventoryFolder;
  expect(folder).toMatchObject({ id: expect.stringMatching(/^[1-9]\d*$/), name, parentId });
  adminItems.push({ kind: "folders", id: folder.id });
  await expect(page.getByRole("button", { name: `폴더 ${name} 선택`, exact: true })).toBeVisible();
  return folder.id;
}

async function verifyAdminStorage(page: Page, primary: QaFamily["students"][number], photo: { id: string; sizeBytes: number }) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await gotoAndSettle(page, `${QA_BASE}/workspace/storage/files`, { timeout: 30_000 });
  const tree = page.getByRole("navigation", { name: "저장소 폴더", exact: true });
  const parentName = `qa-admin-${runStamp}`;
  const childName = `qa-moved-${runStamp}`;
  const parent = tree.getByTitle(parentName, { exact: true });
  const child = tree.getByTitle(childName, { exact: true });
  const parentId = await createAdminFolder(page, parentName, null);
  await parent.click();
  await expect(parent).toHaveAttribute("aria-current", "page");
  const childId = await createAdminFolder(page, childName, parentId);

  // The admin grid requests external thumbnails for images. Use local documents
  // here and check the already submitted PNG through the student's inventory below.
  const originals = [
    { name: `qa-paper-${runStamp}.pdf`, mimeType: "application/pdf",
      buffer: await readFile(new URL("../fixtures/test-matchup.pdf", import.meta.url)) },
    { name: `qa-note-${runStamp}.txt`, mimeType: "text/plain", buffer: Buffer.from(`수업 자료 ${runStamp}`) },
  ];
  await page.getByTestId("storage-add").click();
  await page.getByRole("button", { name: /^파일 업로드/ }).click();
  const dialog = page.getByRole("dialog", { name: "파일 업로드", exact: true });
  await dialog.locator('input[type="file"]').setInputFiles(originals);
  const promote = dialog.getByTestId("upload-modal-promote-matchup");
  await expect(promote).toBeVisible();
  await expect(promote).not.toBeChecked();
  const uploads: Response[] = [];
  const capture = (response: Response) => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/storage/inventory/upload/") {
      uploads.push(response);
    }
  };
  const saved: InventoryFile[] = [];
  page.on("response", capture);
  try {
    await dialog.getByRole("button", { name: "2개 업로드", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  } finally {
    page.off("response", capture);
    // Keep successful writes available to afterAll even when the second upload fails.
    for (const response of uploads) {
      if (!response.ok()) continue;
      const file = await response.json() as InventoryFile;
      if (file.folderId === parentId && originals.some(item => item.name === file.name) && /^[1-9]\d*$/.test(file.id)) {
        adminItems.push({ kind: "files", id: file.id });
        saved.push(file);
      }
    }
  }
  expect(uploads).toHaveLength(2);
  expect(saved).toHaveLength(2);
  const [moved, retained] = originals.map(original => {
    const matches = saved.filter(file => file.name === original.name);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ contentType: original.mimeType, sizeBytes: original.buffer.length });
    return matches[0];
  });
  const row = (file: InventoryFile) => page.getByRole("button", { name: `파일 ${file.displayName} 선택`, exact: true });
  await expect(row(retained)).toBeVisible();
  await row(moved).press("Space");
  await tree.getByRole("button", { name: `${parentName} 접기`, exact: true }).click();
  await expect(child).toHaveCount(0);
  await expect(parent).toHaveAttribute("aria-current", "page");
  await expect(row(moved)).toHaveAttribute("aria-pressed", "true");
  await tree.getByRole("button", { name: `${parentName} 펼치기`, exact: true }).click();
  await expect(child).toBeVisible();
  await expect(page.getByTestId("storage-selection-move")).toBeVisible();

  const [move, refreshed] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/v1/storage/inventory/move/"),
    waitForInventory(page),
    row(moved).dragTo(page.getByRole("button", { name: `폴더 ${childName} 선택`, exact: true })),
  ]);
  expect(move.request().postDataJSON()).toEqual({ scope: "admin", type: "file", source_id: moved.id, target_folder_id: childId });
  expect(move.ok()).toBe(true);
  expect(refreshed.ok()).toBe(true);
  await expect(page.getByTestId("storage-add")).toBeEnabled();
  await expect(row(moved)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "선택 해제", exact: true })).toHaveCount(0);

  const [reloaded] = await Promise.all([waitForInventory(page), page.reload({ waitUntil: "domcontentloaded" })]);
  expect(reloaded.status()).toBe(200);
  const inventory = await reloaded.json() as InventoryListResponse;
  for (const file of [moved, retained]) {
    const matches = inventory.files.filter(item => item.name === file.name);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ id: file.id, contentType: file.contentType, sizeBytes: file.sizeBytes,
      folderId: file === moved ? childId : parentId });
    expect(matches[0].matchup).toBeUndefined();
  }
  await parent.click();
  await expect(row(retained)).toBeVisible();
  await expect(row(moved)).toHaveCount(0);
  await child.click();
  await expect(row(moved)).toBeVisible();
  await expect(row(retained)).toHaveCount(0);
  await assertNoHorizontalOverflow(page);

  await gotoAndSettle(page, `${QA_BASE}/workspace/storage/students`, { timeout: 30_000 });
  // The unfiltered roster can already contain this student before the debounced search runs.
  const [roster] = await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === "GET" && url.pathname === "/api/v1/students/"
        && url.searchParams.get("search") === primary.name;
    }),
    page.getByPlaceholder("이름 검색", { exact: true }).fill(primary.name),
  ]);
  expect(roster.status()).toBe(200);
  const [reading] = await Promise.all([
    waitForInventory(page, primary.ps_number),
    page.getByRole("button", { name: `${primary.name} ${primary.ps_number}`, exact: true }).click(),
  ]);
  expect(reading.status()).toBe(200);
  const student = await reading.json() as InventoryListResponse;
  const evidence = student.files.find(file => file.id === photo.id);
  expect(evidence).toMatchObject({ ...photo, name: evidencePhoto, displayName: evidencePhoto, folderId: null, contentType: "image/png" });
  await expect(row(evidence!)).toBeVisible();
  expect(student.files.filter(file => saved.some(item => item.id === file.id))).toHaveLength(0);
  await assertNoHorizontalOverflow(page);
}

async function cleanup(request: Parameters<typeof api>[0]): Promise<void> {
  if (!adminAccess) return;
  const failures: string[] = [];
  const studentPs = family?.students[0]?.ps_number;
  // Delete only acknowledged synthetic IDs, files first, then child and parent.
  // Nonrecursive folder deletion protects unexpected entries.
  for (const { kind, id } of [...adminItems].reverse()) {
    const result = await api(request, "DELETE", `/storage/inventory/${kind}/${id}/?scope=admin`, adminAccess).catch(() => null);
    if (!result || ![200, 204, 404].includes(result.status)) {
      failures.push(`DELETE admin ${kind} ${id} -> ${result?.status ?? "transport failure"}`);
    }
  }
  if (adminItems.length) {
    const inventory = await api<InventoryListResponse>(request, "GET", "/storage/inventory/?scope=admin", adminAccess).catch(() => null);
    if (inventory?.status !== 200 || adminItems.some(({ kind, id }) => !Array.isArray(inventory.body?.[kind])
      || inventory.body[kind].some(item => item.id === id))) {
      failures.push("admin inventory cleanup could not confirm zero residue");
    }
  }
  for (const id of fileIds) {
    const result = await api(
      request,
      "DELETE",
      `/storage/inventory/files/${id}/?scope=student&student_ps=${encodeURIComponent(studentPs || "")}`,
      adminAccess,
    );
    if (![200, 204, 404].includes(result.status)) failures.push(`DELETE inventory file ${id} -> ${result.status}`);
  }
  for (const id of folderIds) {
    const result = await api(
      request,
      "DELETE",
      `/storage/inventory/folders/${id}/?scope=student&student_ps=${encodeURIComponent(studentPs || "")}`,
      adminAccess,
    );
    if (![200, 204, 404].includes(result.status)) failures.push(`DELETE inventory folder ${id} -> ${result.status}`);
  }
  await cleanupQaFamily(request, adminAccess, family);
  if (failures.length) throw new Error(`student/parent storage cleanup failed:\n${failures.join("\n")}`);
}

async function uploadInventoryFile(
  page: Parameters<typeof gotoAndSettle>[0],
  name: string,
  selectedStudentId?: number,
  original?: { mimeType: string; buffer: Buffer },
): Promise<string> {
  const responsePromise = page.waitForResponse((response) => (
    response.request().method() === "POST"
    && new URL(response.url()).pathname.endsWith("/api/v1/storage/inventory/upload/")
  ));
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: original?.mimeType ?? "application/pdf",
    buffer: original?.buffer ?? Buffer.from(`isolated-${name}`),
  });
  const response = await responsePromise;
  expect([200, 201]).toContain(response.status());
  if (selectedStudentId) expect(response.request().headers()["x-student-id"]).toBe(String(selectedStudentId));
  const body = await response.json() as { id: string | number };
  const id = String(body.id);
  expect(id).not.toBe("");
  fileIds.push(id);
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  return id;
}

test.describe.serial("[real-use] 학생·학부모 선택 자녀 자료함·성적표", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");
  test.beforeAll(() => assertQaStudentParentRuntime());
  test.afterAll(async ({ request }) => cleanup(request));

  test("학생 성적 취합·학생 기준선 뒤 학부모 390px 저장·삭제·자녀격리·reload/relogin·desktop을 완료한다", async ({ page, request, browser: engine }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    adminAccess = admin.access;
    family = await createQaFamily(request, admin.access, "storage", 2);
    const primary = family.students[0];
    const sibling = family.students[1];

    await page.setViewportSize({ width: 390, height: 844 });
    await loginThroughUi(page, primary.ps_number, primary.password);
    const teacherContext = await engine.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      const release = releaseBoundaryFromEnv(process.env);
      if (!release || release.mode !== "development") throw new Error("School report requires the isolated development boundary.");
      const teacherBoundary = await installReleaseContextGuard(teacherContext, release);
      const teacherPage = await teacherContext.newPage();
      const teacherBrowser = attachStrictBrowserGuards(teacherPage);
      await seedBrowserAuth(teacherPage, admin);
      const photo = await verifySchoolReportFlow(page, teacherPage, primary, testInfo, teacherBoundary);
      await verifyAdminStorage(teacherPage, primary, photo);
      teacherBoundary.assertClean();
      teacherBrowser.assertZeroDefects();
    } finally {
      await teacherContext.close();
    }
    await gotoAndSettle(page, `${QA_BASE}/student/inventory`, { timeout: 30_000 });
    await uploadInventoryFile(page, studentFile);
    await logoutStudentApp(page);

    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await selectParentStudentThroughUi(page, primary);
    const inventoryResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "GET"
      && new URL(response.url()).pathname.endsWith("/api/v1/storage/inventory/")
    ));
    await gotoAndSettle(page, `${QA_BASE}/student/inventory`, { timeout: 30_000 });
    const inventoryResponse = await inventoryResponsePromise;
    const inventoryBody = await inventoryResponse.json().catch(() => ({})) as Record<string, unknown>;
    const inventoryRequest = inventoryResponse.request();
    const requestedStudentPs = new URL(inventoryRequest.url()).searchParams.get("student_ps");
    const requestedStudentId = inventoryRequest.headers()["x-student-id"];
    expect(
      inventoryResponse.status(),
      `parent inventory failed: ${JSON.stringify({
        code: inventoryBody.code,
        detail: inventoryBody.detail,
        selectedStudentMatches: requestedStudentId === String(primary.id),
        studentPsMatches: requestedStudentPs === primary.ps_number,
      })}`,
    ).toBe(200);
    expect(requestedStudentId).toBe(String(primary.id));
    await expect(page.getByText(studentFile, { exact: true })).toBeVisible();
    await expect(page.getByText(evidencePhoto, { exact: true })).toBeVisible();
    await uploadInventoryFile(page, parentFile, primary.id);
    const hancomOriginals = [
      { name: `qa-한글원본-${runStamp}.HWP`, mimeType: "application/octet-stream", buffer: await readFile(new URL("../fixtures/documents/public-resource-equation.hwp", import.meta.url)) },
      { name: `qa-한글원본-${runStamp}.hwpx`, mimeType: "application/zip", buffer: await readFile(new URL("../fixtures/documents/public-resource-report.hwpx", import.meta.url)) },
    ];
    for (const original of hancomOriginals) {
      await uploadInventoryFile(page, original.name, primary.id, original);
      await reloadStudentApp(page);
      const fileRow = page.getByText(original.name, { exact: true }).locator("..").locator("..");
      const downloading = page.waitForEvent("download");
      await fileRow.getByTitle("다운로드", { exact: true }).click();
      const downloaded = await downloading;
      expect(await downloaded.failure()).toBeNull();
      expect(downloaded.suggestedFilename()).toBe(original.name);
      expect(await readFile((await downloaded.path())!)).toEqual(original.buffer);
    }
    await page.getByRole("button", { name: "새 폴더", exact: true }).click();
    await page.getByPlaceholder("폴더 이름").fill(folderName);
    const folderResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/storage/inventory/folders/")
    ));
    await page.getByRole("button", { name: "생성", exact: true }).click();
    const folderResponse = await folderResponsePromise;
    expect([200, 201]).toContain(folderResponse.status());
    expect(folderResponse.request().headers()["x-student-id"]).toBe(String(primary.id));
    const folder = await folderResponse.json() as { id: string | number };
    folderIds.push(String(folder.id));
    await expect(page.getByText(folderName, { exact: true })).toBeVisible();
    await reloadStudentApp(page);
    await expect(page.getByText(parentFile, { exact: true })).toBeVisible();
    const folderRow = page.getByRole("button").filter({ hasText: folderName });
    await expect(folderRow).toBeVisible();
    await folderRow.getByTitle("폴더 삭제").click();
    const deleteFolderResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "DELETE"
      && new URL(response.url()).pathname.endsWith(`/api/v1/storage/inventory/folders/${folder.id}/`)
    ));
    await page.getByRole("alertdialog", { name: "폴더 삭제" })
      .getByRole("button", { name: "삭제", exact: true })
      .click();
    const deleteFolderResponse = await deleteFolderResponsePromise;
    expect([200, 204]).toContain(deleteFolderResponse.status());
    folderIds.splice(folderIds.indexOf(String(folder.id)), 1);
    await expect(page.getByText(folderName, { exact: true })).toHaveCount(0);

    await gotoAndSettle(page, `${QA_BASE}/student/submit/score`, { timeout: 30_000 });
    await page.getByLabel("받은 점수").fill("91");
    const scoreResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/storage/inventory/upload/")
    ));
    await page.locator('input[type="file"]').setInputFiles({
      name: scoreFile,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"),
    });
    await page.getByRole("button", { name: "성적표 보내기" }).click();
    const scoreResponse = await scoreResponsePromise;
    expect([200, 201]).toContain(scoreResponse.status());
    expect(scoreResponse.request().headers()["x-student-id"]).toBe(String(primary.id));
    const score = await scoreResponse.json() as { id: string | number };
    expect(String(score.id)).not.toBe("");
    // A submitted score report is deliberately protected from direct inventory
    // deletion while its review is pending. cleanupQaFamily owns its teardown.
    const protectedDelete = await api(
      request,
      "DELETE",
      `/storage/inventory/files/${score.id}/?scope=student&student_ps=${encodeURIComponent(primary.ps_number)}`,
      adminAccess,
    );
    expect(protectedDelete.status).toBe(409);
    // Distinguish the student's approved photo and pending mock report from
    // the parent's new submission while the inventory response is in flight.
    const recent = page.getByRole("region", { name: "최근 제출", exact: true });
    const expectReportStates = async () => {
      const approved = recent.getByRole("article").filter({ hasText: "수학 · 영어 · 2과목" });
      await expect(approved.getByText("반영 완료", { exact: true })).toBeVisible();
      for (const points of [87.5, 91]) {
        const report = recent.getByRole("article").filter({
          has: page.getByText(`수학 · ${points}/100점`, { exact: true }),
        });
        await expect(report.getByText("확인 대기", { exact: true })).toBeVisible();
      }
    };
    await expectReportStates();
    await reloadStudentApp(page);
    await expectReportStates();

    await selectParentStudentThroughUi(page, sibling);
    await gotoAndSettle(page, `${QA_BASE}/student/inventory`, { timeout: 30_000 });
    await expect(page.getByText(studentFile, { exact: true })).toHaveCount(0);
    await expect(page.getByText(parentFile, { exact: true })).toHaveCount(0);
    await expect(page.getByText(evidencePhoto, { exact: true })).toHaveCount(0);
    for (const original of hancomOriginals) await expect(page.getByText(original.name, { exact: true })).toHaveCount(0);
    await selectParentStudentThroughUi(page, primary);
    await logoutStudentApp(page);
    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await gotoAndSettle(page, `${QA_BASE}/student/inventory`, { timeout: 30_000 });
    await expect(page.getByText(parentFile, { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 900 });
    await assertNoHorizontalOverflow(page);
    // Both roles complete a normal file deletion and read its durable result.
    for (const [name, selectedId] of [[parentFile, primary.id], [studentFile, undefined]] as const) {
      if (selectedId === undefined) {
        await logoutStudentApp(page);
        await loginThroughUi(page, primary.ps_number, primary.password);
        await gotoAndSettle(page, `${QA_BASE}/student/inventory`, { timeout: 30_000 });
        await expect(page.getByText(parentFile, { exact: true })).toHaveCount(0);
      }
      const fileRow = page.getByText(name, { exact: true }).locator("..").locator("..");
      await fileRow.getByTitle("삭제", { exact: true }).click();
      const deleting = page.waitForResponse((response) => response.request().method() === "DELETE"
        && new URL(response.url()).pathname.includes("/storage/inventory/files/"));
      await page.getByRole("alertdialog", { name: "파일 삭제" }).getByRole("button", { name: "삭제", exact: true }).click();
      const deleted = await deleting;
      expect(deleted.status()).toBe(204);
      expect(deleted.request().headers()["x-student-id"]).toBe(selectedId === undefined ? undefined : String(selectedId));
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByText(name, { exact: true })).toHaveCount(0);
      await reloadStudentApp(page);
      await expect(page.getByText(name, { exact: true })).toHaveCount(0);
      for (const original of hancomOriginals) await expect(page.getByText(original.name, { exact: true })).toBeVisible();
    }
    boundary.assertClean();
    browser.assertZeroDefects();
  });
});
