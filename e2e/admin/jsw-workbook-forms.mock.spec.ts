import { readFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { expect, test, type Page } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { openRangeWrongNotes } from "../helpers/openRangeWrongNotes";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const tenant = "jeongseongwon-lab";
const lecture = { id: 7100, title: "영어 독해", subject: "ENGLISH", is_active: true };
const session = { id: 7111, lecture: lecture.id, order: 1, regular_order: 1, session_type: "REGULAR", title: "1차시" };
const students = [
  { enrollment_id: 21, student_id: 121, name: "가온" },
  { enrollment_id: 22, student_id: 122, name: "나래" },
];
const exam = { type: "exam", id: 51, session_order: 1, title: "영어 독해 실전 모의고사",
  question_numbers: [1, 3, 7], unavailable_numbers: [], enrollment_ids: [21, 22], ready: true };
const selections = [
  { enrollment_id: 21, sources: [{ type: "exam", id: exam.id, numbers: [1, 7] }] },
  { enrollment_id: 22, sources: [{ type: "exam", id: exam.id, numbers: [3] }] },
];
const hwpxType = "application/vnd.hancom.hwpx";
const missingField = "편집 가능한 한 구역짜리 HWPX에 {{문제}}를 별도 문단으로 한 번 넣어 주세요.";
const attachments = "https://example.test/workbook/";
const files = { separate: "학생별 오답노트.zip", combined: "오답노트 합본.hwpx" };
type BatchInput = { output_format: string; document_options: Record<string, unknown>; students: typeof selections };
type Design = { id: number; name: string; settings: Record<string, unknown>; kind: "design"; created_at: string };

async function setup(page: Page, width: 1366 | 390) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  const token = createLocalJwt(tenant);
  const origin = await installPreviewOrigin(page, base, undefined, { token, role: "teacher" });
  await page.addInitScript(({ token, tenant }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", tenant);
  }, { token, tenant });

  const hwpx = await readFile(new URL("../fixtures/documents/public-resource-report.hwpx", import.meta.url));
  const forms: Design[] = [];
  const positions: Record<string, number[]>[] = [];
  const uploads: { name: string; filename: string; data: Buffer }[] = [];
  const batches: BatchInput[] = [];
  const previews: string[] = [];
  const downloads: { id: number; variant: string | null }[] = [];
  const unexpected: string[] = [];
  await page.route(attachments + "*", async route => {
    const combined = route.request().url().endsWith(".hwpx");
    const filename = combined ? files.combined : files.separate;
    const archive = new JSZip();
    for (const student of students) archive.file(student.name + ".hwpx", hwpx);
    return route.fulfill({
      contentType: combined ? hwpxType : "application/zip",
      headers: { "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(filename) },
      body: combined ? hwpx : await archive.generateAsync({ type: "nodebuffer" }),
    });
  });

  function batch(id: number, status: "DONE" | "PENDING") {
    const request = batches[id - 1];
    return {
      id, status, output_format: request.output_format, detail: "",
      students: request.students.map(({ enrollment_id }) => ({
        enrollment_id, name: students.find(student => student.enrollment_id === enrollment_id)!.name,
        status, error_message: "",
      })),
    };
  }

  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const path = pathname.replace("/api/v1", "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (method === "POST" && path === "/results/wrong-notes/forms/") {
      const contentType = request.headers()["content-type"];
      if (contentType.startsWith("multipart/form-data")) {
        const form = await new Response(new Uint8Array(request.postDataBuffer()!), {
          headers: { "content-type": contentType },
        }).formData();
        const file = form.get("file") as File;
        uploads.push({ name: String(form.get("name")), filename: file.name, data: Buffer.from(await file.arrayBuffer()) });
        if (file.name.endsWith(".pdf")) {
          const settings = JSON.parse(String(form.get("settings")));
          positions.push(settings.boxes);
          return json({ id: 92, name: form.get("name"), kind: "pdf", settings, created_at: "2026-12-20T00:00:00Z" }, 201);
        }
        // The real fixture exercises conversion but lacks the required question placeholder.
        return json({ detail: missingField }, 400);
      }
      const { name, settings } = request.postDataJSON();
      const form: Design = { id: 81, name, kind: "design", settings, created_at: "2026-12-20T00:00:00Z" };
      forms.push(form);
      return json(form, 201);
    }
    if (method === "POST" && path === "/results/wrong-notes/batches/") {
      batches.push(request.postDataJSON());
      return json(batch(batches.length, "PENDING"), 202);
    }
    if (method !== "GET") {
      unexpected.push(method + " " + path);
      return json({ detail: "예상하지 않은 변경입니다." }, 409);
    }
    if (path === "/core/program/") return json({ tenantCode: tenant, display_name: "정성원영어", is_active: true, ui_config: {}, feature_flags: {} });
    if (path === "/core/me/") return json({ id: 12, username: "qa-teacher", name: "QA", is_staff: true, tenantRole: "teacher", must_change_password: false });
    if (path === "/lectures/lectures/7100/") return json(lecture);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === "/lectures/sessions/7111/") return json(session);
    if (path.endsWith("/7111/schedules/")) return json({ version: "1", schedules: [], roster: [], unassigned_enrollment_ids: [] });
    if (path.endsWith("/7111/score-draft/")) return json({ changes: [], active_editors: [], stale: false });
    if (path.endsWith("/7111/scores/")) return json({
      meta: { lecture_id: lecture.id, lecture_title: lecture.title, session_title: session.title, homeworks: [],
        exams: [{ exam_id: exam.id, title: exam.title, max_score: 100, pass_score: 60, display_order: 1 }] },
      rows: [],
    });
    if (path === "/results/wrong-notes/range/") return json({
      lecture_id: lecture.id, from_session_order: 1, to_session_order: 1, students, sources: [exam],
    });
    if (path === "/results/wrong-notes/forms/") return json(forms);
    if (path === "/results/wrong-notes/forms/preview/") {
      previews.push(searchParams.get("batch_id") ?? "");
      return route.fulfill({ contentType: hwpxType, body: hwpx, headers: { "cache-control": "private, no-store" } });
    }
    const match = path.match(/^\/results\/wrong-notes\/batches\/(\d+)\/(download\/)?$/);
    if (match) {
      const id = Number(match[1]);
      if (!match[2]) return json(batch(id, "DONE"));
      const variant = searchParams.get("variant");
      downloads.push({ id, variant });
      return json(variant === "combined"
        ? { filename: files.combined, url: attachments + "class.hwpx" }
        : { filename: files.separate, url: attachments + "students.zip" });
    }
    if (path.startsWith("/results/wrong-notes/")) {
      unexpected.push(method + " " + path);
      return json({ detail: "예상하지 않은 오답노트 요청입니다." }, 404);
    }
    if (path === "/staffs/currently-working/" || path === "/lectures/sections/") return json([]);
    return json({ results: [], count: 0 });
  });
  await page.goto(origin + "/workspace/lectures/7100/sessions/7111/scores", { waitUntil: "domcontentloaded" });
  const dialog = await openRangeWrongNotes(page, width);
  return { dialog, batches, forms, positions, uploads, previews, downloads, unexpected };
}

