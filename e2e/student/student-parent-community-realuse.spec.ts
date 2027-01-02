/** Parent selected-child QnA/counsel writes in the isolated qa-* development runtime. */
import { expect, test } from "../fixtures/strictTest";
import type { Page, Response, Route, TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFile } from "node:fs/promises";
import {
  api,
  assertNoHorizontalOverflow,
  assertQaStudentParentRuntime,
  cleanupQaFamily,
  createQaFamily,
  expectApi,
  installQaStudentParentBoundary,
  loginAdmin,
  loginApi,
  loginThroughUi,
  logoutStudentApp,
  QA_API,
  QA_BASE,
  QA_TENANT,
  QA_ADMIN_USER,
  QA_ADMIN_PASSWORD,
  reloadStudentApp,
  selectParentStudentThroughUi,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
} from "../helpers/qaStudentParentScenario";
import { homeworkHeic } from "../helpers/homeworkHeicFixture";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle } from "../helpers/wait";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";

test.setTimeout(300_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

async function verifyParentMenuReads(page: Page, studentId: number) {
  const openMenuLink = async (label: string) => {
    await page.getByRole("button", { name: "메뉴 열기", exact: true }).click();
    await page.getByRole("dialog", { name: "메뉴", exact: true })
      .getByRole("link", { name: label, exact: true }).click();
  };
  const readAfterReload = async (path: string) => {
    const [response] = await Promise.all([
      page.waitForResponse((result) => result.request().method() === "GET"
        && new URL(result.url()).pathname === path),
      reloadStudentApp(page),
    ]);
    expect(response.status()).toBe(200);
    expect(await response.request().headerValue("x-student-id")).toBe(String(studentId));
  };

  // The fixed QA scenario supplies no notices, board posts or materials.
  // Verify each authorized empty result without creating public/shared content.
  await openMenuLink("공지사항");
  await expect(page).toHaveURL(/\/student\/notices$/);
  await readAfterReload("/api/v1/community/posts/notices/");
  await expect(page.getByText("등록된 공지가 없습니다.", { exact: true })).toBeVisible();
  const noticeTabs = page.getByRole("group", { name: "공지 종류" });
  for (const [tab, message] of [
    ["강의공지", "강의 공지가 없습니다."],
    ["차시공지", "차시 공지가 없습니다."],
  ]) {
    const button = noticeTabs.getByRole("button", { name: tab, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(message, { exact: true })).toBeVisible();
  }
  for (const [label, tab, message] of [
    ["게시판", "board", "등록된 게시물이 없습니다"],
    ["자료실", "materials", "등록된 자료가 없습니다"],
  ]) {
    await openMenuLink(label);
    await expect(page).toHaveURL(new RegExp(`/student/community\\?tab=${tab}$`));
    await readAfterReload(`/api/v1/community/posts/${tab}/`);
    await expect(page.getByRole("group", { name: "커뮤니티 메뉴" })
      .getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(message, { exact: true })).toBeVisible();
  }

  await openMenuLink("설정");
  await expect(page).toHaveURL(/\/student\/settings$/);
  const selectedMode = page.getByRole("button", { name: /^(라이트|다크|시스템)$/, pressed: true });
  await expect(selectedMode).toHaveCount(1);
  const originalMode = (await selectedMode.innerText()).trim();
  const alternative = page.getByRole("button", { name: originalMode === "다크" ? "라이트" : "다크", exact: true });
  await alternative.click();
  await expect(alternative).toHaveAttribute("aria-pressed", "true");
  await reloadStudentApp(page);
  await expect(alternative).toHaveAttribute("aria-pressed", "true");
  const restore = page.getByRole("button", { name: originalMode, exact: true });
  await restore.click();
  await expect(restore).toHaveAttribute("aria-pressed", "true");

  await openMenuLink("사용 가이드");
  await expect(page).toHaveURL(/\/student\/guide$/);
  await page.getByRole("group", { name: "가이드 분류" })
    .getByRole("button", { name: "시작·수업", exact: true }).click();
  await page.getByRole("searchbox", { name: "어떤 작업이 필요한가요?" }).fill("수업 일정");
  const guideTitle = "수업 일정과 출결 확인";
  await page.getByRole("navigation", { name: "주요 기능 이용 순서" })
    .getByRole("button", { name: new RegExp(guideTitle) }).click();
  const guideHeading = page.getByRole("heading", { name: guideTitle, exact: true });
  await expect(guideHeading).toBeVisible();
  await page.getByRole("link", { name: `${guideTitle} 화면 열기` }).click();
  await expect(page).toHaveURL(/\/student\/sessions$/);
  await page.goBack();
  await expect(guideHeading).toBeVisible();
  await assertNoHorizontalOverflow(page);
}

let family: QaFamily | null = null;
let adminAccess = "";
let blockedUserId: number | null = null;
const postIds: number[] = [];
const scopeSessionIds: number[] = [];
const scopeLectureIds: number[] = [];
const runStamp = Date.now();
const qnaTitle = `QA 학부모 질문 ${runStamp}`;
const counselTitle = `QA 학부모 상담 ${runStamp}`;
const studentQuestionTitle = `QA 학생 답변 확인 ${runStamp}`;
const answerContent = "QA 관리자 화면에서 저장한 학습 답변입니다.";
const answerPng = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4aFYDRww4OQBWkBFlOSF6ngAAAABJRU5ErkJggg==";

async function expectAnswerPhotos(page: Parameters<typeof gotoAndSettle>[0]) {
  const photos = page.getByRole("img", { name: /^답변 사진:/ });
  await expect(photos).toHaveCount(2);
  for (const photo of await photos.all()) {
    await expect(photo).toBeVisible();
    await expect(photo).toHaveJSProperty("naturalWidth", 4);
  }
}

async function verifyQnaTrash(
  page: Page, postId: number, replyId: number, photoName: string, info: TestInfo,
) {
  // Only the exact student's synthetic post and the answer created in this run.
  expect(postIds).toContain(postId);
  expect(Number.isSafeInteger(replyId) && replyId > 0).toBe(true);
  const thread = `${QA_BASE}/workspace/community/qna?id=${postId}`;
  const path = `/api/v1/community/posts/${postId}/`;
  const title = page.locator(".qna-inbox__thread-title");
  const confirm = page.getByRole("alertdialog");
  const bin = page.getByRole("dialog", { name: "질문과 답변 휴지통" });
  for (const kind of ["답변", "질문"] as const) {
    const answerOnly = kind === "답변";
    await expect(title).toHaveText(studentQuestionTitle);
    await expectAnswerPhotos(page);
    const remove = answerOnly ? "이 답변 삭제" : "질문 전체 삭제";
    if (answerOnly) {
      await page.getByRole("button", { name: remove, exact: true }).click();
      await expect(confirm).toContainText(answerContent);
    } else {
      await page.getByRole("button", { name: "질문 관리", exact: true }).click();
      await page.getByRole("menuitem", { name: remove }).click();
      await expect(confirm).toContainText(studentQuestionTitle);
    }
    const deleted = page.waitForResponse(response => response.request().method() === "DELETE"
      && new URL(response.url()).pathname === (answerOnly ? `${path}replies/${replyId}/` : path));
    await confirm.getByRole("button", { name: remove, exact: true }).click();
    expect((await deleted).status()).toBe(204);
    if (answerOnly) {
      await expect(page.locator(".qna-inbox__thread-header")).toContainText("답변 대기");
      await expect(page.getByRole("img", { name: /^답변 사진:/ })).toHaveCount(0);
      await expect(title).toHaveText(studentQuestionTitle);
    } else {
      await expect(title.filter({ hasText: studentQuestionTitle })).toHaveCount(0);
    }
    await gotoAndSettle(page, `${QA_BASE}/workspace/community/qna`);
    await page.getByRole("button", { name: "휴지통", exact: true }).click();
    const row = bin.getByRole("listitem").filter({ hasText: studentQuestionTitle });
    await expect(row).toContainText(answerOnly ? "첨부 2개" : "답변 1개 · 첨부 3개");
    await page.screenshot({ path: info.outputPath(answerOnly ? "qna-reply-trash.png" : "qna-question-trash.png") });
    const name = kind + " 복구";
    await row.getByRole("button", { name, exact: true }).click();
    await expect(confirm).toContainText(studentQuestionTitle);
    const restored = page.waitForResponse(response => response.request().method() === "POST"
      && /^\/api\/v1\/community\/posts\/qna-trash\/\d+\/restore\/$/.test(new URL(response.url()).pathname));
    await confirm.getByRole("button", { name, exact: true }).click();
    const result = await restored;
    expect(result.status()).toBe(200);
    expect(await result.json()).toMatchObject({ post_id: postId, reply_id: answerOnly ? replyId : null });
    await expect(bin).toHaveCount(0);
    await gotoAndSettle(page, thread);
    await expect(title).toHaveText(studentQuestionTitle);
    await expect(page.getByRole("img", { name: photoName, exact: true })).toHaveJSProperty("naturalWidth", 640);
    await expectAnswerPhotos(page);
  }
}

async function cleanup(request: Parameters<typeof api>[0]): Promise<void> {
  if (!adminAccess) return;
  const failures: string[] = [];
  if (blockedUserId !== null) {
    const removed = await api(request, "DELETE", `/community/admin/user-blocks/${blockedUserId}/`, adminAccess);
    if (removed.status !== 200) failures.push(`DELETE owned community block -> ${removed.status}`);
  }
  for (const id of postIds) {
    const removed = await api(request, "DELETE", `/community/posts/${id}/`, adminAccess);
    if (![200, 204, 404].includes(removed.status)) failures.push(`DELETE community post ${id} -> ${removed.status}`);
    const residue = await api(request, "GET", `/community/posts/${id}/`, adminAccess);
    if (residue.status !== 404) failures.push(`verify community post ${id} absent -> ${residue.status}`);
  }
  // Only identifiers returned by this scenario's creates are eligible. Remove
  // posts before scopes so cleanup itself cannot widen a surviving audience.
  for (const path of [
    ...scopeSessionIds.map((id) => `/lectures/sessions/${id}/`),
    ...scopeLectureIds.map((id) => `/lectures/lectures/${id}/`),
  ]) {
    const removed = await api(request, "DELETE", path, adminAccess);
    if (![204, 404].includes(removed.status)) failures.push(`DELETE owned scope -> ${removed.status}`);
    const residue = await api(request, "GET", path, adminAccess);
    if (residue.status !== 404) failures.push(`verify owned scope absent -> ${residue.status}`);
  }
  await cleanupQaFamily(request, adminAccess, family);
  if (failures.length) throw new Error(`student/parent community cleanup failed:\n${failures.join("\n")}`);
}

async function openCommunityTab(page: Parameters<typeof gotoAndSettle>[0], tab: "QnA" | "상담") {
  await gotoAndSettle(page, `${QA_BASE}/student/community`, { timeout: 30_000 });
  const entryName = tab === "QnA" ? /^내 질문과 답변/ : /^상담/;
  await page.getByRole("button", { name: entryName }).click();
  await expect(page.getByRole("button", { name: tab, exact: true })).toHaveAttribute("aria-pressed", "true");
}

async function verifyProtectedMaterial(
  request: Parameters<typeof api>[0], student: string, parent: string, studentId: number,
) {
  const title = `qa-protected-${Date.now()}`;
  const post = await expectApi<{ id: number }>(request, "POST", "/community/posts/", adminAccess, {
    title, post_type: "materials", status: "draft", content: "합성 자료", node_ids: [],
  }, [201]);
  expect(Number.isSafeInteger(post.id) && post.id > 0).toBe(true);
  postIds.push(post.id);
  const path = `/community/posts/${post.id}/`;
  const url = `${QA_API}/api/v1${path}attachments/`;
  const document = await PDFDocument.create();
  document.addPage().drawText("QA protected resource");
  const original = Buffer.from(await document.save());
  const uploaded = await request.post(url, {
    headers: { Authorization: `Bearer ${adminAccess}`, "X-Tenant-Code": QA_TENANT },
    multipart: { files: { name: "qa-material.pdf", mimeType: "application/pdf", buffer: original }, idempotency_key: title },
  });
  expect([200, 201]).toContain(uploaded.status());
  const settingsPath = path + "resource-settings/";
  type Settings = { draft: boolean; version: string; attachments: { id: number; watermark: string }[] };
  const settings = await expectApi<Settings>(request, "GET", settingsPath, adminAccess);
  expect(settings.draft).toBe(true);
  expect(settings.attachments).toHaveLength(1);
  const id = settings.attachments[0].id;
  const marked = await expectApi<Settings>(request, "PUT", settingsPath, adminAccess, {
    expected_version: settings.version, attachments: [{ id, watermark: "normal" }],
  });
  expect(marked.attachments[0].watermark).toBe("normal");
  const library = () => expectApi<{ results: { post_id: number }[] }>(
    request, "GET", `/community/resource-library/?q=${title}`, student,
  );
  expect((await library()).results).toHaveLength(0);
  const published = await expectApi<Settings>(request, "PUT", settingsPath, adminAccess, {
    expected_version: marked.version, publish: true,
  });
  expect(published.draft).toBe(false);
  expect((await library()).results.map(row => row.post_id)).toEqual([post.id]);
  const open = async (token: string, action: "preview" | "download") => {
    const response = await request.post(`${url}${id}/open/`, {
      headers: { Authorization: `Bearer ${token}`, "X-Tenant-Code": QA_TENANT,
        ...(token === parent ? { "X-Student-Id": String(studentId) } : {}) },
      data: { action },
    });
    expect(response.status()).toBe(200);
    const bytes = await response.body();
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.equals(original)).toBe(false);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    return bytes;
  };
  const preview = await open(student, "preview");
  const download = await open(parent, "download");
  expect(preview.equals(download)).toBe(false);
  const { items } = await expectApi<{ items: { watermark_code: string }[] }>(
    request, "GET", path + `attachments/${id}/activity/`, adminAccess,
  );
  expect(items).toHaveLength(2);
  expect(items).toEqual(expect.arrayContaining([
    expect.objectContaining({ student_id: studentId, actor_role: "student", preview_count: 1, download_count: 0 }),
    expect.objectContaining({ student_id: studentId, actor_role: "parent", preview_count: 0, download_count: 1 }),
  ]));
  for (const row of items) expect(row.watermark_code).toMatch(/^[A-F0-9]{16}$/);
  expect(new Set(items.map(row => row.watermark_code)).size).toBe(2);
}

async function verifyScopeDeletionRecovery(
  page: Parameters<typeof gotoAndSettle>[0],
  request: Parameters<typeof api>[0],
  nonEnrolledAccess: string,
  testInfo: TestInfo,
) {
  // Fixture writes and UI requests use the already-installed exact-release
  // boundary. This family is never enrolled in either newly created lecture.
  for (const kind of ["lecture", "session"] as const) {
    const title = `qa-community-${kind}-${runStamp}`;
    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminAccess, {
      title, name: "QA 강사", subject: "수학", is_active: kind === "session",
    }, [201]);
    expect(Number.isSafeInteger(lecture.id) && lecture.id > 0).toBe(true);
    scopeLectureIds.push(lecture.id);
    let sessionId: number | null = null;
    if (kind === "session") {
      const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminAccess, {
        lecture: lecture.id, order: 1, title: "공개 범위 보존", date: "2026-11-01",
      }, [201]);
      expect(Number.isSafeInteger(session.id) && session.id > 0).toBe(true);
      sessionId = session.id;
      scopeSessionIds.push(session.id);
    }
    const nodes = await expectApi<Array<{ id: number; lecture: number; session: number | null }>>(
      request, "GET", "/community/scope-nodes/", adminAccess,
    );
    const matches = nodes.filter((node) => node.lecture === lecture.id && node.session === sessionId);
    expect(matches).toHaveLength(1);
    const nodeId = matches[0].id;
    const content = "삭제 거부 뒤에도 보존할 검증용 글입니다.";
    const post = await expectApi<{ id: number }>(request, "POST", "/community/posts/", adminAccess, {
      post_type: kind === "lecture" ? "notice" : "materials", status: "published",
      title, content, node_ids: [nodeId],
    }, [201]);
    expect(Number.isSafeInteger(post.id) && post.id > 0).toBe(true);
    postIds.push(post.id);
    const postPath = `/community/posts/${post.id}/`;
    const scopePath = kind === "lecture" ? `/lectures/lectures/${lecture.id}/` : `/lectures/sessions/${sessionId}/`;
    const trigger = kind === "lecture"
      ? page.getByRole("button", { name: `${title} 설정`, exact: true })
      : page.getByRole("button", { name: "차시 설정", exact: true });
    const removeThroughUi = async () => {
      await trigger.click();
      if (kind === "lecture") await page.getByRole("menuitem", { name: "강의 삭제", exact: true }).click();
      else await page.getByRole("menu", { name: "차시 설정 메뉴" }).getByRole("button", { name: "삭제", exact: true }).click();
      const confirmation = page.getByRole("alertdialog", { name: kind === "lecture" ? "강의 삭제" : "차시 삭제", exact: true });
      const [response] = await Promise.all([
        page.waitForResponse((value) => value.request().method() === "DELETE"
          && new URL(value.url()).pathname === `/api/v1${scopePath}`),
        confirmation.getByRole("button", { name: kind === "lecture" ? "영구 삭제" : "삭제", exact: true }).click(),
      ]);
      return response;
    };
    expect((await api(request, "GET", postPath, nonEnrolledAccess)).status).toBe(404);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, kind === "lecture" ? `${QA_BASE}/workspace/lectures/past` : `${QA_BASE}/workspace/lectures/${lecture.id}`);
      const rejected = await removeThroughUi();
      expect(rejected.status()).toBe(403);
      const { detail } = await rejected.json() as { detail: string };
      expect(detail).toContain("연결된 커뮤니티 글");
      expect(detail).toContain("다시 시도");
      const notice = page.getByText(detail, { exact: true });
      await expect(notice).toBeVisible();
      await expect(notice).toBeInViewport({ ratio: 1 });
      await assertNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`community-${kind}-delete-denied-development-${width}.png`) });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(trigger).toBeVisible();
      expect((await api(request, "GET", scopePath, adminAccess)).status).toBe(200);
      const retained = await expectApi<{ title: string; content: string; status: string; mappings: Array<{ node: number }> }>(request, "GET", postPath, adminAccess);
      expect(retained).toMatchObject({ title, content, status: "published" });
      expect(retained.mappings.map((mapping) => mapping.node)).toEqual([nodeId]);
      expect((await api(request, "GET", postPath, nonEnrolledAccess)).status).toBe(404);
    }
    // This exact synthetic post is deliberately discarded. Do not clear its
    // mappings or relabel it global to make the deletion succeed.
    expect((await api(request, "DELETE", postPath, adminAccess)).status).toBe(204);
    expect((await api(request, "GET", postPath, adminAccess)).status).toBe(404);
    expect((await removeThroughUi()).status()).toBe(204);
    await expect(trigger).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(trigger).toHaveCount(0);
    expect((await api(request, "GET", scopePath, adminAccess)).status).toBe(404);
  }
}

