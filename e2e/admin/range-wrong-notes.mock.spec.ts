import { expect, test, type Page } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { createLocalJwt, installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { installWorkspaceReadApiStubs } from "../helpers/workspaceReadApiStubs";
import { openRangeWrongNotes } from "../helpers/openRangeWrongNotes";

const lecture = 7100;
const sessions = [
  { id: 7111, lecture, order: 1, regular_order: 1, session_type: "REGULAR", title: "1차시" },
  { id: 7112, lecture, order: 2, regular_order: null, session_type: "SUPPLEMENT", title: "보강" },
  { id: 7113, lecture, order: 3, regular_order: 2, session_type: "REGULAR", title: "2차시" },
];
const students = [
  { enrollment_id: 21, student_id: 121, name: "가온" },
  { enrollment_id: 22, student_id: 122, name: "나래" },
  { enrollment_id: 23, student_id: 123, name: "다온" },
];
const sources = [
  { type: "exam", id: 51, title: "통합과학 기말고사", session_order: 1, question_numbers: [1, 2, 7, 25], unavailable_numbers: [2], enrollment_ids: [21, 22, 23], ready: true },
  { type: "homework", id: 61, title: "실험 분석 과제", session_order: 2, question_numbers: [3, 4], unavailable_numbers: [], enrollment_ids: [21, 23], ready: true },
];
type Requested = { enrollment_id: number; sources: { type: string; id: number; numbers: number[] }[] };

async function setup(
  page: Page,
  collection?: {version: string; reports: {enrollment_id: number; numbers: number[]; version: string}[]},
  editLease?: Promise<void>,
) {
  const url = getBaseUrl("admin");
  test.skip(!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url), "로컬 프론트엔드 전용 경로 모의 시험");
  await installLocalAuthApiStubs(page);
  await installWorkspaceReadApiStubs(page);
  await installTenantOneInitScript(page);
  await page.addInitScript(token => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
  }, createLocalJwt());

  const payloads: { lecture_id: number; from_session_order: number; to_session_order: number; students: Requested[] }[] = [];
  const otherWrites: string[] = [];
  let fail = true;
  let retries = 0;
  await page.route("https://example.test/attachments/*", route => {
    const single = route.request().url().endsWith(".pdf");
    const filename = single ? "가온 오답노트.pdf" : "학생별 오답노트.zip";
    return route.fulfill({ contentType: single ? "application/pdf" : "application/zip",
      headers: { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` },
      body: single ? "%PDF-synthetic" : "PK-synthetic" });
  });
  const batch = () => ({
    id: 82, status: fail ? "FAILED" : "DONE",
    students: payloads[payloads.length - 1].students.map((s, index) => ({
      enrollment_id: s.enrollment_id, name: students.find(x => x.enrollment_id === s.enrollment_id)!.name,
      status: fail && !index ? "FAILED" : "DONE", error_message: fail && !index ? "다시 시도해 주세요." : "",
    })),
  });
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const { pathname: path, searchParams } = new URL(req.url());
    if (path.endsWith("/wrong-notes/range/")) {
      expect(searchParams.get("lecture_id")).toBe(String(lecture));
      const from = Number(searchParams.get("from_session_order")), to = Number(searchParams.get("to_session_order"));
      return route.fulfill({ json: { lecture_id: lecture, from_session_order: from, to_session_order: to,
        students, sources: sources.filter(s => s.session_order >= from && s.session_order <= to)
          .map(s => !collection ? s : ({ ...s, collection_available: true, collection_enabled: true,
            collection_version: collection.version, collection_enrollment_ids: s.enrollment_ids, reports: collection.reports })) } });
    }
    if (path.endsWith("/wrong-notes/batches/") && req.method() === "POST") {
      payloads.push(req.postDataJSON());
      return route.fulfill({ json: { ...batch(), status: "PENDING" } });
    }
    if (path.endsWith("/batches/82/retry/") && req.method() === "POST") {
      retries++;
      fail = false;
      return route.fulfill({ json: batch() });
    }
    if (path.endsWith("/batches/82/download/")) {
      const single = batch().students.length === 1;
      return route.fulfill({ json: {
        url: `https://example.test/attachments/student.${single ? "pdf" : "zip"}`,
        filename: single ? "가온 오답노트.pdf" : "학생별 오답노트.zip",
      } });
    }
    if (path.endsWith("/batches/82/")) return route.fulfill({ json: batch() });
    if (editLease && path.endsWith("/7111/score-draft/") && req.method() === "PUT") {
      await editLease;
      return route.fulfill({ json: { changes: [], active_editors: [], stale: false } });
    }
    if (!["GET", "OPTIONS"].includes(req.method())) {
      otherWrites.push(path);
      return route.fulfill({ status: 409, json: { detail: "예상하지 않은 변경" } });
    }
    if (path.endsWith("/lectures/sessions/")) return route.fulfill({ json: sessions });
    if (path.endsWith("/lectures/sessions/7111/")) return route.fulfill({ json: sessions[0] });
    if (path.endsWith("/lectures/lectures/7100/")) return route.fulfill({ json: { id: lecture, title: "합성 수업" } });
    if (path.endsWith("/7111/schedules/")) return route.fulfill({ json: { version: "1", schedules: [], roster: [], unassigned_enrollment_ids: [] } });
    if (path.endsWith("/7111/scores/")) return route.fulfill({ json: {
      meta: {
        lecture_id: lecture, lecture_title: "합성 수업", session_title: "1차시",
        exams: [{ exam_id: 51, title: sources[0].title, max_score: 100, pass_score: 60, display_order: 1 }],
        homeworks: [],
      },
      rows: editLease ? students.map(student => ({
        ...student, student_name: student.name, homeworks: [],
        exams: [{ exam_id: 51, title: sources[0].title, max_score: 100, grading_mode: "choice",
          block: { score: null, max_score: 100, objective_score: null, subjective_score: null } }],
      })) : [],
    } });
    if (path.endsWith("/7111/score-draft/")) return route.fulfill({ json: { changes: [], active_editors: [], stale: false } });
    if (path.endsWith("/lectures/attendance/") || path.endsWith("/enrollments/session-enrollments/")) return route.fulfill({ json: { count: 0, results: [] } });
    return route.fallback();
  });
  await page.goto(`${url}/workspace/lectures/${lecture}/sessions/7111/scores`);
  return { payloads, otherWrites, retries: () => retries };
}

