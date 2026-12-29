import { expect, test, type Page } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { readThirtyDetails } from "../../src/app_admin/domains/results/components/readThirty";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const studentUrl = "/student/exams/83/result";
const teacherUrl = "/workspace/lectures/81/sessions/82/exams?examId=83&examTab=results";
const exam = { id: 83, title: "QA 실전 시험", exam_type: "regular", grading_mode: "choice", max_score: 100, pass_score: 65,
  total_questions: 2, is_active: true, sessions: [82], status: "OPEN", student_results_published: true };
const session = { id: 82, lecture: 81, title: "QA 차시", order: 2, session_type: "REGULAR", date: "2026-12-01" };
const lecture = { id: 81, title: "QA 강의", name: "QA", is_active: true, subject: "ENGLISH" };
const cohort = { count: 4, rate: 75 };

async function install(page: Page, role: "student" | "teacher", hostname?: string) {
  const tenant = hostname === "hakwonplus.com" ? "hakwonplus" : "jeongseongwon-lab";
  const token = createLocalJwt(tenant);
  const origin = await installPreviewOrigin(page, base, hostname, { token, role });
  let version = 0, label = "", enabled = false, conflict = true, failRead = true;
  let published = true, reports = 0;
  await page.addInitScript(({ token, code }) => {
    localStorage.setItem("access", token); localStorage.setItem("refresh", token); localStorage.setItem("tenant_code", code);
  }, { token, code: tenant });
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({ tenantCode: tenant, learning_features_enabled: true, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} });
    if (path === "/core/me/") return json({ id: 12, username: "qa-viewer", name: "QA", tenantRole: role, linkedStudents: [], is_staff: role === "teacher", must_change_password: false });
    if (path === "/student/me/") return json({ id: 12, name: "QA 학생", ps_number: "QA" });
    if (path === "/student/results/me/exams/83/") return json({ exam_id: 83, student_results_published: published, total_score: 50, max_score: 100, is_pass: false, items: [], answers_visible: false });
    if (path === "/lectures/lectures/81/") return json(lecture);
    if (path === "/lectures/lectures/") return json([lecture]);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === "/lectures/sessions/82/") return json(session);
    if (path === "/lectures/sessions/82/schedules/") return json({ version: "qa", schedules: [], roster: [], unassigned_enrollment_ids: [] });
    if (path === "/results/admin/sessions/82/exams/") return json([{ exam_id: exam.id, title: exam.title, allow_retake: false, max_attempts: 1 }]);
    if (path === "/results/admin/sessions/82/exams/summary/") return json({ exams: [{ exam_id: exam.id, title: exam.title, max_score: 100, participant_count: 1 }] });
    if (path === "/exams/") return json({ results: [exam], count: 1 });
    if (path === "/exams/83/" || path === "/exams/83/structure/ensure/") return json({...exam, segmentation_status: "none", can_edit_structure:true, structure_owner_id:83});
    if (path === "/exams/83/enrollments/") return json({ items: [], selected_ids: [84] });
    if (path === "/exams/83/questions/" || path === "/exams/83/assets/") return json([]);
    if (path === "/exams/83/lecture-assignments/") return json({ assignments: [], total_selected_count: 1 });
    if (path === "/results/admin/exams/83/results/") return json([{ enrollment_id: 84, student_name: "QA 학생", final_score: 50, ranking_score: 50, result_status: "DONE" }]);
    if (path === "/results/admin/exams/83/questions/") return json([]);
    if (path === "/results/admin/exams/83/manual-grading/") return json({ exam_id: 83, grading_mode: "choice",
      manual_grading_method: "score", questions: [{ id: 901, number: 1, kind: "choice", score: 10 }], rows: [] });
    if (path === "/results/admin/exams/83/analysis-insights/") return json({ trends: [], score_summary: { distribution_counts: [0, 0, 1, 0, 0] }, scored_count: 0 });
    if (path === "/results/admin/exams/83/review-report/settings/") {
      expect(role).toBe("teacher");
      if (req.method() === "PUT") {
        const body = req.postDataJSON();
        if (conflict) { conflict = false; version++; return json({ detail: "다른 곳에서 설정을 변경했습니다." }, 409); }
        expect(body.version).toBe(version); label = body.questions[0].label; enabled = body.enabled; version++;
      }
      return json({ version, enabled, questions: [{ id: 901, number: 1, points: 10, label }] });
    }
    if (path.includes("/review-report/")) {
      expect(path).toBe(role === "teacher" ? "/results/admin/exams/83/review-report/84/" : "/results/me/exams/83/review-report/");
      reports++;
      if (failRead) return json({ detail: "QA 조회 지연" }, 503);
      return json({ status: "ready", student_name: "QA 학생", lecture: lecture.title, school: "QA 학교", exam: exam.title,
        rounds: [{number:1,complete:false},{number:2,complete:true}], trends: [1, 2].map(n => ({ exam_id: n, round: n, title: `QA 시험 ${n}`, score: 50, max_score: 100, rate: 50, class: cohort, school: { count: null, rate: null } })),
        questions: [false, true, null].map((correct, i) => ({
          number: i + 1, label: i ? "독해" : label || "어법", points: 10, correct, class: cohort, school: { count: null, rate: null },
        })),
        types: [{ label: label || "어법", attempted: 1, correct: 0, cumulative_correct: 1, cumulative_attempted: 2 }] });
    }
    if (["/lectures/sections/", "/enrollments/", "/enrollments/session-enrollments/", "/staffs/currently-working/"].includes(path)) return json([]);
    return json({ results: [], count: 0 });
  });
  return { origin, restore: () => { failRead = false; }, hide: () => { published = false; }, reports: () => reports };
}

