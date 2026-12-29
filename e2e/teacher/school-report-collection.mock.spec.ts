import { verifyStudentPushSchedule } from "../helpers/studentPushScheduleMock";
import { expect, test, type Page } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5187";
test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(base), "Local synthetic API only");
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function mockSchoolReports(page: Page, role: "teacher" | "student" | "admin", alimtalkAvailable = false, startSignedIn = true) {
  await installTenantOneInitScript(page);
  const payload = Buffer.from(JSON.stringify({ exp: 4_000_000_000, user_id: 12, tenant_code: "hakwonplus" })).toString("base64url");
  const access = `e30.${payload}.signature`;
  let signedIn = startSignedIn;
  if (startSignedIn) {
    await page.addInitScript((token) => {
      localStorage.setItem("access", token);
      localStorage.setItem("refresh", `${token}-refresh`);
    }, access);
  }
  const outstanding = { academic_year: 2026, semester: 2, exam_round: "first" };
  const periodKey = (period: Record<string, string | number>) =>
    [period.academic_year, period.semester, period.exam_round, period.source, period.exam_month].join("/");
  const scoresByPeriod = new Map<string, Array<{ id: number; subject: string; score: number; max_score: number; grade_rank: null }>>();
  let previewCount = 0;
  const state = {
    reminders: [] as unknown[],
    directSaves: [] as unknown[],
    selectedLectures: [] as string[],
    alimtalkPreviews: [] as unknown[],
    alimtalkConfirms: [] as unknown[],
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const reply = (data: unknown) => route.fulfill({ json: data });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return reply({ tenantCode: "hakwonplus", display_name: "검증 학원", is_active: true, feature_flags: {} });
    if (!startSignedIn) {
      if (path === "/token/" && request.method() === "POST") {
        const body = request.postDataJSON();
        if (body.username !== "qa-score" || body.password !== "synthetic-password" || body.tenant_code !== "hakwonplus") {
          return route.fulfill({ status: 401, json: { detail: "로그인 정보를 확인해 주세요." } });
        }
        signedIn = true;
        return reply({ access, refresh: `${access}-refresh` });
      }
      if (path === "/core/me/" || path === "/student/me/" || path.startsWith("/results/school-reports/")) {
        if (!signedIn || request.headers().authorization !== `Bearer ${access}` || request.headers()["x-tenant-code"] !== "hakwonplus") {
          return route.fulfill({ status: 401, json: { detail: "로그인이 필요합니다." } });
        }
      }
    }
    if (path === "/core/me/") return reply({ id: 12, name: "검증 계정", username: "qa-score", is_staff: role === "teacher" || role === "admin", is_superuser: role === "admin", tenantRole: role, must_change_password: false, first_login_guide_required: false });
    if (path === "/billing/overdue-notices/") return reply({ count: 0, next: null, results: [] });
    if (path === "/core/subscription/") return reply({ plan: "all", subscription_status: "active", is_subscription_active: true, days_remaining: 30 });
    if (path === "/results/school-reports/me/outstanding/") return reply({ results: scoresByPeriod.has(periodKey(outstanding)) ? [] : [outstanding] });
    if (path === "/students/13/") return reply({ id: 13, name: "제출 학생", ps_number: "qa-s13", account_state: "ACTIVE", is_managed: true, tags: [], enrollments: [] });
    if (path === "/student/me/") return reply({ id: 12, name: "검증 학생", ps_number: "qa-score", first_login_guide_required: false });
    if (path === "/lectures/lectures/") return reply([{ id: 71, title: "검증 강의", is_active: true }]);
    if (path === "/messaging/manual-notification/preview/") {
      const payload = request.postDataJSON();
      state.alimtalkPreviews.push(payload);
      const { student_ids, teacher_memo } = payload.context_source as { student_ids: number[]; teacher_memo?: string };
      previewCount = student_ids.length;
      return reply({
        preview_token: "school-report-preview-token" + (state.alimtalkPreviews.length === 1 ? "" : "-" + state.alimtalkPreviews.length),
        total_count: previewCount, excluded_count: 0,
        recipients: student_ids.map(id => ({ student_id: id, student_name: "미제출 학생" + id, phone: "010****1234", excluded: false,
          full_message_body: teacher_memo ? "2학기 기말 성적표 제출 안내\n" + teacher_memo + "\nhttps://qa.invalid/student/submit/school-report?" + finalQuery
            : "2학기 중간 성적표 제출을 부탁드립니다." })),
      });
    }
    if (path === "/messaging/manual-notification/confirm/") {
      state.alimtalkConfirms.push(request.postDataJSON());
      return reply({ batch_id: "school-report-batch", sent_count: previewCount, accepted_count: previewCount, failed_count: 0, blocked_count: 0 });
    }
    if (path === "/results/school-reports/requests/") {
      state.reminders.push(request.postDataJSON());
      return reply({ requested: 1, skipped: 0 });
    }
    if (path === "/results/school-reports/") {
      const lecture = url.searchParams.get("lecture_id");
      if (lecture) state.selectedLectures.push(lecture);
      const requested_at = state.reminders.length ? "2026-11-13T08:00:00Z" : null;
      if (url.searchParams.get("require_evidence") === "true") return reply({
        eligible_ids: requested_at ? [] : [13], remindable_ids: requested_at ? [13] : [], unavailable_count: 0,
        evidence_count: 1, score_only_count: 1, evidence_missing_count: 1, missing_count: 1, submitted_count: 1,
        count: 2, next: null, previous: null, total_count: 2, alimtalk_available: false, results: [
          { student_id: 12, name: "원본 학생", status: "submitted", score_count: 1, has_evidence: true },
          { student_id: 13, name: "점수 학생", status: "missing", score_count: 1, has_evidence: false,
            require_evidence: !!requested_at, requested_at, can_request: !requested_at, can_remind: !!requested_at },
        ],
      });
      return reply({ filter_options: { lectures: [{ id: 71, title: "검증 강의" }], schools: ["검증고"], grades: [1], classes: [], tags: [] },
        eligible_ids: requested_at ? [] : [12], remindable_ids: requested_at ? [12] : [], unavailable_count: 0,
        count: 2, next: null, previous: null, total_count: 2, missing_count: 1, submitted_count: 1, alimtalk_available: alimtalkAvailable, results: [
        { student_id: 12, name: "미제출 학생", school: "검증고", grade: 1, status: "missing", can_request: !requested_at, can_request_alimtalk: alimtalkAvailable, requested_at, score_count: 0 },
        { student_id: 13, name: "제출 학생", school: "검증고", grade: 1, status: "submitted", can_request: false, can_request_alimtalk: false, requested_at: null, score_count: 1 },
      ] });
    }
    if (path === "/results/school-reports/13/") {
      return reply({
        student_name: "제출 학생", status: "submitted", requested_at: null,
        scores: [{ id: 1, subject: "과학", score: 92.5, max_score: 100, grade_rank: null }],
      });
    }
    if (path === "/results/school-reports/me/") {
      const period = Object.fromEntries(url.searchParams);
      const key = periodKey(period);
      if (request.method() === "PUT") {
        const data = request.postDataJSON();
        state.directSaves.push({ period, data });
        scoresByPeriod.set(key, data.subjects.map((subject: { subject: string; score: number; max_score: number }, index: number) => ({
          ...subject, id: index + 1, grade_rank: null, direct_entry: true,
        })));
      }
      const scores = scoresByPeriod.get(key) ?? [];
      return reply({ ...period, student_name: "검증 학생", status: scores.length ? "submitted" : "missing",
        submitted_at: null, requested_at: null, scores, direct_scores: scores });
    }
    return reply([]);
  });
  return state;
}

