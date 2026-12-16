import { expect, type Page, type TestInfo } from "@playwright/test";

export async function verifyStudentHomeGuide(page: Page, testInfo: TestInfo, width: number): Promise<void> {
  await expect(page.getByRole("link", { name: "QR 출석", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "전체 메뉴 보기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "프로필 메뉴", exact: true })).toBeVisible();

  const ask = page.getByRole("button", { name: "학습 도우미에게 물어보기" });
  await ask.click();
  const assistant = page.getByRole("dialog", { name: "학습 도우미" });
  await assistant.getByLabel("질문 입력").fill("영상 어디서 봐?");
  await assistant.getByRole("button", { name: "보내기" }).click();
  await expect(assistant.getByRole("link", { name: "영상 보기" })).toHaveAttribute("href", "/student/video");
  await assistant.getByRole("button", { name: "숙제 어디서 해?" }).click();
  await expect(assistant.getByRole("link", { name: "과제 제출" })).toHaveAttribute("href", "/student/submit/assignment");
  await assistant.getByRole("button", { name: "성적 어디서 봐?" }).click();
  await expect(assistant.getByRole("link", { name: "시험 성적" })).toHaveAttribute("href", "/student/grades");
  await expect(assistant.getByRole("button", { name: "미제출 알림" })).toBeVisible();
  await assistant.getByRole("button", { name: "닫기" }).click();
  await expect(ask).toBeFocused();

  const help = page.getByRole("button", { name: "학생 사용 가이드", exact: true });
  await help.click();
  const guide = page.getByRole("dialog", { name: "학생 사용 가이드", exact: true });
  const topics = guide.locator("button[data-topic]");
  await expect(guide.getByRole("heading", { level: 3 })).toHaveText(["처음 시작", "등원과 수업", "과제", "영상", "메뉴와 도움말"]);
  await expect(topics).toHaveCount(8);
  for (let index = 0; index < 8; index++) {
    const topic = topics.nth(index);
    const title = await topic.innerText();
    await topic.click();
    const article = guide.getByRole("article");
    await expect(article.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(article.getByRole("heading", { name: "막혔을 때", exact: true })).toBeAttached();
    const picture = article.getByRole("img");
    await expect(picture).toHaveAccessibleName(/\S/);
    await expect.poll(() => picture.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    if (index === 3) {
      const path = testInfo.outputPath(`student-guide-${width}.png`);
      await article.screenshot({ path, animations: "disabled" });
      await testInfo.attach(`student-guide-${width}`, { path, contentType: "image/png" });
    }
    await guide.getByRole("button", { name: "목차로 돌아가기" }).click();
  }
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
}
