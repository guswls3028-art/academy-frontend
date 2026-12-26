import { expect, test, type Page } from "../fixtures/strictTest";
import { scoreProposals } from "../../src/app_student/domains/submit/ocr/scoreProposals";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";

function isLocalBase(value: string): boolean {
  try {
    return ["127.0.0.1", "localhost"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

function fakeJwt(): string {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return `e30.${payload}.student`;
}

async function installApi(page: Page, parent = false): Promise<{ uploads: string[]; studentIds: string[] }> {
  const uploads: string[] = [];
  const studentIds: string[] = [];
  let submitted = false;
  const submission = {
    id: 701,
    student_id: 11,
    source: "school_exam",
    source_group: "school",
    label: "2026년 2학기 2차 지필평가(기말)",
    academic_year: 2026,
    semester: 2,
    exam_round: "second",
    exam_name: null,
    exam_month: null,
    exam_date: "2026-12-10",
    subject: "수학",
    score: 93,
    max_score: 100,
    score_pct: 93,
    standard_score: null,
    percentile: null,
    grade_rank: 2,
    grade_scale: "nine",
    status: "pending",
    review_note: "",
    evidence_file_id: 801,
    evidence_r2_key: "tenant/student/score.jpg",
    created_at: "2026-07-19T14:00:00+09:00",
    reviewed_at: null,
  };
  const secondSubmission = {
    ...submission,
    id: 702,
    subject: "영어",
    score: 89,
    score_pct: 89,
  };
  const inventoryFile = {
    id: "801",
    name: "school-score.jpg",
    displayName: "school-score.jpg",
    description: "성적표 제출 · 학교 내신 · 수학",
    icon: "file-text",
    folderId: null,
    sizeBytes: 4,
    r2Key: "tenant/student/score.jpg",
    contentType: "image/jpeg",
    createdAt: "2026-07-19T14:00:00+09:00",
    scoreSubmission: submission,
    scoreSubmissions: [submission, secondSubmission],
  };

  await page.addInitScript(({ token }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "student-refresh");
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, { token: fakeJwt() });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") { await route.fulfill({ status: 204 }); return; }
    if (path.endsWith("/core/program/")) {
      await route.fulfill({ json: { tenantCode: "hakwonplus", display_name: "학원플러스", is_active: true, ui_config: {}, feature_flags: {} } });
      return;
    }
    if (path.endsWith("/core/me/")) {
      await route.fulfill({ json: {
        id: parent ? 91 : 11,
        username: parent ? "parent-91" : "student-11",
        name: parent ? "김학부모" : "김학생",
        is_staff: false,
        is_superuser: false,
        tenantRole: parent ? "parent" : "student",
        linkedStudents: parent ? [{ id: 11, name: "김학생" }] : [],
      } });
      return;
    }
    if (path.endsWith("/student/me/")) {
      await route.fulfill({ json: { id: 11, name: "김학생", ps_number: "S0011", grade: 2, school_type: "HIGH", high_school: "테스트고등학교", isParentReadOnly: parent } });
      return;
    }
    if (path.endsWith("/storage/inventory/upload/") && request.method() === "POST") {
      uploads.push(request.postData() || "");
      studentIds.push(request.headers()["x-student-id"] || "");
      submitted = true;
      await route.fulfill({ json: inventoryFile });
      return;
    }
    if (path.endsWith("/storage/inventory/")) {
      await route.fulfill({ json: { folders: [], files: submitted ? [inventoryFile] : [] } });
      return;
    }
    await route.fulfill({ json: { count: 0, results: [] } });
  });
  return { uploads, studentIds };
}

const tsv = (...lines: string[][]) => lines.map((words, line) => words.map((word, i) => [
  5, 1, 1, 1, line + 1, i + 1, i * 150, 0, 60, 32, 96, word,
].join("\t")).join("\n")).join("\n");

async function scorePhoto(page: Page, text: string) {
  const photo = await page.evaluate((label) => {
    const canvas = document.createElement("canvas");
    canvas.width = 480; canvas.height = 112;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white"; context.fillRect(0, 0, 480, 112);
    context.fillStyle = "black"; context.font = "32px Arial, sans-serif";
    context.fillText(label, 48, 68);
    return canvas.toDataURL().split(",")[1];
  }, text);
  return Buffer.from(photo, "base64");
}

test.describe("학생 성적표 자발 제출", () => {
  test.skip(!isLocalBase(BASE), "Local route-mock contract spec.");
  test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

  test("한글 성적표의 점수·등급·석차를 구분하고 중복과 모호한 숫자는 제외한다", () => {
    expect(scoreProposals(tsv(["국어", "95/100", "2", "등", "급"], ["전교", "석차", "5", "등"]))).toEqual({
      schoolRank: "5", subjects: [{ subject: "국어", score: "95", maxScore: "100", gradeRank: "2", subjectRank: "" }],
    });
    expect(scoreProposals(tsv(["과목", "원점수", "평균", "등급", "과목석차"], ["수학", "87.5", "61", "2", "10/120"]))).toEqual({
      schoolRank: "", subjects: [{ subject: "수학", score: "87.5", maxScore: "", gradeRank: "2", subjectRank: "10" }],
    });
    expect(scoreProposals(tsv(["수학", "95점"], ["수학", "91점"], ["국어", "958점"], ["영어", "3등급"],
      ["사회", "3", "2"], ["화학", "3"], ["반석차", "4"], ["전교 1등급"], ["전교석차 15/10"]))).toEqual({ subjects: [], schoolRank: "" });
    expect(scoreProposals(tsv(["과목", "원점수", "원점수"], ["국어", "72", "92"]))).toEqual({ subjects: [], schoolRank: "" });
    expect(scoreProposals(tsv(["과목", "원점수/과목평균(표준편차)", "등급"], ["국어", "65/76.3(9.5)", "4"]))).toEqual({
      schoolRank: "", subjects: [{ subject: "국어", score: "65", maxScore: "", gradeRank: "4", subjectRank: "" }],
    });
  });

  test("사진을 읽고 수동으로 수정해도 원본과 직접 적은 값은 제출 전까지 기기에 남는다", async ({ page }) => {
    test.setTimeout(90_000);
    const { uploads } = await installApi(page);
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    const photo = await scorePhoto(page, "Math: 88/100");
    const input = page.locator('input[type="file"]');
    await expect(page.getByRole("button", { name: "사진 촬영" })).toBeEnabled();
    await input.setInputFiles({ name: "report.png", mimeType: "image/png", buffer: photo });
    const score = page.getByLabel("받은 점수");
    const read = page.getByRole("button", { name: /사진에서 읽기/ });
    await read.click();
    const preview = page.getByRole("region", { name: "인식한 내용 확인" });
    await expect(preview).toContainText("88 / 100점", { timeout: 50000 });
    await expect(score).toHaveValue("");
    await expect(page.getByLabel("전교 석차")).toHaveValue("");
    await page.screenshot({ path: "test-results/reported-score-submission/student-photo-review-390.png", fullPage: true });
    await preview.getByRole("button", { name: "입력란에 반영" }).click();
    await expect(score).toHaveValue("88");
    await score.fill("89");
    await input.setInputFiles({ name: "unreadable.png", mimeType: "image/png", buffer: Buffer.from("invalid") });
    await read.click();
    await expect(page.getByText(/원본을 읽지 못했어요/)).toBeVisible();
    await expect(score).toHaveValue("89");
    await input.setInputFiles({ name: "correct.png", mimeType: "image/png", buffer: photo });
    expect(uploads).toHaveLength(0);
    await page.getByRole("button", { name: "성적표 보내기" }).click();
    await expect(page.getByText("성적표를 보냈습니다.")).toBeVisible();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain("correct.png");
    expect(uploads[0]).toContain("89");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("같은 이름의 새 원본을 읽으면 이전 인식값만 지우고 직접 고친 항목은 해당 과목에 남긴다", async ({ page }) => {
    test.setTimeout(90_000);
    const { uploads } = await installApi(page);
    const header = ["과목", "점수", "만점", "등급", "과목석차"];
    const readings = [
      tsv(header, ["수학", "88", "90", "2", "4"], ["영어", "73", "80", "4", "8"], ["과학", "79", "100", "3", "6"], ["전교석차", "5"]),
      tsv(header, ["수학", "92", "100", "1", "2"], ["영어", "70", "100", "3", "6"], ["전교석차", "3"]),
    ];
    // Isolate field ownership from recognition variability. The preceding test runs the real engine.
    await page.route(/\/schoolReportOcr\.worker(?:-[\w-]+)?\.(?:ts|js)(?:\?.*)?$/, route => route.fulfill({
      contentType: "application/javascript",
      body: `self.onmessage = () => self.postMessage({ result: ${JSON.stringify(readings.shift())} });`,
    }));
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    const input = page.locator('input[type="file"]');
    const select = async (label: string) => input.setInputFiles({
      name: "report.png", mimeType: "image/png", buffer: await scorePhoto(page, label),
    });
    const apply = async () => {
      await page.getByRole("button", { name: /사진에서 읽기/ }).click();
      const preview = page.getByRole("region", { name: "인식한 내용 확인" });
      await expect(preview).toBeVisible({ timeout: 50_000 });
      await preview.getByLabel("원본의 등급 체계").selectOption("nine");
      await preview.getByRole("button", { name: "입력란에 반영" }).click();
    };
    const items = page.getByTestId("score-item");
    const schoolRank = page.getByLabel("전교 석차");
    await expect(page.getByRole("button", { name: "성적표 선택" })).toBeEnabled();
    await select("Math: 88/90");
    await apply();
    await expect(items).toHaveCount(3);
    await expect(schoolRank).toHaveValue("5");
    await items.first().getByLabel("과목 석차").fill("7");
    await items.nth(1).getByLabel("받은 점수").fill("74");
    await items.nth(1).getByTestId("score-grade-rank").selectOption("2");
    await select("Math: 92/100");
    await expect(items).toHaveCount(2);
    await expect(schoolRank).toHaveValue("");
    await expect(items.first().getByLabel("받은 점수")).toHaveValue("");
    await expect(items.first().getByLabel("만점")).toHaveValue("100");
    await expect(items.first().getByTestId("score-grade-scale")).toHaveValue("");
    await expect(items.nth(1).getByLabel("만점")).toHaveValue("");
    await expect(items.nth(1).getByLabel("과목 석차")).toHaveValue("");
    await expect(page.getByRole("button", { name: "성적표 보내기" })).toBeDisabled();
    await apply();
    await expect(schoolRank).toHaveValue("3");
    await expect(items.first().getByLabel("받은 점수")).toHaveValue("92");
    await expect(items.first().getByLabel("과목 석차")).toHaveValue("7");
    await expect(items.nth(1).getByLabel("받은 점수")).toHaveValue("74");
    await expect(items.nth(1).getByLabel("만점")).toHaveValue("100");
    await expect(items.nth(1).getByTestId("score-grade-scale")).toHaveValue("nine");
    await expect(items.nth(1).getByTestId("score-grade-rank")).toHaveValue("2");
    await schoolRank.fill("6");
    await page.getByRole("button", { name: "파일 빼기" }).click();
    await expect(schoolRank).toHaveValue("6");
    await expect(items.first().getByLabel("받은 점수")).toHaveValue("");
    await expect(items.nth(1).getByLabel("받은 점수")).toHaveValue("74");
    expect(uploads).toHaveLength(0);
  });

  test("유효하지 않은 교체 파일은 기존 원본을 해제하고 전송 실패 후에는 같은 입력으로 재시도한다", async ({ page }) => {
    const { uploads } = await installApi(page);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    let attempts = 0;
    await page.route("**/storage/inventory/upload/", async route => {
      if (route.request().method() !== "POST") return route.fallback();
      attempts += 1;
      if (attempts > 1) return route.fallback();
      await waiting;
      await route.fulfill({ status: 400, json: { detail: "다시 제출해 주세요." } });
    });
    await page.goto(`${BASE}/student/submit/score?academic_year=2026&semester=2&exam_round=second`, { waitUntil: "domcontentloaded" });
    const score = page.getByLabel("받은 점수");
    const submit = page.getByRole("button", { name: "성적표 보내기" });
    const input = page.locator('input[type="file"]');
    await expect(page.getByRole("button", { name: "성적표 선택" })).toBeEnabled();
    await score.fill("93");
    await input.setInputFiles({ name: "old.png", mimeType: "image/png", buffer: await scorePhoto(page, "Old") });
    await expect(submit).toBeEnabled();
    await input.setInputFiles({ name: "empty.png", mimeType: "image/png", buffer: Buffer.alloc(0) });
    await expect(page.getByRole("alert")).toContainText("내용이 있는");
    await expect(page.getByText("old.png")).toHaveCount(0);
    await expect(submit).toBeDisabled();
    await expect(score).toHaveValue("93");
    await input.setInputFiles({ name: "new.png", mimeType: "image/png", buffer: await scorePhoto(page, "New") });
    await score.fill("93.001");
    await submit.click();
    await expect(page.getByRole("alert")).toContainText("소수점 둘째 자리");
    expect(attempts).toBe(0);
    await score.fill("93");
    try {
      await submit.click();
      await expect.poll(() => attempts).toBe(1);
      await expect(score).toBeDisabled();
      await expect(page.getByLabel("학기")).toBeDisabled();
      await expect(page.getByRole("button", { name: /전국연합/ })).toBeDisabled();
      await expect(page.getByRole("button", { name: /같은 성적표의 과목 추가/ })).toBeDisabled();
      await expect(page.getByRole("button", { name: "파일 빼기" })).toBeDisabled();
    } finally {
      release();
    }
    await expect(page.getByRole("alert")).toContainText("다시 제출해 주세요.");
    await expect(page.getByText("new.png")).toBeVisible();
    await expect(score).toBeEnabled();
    await expect(score).toHaveValue("93");
    await submit.click();
    await expect(page.getByText("성적표를 보냈습니다.")).toBeVisible();
    expect(attempts).toBe(2);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain("new.png");
    expect(uploads[0]).not.toContain("old.png");
    expect(uploads[0]).toContain('name="exam_round"\r\n\r\nsecond');
    expect(uploads[0]).toContain('name="score"\r\n\r\n93');
  });

  test("같은 원본에서 일부 과목만 반영된 경우 과목별 상태와 사유를 구분한다", async ({ page }) => {
    await installApi(page);
    await page.route(/\/storage\/inventory\/\?/, route => route.fulfill({ json: {
      folders: [], files: [{
        id: "801", name: "report.jpg", contentType: "image/jpeg", createdAt: "2026-07-19T14:00:00+09:00",
        scoreSubmissions: [
          { id: 1, subject: "수학", label: "중간고사", status: "verified" },
          { id: 2, subject: "영어", label: "중간고사", status: "rejected", review_note: "점수 재확인" },
        ],
      }],
    } }));
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    const recent = page.getByRole("region", { name: "최근 제출" });
    await recent.getByText("과목별 반영 상태").click();
    await expect(recent.getByText("수학 · 반영 완료")).toBeVisible();
    await expect(recent.getByText("영어 · 반영 보류")).toBeVisible();
    await expect(recent.getByText("점수 재확인")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("학교 내신 정보와 원본을 함께 제출하고 확인 대기 상태를 본다", async ({ page }) => {
    const { uploads } = await installApi(page);
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });

    await expect(page.getByText("원본 선택→점수 확인→제출→선생님 확인")).toBeVisible();
    await page.getByLabel("학기").selectOption("2");
    await page.getByTestId("score-exam-round").selectOption("second");
    await page.getByLabel("시험일 선택", { exact: true }).fill("2026-12-10");
    await page.getByLabel("받은 점수").fill("93");
    await page.getByLabel("전교 석차").fill("5");
    await page.getByLabel("과목 석차").fill("2");
    await expect(page.getByTestId("score-grade-rank")).toBeDisabled();
    await page.getByTestId("score-grade-scale").selectOption("nine");
    await page.getByTestId("score-grade-rank").selectOption("2");
    await page.locator("summary").filter({ hasText: "성적표의 상세 지표 입력" }).click();
    await page.getByLabel("과목 평균 선택", { exact: true }).fill("76.5");
    await page.getByRole("button", { name: /같은 성적표의 과목 추가/ }).click();
    const secondItem = page.getByTestId("score-item").nth(1);
    await secondItem.getByPlaceholder("예: 수학").fill("영어");
    await secondItem.getByLabel("받은 점수").fill("89");
    await secondItem.getByLabel("과목 석차").fill("10");
    await page.locator('input[type="file"]').setInputFiles({
      name: "school-score.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("score-card"),
    });
    await page.getByRole("button", { name: "성적표 보내기" }).click();

    await expect(page.getByText("성적표를 보냈습니다.")).toBeVisible();
    await expect(page.getByText("2026년 2학기 2차 지필평가(기말)")).toBeVisible();
    await expect(page.getByText("확인 대기")).toBeVisible();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain('name="score_submission"');
    expect(uploads[0]).toContain('name="score_source"');
    expect(uploads[0]).toContain("school_exam");
    expect(uploads[0]).toContain('name="exam_round"');
    expect(uploads[0]).toContain("second");
    expect(uploads[0]).toContain('name="score"');
    expect(uploads[0]).toContain("93");
    expect(uploads[0]).toContain('name="score_items"');
    expect(uploads[0]).toContain('name="school_rank"');
    expect(uploads[0]).not.toContain('name="subject_rank"');
    expect(uploads[0]).toContain('"subject_rank":2');
    expect(uploads[0]).toContain('"subject_rank":10');
    expect(uploads[0]).toContain("영어");
    expect(uploads[0]).toContain("76.5");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/reported-score-submission/student-success-390.png", fullPage: true });
  });

  test("평가원 모의평가는 성적표의 시행 월을 그대로 선택할 수 있다", async ({ page }) => {
    await installApi(page);
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /전국연합/ }).click();
    await page.getByTestId("score-exam-month").selectOption("8");
    await page.getByRole("button", { name: /평가원 모의/ }).click();
    await expect(page.getByTestId("score-exam-month").locator("option")).toHaveCount(12);
    await expect(page.getByTestId("score-exam-month")).toHaveValue("8");
    await expect(page.getByText("공식 시행 월은 바뀔 수 있어")).toBeVisible();
  });

  test("수행평가는 성적표 기재 시험명과 시험일을 함께 보낸다", async ({ page }) => {
    const { uploads } = await installApi(page);
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("시험일 선택", { exact: true })).not.toHaveAttribute("required");
    await page.getByTestId("score-exam-round").selectOption("performance");
    await page.getByTestId("score-exam-name").fill("수학 주제탐구 수행평가");
    const date = page.getByLabel("시험일 필수", { exact: true });
    await expect(date).toHaveAttribute("required");
    await page.getByLabel("받은 점수").fill("18");
    await page.getByLabel("만점").fill("20");
    await page.locator('input[type="file"]').setInputFiles({
      name: "performance-score.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("score-card"),
    });
    const submit = page.getByRole("button", { name: "성적표 보내기" });
    await expect(submit).toBeDisabled();
    await date.fill("2026-05-14");
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect.poll(() => uploads.length).toBe(1);
    expect(uploads[0]).toContain("performance");
    expect(uploads[0]).toContain("수학 주제탐구 수행평가");
    expect(uploads[0]).toContain('name="exam_date"');
    expect(uploads[0]).toContain("2026-05-14");
  });

  test("학부모가 선택 자녀의 성적표를 제출하고 reload 뒤 확인 대기 상태를 본다", async ({ page }) => {
    const { uploads, studentIds } = await installApi(page, true);
    await page.goto(`${BASE}/student/submit/score`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("학부모 계정은 성적표를 제출할 수 없습니다.")).toHaveCount(0);
    await page.getByLabel("받은 점수").fill("91");
    await page.locator('input[type="file"]').setInputFiles({
      name: "parent-score.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("parent-score-card"),
    });
    await page.getByRole("button", { name: "성적표 보내기" }).click();
    await expect(page.getByText("성적표를 보냈습니다.")).toBeVisible();
    expect(studentIds).toEqual(["11"]);
    expect(uploads[0]).toContain('name="student_ps"');
    expect(uploads[0]).toContain("S0011");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("확인 대기")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