test("대시보드의 시험별 취합은 전체 집계를 사용하고 실패와 대상 없음을 구분한다", async ({ page }, testInfo) => {
  const state = await mockSchoolReports(page, "admin");
  await page.clock.setFixedTime(new Date("2026-11-01T00:05:00+09:00"));
  let mode = "invalid";
  let reads = 0;
  await page.route("**/results/school-reports/?**", async route => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has("page_size")) return route.fallback();
    expect(url.searchParams.get("page_size")).toBe("1");
    expect(route.request().method()).toBe("GET");
    reads++;
    if (mode === "invalid") return route.fulfill({ json: { total_count: 0, missing_count: 0 } });
    if (url.searchParams.get("source")) return route.fulfill({ json: {
      total_count: 0, submitted_count: 0, missing_count: 0, eligible_ids: [], remindable_ids: [], unavailable_count: 0,
    } });
    return route.fulfill({ json: {
      total_count: 103, submitted_count: 100, missing_count: 3, eligible_ids: [11], remindable_ids: [12],
      unavailable_count: 1, results: [{ name: "개별 학생" }],
    } });
  });
  await gotoAndSettle(page, base + "/workspace/dashboard");
  const summary = page.getByRole("region", { name: "성적 취합", exact: true });
  await expect(summary).toContainText("2026학년도 2학기 기말");
  await expect(summary.getByRole("alert")).toContainText("불러오지 못했습니다");
  await expect(summary.getByRole("progressbar")).toHaveCount(0);
  mode = "complete";
  await summary.getByRole("button", { name: "다시 조회" }).click();
  await expect(summary.getByRole("progressbar")).toHaveAttribute("value", "100");
  await expect(summary.getByRole("progressbar")).toHaveAttribute("max", "103");
  for (const text of ["97.1%", "미제출 3명", "첫 요청 1명", "재알림 1명", "앱 요청 불가 1명"]) {
    await expect(summary).toContainText(text);
  }
  await expect(summary).not.toContainText("개별 학생");
  for (const width of [1366, 1100, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(summary.getByRole("progressbar")).toBeInViewport();
    expect(await summary.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`today-report-${width}.png`) });
  }
  expect(reads).toBe(2);
  await summary.locator("summary").press("Enter");
  await summary.getByRole("button", { name: "모의고사", exact: true }).click();
  await summary.getByLabel("시행 월").selectOption("10");
  await expect(page).toHaveURL(/source=national_mock&exam_month=10/);
  await expect(summary).toContainText("취합 대상 학생이 없습니다.");
  await expect(summary.getByRole("progressbar")).toHaveCount(0);
  await page.reload();
  await expect(summary).toContainText("10월 전국연합학력평가");
  await summary.getByRole("button", { name: "성적 취합 요청" }).click();
  await expect(page).toHaveURL(/collection\?academic_year=2026&source=national_mock&exam_month=10/);
  await expect(page.getByLabel("시행 월")).toHaveValue("10");
  expect(state.reminders).toHaveLength(0);
});

test("교사 홈에서 고른 시험으로 명단을 열고 다시 선택하지 않아도 검색할 수 있다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher");
  await page.clock.setFixedTime(new Date("2026-11-01T00:05:00+09:00"));
  await gotoAndSettle(page, base + "/workspace/mobile");
  const summary = page.getByRole("region", { name: "성적 취합", exact: true });
  await summary.getByRole("button", { name: "성적 취합 도움말", exact: true }).click();
  const popup = page.getByRole("dialog", { name: "성적 취합 안내", exact: true });
  await expect(popup.getByRole("heading", { name: "학교 성적표 취합과 미제출자 재알림" })).toBeVisible();
  await popup.getByRole("button", { name: "도움말 닫기" }).click();
  await expect(popup).toHaveCount(0);
  await summary.getByText("시험 변경", { exact: true }).click();
  await summary.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await expect(summary.getByRole("progressbar", { name: "성적표 제출" })).toBeVisible();
  await summary.getByRole("button", { name: "성적 취합 요청", exact: true }).click();
  await expect(summary).toHaveCount(0);
  await expect(page).toHaveURL(/mobile\/results\?tab=school-report&academic_year=2026&semester=2&exam_round=first/);
  await expect(page.getByRole("button", { name: "2학기 중간", exact: true })).toHaveAttribute("aria-pressed", "true");
  const search = page.getByRole("searchbox", { name: "학생 검색", exact: true });
  await search.fill("미제출 학생");
  await expect(search).toHaveValue("미제출 학생");
  await expect(page.getByRole("checkbox", { name: "미제출 학생 선택" })).toBeEnabled();
  expect(state.reminders).toHaveLength(0);
  expect(state.alimtalkConfirms).toHaveLength(0);
});

