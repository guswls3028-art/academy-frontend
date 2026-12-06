import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";

/** Read-only checks shared by the isolated promotion and production guide journeys. */
export async function verifyTeacherHandbook(page: Page, testInfo: TestInfo, label: string) {
  const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
  const chapters = book.getByRole("combobox", { name: "업무별 목차", exact: true });
  await chapters.selectOption("homework");
  await book.getByRole("button", { name: "← 이전 단원" }).click();
  await expect(chapters).toHaveValue("classes");
  await book.getByRole("button", { name: "다음 단원 →" }).click();
  await expect(book.getByRole("heading", { name: "과제 배정·제출 확인·평가", exact: true })).toBeVisible();
  await book.getByRole("button", { name: "다음 쪽 →" }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(book.getByRole("heading", { name: "차시의 과제 열기", exact: true })).toBeVisible();
  const image = book.locator("figure img");
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  await book.locator("summary").filter({ hasText: "짧은 시연 보기" }).click();
  const video = book.locator("video");
  await video.evaluate((element: HTMLVideoElement) => element.play());
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.2);
  await video.evaluate((element: HTMLVideoElement) => element.pause());
  await testInfo.attach(label, { body: await video.screenshot(), contentType: "image/png" });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    book.getByRole("link", { name: "과제와 제출물 편 PDF 다운로드" }).click(),
  ]);
  const saved = testInfo.outputPath(label + ".pdf");
  await download.saveAs(saved);
  const [actual, expected] = await Promise.all([readFile(saved), readFile("src/shared/ui/guide/documents/chapters/homework.pdf")]);
  expect(actual.equals(expected)).toBe(true);
}
