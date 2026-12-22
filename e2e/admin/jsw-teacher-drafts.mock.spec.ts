import { expect, test, type Page } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installWorkspaceReadApiStubs } from "../helpers/workspaceReadApiStubs";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const jobs = "/tools/teacher-drafts/jobs/";
const scores = "/workspace/lectures/9001/sessions/9002/scores";
const comments = "/results/admin/sessions/9002/exam/9101/parent-comments/";
const detail = "/results/admin/exams/9101/enrollments/9201/";
const student = { student_id: 9301, enrollment_id: 9201, student_name: "가상학생" };
const exam = { exam_id: 9101, title: "영어 진단", grading_mode: "mixed", manual_grading_method: "score",
  pass_score: 60, max_score: 100, choice_count: 1, essay_count: 1, objective_max_score: 80, subjective_max_score: 20 };
const lecture = { id: 9001, title: "영어반", color: "#2563eb", chip_label: "영" };
const session = { id: 9002, lecture: 9001, title: "첫 수업", order: 1, date: "2026-12-01" };
const original = "학생 원문 I goed home.";
const rubric = "시제와 철자를 각각 10점으로 채점";
const nextDay = new Date(Date.now() + 33 * 3600_000).toISOString().slice(0, 10);
const instruction = `${nextDay} 17:30부터 90분 영어실 8명`;

type Task = "feedback" | "grading" | "clinic";
test.use({ serviceWorkers: "block" });