for (const role of ["admin", "teacher"] as const) {
  test(`${role} 성적 취합 안내에서 해당 명단을 열어도 알림은 전송되지 않는다`, async ({ page }, testInfo) => {
    const state = await mockSchoolReports(page, role);
    const mobile = role === "teacher";
    await page.setViewportSize({ width: mobile ? 390 : 1366, height: 900 });
    const path = mobile ? "/workspace/mobile/guide" : "/workspace/guide";
    await gotoAndSettle(page, base + path + "?topic=school-report");
    const article = page.getByRole("article");
    await expect(article).toContainText("원본 필수");
    await article.locator("details").first().locator("summary").click();
    await expect(article.getByText(/남은 대상 다시 시도/)).toBeVisible();
    const action = article.getByRole("link", { name: /화면 열기/ });
    await expect(action).toHaveAttribute("href", mobile ? "/workspace/mobile/results?tab=school-report" : "/workspace/students/surveys/collection");
    await action.click();
    await expect(page.getByRole("button", { name: /^재알림/ })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "원본 필수" })).not.toBeChecked();
    const url = page.url();
    await page.getByRole("button", { name: "가이드북", exact: true }).click();
    const book = page.getByRole("dialog", { name: /가이드북/ });
    await expect(book.getByRole("heading", { name: "학교 성적표 취합과 미제출자 재알림" })).toBeVisible();
    await book.getByRole("button", { name: "전체 목차", exact: true }).click();
    await expect(book.getByRole("article")).toHaveCount(0);
    await book.getByRole("button", { name: "현재 화면", exact: true }).click();
    await expect(book.getByRole("article")).toContainText("점수·원본");
    await page.keyboard.press("Escape");
    await expect(book).toBeHidden();
    const help = page.getByRole("button", { name: "원본 필수 도움말", exact: true });
    await help.press("Enter");
    const popup = page.getByRole("dialog", { name: "원본 필수 안내", exact: true });
    await expect(popup.getByRole("article")).toContainText("점수만 입력한 학생");
    await expect(popup.getByRole("link")).toHaveCount(0);
    await testInfo.attach(`roster-help-${role}`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
    await page.keyboard.press("Escape");
    await expect(help).toBeFocused();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("checkbox", { name: "원본 필수" })).not.toBeChecked();
    expect(state.reminders).toHaveLength(0);
    expect(state.alimtalkConfirms).toHaveLength(0);
  });
}

test("원본 필수로 바꾸면 선택을 초기화하고 점수만 입력한 학생에게 원본을 요청한다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher", true);
  await gotoAndSettle(page, base + "/workspace/mobile/results?tab=school-report");
  await page.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await page.getByRole("checkbox", { name: "미제출 학생 선택", exact: true }).check();
  await page.getByRole("checkbox", { name: "원본 필수" }).check();
  await expect(page.getByRole("checkbox", { name: "점수 학생 선택" })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "원본 학생 선택" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /알림톡 미리보기/ })).toHaveCount(0);
  await expect(page.getByText("원본 필수 요청은 학생 앱에서만 보냅니다.")).toBeVisible();
  await page.getByRole("checkbox", { name: "점수 학생 선택" }).check();
  await page.getByRole("button", { name: "원본 필수 도움말" }).click();
  await page.getByRole("dialog", { name: "원본 필수 안내" }).getByRole("button", { name: "도움말 닫기" }).click();
  await expect(page.getByRole("checkbox", { name: "점수 학생 선택" })).toBeChecked();
  expect(state.reminders).toHaveLength(0);
  await page.getByRole("button", { name: "앱으로 제출 요청" }).click();
  const dialog = page.getByRole("alertdialog", { name: "성적표 제출 요청" });
  await expect(dialog).toContainText("점수만 입력한 학생");
  await dialog.getByRole("button", { name: "앱 알림 보내기" }).click();
  await expect(page.getByText("원본 필요", { exact: true })).toBeVisible();
  expect(state.reminders).toEqual([{ academic_year: expect.any(Number), semester: 2, exam_round: "first",
    require_evidence: true, student_ids: [13] }]);
  await expect(page.getByRole("button", { name: "재알림 1명" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("미제출 대상만 선택하고 확인한 경우에만 앱 알림을 요청한다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher");
  await gotoAndSettle(page, `${base}/workspace/mobile/results`);
  const reportsTab = page.getByRole("button", { name: "성적표 취합", exact: true });
  await expect(reportsTab).toBeVisible({ timeout: 20_000 });
  await reportsTab.click();
  await page.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await page.getByRole("combobox", { name: "강의", exact: true }).selectOption("71");
  await expect(page.getByRole("checkbox", { name: "제출 학생 선택", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "알림톡 미리보기" })).toHaveCount(0);
  await expect(page.getByText("이 학원에서는 승인된 알림톡 양식을 사용할 수 없습니다.")).toBeVisible();
  await page.getByRole("checkbox", { name: "이 페이지 선택", exact: true }).check();
  await expect(page.getByText("1명 선택", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "앱으로 제출 요청" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "성적표 제출 요청" });
  await confirmation.getByRole("button", { name: "취소" }).click();
  expect(state.reminders).toEqual([]);
  await page.getByRole("button", { name: "앱으로 제출 요청" }).click();
  await confirmation.getByRole("button", { name: "앱 알림 보내기" }).click();
  await expect(page.getByText("앱 요청함", { exact: true })).toBeVisible();
  expect(state.reminders).toEqual([{ academic_year: expect.any(Number), semester: 2, exam_round: "first", student_ids: [12] }]);
  expect(state.selectedLectures).toContain("71");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("검색이 갱신되는 동안 연 학생 성적표가 계속 표시된다", async ({ page }) => {
  await mockSchoolReports(page, "teacher");
  await page.clock.install();
  await gotoAndSettle(page, `${base}/workspace/mobile/results?tab=school-report`);
  const search = page.getByRole("searchbox", { name: "학생 검색" });
  const student = page.getByRole("button", { name: "제출 학생 성적표 보기", exact: true });
  await expect(student).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await search.fill("제출 학생");
  await student.press("Enter");
  const dialog = page.getByRole("dialog", { name: "제출 학생", exact: true });
  await expect(dialog).toBeVisible();
  const searchResults = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith("/results/school-reports/") && url.searchParams.get("search") === "제출 학생";
  });
  await page.clock.resume();
  expect((await searchResults).ok()).toBe(true);
  await expect(dialog.getByText("92.5", { exact: true })).toBeVisible();
});

test("승인된 채널의 알림톡은 선택·미리보기·최종 확인이 모두 필요하다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher", true);
  await gotoAndSettle(page, `${base}/workspace/mobile/results?tab=school-report`);
  const period = page.getByRole("button", { name: "2학기 중간", exact: true });
  await expect(period).toBeVisible({ timeout: 20_000 });
  await period.click();
  const preview = page.getByRole("button", { name: "알림톡 미리보기" });
  await expect(preview).toBeDisabled();
  await page.getByRole("checkbox", { name: "미제출 학생 선택", exact: true }).check();
  await preview.click();
  const dialog = page.getByRole("dialog", { name: "학교 성적표 제출 요청 발송" });
  await expect(dialog.getByText("2학기 중간 성적표 제출을 부탁드립니다.", { exact: true })).toBeVisible();
  expect(state.alimtalkPreviews).toEqual([{
    trigger: "school_report_request",
    send_to: "student",
    context_source: {
      type: "school_report_request", academic_year: expect.any(Number), semester: 2, exam_round: "first", student_ids: [12],
    },
  }]);
  const send = dialog.getByRole("button", { name: "1건 발송", exact: true });
  await expect(send).toBeDisabled();
  expect(state.alimtalkConfirms).toEqual([]);
  await dialog.getByRole("checkbox", { name: /위 1명에게/ }).check();
  await send.click();
  await expect(dialog.getByText("알림톡 1건 접수", { exact: true })).toBeVisible();
  expect(state.alimtalkConfirms).toEqual([{ preview_token: "school-report-preview-token" }]);
  expect(state.reminders).toEqual([]);
  await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(preview).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1367);
});

