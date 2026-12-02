import type { Locator } from "@playwright/test";
import { expect } from "../fixtures/strictTest";

export async function expectOmrUploadRetry(dialog: Locator) {
  const retry = dialog.getByRole("button", { name: "올리고 채점하기", exact: true });
  const notice = dialog.getByRole("status").filter({ hasText: "등록 작업 응답을 확인하지 못했습니다" });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("‘올리고 채점하기’를 다시");
  await expect(retry).toBeEnabled();
}
