import { verifyStudentPushSchedule } from "../helpers/studentPushScheduleMock";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import type { TestInfo } from "@playwright/test";
import { expect, test, type Page } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";
import type { Survey, SurveyResponse, SurveyResponseInput } from "../../src/shared/api/surveys";
import type { StudentReportedScoreSubmission } from "../../src/shared/api/contracts/storage";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const evidence = Buffer.from("%PDF-1.4\nsurvey evidence\n%%EOF");
const now = "2026-11-05T10:00:00Z";
const reportedScore = { id: 701, student_id: 11, source: "school_exam", academic_year: 2026, semester: 2, exam_round: "second", subject: "수학", score: 93, max_score: 100, status: "pending", label: "2026년 2학기 기말", review_note: "", evidence_file_id: 801 } as StudentReportedScoreSubmission;

async function installApi(page: Page, authenticated = true) {
  const token = `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, tenant_code: "hakwonplus", user_id: 12 })).toString("base64url")}.sig`;
  await page.addInitScript((access) => {
    if (access) { localStorage.setItem("access", access); localStorage.setItem("refresh", `${access}-refresh`); }
    localStorage.setItem("tenant_code", "hakwonplus"); sessionStorage.setItem("tenantCode", "hakwonplus");
  }, authenticated ? token : "");
  const state = {
    holdCreate: null as Promise<void> | null,
    holdUpload: null as Promise<void> | null,
    role: "admin" as "admin" | "student" | "parent", failNextSave: false, studentHeaders: [] as string[], createdKeys: [] as string[],
    response: null as SurveyResponse | null, scoreUploaded: false, uploads: [] as string[], failDownloadOnce: true,
    survey: { id: 91, title: "보강 시간 조사", description: "가능한 시간을 선택하고 시험 범위를 첨부해 주세요.", kind: "general", status: "draft", questions: [], audience: { mode: "all", student_ids: [] }, score_defaults: {}, allow_attachments: true, opens_at: null, closes_at: null, response_limit: null, version: 1, published_at: null, created_at: now, updated_at: now, target_count: 2, response_count: 0, can_respond: true, answered: false, response_unavailable_reason: "" } as Survey,
  };
  const file = { id: "801", displayName: "시험범위.pdf", name: "시험범위.pdf", r2Key: "tenants/1/student/S0011/801.pdf", sizeBytes: evidence.length, contentType: "application/pdf", description: "설문 첨부", folderId: null, createdAt: now };
  await page.route(`${BASE}/qa-survey-evidence.pdf`, (route) => {
    if (state.failDownloadOnce) { state.failDownloadOnce = false; return route.fulfill({ status: 503 }); }
    return route.fulfill({ body: evidence, contentType: "application/pdf" });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/token/") return json({ access: token, refresh: `${token}-refresh` });
    if (path === "/core/me/" && !request.headers().authorization) return json({ detail: "로그인이 필요합니다." }, 401);
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "학원플러스", isPlatformAdmin: true, is_active: true, feature_flags: {}, ui_config: {} });
    if (path === "/core/me/") return json({ id: state.role === "admin" ? 12 : 11, username: state.role, name: "설문 검증", is_staff: state.role === "admin", is_superuser: state.role === "admin", tenantRole: state.role, must_change_password: false, linkedStudents: state.role === "parent" ? [{ id: 11, name: "김학생" }] : [] });
    if (path === "/student/me/") return json({ id: 11, name: "김학생", ps_number: "S0011", grade: 2, school_type: "HIGH", high_school: "검증고", isParentReadOnly: state.role === "parent" });
    if (path === "/storage/inventory/upload/") {
      state.uploads.push(request.postData() || "");
      if (state.holdUpload) await state.holdUpload;
      state.scoreUploaded = state.survey.kind === "school_score";
      return json(state.scoreUploaded ? { ...file, scoreSubmissions: [reportedScore] } : file);
    }
    if (path === "/storage/inventory/presign/") return json({ url: `${BASE}/qa-survey-evidence.pdf` });
    if (path === "/storage/inventory/") return json({ files: state.scoreUploaded ? [{ ...file, scoreSubmissions: [reportedScore] }] : [], folders: [] });
    if (path === "/surveys/" && request.method() === "POST") {
      const data = request.postDataJSON(); state.createdKeys.push(data.creation_key);
      if (state.holdCreate) {
        await state.holdCreate;
        state.holdCreate = null;
        return json({ detail: "설문을 저장하지 못했습니다. 다시 시도해 주세요." }, 503);
      }
      Object.assign(state.survey, data); return json(state.survey, 201);
    }
    if (path === "/surveys/91/publish/") { Object.assign(state.survey, { status: "open", published_at: now, version: state.survey.version + 1 }); return json(state.survey); }
    if (path === "/surveys/91/close/") { Object.assign(state.survey, { status: "closed", can_respond: false, response_unavailable_reason: "응답이 마감되었습니다.", version: state.survey.version + 1 }); return json(state.survey); }
    if (path === "/surveys/91/") return json(state.survey);
    if (path === "/surveys/student/91/") return json({ survey: state.survey, response: state.response });
    if (path === "/surveys/student/91/response/") {
      state.studentHeaders.push(request.headers()["x-student-id"] || "");
      if (state.failNextSave) { state.failNextSave = false; return json({ detail: "연결이 잠시 끊겼습니다. 다시 제출해 주세요." }, 503); }
      const data = request.postDataJSON() as SurveyResponseInput;
      state.response = { id: 501, survey_id: 91, survey_title: state.survey.title, kind: state.survey.kind, questions: state.survey.questions, student_id: 11, student_name: "김학생", student_ps: "S0011", answers: data.answers, version: (state.response?.version || 0) + 1, created_at: now, updated_at: now, attachments: data.attachment_ids.length ? [{ id: 801, name: file.name, size_bytes: evidence.length, content_type: file.contentType, r2_key: file.r2Key }] : [], score_submissions: [] };
      state.response.score_submissions = data.score_submission_ids.length ? [reportedScore] : [];
      state.survey.response_count = 1; state.survey.answered = true;
      return json(state.response);
    }
    if (path === "/surveys/91/responses/") {
      const status = url.searchParams.get("response_status");
      const rows = [
        { student_id: 11, student_name: "김학생", answered: Boolean(state.response), response: state.response },
        { student_id: 12, student_name: "이학생", answered: false, response: null },
      ].filter(row => status === "answered" ? row.answered : status === "unanswered" ? !row.answered : true);
      const filtered = rows.filter(row => row.student_name.includes(url.searchParams.get("search") ?? ""));
      return json({ count: filtered.length, survey: state.survey, results: filtered });
    }
    if (path === "/surveys/91/statistics/") return json({ response_count: state.survey.response_count, target_count: 2,
      questions: [{ id: "time", label: "가능한 시간", options: ["토요일", "일요일"].map(label => ({
        label, count: Object.values(state.response?.answers ?? {}).includes(label) ? 1 : 0,
      })) }] });
    if (path === "/surveys/91/export/") return route.fulfill({ body: "\ufeff학생,응답 상태\r\n김학생,응답 완료\r\n", contentType: "text/csv" });
    if (path === "/surveys/" && !state.survey.title.includes(url.searchParams.get("search") ?? "")) return json({ count: 0, results: [] });
    if (path === "/surveys/" || path === "/surveys/student/") return json({ count: 1, results: [state.survey] });
    return json({ count: 0, results: [] });
  });
  return state;
}