test("학생이 파일 없이 0점과 소수점을 제출하며 시험 구분이 섞이지 않는다", async ({ page }) => {
  const state = await mockSchoolReports(page, "student");
  await gotoAndSettle(page, `${base}/student/submit/school-report?academic_year=2026&semester=2&exam_round=first`);
  await page.getByRole("button", { name: "점수 직접 입력" }).click();
  await page.getByRole("textbox", { name: "과목 1" }).fill("수학");
  await page.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("1번째 과목명과 점수");
  expect(state.directSaves).toEqual([]);
  await page.getByRole("textbox", { name: "받은 점수 1" }).fill("0");
  await page.getByRole("button", { name: "+ 과목 추가" }).click();
  await page.getByRole("textbox", { name: "과목 2" }).fill("과학");
  await page.getByRole("textbox", { name: "받은 점수 2" }).fill("92.5");
  await page.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(page.getByText("성적표를 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.directSaves).toEqual([{
    period: { academic_year: "2026", semester: "2", exam_round: "first" },
    data: { subjects: [{ subject: "수학", score: 0, max_score: 100 }, { subject: "과학", score: 92.5, max_score: 100 }] },
  }]);
  await page.getByRole("button", { name: "2학기 기말", exact: true }).click();
  await expect(page.getByText("미제출", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "2학기 중간", exact: true }).click();
  await expect(page.getByText("92.5", { exact: true })).toBeVisible();
  expect(state.reminders).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.getByText("92.5", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1367);
});

const finalPeriod = { academic_year: 2026, semester: 2, exam_round: "second" };
const finalQuery = "academic_year=2026&semester=2&exam_round=second";

test("원본 필수 대상에게 학생·학부모 로그인 후 제출할 시험 링크를 안내한다", async ({ page }) => {
  const state = await mockSchoolReports(page, "admin", true);
  await page.route("**/results/school-reports/?**", route => route.fulfill({ json: {
    total_count: 1, count: 1, submitted_count: 0, missing_count: 1, evidence_count: 0, evidence_missing_count: 1,
    score_only_count: 1, eligible_ids: [], remindable_ids: [12], alimtalk_available: true, alimtalk_memo_available: true,
    alimtalk_eligible_ids: [12], results: [{ student_id: 12, name: "점수 학생", status: "missing", score_count: 1, has_evidence: false }],
  } }));
  await gotoAndSettle(page, base + "/workspace/students/surveys/collection?" + finalQuery);
  const photo = page.getByRole("button", { name: "사진 한 장", exact: true });
  await expect(photo).toHaveAttribute("aria-pressed", "true");
  const memo = page.getByRole("textbox", { name: /성적표 제출 안내/ });
  await expect(memo).toHaveValue("아래 링크를 열고 학생 또는 학부모 계정으로 로그인한 뒤 성적표 사진 한 장을 제출해 주세요. 점수 입력은 필요하지 않습니다.");
  const text = "이번 주까지 사진 한 장을 제출해 주세요.";
  await memo.fill(text);
  await page.getByRole("button", { name: "직접 작성" }).click();
  await expect(memo).toHaveValue("");
  await photo.click();
  await expect(memo).toHaveValue(text);
  await page.getByRole("checkbox", { name: "원본 필수" }).check();
  await expect(page.getByRole("button", { name: "기본 문구" })).toHaveCount(0);
  await page.getByRole("button", { name: "알림톡 대상 1명" }).click();
  await page.getByRole("checkbox", { name: "점수 학생 선택" }).check();
  await page.getByRole("button", { name: "알림톡 미리보기" }).click();
  const dialog = page.getByRole("dialog", { name: "학교 성적표 제출 요청 발송" });
  await expect(dialog).toContainText("/student/submit/school-report?" + finalQuery);
  expect(state.alimtalkPreviews).toEqual([{ trigger: "school_report_request", send_to: "student", context_source: {
    ...finalPeriod, student_ids: [12], type: "school_report_memo", teacher_memo: text, photo_only: true,
  } }]);
  await dialog.getByRole("button", { name: "취소" }).click();
  expect(state.alimtalkConfirms).toEqual([]);
});