test.use({ serviceWorkers: "block" });
for (const width of [1366, 1100, 390]) {
  for (const role of ["teacher", "student"] as const) {
    test(`@jsw-real-exam-report ${role} 확정 회차·문항 분석과 인쇄 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 850 });
      const fixture = await install(page, role);
      if (role === "teacher") {
        await page.route("**/exams/83/results/**", route => route.fulfill({ json: [
          { enrollment_id: 84, student_name: "QA 학생", lecture_title: "QA 강의", final_score: 50, ranking_score: 50, result_status: "DONE" },
          { enrollment_id: 85, student_name: "QA 학생", lecture_title: "QA 강의", final_score: 50, ranking_score: 50, result_status: "DONE" },
        ] }));
      }
      const url = fixture.origin + (role === "teacher" ? teacherUrl : studentUrl);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const panel = page.getByRole("region", { name: "실모 분석표" });
      const open = async () => {
        await expect(panel).toBeVisible({ timeout: 30_000 });
        await panel.getByRole("button", { name: role === "teacher" ? "실모 분석표" : "내 실모 분석표", exact: true }).click();
      };
      await open();
      if (role === "teacher") {
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        const label = panel.getByLabel("1번 유형");
        await label.fill("구문 해석");
        await panel.getByRole("checkbox").check();
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        await expect(panel.getByText("작성 중인 문항 유형이 있습니다.")).toBeVisible();
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        await panel.getByRole("button", { name: "실모 분석표", exact: true }).click();
        await open();
        await expect(label).toHaveValue("구문 해석");
        await expect(panel.getByRole("checkbox")).toBeChecked();
        await panel.getByRole("button", { name: "유형 설정 저장" }).click();
        await expect(panel.getByRole("alert")).toContainText("다른 곳에서");
        await expect(label).toHaveValue("구문 해석");
        await panel.getByRole("button", { name: "내 입력을 버리고 최신 설정 불러오기" }).click();
        await expect(label).toHaveValue("");
        await label.fill("구문 해석");
        await panel.getByRole("checkbox").check();
        await panel.getByRole("button", { name: "유형 설정 저장" }).click();
        await expect(panel).toContainText("분석표 설정을 저장했습니다.");
        await page.reload(); await open();
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        await expect(panel.getByLabel("1번 유형")).toHaveValue("구문 해석");
        await expect(panel.getByRole("checkbox")).toBeChecked();
        const choices = panel.getByLabel("분석할 학생");
        await expect(choices.locator("option")).toHaveText(["학생 선택", "QA 학생 · 수강번호 84 · QA 강의", "QA 학생 · 수강번호 85 · QA 강의"]);
        await choices.selectOption("84");
      }
      await expect(panel.getByRole("alert")).toContainText("실모 분석표를 불러오지 못했습니다.");
      fixture.restore();
      await panel.getByRole("button", { name: "분석표 다시 불러오기" }).click();
      const report = panel.getByRole("article", { name: "개인 실모 분석표" });
      await expect(report).toContainText("QA 학생 · QA 실전 시험");
      await expect(report.getByLabel("1회차 · 미응시")).toBeVisible();
      await expect(report.getByLabel("2회차 · 응시 · 최근")).toBeVisible();
      await expect(report).toContainText(/집중 복습 유형.*누적 오답 1\/2문항/);
      await expect(report.getByRole("row", { name: /2차시/ })).toContainText("75% (4명)");
      await expect(report.getByRole("row", { name: /1번/ })).toContainText(role === "teacher" ? "구문 해석" : "어법");
      await expect(report.getByRole("row", { name: /3번/ })).toContainText("미기록");
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.evaluate(() => { window.print = () => {}; });
      await panel.getByRole("button", { name: "실모 분석표 인쇄·PDF 저장" }).click();
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("article", { name: "개인 실모 분석표" })).toHaveCount(1);
      const grading = page.getByRole("table", { name: /^문항 채점표 / });
      await expect(grading.locator("tbody tr td:first-child").filter({ hasText: /\d/ })).toHaveText(["1", "2", "3"]);
      await expect(grading.locator("tbody tr td:nth-child(2)").filter({ hasText: /\S/ })).toHaveText(["오답", "정답", "미기록"]);
      await grading.first().screenshot({ path: testInfo.outputPath(`jsw-marks-${role}-${width}.png`), animations: "disabled" });
      if (width === 1366) {
        const pdf = await page.pdf({ format: "A4", printBackground: true, path: testInfo.outputPath("synthetic-exam-report.pdf") });
        expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
      }
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      if (role === "student") {
        fixture.hide(); await page.reload();
        await expect(page.getByText("성적 공개 전입니다.")).toBeVisible();
        await expect(panel).toHaveCount(0);
      }
    });
  }
}

test("@jsw-real-exam-report 일반 호스트에는 분석표와 추가 API가 없다", async ({ page }) => {
  const fixture = await install(page, "student", new URL(base).host);
  await page.goto(fixture.origin + studentUrl);
  await expect(page.getByText("50 / 100점", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "실모 분석표" })).toHaveCount(0);
  expect(fixture.reports()).toBe(0);
});

test("정성원 30문항 OMR 네 방향의 문항 순서와 불확실한 표시, 기준점 손상", () => {
  const answers = Array.from("15243351242531412453" + "3215451234");
  function sheet(turn: number, mode: "clean" | "uncertain" | "noCorner" | "noHeader") {
    const [width, height] = turn % 2 ? [651, 940] : [940, 651];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    function rect(x: number, y: number, w: number, h: number, shade = 0) {
      for (let i = 0; i < Math.abs(w); i++) for (let j = 0; j < Math.abs(h); j++) {
        const u = x + Math.min(w, 0) + i, v = y + Math.min(h, 0) + j;
        const [px, py] = [[u, v], [650 - v, u], [939 - u, 650 - v], [v, 939 - u]][turn];
        const offset = 4 * (py * width + px);
        data.fill(shade, offset, offset + 3);
      }
    }
    for (const x of [35, 906]) for (const y of [27, 625]) {
      if (mode === "noCorner" && x === 906 && y === 625) continue;
      const dx = x === 35 ? 1 : -1, dy = y === 27 ? 1 : -1;
      rect(x, y, dx * 20, dy * 10);
      rect(x, y, dx * 10, dy * 20);
    }
    if (mode !== "noHeader") {
      for (const x of [96,115,134,152,187,206,224,243,308,323,337,352,367,424,439,453,468,483]) rect(x-4,50,9,9);
    }
    const uncertain = mode === "uncertain";
    answers.forEach((choice, i) => {
      if (uncertain && i === 20) return;
      const xs = i < 20 ? [308,323,337,352,367] : [424,439,453,468,483];
      const top = Math.round(137 + 23.637 * (i % 20));
      rect(xs[Number(choice) - 1] - 5, top, 11, 11, uncertain && i === 0 ? 224 : 0);
      if (uncertain && i === 12) rect(xs[4] - 5, top, 11, 11, 217);
      if (uncertain && (i === 19 || i === 29)) rect(xs[0] - 5, top, 11, 11, i === 19 ? 0 : 205);
    });
    return { width, height, data, colorSpace: "srgb" as const };
  }
  for (const turn of [0, 1, 2, 3]) {
    expect(readThirtyDetails(sheet(turn, "clean")).choices).toEqual(answers);
    const review = readThirtyDetails(sheet(turn, "uncertain"));
    expect(review.rotation).toBe((360 - turn * 90) % 360);
    expect(review.choices).toEqual(answers.map((value, i) => [0, 12, 19, 20, 29].includes(i) ? "" : value));
    expect(review.rows).toHaveLength(30);
  }
  expect(() => readThirtyDetails(sheet(0, "noCorner"))).toThrow(/모서리/);
  expect(() => readThirtyDetails(sheet(1, "noHeader"))).toThrow(/기준점/);
});

for (const width of [1366, 390]) for (const special of [false, true]) {
  const scenario = special ? "무응답·복수표시와 정답 변경" : "빈칸 수정·대조 후 확정";
  test(`정성원 30문항 OMR ${scenario} ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    const fixture = await install(page, "teacher");
    const questions = Array.from({ length: 30 }, (_, i) => ({ id: i + 901, number: i + 1, question_kind: width === 390 ? null : "choice", score: 3 }));
    let choiceCount = special ? 30 : 29;
    let revision = "v1";
    await page.route("**/exams/83/omr/defaults/", route => route.fulfill({json:{mc_count:choiceCount}}));
    const answers = Object.fromEntries(questions.map(q => [q.id, "1"]));
    const { default: ExcelJS } = await import("exceljs");
    const roster = new ExcelJS.Workbook();
    roster.addWorksheet("QA").addRows([
      ["수강등록ID", "학교", "이름", "학부모연락처", "학생연락처", "강의"],
      [84, "QA 학교", "QA 학생", "", "", "QA 강의"],
    ]);
    const bytes = Buffer.from(await roster.xlsx.writeBuffer());
    await page.route("**/exams/83/result-import/template/", route => route.fulfill({ body: bytes }));
    await page.route("**/api/v1/exams/83/questions/", route => route.fulfill({ json: questions }));
    await page.route("**/exams/answer-keys/?exam=83", route => route.fulfill({ json: [{ exam: 83, id: 1, answers, updated_at: revision }] }));
    let applied = 0, previews = 0;
    await page.route("**/exams/83/result-import/", async route => {
      const req = route.request();
      const data = await new Response(new Uint8Array(req.postDataBuffer()!), {
        headers: { "content-type": req.headers()["content-type"] },
      }).formData();
      const file = data.get("file") as File;
      expect(file.name).toBe("정성원_모의고사_30문항.xlsx");
      const result = new ExcelJS.Workbook();
      await result.xlsx.load(Buffer.from(await file.arrayBuffer()));
      const marks = questions.map(({number}) => number === 1 || (special && number === 22) ? "X" : "O");
      expect(result.worksheets[0].getRow(2).values).toEqual([undefined, 84, "응시", ...marks]);
      const apply = data.get("apply") === "true";
      if (apply) applied++; else previews++;
      await route.fulfill({json:{applied:apply, matched_count:1, question_count:30, errors:[], rows:[], worksheet_names:["QA"]}});
    });
    await page.goto(fixture.origin + teacherUrl, { waitUntil: "domcontentloaded" });
    const grading = page.getByText("30문항 OMR · 엑셀 채점", { exact: true });
    await expect(grading).toBeVisible({ timeout: 30_000 });
    await grading.click();
    await page.getByRole("button", { name: "정성원 모의고사 OMR 읽기" }).click();
    const scan = await page.evaluate(({ special, sideways }) => {
      const c = document.createElement("canvas");
      c.width = 940; c.height = 651;
      const g = c.getContext("2d")!;
      g.fillStyle = "white"; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "black";
      for (const x of [35, 906]) for (const y of [27, 625]) {
        const dx = x === 35 ? 1 : -1, dy = y === 27 ? 1 : -1;
        g.fillRect(x,y,dx*20,dy*10); g.fillRect(x,y,dx*10,dy*20);
      }
      for (const x of [96,115,134,152,187,206,224,243,308,323,337,352,367,424,439,453,468,483]) g.fillRect(x-4,50,9,9);
      for (let i=0;i<30;i++) if (!special || i !== 21) g.fillRect(i<20 ? 303 : 419,137+23.637*(i%20),11,11);
      g.fillRect(318,137,11,11);
      if (sideways) {
        const rotated = document.createElement("canvas");
        rotated.width=c.height; rotated.height=c.width;
        const ctx=rotated.getContext("2d")!;
        ctx.translate(rotated.width, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(c, 0, 0);
        return rotated.toDataURL().split(",")[1];
      }
      return c.toDataURL().split(",")[1];
    }, {special, sideways: special && width === 390});
    await page.getByLabel("30문항 OMR 스캔").setInputFiles({name:"qa.png", mimeType:"image/png",buffer:Buffer.from(scan,"base64")});
    await expect(page.getByText(`빈칸·중복 등 확인할 문항 ${special ? 2 : 1}개`)).toBeVisible();
    await page.getByLabel("답안지의 학생").selectOption("84");
    const preview = page.getByRole("button",{name:"대조 완료 · 채점 미리보기"});
    await expect(preview).toBeDisabled();
    const first = page.getByLabel("1번 답안", {exact:true});
    await expect(first).toHaveValue("");
    const check = page.getByRole("checkbox",{name:/무응답 1개 · 복수표시 1개/});
    if (special) {
      const blank = page.getByLabel("22번 답안", {exact:true});
      await expect(blank).toHaveValue("");
      await page.getByRole("button",{name:"확인·수정만 보기 (2)"}).click();
      const crops = page.getByRole("img", {name:/^원본 \d+번 답란$/});
      await expect(crops).toHaveCount(2);
      const ink = await crops.evaluateAll(nodes => nodes.map(node => {
        const c = node as HTMLCanvasElement;
        const pixels = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        return { upright:c.width > c.height, dark:pixels.some((v, i) => i%4 === 0 && v < 100 && pixels[i+3] === 255) };
      }));
      expect(ink).toEqual([{upright:true,dark:true},{upright:true,dark:false}]);
      await first.selectOption({label:"복수표시"});
      await expect(preview).toBeDisabled();
      await blank.selectOption({label:"무응답"});
      await expect(preview).toBeDisabled();
      await check.check();
      await expect(preview).toBeEnabled();
      await page.getByRole("button",{name:"전체 보기", exact:true}).click();
      const second = page.getByLabel("2번 답안", {exact:true});
      await second.selectOption("3");
      await expect(page.getByText("판독 1 → 수정")).toBeVisible();
      await expect(check).not.toBeChecked();
      await second.selectOption("1");
      await expect(preview).toBeDisabled();
      await check.check();
      await page.screenshot({path:testInfo.outputPath(`thirty-review-${width}.png`),animations:"disabled"});
    } else await first.selectOption("2");
    const toggleScan = page.getByRole("button", { name: "정성원 모의고사 OMR 읽기" });
    await toggleScan.click();
    await expect(first).toBeHidden();
    await toggleScan.click();
    await expect(first).toHaveValue(special ? "*" : "2");
    await grading.click();
    await expect(first).toBeHidden();
    await grading.click();
    await expect(first).toHaveValue(special ? "*" : "2");
    await expect(page.getByLabel("답안지의 학생")).toHaveValue("84");
    await page.getByLabel("30문항 OMR 스캔").setInputFiles({
      name: "damaged.png", mimeType: "image/png", buffer: Buffer.from("invalid image"),
    });
    await expect(page.getByRole("alert").filter({ hasText: "기존 답안지와 수정 내용은 유지했습니다." })).toBeVisible();
    await expect(page.getByLabel("답안지의 학생")).toHaveValue("84");
    await expect(first).toHaveValue(special ? "*" : "2");
    if (special) await expect(check).toBeChecked();
    await expect(preview).toBeEnabled();
    if (!special && width === 390) {
      await preview.click();
      await expect(page.getByText("1~30번 객관식 문항과 정답을 먼저 등록하세요.")).toBeVisible();
      expect(previews).toBe(0);
      choiceCount = 30;
    }
    await preview.click();
    const confirm = page.getByRole("button",{name:"1명 결과 반영"});
    await expect(confirm).toBeEnabled();
    expect(previews).toBe(1);
    expect(applied).toBe(0);
    if (special) {
      revision = "v2";
      await confirm.click();
      await expect(page.getByRole("alert").filter({hasText:"정답이 변경됐습니다."}).first()).toBeVisible();
      expect(applied).toBe(0);
      await page.getByRole("button",{name:"파일 변경", exact:true}).click();
      await expect(check).not.toBeChecked();
      await expect(preview).toBeDisabled();
      await check.check();
      await preview.click();
      await expect(confirm).toBeEnabled();
      expect(previews).toBe(2);
    }
    await confirm.click();
    await expect(page.getByText("채점 결과를 반영했습니다",{exact:true})).toBeVisible();
    expect(applied).toBe(1);
    await page.getByRole("button", { name: "다른 파일 선택", exact: true }).click();
    await toggleScan.click();
    await expect(first).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

for (const width of [1366, 390]) {
  test(`성적 엑셀 전체 명단과 기존 결과 갱신만 미리보기 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const fixture = await install(page, "teacher");
    const rows = Array.from({ length: 21 }, (_, index) => ({
      enrollment_id: 100 + index, student_name: `가상학생 ${index + 1}`, lectures: [],
      correct_count: 20, wrong_questions: [1,2,3,4,5,6,7,8,9,30], review_questions: [1,2,3,4,5,6,7,8,30],
      total_score: 60, max_score: 90, will_overwrite: index === 20, is_not_submitted: false,
    }));
    const requests: string[] = [];
    await page.route("**/exams/83/result-import/", async route => {
      const request = route.request();
      const data = await new Response(new Uint8Array(request.postDataBuffer()!), {
        headers: { "content-type": request.headers()["content-type"] },
      }).formData();
      const applying = data.get("apply") === "true";
      requests.push(applying ? "apply" : "preview");
      await route.fulfill({ json: {
        applied: applying, matched_count: rows.length, question_count: 30, errors: [], rows,
        overwrite_count: 1, worksheet_names: ["QA"],
      } });
    });
    await page.goto(fixture.origin + teacherUrl, { waitUntil: "domcontentloaded" });
    const name = "30문항 OMR · 엑셀 채점";
    await page.getByText(name, { exact: true }).click();
    const region = page.getByRole("region", { name, exact: true });
    await region.locator('input[type="file"]').setInputFiles({
      name: "성적.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from("synthetic data"),
    });
    const displayed = region.locator("tbody tr");
    await expect(displayed).toHaveCount(20);
    await region.getByRole("button", { name: "다음 학생" }).click();
    await expect(displayed).toHaveCount(1);
    await expect(displayed).toContainText("가상학생 21");
    await region.getByText("10개 문항", { exact: true }).click();
    await region.getByText("9개 문항", { exact: true }).click();
    await expect(displayed.locator("details[open]")).toHaveText([/8, 9, 30/, /8, 30/]);
    await region.getByRole("button", { name: "이전 학생" }).click();
    await region.getByRole("checkbox", { name: /기존 결과 갱신만 보기/ }).check();
    await expect(displayed).toHaveCount(1);
    await expect(displayed).toContainText("가상학생 21");
    await expect(region.getByText(/전체 21명에게 반영됩니다/)).toBeVisible();
    expect(requests).toEqual(["preview"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await region.getByRole("button", { name: "21명 결과 반영" }).click();
    await expect(region.getByText("채점 결과를 반영했습니다", { exact: true })).toBeVisible();
    expect(requests).toEqual(["preview", "apply"]);
  });

  test("문제지 자동 분류와 직접 자르기 선택·저장 " + width + "px", async ({page}) => {
    const { openAssessmentWorkAction } = await import("../helpers/openAssessmentWorkAction");
    await page.setViewportSize({width,height:880});
    const fixture = await install(page, "teacher", width === 390 ? "hakwonplus.com" : undefined);
    const questions = [1,2].map(number => ({id:900+number, number, sheet:89, score:50, question_kind:"choice", image_key:"", image_url:""}));
    await page.route("**/api/v1/exams/83/questions/", route => route.fulfill({json:questions}));
    await page.route("**/api/v1/exams/83/explanations/", route=>route.fulfill({json:[]}));
    await page.route("**/api/v1/exams/answer-keys/?exam=83", route=>route.fulfill({json:[]}));
    let attempts = 0;
    const key = "tenants/12/qa/first.png";
    const file = await page.evaluate(() => {
      const c=document.createElement("canvas"); c.width=600;c.height=320;
      const g=c.getContext("2d")!;g.fillStyle="white";g.fillRect(0,0,600,320);
      g.fillStyle="black";g.font="bold 30px sans-serif";g.fillText("01. Test question",80,100);
      return c.toDataURL();
    });
    await page.route("**/exams/83/upload-image/", async route=>{
      if(++attempts===1) return route.fulfill({status:400,json:{detail:"QA"}});
      await route.fulfill({json:{image_key:key,image_url:file}});
    });
    let saved=0;
    await page.route("**/exams/83/explanations/bulk/", async route=>{
      const payload=route.request().postDataJSON().explanations;
      expect(payload).toEqual([expect.objectContaining({question_id:901, problem_image_key:key})]);
      questions[0].image_key=key;questions[0].image_url=file;
      saved++;
      await route.fulfill({json:[]});
    });
    const open = async () => {
      await openAssessmentWorkAction(page,"policy","answers");
      await page.getByRole("button",{name:"문항·답안 확인",exact:true}).click();
      await expect(page.getByRole("button",{name:"문제지 자동 분류"})).toBeEnabled();
      await page.getByRole("button",{name:"문제지 직접 자르기"}).click();
    };
    await page.goto(fixture.origin+teacherUrl.split("&")[0],{waitUntil:"domcontentloaded"});
    await openAssessmentWorkAction(page,"materials","source");
    await expect(page.getByRole("button",{name:"문제지 자동 분류"})).toBeEnabled();
    await page.getByRole("button",{name:"문제지 직접 자르기"}).click();
    const editor=page.getByRole("region",{name:"문제지 직접 자르기"});
    await editor.getByLabel("문제지 PDF 또는 사진").setInputFiles({name:"quiz.png",mimeType:"image/png",buffer:Buffer.from(file.split(",")[1],"base64")});
    await editor.getByRole("button",{name:"영역 초기화"}).click();
    await editor.getByLabel("높이 %").fill("50");
    const add=editor.getByRole("button",{name:"선택 문항에 넣기"});
    await add.click();
    await expect(editor.getByRole("alert")).toContainText("다시 시도");
    await add.click();
    await expect(editor).toContainText("문항에 넣었습니다");
    expect(saved).toBe(0);
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole("button",{name:"이미지·해설 저장"}).click();
    await expect.poll(()=>saved).toBe(1);
    await page.reload({waitUntil:"domcontentloaded"});
    await open();
    await editor.getByLabel("문제지 PDF 또는 사진").setInputFiles({name:"quiz.png",mimeType:"image/png",buffer:Buffer.from(file.split(",")[1],"base64")});
    await expect(editor.locator("option").first()).toContainText("이미지 있음");
    await editor.getByRole("button",{name:"영역 초기화"}).click();
    await editor.getByLabel("잘라 넣을 문항").selectOption("901");
    await expect(add).toBeDisabled();
  });
}

for (const width of [1366, 390]) {
  test("학원플러스 채점에는 전용 모의고사 판독·분석표가 없다 " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const fixture = await install(page, "teacher", "hakwonplus.com");
    const exclusive: string[] = [];
    page.on("request", r => { if (r.url().includes("/review-report/")) exclusive.push(r.url()); });
    await page.goto(fixture.origin + teacherUrl, { waitUntil: "domcontentloaded" });
    const grading = page.getByText("엑셀로 채점 결과 넣기", { exact: true });
    await expect(grading).toBeVisible({ timeout: 30_000 });
    await grading.click();
    await expect(page.getByText(/정성원 모의고사|30문항 OMR|실모 분석표/)).toHaveCount(0);
    expect(exclusive).toEqual([]);
  });
}
