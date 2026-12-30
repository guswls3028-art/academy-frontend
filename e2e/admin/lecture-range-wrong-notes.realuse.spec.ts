import { readFile } from "node:fs/promises";
import type { APIRequestContext, Page } from "@playwright/test";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import JSZip from "jszip";
import { expect, test } from "../fixtures/strictTest";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import { verifyStudentHomeAppearance } from "../helpers/studentHomeAppearance";
import { openRangeWrongNotes } from "../helpers/openRangeWrongNotes";
import { writeWrongNoteEntryObservation } from "../helpers/wrongNoteEntryObservation";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import {
  api, assertNoHorizontalOverflow, assertQaStudentParentRuntime, createQaFamily, expectApi,
  installQaStudentParentBoundary, loginAdmin, loginApi, QA_API, QA_BASE, QA_TENANT, seedBrowserAuth, selectParentStudentThroughUi,
  STUDENT_PARENT_REALUSE_ENABLED,
} from "../helpers/qaStudentParentScenario";

test.setTimeout(720_000);
test.use({ serviceWorkers: "block", trace: "off", video: "off", screenshot: "off" });
test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Runs in the owned isolated development tenant only.");

const range = { from_session_order: 1, to_session_order: 2 };
const scope = { token: "", batchId: 0, uploads: [] as number[] };
type Proposal = { id: number; number: number; problem_image_url: string };
type Review = { status: string; items: Proposal[]; answer_source_requested: boolean };

async function paper(title: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  page.drawText(title, { x: 42, y: 802, size: 15, font });
  for (let n = 1; n <= 5; n++) {
    const y = 752 - 143 * (n - 1);
    page.drawText(`${n}. Calculate the sum of ${n} and one.`, { x: 45, y, size: 12, font });
    page.drawRectangle({ x: 60, y: y - 51, width: 105, height: 26, borderWidth: 1, opacity: 0.12 });
    page.drawText("A. 1      B. 2      C. 3      D. 4      E. 5", { x: 55, y: y - 78, size: 10, font });
  }
  return Buffer.from(await pdf.save());
}