test("점수 없는 제출도 원본을 열고 저장하며 인식 실패 후 재시도한 초안을 구분한다", async ({ page }, info) => {
  await mockSchoolReports(page, "admin");
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64");
  let status = "pending";
  let retries = 0;
  const original = () => ({
    id: 16, r2_key: "qa/photo.png", original_name: "photo.png", content_type: "image/png", size_bytes: bytes.length,
    status: "pending", photo_ocr_status: status, photo_ocr_text: status === "completed" ? "과학 90 <검증>" : "",
  });
  await page.route("**/results/school-reports/?**", route => route.fulfill({ json: {
    total_count: 1, count: 1, submitted_count: 1, missing_count: 0, eligible_ids: [], remindable_ids: [],
    results: [{ student_id: 13, name: "사진 학생", status: "submitted", score_count: 0, has_evidence: true, evidence_files: [original()] }],
  } }));
  await page.route("**/results/school-reports/13/?**", route => route.fulfill({ json: {
    student_name: "사진 학생", status: "submitted", scores: [], has_evidence: true, evidence_files: [original()],
  } }));
  await page.route("**/results/school-reports/photo-ocr/16/retry/", route => {
    expect(route.request().method()).toBe("POST");
    if (++retries === 1) return route.fulfill({ status: 503, json: {} });
    status = "completed";
    return route.fulfill({ json: { status } });
  });
  await page.route("**/storage/inventory/presign/", route => {
    expect(route.request().postDataJSON()).toMatchObject({ file_id: 16, r2_key: "qa/photo.png", download: true });
    return route.fulfill({ json: { url: base + "/qa/report.png" } });
  });
  await page.route("**/qa/report.png", route => route.fulfill({ body: bytes, contentType: "image/png" }));
  await gotoAndSettle(page, base + "/workspace/students/surveys/collection?" + finalQuery);
  const table = page.getByRole("table", { name: "학생별 제출 현황" });
  await expect(table).toContainText("원본 제출 완료");
  await expect(table).not.toContainText("0과목");
  const expand = table.getByRole("button", { name: "사진 학생 원본 보기" });
  await expand.click();
  await expect(table).toContainText("점수 읽는 중");
  await table.getByRole("button", { name: "photo.png 미리보기" }).click();
  await expect(table.getByRole("img", { name: "photo.png 원본" })).toBeVisible();
  await expect(table.getByRole("link", { name: "원본 저장" })).toHaveAttribute("download", "photo.png");
  status = "failed";
  await page.reload();
  await expand.click();
  const retry = table.getByRole("button", { name: "사진 다시 읽기" });
  await retry.click();
  await expect(table.getByRole("alert")).toContainText("다시 읽기를 요청하지 못했습니다");
  await retry.click();
  await table.getByText("인식한 내용 보기 · 확인 전 초안").click();
  await expect(table).toContainText("과학 90 <검증>");
  await expect(table).not.toContainText("0과목");
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await table.getByText("과학 90 <검증>").scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    // Later bundle checks reset test-results on this shard. Keep the image with its test.
    await info.attach("photo-staff-" + width, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
  }
  expect(retries).toBe(2);
});

for (const width of [1366, 1100, 390]) {
  test("학생 앱 요청 후 같은 명단의 미제출자만 알림톡으로 별도 확인 · " + width, async ({ page }, testInfo) => {
    const mobile = width === 390;
    const state = await mockSchoolReports(page, mobile ? "teacher" : "admin", true);
    await page.setViewportSize({ width, height: mobile ? 844 : 900 });
    const ids = Array.from({ length: 88 }, (_, index) => index + 1);
    await page.route("**/results/school-reports/requests/", route => {
      state.reminders.push(route.request().postDataJSON());
      return route.fulfill({ json: { requested: 87, skipped: 1 } });
    });
    await page.route("**/results/school-reports/?**", route => {
      const sent = state.reminders.length > 0;
      const pageNumber = Number(new URL(route.request().url()).searchParams.get("page"));
      const roster = [...ids, 999];
      const talk = [...ids.slice(sent ? 1 : 0, -1), 999];
      return route.fulfill({ json: {
        count: 89, total_count: 89, missing_count: sent ? 88 : 89, submitted_count: sent ? 1 : 0,
        next: pageNumber === 1 ? "next" : null, previous: pageNumber === 2 ? "previous" : null,
        eligible_ids: sent ? [] : ids, remindable_ids: sent ? [...ids.slice(1), 999] : [999],
        alimtalk_available: true, alimtalk_memo_available: true, alimtalk_eligible_ids: talk,
        results: roster.slice((pageNumber - 1) * 50, pageNumber * 50).map(id => ({
          student_id: id, name: "학생" + id, status: sent && id === 1 ? "submitted" : "missing",
          can_request: !sent && id !== 999, can_remind: sent || id === 999, can_request_alimtalk: talk.includes(id),
        })),
      } });
    });
    const route = mobile ? "/workspace/mobile/results?tab=school-report&" : "/workspace/students/surveys/collection?";
    await gotoAndSettle(page, base + route + finalQuery);
    const channels = page.getByRole("group", { name: "발송 방법" });
    await expect(channels).toContainText("카카오 알림톡은 따로 보내세요.");
    await page.getByRole("button", { name: "조건에 맞는 88명 전체 선택" }).click();
    await page.getByRole("navigation", { name: "학생 목록 페이지" }).getByRole("button", { name: "다음" }).click();
    await expect(page.getByLabel("학생88 선택", { exact: true })).toBeChecked();
    await channels.getByRole("button", { name: "앱으로 제출 요청" }).click();
    const confirm = page.getByRole("alertdialog", { name: "성적표 제출 요청" });
    await expect(confirm).toContainText("카카오 알림톡은 발송되지 않습니다.");
    await confirm.getByRole("button", { name: "앱 알림 보내기" }).click();
    await expect(page.getByText(/87명에게 앱 알림을 보냈습니다.*1명은 제외/)).toBeVisible();
    await expect(page.getByText("86명 선택", { exact: true })).toBeVisible();
    await expect(channels).toContainText("선택한 88명 중 2명 제외 · 학생 86명");
    expect(state.reminders).toEqual([{ ...finalPeriod, student_ids: ids }]);
    expect(state.alimtalkPreviews).toHaveLength(0);
    expect(state.alimtalkConfirms).toHaveLength(0);
    await channels.getByRole("button", { name: "직접 작성" }).click();
    const memo = channels.getByRole("textbox", { name: /성적표 제출 안내/ });
    const preview = channels.getByRole("button", { name: "알림톡 미리보기" });
    for (const invalid of [" ", "https://example.invalid", "#{학생명}", "가".repeat(801)]) {
      await memo.fill(invalid);
      await expect(preview).toBeDisabled();
    }
    const message = "금요일까지 하단 링크에서 성적표를 제출해 주세요.";
    await memo.fill(message);
    await preview.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const path = testInfo.outputPath("school-report-channels-" + width + ".png");
    await page.screenshot({ path, animations: "disabled" });
    await testInfo.attach("성적표 알림 수단 " + width, { path, contentType: "image/png" });
    await preview.click();
    const dialog = page.getByRole("dialog", { name: "학교 성적표 제출 요청 발송" });
    await expect(dialog).toContainText(message);
    expect(state.alimtalkPreviews).toEqual([{
      trigger: "school_report_request", send_to: "student",
      context_source: { type: "school_report_memo", ...finalPeriod, student_ids: ids.slice(1, -1), teacher_memo: message },
    }]);
    await dialog.getByRole("button", { name: "취소" }).click();
    await expect(memo).toHaveValue(message);
    await memo.fill(message + " 감사합니다.");
    await preview.click();
    await expect(dialog).toContainText("감사합니다.");
    expect(state.alimtalkConfirms).toHaveLength(0);
    await dialog.getByRole("checkbox", { name: /위 86명에게/ }).check();
    await dialog.getByRole("button", { name: "86건 발송" }).click();
    await expect(dialog).toContainText("알림톡 86건 접수");
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(preview).toBeDisabled();
    await expect(page.getByRole("button", { name: "알림톡 대상 1명" })).toBeVisible();
    expect(state.alimtalkConfirms).toHaveLength(1);
  });
}