async function checkScreen(page: Page, stage: string) {
  const visibleDialog = page.getByRole("dialog").last();
  await expect(visibleDialog).toBeVisible();
  await expect.poll(() => visibleDialog.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= -1 && rect.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
  })).toBe(true);
  const directory = process.env.JSW_WORKBOOK_SCREENSHOT_DIR;
  if (directory) {
    await expect.poll(() => visibleDialog.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
    await visibleDialog.evaluate(async element => {
      const motions = [element, ...Array.from(element.parentElement?.children ?? [])]
        .flatMap(el => el.getAnimations()).filter(a => !a.effect || a.effect.getTiming().iterations === 1);
      await Promise.allSettled(motions.map(a => a.finished));
    });
    await page.screenshot({ path: join(directory, "jsw-workbook-" + page.viewportSize()!.width + "-" + stage + ".png"),
      animations: "disabled" });
  }
}

test.use({ serviceWorkers: "block" });
for (const width of [1366, 390] as const) {
  test("@jsw-workbook 공용 양식 적용, 개인 한글 미리보기, 학생별 ZIP과 합본 다운로드 " + width, async ({ page }) => {
    const api = await setup(page, width);
    const { dialog } = api;
    const title = "영어 독해 다시 풀기";
    const name = "독해반 공용 양식";
    await dialog.getByLabel("가온 오답 번호").fill("7, 1");
    await dialog.getByLabel("나래 오답 번호").fill("3");
    await dialog.getByRole("button", { name: "양식 편집", exact: true }).click();
    await page.getByLabel("표지 제목").fill(title);
    await page.getByLabel("양식 이름").fill(name);
    await checkScreen(page, "editor");
    await page.getByRole("button", { name: "공용으로 저장", exact: true }).click();
    await expect.poll(() => api.forms).toMatchObject([{ name, kind: "design", settings: { title } }]);
    await page.getByRole("button", { name: "적용하기", exact: true }).click();
    await dialog.getByRole("button", { name: "한글(HWPX)", exact: true }).click();
    await dialog.getByRole("button", { name: "가온 미리보기", exact: true }).click();
    const firstPage = page.getByAltText("문서 1쪽", { exact: true });
    await expect(firstPage).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => firstPage.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(api.previews).toEqual(["1"]);
    expect(api.batches).toMatchObject([{ output_format: "hwpx", students: [selections[0]], document_options: { title } }]);
    expect(api.downloads).toEqual([]);
    await checkScreen(page, "preview");
    await dialog.getByRole("button", { name: "입력으로 돌아가기" }).click();
    await expect(dialog.getByLabel("가온 오답 번호")).toHaveValue("7, 1");
    await expect(dialog.getByLabel("나래 오답 번호")).toHaveValue("3");
    await dialog.getByRole("button", { name: /2명.*묶음/ }).click();
    const zip = dialog.getByRole("button", { name: "학생별 한글 ZIP 다운로드", exact: true });
    const combined = dialog.getByRole("button", { name: "전체 한글 합본 다운로드", exact: true });
    await expect(zip).toBeEnabled();
    await expect(combined).toBeEnabled();
    await checkScreen(page, "downloads");
    for (const [button, filename] of [[zip, files.separate], [combined, files.combined]] as const) {
      const pending = page.waitForEvent("download");
      await button.click();
      const download = await pending;
      expect(download.suggestedFilename()).toBe(filename);
      expect(await download.failure()).toBeNull();
    }
    expect(api.batches).toHaveLength(2);
    expect(api.batches[1]).toMatchObject({ lecture_id: lecture.id, from_session_order: 1, to_session_order: 1,
      output_format: "hwpx", document_options: { title }, students: selections });
    expect(api.previews).toEqual(["1"]);
    expect(api.downloads).toEqual([{ id: 2, variant: null }, { id: 2, variant: "combined" }]);
    expect(api.unexpected).toEqual([]);
  });
}