async function approvePaper(request: APIRequestContext, examId: number, title: string, answers: number[]) {
  scope.uploads.push(examId);
  const original = await paper(title);
  const upload = await request.post(`${QA_API}/api/v1/exams/pdf-extract/`, {
    headers: { Authorization: `Bearer ${scope.token}`, "X-Tenant-Code": QA_TENANT },
    multipart: { exam_id: String(examId), file: { name: "qa-paper.pdf", mimeType: "application/pdf", buffer: original } },
  });
  expect(upload.status()).toBe(202);
  const reviewPath = `/exams/${examId}/segmentation-review/`;
  await expect.poll(async () => (await expectApi<Review>(request, "GET", reviewPath, scope.token)).status,
    { timeout: 300_000, intervals: [2000, 5000] }).toBe("review_required");
  const review = await expectApi<Review>(request, "GET", reviewPath, scope.token);
  expect(review.answer_source_requested).toBe(false);
  expect(review.items.map(row => row.number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  expect(review.items.every(row => Boolean(row.problem_image_url))).toBe(true);
  await expectApi(request, "POST", reviewPath + "approve/", scope.token, {
    items: review.items.map(({ id, number }) => ({ id, number, included: true, answer: String(answers[number - 1]) })),
  });
  const questions = await expectApi<Array<{ id: number; number: number }>>(request, "GET", `/exams/${examId}/questions/`, scope.token);
  expect(questions).toHaveLength(answers.length);
  const keys = await expectApi<{ results: { answers: Record<string, string> }[] }>(
    request, "GET", `/exams/answer-keys/?exam=${examId}`, scope.token,
  );
  expect(keys.results.map(key => key.answers)).toEqual([
    Object.fromEntries(questions.map(q => [q.id, String(answers[q.number - 1])])),
  ]);
  return { original, firstId: questions.find(q => q.number === 1)!.id };
}

async function reviseFirstProblem(
  page: Page, examId: number, paper: Awaited<ReturnType<typeof approvePaper>>,
) {
  const path = `/api/v1/exams/${examId}/question-images/`;
  const tile = page.getByRole("button", { name: "1번 문제 확대·수정", exact: true });
  const preview = tile.locator("img");
  async function openImages() {
    await openAssessmentWorkAction(page, "materials", "source");
    await page.getByRole("button", { name: "문항 이미지 확인·수정", exact: true }).click();
    await expect(preview).toBeVisible({ timeout: 30_000 });
    return preview.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
  }
  const previous = await openImages();
  await tile.click();
  const original = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === "GET" && url.pathname === path
      && url.searchParams.get("source") === "original" && url.searchParams.get("kind") === "problem";
  });
  await page.getByRole("button", { name: "등록 원본에서 자르기", exact: true }).click();
  expect((await (await original).body()).equals(paper.original)).toBe(true);
  const editor = page.getByRole("region", { name: "이미지 직접 자르기" });
  await editor.getByRole("button", { name: "영역 초기화" }).click();
  // The 595×842pt fixture has a title at 40pt and stems at 90pt and 233pt.
  // Keep the first stem, diagram and choices with a distinct margin.
  await editor.getByLabel("너비 %").fill("39");
  await editor.getByLabel("높이 %").fill("15");
  await editor.getByLabel("위 %").fill("8");
  const size = await editor.locator("canvas").evaluate((canvas: HTMLCanvasElement) => [
    Math.round(canvas.width * .39), Math.round(canvas.height * .15),
  ]);
  expect(size).not.toEqual(previous);
  const saved = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === path);
  await editor.getByRole("button", { name: "선택 영역 저장" }).click();
  expect(await (await saved).json()).toMatchObject({ id: paper.firstId, number: 1, status: "ready" });
  await expect(page.getByText("1번 문제 이미지를 저장했습니다.", { exact: true })).toBeVisible();
  await expect(preview).toHaveJSProperty("naturalWidth", size[0], { timeout: 30_000 });
  await expect(preview).toHaveJSProperty("naturalHeight", size[1]);
  await assertNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  expect(await openImages()).toEqual(size);
  await assertNoHorizontalOverflow(page);

  // A teacher can add one solution from a different PDF without replacing the exam.
  const solution = await PDFDocument.create();
  solution.addPage([180, 260]);
  const sheet = solution.addPage([240, 100]);
  // Keep the teacher's frame inside the 5% crop, including after the PDF writer trims blank edges.
  sheet.drawRectangle({ x: 13, y: 6, width: 214, height: 88, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  sheet.drawText("Teacher solution - item 1", { x: 28, y: 54, size: 12 });
  sheet.drawText("Check the first choice.", { x: 28, y: 32, size: 10 });
  await page.getByRole("button", { name: "1번 해설 등록", exact: true }).click();
  await page.getByLabel("이미지 또는 PDF 선택", { exact: true }).setInputFiles({
    name: "qa-solution.pdf", mimeType: "application/pdf", buffer: Buffer.from(await solution.save()),
  });
  const jump = editor.getByRole("spinbutton", { name: "이동할 쪽" });
  await expect(jump).toHaveValue("1");
  await jump.fill("2");
  await editor.getByRole("button", { name: "쪽 이동" }).click();
  await expect(editor.locator("canvas")).toHaveJSProperty("width", 720);
  await editor.getByRole("button", { name: "영역 초기화" }).click();
  await assertNoHorizontalOverflow(page);
  const replaced = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === path);
  await editor.getByRole("button", { name: "선택 영역 저장" }).click();
  expect(await (await replaced).json()).toMatchObject({ id: paper.firstId, number: 1, status: "ready" });
  await expect(page.getByText("1번 해설 이미지를 저장했습니다.", { exact: true })).toBeVisible();
  await page.reload();
  expect(await openImages()).toEqual(size);
  const savedSolution = page.getByRole("button", { name: "1번 해설 확대·수정", exact: true }).locator("img");
  await expect(savedSolution).toHaveJSProperty("naturalWidth", 648);
  await expect(savedSolution).toHaveJSProperty("naturalHeight", 270);
  return size;
}

test.afterEach(async ({ request }) => {
  // The fixed Setup/Inspect/Cleanup owner removes the entire sealed synthetic tenant, R2 and AI inventory.
  for (const id of scope.uploads) {
    await expect.poll(async () => (await api<Review>(request, "GET", `/exams/${id}/segmentation-review/`, scope.token)).body.status,
      { timeout: 180_000, intervals: [2000, 5000] }).not.toBe("processing");
  }
  if (scope.batchId) {
    await expect.poll(async () => (await api<{ status: string }>(request, "GET",
      `/results/wrong-notes/batches/${scope.batchId}/`, scope.token)).body.status,
    { timeout: 240_000, intervals: [2000, 5000] }).toMatch(/^(DONE|FAILED)$/);
  }
});

