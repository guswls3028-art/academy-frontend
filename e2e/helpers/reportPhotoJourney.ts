import type { Page } from "@playwright/test";
import { expect } from "../fixtures/strictTest";
import { assertNoHorizontalOverflow, assertQaStudentParentRuntime, QA_BASE, QA_TENANT } from "./qaStudentParentScenario";
import { gotoAndSettle } from "./wait";

type PhotoEntry =
  | { kind: "link"; token: string }
  | { kind: "student"; period: URLSearchParams }
  | { kind: "parent"; period: URLSearchParams; childId: number };

// The caller owns the isolated browser boundary, synthetic family and its cleanup.
// Only use a disposable token issued inside the same QA tenant, never an actual message.
export async function submitSyntheticReportPhoto(page: Page, entry: PhotoEntry, png: Buffer) {
  assertQaStudentParentRuntime();
  const publicLink = entry.kind === "link";
  const path = publicLink ? "/report-photo" : "/student/submit/school-report?" + entry.period.toString();
  const endpoint = "/api/v1/results/school-reports/" + (publicLink ? "photo-link/" : "me/photo/");
  if (publicLink) {
    await page.addInitScript(code => sessionStorage.setItem("tenantCode", code), QA_TENANT);
    await gotoAndSettle(page, QA_BASE + path + "#" + entry.token);
    await expect(page).toHaveURL(QA_BASE + path);
  } else {
    await gotoAndSettle(page, QA_BASE + path);
  }
  const picker = page.getByLabel("성적표 사진 선택", { exact: true });
  await expect(picker).toBeAttached();
  await picker.setInputFiles({ name: "qa-report.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("img", { name: "제출할 성적표 사진 미리보기" })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  const posted = page.waitForResponse(response => {
    const request = response.request();
    return new URL(response.url()).pathname === endpoint && request.method() === "POST"
      && request.headers()["content-type"]?.includes("multipart/form-data");
  }, { timeout: 90_000 });
  await page.getByRole("button", { name: "이 사진 제출하기" }).click();
  const response = await posted;
  const headers = response.request().headers();
  expect(headers["x-tenant-code"]).toBe(QA_TENANT);
  expect(Boolean(headers.authorization)).toBe(!publicLink);
  expect(headers["x-student-id"]).toBe(entry.kind === "parent" ? String(entry.childId) : undefined);
  expect(response.status()).toBe(200);
  const receipt = await response.json();
  expect(Object.keys(receipt).sort()).toEqual(["exam_label", "status"]);
  expect(receipt.status).toBe("submitted");
  await expect(page.getByText(/성적표 제출 완료|성적표 원본을 받았어요|^제출 완료$/).first()).toBeVisible();
  if (publicLink) {
    await page.reload();
    await expect(page.getByText("성적표 제출 완료", { exact: true })).toBeVisible();
    await expect(picker).toHaveCount(0);
  }
}
