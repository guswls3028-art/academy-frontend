import { expect, test, type Page } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const path = "/workspace/lectures/81/sessions/82/assignments?assessment=homework%3A83";
const answers = "12345".repeat(6);
const withPhotoMarks = answers.slice(0, 21) + "-*" + answers.slice(23);

// Synthetic marked sheet in the two-column layout used for the 30-question review.
function samplePhoto(sheet: string) {
  const lines = Array.from(sheet, (answer, i) => {
    const x = i < 20 ? 30 : 260;
    const y = 45 + (i % 20) * 22;
    const marked = (v: number) => answer === "*" ? v === 2 || v === 3 : v === Number(answer);
    const marks = [1,2,3,4,5].map((v) => `<circle cx="${x + 26 + v * 23}" cy="${y - 4}" r="7" fill="${marked(v) ? "black" : "white"}" stroke="black"/>`).join("");
    return `<text x="${x}" y="${y}">${i + 1}</text>${marks}`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="505"><rect width="100%" height="100%" fill="white"/><text x="25" y="20">QA OMR</text>${lines}</svg>`;
}

async function seed(page: Page, origin: string, { tenant = "jeongseongwon-lab", sheet = answers }: { tenant?: string; sheet?: string }) {
  let key = "";
  let choices = "";
  let labels: string[] = [];
  let configVersion = 0;
  let responseVersion = 1;
  let failPreview = true;
  let failSave = true;
  await page.addInitScript(({ token, code }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", code);
  }, { token: createLocalJwt(tenant), code: tenant });
  const lecture = { id: 81, title: "QA 영어", name: "QA", is_active: true, subject: "ENGLISH" };
  const session = { id: 82, lecture: 81, title: "QA 1차시", display_label: "1차시", order: 1, regular_order: 1, session_type: "REGULAR", date: "2026-12-01", section: null };
  const homework = { id: 83, session: 82, session_id: 82, title: "QA 주간지 과제", homework_type: "regular", grading_mode: "SCORE",
    max_score: 30, cutline_mode: "PERCENT", cutline_value: 80, round_unit_percent: 1, effective_cutline_mode: "PERCENT",
    effective_cutline_value: 80, effective_round_unit_percent: 1, source_status: "none", meta: {}, created_at: "2026-12-01", updated_at: "2026-12-01" };
  const state = () => {
    if (!key) return { day: null, rows: [], distribution: [] };
    const correct = choices ? Array.from(choices).filter((v, i) => v === key[i]).length : null;
    return {
      day: { homework_id: 83, title: homework.title, week: 1, day: 1, first_number: 1, count: key.length, threshold: 80,
        online: true, due_date: null, past_due: false, revision: String(configVersion), answer_key: key, question_types: labels },
      rows: [{ enrollment_id: 84, student_name: "QA 학생", response: { mode: "photo", photo_id: 85, attempt: 1, late: false,
        choices, correct, achieved: correct == null ? null : correct >= 24, submitted_at: "2026-12-01", revision: String(responseVersion) } }],
      distribution: Array.from(key, (_, i) => [1,2,3,4,5].map((v) => Number(choices[i] === String(v)))),
    };
  };
  await page.route("**/qa-weekly-sheet.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: samplePhoto(sheet) }));
  let comment = ""; let version = 0;
  let reportUnavailable = false;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({ tenantCode: tenant, learning_features_enabled: true, isPlatformAdmin: false, display_name: "QA", is_active: true, feature_flags: {}, ui_config: {} });
    if (path === "/core/me/") return json({ id: 12, username: "qa-teacher", name: "QA 교사", is_staff: true, is_superuser: false, tenantRole: "teacher", must_change_password: false, first_login_guide_required: false });
    if (path === "/lectures/lectures/81/") return json(lecture);
    if (path === "/lectures/lectures/") return json([lecture]);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === "/lectures/sessions/82/") return json(session);
    if (path === "/lectures/sessions/82/schedules/") return json({ version: "qa", schedules: [], roster: [], unassigned_enrollment_ids: [] });
    if (path === "/homeworks/") return json({ count: 1, results: [homework] });
    if (path === "/homeworks/83/") return json(homework);
    if (path === "/homework/assignments/") return json({ items: [], selected_ids: [84] });
    if (path === "/results/admin/sessions/82/scores/") return json({ meta: { exams: [], homeworks: [] }, rows: [] });
    if (["/lectures/sections/", "/enrollments/", "/enrollments/session-enrollments/", "/staffs/currently-working/"].includes(path)) return json([]);
    if (path === "/submissions/submissions/homework/83/media/85/preview/") {
      if (failPreview) return json({ detail: "사진을 다시 열어 주세요." }, 503);
      return json({ url: origin + "/qa-weekly-sheet.svg", original_filename: "qa-sheet.svg", mime_type: "image/svg+xml" });
    }
    if (path === "/homeworks/83/weekly-omr/report/") {
      if (reportUnavailable) return json({ detail: "QA 조회 실패" }, 503);
      if(request.method() === "PUT"){
        const body=request.postDataJSON();
        expect(body.enrollment_id).toBe(84);
        expect(body.comment_version).toBe(version);
        if (version === 0) {
          comment = "다른 반 선생님의 안내";
          version++;
          reportUnavailable = true;
          return json({ detail: "QA 동시 수정" }, 409);
        }
        comment=body.comment; version++;
      } else expect(new URL(request.url()).searchParams.get("enrollment_id")).toBe("84");
      const correct = state().rows[0].response.correct;
      const percent = correct === null ? null : Math.round(correct * 1000 / 30) / 10;
      return json({ lecture_id: 81, lecture: lecture.title, week: 1, enrollment_id: 84,
        session_id:82, comment, comment_version:version, rounds:[{number:1,complete:true}],
        days: [{ homework_id: 83, day: 1, title: homework.title, count: 30, correct, personal_pct: percent, class_average_pct: percent, class_graded: 1 }],
        wrong: Array.from(choices).flatMap((choice, i) => choice === key[i] ? [] : [{ homework_id: 83, day: 1, number: i + 1, question_type: labels[i] }]),
        types: [{ question_type: labels[20], correct: 0, attempted: 1 }], weak_types: [labels[20]] });
    }
    if (path === "/homeworks/83/weekly-omr/") {
      if (request.method() === "PUT") {
        const body = request.postDataJSON();
        expect(body.revision).toBe(configVersion ? String(configVersion) : null);
        expect(body.answer_key).toHaveLength(30);
        expect(body.question_types).toHaveLength(30);
        expect(body.question_types[20]).toBe("빈칸");
        labels = body.question_types;
        key = body.answer_key; configVersion++;
      }
      if (request.method() === "PATCH") {
        const body = request.postDataJSON();
        expect(body).toEqual({ enrollment_id: 84, choices: sheet, revision: String(responseVersion), day_revision: String(configVersion) });
        if (failSave) { failSave = false; return json({ detail: "저장을 다시 시도해 주세요." }, 503); }
        choices = body.choices; responseVersion++;
      }
      return json(state());
    }
    return json({ count: 0, results: [] });
  });
  return {
    restorePreview: () => { failPreview = false; },
    restoreReport: () => { reportUnavailable = false; },
    saveElsewhere: () => { key = "5".repeat(30); configVersion++; },
  };
}

test.use({ serviceWorkers: "block" });
for (const width of [1366, 1100, 390]) {
  test(`@jsw-omr-photo-review 교사 30문항 사진 대조·채점·재채점 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const origin = await installPreviewOrigin(page, base);
    const special = width !== 1100;
    const score = special ? 28 : 30;
    const { restorePreview, restoreReport, saveElsewhere } = await seed(page, origin, { sheet: special ? withPhotoMarks : answers });
    async function openPolicy() {
      await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "QA 주간지 과제", exact: true })).toBeVisible({timeout: 30_000});
      await openAssessmentWorkAction(page, "policy", "settings");
    }
    await openPolicy();
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    await panel.getByLabel("OMR 정답").fill(answers);
    await panel.getByText("분석표에 사용할 문항 유형", { exact: true }).click();
    await panel.getByLabel("문항별 유형").fill([...Array(20).fill("주제"), "빈칸"].join("\n"));
    await panel.getByRole("button", { name: "Day OMR 등록" }).click();
    await expect(panel.getByText("Day 설정을 저장했습니다.")).toBeVisible();
    await panel.getByLabel("Day 달성 기준 (%)").fill("81");
    await panel.locator("summary").filter({ hasText: "QA 학생 · 사진 확인 대기" }).click();
    await panel.getByRole("button", { name: "OMR 사진 대조·채점" }).click();
    const dialog = page.getByRole("dialog", { name: "OMR 사진 대조·채점" });
    const save = dialog.getByRole("button", { name: "답안 확인·채점", exact: true });
    await expect(save).toBeDisabled();
    await expect(dialog.getByRole("alert")).toHaveText("사진을 다시 열어 주세요.");
    restorePreview();
    await dialog.getByRole("button", { name: "사진 다시 불러오기" }).click();
    const photo = dialog.getByRole("img", { name: "제출한 OMR 답안지" });
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: "사진 확대" }).click();
    await expect(dialog.getByRole("button", { name: "전체 보기" })).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "전체 보기" }).click();
    await dialog.getByText("답안 일괄 입력", { exact: true }).click();
    await dialog.getByLabel("문항 순서대로 1–5 입력").fill(withPhotoMarks);
    await expect(dialog.getByRole("button", { name: "선택지에 적용" })).toBeDisabled();
    await dialog.getByLabel("문항 순서대로 1–5 입력").fill("1" + answers.slice(1, 20) + "2" + answers.slice(21));
    await dialog.getByRole("button", { name: "선택지에 적용" }).click();
    await dialog.getByText("답안 일괄 입력", { exact: true }).click();
    if (width === 390) await dialog.getByRole("button", { name: "21–30번" }).click();
    const question = dialog.getByRole("group", { name: "21번 문항", exact: true });
    await expect(question.getByRole("radio", { name: "21번 선택지 2" })).toBeChecked();
    await question.getByRole("radio", { name: "21번 선택지 1" }).check();
    const blank = dialog.getByRole("radio", { name: "22번 무응답", exact: true });
    const multi = dialog.getByRole("radio", { name: "23번 복수표시", exact: true });
    const acknowledge = dialog.getByRole("checkbox", { name: /무응답 1개 · 복수표시 1개/ });
    if (special) {
      await blank.check();
      await multi.check();
      await expect(save).toBeDisabled();
      await acknowledge.check();
      await expect(save).toBeEnabled();
      await question.getByRole("radio", { name: "21번 선택지 2" }).check();
      await expect(acknowledge).not.toBeChecked();
      await expect(save).toBeDisabled();
      await question.getByRole("radio", { name: "21번 선택지 1" }).check();
      await acknowledge.check();
    } else await expect(acknowledge).toHaveCount(0);
    await expect(photo).toBeInViewport();
    await expect(question).toBeInViewport();
    if (width > 390) {
      const imageBox = await photo.boundingBox();
      const answersBox = await question.boundingBox();
      expect(imageBox!.x + imageBox!.width).toBeLessThanOrEqual(answersBox!.x + 1);
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: testInfo.outputPath(`weekly-omr-photo-review-${width}.png`), animations: "disabled" });
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveText("저장을 다시 시도해 주세요.");
    await expect(question.getByRole("radio", { name: "21번 선택지 1" })).toBeChecked();
    if (special) await expect(acknowledge).toBeChecked();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(panel).toContainText(`${score}/30 · 달성`);
    await expect(panel).toContainText("사진 채점 결과를 저장했습니다.");
    await expect(panel).toContainText("아직 저장하지 않은 Day 설정이 있습니다.");
    await expect(panel.getByLabel("Day 달성 기준 (%)")).toHaveValue("81");
    await page.reload();
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(panel).toContainText(`${score}/30 · 달성`);
    await panel.locator("summary").filter({ hasText: `QA 학생 · ${score}/30` }).click();
    await panel.getByRole("button", { name: "OMR 사진 대조·채점" }).click();
    await expect(dialog).toContainText("30 / 30문항 선택");
    if (width === 390) await dialog.getByRole("button", { name: "21–30번" }).click();
    await expect(question.getByRole("radio", { name: "21번 선택지 1" })).toBeChecked();
    if (special) {
      await expect(blank).toBeChecked();
      await expect(multi).toBeChecked();
      await expect(acknowledge).not.toBeChecked();
      await expect(save).toBeDisabled();
    }
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await panel.getByText("문항별 선택 분포와 정답률", { exact: true }).click();
    const item = panel.getByRole("row", { name: /^21번 / });
    await expect(item.getByRole("cell").last()).toHaveText("100%");
    if (special) {
      await expect(panel.getByRole("row", { name: /^22번 / }).getByRole("cell")).toHaveText(["0","0","0","0","0","1","0","0%"]);
      await expect(panel.getByRole("row", { name: /^23번 / }).getByRole("cell")).toHaveText(["0","0","0","0","0","0","1","0%"]);
      await expect(panel.getByRole("row", { name: /^24번 / }).getByRole("cell").last()).toHaveText("100%");
    }
    const answerField = panel.getByLabel("OMR 정답");
    const regrade = panel.getByRole("button", { name: "정답 저장·재채점" });
    const edited = answers.slice(0, 20) + "2" + answers.slice(21);
    await answerField.fill(edited);
    let release!: () => void;
    const saveDelay = new Promise<void>(resolve => { release = resolve; });
    let failed = false;
    await page.route("**/homeworks/83/weekly-omr/", async route => {
      if (route.request().method() !== "PUT" || failed) return route.fallback();
      failed = true;
      await saveDelay;
      return route.fulfill({ status: 503, json: { detail: "설정을 다시 저장해 주세요." } });
    });
    await regrade.click();
    try {
      await expect(answerField).toBeDisabled();
      await expect(panel.getByLabel("온라인 OMR 제출 허용")).toBeDisabled();
      await expect(panel.getByText("저장 중입니다…", { exact: true })).toBeVisible();
    } finally {
      release();
    }
    await expect(answerField).toBeEnabled();
    await expect(answerField).toHaveValue(edited);
    await expect(panel.getByRole("alert").filter({ hasText: "설정을 다시 저장" })).toBeVisible();
    saveElsewhere();
    await panel.getByRole("button", { name: "새로고침", exact: true }).click();
    await panel.getByText("최신 설정과 비교하기", { exact: true }).click();
    const diff = panel.getByRole("table", { name: "설정 차이" });
    await expect(diff.getByRole("row", { name: /^21번 정답/ }).getByRole("cell")).toHaveText(["2", "5"]);
    await expect(diff.getByRole("row", { name: /^5번 정답/ })).toHaveCount(0);
    await panel.getByLabel("Day 달성 기준 (%)").fill("90");
    await expect(diff.getByRole("row", { name: /달성 기준/ }).getByRole("cell")).toHaveText(["90", "80"]);
    await panel.getByLabel("Day 달성 기준 (%)").fill("80");
    await expect(diff.getByRole("row", { name: /달성 기준/ })).toHaveCount(0);
    await expect(regrade).toBeDisabled();
    await expect(answerField).toHaveValue(edited);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await diff.getByRole("row", { name: /^21번 정답/ }).scrollIntoViewIfNeeded();
    await panel.getByText("최신 설정과 비교하기", { exact: true }).evaluate(el => el.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: testInfo.outputPath(`jsw-conflict-${width}.png`), animations: "disabled" });
    await panel.getByRole("button", { name: "내 입력으로 편집 계속" }).click();
    await regrade.click();
    await expect(panel.getByText("최신 설정과 비교하기")).toHaveCount(0);
    await expect(panel).toContainText(`${score - 1}/30 · 달성`);
    await expect(item.getByRole("cell").last()).toHaveText("0%");
    await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
    await expect(panel).toContainText("Day 1 · 21번 · 빈칸");
    await panel.getByLabel(/차시별 코멘트/).fill("구문 분석을 다시 해 보세요.");
    await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
    await panel.getByText("Week 1 주간 분석표 · 코멘트 작성 중", { exact: true }).click();
    await expect(panel.getByLabel(/차시별 코멘트/)).toHaveValue("구문 분석을 다시 해 보세요.");
    await panel.getByRole("button", { name: "코멘트 저장" }).click();
    const reloadReport = panel.getByRole("button", { name: "분석표 다시 불러오기" });
    await expect(reloadReport).toBeVisible({ timeout: 15_000 });
    restoreReport();
    await reloadReport.click();
    await expect(panel.getByRole("alert").filter({ hasText: "다른 반 선생님의 안내" })).toBeVisible();
    await expect(panel.getByLabel(/차시별 코멘트/)).toHaveValue("구문 분석을 다시 해 보세요.");
    await panel.getByRole("button", { name: "내 수정본으로 계속" }).click();
    let finishComment!: () => void;
    const slowComment = new Promise<void>(resolve => { finishComment = resolve; });
    await page.route("**/homeworks/83/weekly-omr/report/", async route => {
      if (route.request().method() === "PUT") await slowComment;
      return route.fallback();
    });
    await panel.getByRole("button",{name:"코멘트 저장"}).click();
    try {
      await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
      await panel.getByText("Week 1 주간 분석표 · 코멘트 저장 중", { exact: true }).click();
      await expect(panel.getByLabel(/차시별 코멘트/)).toBeDisabled();
      await expect(panel.getByRole("button", { name: "저장 중…", exact: true })).toBeDisabled();
    } finally {
      finishComment();
    }
    await expect(panel).toContainText("학생과 학부모가 이 차시의 코멘트를 볼 수 있습니다.");
    await page.reload();
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(answerField).toHaveValue(edited);
    await answerField.fill("4".repeat(30));
    saveElsewhere();
    await panel.getByRole("button", { name: "새로고침", exact: true }).click();
    await panel.getByText("최신 설정과 비교하기", { exact: true }).click();
    await panel.getByRole("button", { name: "내 입력을 버리고 최신 설정 사용" }).click();
    await expect(answerField).toHaveValue("5".repeat(30));
    await answerField.fill(edited);
    await regrade.click();
    await expect(panel).toContainText(`${score - 1}/30 · 달성`);
    await panel.locator("summary").filter({ hasText: `QA 학생 · ${score - 1}/30` }).click();
    await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
    await expect(panel.getByLabel(/차시별 코멘트/)).toHaveValue("구문 분석을 다시 해 보세요.");
  });
}

test("학원플러스 일반 과제 설정은 전용 주간지를 요청하지 않는다", async ({ page }) => {
  const origin = await installPreviewOrigin(page, base, "hakwonplus.com");
  await seed(page, origin, { tenant: "hakwonplus" });
  const requests: string[] = [];
  page.on("request", r => { if (r.url().includes("/weekly-omr/")) requests.push(r.url()); });
  await page.goto(origin + path, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "QA 주간지 과제", exact: true })).toBeVisible({ timeout: 30_000 });
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.getByText("과제명", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "주간지 숙제 OMR" })).toHaveCount(0);
  expect(requests).toEqual([]);
});