test("학생 제출은 교사 입력을 보존하며 이전 버전으로 출력하지 않는다", async ({ page }) => {
  const collection = { version: "a".repeat(64), reports: [
    { enrollment_id: 21, numbers: [1], version: "b".repeat(64) },
    { enrollment_id: 22, numbers: [7], version: "c".repeat(64) },
    { enrollment_id: 23, numbers: [], version: "d".repeat(64) },
  ] };
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await setup(page, collection);
  let dialog = await openRangeWrongNotes(page, 390);
  await dialog.getByLabel("가온 오답 번호").fill("25");
  await dialog.getByRole("button", { name: "미입력 1명 반영" }).click();
  await expect(dialog.getByLabel("가온 오답 번호")).toHaveValue("25");
  await expect(dialog.getByLabel("나래 오답 번호")).toHaveValue("7");
  await expect(dialog.getByText("학생 제출 · 전부 정답")).toBeVisible();
  await dialog.getByRole("button", { name: "다온 학생 제출 반영" }).click();
  collection.reports[2] = { enrollment_id: 23, numbers: [7], version: "f".repeat(64) };
  collection.reports[1] = { enrollment_id: 22, numbers: [1, 7], version: "e".repeat(64) };
  await page.reload();
  dialog = await openRangeWrongNotes(page, 390);
  await expect(dialog.getByText(/학생 제출이 변경되었습니다/)).toHaveCount(2);
  await dialog.getByRole("group", { name: "다온", exact: true }).getByRole("button", { name: "반영 취소하고 비우기" }).click();
  await expect(dialog.getByText(/학생 제출이 변경되었습니다/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "오답노트 만들기", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /오답노트 묶음 만들기/ })).toHaveCount(0);
  expect(api.payloads).toHaveLength(0);
  await dialog.getByRole("button", { name: "나래 학생 제출 반영" }).click();
  await page.getByRole("button", { name: "반영", exact: true }).click();
  await expect(dialog.getByLabel("나래 오답 번호")).toHaveValue("1, 7");
  const print = dialog.getByRole("button", { name: "2명 오답노트 묶음 만들기", exact: true });
  await expect(print).toBeEnabled();
  await print.click();
  await expect.poll(() => api.payloads.length).toBe(1);
  expect(api.payloads[0].students).toEqual([
    { enrollment_id: 21, sources: [{ type: "exam", id: 51, numbers: [25] }] },
    { enrollment_id: 22, sources: [{ type: "exam", id: 51, numbers: [1, 7], report_version: "e".repeat(64) }] },
  ]);
});