async function install(page: Page, task: Task, width: number) {
  await page.setViewportSize({ width, height: 900 });
  const tenant = width === 390 ? "hakwonplus" : "jeongseongwon-lab";
  const academyName = width === 390 ? "학원플러스" : "정성원영어";
  const token = createLocalJwt(tenant);
  const origin = await installPreviewOrigin(page, base, width === 390 ? "hakwonplus.com" : undefined, { token, role: "teacher" });
  await page.addInitScript(({ token, tenant }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", tenant);
  }, { token, tenant });
  const state = {
    jobs: 0, locked: false, score: 0, writes: 0, lease: false,
    comment: { ...student, text: "기존 관찰", version: 2, history: [] },
    sessions: [] as Record<string, unknown>[],
    unexpected: [] as string[],
  };
  const jobIds = new Map<string, number>();
  await installWorkspaceReadApiStubs(page);
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, "");
    const method = req.method();
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === jobs && method === "POST") {
      const form = await new Response(new Uint8Array(req.postDataBuffer()!), {
        headers: { "content-type": req.headers()["content-type"] },
      }).formData();
      expect(form.get("task")).toBe(task);
      expect(form.get("privacy_confirmed")).toBe("true");
      if (task === "feedback") {
        const summary = String(form.get("assessment"));
        expect(summary).toContain("어법");
        expect(summary).toContain("복습할 문항 2");
        expect(summary).not.toMatch(/가상학생|학생 원문|goed|개인출처|기존 관찰|010-/);
      } else if (task === "grading") {
        expect(form.get("rubric")).toBe(rubric);
        expect(form.get("max_score")).toBe("20");
        expect((form.get("image") as Blob).size).toBeGreaterThan(0);
      } else {
        expect(form.get("instruction")).toBe(instruction);
      }
      const job_id = `80000000-0000-4000-8000-00000000000${++state.jobs}`;
      jobIds.set(job_id, state.jobs);
      return json({ status: "PENDING", job_id }, 202);
    }
    if (method === "GET" && path.startsWith(jobs)) {
      const id = path.slice(jobs.length, -1);
      expect(path).toBe(jobs + id + "/");
      expect(jobIds.has(id)).toBe(true);
      const data = task === "clinic"
        ? { text: `${nextDay} 17:30 · 영어실 · 90분 · 정원 8명`, date: nextDay, start_time: "17:30", duration_minutes: 90, location: "영어실", capacity: 8 }
        : task === "feedback" ? { text: "과거형 철자를 연습해 보세요." }
        : jobIds.get(id) === 1 ? { text: "사진을 확인해 주세요.", score: null, transcript: "", confidence: "low" }
        : { text: "시제는 맞지만 불규칙 변화에 주의해 주세요.", score: 10, transcript: "I goed home.", confidence: "high" };
      return json({ status: "DONE", job_id: id, result: { task, review_status: "teacher_review_required", ...data } });
    }

    if (path === "/results/admin/sessions/9002/score-draft/" && ["PUT", "GET"].includes(method)) {
      if (method === "PUT") {
        expect(req.postDataJSON().changes).toEqual([]);
        state.lease = true;
      }
      return json({ changes: [], active_editors: [], stale: false });
    }
    if (method === "POST" && path === "/results/admin/sessions/9002/score-draft/commit/") return json({ ok: true });
    if (task === "feedback" && method === "PUT" && path === comments + "9201/") {
      const { text, version } = req.postDataJSON();
      expect(version).toBe(state.comment.version);
      state.comment = { ...state.comment, text, version: version + 1 };
      state.writes++;
      return json(state.comment);
    }
    if (task === "grading" && method === "PATCH" && path === detail + "items/102/") {
      expect(state.lease).toBe(true);
      expect(req.headers()["x-score-session-id"]).toBe("9002");
      expect(req.postDataJSON()).toEqual({ score: 12 });
      state.score = req.postDataJSON().score;
      state.writes++;
      return json({ score: state.score });
    }
    if (task === "clinic" && method === "POST" && path === "/clinic/sessions/") {
      const created = { id: 701, participant_count: 0, booked_count: 0, ...req.postDataJSON() };
      state.sessions.push(created);
      state.writes++;
      return json(created, 201);
    }
    if (method !== "GET") {
      state.unexpected.push(`${method} ${path}`);
      return json({ detail: "예상하지 않은 변경" }, 405);
    }

    if (path === "/core/program/") return json({ tenantCode: tenant, display_name: academyName, is_active: true, learning_features_enabled: true, ui_config: {}, feature_flags: {} });
    if (path.startsWith("/core/og-meta/")) return json({ title: academyName });
    if (path === "/core/tenant-info/") return json({ id: width === 390 ? 1 : 12, code: tenant, name: academyName, pass_label: "통과", fail_label: "미통과" });
    if (path === "/core/me/") return json({ id: 12, username: "qa-teacher", name: "시험교사", tenantRole: "teacher",
      is_staff: true, linkedStudents: [], must_change_password: false });
    if (path === "/clinic/settings/") return json({ booking_mode: "fixed_slot", booking_interval_minutes: 60,
      booking_max_stay_minutes: 240, multi_slot_booking_default: false, auto_approve_booking: true });
    if (path === "/clinic/sessions/" || path === "/clinic/sessions/tree/") return json(state.sessions);
    if (path === "/clinic/sessions/notification-teachers/") return json([]);
    if (path === "/results/admin/clinic-targets/") return json([]);
    if (path === "/lectures/lectures/9001/") return json(lecture);
    if (path === "/lectures/lectures/") return json([lecture]);
    if (path === "/lectures/sessions/9002/") return json(session);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === "/lectures/sessions/9002/schedules/") return json({ version: "qa", schedules: [], roster: [student], unassigned_enrollment_ids: [9201] });
    if (path === "/lectures/attendance/") return json({ count: 1, results: [{ id: 201, enrollment_id: 9201, status: "PRESENT" }] });
    if (path === "/enrollments/session-enrollments/") return json({ count: 1, results: [{ id: 202, session: 9002, enrollment: 9201, ...student }] });
    if (path === "/lectures/sections/" || path === "/enrollments/") return json([]);
    if (path === "/results/admin/sessions/9002/scores/") return json({
      meta: { lecture_id: 9001, lecture_title: lecture.title, session_title: session.title, exams: [exam], homeworks: [] },
      rows: [{ ...student, attendance_status: "PRESENT", exams: [{ ...exam, attempt_count: 1, block: {
        score: 80 + state.score, max_score: 100, passed: true, clinic_required: false, is_locked: false,
        objective_score: 80, subjective_score: state.score, meta: {} } }], homeworks: [] }],
    });
    if (path === comments) return json({ items: [state.comment] });
    if (path === "/exams/9101/") return json({ ...exam, id: 9101, exam_type: "regular" });
    if (path === "/exams/9101/questions/") return json([
      { id: 101, number: 1, score: 80, kind: "choice" }, { id: 102, number: 2, score: 20, kind: "essay" },
    ]);
    if (path === "/results/admin/attempt-history/") return json({ attempts: [], max_score: 100 });
    if (path === "/results/admin/exams/9101/review-report/settings/") return json({
      enabled: true, version: 1, questions: [{ id: 101, label: "어법 | 개인출처 010-0000-0000" }],
    });
    if (path === detail) return json({
      target_type: "exam", target_id: 9101, enrollment_id: 9201, attempt_id: 13, total_score: 80 + state.score,
      max_score: 100, is_provisional: false, passed: true, correct_answers: { "101": "2", "102": "I went home." },
      edit_state: { can_edit: true, is_locked: false },
      score_shape: { ...exam, total_questions: 2, total_max_score: 100 },
      questions: [{ question_id: 101, number: 1, kind: "choice", max_score: 80 }, { question_id: 102, number: 2, kind: "essay", max_score: 20 }],
      items: [
        { question_id: 101, question_number: 1, question_kind: "choice", is_editable: false, answer: "2", is_correct: true, score: 80, max_score: 80 },
        { question_id: 102, question_number: 2, question_kind: "essay", is_editable: !state.locked, answer: original, is_correct: false, score: state.score, max_score: 20 },
      ],
    });
    return route.fallback();
  });
  return { origin, state };
}

