import { expect, test, type Page } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { preparePptPage } from "../helpers/pptMock";

const base = "/api/v1/tools/ppt/batches/";
const longName = "학기말_기출문제_교사용_풀이와보충문제".repeat(3) + ".pdf";
const files = [longName, "도형.pdf", "함수.pdf", "미적분.pdf"];

function pdf(name: string) {
  return { name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-fixture") };
}

async function open(page: Page) {
  await preparePptPage(page);
  await page.goto(`${getBaseUrl("admin")}/workspace/tools/ppt`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "PDF 일괄" }).click();
}

async function checkWidth(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
}

for (const width of [1366, 1100, 390]) {
  test(`PDF 일괄 · 순서와 설정, 새로고침, 대기 취소, 실패 복구 및 다운로드 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    const items = [files[1], files[0], ...files.slice(2)].map((filename, i) => ({
      filename, id: String(i), status: ["DONE", "RUNNING", "WAITING", "FAILED"][i],
      attempt: 1, can_retry: i === 3,
    }));
    const batch = { id: "batch", created_at: "2026-12-16T00:01:00Z", items };
    const submissions: Array<{ request_id: string; items: object[] }> = [];
    let uploads = 0;
    let retryAttempt = 0;
    let deny = false;
    await page.route("**/api/v1/tools/ppt/batches/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.slice(base.length);
      if (path === "uploads/") {
        uploads++;
        if (uploads === 2) return route.fulfill({ status: 400, json: { code: "invalid_pdf" } });
        return route.fulfill({ json: { token: `token-${uploads}` } });
      }
      if (path === "" && req.method() === "POST") {
        submissions.push(req.postDataJSON());
        if (submissions.length === 1) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: batch, status: 202 });
      }
      if (path === "") {
        if (deny) return route.fulfill({ status: 403, json: {} });
        return route.fulfill({ json: { batches: submissions.length ? [batch] : [] } });
      }
      if (path === "batch/items/2/cancel/" && req.method() === "POST") {
        items[2].status = "CANCELLED";
        return route.fulfill({ json: batch });
      }
      if (path === "batch/items/3/retry/" && req.method() === "POST") {
        retryAttempt = req.postDataJSON().attempt;
        items[3].status = "WAITING";
        items[3].can_retry = false;
        return route.fulfill({ json: batch });
      }
      if (path === "batch/items/0/download/") return route.fulfill({
        json: { filename: "도형.pptx", download_url: "data:application/octet-stream;base64,UEsDBA==" },
      });
      if (path === "batch/download/") return route.fulfill({ contentType: "application/zip", body: Buffer.from("PK") });
      return route.fallback();
    });
    await open(page);
    const upload = page.locator('input[type=file][multiple][accept="application/pdf"]');
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(page.getByText("아직 접수한 일괄 작업이 없습니다.")).toBeVisible();
    await upload.setInputFiles([...files.map(pdf), { ...pdf("메모.txt"), mimeType: "text/plain" }]);
    await expect(page.getByText(/추가하지 못한 파일 1개/)).toBeVisible();
    await button("1번 파일 설정").click();
    await page.getByRole("group", { name: "1번 파일 슬라이드 설정" }).getByRole("button", { name: /4:3/ }).click();
    await button("1번 파일 설정").click();
    await button("1번 아래로").click();
    if (width === 390) await page.getByText("공통 슬라이드 설정").click();
    await button("흰색").click();
    if (width === 390) await page.getByText("공통 슬라이드 설정").click();
    await checkWidth(page);
    await expect(button("PPT 4개 만들기")).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("변환 순서 · 4개")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("draft.png"), fullPage: true });
    await button("PPT 4개 만들기").click();
    await expect(page.getByText(/업로드 실패/)).toBeInViewport({ ratio: 1 });
    await button("PPT 4개 만들기").click();
    await expect(button("접수 다시 확인")).toBeEnabled();
    await expect(button("1번 아래로")).toBeDisabled();
    await button("접수 다시 확인").click();
    await expect(page.getByText(/창을 닫아도 순서대로/)).toBeVisible();
    await expect(button("완료본 ZIP (1개)")).toBeInViewport({ ratio: 1 });
    expect(uploads).toBe(5);
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);
    expect(submissions[0].request_id).toBeTruthy();
    expect(submissions[0].items).toMatchObject([
      { token: "token-1", settings: { aspect_ratio: "16:9", background: "white" } },
      { token: "token-3", settings: { aspect_ratio: "4:3", background: "white" } },
      { token: "token-4" }, { token: "token-5" },
    ]);
    await page.reload({ waitUntil: "domcontentloaded" });
    const history = page.getByRole("region", { name: "일괄 작업 내역" });
    await expect(history.getByText(/처리 2\/4 · 완료 1\/4개/)).toBeVisible();
    await expect(button("완료본 ZIP (1개)")).toBeInViewport({ ratio: 1 });
    await expect(history.getByRole("progressbar")).toHaveAttribute("value", "2");
    await checkWidth(page);
    await page.screenshot({ path: testInfo.outputPath("history.png"), fullPage: true });
    await button("대기 취소").click();
    await expect(history.getByText("취소됨")).toBeVisible();
    await expect(history.getByText(/처리 3\/4/)).toBeVisible();
    await button("실패만 보기").click();
    await expect(history.getByRole("listitem")).toHaveCount(1);
    await expect(history.getByText("4. 미적분.pdf")).toBeVisible();
    await button("다시 시도").click();
    await expect(history.getByRole("listitem")).toHaveCount(4);
    await expect(history.getByText("대기 중")).toBeVisible();
    expect(retryAttempt).toBe(1);
    for (const [label, name] of [["PPT 다운로드", "도형.pptx"], ["완료본 ZIP (1개)", "PPT_일괄.zip"]]) {
      const started = page.waitForEvent("download");
      await button(label).click();
      expect((await started).suggestedFilename()).toBe(name);
    }
    deny = true;
    await history.getByRole("button", { name: "새로고침" }).click();
    await expect(history.getByRole("alert")).toBeVisible();
    await expect(history.getByText(/도형.pdf/)).toHaveCount(0);
    deny = false;
    await history.getByRole("button", { name: "새로고침" }).click();
    await expect(history.getByText(/도형.pdf/)).toBeVisible();
    expect(submissions).toHaveLength(2);
  });
}