test("알림톡만 보낼 때 100명씩 각각 확인하고 확정한 묶음은 다시 선택하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const state = await mockSchoolReports(page, "admin", true);
  const ids = Array.from({ length: 105 }, (_, index) => index + 1);
  await page.route("**/results/school-reports/?**", route => route.fulfill({ json: {
    total_count: 105, count: 105, missing_count: 105, submitted_count: 0, next: "next",
    eligible_ids: [], remindable_ids: ids, alimtalk_available: true,
    alimtalk_eligible_ids: [...ids, 105], results: [
      { student_id: 1, name: "기존 요청 학생", status: "missing", can_remind: true, can_request_alimtalk: true },
    ],
  } }));
  await page.route("**/messaging/manual-notification/preview/", route =>
    route.fulfill({ status: 400, json: { detail: "학생 명단을 다시 확인해 주세요." } }), { times: 1 });
  await gotoAndSettle(page, base + "/workspace/students/surveys/collection?" + finalQuery);
  await page.getByRole("button", { name: "알림톡 대상 105명" }).click();
  await page.getByRole("button", { name: "조건에 맞는 105명 전체 선택" }).click();
  await expect(page.getByText(/이번에는 앞 100명만 확인합니다/)).toBeVisible();
  const preview = page.getByRole("button", { name: /알림톡 미리보기/ });
  const dialog = page.getByRole("dialog", { name: "학교 성적표 제출 요청 발송" });
  for (const [index, batch] of [ids.slice(0, 100), ids.slice(100)].entries()) {
    await preview.click();
    if (index === 0) {
      await expect(dialog.getByRole("alert")).toContainText("미리보기를 불러오지 못했습니다.");
      await dialog.getByRole("button", { name: "미리보기 다시 불러오기" }).click();
    }
    const send = dialog.getByRole("button", { name: batch.length + "건 발송" });
    await expect(send).toBeDisabled();
    expect(state.alimtalkPreviews[index]).toEqual({
      trigger: "school_report_request", send_to: "student",
      context_source: { type: "school_report_request", ...finalPeriod, student_ids: batch },
    });
    expect(state.alimtalkConfirms).toHaveLength(index);
    await dialog.getByRole("checkbox", { name: /위 .*명에게/ }).check();
    await send.click();
    await expect(dialog).toContainText("알림톡 " + batch.length + "건 접수");
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    if (index === 0) {
      await expect(page.getByText("5명 선택", { exact: true })).toBeVisible();
      expect(state.alimtalkPreviews).toHaveLength(1);
    }
  }
  await expect(preview).toBeDisabled();
  expect(state.reminders).toHaveLength(0);
  expect(state.alimtalkConfirms).toEqual([
    { preview_token: "school-report-preview-token" }, { preview_token: "school-report-preview-token-2" },
  ]);
});

test("새로고침해도 오늘 요청한 학생은 다시 선택하기 전까지 제외한다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher", true);
  await page.route("**/results/school-reports/?**", route => route.fulfill({ json: {
    total_count: 1, count: 1, missing_count: 1, submitted_count: 0, eligible_ids: [], remindable_ids: [12],
    alimtalk_available: true, alimtalk_eligible_ids: [12], alimtalk_requested_today_ids: [12],
    results: [{ student_id: 12, name: "확인 학생", status: "missing", can_remind: true, can_request_alimtalk: true }],
  } }));
  await gotoAndSettle(page, base + "/workspace/mobile/results?tab=school-report&" + finalQuery);
  await expect(page.getByText("오늘 알림톡 요청", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "알림톡 대상 0명" }).click();
  const preview = page.getByRole("button", { name: "알림톡 미리보기" });
  await expect(preview).toBeDisabled();
  await page.getByLabel("오늘 요청한 학생도 다시 선택할 수 있게 표시").check();
  await expect(preview).toBeDisabled();
  await page.getByLabel("확인 학생 선택", { exact: true }).check();
  await preview.click();
  await expect(page.getByRole("button", { name: "1건 발송" })).toBeDisabled();
  expect(state.alimtalkPreviews[0]).toMatchObject({ context_source: { reviewed_today_ids: [12], student_ids: [12] } });
  expect(state.alimtalkConfirms).toHaveLength(0);
});