async function generate(page: Page) {
  const consent = page.getByRole("checkbox", { name: /개인정보/ });
  const generateButton = page.getByRole("button", { name: "초안 만들기", exact: true });
  await expect(generateButton).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await generateButton.click();
}

async function fits(page: Page) {
  const original = page.viewportSize()!;
  const dialog = page.getByRole("dialog", { name: /^AI .*Beta/ });
  await expect(dialog).toHaveCSS("opacity", "1");
  const action = dialog.getByRole("button", { name: /^(초안 만들기|점수 저장하기|입력란에 적용)$/ });
  for (const width of [original.width, original.width === 390 ? 1366 : 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath(`teacher-ai-${original.width}-${width}.png`) });
  }
  await page.setViewportSize(original);
}

test("AI 피드백 1366px · 성적 자료 최소화, 기존 관찰 보존과 명시적 공개", async ({ page }) => {
  const { origin, state } = await install(page, "feedback", 1366);
  await page.goto(origin + scores, { waitUntil: "domcontentloaded" });
  const open = async () => {
    const trigger = page.getByRole("button", { name: "영어 진단 작업 선택", exact: true });
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await trigger.click();
    await page.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
  };
  await open();
  const row = page.locator(".parent-comment-row").filter({ hasText: student.student_name });
  const button = row.getByRole("button", { name: /AI 피드백/ });
  await expect(button).toContainText(/Beta/i);
  await button.click();
  const summary = page.getByRole("textbox", { name: "성적 요약", exact: true });
  await expect(summary).toHaveValue(/어법.*응답 2.*정답 2/);
  await expect(summary).not.toHaveValue(/가상학생|개인출처|학생 원문|goed|기존 관찰|010-/);
  await fits(page);
  expect(state.jobs).toBe(0);
  await generate(page);
  const review = page.getByRole("textbox", { name: "검토할 초안", exact: true });
  await expect(review).toHaveValue("과거형 철자를 연습해 보세요.");
  await review.fill("틀린 동사의 과거형을 두 번씩 써 봅시다.");
  await page.getByRole("button", { name: "입력란에 적용" }).click();
  const combined = "기존 관찰\n\n틀린 동사의 과거형을 두 번씩 써 봅시다.";
  await expect(row.getByRole("textbox")).toHaveValue(combined);
  expect(state.writes).toBe(0);
  await row.getByRole("button", { name: "학부모에게 공개" }).click();
  // Saving refetches the roster. Wait for its second, temporary status to clear.
  await expect(row.getByRole("status")).toHaveText(["학부모에게 공개했습니다."]);
  await expect(button).toBeEnabled();
  expect(state.comment).toMatchObject({ text: combined, version: 3 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await open();
  await expect(row.getByRole("textbox")).toHaveValue(combined);
  expect(state).toMatchObject({ jobs: 1, writes: 1, unexpected: [] });
});

test("AI 서술형 채점 1100px · 판독 실패 후 재검토하고 원본 답안을 지켜 점수만 저장", async ({ page }) => {
  const { origin, state } = await install(page, "grading", 1100);
  await page.goto(origin + scores + "?reviewExam=9101&reviewEnrollment=9201", { waitUntil: "domcontentloaded" });
  const drawer = page.locator(".srd-modal");
  const edit = drawer.getByRole("button", { name: "성적 수정", exact: true });
  await expect(edit).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByRole("button", { name: /AI 서술형 채점/ })).toHaveCount(0);
  await edit.click();
  const row = drawer.locator(".srd-edit__essay-row");
  const score = row.getByRole("spinbutton", { name: "2번 서술형 점수" });
  await expect(score).toHaveValue("0");
  await expect(drawer.locator(".srd-edit__choice-row").getByRole("button", { name: /AI 서술형 채점/ })).toHaveCount(0);
  await row.getByRole("button", { name: /AI 서술형 채점/ }).click();
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800; canvas.height = 600;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, 800, 600);
    ctx.fillStyle = "black"; ctx.font = "36px sans-serif"; ctx.fillText("I goed home.", 50, 120);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByLabel("답안 사진", { exact: true }).setInputFiles({
    name: "answer.png", mimeType: "image/png", buffer: Buffer.from(data, "base64"),
  });
  const criteria = page.getByLabel(/^채점 기준/);
  await criteria.fill(rubric);
  await generate(page);
  const restart = page.getByRole("button", { name: "다시 작성", exact: true });
  const save = page.getByRole("button", { name: "점수 저장하기", exact: true });
  await expect(restart).toBeVisible();
  await expect(page.getByText(/채점을 보류했습니다/)).toBeVisible();
  await expect(save).toHaveCount(0);
  expect(state.writes).toBe(0);
  await restart.click();
  await expect(criteria).toHaveValue(rubric);
  await generate(page);
  const reviewed = page.getByLabel(/^확인한 점수/);
  await expect(reviewed).toHaveValue("10");
  const preview = page.getByRole("group", { name: "답안 사진 미리보기" });
  await page.getByRole("button", { name: "사진 확대", exact: true }).click();
  await expect.poll(() => preview.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(100);
  await page.getByRole("button", { name: "사진 축소", exact: true }).click();
  await expect.poll(() => preview.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await reviewed.fill("21");
  await expect(save).toBeDisabled();
  await reviewed.fill("12");
  await expect(save).toBeEnabled();
  await fits(page);
  expect(state.writes).toBe(0);
  await save.click();
  await expect.poll(() => state.score).toBe(12);
  await expect(row.getByRole("textbox")).toHaveValue(original);
  await drawer.getByRole("button", { name: "완료", exact: true }).click();
  await expect(edit).toBeVisible();
  state.locked = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await edit.click();
  await expect(score).toHaveValue("12");
  await expect(row.getByRole("textbox")).toHaveValue(original);
  await expect(row.getByRole("button", { name: /AI 서술형 채점/ })).toHaveCount(0);
  expect(state).toMatchObject({ jobs: 2, writes: 1, unexpected: [] });
});

test("AI 일정 390px · 초안 적용 후 최종 확인해야 클리닉을 생성한다", async ({ page }) => {
  const { origin, state } = await install(page, "clinic", 390);
  const schedule = origin + "/workspace/clinic/schedule";
  await page.goto(schedule + "?create=1&date=" + nextDay, { waitUntil: "domcontentloaded" });
  const modal = page.getByRole("dialog", { name: "클리닉 만들기", exact: true });
  await expect(modal).toBeVisible({ timeout: 30_000 });
  await modal.getByRole("button", { name: /시간지정 클리닉/ }).click();
  await modal.getByRole("button", { name: /AI 일정/ }).click();
  await page.getByLabel("일정 요청", { exact: true }).fill(instruction);
  await generate(page);
  const apply = page.getByRole("button", { name: "입력란에 적용" });
  await expect(apply).toBeEnabled();
  await fits(page);
  await apply.click();
  await expect(modal.getByPlaceholder("장소 / 룸")).toHaveValue("영어실");
  await expect(modal.locator(".clinic-capacity-stepper__value")).toHaveText("8");
  await modal.getByRole("button", { name: /^클리닉 만들기/ }).click();
  const confirmation = page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" });
  await expect(confirmation).toContainText("17:30–19:00");
  await expect(confirmation).toContainText("영어실");
  expect(state.writes).toBe(0);
  await confirmation.getByRole("button", { name: "확인하고 만들기" }).click();
  await expect(modal).toBeHidden();
  expect(state.sessions).toMatchObject([{ date: nextDay, start_time: "17:30:00", duration_minutes: 90,
    location: "영어실", max_participants: 8, booking_mode: "fixed_slot" }]);
  await page.goto(schedule + "?date=" + nextDay, { waitUntil: "domcontentloaded" });
  const card = page.getByRole("article").filter({ hasText: "영어실" });
  await expect(card).toContainText("17:30–19:00");
  await expect(card).toContainText("0/8");
  await card.getByRole("button", { name: /일정 수정/ }).click();
  const editor = page.getByRole("dialog", { name: "클리닉 일정 수정" });
  await expect(editor.getByPlaceholder("장소 / 룸")).toHaveValue("영어실");
  await expect(editor.getByRole("button", { name: /AI 일정/ })).toHaveCount(0);
  expect(state).toMatchObject({ jobs: 1, writes: 1, unexpected: [] });
});

test("일반 학원 AI 피드백은 정성원영어 시험 설정을 불러오지 않는다", async ({ page }) => {
  const { origin } = await install(page, "feedback", 390);
  const settings: string[] = [];
  page.on("request", request => { if (request.url().includes("/review-report/")) settings.push(request.url()); });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(origin + scores, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "영어 진단 작업 선택", exact: true }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
  await page.locator(".parent-comment-row").filter({ hasText: student.student_name }).getByRole("button", { name: /AI 피드백/ }).click();
  const summary = page.getByRole("textbox", { name: "성적 요약", exact: true });
  await expect(summary).toHaveValue(/응답 2.*정답 2/);
  await expect(summary).not.toHaveValue(/어법|개인출처/);
  expect(settings).toEqual([]);
});