function savedAnswer(survey: Survey, answer: string, version: number): SurveyResponse {
  return {
    id: 501, survey_id: survey.id, survey_title: survey.title, kind: survey.kind, questions: survey.questions,
    student_id: 11, student_name: "김학생", student_ps: "S0011", answers: { time: answer }, version,
    created_at: now, updated_at: now, attachments: [], score_submissions: [],
  };
}

async function checkSurveyDraftHelp(page: Page, testInfo: TestInfo, expectedTitle: string) {
  const url = page.url();
  const editor = page.getByRole("dialog", { name: "설문 만들기", exact: true });
  const trigger = editor.getByRole("button", { name: "설문 만들기 도움말", exact: true });
  await expect(trigger).toHaveAttribute("type", "button");
  await trigger.click();
  const guide = page.getByRole("dialog", { name: "설문 만들기 안내", exact: true });
  const article = guide.getByRole("article");
  await expect(guide).toHaveJSProperty("open", true);
  await expect(article.getByRole("heading", { name: "설문 만들기와 응답 내려받기", exact: true })).toBeVisible();
  await expect(article.getByText("막혔을 때", { exact: true })).toBeVisible();
  await expect(article.locator("details > summary").first()).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect.poll(() => guide.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return bounds.left >= -1 && bounds.right <= window.innerWidth + 1
      && el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;
  })).toBe(true);
  await testInfo.attach(`survey-create-help-${page.viewportSize()?.width}`, {
    body: await page.screenshot(), contentType: "image/png",
  });
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole("alertdialog", { name: "설문 작성을 그만둘까요?" })).toHaveCount(0);
  await expect(editor.getByLabel("설문 제목", { exact: true })).toHaveValue(expectedTitle);
  await expect(page).toHaveURL(url);
}