test("이전 명단 응답은 현재 페이지 한계를 표시하고 다른 페이지의 학생을 추정하지 않는다", async ({ page }) => {
  const state = await mockSchoolReports(page, "teacher", true);
  await page.route("**/results/school-reports/?**", route => route.fulfill({ json: {
    total_count: 2, count: 2, missing_count: 2, submitted_count: 0, next: "next",
    eligible_ids: [12, 13], remindable_ids: [], alimtalk_available: true,
    results: [{ student_id: 12, name: "학생", status: "missing", can_request: true, can_request_alimtalk: true }],
  } }));
  await gotoAndSettle(page, base + "/workspace/mobile/results?tab=school-report&" + finalQuery);
  await expect(page.getByText(/이 페이지의 학생만 알림톡/)).toBeVisible();
  await page.getByRole("button", { name: "조건에 맞는 2명 전체 선택" }).click();
  await expect(page.getByRole("button", { name: "직접 작성" })).toHaveCount(0);
  await page.getByRole("button", { name: "알림톡 미리보기" }).click();
  const dialog = page.getByRole("dialog", { name: "학교 성적표 제출 요청 발송" });
  await expect(dialog.getByRole("button", { name: "1건 발송" })).toBeDisabled();
  expect(state.alimtalkPreviews[0]).toMatchObject({ context_source: { student_ids: [12] } });
  await dialog.getByRole("button", { name: "취소" }).click();
  await page.getByRole("button", { name: "모의고사", exact: true }).click();
  await expect(page.getByText("모의고사는 학생 앱에서 요청하세요.")).toBeVisible();
  await expect(page.getByRole("button", { name: /알림톡 미리보기/ })).toHaveCount(0);
  expect(state.alimtalkConfirms).toHaveLength(0);
});

