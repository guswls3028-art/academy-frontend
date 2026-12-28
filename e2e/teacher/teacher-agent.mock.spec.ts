import { expect, test } from "../fixtures/strictTest";
import type { Page, Route } from "@playwright/test";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const entry = BASE + "/workspace/mobile/agent";
const job = "/tools/teacher-drafts/jobs/";
const jobs = "/teacher-app/assistant/notices/";
const today = "2026-12-30";
test.skip(!/^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE), "local route mock only");
test.use({ serviceWorkers: "block" });

const assist = (page: Page) => page.getByRole("region", { name: "AI 업무 도우미" });
const act = (page: Page, name: string | RegExp) => assist(page).getByRole("button", { name });
type Handler = (path: string, route: Route, params: URLSearchParams) => Promise<void> | undefined;
async function open(page: Page, width: number, handler: Handler) {
  await page.setViewportSize({ width, height: 844 });
  await installTenantOneInitScript(page);
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = "e30." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".sig";
  await page.addInitScript(jwt => { localStorage.setItem("access", jwt); localStorage.setItem("refresh", jwt); }, token);
  await page.route("**/api/v1/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "테스트 학원", feature_flags: {}, is_active: true });
    if (path === "/core/me/") return json({ id: 7, username: "teacher", name: "담당교사", is_staff: true, tenantRole: "teacher", must_change_password: false });
    if (path === "/lectures/lectures/") return json([
      { id: 21, title: "수학 심화", is_active: true, is_system: false },
      { id: 22, title: "영어 기초", is_active: true, is_system: false },
      { id: 23, title: "시스템 전용", is_active: true, is_system: true },
      { id: 24, title: "전체공개영상", is_active: true, is_system: false },
    ]);
    if (path === "/lectures/sessions/" && url.searchParams.get("lecture") === "21") {
      return json([{ id: 31, lecture: 21, order: 1, regular_order: 1, title: "미분", date: today }]);
    }
    const result = handler(path, route, url.searchParams);
    if (result) return result;
    if (path === "/submissions/submissions/omr/batches/") return json([]);
    return json({ count: 0, results: [] });
  });
  await page.goto(entry, { waitUntil: "domcontentloaded" });
  await expect(assist(page)).toBeVisible();
}