for (const width of [1366, 390] as const) {
  test(`빈 성적표 편집 준비가 늦게 끝나도 오답 번호 입력을 유지한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let release!: () => void;
    const lease = new Promise<void>(resolve => { release = resolve; });
    const requested = page.waitForRequest(request => request.method() === "PUT"
      && new URL(request.url()).pathname.endsWith("/7111/score-draft/"));
    try {
      const api = await setup(page, undefined, lease);
      await requested;
      const dialog = await openRangeWrongNotes(page, width);
      const first = dialog.getByLabel("가온 오답 번호");
      const second = dialog.getByLabel("나래 오답 번호");
      await first.fill("1");
      await first.press("Enter");
      await expect(second).toBeFocused();
      release();
      await expect(page.locator(".ds-scores-cell-editable").first()).toBeAttached();
      await page.keyboard.type("7");
      await expect(second).toHaveValue("7");
      await expect(second).toBeFocused();
      await page.keyboard.press("Shift+Enter");
      await expect(first).toBeFocused();
      await expect(first).toHaveValue("1");
      expect(api.payloads).toHaveLength(0);
      expect(api.otherWrites).toHaveLength(0);
    } finally { release(); }
  });
}

for (const width of [390, 1100, 1366] as const) {
  test(`차시 범위의 학생별 시험·과제 오답 입력과 문서 복구 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const api = await setup(page);
    const open = () => openRangeWrongNotes(page, width === 390 ? 390 : 1366);
    let dialog = await open();
    await expect(dialog.getByLabel("시작 차시").locator("option")).toHaveCount(2);
    await dialog.getByLabel("끝 차시").selectOption("2");
    const material = () => dialog.getByLabel("오답을 입력할 자료");
    await expect(material().locator("option")).toHaveCount(2);
    await expect(dialog.getByRole("heading", { name: "통합과학 기말고사 · 학생별 오답 번호", exact: true })).toBeVisible();
    const first = () => dialog.getByLabel("가온 오답 번호");
    const second = () => dialog.getByLabel("나래 오답 번호");
    const last = () => dialog.getByLabel("다온 오답 번호");
    const selectedMaterials = await material().boundingBox();
    const firstRow = await dialog.getByRole("group", { name: "가온", exact: true }).boundingBox();
    if (width === 390) {
      expect(selectedMaterials!.y + selectedMaterials!.height).toBeLessThanOrEqual(firstRow!.y);
    } else {
      expect(selectedMaterials!.x + selectedMaterials!.width).toBeLessThanOrEqual(firstRow!.x);
    }
    await first().fill("2");
    await expect(dialog.getByText("문제와 정답이 준비된 번호만 입력해 주세요.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "오답노트 만들기", exact: true })).toBeDisabled();
    await first().press("Enter");
    await expect(first()).toBeFocused();
    await first().fill("25, 1, 25");
    await first().press("Shift+Enter");
    await expect(first()).toBeFocused();
    await first().press("Tab");
    await expect(dialog.getByRole("button", { name: "가온 개인 PDF 만들기" })).toBeFocused();
    await first().press("Enter");
    await expect(second()).toBeFocused();
    await page.keyboard.type("7");
    await second().press("Shift+Enter");
    await expect(first()).toBeFocused();
    await material().selectOption("homework:61");
    await expect(dialog.getByRole("heading", { name: "실험 분석 과제 · 학생별 오답 번호", exact: true })).toBeVisible();
    await expect(second()).toHaveCount(0);
    const homeworkNumber = first();
    await homeworkNumber.fill("4");
    await homeworkNumber.press("Enter");
    await expect(last()).toBeFocused();
    await last().press("Enter");
    await expect(last()).toBeFocused();
    await last().press("Shift+Enter");
    await expect(first()).toBeFocused();
    expect(api.payloads).toHaveLength(0);
    await expect(dialog.getByRole("group", { name: "가온", exact: true })).toContainText("전체 3문항");
    await expect(dialog.getByRole("group", { name: "나래", exact: true })).toContainText("전체 1문항");
    await homeworkNumber.scrollIntoViewIfNeeded();
    await expect(homeworkNumber).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("2명 출력 대상 · 1명 제외")).toBeVisible();
    const createBundle = dialog.getByRole("button", { name: "2명 오답노트 묶음 만들기" });
    await createBundle.scrollIntoViewIfNeeded();
    await expect(createBundle).toBeInViewport({ ratio: 1 });
    const bounds = await dialog.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await dialog.screenshot({ path: info.outputPath(`range-wrong-notes-${width}.png`) });
    await page.reload();
    dialog = await open();
    await expect(dialog.getByLabel("가온 오답 번호")).toHaveValue("25, 1, 25");
    await dialog.getByRole("button", { name: "2명 오답노트 묶음 만들기" }).click();
    await expect(dialog.getByText("완료하지 못한 문서가 있습니다")).toBeVisible();
    await page.reload();
    dialog = await open();
    await dialog.getByRole("button", { name: "실패한 문서 다시 만들기" }).click();
    const zip = page.waitForEvent("download");
    const downloadBundle = dialog.getByRole("button", { name: "학생별 PDF 묶음 다운로드" });
    await downloadBundle.scrollIntoViewIfNeeded();
    await expect(downloadBundle).toBeInViewport({ ratio: 1 });
    await downloadBundle.click();
    expect((await zip).suggestedFilename()).toBe("학생별 오답노트.zip");
    const requested = [
      { enrollment_id: 21, sources: [{ type: "exam", id: 51, numbers: [1, 25] }, { type: "homework", id: 61, numbers: [4] }] },
      { enrollment_id: 22, sources: [{ type: "exam", id: 51, numbers: [7] }] },
    ];
    expect(api.payloads).toEqual([{ lecture_id: lecture, from_session_order: 1, to_session_order: 2, students: requested }]);
    expect(api.retries()).toBe(1);
    await dialog.getByRole("button", { name: "입력으로 돌아가기" }).click();
    await dialog.getByRole("button", { name: "가온 개인 PDF 만들기" }).click();
    const pdf = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "개인 PDF 다운로드" }).click();
    expect((await pdf).suggestedFilename()).toBe("가온 오답노트.pdf");
    await page.reload();
    dialog = await open();
    const repeated = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "개인 PDF 다운로드" }).click();
    expect((await repeated).suggestedFilename()).toBe("가온 오답노트.pdf");
    expect(api.payloads).toHaveLength(2);
    expect(api.retries()).toBe(1);
    expect(api.payloads[1].students).toEqual([requested[0]]);
    expect(api.otherWrites).toEqual([]);
  });
}
