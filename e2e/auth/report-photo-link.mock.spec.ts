import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";

const base = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");
const entry = base + "/report-photo";
const first = "A".repeat(43);
const second = "B".repeat(43);
const exam = "2026학년도 2학기 기말";
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64");
const file = { name: "private-name.png", mimeType: "image/png", buffer: pixel };

test.use({ serviceWorkers: "block" });

for (const width of [390, 1366]) {
  test("개인 링크는 세션과 무관하게 사진만 확인 후 전송하고 재시도·재방문을 보호한다 · " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(signedIn => {
      sessionStorage.setItem("tenantCode", "godmin");
      if (signedIn && !sessionStorage.getItem("qa-auth-seeded")) {
        localStorage.setItem("access", "synthetic-existing-account");
        sessionStorage.setItem("qa-auth-seeded", "1");
      }
    }, width === 1366);
    const foreignApi: string[] = [];
    const tokensInUrls: boolean[] = [];
    let uploads = 0;
    let saved = false;
    page.on("request", request => {
      if ([first, second].some(token => request.url().includes(token) || request.headers().referer?.includes(token))) {
        tokensInUrls.push(true);
      }
    });
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname !== "/api/v1/results/school-reports/photo-link/") {
        foreignApi.push(url.pathname);
        return route.fulfill({ json: {} });
      }
      expect(request.method()).toBe("POST");
      expect(url.search).toBe("");
      expect(request.headers()["x-tenant-code"]).toBe("godmin");
      expect(request.headers().authorization).toBeUndefined();
      expect(request.headers().referer).toBeUndefined();
      if (request.headers()["content-type"].includes("application/json")) {
        const token = request.postDataJSON().token;
        if (token === second) return route.fulfill({ status: 410, json: { detail: "개인 링크가 만료됐습니다." } });
        expect(request.postDataJSON()).toEqual({ token: first });
        return route.fulfill({ json: { status: saved ? "submitted" : "ready", exam_label: exam } });
      }
      const content = request.postDataBuffer()!;
      expect(content.includes(pixel)).toBeTruthy();
      const form = content.toString("latin1");
      expect(form).toContain(first);
      expect(form).not.toContain("private-name");
      expect(Array.from(form.matchAll(/form-data; name="([^"]+)"/g), match => match[1])).toEqual(["token", "file"]);
      uploads++;
      if (uploads === 1) return route.fulfill({ status: 503, json: {} });
      saved = true;
      return route.fulfill({ json: { status: "submitted", exam_label: exam } });
    });
    await gotoAndSettle(page, entry + "#" + first);
    await expect(page).toHaveURL(entry);
    await expect(page.getByText(exam)).toBeVisible();
    await expect(page.getByTestId("login-submit")).toHaveCount(0);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.innerHTML.includes("A".repeat(43)))).toBe(false);
    expect(await page.evaluate(() => JSON.stringify(history.state).includes("A".repeat(43)))).toBe(false);
    await page.screenshot({ path: info.outputPath("photo-entry-" + width + ".png") });
    await page.reload();
    const camera = page.getByLabel("성적표 촬영", { exact: true });
    const album = page.getByLabel("성적표 사진 선택", { exact: true });
    await expect(camera).toHaveAttribute("capture", "environment");
    await album.setInputFiles({ ...file, buffer: Buffer.alloc(0) });
    await expect(page.getByRole("alert")).toContainText("빈 사진");
    await album.setInputFiles({ ...file, mimeType: "application/pdf", name: "qa.pdf" });
    await expect(page.getByRole("alert")).toContainText("JPG");
    await album.setInputFiles({ ...file, buffer: Buffer.from("damaged") });
    await expect(page.getByRole("alert")).toContainText("사진을 열 수 없어요");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "사진 촬영" }).click();
    await (await chooser).setFiles(file);
    const preview = page.getByRole("img", { name: "제출할 성적표 사진 미리보기" });
    await expect(preview).toBeVisible();
    const oldSource = await preview.getAttribute("src");
    await album.setInputFiles(file);
    await expect(preview).toBeVisible();
    await expect(preview).not.toHaveAttribute("src", oldSource!);
    expect(uploads).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath("photo-preview-" + width + ".png") });
    await page.getByRole("button", { name: "이 사진 제출하기" }).click();
    await expect(page.getByRole("alert")).toContainText("제출 결과");
    await expect(preview).toBeVisible();
    await page.getByRole("button", { name: "다시 제출하기" }).evaluate(button => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(page.getByText("성적표 제출 완료")).toBeVisible();
    await page.reload();
    await expect(page.getByText("성적표 제출 완료")).toBeVisible();
    await expect(album).toHaveCount(0);
    await page.evaluate(token => { location.hash = token; }, second);
    await expect(page.getByRole("alert")).toContainText("만료");
    await expect(page).toHaveURL(entry);
    await expect(page.getByText("성적표 제출 완료")).toHaveCount(0);
    await page.evaluate(() => { location.hash = "malformed%3F-unsafe"; });
    await expect(page.getByRole("alert")).toContainText("개인 제출 링크");
    await expect(page).toHaveURL(entry);
    expect(await page.evaluate(() => sessionStorage.getItem("academy:report-photo"))).toBeNull();
    expect(uploads).toBe(2);
    expect(tokensInUrls).toEqual([]);
    expect(foreignApi).toEqual([]);
    if (width === 1366) expect(await page.evaluate(() => localStorage.getItem("access"))).toBe("synthetic-existing-account");
  });
}

test("저장소가 막혀도 처음 받은 링크를 확인하고 주소만 다시 열면 타인 제출을 허용하지 않는다", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("tenantCode", "godmin");
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "academy:report-photo") throw new Error("disabled");
      return set.call(this, key, value);
    };
  });
  let checks = 0;
  await page.route("**/api/v1/**", route => {
    expect(route.request().postDataJSON()).toEqual({ token: first });
    checks++;
    return route.fulfill({ json: { status: "ready", exam_label: exam } });
  });
  await gotoAndSettle(page, entry + "#" + first);
  await expect(page.getByText(exam)).toBeVisible();
  const previous = checks;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("개인 제출 링크");
  await expect(page.getByRole("button", { name: "사진 촬영" })).toHaveCount(0);
  expect(checks).toBe(previous);
});