async function noOverflow(page: Page) {
  await expect.poll(() => assist(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1
    && el.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
}

async function captureAssistant(page: Page, state: string) {
  await test.info().attach("agent-" + state + "-" + page.viewportSize()!.width, {
    body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
  });
}

async function target(page: Page, whole = false) {
  await expect(act(page, /수학 심화/)).toBeVisible();
  await expect(act(page, /시스템 전용|전체공개영상/)).toHaveCount(0);
  const course = assist(page).getByLabel("강의 이름으로 찾기");
  await course.fill(whole ? "수학" : "수학 심화 1차시");
  await course.press("Enter");
  await act(page, whole ? "이 강의 전체" : /미분/).click();
}

for (const width of [390, 1366]) {
  test("AI 업무 도우미 · 공지 대상과 본문 확인, 응답 유실 후 중복 방지 및 수정 · " + width, async ({ page }) => {
    const whole = width === 1366;
    let previews = 0;
    const tokens: string[] = [];
    const requests: string[] = [];
    const post = {
      id: 91, title: "준비물", content: "공책과 필기구", post_type: "notice", author_role: "staff",
      created_at: "2026-12-28T08:00:00Z", author_name: "담당교사", attachments: [],
    };
    await open(page, width, (path, route) => {
      const json = (body: unknown) => route.fulfill({ json: body });
      const request = route.request();
      if (path === job) {
        requests.push(request.postData() || "");
        return json({ job_id: "test-1" });
      }
      if (path === job + "test-1/") return json({ job_id: "test-1", status: "DONE", result: {
        task: "assistant", text: "공지를 준비합니다.", intent: "notice", review_status: "teacher_review_required",
        title: "준비물", content: "공책",
      } });
      if (path === jobs + "preview/") {
        const data = request.postDataJSON();
        expect(data).toMatchObject({ lecture_id: 21, session_id: whole ? null : 31 });
        return json({ ...data, token: "token-" + ++previews, lecture_title: "수학 심화", session_title: whole ? null : "미분" });
      }
      if (path === jobs + "confirm/") {
        tokens.push(request.postDataJSON().token);
        if (tokens.length === 1) return route.fulfill({ status: 503, json: {} });
        return json({ post_id: 91, replayed: true });
      }
      if (path === "/community/posts/") return json({ count: 1, results: [post] });
      if (path === "/community/posts/91/") {
        if (request.method() === "PATCH") Object.assign(post, request.postDataJSON());
        return json(post);
      }
    });
    await noOverflow(page);
    await captureAssistant(page, "entry");
    await assist(page).getByLabel("업무 요청").fill("강의 공지 올려줘");
    await expect(act(page, "보내기")).toBeDisabled();
    await assist(page).getByRole("checkbox", { name: /외부 AI/ }).check();
    await act(page, "보내기").click();
    await target(page, whole);
    await expect(assist(page).getByLabel("공지 내용")).toHaveValue("공책");
    await act(page, "공지 미리보기").click();
    await expect(assist(page).getByText(/강의 수강생 전체/)).toBeVisible();
    await expect(assist(page).getByText(whole ? "강의 전체" : "차시 · 미분", { exact: true })).toBeVisible();
    await expect(assist(page).getByText("공개 대상", { exact: true })).toBeVisible();
    await act(page, "수정").click();
    await assist(page).getByLabel("공지 내용").fill(post.content);
    await act(page, "공지 미리보기").click();
    await expect(assist(page).getByText("공책과 필기구")).toBeVisible();
    await noOverflow(page);
    await captureAssistant(page, "preview");
    expect(tokens).toHaveLength(0);
    await act(page, "확인하고 게시").click();
    await act(page, "같은 요청 다시 확인").click();
    await assist(page).getByRole("link", { name: "게시된 공지 확인·수정·삭제" }).click();
    expect(tokens).toEqual(["token-2", "token-2"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain("assistant");
    await page.getByRole("button", { name: "게시글 작업 메뉴" }).click();
    await expect(page.getByRole("button", { name: "삭제", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "편집", exact: true }).click();
    await page.getByLabel("게시글 제목").fill("준비물 변경");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByRole("heading", { name: "준비물 변경" })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "준비물 변경" })).toBeVisible();
  });
}

test("예약일은 연락처와 구분하고 명단 일부만 가져오면 0건으로 표시하지 않는다", async ({ page }) => {
  let truncated = true;
  let calls = 0;
  await open(page, 390, (path, route, params) => {
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === job) { calls++; return json({ job_id: "roster" }); }
    if (path === job + "roster/") return json({ job_id: "roster", status: "DONE", result: {
      task: "assistant", intent: "clinic_roster", text: "명단", date: today, review_status: "teacher_review_required",
    } });
    if (path === "/clinic/participants/" && params.has("session_date")) {
      expect(params.get("status")).toBe("booked");
      if (params.get("session_date") !== today) return json([]);
      const first = params.get("page") === "1";
      return json({ count: 2, next: first && !truncated ? "page2" : null, results: [{
        id: first ? 1 : 2, session_date: today, student_name: first ? "한나래" : "문가온",
        session_start_time: "12:00:00", booking_start_time: first ? "14:00:00" : "13:30:00", status: "booked",
        lecture_title: "수학 심화 정규 수업과 방학 연계 수업", session_location: "제1강의실",
      }] });
    }
  });
  const input = assist(page).getByLabel("업무 요청");
  await input.fill("010-1234-5678");
  await expect(assist(page).getByText(/연락처나 개인 정보/)).toBeVisible();
  await input.fill(today + " 클리닉 명단 보여줘");
  await assist(page).getByRole("checkbox").check();
  await act(page, "보내기").click();
  await expect(assist(page).getByRole("alert")).toContainText("모두 확인하지 못했습니다");
  await expect(assist(page).getByRole("table")).toHaveCount(0);
  truncated = false;
  await act(page, "다시 조회").click();
  const table = assist(page).getByRole("table", { name: "클리닉 예약 명단" });
  await expect(table.getByRole("row").nth(1)).toContainText("문가온");
  await expect(table.getByRole("row").nth(2)).toContainText("한나래");
  await noOverflow(page);
  await captureAssistant(page, "roster");
  await assist(page).getByLabel("클리닉 날짜").fill("2027-01-06");
  await expect(assist(page).getByText("이날 확정된 예약이 없습니다.")).toBeVisible();
  expect(calls).toBe(1);
});

test("첨부 파일과 YouTube, 공개 영상 링크는 외부 AI 전송 없이 차시에만 등록한다", async ({ page }) => {
  const initialized: Record<string, unknown>[] = [];
  const finished: string[] = [];
  const direct: Record<string, string>[] = [];
  const youtube: Record<string, unknown>[] = [];
  let plans = 0;
  const mp4 = Buffer.from([0,0,0,20,102,116,121,112,105,115,111,109,0,0,0,0,105,115,111,109]);
  await page.route("https://media.example.org/**", async route => {
    direct.push(await route.request().allHeaders());
    const video = route.request().url().includes("valid.mp4");
    await route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" },
      contentType: video ? "video/mp4" : "text/html", body: video ? mp4 : "login" });
  });
  await page.route("**/test-upload/**", route => route.fulfill({ status: 200, body: "" }));
  await open(page, 390, (path, route) => {
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === job) { plans++; return json({}); }
    if (path === "/media/videos/youtube/") { youtube.push(route.request().postDataJSON()); return json({ video: { id: 41 } }); }
    const progress = path.match(/^\/media\/videos\/(42|43|44)\/progress\/$/);
    if (progress) {
      const id = Number(progress[1]);
      const ready = finished.includes("/media/videos/" + id + "/upload/complete/");
      return json({ id, status: ready ? "READY" : "PROCESSING", encoding_progress: ready ? 100 : 50 });
    }
    if (path === "/media/videos/upload/init/") {
      initialized.push(route.request().postDataJSON());
      const id = 41 + initialized.length;
      return json({ video: { id }, upload_url: BASE + "/test-upload/" + id, content_type: "video/mp4" });
    }
    if (/^\/media\/videos\/\d+\/upload\/complete\/$/.test(path)) { finished.push(path); return json({ ok: true }); }
  });
  await assist(page).getByLabel("업무 요청").fill("https://youtu.be/abcdefghijk https://media.example.org/valid.mp4?signature=private 올려줘");
  await act(page, "계속").click();
  await target(page);
  expect(direct).toHaveLength(0);
  await act(page, "직접 가져오기").click();
  await assist(page).getByLabel("영상 제목 1").fill("풀이");
  await assist(page).getByLabel("영상 제목 2").fill("예습");
  const link = assist(page).getByLabel("영상 링크");
  await link.fill("https://127.0.0.1/private.mp4");
  await act(page, "링크 추가").click();
  await expect(assist(page).getByText(/공개 HTTPS 영상 링크를 확인/)).toBeVisible();
  await link.fill("https://media.example.org/login");
  await act(page, "직접 가져오기").click();
  await expect(assist(page).getByText(/링크를 읽지 못했습니다/)).toBeVisible();
  await act(page, "이 링크 제외").click();
  await assist(page).getByLabel("영상 파일", { exact: true }).setInputFiles(
    ["강의1", "강의2"].map(name => ({ name: name + ".mp4", mimeType: "video/mp4", buffer: mp4 })));
  await noOverflow(page);
  await act(page, "영상 4개 등록").click();
  await expect(assist(page).getByText("영상 4개 중 4개 접수")).toBeVisible();
  const workbox = page.getByRole("region", { name: "작업박스" });
  const done = workbox.getByRole("button", { name: "3건 완료" });
  await expect(done).toBeVisible({ timeout: 20_000 });
  await expect(done).toHaveAttribute("aria-expanded", "false");
  await expect(assist(page).getByText("전송 완료 · 처리 상태 확인", { exact: true })).toHaveCount(3);
  for (const id of [41, 42, 43, 44]) {
    await expect(assist(page).locator('a[href="/workspace/mobile/videos/' + id + '"]')).toBeVisible();
  }
  await captureAssistant(page, "video");
  await done.click();
  await expect(workbox.locator(".async-status-bar__status-badge")).toHaveText(["완료", "완료", "완료"]);
  await expect(workbox.getByRole("alert")).toHaveCount(0);
  await workbox.getByRole("button", { name: "접기" }).click();
  expect(initialized.map(row => row.session)).toEqual([31, 31, 31]);
  expect(JSON.stringify(initialized)).not.toContain("signature");
  expect(youtube).toMatchObject([{ session: 31, title: "풀이", url: "https://youtu.be/abcdefghijk" }]);
  expect(finished).toHaveLength(3);
  expect(direct).toHaveLength(2);
  for (const headers of direct) {
    for (const key of ["cookie", "referer", "authorization", "x-tenant-code"]) expect(headers[key]).toBeUndefined();
  }
  expect(plans).toBe(0);
});

