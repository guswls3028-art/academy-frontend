import { devices, type Page, type Route } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { homeworkHeic, installHomeworkHeicPreview } from "../helpers/homeworkHeicFixture";
import { installLocalAuthApiStubs } from "../helpers/localAuthApiStubs";
import { emptyArrivalOverview } from "../helpers/workspaceReadApiStubs";
import { gotoAndSettle, waitForRenderSettled } from "../helpers/wait";
import {
  deleteCommunityPost,
  deleteCommunityPostAttachment,
  type CommunityHttpClient,
  type PostAttachment,
} from "@/shared/api/contracts/community";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const QUESTION_ID = 4332;
const CORS_HEADERS = {
  "access-control-allow-origin": BASE,
  "access-control-allow-headers": "authorization,content-type,x-client,x-client-version,x-tenant-code",
  "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};
const IPAD_PROFILE = {
  userAgent: devices["iPad Pro 11"].userAgent,
  viewport: devices["iPad Pro 11"].viewport,
  deviceScaleFactor: devices["iPad Pro 11"].deviceScaleFactor,
  isMobile: devices["iPad Pro 11"].isMobile,
  hasTouch: devices["iPad Pro 11"].hasTouch,
};
const IMAGE_DATA_URL = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="100%" height="100%" fill="#f8f4ea"/><text x="70" y="130" font-size="56">20. 자연선택 문제</text><path d="M120 800 Q300 350 480 800 T840 800" fill="none" stroke="#222" stroke-width="18"/></svg>',
).toString("base64")}`;
const qnaAttachmentsByPage = new WeakMap<Page, PostAttachment[]>();

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function seed(page: Page) {
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "커뮤니티 route-mock 검증은 로컬 서버 전용",
  );
  await page.addInitScript((jwt) => {
    if (!/^https?:$/.test(location.protocol)) return;
    const generation = "community-materials-test";
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
    localStorage.setItem(
      `academy:auth-tokens:v1:${generation}`,
      JSON.stringify({ access: jwt, refresh: `${jwt}-refresh`, generation }),
    );
    localStorage.setItem("academy:auth-active-generation:v1", generation);
  }, localJwt());
}

// WebKit reports a cancelled dashboard read as an access-control failure when
// the page is reloaded or closed. Prove this exact GET completed each time.
async function withArrivalRead(page: Page, navigate: () => Promise<unknown>) {
  const [response] = await Promise.all([
    page.waitForResponse(res =>
      new URL(res.url()).pathname === "/api/v1/lectures/attendance/arrival-overview/"
      && res.request().method() === "GET", { timeout: 60_000 }),
    navigate(),
  ]);
  expect(response.ok()).toBe(true);
  expect(await response.finished()).toBeNull();
  expect(await response.json()).toEqual(emptyArrivalOverview);
}

async function installApi(page: Page) {
  let answered = false;
  const question = () => ({
    id: QUESTION_ID,
    post_type: "qna",
    title: "프린트 진화와 자연선택 20번",
    content: "사진 속 20번 문제에서 (가)와 (나)의 차이를 설명해 주세요.",
    created_by: 20,
    created_by_display: "천예지",
    created_by_deleted: false,
    author_role: "student",
    created_at: "2026-08-23T01:21:00Z",
    updated_at: "2026-08-23T01:21:00Z",
    replies_count: answered ? 1 : 0,
    mappings: [{
      id: 1,
      post: QUESTION_ID,
      node: 1,
      created_at: "2026-08-23T01:21:00Z",
      node_detail: {
        id: 1,
        level: "COURSE",
        lecture: 1,
        session: null,
        lecture_title: "26-2 중간 개포고",
        session_title: null,
      },
    }],
    attachments: qnaAttachmentsByPage.get(page) ?? [{
      id: 79,
      original_name: "20번-문제.jpg",
      size_bytes: 283400,
      content_type: "image/jpeg",
      created_at: "2026-08-23T01:21:00Z",
      download_url: IMAGE_DATA_URL,
    }],
    category_label: "개포",
    meta: { matchup_results: [] },
  });

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      headers: CORS_HEADERS,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS_HEADERS });
    if (path === "/staffs/me/") return json({ id: 12, is_payroll_manager: true });
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/community/admin/posts/") {
      return url.searchParams.get("post_type") === "qna"
        ? json({ count: 1, results: [question()] })
        : json({ count: 0, results: [] });
    }
    if (path === `/community/posts/${QUESTION_ID}/`) return json(question());
    if (path === `/community/posts/${QUESTION_ID}/replies/`) {
      if (request.method() === "POST") {
        answered = true;
        return json({
          id: 91,
          question: QUESTION_ID,
          content: "광합성량 차이는 선택압 변화로 설명할 수 있습니다.",
          created_at: "2026-08-23T02:00:00Z",
          created_by_display: "관리자",
          author_role: "staff",
        }, 201);
      }
      return json(answered ? [{
        id: 91,
        question: QUESTION_ID,
        content: "광합성량 차이는 선택압 변화로 설명할 수 있습니다.",
        created_at: "2026-08-23T02:00:00Z",
        created_by_display: "관리자",
        author_role: "staff",
      }] : []);
    }
    if (path === "/students/20/") return json({ id: 20, name: "천예지", enrollments: [] });
    // A malformed 200 triggers an attendance retry during the resource settings reload.
    if (path === "/lectures/attendance/arrival-overview/") return json(emptyArrivalOverview);
    if (path === "/results/admin/teacher-dashboard-counts/") return json({ video_failed: 0, qna_pending: answered ? 0 : 1, counsel_pending: 0, submission_pending: 0, homework_review_pending: 0, homework_review_by_homework: {} });
    if (path.includes("pending-count") || path.includes("unread-count")) return json({ count: 0 });
    return json({ count: 0, results: [] });
  });
}

async function installEditableNotice(page: Page, options: { ambiguousUpload?: boolean; rejectContent?: boolean } = {}) {
  const state = {
    post: { id: 998, post_type: "notice", title: "36번 정답 정정", content: "<p>36번 정답은 3번입니다.</p>",
      attachments: [] as PostAttachment[], mappings: [], created_at: "2026-10-24T15:12:00Z", is_pinned: false },
    patches: [] as Record<string, unknown>[], uploadKeys: [] as string[],
  };
  await page.route("**/api/v1/community/admin/posts/**", (route) => route.fulfill({
    status: 200, headers: CORS_HEADERS, contentType: "application/json",
    body: JSON.stringify({ count: 1, results: [state.post] }),
  }));
  await page.route("**/api/v1/community/posts/998/", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      state.patches.push(body);
      if (options.rejectContent && "content" in body) {
        options.rejectContent = false;
        return route.fulfill({ status: 503, headers: CORS_HEADERS, contentType: "application/json", body: JSON.stringify({ detail: "본문 저장 실패" }) });
      }
      Object.assign(state.post, body);
    }
    return route.fulfill({ status: 200, headers: CORS_HEADERS, contentType: "application/json", body: JSON.stringify(state.post) });
  });
  await page.route("**/api/v1/community/posts/998/attachments/", async (route) => {
    const body = route.request().postDataBuffer()?.toString("utf8") ?? "";
    state.uploadKeys.push(body.match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1] ?? "");
    state.post.attachments = [{ id: 910, original_name: "정답-정정.png", size_bytes: 68, content_type: "image/png", created_at: "2026-10-24T15:12:00Z", download_url: IMAGE_DATA_URL }];
    const fail = options.ambiguousUpload && state.uploadKeys.length === 1;
    return route.fulfill({ status: fail ? 503 : 201, headers: CORS_HEADERS, contentType: "application/json",
      body: JSON.stringify(fail ? { detail: "업로드 응답 연결이 끊겼습니다." } : state.post.attachments) });
  });
  return state;
}

const CORRECTION_IMAGE = {
  name: "정답-정정.png", mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
};

test("커뮤니티 DELETE는 정확한 부분 완료 응답만 삭제 완료로 분류한다", async () => {
  const clientFor = (error?: unknown) => ({
    delete: async () => {
      if (error) throw error;
      return { data: undefined };
    },
  }) as unknown as CommunityHttpClient;
  const partial = (deleted: { posts: number; attachments: number; r2_objects: number }) => ({
    response: {
      status: 502,
      data: {
        code: "community_storage_cleanup_pending",
        detail: "DB 삭제 뒤 원본 파일 정리가 남았습니다.",
        deleted,
        storage_cleanup: { pending: 1, failed: 1, cleaned: 0 },
      },
    },
  });

  await expect(deleteCommunityPost(clientFor(), QUESTION_ID)).resolves.toEqual({ status: "deleted" });
  await expect(deleteCommunityPost(clientFor(partial({ posts: 1, attachments: 2, r2_objects: 0 })), QUESTION_ID))
    .resolves.toMatchObject({ status: "deleted_with_storage_cleanup_pending" });
  const wrongPostCount = partial({ posts: 0, attachments: 2, r2_objects: 0 });
  await expect(deleteCommunityPost(clientFor(wrongPostCount), QUESTION_ID)).rejects.toBe(wrongPostCount);

  await expect(deleteCommunityPostAttachment(
    clientFor(partial({ posts: 0, attachments: 1, r2_objects: 0 })), QUESTION_ID, 80,
  )).resolves.toMatchObject({ status: "deleted_with_storage_cleanup_pending" });
  const wrongAttachmentCount = partial({ posts: 0, attachments: 0, r2_objects: 0 });
  await expect(deleteCommunityPostAttachment(clientFor(wrongAttachmentCount), QUESTION_ID, 80))
    .rejects.toBe(wrongAttachmentCount);
  const ordinaryFailure = { response: { status: 503, data: { detail: "일반 삭제 실패" } } };
  await expect(deleteCommunityPost(clientFor(ordinaryFailure), QUESTION_ID)).rejects.toBe(ordinaryFailure);
});

test.describe("커뮤니티 QnA 작업대", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page }) => {
    await seed(page);
    await installApi(page);
    await installLocalAuthApiStubs(page);
  });

  for (const width of [1366, 390]) {
    test(`${width}px 폴더와 PDF 표시를 바꾸고 보호자와 학생의 열람 기록을 분리한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installEditableNotice(page);
      let folderId: number | null = null;
      let watermark = "off";
      let version = 1;
      await page.route("**/community/resource-folders/", route => route.fulfill({ headers: CORS_HEADERS, json: {
        version: "f1", items: [{ id: 22, name: "연습장", post_count: 1 }],
      } }));
      await page.route("**/community/posts/998/resource-settings/", route => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS_HEADERS });
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          expect(body.expected_version).toBe(String(version++));
          if (body.attachments) watermark = body.attachments[0].watermark;
          if ("folder_id" in body) folderId = body.folder_id;
        }
        return route.fulfill({ headers: CORS_HEADERS, json: {
          version: String(version), draft: false, folder_id: folderId, attachments: [
            { id: 9, original_name: "연습.pdf", can_watermark: true, watermark },
          ],
        } });
      });
      await page.route("**/community/posts/998/attachments/9/activity/", route => route.fulfill({ headers: CORS_HEADERS, json: {
        items: ["parent", "student"].map((actor_role, i) => ({ student_name: "모형학생", student_id: 781,
          actor_role, preview_count: i, download_count: i ? 5 : 0, unusual: !!i, watermark_code: "CODE" + i })),
      } }));
      await withArrivalRead(page, () => gotoAndSettle(page, `${BASE}/workspace/community/notice?id=998`, { timeout: 60_000 }));
      await page.getByText("폴더·워터마크·열람 기록", { exact: true }).click();
      await page.getByLabel("이 글의 폴더").selectOption("22");
      await expect(page.getByText("폴더를 변경했습니다.", { exact: true })).toBeVisible();
      await page.getByLabel("연습.pdf 워터마크").selectOption("strong");
      await expect(page.getByText("워터마크 설정을 저장했습니다.", { exact: true })).toBeVisible();
      await withArrivalRead(page, () => page.reload({ waitUntil: "domcontentloaded" }));
      await page.getByText("폴더·워터마크·열람 기록", { exact: true }).click();
      await expect(page.getByLabel("연습.pdf 워터마크")).toHaveValue("strong");
      await page.getByRole("button", { name: "열람 기록", exact: true }).click();
      await expect(page.getByText(/모형학생 · #781 보호자/)).toBeVisible();
      await expect(page.getByText(/모형학생 · #781 학생/)).toBeVisible();
      await expect(page.getByText(/반복 다운로드 확인/)).toBeVisible();
    });

    test(`${width}px 기존 공지에 사진만 추가하고 저장·새로고침한다`, async ({ page }) => {
      const state = await installEditableNotice(page);
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${BASE}/workspace/community/notice?id=998`, { timeout: 60_000 });
      await page.getByRole("button", { name: "수정", exact: true }).click();
      await page.locator('input[type="file"][accept="image/*"]').setInputFiles(CORRECTION_IMAGE);
      await expect(page.getByAltText("정답-정정.png 미리보기")).toBeVisible();
      await expect(page.locator(".ProseMirror img")).toHaveCount(0);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByText("내용이 저장되었습니다.")).toBeVisible();
      expect(state.uploadKeys).toHaveLength(1);
      expect(state.uploadKeys[0]).not.toBe("");
      expect(state.patches).toHaveLength(0);
      await page.reload();
      const attachments = page.getByRole("region", { name: "첨부파일", exact: true });
      await expect(attachments.getByAltText("정답-정정.png", { exact: true })).toBeVisible();
      await expect.poll(() => attachments.getByRole("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: test.info().outputPath(`notice-edit-attachments-${width}.png`) });
    });
  }

  test("공지 첨부 응답 유실은 같은 키로 재시도하고 본문을 다시 저장하지 않는다", async ({ page }) => {
    const state = await installEditableNotice(page, { ambiguousUpload: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/notice?id=998`, { timeout: 60_000 });
    await page.getByRole("button", { name: "수정", exact: true }).click();
    await page.locator(".ProseMirror").fill("정정 내용을 추가했습니다.");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(CORRECTION_IMAGE);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "선택한 파일은 유지됩니다" })).toBeVisible();
    await expect(page.locator(".ProseMirror")).toHaveAttribute("contenteditable", "false");
    await expect(page.getByRole("button", { name: "정답-정정.png 제거", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect(page.getByText("내용이 저장되었습니다.")).toBeVisible();
    expect(state.uploadKeys).toHaveLength(2);
    expect(state.uploadKeys[0]).toBeTruthy();
    expect(state.uploadKeys[1]).toBe(state.uploadKeys[0]);
    expect(state.patches.filter((body) => "content" in body)).toHaveLength(1);
    await page.reload();
    await expect(page.getByRole("region", { name: "첨부파일", exact: true }).getByRole("img")).toHaveCount(1);
  });

  test("공지 제목 재조회와 본문 저장 실패 뒤에도 초안·사진을 보존한다", async ({ page }) => {
    const state = await installEditableNotice(page, { rejectContent: true });
    await gotoAndSettle(page, `${BASE}/workspace/community/notice?id=998`, { timeout: 60_000 });
    await page.getByRole("button", { name: "수정", exact: true }).click();
    await page.locator(".ProseMirror").fill("아직 저장하지 않은 정정 설명");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(CORRECTION_IMAGE);
    await page.getByTitle("클릭하여 제목 수정").click();
    await page.locator(".cms-detail__title-input").fill("36번 정답 정정 안내");
    await page.locator(".cms-detail__title-edit-row").getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("제목이 수정되었습니다.")).toBeVisible();
    await expect(page.locator(".ProseMirror")).toContainText("아직 저장하지 않은 정정 설명");
    await page.locator(".cms-detail__content-actions").getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "본문 저장 실패" })).toBeVisible();
    expect(state.uploadKeys).toHaveLength(0);
    await expect(page.locator(".ProseMirror")).toContainText("아직 저장하지 않은 정정 설명");
    await expect(page.getByAltText("정답-정정.png 미리보기")).toBeVisible();
    await page.locator(".cms-detail__content-actions").getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("내용이 저장되었습니다.")).toBeVisible();
    expect(state.uploadKeys).toHaveLength(1);
  });

  test("공지 여러 장 붙여넣기·드롭은 선택 목록에 남고 기존 첨부 포함 한도를 알린다", async ({ page }) => {
    const state = await installEditableNotice(page);
    state.post.attachments = Array.from({ length: 8 }, (_, index) => ({
      id: 100 + index, original_name: `기존-${index}.txt`, size_bytes: 10, content_type: "text/plain", created_at: "2026-10-24T15:12:00Z",
    }));
    await gotoAndSettle(page, `${BASE}/workspace/community/notice?id=998`, { timeout: 60_000 });
    await page.getByRole("button", { name: "수정", exact: true }).click();
    await page.locator(".ProseMirror").evaluate((element) => {
      const clipboard = new DataTransfer();
      for (const name of ["붙여넣기-1.svg", "붙여넣기-2.svg"]) {
        clipboard.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'], name, { type: "image/svg+xml" }));
      }
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    });
    await expect(page.getByRole("button", { name: "붙여넣기-1.svg 제거", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "붙여넣기-2.svg 제거", exact: true })).toBeVisible();
    await page.locator(".ProseMirror").scrollIntoViewIfNeeded();
    await page.locator(".ProseMirror").evaluate((element) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "넘친-이미지.svg", { type: "image/svg+xml" }));
      const rect = element.getBoundingClientRect();
      element.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, clientX: rect.left + 10, clientY: rect.top + 10, bubbles: true, cancelable: true }));
    });
    await expect(page.getByText("첨부파일은 기존 파일을 포함해 최대 10개까지 가능합니다.")).toBeVisible();
    await expect(page.getByRole("button", { name: "넘친-이미지.svg 제거", exact: true })).toHaveCount(0);
    await expect(page.locator(".ProseMirror img")).toHaveCount(0);
    expect(state.uploadKeys).toHaveLength(0);
  });

  test("담당자 공백을 확인하고 강의 담당을 바꾼 뒤 내 질문만 본다", async ({ page }) => {
    let teacher: number | null = null;
    const payload = () => ({
      version: teacher ? "after" : "before", can_manage: true, my_pending: teacher ? 1 : 0,
      unassigned_pending: teacher ? 0 : 1, teachers: [{ id: 42, name: "유선생" }],
      lectures: [{ id: 10, title: "수학반", teacher_id: teacher, teacher_name: teacher ? "유선생" : "",
        state: teacher ? "assigned" : "unassigned" }],
    });
    await page.route("**/api/v1/community/admin/qna-assignments/", async (route) => {
      if (route.request().method() === "PUT") {
        expect(route.request().postDataJSON()).toEqual({ expected_version: "before", items: [{ lecture_id: 10, teacher_id: 42 }] });
        teacher = 42;
      }
      await route.fulfill({ headers: CORS_HEADERS, json: payload() });
    });
    await page.route("**/api/v1/community/admin/posts/**", async (route) => {
      const mine = new URL(route.request().url()).searchParams.get("qna_assignment") === "mine";
      const rows = [{
        id: 67, title: mine ? "내 질문 수학" : "강의별 질문", post_type: "qna", content: "질문",
        created_at: "2026-10-20T10:00:00Z", replies_count: 0, mappings: [],
        qna_assignment: { lecture_id: 10, lecture_title: "수학반", teacher_id: teacher, is_mine: !!teacher,
          teacher_name: teacher ? "유선생" : "", state: teacher ? "assigned" : "unassigned" },
      }];
      await route.fulfill({ headers: CORS_HEADERS, json: { count: 1, results: rows, qna_counts: { all: 1, pending: 1, resolved: 0 } } });
    });
    await gotoAndSettle(page, BASE + "/workspace/community/qna", { timeout: 60_000 });
    await expect(page.getByText("수학반 · 담당자 없음")).toBeVisible();
    await page.getByRole("button", { name: "강의별 담당", exact: true }).click();
    const modal = page.getByRole("dialog").filter({ hasText: "강의별 질문 담당" });
    await modal.getByRole("combobox").selectOption("42");
    await modal.getByRole("button", { name: "1개 강의 저장" }).click();
    await expect(modal.getByText(/내 답변 대기 1건/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await modal.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await modal.getByRole("button", { name: "닫기", exact: true }).last().click();
    await page.getByRole("combobox", { name: "질문 담당 범위" }).selectOption("mine");
    await expect(page.getByText("내 질문 수학")).toBeVisible();
    await expect(page.getByText("수학반 · 내 담당")).toBeVisible();
  });

  test("누적 질문은 100건을 넘어도 정확하고 다음 페이지·검색·답변 상태를 구분한다", async ({ page }, info) => {
    const counts = { all: 1234, pending: 101, resolved: 1133 };
    const requests: string[] = [];
    let invalid = false;
    await page.route("**/api/v1/community/admin/posts/**", async (route) => {
      if (invalid) return route.fulfill({ headers: CORS_HEADERS, json: { results: [] } });
      const params = new URL(route.request().url()).searchParams;
      const filter = params.get("qna_filter");
      const current = Number(params.get("page"));
      const q = params.get("q");
      requests.push([params.get("page_size"), filter, current, q].join("/"));
      const count = q ? 1 : counts[filter as keyof typeof counts];
      const first = q ? 101 : (current - 1) * 100 + 1;
      const results = Array.from({ length: Math.min(100, count - (current - 1) * 100) }, (_, i) => ({
        id: i + first, title: (i + first) + "번째 질문", post_type: "qna", content: "학습 질문",
        created_at: "2026-10-20T10:00:00Z", replies_count: filter === "resolved" ? 1 : 0, mappings: [],
      }));
      await route.fulfill({ headers: CORS_HEADERS, json: { count, results, qna_counts: counts } });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, BASE + "/workspace/community/qna", { timeout: 60_000 });
    const list = page.locator(".qna-inbox__list");
    await expect(list).toBeVisible({ timeout: 60_000 });
    const totals = list.locator(".qna-inbox__filter-badge");
    await expect(totals).toHaveText(["1,234", "101", "1,133"]);
    for (const width of [1366, 1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(list.getByRole("button", { name: "다음" })).toBeInViewport();
      expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await list.screenshot({ path: info.outputPath("qna-inbox-" + width + ".png") });
    }
    await list.getByRole("button", { name: "다음" }).click();
    await expect(list.getByText("101번째 질문", { exact: true })).toBeVisible();
    await list.getByRole("button", { name: /답변 필요/ }).click();
    await expect(list.getByText("1번째 질문", { exact: true })).toBeVisible();
    await list.getByRole("button", { name: "다음" }).click();
    await expect(list.locator(".qna-inbox__card")).toHaveCount(1);
    await expect(list.getByRole("button", { name: "다음" })).toBeDisabled();
    await list.getByRole("searchbox").fill("자연선택");
    await expect(list.getByText("검색 1건")).toBeVisible();
    await expect(totals).toHaveText(["1,234", "101", "1,133"]);
    await list.getByRole("button", { name: /답변 완료/ }).click();
    await expect(list.locator(".qna-inbox__card")).toContainText("답변 완료");
    expect(requests).toEqual(expect.arrayContaining([
      "100/all/2/", "100/pending/2/", "100/pending/1/자연선택", "100/resolved/1/자연선택",
    ]));
    invalid = true;
    await list.getByRole("searchbox").fill("재시도");
    await expect(list.getByText("질문 목록을 불러오지 못했습니다")).toBeVisible({ timeout: 30_000 });
    await expect(totals).toHaveText(["—", "—", "—"]);
    invalid = false;
    await list.getByRole("button", { name: "다시 시도" }).click();
    await expect(list.getByRole("searchbox")).toHaveValue("재시도");
    await expect(list.getByText("검색 1건")).toBeVisible();
    await page.reload();
    await expect(totals).toHaveText(["1,234", "101", "1,133"], { timeout: 60_000 });
  });

  for (const width of [1366, 1100, 390]) {
    test(`${width}px 질문 전체 삭제는 새 답변을 보호하고 휴지통에서 복구한다`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 880 });
      const reply = { id: 653, question: QUESTION_ID, content: "새 답변입니다.", created_at: "2026-08-23T02:00:00Z",
        author_role: "staff", created_by_display: "담당 선생님", attachments: [] };
      const saved = { ...reply, id: 912, content: "마지막 답변입니다." };
      const older = { ...reply, id: 602, content: "처음 답변입니다." };
      const item = { id: 65, post_id: QUESTION_ID, kind: "question", reply_id: null,
        title: "프린트 진화와 자연선택 20번", preview: "<p>사진 속 <strong>20번</strong> 문제</p>", reply_count: width === 1366 ? 2 : 1,
        attachment_count: 1, deleted_at: "2026-08-23T02:10:00Z" };
      const writes: string[] = [];
      let trashed = false;
      let restored = false;
      await page.route("**/api/v1/community/**", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname.split("/community/")[1];
        const json = (body: unknown, status = 200) => route.fulfill({ status, headers: CORS_HEADERS, json: body });
        if (req.method() === "OPTIONS") return route.fallback();
        if (path === `posts/${QUESTION_ID}/` && req.method() === "DELETE") {
          writes.push(url.searchParams.get("expected_reply_version") ?? "");
          if (writes.length === 1) return json({ detail: "답변 목록이 변경되었습니다.", code: "qna_replies_changed" }, 409);
          trashed = true;
          return route.fulfill({ status: 204, headers: CORS_HEADERS });
        }
        if (path === `posts/${QUESTION_ID}/replies/`) {
          // Swapping an older reply preserves count and maximum id, but changes the set.
          if (width === 1366) return json([saved, writes.length ? reply : older]);
          return json(writes.length ? [reply] : []);
        }
        if (path === "admin/posts/" && trashed) return json({ count: 0, results: [], qna_counts: { all: 0, pending: 0, resolved: 0 } });
        if (path === "posts/qna-trash/") return json({ count: trashed ? 1 : 0, results: trashed ? [item] : [] });
        if (path === "posts/qna-trash/65/restore/" && req.method() === "POST") {
          expect(req.postDataJSON()).toEqual({});
          restored = true;
          trashed = false;
          return json({ post_id: QUESTION_ID, reply_id: null });
        }
        return route.fallback();
      });
      await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
      const manage = page.getByRole("button", { name: "질문 관리" });
      const confirm = page.getByRole("alertdialog");
      const request = async () => {
        await manage.click();
        await page.getByRole("menuitem", { name: "질문 전체 삭제" }).click();
        await expect(confirm).toContainText("학생 질문 전체를 삭제할까요?");
      };
      await expect(manage).toBeVisible({ timeout: 45_000 });
      await waitForRenderSettled(page);
      await request();
      await expect(confirm).toContainText(`답변 ${width === 1366 ? 2 : 0}개 · 질문 첨부 1개`);
      await expect(confirm.getByRole("button", { name: "취소" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(confirm).toHaveCount(0);
      expect(writes).toEqual([]);
      await request();
      await confirm.getByRole("button", { name: "질문 전체 삭제" }).click();
      if (width === 390) await page.getByRole("tab", { name: "답변 작성" }).click();
      await expect(page.getByText(reply.content)).toBeVisible();
      await expect(page.locator(".qna-inbox__message-actions--answer").first()).toHaveCSS("opacity", "1");
      if (width === 390) await page.getByRole("tab", { name: /질문 자료/ }).click();
      await request();
      await expect(confirm).toContainText(`답변 ${item.reply_count}개 · 질문 첨부 1개`);
      await page.screenshot({ path: info.outputPath("question-confirm.png"), animations: "disabled" });
      await confirm.getByRole("button", { name: "질문 전체 삭제" }).click();
      await expect(manage).toHaveCount(0);
      expect(writes).toEqual(width === 1366 ? ["ids:602,912", "ids:653,912"] : ["ids:", "ids:653"]);
      await page.reload();
      await page.getByRole("button", { name: "휴지통" }).click({ timeout: 45_000 });
      const bin = page.getByRole("dialog", { name: "질문과 답변 휴지통" });
      await expect(bin).toContainText(item.title);
      await expect(bin).toContainText(`답변 ${item.reply_count}개 · 첨부 1개`);
      await expect(bin).toContainText("사진 속 20번 문제");
      await expect(bin).toContainText("휴지통에서 다시 선택해 주세요.");
      expect(await bin.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath("question-trash.png"), animations: "disabled" });
      await bin.getByRole("button", { name: "질문 복구" }).click();
      await confirm.getByRole("button", { name: "질문 복구" }).click();
      await expect(bin).toHaveCount(0);
      await expect(page.locator(".qna-inbox__card")).toContainText(item.title);
      expect(restored).toBe(true);
      await page.reload();
      await page.locator(".qna-inbox__card").click({ timeout: 45_000 });
      await expect(page.getByRole("heading", { name: item.title })).toBeVisible();
      await expect(page.getByRole("link", { name: "문제 이미지 원본 열기" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }

  test("답변만 삭제한 뒤 다른 교직원이 먼저 복구한 경우 중복 요청을 막는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 880 });
    const writes: string[] = [];
    let removed = false;
    const answer = { id: 912, question: QUESTION_ID, created_at: "2026-08-23T02:00:00Z", created_by_display: "담당 선생님",
      author_role: "staff", content: "첫 단계를 다시 봅시다." };
    const child = { ...answer, id: 913, parent_reply: answer.id, content: "추가 설명입니다." };
    const other = { ...answer, id: 914, content: "두 번째 풀이입니다." };
    await page.route("**/api/v1/community/posts/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.split("/community/posts/")[1];
      const json = (body: unknown, status = 200) => route.fulfill({ headers: CORS_HEADERS, status, json: body });
      if (request.method() === "OPTIONS") return route.fallback();
      if (request.method() !== "GET") writes.push(path);
      if (path === `${QUESTION_ID}/replies/`) return json(removed ? [other] : [answer, child, other]);
      if (path === `${QUESTION_ID}/replies/912/` && request.method() === "DELETE") {
        removed = true;
        return route.fulfill({ status: 204, headers: CORS_HEADERS });
      }
      if (path === "qna-trash/") return json({ count: removed ? 1 : 0, results: removed ? [{
        id: 867, post_id: QUESTION_ID, reply_id: 912, kind: "reply", title: "프린트 진화와 자연선택 20번",
        preview: answer.content, attachment_count: 0, reply_count: 1, deleted_at: "2026-08-23T02:10:00Z",
      }] : [] });
      if (path === "qna-trash/867/restore/" && request.method() === "POST") {
        removed = false;
        return json({ detail: "이미 다른 선생님이 복구한 답변입니다." }, 409);
      }
      return route.fallback();
    });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
    const replies = page.locator(".qna-inbox__reply-list");
    await expect(replies).toContainText(answer.content, { timeout: 45_000 });
    await replies.getByRole("button", { name: "이 답변 삭제" }).first().click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("함께 삭제할 답글");
    await confirm.getByRole("button", { name: "이 답변 삭제" }).click();
    await expect(replies).not.toContainText(answer.content);
    await expect(replies).toContainText(other.content);
    await page.getByRole("button", { name: "휴지통" }).click();
    const bin = page.getByRole("dialog", { name: "질문과 답변 휴지통" });
    await expect(bin).toContainText("답글 1개");
    await bin.getByRole("button", { name: "답변 복구" }).click();
    await confirm.getByRole("button", { name: "답변 복구" }).click();
    await expect(bin.getByRole("alert")).toContainText("이미 다른 선생님이 복구한 답변입니다.");
    await expect(bin.getByRole("button", { name: "답변 복구" })).toHaveCount(0);
    await expect(bin).toContainText("복구할 질문이나 답변이 없습니다.");
    await page.keyboard.press("Escape");
    await expect(bin).toHaveCount(0);
    await expect(replies).toContainText(answer.content);
    await expect(replies).toContainText(child.content);
    expect(writes).toEqual([`${QUESTION_ID}/replies/912/`, "qna-trash/867/restore/"]);
  });

  test("부분 삭제는 재전송 없이 목록과 새로고침에 반영하고 정리 대기를 알린다", async ({ page }) => {
    let deleteRequests = 0;
    let deleted = false;
    let listRequests = 0;
    await page.route("**/api/v1/community/admin/posts/**", async (route) => {
      listRequests += 1;
      if (!deleted) return route.fallback();
      await route.fulfill({ status: 200, headers: CORS_HEADERS, contentType: "application/json",
        body: JSON.stringify({ count: 0, results: [] }) });
    });
    await page.route(url => url.pathname === `/api/v1/community/posts/${QUESTION_ID}/`, async (route) => {
      if (route.request().method() === "DELETE") {
        deleteRequests += 1;
        deleted = true;
        return route.fulfill({ status: 502, headers: CORS_HEADERS, contentType: "application/json",
          body: JSON.stringify({ code: "community_storage_cleanup_pending",
            detail: "질문은 삭제됐지만 원본 파일 정리가 지연되고 있습니다.",
            deleted: { posts: 1, attachments: 1, r2_objects: 0 },
            storage_cleanup: { pending: 1, failed: 0, cleaned: 0 } }) });
      }
      if (deleted) return route.fulfill({ status: 404, headers: CORS_HEADERS, contentType: "application/json",
        body: JSON.stringify({ detail: "Not found." }) });
      return route.fallback();
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
    const deleteButton = page.locator(".qna-inbox__thread-actions").getByRole("button", { name: "질문 관리" });
    await expect(page.getByRole("heading", { name: "프린트 진화와 자연선택 20번" })).toBeVisible();
    await expect(deleteButton).toBeVisible();
    await waitForRenderSettled(page);
    await deleteButton.click();
    await page.getByRole("menuitem", { name: "질문 전체 삭제" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "질문 전체 삭제" }).click();
    await expect(page.getByText(/질문은 삭제됐지만 원본 파일 정리가 지연/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "프린트 진화와 자연선택 20번" })).toHaveCount(0);
    await expect.poll(() => listRequests).toBeGreaterThan(1);
    await page.reload();
    await waitForRenderSettled(page);
    await expect(page.getByRole("heading", { name: "프린트 진화와 자연선택 20번" })).toHaveCount(0);
    expect(deleteRequests).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });


  test("PC에서 새 답변을 확인한 뒤 후속 답변을 남기고 응답 유실을 복구한다", async ({ page }) => {
    const existing = {
      id: 912, question: QUESTION_ID, created_at: "2026-08-23T02:00:00Z", created_by_display: "담당 선생님",
      author_role: "staff", content: "먼저 분모를 확인하세요.",
    };
    const draft = "분모를 통일해서 같은 식으로 정리해 보세요.";
    const saved = { ...existing, id: 916, content: draft };
    const writes: Array<{ content: string; idempotency_key: string; expected_reply_version: string }> = [];
    let refreshFails = true;
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/replies/`, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS_HEADERS });
      const json = (body: unknown, status = 200) => route.fulfill({ status, headers: CORS_HEADERS, json: body });
      if (request.method() === "GET") {
        if (!writes.length) return json([]);
        if (refreshFails) return json({ detail: "다시 시도해 주세요." }, 400);
        return json(writes.length === 1 ? [existing] : [existing, saved]);
      }
      writes.push(request.postDataJSON());
      if (writes.length === 1) return json({ code: "qna_replies_changed", detail: "답변 목록이 변경되었습니다." }, 409);
      if (writes.length === 2) return json({ detail: "결과를 확인할 수 없습니다." }, 503);
      return json(saved);
    });

    await page.setViewportSize({ width: 1366, height: 850 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`);
    const editor = page.locator(".qna-inbox__answer-pane .ProseMirror");
    await editor.fill(draft);
    await page.getByRole("button", { name: "답변 등록", exact: true }).click();
    const review = page.getByRole("region", { name: "최신 답변 확인" });
    const retry = review.getByRole("button", { name: "최신 답변 다시 불러오기" });
    await expect(retry).toBeVisible({ timeout: 15_000 });
    await expect(review.getByRole("button", { name: "확인 후 계속 작성" })).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(writes[0].expected_reply_version).toBe("0:0");
    expect(writes[0].idempotency_key).toMatch(/^[A-Za-z0-9_-]{16,80}$/);
    refreshFails = false;
    await retry.click();
    await expect(review).toContainText(existing.content);
    await page.screenshot({ path: test.info().outputPath("qna-reply-conflict-pc.png") });
    await review.getByRole("button", { name: "확인 후 계속 작성" }).click();
    await expect(editor).toContainText(draft);
    await page.getByRole("button", { name: "후속 답변 등록", exact: true }).click();
    await page.getByRole("button", { name: "다시 등록", exact: true }).click();
    await expect(page.locator(".qna-inbox__reply-list")).toContainText(draft);
    expect(writes).toHaveLength(3);
    expect(writes[1].content).toContain(draft);
    expect(writes[1].expected_reply_version).toBe("1:912");
    expect(writes[1].idempotency_key).not.toBe(writes[0].idempotency_key);
    expect(writes[2]).toEqual(writes[1]);
    await page.reload();
    await expect(page.locator(".qna-inbox__reply-list")).toContainText(draft);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });

  test("390px에서 사진 선택·붙여넣기와 답변 등록 재시도", async ({ page, context, browserName }) => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4aFYDRww4OQBWkBFlOSF6ngAAAABJRU5ErkJggg==";
    const endpoint = `**/api/v1/community/posts/${QUESTION_ID}/replies/with-images/`;
    let saved = false;
    let firstRequestKey: string | undefined;
    const reply = {
      id: 91,
      question: QUESTION_ID,
      content: "",
      created_at: "2026-08-23T02:00:00Z",
      author_role: "staff",
      attachments: ["선택한 풀이.png", "붙여넣은 풀이.png"].map((name, index) => ({
        id: index + 30, original_name: name, content_type: "image/png", size_bytes: Buffer.from(png, "base64").length,
        download_url: `data:image/png;base64,${png}`,
      })),
    };
    await page.route(endpoint, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS_HEADERS });
      expect(request.method()).toBe("POST");
      const body = request.postDataBuffer()!.toString("utf8");
      const requestKey = /name="idempotency_key"\r\n\r\n([^\r\n]+)/.exec(body)?.[1];
      expect(requestKey).toBeTruthy();
      expect(body.match(/name="files"/g)).toHaveLength(2);
      if (!firstRequestKey) {
        firstRequestKey = requestKey;
        return route.fulfill({ status: 503, headers: CORS_HEADERS, json: { detail: "답변 사진을 저장하지 못했습니다." } });
      }
      expect(requestKey).toBe(firstRequestKey);
      saved = true;
      return route.fulfill({ status: 201, headers: CORS_HEADERS, json: reply });
    });
    await page.route(endpoint.replace("with-images/", ""), async (route) => {
      if (!saved || route.request().method() !== "GET") return route.fallback();
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: [reply] });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "프린트 진화와 자연선택 20번" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("tab", { name: "답변 작성" }).click();
    const composer = page.locator(".qna-inbox__composer");
    const editor = composer.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await composer.getByRole("button", { name: "이미지 삽입", exact: true }).click();
    await (await chooser).setFiles({ name: "선택한 풀이.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await editor.click();
      await page.evaluate(async (source) => {
        const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
      }, png);
      await editor.press("Control+v");
    } else {
      await editor.evaluate((element, source) => {
        const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0));
        const clipboard = new DataTransfer();
        clipboard.items.add(new File([bytes], "붙여넣은 풀이.png", { type: "image/png" }));
        element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
      }, png);
    }
    const draft = composer.getByRole("list", { name: "첨부할 답변 사진" });
    await expect(draft.getByRole("img")).toHaveCount(2);
    await expect(draft.getByRole("button", { name: "선택한 풀이.png 제거" })).toBeEnabled();
    await composer.getByRole("button", { name: "답변 등록", exact: true }).click();
    await expect(composer.getByRole("alert")).toContainText("답변 사진을 저장하지 못했습니다.");
    await expect(draft.getByRole("img")).toHaveCount(2);
    await composer.getByRole("button", { name: "다시 등록", exact: true }).click();
    const photos = page.getByRole("img", { name: /^답변 사진:/ });
    await expect(photos).toHaveCount(2);
    await expect(photos.first()).toHaveJSProperty("naturalWidth", 4);
    const arrivalOverview = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/v1/lectures/attendance/arrival-overview/"
      && response.request().method() === "GET" && response.ok(),
    );
    await page.reload({ waitUntil: "load" });
    await expect(page.getByRole("heading", { name: "프린트 진화와 자연선택 20번" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("tab", { name: "답변 작성" }).click();
    await expect(photos).toHaveCount(2);
    await expect(photos.last()).toHaveJSProperty("naturalWidth", 4);
    expect(await (await arrivalOverview).finished()).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test("데스크톱에서 문제 이미지와 답변기를 함께 보고 미답변 수를 즉시 줄인다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });

    await expect(page.locator(".qna-inbox__reference-pane")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".qna-inbox__answer-pane")).toBeVisible();
    await expect(page.locator(".qna-inbox__answer-pane").getByRole("button", { name: "이미지 삽입", exact: true })).toBeVisible();
    await expect(page.getByTitle("답변 필요 질문 1건").first()).toBeVisible();
    await expect(page.getByRole("tab", { name: "QnA 1" })).toBeVisible();
    // WebKit needs the initial font/layout paint before geometry and pointer input.
    await waitForRenderSettled(page);

    const workbenchGeometry = await page.locator(".qna-inbox__workbench").evaluate((workbench) => {
      const reference = workbench.querySelector<HTMLElement>(".qna-inbox__reference-pane")?.getBoundingClientRect();
      const answer = workbench.querySelector<HTMLElement>(".qna-inbox__answer-pane")?.getBoundingClientRect();
      const composer = workbench.querySelector<HTMLElement>(".qna-inbox__composer")?.getBoundingClientRect();
      if (!reference || !answer || !composer) throw new Error("QnA 작업대 영역을 찾지 못했습니다.");
      return {
        referenceWidth: reference.width,
        answerWidth: answer.width,
        answerTop: answer.top,
        answerHeight: answer.height,
        composerTop: composer.top,
      };
    });
    expect(workbenchGeometry.answerWidth).toBeGreaterThan(workbenchGeometry.referenceWidth);
    expect(workbenchGeometry.composerTop).toBeLessThan(
      workbenchGeometry.answerTop + workbenchGeometry.answerHeight * 0.45,
    );
    const viewer = await page.locator(".qna-inbox__image-viewer").boundingBox();
    const originalButton = await page.getByRole("link", { name: "문제 이미지 원본 열기" }).boundingBox();
    expect(viewer).not.toBeNull();
    expect(originalButton).not.toBeNull();
    expect(originalButton!.x + originalButton!.width).toBeLessThanOrEqual(viewer!.x + viewer!.width + 1);

    const editor = page.locator(".qna-inbox__answer-pane .ProseMirror");
    await editor.fill("광합성량 차이는 선택압 변화로 설명할 수 있습니다.");
    await page.getByRole("button", { name: "문제 사진 크게 보며 답변하기" }).click();
    await expect(page.locator(".qna-inbox--expanded")).toBeVisible();
    const expandedGeometry = await page.locator(".qna-inbox__workbench").evaluate((workbench) => {
      const reference = workbench.querySelector<HTMLElement>(".qna-inbox__reference-pane")?.getBoundingClientRect();
      const answer = workbench.querySelector<HTMLElement>(".qna-inbox__answer-pane")?.getBoundingClientRect();
      if (!reference || !answer) throw new Error("확대된 QnA 작업 영역을 찾지 못했습니다.");
      return { referenceWidth: reference.width, referenceRight: reference.right, answerLeft: answer.left };
    });
    expect(expandedGeometry.referenceWidth).toBeGreaterThan(workbenchGeometry.referenceWidth);
    expect(expandedGeometry.referenceRight).toBeLessThanOrEqual(expandedGeometry.answerLeft + 1);
    const expandedEditorHeight = await page.locator(".qna-inbox__answer-pane .rich-editor__content").evaluate((element) => element.getBoundingClientRect().height);
    expect(expandedEditorHeight).toBeGreaterThan(400);
    await expect(editor).toContainText("광합성량 차이는 선택압 변화로 설명할 수 있습니다.");

    const problemImage = page.locator(".qna-inbox__image-stage img");
    await page.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    await expect(problemImage).toHaveCSS("transform", /matrix\(0, 1, -1, 0/);
    await page.getByRole("button", { name: "이미지 확대" }).click();
    await expect(page.locator(".qna-inbox__viewer-zoom")).toHaveText("125%");
    await expect(page.getByRole("link", { name: "문제 이미지 원본 열기" })).toHaveAttribute("href", /^data:image\/svg\+xml/);

    await page.keyboard.press("Escape");
    await expect(page.locator(".qna-inbox--expanded")).toHaveCount(0);
    await expect(editor).toContainText("광합성량 차이는 선택압 변화로 설명할 수 있습니다.");
    await expect(page.locator(".qna-inbox__viewer-zoom")).toHaveText("125%");
    await page.getByRole("button", { name: "문제 사진 크게 보며 답변하기" }).click();
    await page.getByRole("button", { name: "답변 등록" }).click();
    await expect(page.getByText("답변이 등록되었습니다.")).toBeVisible();
    await expect(page.getByTitle("답변 필요 질문 1건")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "QnA 1" })).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".qna-inbox__answer-pane")).toContainText("광합성량 차이는 선택압 변화로 설명할 수 있습니다.");

    await page.setViewportSize({ width: 1100, height: 800 });
    await page.getByRole("button", { name: "문제 사진 크게 보며 답변하기" }).click();
    await expect(page.locator(".qna-inbox__reference-pane")).toBeVisible();
    await expect(page.locator(".qna-inbox__answer-pane")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("390px 질문 사진을 보며 긴 답변을 쓰고 키보드 위에서 등록한다", async ({ page }) => {
    qnaAttachmentsByPage.set(page, ["앞면.jpg", "뒷면.jpg"].map((original_name, index) => ({
      id: 79 + index, original_name, content_type: "image/jpeg", size_bytes: 283400,
      created_at: "2026-08-23T01:21:00Z", download_url: IMAGE_DATA_URL,
    })));
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
    await page.getByRole("button", { name: "2번째 이미지 뒷면.jpg" }).click();
    await page.getByRole("button", { name: "문제 사진 크게 보며 답변하기" }).click();
    const reference = page.getByRole("region", { name: "질문 사진" });
    const stage = reference.getByRole("group", { name: "사진 보기" });
    const editor = page.locator(".qna-inbox__answer-pane .ProseMirror");
    const submit = page.getByRole("button", { name: "답변 등록", exact: true });
    await expect(reference.getByRole("img", { name: "뒷면.jpg" })).toHaveJSProperty("naturalWidth", 900);
    await editor.fill("작성 중인 답변은 보존됩니다.");
    await page.getByRole("tab", { name: /질문 자료/ }).click();
    await expect(page.locator(".qna-inbox__student-panel")).toBeVisible();
    await page.getByRole("tab", { name: "답변 작성" }).click();
    await expect(editor).toContainText("작성 중인 답변은 보존됩니다.");
    await expect(editor).toHaveCSS("font-size", "16px");
    await page.getByRole("button", { name: "서식 더보기" }).click();
    await expect(page.getByTitle("글자 색상")).toBeVisible();
    await page.getByRole("button", { name: "서식 접기" }).click();
    await expect(editor).toContainText("작성 중인 답변은 보존됩니다.");
    await expect(reference.getByRole("img", { name: "뒷면.jpg" })).toBeInViewport();
    await reference.getByRole("button", { name: "이전 사진" }).click();
    await expect(reference.getByRole("img", { name: "앞면.jpg" })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("photo-answer-390.png") });

    await editor.focus();
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperties(viewport, {
        height: { configurable: true, value: 390 },
        offsetTop: { configurable: true, value: 42 },
      });
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
    });
    await reference.getByRole("button", { name: "질문 사진 확대" }).click();
    await expect(editor).toBeFocused();
    await expect.poll(() => stage.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    await stage.evaluate((node) => { node.scrollTop = 300; });
    const answer = "그림 (가)에서 개체 수가 달라지는 원인을 먼저 확인해 보세요. ".repeat(24);
    await editor.fill(answer);
    await editor.press("End");
    await page.keyboard.insertText("마지막 줄입니다.");
    await expect(editor).toContainText("마지막 줄입니다.");
    await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(300);
    await expect.poll(() => editor.evaluate((node) => {
      const box = node.closest(".rich-editor__content")!;
      return box.clientHeight >= 38 && box.scrollHeight > box.clientHeight;
    })).toBe(true);
    for (const part of [stage, page.locator(".qna-inbox__composer-editor .rich-editor__content"), submit]) {
      await expect.poll(() => part.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const visible = window.visualViewport!;
        return box.top >= visible.offsetTop - 1 && box.bottom <= visible.offsetTop + visible.height + 1
          && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("dialog, [role=dialog]") != null;
      })).toBe(true);
    }
    await expect(reference.getByRole("img")).toBeInViewport();
    await expect.poll(() => editor.evaluate(() => {
      const caret = document.getSelection()?.getRangeAt(0).getBoundingClientRect();
      const field = document.querySelector(".qna-inbox__composer-editor .rich-editor__content")!.getBoundingClientRect();
      return !!caret && caret.top >= field.top - 1 && caret.bottom <= field.bottom + 1;
    })).toBe(true);
    await expect(submit).toBeEnabled();
    await page.screenshot({ path: test.info().outputPath("photo-answer-keyboard.png") });
    const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/replies/"));
    await submit.click();
    expect((await sent).postDataJSON().content).toContain("마지막 줄입니다.");
    await expect(page.locator(".qna-inbox__answer-pane")).toContainText("광합성량 차이는 선택압 변화로 설명할 수 있습니다.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });

  test("390px 글로만 질문한 경우에도 답변하기와 질문 복귀를 지원한다", async ({ page }) => {
    qnaAttachmentsByPage.set(page, []);
    await page.setViewportSize({ width: 390, height: 620 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`);
    await page.getByRole("button", { name: "답변하기", exact: true }).click();
    await expect(page.getByRole("region", { name: "질문 사진" })).toHaveCount(0);
    const editor = page.locator(".qna-inbox__answer-pane .ProseMirror");
    await editor.fill("문제의 조건을 떠올려 볼까요?");
    await expect(page.getByRole("button", { name: "답변 등록", exact: true })).toBeInViewport();
    await editor.press("Escape");
    await expect(page.getByRole("tab", { name: /질문 자료/ })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "답변하기", exact: true }).click();
    await expect(editor).toContainText("문제의 조건을 떠올려 볼까요?");
  });

  test("QnA 이미지와 PDF를 모두 보여주고 권한 확인 다운로드·깨진 미리보기를 복구한다", async ({ page }) => {
    const created_at = "2026-08-23T01:21:00Z";
    qnaAttachmentsByPage.set(page, [
      { id: 79, original_name: "20번-문제.jpg", size_bytes: 283400, content_type: "image/jpeg", created_at, download_url: IMAGE_DATA_URL },
      { id: 80, original_name: "수업-자료.pdf", size_bytes: 92000, content_type: "application/pdf", created_at },
      { id: 81, original_name: "복구-문제.jpg", size_bytes: 81200, content_type: "image/jpeg", created_at, download_url: `${BASE}/broken-image/81` },
    ]);
    let allowPdf = false;
    let allowPreview = false;
    let pdfRequests = 0;
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/attachments/80/download/`, async (route) => {
      pdfRequests += 1;
      expect(route.request().headers()["x-tenant-code"]).toBe("hakwonplus");
      await route.fulfill({
        status: allowPdf ? 200 : 403,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(allowPdf ? { url: `${BASE}/qna-pdf/80`, original_name: "수업-자료.pdf" } : { detail: "다운로드 권한이 없습니다." }),
      });
    });
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/attachments/81/download/`, (route) => route.fulfill({
      status: allowPreview ? 200 : 403, headers: CORS_HEADERS, contentType: "application/json",
      body: JSON.stringify(allowPreview ? { url: IMAGE_DATA_URL, original_name: "복구-문제.jpg" } : { detail: "권한이 없습니다." }),
    }));
    await page.route("**/broken-image/81", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("**/qna-pdf/80", (route) => route.fulfill({
      status: 200,
      headers: { "content-disposition": 'attachment; filename="class-material.pdf"' },
      contentType: "application/pdf",
      body: "%PDF-1.4\n%%EOF",
    }));

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
    const reference = page.getByRole("region", { name: "학생 질문 자료" });
    await expect(reference.locator(".qna-inbox__pane-caption")).toContainText("이미지 2장 · 파일 1개");
    const pdf = reference.getByRole("region", { name: "첨부파일" });
    await expect(pdf).toContainText("수업-자료.pdf");
    await pdf.getByRole("button", { name: "다운로드" }).click();
    await expect(pdf.getByRole("alert")).toContainText("다시 시도");
    allowPdf = true;
    const downloadPromise = page.waitForEvent("download");
    await pdf.getByRole("button", { name: "다운로드" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    expect(pdfRequests).toBe(2);
    await page.reload();
    await expect(page.getByRole("region", { name: "첨부파일" })).toContainText("수업-자료.pdf");

    await page.setViewportSize({ width: 390, height: 844 });
    const recovery = page.getByRole("region", { name: "미리보기 복구" });
    await expect(recovery).toContainText("복구-문제.jpg");
    await recovery.getByRole("button", { name: "다시 보기" }).click();
    await expect(recovery.getByRole("alert")).toContainText("다시 시도");
    allowPreview = true;
    await recovery.getByRole("button", { name: "다시 보기" }).click();
    await expect(recovery).toHaveCount(0);
    await expect(page.getByRole("img", { name: "복구-문제.jpg" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("qna-attachments-mobile.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test("기존 HEIC 질문은 바로 열리고 손상된 미리보기는 다시 보기로 복구한다", async ({ page }) => {
    const preview = await installHomeworkHeicPreview(page);
    const filename = "질문-기존사진.heic";
    qnaAttachmentsByPage.set(page, [
      { id: 80, original_name: filename, size_bytes: homeworkHeic.length, content_type: "application/octet-stream", created_at: "2026-08-23T01:21:00Z", download_url: preview.url },
      { id: 81, original_name: "보충자료.jpg", size_bytes: 1000, content_type: "image/jpeg", created_at: "2026-08-23T01:21:00Z", download_url: IMAGE_DATA_URL },
    ]);
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/attachments/80/download/`, (route) =>
      route.fulfill({ status: 200, headers: CORS_HEADERS, contentType: "application/json", json: { url: preview.url, original_name: filename } }));
    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`);
    const image = page.getByRole("img", { name: filename, exact: true });
    await expect(image).toHaveJSProperty("naturalWidth", 640);
    await expect(image).toBeInViewport({ ratio: 0.75 });
    await page.getByRole("button", { name: "이미지 확대", exact: true }).click();
    await expect(image).toHaveCSS("transform", "matrix(1.25, 0, 0, 1.25, 0, 0)");
    await page.screenshot({ path: test.info().outputPath("qna-heic-desktop.png") });

    await page.setViewportSize({ width: 390, height: 844 });
    preview.setBroken(true);
    await page.reload();
    const recovery = page.getByRole("region", { name: "미리보기 복구" });
    await expect(recovery).toContainText(filename);
    await expect(page.getByRole("img", { name: "보충자료.jpg" })).toBeVisible();
    preview.setBroken(false);
    await recovery.getByRole("button", { name: "다시 보기" }).click();
    await expect(image).toHaveJSProperty("naturalWidth", 640);
    await expect(recovery).toHaveCount(0);
    expect(preview.headers.every((headers) => !headers.authorization && !headers["x-tenant-code"])).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await image.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("qna-heic-mobile.png") });
  });

  test("여러 이미지의 동시 미리보기 복구는 응답 파일을 정확히 선택한다 @qna-preview-recovery", async ({ page }) => {
    qnaAttachmentsByPage.set(page, [80, 82].map((id) => ({
      id, original_name: `문제-${id}.jpg`, size_bytes: 81200, content_type: "image/jpeg", created_at: "2026-08-23T01:21:00Z",
    })));
    const release: Record<number, () => void> = {};
    const pending = Object.fromEntries([80, 82].map((id) => [id, new Promise<void>((resolve) => { release[id] = resolve; })]));
    const requests: number[] = [];
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/attachments/*/download/`, async (route) => {
      const id = Number(new URL(route.request().url()).pathname.split("/").at(-3));
      requests.push(id);
      await pending[id];
      await route.fulfill({ status: 200, headers: CORS_HEADERS, contentType: "application/json",
        body: JSON.stringify({ url: IMAGE_DATA_URL, original_name: `문제-${id}.jpg` }) });
    });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
      const first = page.locator(".qna-inbox__file-card").filter({ hasText: "문제-80.jpg" });
      const second = page.locator(".qna-inbox__file-card").filter({ hasText: "문제-82.jpg" });
      await first.getByRole("button", { name: "다시 보기" }).click();
      await second.getByRole("button", { name: "다시 보기" }).click();
      await expect.poll(() => requests.length).toBe(2);
      release[80]();
      await expect(page.getByRole("img", { name: "문제-80.jpg" })).toBeVisible();
      await expect(second.getByRole("button", { name: "불러오는 중…" })).toBeDisabled();
      release[82]();
      await expect(page.getByRole("region", { name: "미리보기 복구" })).toHaveCount(0);
      await expect(page.getByRole("img", { name: "문제-82.jpg" })).toBeVisible();
      await expect(page.getByRole("button", { name: "2번째 이미지 문제-82.jpg" })).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "1번째 이미지 문제-80.jpg" }).click();
      await expect(page.getByRole("img", { name: "문제-80.jpg" })).toBeVisible();
    } finally {
      release[80]();
      release[82]();
    }
  });

  test("여러 첨부파일의 진행·실패 상태를 독립적으로 유지한다", async ({ page }) => {
    qnaAttachmentsByPage.set(page, [80, 82].map((id) => ({
      id, original_name: `자료-${id}.txt`, size_bytes: 30, content_type: "text/plain", created_at: "2026-08-23T01:21:00Z",
    })));
    const release: Record<number, () => void> = {};
    const pending = Object.fromEntries([80, 82].map((id) => [id, new Promise<void>((resolve) => { release[id] = resolve; })]));
    const requests: number[] = [];
    await page.route(`**/api/v1/community/posts/${QUESTION_ID}/attachments/*/download/`, async (route) => {
      const id = Number(new URL(route.request().url()).pathname.split("/").at(-3));
      requests.push(id);
      await pending[id];
      await route.fulfill({ status: 403, headers: CORS_HEADERS, contentType: "application/json", body: JSON.stringify({ detail: "권한이 없습니다." }) });
    });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoAndSettle(page, `${BASE}/workspace/community/qna?id=${QUESTION_ID}`, { timeout: 60_000 });
      const first = page.locator(".qna-inbox__file-card").filter({ hasText: "자료-80.txt" });
      const second = page.locator(".qna-inbox__file-card").filter({ hasText: "자료-82.txt" });
      await first.getByRole("button", { name: "다운로드" }).click();
      await second.getByRole("button", { name: "다운로드" }).click();
      await expect.poll(() => requests.length).toBe(2);
      await expect(first.getByRole("button")).toBeDisabled();
      await expect(second.getByRole("button")).toBeDisabled();
      release[80]();
      await expect(first.getByRole("alert")).toBeVisible();
      await expect(second.getByRole("button")).toBeDisabled();
      release[82]();
      await expect(second.getByRole("alert")).toBeVisible();
      await expect(first.getByRole("alert")).toBeVisible();
      expect(requests.sort()).toEqual([80, 82]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    } finally {
      release[80]();
      release[82]();
    }
  });

  test("데스크톱 공지 이미지를 본문 data URL이 아닌 첨부파일로 저장한다", async ({ page }) => {
    const createBodies: unknown[] = [];
    let uploadRequests = 0;
    let uploadContentType = "";
    let multipartFilenameCount = 0;
    await page.route("**/api/v1/community/posts/991/attachments/", async (route) => {
      uploadRequests += 1;
      uploadContentType = route.request().headers()["content-type"] || "";
      multipartFilenameCount = (route.request().postDataBuffer()?.toString("utf8").match(/filename="29번-정답-정오\.heic"/g) || []).length;
      await route.fulfill({ status: 201, headers: CORS_HEADERS, contentType: "application/json", body: "[]" });
    });
    await page.route("**/api/v1/community/posts/", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      createBodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: 201,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ id: 991, post_type: "notice", title: "29번 정답 정오", content: "", attachments: [], mappings: [] }),
      });
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await gotoAndSettle(page, `${BASE}/workspace/community/notice`, { timeout: 60_000 });

    await page.getByRole("button", { name: "+ 추가" }).click();
    await page.getByPlaceholder("공지 제목을 입력하세요").fill("29번 정답 정오");
    await page.locator('.cms-form__body input[type="file"][accept="image/*"]').setInputFiles({
      name: "29번-정답-정오.heic",
      mimeType: "image/heic",
      buffer: homeworkHeic,
    });

    const formBody = page.locator(".qna-inbox__thread > .cms-form__body");
    const submit = page.getByRole("button", { name: "등록", exact: true });
    await expect(formBody.getByText("29번-정답-정오.heic", { exact: true })).toBeVisible();
    const draftPhoto = formBody.getByRole("img", { name: "29번-정답-정오.heic 미리보기" });
    await expect(draftPhoto).toHaveJSProperty("naturalWidth", 640);
    expect((await draftPhoto.boundingBox())?.width).toBeGreaterThan(100);
    await expect(formBody.locator(".ProseMirror img")).toHaveCount(0);
    await submit.click();

    await expect(page.getByText("공지가 등록되었습니다.")).toBeVisible();
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]).toEqual({
      post_type: "notice",
      title: "29번 정답 정오",
      content: "",
      node_ids: [],
    });
    expect(uploadRequests).toBe(1);
    expect(uploadContentType).toContain("multipart/form-data");
    expect(multipartFilenameCount).toBe(1);
  });

  test("390px에서 공지 이미지를 첨부파일로 한 번만 등록한다", async ({ page }) => {
    const noticeImageSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1600"><rect width="720" height="1600" fill="#fff"/><text x="40" y="100" font-size="48">29번 정답 정오</text></svg>';
    const createBodies: unknown[] = [];
    let uploadRequests = 0;
    let uploadContentType = "";
    let multipartFilenameCount = 0;
    const uploadKeys: string[] = [];
    let releaseCreate: (() => void) | undefined;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    await page.route("**/api/v1/community/posts/", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      createBodies.push(route.request().postDataJSON());
      await createGate;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: 991,
          post_type: "notice",
          title: "29번 정답 정오",
          content: "",
          attachments: [],
          mappings: [],
        }),
      });
    });
    await page.route("**/api/v1/community/posts/991/attachments/", async (route) => {
      uploadRequests += 1;
      uploadContentType = route.request().headers()["content-type"] || "";
      const body = route.request().postDataBuffer()?.toString("utf8") ?? "";
      multipartFilenameCount += (body.match(/filename="29번-정답-정오\.svg"/g) || []).length;
      const uploadKey = body.match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1];
      if (uploadKey) uploadKeys.push(uploadKey);
      await route.fulfill({
        status: uploadRequests === 1 ? 503 : 201,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: uploadRequests === 1 ? JSON.stringify({ detail: "첨부 응답 연결이 끊겼습니다." }) : "[]",
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/notice`, { timeout: 60_000 });

    await page.getByRole("button", { name: "+ 추가" }).click();
    await page.getByPlaceholder("공지 제목을 입력하세요").fill("29번 정답 정오");
    await page.locator('.cms-form__body input[type="file"][accept="image/*"]').setInputFiles({
      name: "29번-정답-정오.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(noticeImageSvg),
    });

    const formBody = page.locator(".qna-inbox__thread > .cms-form__body");
    const submit = page.getByRole("button", { name: "등록", exact: true });
    const draftPhoto = formBody.getByRole("img", { name: "29번-정답-정오.svg 미리보기" });
    await expect(draftPhoto).toHaveJSProperty("naturalWidth", 720);
    expect((await draftPhoto.boundingBox())?.width).toBeGreaterThan(100);
    await draftPhoto.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("notice-photo-draft-mobile.png") });
    await expect(formBody.getByText("29번-정답-정오.svg", { exact: true })).toBeVisible();
    await expect(formBody.locator(".ProseMirror img")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await submit.click();
    const pendingSubmit = page.getByRole("button", { name: "등록 중…" });
    await expect(pendingSubmit).toBeDisabled();
    // Exercise duplicate activation without force-clicking through the disabled button.
    await pendingSubmit.dispatchEvent("click");
    await expect.poll(() => createBodies).toHaveLength(1);
    expect(createBodies[0]).toEqual({
      post_type: "notice",
      title: "29번 정답 정오",
      content: "",
      node_ids: [],
    });

    releaseCreate?.();
    await expect(page.getByText("공지는 저장됐지만 첨부파일 등록에 실패했습니다.", { exact: false })).toBeVisible();
    await expect.poll(() => createBodies).toHaveLength(1);
    expect(uploadRequests).toBe(1);
    expect(uploadContentType).toContain("multipart/form-data");
    expect(multipartFilenameCount).toBe(1);
    expect(uploadKeys).toHaveLength(1);
    await expect(page.getByRole("button", { name: "첨부 다시 시도", exact: true })).toBeVisible();
    await expect(page.getByPlaceholder("공지 제목을 입력하세요")).toHaveAttribute("readonly", "");
    await expect(page.locator(".cms-attach__item-remove")).toBeDisabled();

    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect(page.getByText("공지가 등록되었습니다.")).toBeVisible();
    expect(createBodies).toHaveLength(1);
    expect(uploadRequests).toBe(2);
    expect(multipartFilenameCount).toBe(2);
    expect(uploadKeys).toHaveLength(2);
    expect(uploadKeys[1]).toBe(uploadKeys[0]);
  });

  test.describe("iPad 프로필 자료 첨부 게이트", () => {
    test.use(IPAD_PROFILE);

  for (const viewport of [
    { name: "데스크톱", width: 1366, height: 900 },
    { name: "390px", width: 390, height: 844 },
  ]) {
    test(`${viewport.name} 자료 등록에서 운영 문서 파일을 네이티브 입력으로 선택한다 @materials-file-picker`, async ({ page }) => {
      let uploadContentType = "";
      let uploadRequests = 0;
      let multipartFilenameCount = 0;
      let createRequests = 0;
      await page.route("**/api/v1/community/posts/990/attachments/", async (route) => {
        if (route.request().method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers: CORS_HEADERS });
          return;
        }
        uploadRequests += 1;
        uploadContentType = route.request().headers()["content-type"] || "";
        multipartFilenameCount = (route.request().postDataBuffer()?.toString("utf8").match(/filename="암기TEST\.pdf"/g) || []).length;
        await route.fulfill({
          status: 201,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: JSON.stringify([{ id: 77, original_name: "암기TEST.pdf", size_bytes: 35 }]),
        });
      });
      await page.route("**/api/v1/community/posts/", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        createRequests += 1;
        await route.fulfill({
          status: 201,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: JSON.stringify({
            id: 990,
            post_type: "materials",
            title: "암기TEST",
            content: "",
            created_at: "2026-08-25T12:00:00Z",
            attachments: [],
            mappings: [],
          }),
        });
      });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await gotoAndSettle(page, `${BASE}/workspace/community/materials`, { timeout: 60_000 });

      await page.getByRole("button", { name: "+ 자료 등록" }).click();
      await page.getByPlaceholder("자료 제목을 입력하세요").fill("암기TEST");
      const fileInput = page.getByLabel("첨부할 파일 선택");
      await expect(fileInput).toBeAttached();
      const fileInputId = await fileInput.getAttribute("id");
      expect(fileInputId).toBeTruthy();
      const picker = page.locator(`label[for="${fileInputId}"]`);
      await expect(picker).toBeVisible();
      const chooserPromise = page.waitForEvent("filechooser");
      await picker.click();
      const chooser = await chooserPromise;
      expect(chooser.isMultiple()).toBe(true);
      await chooser.setFiles({
        name: "암기TEST.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("material room attachment regression"),
      });

      await expect(page.getByText("암기TEST.pdf", { exact: true })).toBeVisible();
      await expect(page.getByText("사진은 저장 후에도 본문 아래에 표시됩니다. 이미지 5MB · 파일 50MB · 최대 10개", { exact: true })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await page.getByRole("button", { name: "등록", exact: true }).click();
      await expect.poll(() => uploadContentType).toContain("multipart/form-data");
      await expect.poll(() => uploadRequests).toBe(1);
      expect(multipartFilenameCount).toBe(1);
      expect(createRequests).toBe(1);
      await expect(page.getByText("자료가 등록되었습니다.")).toBeVisible();
    });
  }

  test("390px 자료 첨부 선택 취소와 업로드 실패 뒤에도 작성 내용을 보존한다 @materials-file-picker", async ({ page }) => {
    let uploadRequests = 0;
    await page.route("**/api/v1/community/posts/992/attachments/", async (route) => {
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }
      uploadRequests += 1;
      await route.fulfill({
        status: 503,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ detail: "첨부 저장 실패" }),
      });
    });
    await page.route("**/api/v1/community/posts/", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 201,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({
          id: 992,
          post_type: "materials",
          title: "선택 보존 자료",
          content: "",
          created_at: "2026-08-29T12:49:00Z",
          attachments: [],
          mappings: [],
        }),
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/community/materials`, { timeout: 60_000 });

    await page.getByRole("button", { name: "+ 자료 등록" }).click();
    const title = page.getByPlaceholder("자료 제목을 입력하세요");
    await title.fill("선택 보존 자료");
    const fileInput = page.getByLabel("첨부할 파일 선택");
    const fileInputId = await fileInput.getAttribute("id");
    expect(fileInputId).toBeTruthy();
    const picker = page.locator(`label[for="${fileInputId}"]`);

    let chooserPromise = page.waitForEvent("filechooser");
    await picker.click();
    let chooser = await chooserPromise;
    await chooser.setFiles({
      name: "보존자료.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("preserve material after cancel and upload failure"),
    });
    await expect(page.getByText("보존자료.pdf", { exact: true })).toBeVisible();

    chooserPromise = page.waitForEvent("filechooser");
    await picker.click();
    chooser = await chooserPromise;
    await chooser.setFiles([]);
    await expect(page.getByText("보존자료.pdf", { exact: true })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect.poll(() => uploadRequests).toBe(1);
    await expect(page.getByRole("alert")).toContainText("첨부 저장 실패");
    await expect(title).toHaveValue("선택 보존 자료");
    await expect(page.getByText("보존자료.pdf", { exact: true })).toBeVisible();
    expect(uploadRequests).toBe(1);
  });
  });
});