test("@jsw-workbook 한글 원본을 HWPX로 변환해 등록하고 누락 표시 안내 후 다른 파일을 다시 선택한다", async ({ page }) => {
  const api = await setup(page, 1366);
  await api.dialog.getByRole("button", { name: "양식 편집", exact: true }).click();
  await page.getByRole("button", { name: "파일 가져오기", exact: true }).click();
  const file = page.getByLabel("빈 양식 파일");
  const save = page.getByRole("button", { name: "공용으로 저장", exact: true });
  await file.setInputFiles({ name: "연습.hwp", mimeType: "application/octet-stream",
    buffer: await readFile(new URL("../fixtures/documents/public-resource-equation.hwp", import.meta.url)) });
  await expect(page.getByLabel("양식 이름")).not.toHaveValue("");
  await expect(save).toBeEnabled({ timeout: 30_000 });
  await save.click();
  await expect(page.getByText(missingField, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  expect(api.uploads).toHaveLength(1);
  expect(api.uploads[0].name.trim()).toBeTruthy();
  expect(api.uploads[0].filename).toMatch(/\.hwpx$/i);
  const converted = await JSZip.loadAsync(api.uploads[0].data);
  expect(await converted.file("mimetype")?.async("string")).toContain("application/hwp+zip");
  expect(converted.file("Contents/section0.xml")).toBeTruthy();
  await expect(file).toBeEnabled();
  const replacement = await readFile(new URL("../fixtures/documents/public-resource-report.hwpx", import.meta.url));
  await file.setInputFiles({ name: "대체.hwpx", mimeType: hwpxType, buffer: replacement });
  await expect(save).toBeEnabled({ timeout: 30_000 });
  await save.click();
  await expect.poll(() => api.uploads.length).toBe(2);
  expect(api.uploads[1].data.equals(replacement)).toBe(true);
  expect(api.forms).toEqual([]);
  expect(api.batches).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("@jsw-workbook PDF 원본 위에 선택한 좌표만 저장하고 출력 형식을 맞춘다", async ({ page }) => {
  const api = await setup(page, 1366);
  const pdf = await PDFDocument.create();
  pdf.addPage([390, 540]).drawText("MY PRINT FORM", { x: 20, y: 490, size: 11 });
  await api.dialog.getByLabel("가온 오답 번호").fill("1");
  await api.dialog.getByRole("button", { name: "한글(HWPX)", exact: true }).click();
  await api.dialog.getByRole("button", { name: "양식 편집", exact: true }).click();
  await page.getByRole("button", { name: "파일 가져오기", exact: true }).click();
  await page.getByLabel("빈 양식 파일").setInputFiles({ name: "독해.pdf", mimeType: "application/pdf",
    buffer: Buffer.from(await pdf.save()) });
  const sheet = page.getByLabel("PDF 영역 편집");
  await expect(sheet.getByRole("img")).toBeVisible({ timeout: 30000 });
  await page.getByLabel("배치할 항목").selectOption("학생명");
  await page.getByLabel("왼쪽 %").fill("20");
  await page.getByLabel("배치할 항목").selectOption("문제");
  await sheet.scrollIntoViewIfNeeded();
  const rect = (await sheet.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * .1, rect.y + rect.height * .3);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .8, rect.y + rect.height * .62, { steps: 6 });
  await page.mouse.up();
  await checkScreen(page, "pdf");
  await page.getByRole("button", { name: "공용으로 저장", exact: true }).click();
  await expect.poll(() => api.positions.length).toBe(1);
  expect(api.positions[0].학생명[0]).toBeCloseTo(.2);
  expect(api.positions[0].문제[2]).toBeCloseTo(.7, 1);
  expect(api.positions[0].문제[3]).toBeCloseTo(.32, 1);
  await page.getByRole("button", { name: "적용하기", exact: true }).click();
  await expect(api.dialog.getByRole("button", { name: "PDF", exact: true })).toHaveAttribute("aria-pressed", "true");
  await api.dialog.getByRole("button", { name: "오답노트 만들기", exact: true }).click();
  await expect.poll(() => api.batches).toMatchObject([{ output_format: "pdf", document_options: { template_id: 92 } }]);
  expect(api.unexpected).toEqual([]);
});