test("OMR을 운영 시험에 연결하고 파일 선택 뒤 시험 변경을 막는다", async ({ page }) => {
  const exam = { id: 55, title: "수학 모의시험", exam_type: "REGULAR", session_ids: [31] };
  await open(page, 1100, (path, route) => {
    if (path === "/exams/") return route.fulfill({ json: [exam] });
    if (path === "/exams/55/") return route.fulfill({ json: exam });
  });
  await act(page, "OMR 등록하고 채점해 줘").click();
  await act(page, /수학 모의시험/).click();
  const box = assist(page).locator(".admin-omr-upload__zone");
  const scan = await page.evaluate(() => {
    const sheet = document.createElement("canvas");
    sheet.width = 96;
    sheet.height = 128;
    const ctx = sheet.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 96, 128);
    ctx.fillStyle = "black";
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 5; col++) {
        ctx.beginPath();
        ctx.arc(16 + col * 16, 20 + row * 16, 4, 0, 2 * Math.PI);
        if (col === row % 5) ctx.fill(); else ctx.stroke();
      }
    }
    return sheet.toDataURL().split(",")[1];
  });
  await box.locator("input[type=file]").setInputFiles({ name: "수학.png", mimeType: "image/png", buffer: Buffer.from(scan, "base64") });
  await expect(act(page, "올리고 채점하기")).toBeEnabled();
  await expect(act(page, "새 대화")).toBeDisabled();
  await expect(assist(page).getByRole("alert")).toHaveCount(0);
  await expect(assist(page).getByRole("link", { name: "시험별 채점 결과·검토 열기" })).toHaveAttribute("href", "/workspace/mobile/exams/55/omr");
  await noOverflow(page);
  await captureAssistant(page, "omr");
});

