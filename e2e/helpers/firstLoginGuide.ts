import { expect, type Locator, type Page } from "@playwright/test";

function isVisibleWithin(locator: Locator, waitMs: number): Promise<boolean> {
  if (waitMs === 0) return locator.isVisible();
  return locator
    .waitFor({ state: "visible", timeout: waitMs })
    .then(() => true)
    .catch(() => false);
}

export async function acknowledgeFirstLoginGuideIfVisible(page: Page, waitMs = 2_000): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "계정 안내" });
  if (!(await isVisibleWithin(dialog, waitMs))) return;
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  await expect(dialog).toBeHidden();
}

export async function acknowledgeInitialAccountPromptsIfVisible(page: Page): Promise<void> {
  const passwordDialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
  const protectedPath = /^\/(?:student|workspace)(?:\/|$)/.test(new URL(page.url()).pathname);
  const shell = page.locator('[data-app="admin"], [data-app="teacher"], [data-app="student"]');
  const guide = page.getByRole("dialog", { name: "계정 안내" });
  // ProtectedRoute renders the outlet and prompt in the same commit. A prompt can
  // appear first while the outlet loads. Public pages keep their original grace period.
  const initialState = protectedPath
    ? shell.or(passwordDialog).or(guide).filter({ visible: true }).first()
    : passwordDialog;
  const stateVisible = await isVisibleWithin(initialState, 5_000);
  if (stateVisible && (await passwordDialog.isVisible())) {
    await expect(passwordDialog).toContainText(
      "나중에 변경해도 계속 이용할 수 있습니다",
    );
    await passwordDialog
      .getByRole("button", { name: "위험을 이해했고 나중에", exact: true })
      .click();
    await expect(passwordDialog).toBeHidden();
  }

  await acknowledgeFirstLoginGuideIfVisible(page, protectedPath && stateVisible ? 0 : 2_000);
}