test.describe.serial("[real-use] 학부모 선택 자녀 질문·상담", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.beforeAll(() => assertQaStudentParentRuntime());
  test.afterAll(async ({ request }) => cleanup(request));

  test("390px 저장·자녀 격리·reload/relogin·desktop을 완료한다", async ({ page, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    adminAccess = admin.access;
    family = await createQaFamily(request, admin.access, "community", 2);
    const parentTokens = await loginApi(request, family.parentPhone, family.parentPassword);
    const parentIdentity = await api<{ id: number }>(request, "GET", "/core/me/", parentTokens.access);
    expect(parentIdentity.status).toBe(200);
    expect(Number.isSafeInteger(parentIdentity.body.id) && parentIdentity.body.id > 0).toBe(true);
    const primary = family.students[0];
    const sibling = family.students[1];

    await page.setViewportSize({ width: 390, height: 844 });
    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await selectParentStudentThroughUi(page, primary);
    await gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 });
    await assertNoHorizontalOverflow(page);
    await test.step("390px 학부모 메뉴 조회, 화면 모드 복구, 가이드 이동", async () => {
      await verifyParentMenuReads(page, primary.id);
    });
    await gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 });
    await page.getByRole("region", { name: "학부모 주요 확인" })
      .getByRole("link", { name: /^질문하기/ }).click();
    await page.getByPlaceholder("질문 제목").fill(qnaTitle);
    await page.locator(".ProseMirror").fill("선택한 자녀의 학습 질문입니다.");
    const attachment = {
      name: "qa-community-recovery.heic", mimeType: "image/heic", buffer: homeworkHeic,
    };
    const documentAttachment = {
      name: "qa-질문-추가-학습자료.txt", mimeType: "text/plain",
      buffer: Buffer.from("QA community attachment: selected-child question and staff download.\n"),
    };
    let rejectFirstUpload = true;
    await page.route("**/api/v1/community/posts/*/attachments/", async (route) => {
      if (rejectFirstUpload && route.request().method() === "POST") {
        rejectFirstUpload = false;
        // Simulate an outage before dispatch; every real request still passes
        // through the context's isolated-development boundary via fallback.
        await route.fulfill({ status: 503, json: { detail: "QA 첨부 연결 일시 실패" } });
        return;
      }
      await route.fallback();
    });
    await page.locator(".community-file-picker__input").setInputFiles([attachment, documentAttachment]);
    const qnaResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/community/posts/")
    ));
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    const qnaResponse = await qnaResponsePromise;
    expect(qnaResponse.status()).toBe(201);
    expect(qnaResponse.request().headers()["x-student-id"]).toBe(String(primary.id));
    const qna = await qnaResponse.json() as { id: number; created_by: number; author_role?: string; post_type: string };
    expect(qna).toMatchObject({ created_by: primary.id, author_role: "parent", post_type: "qna" });
    postIds.push(qna.id);
    await expect(page.getByRole("alert")).toContainText("QA 첨부 연결 일시 실패");
    await assertNoHorizontalOverflow(page);
    await reloadStudentApp(page);
    await openCommunityTab(page, "QnA");
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue(qnaTitle);
    await expect(page.getByRole("button", { name: "첨부 다시 시도", exact: true })).toBeDisabled();
    // Exercise the real tenant moderation boundary after the post has already
    // been saved. A blocked upload must not create metadata or discard input.
    blockedUserId = parentIdentity.body.id;
    const blocked = await api(request, "POST", "/community/admin/user-blocks/", adminAccess, {
      user_id: blockedUserId, reason: "QA community attachment recovery",
    });
    expect(blocked.status).toBe(201);
    await page.locator(".community-file-picker__input").setInputFiles([attachment, documentAttachment]);
    const blockedUploadPromise = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith(`/api/v1/community/posts/${qna.id}/attachments/`));
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    const blockedUpload = await blockedUploadPromise;
    expect(blockedUpload.status()).toBe(403);
    expect(await blockedUpload.json()).toMatchObject({ code: "user_blocked" });
    await expect(page.getByRole("alert")).toContainText("커뮤니티 활동이 제한되었습니다");
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue(qnaTitle);
    const whileBlocked = await api<{ attachments: unknown[] }>(request, "GET", `/community/posts/${qna.id}/`, adminAccess);
    expect(whileBlocked.status).toBe(200);
    expect(whileBlocked.body.attachments).toHaveLength(0);
    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath("community-blocked-upload-development-390.png") });
    await reloadStudentApp(page);
    await openCommunityTab(page, "QnA");
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue(qnaTitle);
    await expect(page.getByRole("button", { name: "첨부 다시 시도", exact: true })).toBeDisabled();
    const unblocked = await api<{ deleted: number }>(request, "DELETE", `/community/admin/user-blocks/${blockedUserId}/`, adminAccess);
    expect(unblocked.status).toBe(200);
    expect(unblocked.body.deleted).toBe(1);
    blockedUserId = null;
    await page.locator(".community-file-picker__input").setInputFiles([attachment, documentAttachment]);
    const uploadResponsePromise = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith(`/api/v1/community/posts/${qna.id}/attachments/`));
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    const uploaded = await uploadResponsePromise;
    expect(uploaded.status()).toBe(201);
    expect(uploaded.request().headers()["x-student-id"]).toBe(String(primary.id));
    expect(await uploaded.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ original_name: attachment.name }),
      expect.objectContaining({ original_name: documentAttachment.name }),
    ]));
    await expect(page.getByText(qnaTitle, { exact: true })).toBeVisible();
    const persisted = await api<{ attachments: Array<{ original_name: string }> }>(request, "GET", `/community/posts/${qna.id}/`, adminAccess);
    expect(persisted.status).toBe(200);
    expect(persisted.body.attachments).toHaveLength(2);
    expect(persisted.body.attachments.map((file) => file.original_name)).toEqual(expect.arrayContaining([attachment.name, documentAttachment.name]));

    const path = "/community/counsel-slots/";
    type Slot = { id: number; version: string; status: string; location: string; booking: { student_id: number } | null };
    const calendar = () => expectApi<{ teachers: { id: number; name: string }[]; items: Slot[] }>(request, "GET", path, adminAccess);
    const staff = (await calendar()).teachers[0];
    expect(staff?.id).toBeGreaterThan(0);
    const day = new Date(Date.now() + (24 + 9) * 3_600_000).toISOString().slice(0, 10);
    const place = "QA 상담실 " + runStamp;
    const rooms = [place + " A", place + " B"];
    const slots: Slot[] = [];
    for (const [index, location] of rooms.entries()) {
      slots.push(await expectApi<Slot>(request, "POST", path, adminAccess, {
        teacher_id: staff.id, location,
        starts_at: day + "T" + (14 + index) + ":00:00+09:00",
        ends_at: day + "T" + (14 + index) + ":30:00+09:00",
      }));
    }
    const schedule = page.getByRole("dialog", { name: "상담 시간표" });
    const appointment = (index: number) => schedule.getByRole("listitem").filter({ hasText: rooms[index] });
    const openSchedule = async () => {
      await page.getByRole("button", { name: "상담 시간 예약", exact: true }).click();
      await expect(appointment(0)).toBeVisible();
      expect(await schedule.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    };
    const closeSchedule = async () => {
      await schedule.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(schedule).toHaveCount(0);
    };
    await openCommunityTab(page, "상담");
    await openSchedule();
    await appointment(0).getByRole("button", { name: "예약하기" }).click();
    await schedule.getByRole("button", { name: "예약 확정 확인" }).click();
    await expect(appointment(0)).toContainText("예약 확정");
    expect((await calendar()).items.find((row) => row.id === slots[0].id)?.booking?.student_id).toBe(primary.id);
    await appointment(0).getByRole("button", { name: "시간 변경" }).click();
    await appointment(1).getByRole("button", { name: "이 시간으로 변경" }).click();
    await schedule.getByRole("button", { name: "예약 변경 확인" }).click();
    await expect(appointment(1)).toContainText("예약 확정");
    await expect(appointment(0)).toContainText("예약 가능");
    await closeSchedule();
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await page.getByPlaceholder("예: 진로 상담, 학습 방법 상담").fill(counselTitle);
    await page.locator(".ProseMirror").fill("선택한 자녀의 상담 요청입니다.");
    const counselResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/community/posts/")
    ));
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    const counselResponse = await counselResponsePromise;
    expect(counselResponse.status()).toBe(201);
    expect(counselResponse.request().headers()["x-student-id"]).toBe(String(primary.id));
    const counsel = await counselResponse.json() as { id: number; created_by: number; author_role?: string; post_type: string };
    expect(counsel).toMatchObject({ created_by: primary.id, author_role: "parent", post_type: "counsel" });
    postIds.push(counsel.id);
    await expect(page.getByText(counselTitle, { exact: true })).toBeVisible();

    await reloadStudentApp(page);
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await expect(page.getByText(counselTitle, { exact: true })).toBeVisible();
    await selectParentStudentThroughUi(page, sibling);
    await openCommunityTab(page, "QnA");
    await expect(page.getByText(qnaTitle, { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await expect(page.getByText(counselTitle, { exact: true })).toHaveCount(0);
    await openSchedule();
    await expect(appointment(1)).toHaveCount(0);
    await closeSchedule();

    await selectParentStudentThroughUi(page, primary);
    await logoutStudentApp(page);
    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await openCommunityTab(page, "QnA");
    await expect(page.getByText(qnaTitle, { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await expect(page.getByText(counselTitle, { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await openSchedule();
    await expect(appointment(1)).toContainText("예약 확정");
    await appointment(1).getByRole("button", { name: "예약 취소" }).click();
    await schedule.getByRole("button", { name: "예약 취소 확인" }).click();
    await expect(appointment(1)).toContainText("예약 가능");
    await closeSchedule();
    const finalSlots = (await calendar()).items;
    for (const { id } of slots) {
      const row = finalSlots.find((item) => item.id === id);
      expect(row).toMatchObject({ status: "open", booking: null });
      const closed = await expectApi<Slot>(request, "POST", path + id + "/close/", adminAccess, {
        expected_version: row!.version,
      });
      expect(closed.status).toBe("closed");
    }
    await test.step("1366px 학부모 메뉴 조회, 화면 모드 복구, 가이드 이동", async () => {
      await verifyParentMenuReads(page, primary.id);
    });
    await logoutStudentApp(page);
    await loginThroughUi(page, primary.ps_number, primary.password);
    await gotoAndSettle(page, `${QA_BASE}/student/community`);
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    const { qna_counts: before } = await expectApi<{
      qna_counts: { all: number; pending: number; resolved: number };
    }>(request, "GET", "/community/admin/posts/?post_type=qna&qna_filter=all&page_size=1", adminAccess);
    expect(before.all).toBe(before.pending + before.resolved);
    await page.getByPlaceholder("질문 제목").fill(studentQuestionTitle);
    await page.locator(".ProseMirror").fill("QA 학생이 화면에서 등록한 학습 질문입니다.");
    await page.locator(".community-file-picker__input").setInputFiles(attachment);
    const photoUpload = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/attachments/"));
    const studentSubmitted = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/v1/community/posts/");
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    const studentResponse = await studentSubmitted;
    expect(studentResponse.status()).toBe(201);
    const studentQuestion = await studentResponse.json() as { id: number; created_by: number; author_role: string };
    postIds.push(studentQuestion.id);
    expect(studentQuestion).toMatchObject({ created_by: primary.id, author_role: "student" });
    const uploadedPhoto = await photoUpload;
    expect(uploadedPhoto.status()).toBe(201);
    expect(new URL(uploadedPhoto.url()).pathname).toBe(`/api/v1/community/posts/${studentQuestion.id}/attachments/`);
    await expect(page.getByText(studentQuestionTitle, { exact: true })).toBeVisible();
    await reloadStudentApp(page);
    await expect(page.getByText(studentQuestionTitle, { exact: true })).toBeVisible();
    boundary.assertClean();
    browser.assertZeroDefects();

    // The same deployed artifact must attribute the parent's question to the
    // selected student in staff detail and persist a shared student memo.
    const adminContext = await page.context().browser()!.newContext({ viewport: { width: 1366, height: 900 } });
    const adminPage = await adminContext.newPage();
    const adminBoundary = await installQaStudentParentBoundary(adminPage, request);
    const adminBrowser = attachStrictBrowserGuards(adminPage);
    try {
      await gotoAndSettle(adminPage, QA_BASE + "/login/" + QA_TENANT);
      await adminPage.getByTestId("login-username").fill(QA_ADMIN_USER);
      await adminPage.getByTestId("login-password").fill(QA_ADMIN_PASSWORD);
      await adminPage.getByTestId("login-submit").click();
      await expect(adminPage).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
      await acknowledgeInitialAccountPromptsIfVisible(adminPage);
      await gotoAndSettle(adminPage, QA_BASE + "/workspace/community/counsel");
      await adminPage.getByRole("button", { name: "상담 시간표 관리" }).click();
      const scheduleAdmin = adminPage.getByRole("dialog", { name: "상담 시간표" });
      await expect(scheduleAdmin.getByRole("listitem").filter({ hasText: rooms[0] })).toContainText("접수 마감");
      await scheduleAdmin.getByRole("button", { name: "상담 시간 열기" }).click();
      const assignee = scheduleAdmin.getByRole("combobox", { name: "담당자", exact: true });
      await assignee.selectOption(String(staff.id));
      await expect(assignee).toHaveValue(String(staff.id));
      await scheduleAdmin.getByLabel("상담 날짜").fill(day);
      await scheduleAdmin.getByLabel("장소 (선택)").fill(place + " C");
      await scheduleAdmin.getByRole("button", { name: "일정 검토" }).click();
      await scheduleAdmin.getByRole("button", { name: "시간 열기 확인" }).click();
      const opened = scheduleAdmin.getByRole("listitem").filter({ hasText: place + " C" });
      await expect(opened).toContainText("예약 가능");
      await opened.getByRole("button", { name: "시간 닫기" }).click();
      await scheduleAdmin.getByRole("button", { name: "시간 닫기 확인" }).click();
      await expect(opened).toContainText("접수 마감");
      await scheduleAdmin.getByRole("button", { name: "닫기", exact: true }).click();
      await gotoAndSettle(adminPage, `${QA_BASE}/workspace/community/qna?id=${studentQuestion.id}`);
      const totals = adminPage.locator(".qna-inbox__filter-badge");
      const displayCounts = (pending: number, resolved: number) =>
        [before.all + 1, pending, resolved].map((count) => count.toLocaleString("ko-KR"));
      await expect(totals).toHaveText(displayCounts(before.pending + 1, before.resolved));
      await expect(adminPage.locator(".qna-inbox__thread-title")).toHaveText(studentQuestionTitle);
      await adminPage.getByRole("button", { name: "답변하기", exact: true }).click();
      const editor = adminPage.locator(".qna-inbox__composer .ProseMirror");
      await test.step("교사의 답변 초안은 적용 전 비공개이고 원문은 다시 확인할 수 있다", async () => {
        const openDraft = adminPage.getByRole("button", { name: /AI 답변.*Beta/ });
        await openDraft.click();
        const question = adminPage.getByRole("textbox", { name: "학생 질문", exact: true });
        await expect(question).toHaveValue(/학생이 화면에서 등록한 학습 질문/);
        const submit = adminPage.getByRole("button", { name: "초안 만들기", exact: true });
        await expect(submit).toBeDisabled();
        await adminPage.getByText("문제 사진 추가 (선택)", { exact: true }).click();
        const problem = await adminPage.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = 520; canvas.height = 120;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "white"; ctx.fillRect(0, 0, 520, 120);
          ctx.fillStyle = "black"; ctx.font = "32px sans-serif"; ctx.fillText("Yesterday I ___ home.", 20, 70);
          return canvas.toDataURL("image/png").split(",")[1];
        });
        await adminPage.getByLabel("문제 사진", { exact: true }).setInputFiles({
          name: "problem.png", mimeType: "image/png", buffer: Buffer.from(problem, "base64"),
        });
        await adminPage.getByRole("checkbox", { name: /한 문항만 담겼으며/ }).check();
        await adminPage.getByRole("checkbox", { name: /개인정보/ }).check();
        const submitted = adminPage.waitForResponse(response => response.request().method() === "POST"
          && new URL(response.url()).pathname === "/api/v1/tools/teacher-drafts/jobs/");
        await submit.click();
        expect((await submitted).status()).toBe(202);
        const draft = adminPage.getByRole("textbox", { name: "검토할 초안", exact: true });
        await expect(draft).toHaveValue(answerContent, { timeout: 90_000 });
        await expect(adminPage.getByText("Yesterday I ___ home.", { exact: true })).toBeVisible();
        await expect(editor).not.toContainText(answerContent);
        await adminPage.getByRole("dialog").filter({ has: draft }).getByRole("button", { name: "닫기", exact: true }).click();
        await openDraft.click();
        await expect(draft).toHaveValue(answerContent);
        const applyDraft = adminPage.getByRole("button", { name: "입력란에 적용" });
        for (const width of [1100, 390, 1366]) {
          await adminPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await expect(applyDraft).toBeInViewport({ ratio: 1 });
          await expect(draft).toBeVisible();
          await assertNoHorizontalOverflow(adminPage);
          await adminPage.screenshot({ path: testInfo.outputPath(`board-layout-qna-ai-${width}.png`) });
        }
        await applyDraft.click();
        await expect(editor).toContainText(answerContent);
        await expect(totals).toHaveText(displayCounts(before.pending + 1, before.resolved));
      });
      await adminPage.locator('.qna-inbox__composer input[type="file"][accept="image/*"]').setInputFiles({
        name: "qa-답변-선택.png", mimeType: "image/png", buffer: Buffer.from(answerPng, "base64"),
      });
      await adminContext.grantPermissions(["clipboard-read", "clipboard-write"]);
      await editor.click();
      await adminPage.evaluate(async (png) => {
        const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
      }, answerPng);
      await editor.press("Control+v");
      await expect(adminPage.getByRole("list", { name: "첨부할 답변 사진" }).getByRole("img")).toHaveCount(2);
      // Keep the same draft and both answer files when entering the phone workbench.
      await adminPage.setViewportSize({ width: 390, height: 844 });
      await adminPage.getByRole("tab", { name: "답변 작성" }).click();
      const reference = adminPage.getByRole("region", { name: "질문 사진" });
      const questionPhoto = reference.getByRole("img", { name: attachment.name, exact: true });
      await expect(questionPhoto).toHaveJSProperty("naturalWidth", 640);
      await expect(questionPhoto).toBeInViewport();
      await expect(editor).toContainText(answerContent);
      await expect(adminPage.getByRole("list", { name: "첨부할 답변 사진" }).getByRole("img")).toHaveCount(2);
      await expect(adminPage.getByRole("button", { name: "답변 등록", exact: true })).toBeInViewport({ ratio: 1 });
      await assertNoHorizontalOverflow(adminPage);
      const replied = adminPage.waitForResponse((response) => response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/v1/community/posts/${studentQuestion.id}/replies/with-images/`);
      await adminPage.getByRole("button", { name: "답변 등록", exact: true }).click();
      const savedAnswer = await replied;
      expect(savedAnswer.status()).toBe(201);
      const { id: answerId } = await savedAnswer.json() as { id: number };
      await expectAnswerPhotos(adminPage);
      await adminPage.setViewportSize({ width: 1366, height: 900 });
      await adminPage.reload({ waitUntil: "domcontentloaded" });
      await expect(totals).toHaveText(displayCounts(before.pending, before.resolved + 1));
      await test.step("질문과 답변을 각각 복구한 뒤 원래 질문에서 사진 세 장을 연다", async () => {
        await verifyQnaTrash(adminPage, studentQuestion.id, answerId, attachment.name, testInfo);
        await expect(totals).toHaveText(displayCounts(before.pending, before.resolved + 1));
      });
      await adminPage.locator(".qna-inbox__filter-group").getByRole("button", { name: /답변 완료/ }).click();
      await adminPage.locator(".qna-inbox__search input").fill(studentQuestionTitle);
      await expect(adminPage.locator(".qna-inbox__pagination")).toContainText("검색 1건");
      await expect(adminPage.locator(".qna-inbox__card")).toHaveCount(1);
      await expect(adminPage.locator(".qna-inbox__card")).toContainText(studentQuestionTitle);
      await expect(totals).toHaveText(displayCounts(before.pending, before.resolved + 1));
      await expect(adminPage.getByText(answerContent, { exact: true })).toBeVisible();
      await expectAnswerPhotos(adminPage);
      await expect(adminPage.locator(".qna-inbox__thread-header")).toContainText("답변 완료");
      for (const width of [1366, 390]) {
        await adminPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(adminPage, `${QA_BASE}/workspace/community/qna?id=${qna.id}`);
        const files = adminPage.getByRole("region", { name: "첨부파일", exact: true });
        await expect(files).toContainText(documentAttachment.name);
        const photo = adminPage.getByRole("img", { name: attachment.name, exact: true });
        await expect(photo).toBeVisible();
        await expect(photo).toHaveJSProperty("naturalWidth", 640);
        const downloadPromise = adminPage.waitForEvent("download");
        await files.getByRole("button", { name: "다운로드", exact: true }).click();
        const download = await downloadPromise;
        expect(await download.failure()).toBeNull();
        expect(await readFile((await download.path())!)).toEqual(documentAttachment.buffer);
        await adminPage.reload({ waitUntil: "domcontentloaded" });
        await expect(files).toContainText(documentAttachment.name);
        await expect(photo).toHaveJSProperty("naturalWidth", 640);
        await assertNoHorizontalOverflow(adminPage);
        await adminPage.screenshot({ path: testInfo.outputPath(`qna-attachment-development-${width}.png`) });
      }
      await adminPage.setViewportSize({ width: 1366, height: 900 });
      await gotoAndSettle(adminPage, QA_BASE + "/workspace/students/home");
      await adminPage.locator('[data-guide="students-search"]').fill(primary.ps_number);
      const studentRow = adminPage.locator(`tr[data-student-detail-trigger="${primary.id}"]`);
      await expect(studentRow).toBeVisible();
      await studentRow.press("Enter");
      const detail = adminPage.getByTestId("student-detail-overlay");
      await detail.getByRole("tab", { name: /^질문/ }).click();
      await expect(detail.getByText(qnaTitle, { exact: true })).toBeVisible();
      await expect(detail.getByText(counselTitle, { exact: true })).toHaveCount(0);
      const sharedMemo = "QA 학생 상세 저장·후속 화면 확인";
      const sidebar = detail.getByRole("complementary", { name: "연락처·메모" });
      const memo = sidebar.getByRole("textbox", { name: "학생 공통 메모" });
      const formattedPhone = primary.parent_phone.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
      const contact = sidebar.getByRole("button", { name: `학부모 전화 ${formattedPhone} 복사`, exact: true });
      await memo.fill(sharedMemo);
      const saved = adminPage.waitForResponse((response) => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === "/api/v1/students/" + primary.id + "/");
      await detail.getByRole("tab", { name: /^수강/ }).click();
      const savedResponse = await saved;
      expect(savedResponse.status()).toBe(200);
      await expect(detail.getByText("저장됨", { exact: true })).toBeVisible();
      const detailUrl = savedResponse.url();
      const isDetailRead = (response: Response) => response.request().method() === "GET" && response.url() === detailUrl;
      const failDetailRead = (route: Route) => {
        if (route.request().method() !== "GET") return route.fallback();
        return route.fulfill({
          status: 503,
          headers: { "access-control-allow-origin": new URL(QA_BASE).origin, "access-control-allow-credentials": "true" },
          json: { detail: "QA 학생 상세 조회 일시 실패" },
        });
      };
      await adminPage.route(detailUrl, failDetailRead);
      try {
        const [failed] = await Promise.all([
          adminPage.waitForResponse((response) => isDetailRead(response) && response.status() === 503),
          adminPage.reload({ waitUntil: "domcontentloaded" }),
        ]);
        expect(failed.status()).toBe(503);
        await expect(detail.getByText("학생 정보를 불러오지 못했습니다", { exact: true })).toBeVisible({ timeout: 30_000 });
      } finally {
        await adminPage.unroute(detailUrl, failDetailRead);
      }
      const [recovered] = await Promise.all([
        adminPage.waitForResponse(isDetailRead),
        detail.getByRole("button", { name: "다시 불러오기", exact: true }).click(),
      ]);
      expect(recovered.status()).toBe(200);
      expect(await recovered.json()).toMatchObject({ id: primary.id, parent_phone: primary.parent_phone, memo: sharedMemo });
      await expect(detail.getByRole("heading", { name: primary.name, exact: true })).toBeVisible();
      await expect(contact).toBeVisible();
      await expect(memo).toHaveValue(sharedMemo);
      const sidebarBox = (await sidebar.boundingBox())!;
      const tabsBox = (await detail.getByRole("tablist", { name: "학생 활동 요약" }).boundingBox())!;
      expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(tabsBox.x);
      await assertNoHorizontalOverflow(adminPage);
      await adminPage.screenshot({ path: testInfo.outputPath("student-detail-development-desktop.png") });
      await adminPage.setViewportSize({ width: 390, height: 844 });
      const openContacts = detail.getByRole("button", { name: "연락처·메모 보기", exact: true });
      await expect(openContacts).toHaveAttribute("aria-expanded", "false");
      await expect(sidebar).toBeHidden();
      await openContacts.click();
      await expect(contact).toBeVisible();
      await expect(memo).toHaveValue(sharedMemo);
      await assertNoHorizontalOverflow(adminPage);
      await adminPage.screenshot({ path: testInfo.outputPath("student-detail-development-mobile.png") });
      await gotoAndSettle(adminPage, QA_BASE + "/workspace/students/" + sibling.id);
      await detail.getByRole("tab", { name: /^질문/ }).click();
      await expect(detail.getByText("질문 이력이 없습니다.", { exact: true })).toBeVisible();
      await expect(detail.getByText(qnaTitle, { exact: true })).toHaveCount(0);
      const studentTokens = await loginApi(request, primary.ps_number, primary.password);
      const studentProfile = await api<{ memo: string }>(request, "GET", "/student/me/", studentTokens.access);
      expect(studentProfile.status).toBe(200);
      expect(studentProfile.body.memo).toBe(sharedMemo);
      for (const width of [390, 1366]) {
        await adminPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(adminPage, `${QA_BASE}/workspace/mobile/students/${primary.id}`);
        await adminPage.getByRole("button", { name: "질문", exact: true }).click();
        await expect(adminPage.getByText(qnaTitle, { exact: true })).toBeVisible();
        await expect(adminPage.getByText(counselTitle, { exact: true })).toBeVisible();
        await adminPage.reload({ waitUntil: "domcontentloaded" });
        await adminPage.getByRole("button", { name: "질문", exact: true }).click();
        await expect(adminPage.getByText(qnaTitle, { exact: true })).toBeVisible();
        await expect(adminPage.getByText(counselTitle, { exact: true })).toBeVisible();
        await assertNoHorizontalOverflow(adminPage);
        await adminPage.screenshot({ path: testInfo.outputPath(`teacher-student-history-${width}.png`) });
        await gotoAndSettle(adminPage, `${QA_BASE}/workspace/mobile/students/${sibling.id}`);
        await adminPage.getByRole("button", { name: "질문", exact: true }).click();
        await expect(adminPage.getByText("질문 이력 없음", { exact: true })).toBeVisible();
        await expect(adminPage.getByText(qnaTitle, { exact: true })).toHaveCount(0);
        await expect(adminPage.getByText(counselTitle, { exact: true })).toHaveCount(0);
      }
      await test.step("자료 초안의 노출 차단과 학생·보호자별 PDF 표시 및 열람 기록", async () => {
        await verifyProtectedMaterial(request, studentTokens.access, parentTokens.access, primary.id);
      });
      await test.step("연결 글의 공개 범위 보존과 강의·차시 삭제 복구", async () => {
        await verifyScopeDeletionRecovery(adminPage, request, studentTokens.access, testInfo);
      });
      adminBoundary.assertClean();
      adminBrowser.assertZeroDefects();
    } finally {
      await adminContext.close();
    }
    for (const role of ["student", "parent"] as const) {
      if (role === "parent") {
        await logoutStudentApp(page);
        await loginThroughUi(page, family.parentPhone, family.parentPassword);
        await selectParentStudentThroughUi(page, primary);
      }
      await page.setViewportSize({ width: role === "parent" ? 390 : 1366, height: 900 });
      await openCommunityTab(page, "QnA");
      await reloadStudentApp(page);
      const question = page.getByText(studentQuestionTitle, { exact: true });
      await expect(question.locator("xpath=ancestor::button[1]")).toContainText("답변 완료");
      await question.click();
      await expect(page.getByText(answerContent, { exact: true })).toBeVisible();
      await expectAnswerPhotos(page);
      await reloadStudentApp(page);
      await page.getByText(studentQuestionTitle, { exact: true }).click();
      await expect(page.getByText(answerContent, { exact: true })).toBeVisible();
      await expectAnswerPhotos(page);
      await expect(page.getByRole("button", { name: attachment.name + " 크게 보기", exact: true })
        .locator("img")).toHaveJSProperty("naturalWidth", 640);
      await assertNoHorizontalOverflow(page);
    }
    await selectParentStudentThroughUi(page, sibling);
    await openCommunityTab(page, "QnA");
    await expect(page.getByText(studentQuestionTitle, { exact: true })).toHaveCount(0);
    await expect(page.getByText(answerContent, { exact: true })).toHaveCount(0);
    boundary.assertClean();
    browser.assertZeroDefects();
  });
});