test.describe("설문 작성·응답·취합", () => {
  test.skip(!/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(BASE), "Local route-mock contract only");
  test.use({ serviceWorkers: "block" });
  for (const role of ["admin", "student"] as const) {
    test(`설문 가이드에서 ${role} 업무를 열고 검색 결과로 돌아온다`, async ({ page }) => {
      const state = await installApi(page);
      state.role = role;
      state.survey.status = "open";
      const admin = role === "admin";
      await page.setViewportSize({ width: admin ? 1366 : 390, height: 900 });
      await gotoAndSettle(page, BASE + (admin ? "/workspace/guide" : "/student/guide"));
      const search = page.getByRole("searchbox", { name: "어떤 작업이 필요한가요?" });
      const query = admin ? "설문·성적취합 미응답" : "응답제출 초안";
      await search.fill(query);
      const results = page.getByRole("navigation", { name: "주요 기능 이용 순서" });
      await expect(results.getByRole("button")).toHaveCount(1);
      await results.getByRole("button").press("Enter");
      const article = page.getByRole("article");
      const action = article.getByRole("link", { name: /화면 열기/ });
      const target = admin ? "/workspace/students/surveys" : "/student/surveys";
      await expect(action).toHaveAttribute("href", target);
      await expect(article).toContainText(admin ? "응답 시작" : "응답 제출");
      await action.click();
      await expect(page).toHaveURL(BASE + target);
      if (admin) await expect(page.getByRole("button", { name: "설문 만들기", exact: true })).toBeVisible();
      else await expect(page.getByRole("link", { name: /보강 시간 조사.*답하기/ })).toBeVisible();
      await page.goBack();
      await expect(action).toBeVisible();
      await page.reload();
      await expect(search).toHaveValue(query);
      await expect(action).toHaveAttribute("href", target);
      expect(state.createdKeys).toHaveLength(0);
      expect(state.response).toBeNull();
    });
  }

  test("다른 기기가 제출하거나 수정하면 응답 목록과 전체 집계가 함께 갱신된다", async ({ page }) => {
    const state = await installApi(page);
    Object.assign(state.survey, {
      status: "open", published_at: now, response_limit: 1,
      questions: [{ id: "time", label: "가능한 시간", type: "single_choice", required: true, options: ["토요일", "일요일"] }],
    });
    await gotoAndSettle(page, `${BASE}/workspace/students/surveys/91`);
    const rate = page.getByRole("progressbar", { name: "보강 시간 조사 응답률" });
    const saturday = page.getByRole("progressbar", { name: "토요일" });
    await page.getByRole("button", { name: "선택형 통계 보기" }).click();
    await expect(saturday).toHaveAttribute("value", "0");
    await expect(rate).toHaveAttribute("value", "0");
    await expect(page.getByText("잔여 1명")).toBeVisible();
    state.survey.response_count = 1;
    state.response = savedAnswer(state.survey, "토요일", 1);
    await page.getByRole("button", { name: "응답 완료", exact: true }).click();
    await page.getByText("응답 보기", { exact: true }).click();
    await expect(page.getByText("이학생", { exact: true })).toHaveCount(0);
    await expect(page.locator("dd").filter({ hasText: "토요일" })).toBeVisible();
    await expect(rate).toHaveAttribute("value", "1");
    await expect(rate).toHaveAttribute("max", "2");
    await expect(page.getByText("정원 마감", { exact: true })).toBeVisible();
    await expect(saturday).toHaveAttribute("value", "1");
    state.response = savedAnswer(state.survey, "일요일", 2);
    await page.getByRole("button", { name: "응답 새로고침" }).click();
    await expect(page.locator("dd").filter({ hasText: "일요일" })).toBeVisible();
    await expect(saturday).toHaveAttribute("value", "0");
    await expect(page.getByRole("progressbar", { name: "일요일" })).toHaveAttribute("value", "1");
  });

  test("학생이 설문에 다시 들어오면 변경 응답과 마감을 반영하고 작성 중인 답변은 유지한다", async ({ page }) => {
    const state = await installApi(page);
    state.role = "student";
    Object.assign(state.survey, {
      status: "open", published_at: now, response_count: 1, answered: true,
      questions: [{ id: "time", label: "가능한 시간", type: "text", required: true, options: [] }],
    });
    state.response = savedAnswer(state.survey, "토요일", 1);
    await gotoAndSettle(page, `${BASE}/student/surveys/91`);
    await expect(page.getByText("토요일", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "설문 목록", exact: true }).click();
    state.response = savedAnswer(state.survey, "일요일", 2);
    Object.assign(state.survey, { status: "closed", can_respond: false, response_unavailable_reason: "응답이 마감되었습니다." });
    await page.getByRole("link", { name: /보강 시간 조사/ }).click();
    await expect(page.getByText("일요일", { exact: true })).toBeVisible();
    await expect(page.getByText(/응답이 마감되었습니다/)).toBeVisible();
    await expect(page.getByRole("button", { name: "응답 수정" })).toHaveCount(0);
    Object.assign(state.survey, { status: "open", can_respond: true, response_unavailable_reason: "" });
    await page.getByRole("button", { name: "상태 다시 확인" }).click();
    await page.getByRole("button", { name: "응답 수정" }).click();
    const answer = page.getByRole("textbox", { name: "가능한 시간" });
    await expect(answer).toHaveValue("일요일");
    await answer.fill("작성 중인 답변");
    state.response = savedAnswer(state.survey, "월요일", 3);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByText(/다른 기기에서 응답을 저장했어요/)).toBeVisible();
    await expect(answer).toHaveValue("작성 중인 답변");
    await expect(page.getByRole("button", { name: "수정한 응답 저장" })).toBeDisabled();
    const loadLatest = page.getByRole("button", { name: "최신 응답 불러오기" });
    const cancelled = page.waitForEvent("dialog");
    page.once("dialog", dialog => void dialog.dismiss());
    await loadLatest.click();
    expect((await cancelled).message()).toContain("저장된 최신 응답");
    await expect(answer).toHaveValue("작성 중인 답변");
    await page.reload();
    await page.getByRole("button", { name: "작성하던 응답 이어쓰기" }).click();
    await expect(answer).toHaveValue("작성 중인 답변");
    await expect(page.getByRole("button", { name: "수정한 응답 저장" })).toBeDisabled();
    page.once("dialog", dialog => void dialog.accept());
    await loadLatest.click();
    await expect(page.getByText("월요일", { exact: true })).toBeVisible();
    expect(state.studentHeaders).toHaveLength(0);
  });

  test("첨부 업로드 중 다른 기기가 먼저 응답해도 첨부와 작성 화면을 유지한다", async ({ page }) => {
    const state = await installApi(page);
    state.role = "student";
    Object.assign(state.survey, { status: "open", published_at: now });
    let release!: () => void;
    state.holdUpload = new Promise<void>(resolve => { release = resolve; });
    await gotoAndSettle(page, `${BASE}/student/surveys/91`);
    try {
      await page.getByLabel("설문 첨부파일").setInputFiles({ name: "시험범위.pdf", mimeType: "application/pdf", buffer: evidence });
      await expect(page.getByText("파일을 올리는 중…")).toBeVisible();
      state.response = { ...savedAnswer(state.survey, "", 1), answers: {} };
      Object.assign(state.survey, { answered: true, response_count: 1 });
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      await expect(page.getByRole("button", { name: "최신 응답 불러오기" })).toBeDisabled();
    } finally {
      release();
    }
    await expect(page.getByText("시험범위.pdf", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "최신 응답 불러오기" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "수정한 응답 저장" })).toBeDisabled();
    expect(state.studentHeaders).toHaveLength(0);
  });
  for (const width of [1100, 390]) test(`설문 작성 취소 시 목록 조건과 입력 중인 내용을 보호한다 (${width}px)`, async ({ page }, testInfo) => {
    const state = await installApi(page);
    await page.setViewportSize({ width, height: 800 });
    const listUrl = `${BASE}/workspace/students/surveys`;
    await gotoAndSettle(page, listUrl);
    const launch = page.getByRole("button", { name: "설문 만들기", exact: true });
    const modal = page.getByRole("dialog", { name: "설문 만들기", exact: true });
    const draft = page.getByRole("button", { name: "작성 중", exact: true });
    const search = page.getByLabel("설문 제목 검색", { exact: true });
    await draft.click();
    await search.fill("검색 결과 없음");
    await expect(page.getByText("조건에 맞는 설문이 없습니다")).toBeVisible();
    await launch.first().click();
    await expect(modal).toBeVisible();
    await expect(page).toHaveURL(listUrl);
    await page.goBack();
    await expect(modal).toBeHidden();
    await expect(launch.first()).toBeFocused();

    await launch.first().click();
    const title = modal.getByLabel("설문 제목", { exact: true });
    await modal.getByRole("button", { name: "시험 범위·날짜", exact: true }).click();
    await expect(modal.getByRole("radio", { name: "학생 메모" })).toBeChecked();
    await expect(title).toHaveValue("시험 범위·날짜");
    await expect(modal.getByLabel("응답 방식").first()).toHaveValue("textarea");
    await expect(modal.getByLabel("응답 방식").last()).toHaveValue("date");
    await title.fill("기말고사 대비 보강 시간 조사");
    await checkSurveyDraftHelp(page, testInfo, "기말고사 대비 보강 시간 조사");
    await expect(modal.getByRole("group", { name: "예시로 시작" })).toHaveCount(0);
    await modal.getByRole("radio", { name: "성적 취합" }).check();
    await expect(modal.getByLabel("질문 제목").first()).toHaveValue("시험 범위를 알려주세요.");
    await expect(modal.getByLabel("질문 제목")).toHaveCount(2);
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "설문 작성을 그만둘까요?" });
    await discard.getByRole("button", { name: "계속 작성" }).click();
    await expect(title).toHaveValue("기말고사 대비 보강 시간 조사");
    await modal.getByRole("button", { name: "취소", exact: true }).click();
    await discard.getByRole("button", { name: "버리고 닫기" }).click();
    await expect(modal).toBeHidden();
    await expect(launch.first()).toBeFocused();
    await expect(draft).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("검색 결과 없음");
    expect(state.createdKeys).toHaveLength(0);
  });
  for (const width of [1366, 390]) {
    test("학생 앱 알림 예약은 응답을 받고 있는 설문에만 제공한다 " + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await installApi(page);
      await gotoAndSettle(page, BASE + "/workspace/students/surveys/91");
      const launch = page.getByRole("button", { name: "학생 앱 알림 예약" });
      const publish = page.getByRole("button", { name: "응답 시작", exact: true });
      await expect(publish).toBeVisible();
      await expect(launch).toHaveCount(0);
      await publish.click();
      await verifyStudentPushSchedule(page, "survey/91/", "보강 시간 조사", /아직 응답하지 않았고 응답할 수 있는 학생/);
      await page.getByRole("button", { name: "응답 마감", exact: true }).click();
      await expect(page.getByRole("button", { name: "다시 응답 받기" })).toBeVisible();
      await expect(launch).toHaveCount(0);
    });
  }

  for (const role of ["student", "parent"] as const) {
    test("학생 앱 알림 예약은 응답자 화면에 노출하지 않는다 " + role, async ({ page }) => {
      const state = await installApi(page);
      state.role = role;
      Object.assign(state.survey, { status: "open", published_at: now });
      await gotoAndSettle(page, BASE + "/student/surveys/91");
      await expect(page.getByRole("heading", { name: "보강 시간 조사", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "학생 앱 알림 예약" })).toHaveCount(0);
    });
  }

  test("공유 설문 링크는 로그인 후 같은 설문으로 돌아온다", async ({ page }) => {
    const state = await installApi(page, false);
    state.role = "student";
    Object.assign(state.survey, { status: "open", published_at: now });
    await gotoAndSettle(page, `${BASE}/student/surveys/91`);
    await expect(page.getByTestId("login-username")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("login-username").fill("student");
    await page.getByTestId("login-password").fill("synthetic-password");
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(`${BASE}/student/surveys/91`);
    await expect(page.getByRole("heading", { name: "보강 시간 조사", exact: true })).toBeVisible();
  });
  test("성적 취합에서 요청한 시험·과목으로 원본을 등록하고 최종 응답을 저장한다", async ({ page }) => {
    const state = await installApi(page);
    state.role = "parent";
    Object.assign(state.survey, { title: "2학기 기말 성적 취합", status: "open", kind: "school_score", published_at: now,
      score_defaults: { source: "school_exam", academic_year: 2026, semester: 2, exam_round: "second", subject: "수학" } });
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/student/surveys/91`);
    await expect(page.getByRole("button", { name: "성적표 새로 등록", exact: true })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "성적표 새로 등록", exact: true }).click();
    await expect(page.getByRole("button", { name: "응답 제출", exact: true })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "학기", exact: true })).toHaveValue("2");
    await expect(page.getByRole("combobox", { name: "학기", exact: true })).toBeDisabled();
    await expect(page.getByTestId("score-exam-round")).toBeDisabled();
    await expect(page.getByTestId("score-exam-round")).toHaveValue("second");
    await page.getByLabel("받은 점수").fill("93");
    await page.locator('input[type="file"]').setInputFiles({ name: "성적표.pdf", mimeType: "application/pdf", buffer: evidence });
    await page.getByRole("button", { name: "성적표 보내기", exact: true }).click();
    await expect(page.getByText(/1과목이 이 설문과 연결됩니다/)).toBeVisible();
    expect(state.response).toBeNull();
    expect(state.uploads[0]).toContain("second");
    expect(state.uploads[0]).toContain("수학");
    await page.getByRole("button", { name: "응답 제출", exact: true }).click();
    await expect(page.getByText("응답을 제출했습니다.", { exact: true })).toBeVisible();
    expect(state.response?.score_submissions.map((score) => score.id)).toEqual([701]);
    expect(state.studentHeaders).toEqual(["11"]);
    await page.reload();
    await expect(page.getByText("선생님 확인 대기", { exact: true })).toBeVisible();
    await expect(page.getByText("수학 93/100점", { exact: true })).toBeVisible();
  });
  for (const width of [1366, 390]) test(`교직원 작성부터 학부모 응답·재조회·ZIP까지 (${width}px)`, async ({ page }, testInfo) => {
    const state = await installApi(page);
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/students/surveys/new`);
    const modal = page.getByRole("dialog", { name: "설문 만들기", exact: true });
    await expect(modal).toBeVisible({ timeout: 45_000 });
    const title = modal.getByLabel("설문 제목", { exact: true });
    await modal.getByRole("button", { name: "보강 가능 시간", exact: true }).click();
    await expect(title).toHaveValue("보강 가능 시간");
    await expect(modal.getByLabel("응답 방식")).toHaveValue("multiple_choice");
    await expect(modal.getByRole("textbox", { name: /^선택지/ })).toHaveValue(/수요일 오후 5시/);
    await title.fill("보강 시간 조사");
    await checkSurveyDraftHelp(page, testInfo, "보강 시간 조사");
    expect(state.createdKeys).toHaveLength(0);
    await modal.getByLabel("질문 제목").fill("가능한 시간");
    await modal.getByLabel("응답 방식").selectOption("single_choice");
    const choices = modal.getByRole("textbox", { name: /^선택지/ });
    await choices.fill("토요일\n일요일");
    await modal.getByText("응답 기간·정원·첨부 설정", { exact: true }).press("Enter");
    await modal.getByLabel("사진·PDF 첨부 받기").check();
    const submit = modal.getByRole("button", { name: "설문 저장", exact: true });
    await expect(submit).toBeInViewport({ ratio: 1 });
    await expect.poll(() => modal.locator(".modal-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`survey-create-${width}.png`), fullPage: true });
    let release!: () => void;
    state.holdCreate = new Promise<void>(resolve => { release = resolve; });
    try {
      await submit.click();
      await expect(modal.getByRole("button", { name: "저장 중…" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(modal.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
      await expect(title).toBeDisabled();
    } finally { release(); }
    await expect(modal.getByRole("alert")).toContainText("설문을 저장하지 못했습니다");
    await expect(modal.getByRole("alert")).toBeInViewport();
    await expect(choices).toHaveValue("토요일\n일요일");
    await modal.getByRole("button", { name: "다시 저장", exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole("heading", { name: "배포 전 확인" })).toBeVisible();
    expect(state.createdKeys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.createdKeys).toEqual([state.createdKeys[0], state.createdKeys[0]]);
    await page.getByRole("button", { name: "응답 시작", exact: true }).click();
    await expect(page.getByText(/대상 학생의 설문 목록/)).toBeVisible();

    state.role = "parent"; state.failNextSave = true;
    await gotoAndSettle(page, `${BASE}/student/surveys/91`);
    await expect(page.getByLabel("토요일", { exact: true })).toBeVisible({ timeout: 45_000 });
    await page.getByLabel("토요일", { exact: true }).check();
    await page.getByLabel("설문 첨부파일").setInputFiles({ name: "시험범위.pdf", mimeType: "application/pdf", buffer: evidence });
    const sendAnswer = page.getByRole("button", { name: "응답 제출", exact: true });
    await expect(sendAnswer).toBeEnabled();
    await expect(sendAnswer).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.getByRole("button", { name: "응답 제출", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("연결이 잠시 끊겼습니다");
    await expect(page.getByLabel("토요일", { exact: true })).toBeChecked();
    await page.reload();
    await page.getByRole("button", { name: "작성하던 응답 이어쓰기", exact: true }).click();
    await expect(page.getByLabel("토요일", { exact: true })).toBeChecked();
    await page.getByRole("button", { name: "응답 제출", exact: true }).click();
    await expect(page.getByText("응답을 제출했습니다.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("응답을 제출했습니다.", { exact: true })).toBeVisible();
    expect(state.studentHeaders).toEqual(["11", "11"]);
    await expect(page.getByRole("button", { name: "응답 수정" })).toHaveCSS("border-top-width", "1px");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`survey-student-saved-${width}.png`), fullPage: true });

    state.role = "admin";
    await gotoAndSettle(page, `${BASE}/workspace/students/surveys/91`);
    await page.getByRole("button", { name: "선택형 통계 보기" }).click();
    await expect(page.getByRole("progressbar", { name: "토요일" })).toHaveAttribute("value", "1");
    await expect(page.getByRole("progressbar", { name: "일요일" })).toHaveAttribute("value", "0");
    const recipientSearch = page.getByRole("searchbox", { name: "응답 대상 검색" });
    await recipientSearch.fill("김학");
    await expect(page.getByText("CSV · 현재 조건 1명", { exact: true })).toBeVisible();
    await expect(page.getByText("이학생", { exact: true })).toHaveCount(0);
    await recipientSearch.clear();
    await expect(page.getByText("CSV · 현재 조건 2명", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "미응답", exact: true }).click();
    await expect(page.getByText("이학생", { exact: true })).toBeVisible();
    await expect(page.getByText("김학생", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "전체", exact: true }).click();
    await page.getByText("현재 목록의 첨부 묶음 받기", { exact: true }).click();
    let downloadCount = 0;
    page.on("download", () => { downloadCount += 1; });
    await page.getByRole("button", { name: "묶음 1 · 1개", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("내려받지 못했습니다");
    expect(downloadCount).toBe(0);
    const zipDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "묶음 1 · 1개", exact: true }).click();
    const zipPath = await (await zipDownload).path();
    const zip = await JSZip.loadAsync(await readFile(zipPath!));
    expect(await zip.file("김학생-11/801-시험범위.pdf")?.async("nodebuffer")).toEqual(evidence);
    const csvDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "응답 내려받기", exact: true }).click();
    expect((await readFile((await (await csvDownload).path())!, "utf8"))).toContain("김학생,응답 완료");
    await page.getByRole("button", { name: "응답 마감", exact: true }).click();
    await expect(page.getByRole("button", { name: "다시 응답 받기", exact: true })).toBeVisible();
    await expect(page.getByText("마감 없음", { exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`survey-results-${width}.png`), fullPage: true });
  });
});