for (const width of [1366, 390]) {
  test("교직원 로그인 후 링크로 연 시험의 성적표 취합 명단이 유지된다 · " + width, async ({ page }) => {
    const mobile = width === 390;
    await page.setViewportSize({ width, height: 900 });
    const state = await mockSchoolReports(page, mobile ? "teacher" : "admin", true, false);
    const path = (mobile ? "/workspace/mobile/results?tab=school-report&" : "/workspace/students/surveys/collection?") + "academic_year=2025&semester=2&exam_round=second";
    await gotoAndSettle(page, base + path);
    await expect(page).toHaveURL(/\/login(?:\/|$)/);
    expect(await page.evaluate(() => sessionStorage.getItem("session_return_path"))).toBe(path);
    await page.getByTestId("login-username").fill("qa-score");
    await page.getByTestId("login-password").fill("synthetic-password");
    await page.getByTestId("login-submit").click();
    await expect(page.getByRole("group", { name: "발송 방법" })).toBeVisible();
    await expect(page.getByRole("button", { name: "2학기 기말", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("combobox", { name: "학년도" })).toHaveValue("2025");
    expect(await page.evaluate(() => sessionStorage.getItem("session_return_path"))).toBeNull();
    expect(state.reminders).toHaveLength(0);
    expect(state.alimtalkPreviews).toHaveLength(0);
  });
}

test("로그아웃 상태에서 받은 성적표 링크는 학생 로그인 후에도 같은 시험에 제출한다", async ({ page }) => {
  const state = await mockSchoolReports(page, "student", false, false);
  const period = { academic_year: "2025", semester: "1", exam_round: "second" };
  const query = new URLSearchParams(period).toString();
  const reportPath = `/student/submit/school-report?${query}`;
  await gotoAndSettle(page, `${base}${reportPath}`);
  await expect(page).toHaveURL(/\/login(?:\/|$)/);
  expect(await page.evaluate(() => sessionStorage.getItem("session_return_path"))).toBe(reportPath);
  await page.getByTestId("login-username").fill("qa-score");
  await page.getByTestId("login-password").fill("synthetic-password");
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(`${base}${reportPath}`);
  expect(await page.evaluate(() => sessionStorage.getItem("session_return_path"))).toBeNull();
  await expect(page.getByRole("combobox", { name: "학년도" })).toHaveValue(period.academic_year);
  await expect(page.getByRole("button", { name: "1학기 기말", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: "파일로 제출", exact: true })).toHaveAttribute("href", `/student/submit/score?${query}`);

  await page.getByRole("button", { name: "점수 직접 입력" }).click();
  await page.getByLabel("과목 1", { exact: true }).fill("국어");
  await page.getByLabel("받은 점수 1", { exact: true }).fill("87.5");
  await page.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(page.getByText("성적표를 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.directSaves).toEqual([{ period, data: { subjects: [{ subject: "국어", score: 87.5, max_score: 100 }] } }]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "1학기 기말 성적표", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "학년도" })).toHaveValue(period.academic_year);
  await expect(page.getByRole("row").filter({ hasText: "국어" })).toContainText("87.5");
});

test("PC 대시보드에서 조건별 일괄 요청과 재알림을 구분하고 학생 상세에 선택한 회차를 유지한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await mockSchoolReports(page, "admin");
  const posts: { student_ids: number[]; reminder_key?: string }[] = [];
  const queries: URLSearchParams[] = [];
  const previews: URLSearchParams[] = [];
  let failOnce = true;
  await page.route("**/results/school-reports/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/requests/")) {
      const body = route.request().postDataJSON();
      posts.push(body);
      if (body.reminder_key && failOnce) {
        failOnce = false;
        return route.fulfill({ status: 503, json: { detail: "잠시 후 다시 시도해 주세요." } });
      }
      return route.fulfill({ json: { requested: body.student_ids.length, skipped: 0 } });
    }
    if (url.pathname.endsWith("/13/")) {
      previews.push(url.searchParams);
      const verified = { id: 1, subject: "수학", source: "national_mock", status: "verified", grade_rank: 1, score: 96, max_score: 100, standard_score: 136, percentile: 98 };
      return route.fulfill({ json: { student_name: "제출 학생", status: "submitted", scores: [verified], direct_scores: [],
        newer_scores: [{ ...verified, id: 2, verified_score_id: 1, score: 98, status: "pending" }] } });
    }
    queries.push(url.searchParams);
    return route.fulfill({ json: {
      count: 104, next: "next", previous: null, total_count: 104, submitted_count: 1, missing_count: 103,
      eligible_ids: Array.from({ length: 102 }, (_, i) => i + 101), remindable_ids: [12], unavailable_count: 0,
      filter_options: { lectures: [], grades: [1,2], schools: ["검증고", "다른고"], classes: ["3"], tags: [{ id: 4, name: "심화" }] },
      results: [
        { student_id: 13, name: "제출 학생", school: "검증고", grade: 1, status: "submitted", score_count: 1 },
        { student_id: 101, name: "미제출 학생", school: "검증고", grade: 1, status: "missing", can_request: true },
        { student_id: 12, name: "요청 학생", school: "검증고", grade: 1, status: "missing", requested_at: "2026-10-01T12:00:00Z" },
      ],
    } });
  });
  await gotoAndSettle(page, base + "/workspace/dashboard");
  await page.getByRole("button", { name: "성적 취합 요청" }).click();
  await page.getByLabel("학년도", { exact: true }).selectOption("2025");
  await page.getByRole("button", { name: "모의고사", exact: true }).click();
  await page.getByLabel("시행 월").selectOption("10");
  await page.getByLabel("학교", { exact: true }).selectOption("검증고");
  await page.getByLabel("학교", { exact: true }).selectOption("다른고");
  await page.getByLabel("태그", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: /조건에 맞는 102명/ }).click();
  await page.getByLabel("미제출 학생 선택").uncheck();
  const table = page.getByRole("table", { name: "학생별 제출 현황" });
  await expect(table.getByRole("columnheader", { name: "학년 · 반" })).toBeVisible();
  await expect(table.getByRole("button", { name: "미제출 학생 점수 보기", exact: true })).toHaveCount(0);
  expect(previews).toHaveLength(0);
  await table.getByRole("button", { name: "제출 학생 점수 보기", exact: true }).click();
  const scores = table.getByRole("list", { name: "제출 학생 과목별 점수" });
  await expect(scores).toContainText("96 / 100점");
  await expect(scores).toContainText("새 제출 98 / 100점");
  expect(Object.fromEntries(previews[0])).toMatchObject({ academic_year: "2025", source: "national_mock", exam_month: "10" });
  await expect(page.getByText("101명 선택", { exact: true })).toBeVisible();
  for (const width of [1100, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(table.getByRole("button", { name: "제출 학생 점수 접기", exact: true })).toBeInViewport();
    expect(await table.evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth + 1)).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath("roster.png") });
  await table.getByRole("button", { name: "제출 학생 점수 접기", exact: true }).click();
  await expect(scores).toHaveCount(0);
  expect(queries.at(-1)?.getAll("school")).toEqual(["검증고", "다른고"]);
  expect(queries.at(-1)?.get("tag_id")).toBe("4");
  await page.getByRole("button", { name: "앱으로 제출 요청" }).click();
  await page.getByRole("button", { name: "앱 알림 보내기" }).click();
  await expect(page.getByText("101명에게 앱 알림을 보냈습니다.")).toBeVisible();
  expect(posts.map(post => post.student_ids.length)).toEqual([100, 1]);
  expect(posts.flatMap(post => post.student_ids)).not.toContain(101);
  expect(posts[0]).toMatchObject({ source: "national_mock", academic_year: 2025, exam_month: 10 });
  await page.getByRole("button", { name: "재알림 1명" }).click();
  await page.getByLabel("요청 학생 선택").check();
  await page.getByRole("button", { name: "앱으로 다시 알림" }).click();
  await page.getByRole("button", { name: "다시 알림 보내기" }).click();
  await page.getByRole("button", { name: "남은 대상 다시 시도" }).click();
  await expect(page.getByText("1명에게 앱 알림을 보냈습니다.")).toBeVisible();
  expect(posts[2].reminder_key).toBeTruthy();
  expect(posts[3]).toEqual(posts[2]);
  await page.getByRole("button", { name: "제출 학생 성적표 보기", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "학생 상세" });
  await expect(detail.getByRole("tab", { name: "학교 성적표" })).toHaveAttribute("aria-selected", "true");
  await expect(detail.getByText("96", { exact: true })).toBeVisible();
  await expect(detail.getByText("98점", { exact: true })).toBeVisible();
  await expect(detail.getByLabel("시행 월")).toHaveValue("10");
  for (const width of [1366, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(detail.getByText("표준점수", { exact: true }).first()).toBeVisible();
    await expect(detail.getByRole("tab", { name: "활동" })).toBeInViewport({ ratio: 0.98 });
    await page.screenshot({ path: testInfo.outputPath("detail-" + width + ".png"), animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await detail.getByRole("button", { name: /취합 현황/ }).click();
  await expect(page.getByLabel("검증고 조건 삭제")).toBeVisible();
});

test("학생 상단 요청은 열람과 유효성 오류 뒤에 유지되고 저장 후 사라진다", async ({ page }, testInfo) => {
  await mockSchoolReports(page, "student");
  await gotoAndSettle(page, base + "/student/submit");
  const notice = page.getByRole("complementary", { name: "미제출 성적 안내" });
  await expect(notice).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("notice.png") });
  await notice.getByRole("link").click();
  await page.getByRole("button", { name: "점수 직접 입력" }).click();
  await page.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(notice).toBeVisible();
  await page.getByLabel("과목 1", { exact: true }).fill("수학");
  await page.getByLabel("받은 점수 1", { exact: true }).fill("0");
  await page.getByRole("button", { name: "성적표 제출", exact: true }).click();
  await expect(page.getByText("성적표를 제출했습니다.", { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("입력한 점수 수정")).toBeVisible();
  await expect(notice).toHaveCount(0);
});

for (const width of [1366, 390]) {
  test("학생 앱 알림 예약은 필터와 관계없이 선택한 성적표 회차만 사용한다 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const mobile = width === 390;
    const state = await mockSchoolReports(page, mobile ? "teacher" : "admin");
    state.reminders.push({ academic_year: 2025, student_ids: [12] });
    const path = mobile ? "/workspace/mobile/results?tab=school-report&" : "/workspace/students/surveys/collection?";
    const term = mobile ? "academic_year=2025&source=kice_mock&exam_month=9" : "academic_year=2025&semester=2&exam_round=second";
    await gotoAndSettle(page, base + path + term);
    await page.getByRole("combobox", { name: "강의", exact: true }).selectOption("71");
    await expect(page.getByRole("button", { name: "검증 강의 조건 삭제" })).toBeVisible();
    const scope = /학원 전체 학생.*필터와 선택한 학생은 적용되지 않습니다/;
    const title = mobile ? "2025학년도 9월 평가원 모의평가 성적표" : "2025학년도 2학기 기말 성적표";
    await verifyStudentPushSchedule(page, "school-report/?" + term, title, scope);
    await expect(page.getByRole("button", { name: "검증 강의 조건 삭제" })).toBeVisible();
    expect(state.reminders).toHaveLength(1);
    expect(state.alimtalkPreviews).toEqual([]);
    expect(state.alimtalkConfirms).toEqual([]);
  });
}