test("선생님이 1~2차시 시험·과제에서 번호를 입력해 학생별 PDF ZIP을 내려받는다", async ({ page, request }, testInfo) => {
  assertQaStudentParentRuntime();
  const boundary = await installQaStudentParentBoundary(page, request);
  const guards = attachStrictBrowserGuards(page);
  const tokens = await loginAdmin(request);
  scope.token = tokens.access;
  const stamp = String(Date.now());
  const family = await createQaFamily(request, scope.token, `wrong-note-${stamp}`, 2, {
    highSchool: `QA 오답노트고등학교 ${stamp}`,
  });
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", scope.token, {
    title: `QA 차시 오답노트 ${stamp}`, name: "QA Science", subject: "SCIENCE", start_date: "2026-01-01", is_active: true,
  });
  const sessions: number[] = [];
  for (const order of [1, 2]) {
    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", scope.token,
      { lecture: lecture.id, order, regular_order: order, date: `2026-01-0${order}`, title: `${order}차시` });
    sessions.push(session.id);
  }
  const enrolled = await expectApi<Array<{ id: number; student: { id: number } }>>(request, "POST",
    "/enrollments/bulk_create/", scope.token, { lecture: lecture.id, students: family.students.map(s => s.id) });
  const ids = enrolled.map(e => e.id);
  expect(ids).toHaveLength(2);
  for (const session of sessions) {
    await expectApi(request, "POST", "/enrollments/session-enrollments/bulk_create/", scope.token, { session, enrollments: ids });
  }
  const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", scope.token, {
    title: "QA Exam", exam_type: "regular", session_id: sessions[0], grading_mode: "choice", max_score: 100,
  });
  await expectApi(request, "PUT", `/exams/${exam.id}/enrollments/?session_id=${sessions[0]}`, scope.token, { enrollment_ids: ids });
  const hw = await expectApi<{ id: number }>(request, "POST", "/homeworks/", scope.token, {
    session_id: sessions[1], title: "QA Workbook", grading_mode: "SCORE", max_score: 100,
  });
  const book = await expectApi<{ source_exam_id: number }>(request, "POST", `/homeworks/${hw.id}/source-exam/`, scope.token);
  await expectApi(request, "PUT", `/homework/assignments/?homework_id=${hw.id}`, scope.token, { enrollment_ids: ids });
  const approved = await approvePaper(request, exam.id, "Synthetic exam", [1, 2, 3, 4, 5]);
  await approvePaper(request, book.source_exam_id, "Synthetic workbook", [5, 4, 3, 2, 1]);

  await seedBrowserAuth(page, tokens);
  await page.setViewportSize({ width: 1366, height: 900 });
  const session = `${QA_BASE}/workspace/lectures/${lecture.id}/sessions/${sessions[0]}`;
  await page.goto(`${session}/exams?examId=${exam.id}&examTab=assets`);
  await acknowledgeInitialAccountPromptsIfVisible(page);
  const [editedWidth, editedHeight] = await reviseFirstProblem(page, exam.id, approved);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${session}/scores`);
  await acknowledgeInitialAccountPromptsIfVisible(page);
  async function open(width: 390 | 1366) {
    try {
      return await openRangeWrongNotes(page, width);
    } catch (error) {
      await writeWrongNoteEntryObservation(page, testInfo, width === 390 ? "mobile-reopen" : "desktop-entry");
      throw error;
    }
  }
  let dialog = await open(1366);
  await dialog.getByLabel("끝 차시").selectOption(String(range.to_session_order));
  const [first, second] = family.students;
  await dialog.getByLabel("오답을 입력할 자료").selectOption(`exam:${exam.id}`);
  let batchWrites = 0;
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/v1/results/wrong-notes/batches/")) batchWrites++;
  });
  const firstInput = dialog.getByLabel(first.name + " 오답 번호");
  const secondInput = dialog.getByLabel(second.name + " 오답 번호");
  await firstInput.fill("1");
  await firstInput.press("Enter");
  await expect(secondInput).toBeFocused();
  await page.keyboard.type("3");
  await secondInput.press("Shift+Enter");
  await expect(firstInput).toBeFocused();
  await page.setViewportSize({ width: 1100, height: 900 });
  await dialog.getByLabel("오답을 입력할 자료").selectOption(`homework:${hw.id}`);
  await dialog.getByRole("button", { name: "오답 접수 시작" }).click();
  await expect(dialog.getByText("오답 접수 중", { exact: true })).toBeVisible();
  for (const role of ["student", "parent"] as const) {
    const context = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      const viewer = await context.newPage();
      const viewerBoundary = await installQaStudentParentBoundary(viewer, request);
      const checks = attachStrictBrowserGuards(viewer);
      const auth = role === "student" ? await loginApi(request, first.ps_number, first.password)
        : await loginApi(request, family.parentPhone, family.parentPassword);
      await seedBrowserAuth(viewer, auth);
      const route = `${QA_BASE}/student/submit/wrong-notes`;
      await viewer.goto(route);
      await acknowledgeInitialAccountPromptsIfVisible(viewer);
      if (role === "parent") {
        await selectParentStudentThroughUi(viewer, first);
        await viewer.goto(route);
      }
      const item = viewer.locator("summary").filter({ hasText: "QA Workbook" });
      await item.click();
      if (role === "student") {
        const send = viewer.getByRole("button", { name: "제출하기", exact: true });
        await expect(send).toBeDisabled();
        await viewer.getByRole("button", { name: "2번", exact: true }).click();
        await send.click();
        await expect(viewer.getByText("제출 내역 · 오답 2번")).toBeVisible();
        await viewer.reload();
        await item.click();
      }
      await expect(viewer.getByText("제출 내역 · 오답 2번")).toBeVisible();
      await assertNoHorizontalOverflow(viewer);
      if (role === "parent") {
        await expect(viewer.getByRole("button", { name: "수정 제출" })).toHaveCount(0);
        await selectParentStudentThroughUi(viewer, second);
        await viewer.goto(route);
        await item.click();
        await expect(viewer.getByText("아직 제출하지 않았어요.")).toBeVisible();
        await expect(viewer.getByText("제출 내역 · 오답 2번")).toHaveCount(0);
      }
      viewerBoundary.assertClean();
      checks.assertZeroDefects();
    } finally {
      await context.close();
    }
  }
  await dialog.getByRole("button", { name: "제출 새로고침" }).click();
  await dialog.getByRole("button", { name: "미입력 1명 반영" }).click();
  await expect(firstInput).toHaveValue("2");
  await expect(dialog.getByRole("group", { name: first.name, exact: true })).toContainText("전체 2문항");
  await expect(dialog.getByRole("group", { name: second.name, exact: true })).toContainText("전체 1문항");
  await assertNoHorizontalOverflow(page);
  expect(batchWrites).toBe(0);
  const created = page.waitForResponse(r => r.request().method() === "POST"
    && new URL(r.url()).pathname === "/api/v1/results/wrong-notes/batches/");
  await dialog.getByRole("button", { name: "2명 오답노트 묶음 만들기" }).click();
  const response = await created;
  expect(response.status()).toBe(202);
  scope.batchId = (await response.json()).id;
  expect(scope.batchId).toBeGreaterThan(0);
  await expect(dialog.getByRole("region", { name: "문서 생성 결과" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  dialog = await open(390);
  await expect(dialog.getByText("오답노트가 준비됐습니다")).toBeVisible({ timeout: 240_000 });
  await assertNoHorizontalOverflow(page);
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "학생별 PDF 묶음 다운로드" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("1-2차시_학생별_오답노트.zip");
  const archive = await JSZip.loadAsync(await readFile((await download.path())!));
  expect(Object.keys(archive.files)).toHaveLength(2);
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const student of [first, second]) {
    const enrollment = enrolled.find(e => e.student.id === student.id)!;
    const entry = archive.file(`${student.name}_${enrollment.id}_오답노트.pdf`);
    expect(entry).toBeTruthy();
    const task = getDocument({ data: new Uint8Array(await entry!.async("uint8array")), useSystemFonts: true });
    try {
      const pdf = await task.promise;
      const pages: string[] = [];
      let editedImages = 0;
      let solutionImages = 0;
      for (let i = 1; i <= pdf.numPages; i++) {
        const sheet = await pdf.getPage(i);
        const content = await sheet.getTextContent();
        const ops = await sheet.getOperatorList();
        editedImages += ops.fnArray.filter((op, index) => op === OPS.paintImageXObject
          && ops.argsArray[index][1] === editedWidth && ops.argsArray[index][2] === editedHeight).length;
        solutionImages += ops.fnArray.filter((op, index) => op === OPS.paintImageXObject
          && ops.argsArray[index][1] === 648 && ops.argsArray[index][2] === 270).length;
        pages.push(content.items.flatMap(item => "str" in item ? [item.str] : []).join(" "));
      }
      const all = pages.join("\n");
      expect(editedImages).toBe(student.id === first.id ? 1 : 0);
      expect(solutionImages).toBe(student.id === first.id ? 1 : 0);
      expect(all).toContain(student.name);
      expect(all).not.toContain(student.id === first.id ? second.name : first.name);
      expect([...all.matchAll(/정답\s+([1-5])(?:\s|$)/g)].map(match => match[1]))
        .toEqual(student.id === first.id ? ["1", "4"] : ["3"]);
    } finally {
      await task.destroy();
    }
  }
  expect(batchWrites).toBe(1);
  await verifyStudentHomeAppearance(page, request, testInfo, scope.token, family);
  boundary.assertClean();
  guards.assertZeroDefects();
});