test("기존 공지 삭제 요청은 새 공지 작성이나 삭제를 실행하지 않고 관리로 이어진다", async ({ page }) => {
  const mutations: string[] = [];
  await open(page, 390, (path, route) => {
    if (path === job) return route.fulfill({ json: { job_id: "manage" } });
    if (path === job + "manage/") return route.fulfill({ json: { job_id: "manage", status: "DONE", result: {
      task: "assistant", intent: "manage", destination: "notices", text: "공지 관리", review_status: "teacher_review_required",
    } } });
    if (route.request().method() !== "GET" && /community\/posts|assistant\/notices/.test(path)) mutations.push(path);
  });
  await assist(page).getByLabel("업무 요청").fill("지난 공지 삭제해줘");
  await assist(page).getByRole("checkbox").check();
  await act(page, "보내기").click();
  await assist(page).getByRole("link", { name: "기존 공지 관리 열기" }).click();
  await expect(page).toHaveURL(BASE + "/workspace/mobile/comms?tab=notices");
  expect(mutations).toEqual([]);
});

test("다른 탭에서 로그인 계정이 바뀌면 기존 공지를 확정할 수 없다", async ({ page }) => {
  let confirmed = 0;
  await open(page, 390, (path, route) => {
    if (path === jobs + "preview/") return route.fulfill({ json: {
      ...route.request().postDataJSON(), token: "account-one", lecture_title: "수학 심화", session_title: "미분",
    } });
    if (path === jobs + "confirm/") confirmed++;
  });
  await act(page, "강의 공지 올려줘").click();
  await target(page);
  await assist(page).getByLabel("공지 제목").fill("수업");
  await assist(page).getByLabel("공지 내용").fill("공책 준비");
  await act(page, "공지 미리보기").click();
  await expect(act(page, "확인하고 게시")).toBeVisible();
  await page.evaluate(() => {
    const key = "academy:auth-active-generation:v1";
    const oldValue = localStorage.getItem(key);
    localStorage.setItem(key, "qa-other-teacher");
    window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: "qa-other-teacher" }));
  });
  await expect(act(page, "확인하고 게시")).toHaveCount(0);
  expect(confirmed).toBe(0);
});
