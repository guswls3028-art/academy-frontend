import type { Locator, Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { assertInteractiveSurface } from "../helpers/assertInteractiveSurface";
import { contrast } from "../../src/shared/theme/accent";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

async function expectReadableControl(control: Locator) {
  const colors = await control.evaluate((element) => {
    const toHex = (value: string) => {
      const numbers = (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      return "#" + numbers.map((channel) => Math.round(value.startsWith("color(srgb") ? channel * 255 : channel)
        .toString(16).padStart(2, "0")).join("");
    };
    let parent: Element | null = element;
    while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    return { text: toHex(getComputedStyle(element).color), background: toHex(getComputedStyle(parent ?? element).backgroundColor) };
  });
  expect.soft(contrast(colors.text, colors.background), JSON.stringify(colors)).toBeGreaterThanOrEqual(4.5);
}

async function expectPortalSurface(page: Page, portal: Locator) {
  const surface = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--color-bg-surface)";
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  expect.soft(await portal.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(surface);
}

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function seedLocalAdmin(page: Page): Promise<Array<Record<string, unknown>>> {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");
  const createdLectures: Array<Record<string, unknown>> = [];

  await page.route("**/api/v1/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (["/lectures/lectures/", "/lectures/lectures/with-schedule-settings/"].includes(path) && route.request().method() === "POST") {
      createdLectures.push(route.request().postDataJSON() as Record<string, unknown>);
      return json({ id: 901, ...createdLectures[createdLectures.length - 1] });
    }
    if (path === "/lectures/lectures/") return json({ count: 0, results: [] });
    if (path === "/lectures/lectures/instructor-options/") {
      return json([{ name: "관리자", type: "owner" }]);
    }
    if (path === "/staffs/me/") {
      return json({
        is_authenticated: true,
        is_superuser: true,
        is_staff: true,
        is_payroll_manager: true,
        is_owner: true,
        owner_display_name: "관리자",
      });
    }
    return json({ count: 0, results: [] });
  });

  await installLocalAuthApiStubs(page);
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  return createdLectures;
}

test.describe("강의 생성 반응형 회귀", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const width of [390, 1100, 1366]) {
    test(`${width}px 확대된 시간 목록에서 휠로 고른 시간과 기존 종료 시간을 유지한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await seedLocalAdmin(page);
      await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const addLecture = page.getByRole("button", { name: "강의 추가", exact: true });
      await expect(addLecture).toBeVisible({ timeout: 30_000 });
      await addLecture.click();
      await page.addStyleTag({ content: ".time-picker__list { zoom: 1.1; }" });
      const start = page.getByRole("button", { name: "시작 시간 선택", exact: true });
      const end = page.getByRole("button", { name: "종료 시간 선택", exact: true });
      const picker = page.getByRole("dialog", { name: "시간 선택", exact: true });
      const input = picker.getByLabel("분 단위 직접 입력");
      const apply = picker.getByRole("button", { name: "적용", exact: true });
      const list = picker.locator(".time-picker__list");

      if (width === 1366) {
        await end.click();
        await picker.getByRole("button", { name: "오후", exact: true }).click();
        await list.hover();
        await page.mouse.wheel(0, 80);
        await expect(input).toHaveValue("12:30");
        await page.keyboard.press("Escape");
      }
      await start.click();
      await input.fill("16:30");
      await apply.click();
      await start.click();
      await list.hover();
      await page.mouse.wheel(0, 240);
      await expect(start).toHaveText("오후 5:30");
      await expect(input).toHaveValue("17:30");
      await apply.click();
      await expect(start).toHaveText("오후 5:30");

      await end.click();
      await input.fill("19:20");
      await apply.click();
      await start.click();
      await expect(input).toHaveValue("17:30");
      await apply.click();
      await expect(end).toHaveText("오후 7:20");
      await page.clock.install();
      await end.click();
      // 초기 정렬 후에도 분 단위 원본을 보존하는지 지연 반영까지 확인한다.
      await page.clock.runFor(350);
      await expect(input).toHaveValue("19:20");
      await page.keyboard.press("Escape");
      await expect(end).toHaveText("오후 7:20");
    });
  }

  test("강사 목록을 불러오는 동안 Enter를 눌러도 취소하지 않는다", { tag: "@dialog-journey" }, async ({ page }) => {
    const created = await seedLocalAdmin(page);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/lectures/lectures/instructor-options/", async route => {
      await pending;
      await route.fulfill({ json: [{ name: "관리자", type: "owner" }] });
    });
    await page.goto(`${BASE}/workspace/lectures`);
    await page.getByRole("button", { name: "강의 추가", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "강의 추가" });
    try {
      await expect(modal.getByRole("button", { name: "등록", exact: true })).toBeDisabled();
      await modal.press("Enter");
      await expect(modal).toBeVisible();
      expect(created).toEqual([]);
    } finally { release(); }
    await expect(modal).toBeVisible();
    await expect(modal.getByLabel("강의 이름 (필수)")).toBeVisible();
  });

  test("달력에서 Escape는 날짜 선택만 닫고 작성 중인 강의를 보존한다", { tag: "@dialog-journey" }, async ({ page }) => {
    await seedLocalAdmin(page);
    await page.goto(`${BASE}/workspace/lectures`);
    await page.getByRole("button", { name: "강의 추가", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "강의 추가" });
    await modal.getByLabel("강의 이름 (필수)").fill("날짜 선택 중인 강의");
    await modal.locator("button.shared-date-picker-trigger").first().click();
    const calendar = page.getByRole("dialog", { name: "날짜 선택" });
    await expect(calendar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(calendar).toHaveCount(0);
    await expect(modal).toBeVisible();
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("날짜 선택 중인 강의");
    await expect(modal.locator("button.shared-date-picker-trigger").first()).toBeFocused();
    await modal.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
    const timePicker = page.getByRole("dialog", { name: "시간 선택" });
    await expect(timePicker).toBeVisible();
    await timePicker.getByRole("button", { name: "적용", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(timePicker.getByRole("button", { name: "오전", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(timePicker).toHaveCount(0);
    await expect(modal.getByRole("button", { name: "시작 시간 선택", exact: true })).toBeFocused();
    await expect(modal.getByLabel("강의 이름 (필수)")).toHaveValue("날짜 선택 중인 강의");
  });

  test("390px에서 색상·과목·시간 컨트롤이 잘리지 않는다", async ({ page }) => {
    await seedLocalAdmin(page);
    await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "강의 추가", exact: true }).click();

    const form = page.locator(".lecture-create-modal-form");
    await expect(form).toBeVisible();
    await assertInteractiveSurface(
      page,
      form,
      page.getByRole("button", { name: "등록", exact: true }),
    );
    const metrics = await form.evaluate((element) => {
      const formRect = element.getBoundingClientRect();
      const controls = Array.from(
        element.querySelectorAll<HTMLElement>(
          ".color-picker-field__swatch, .saved-list-field-icon-btn, .shared-time-range-trigger, .shared-time-range-btn",
        ),
      ).filter((control) => {
        const rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });

      return {
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        clippedControls: controls
          .map((control) => {
            const rect = control.getBoundingClientRect();
            return {
              label: control.getAttribute("aria-label") ?? control.textContent?.trim() ?? control.className,
              left: rect.left,
              right: rect.right,
            };
          })
          .filter(({ left, right }) => left < formRect.left - 1 || right > formRect.right + 1),
      };
    });

    expect(metrics.scrollWidth, JSON.stringify(metrics)).toBeLessThanOrEqual(metrics.clientWidth + 1);
    expect(metrics.clippedControls, JSON.stringify(metrics)).toEqual([]);
    await expect(page.getByRole("button", { name: "등록", exact: true })).toBeVisible();
  });

  for (const theme of ["modern-white", "paper", "focus-dark"] as const) {
    for (const width of [390, 1366]) {
      test(`${width}px ${theme} 강의 생성은 읽을 수 있는 팝업과 일정 검토·취소를 거친 뒤 저장한다`, async ({ page }, info) => {
        const split = theme === "modern-white";
        await page.setViewportSize({ width, height: split && width === 1366 ? 664 : 900 });
        const createdLectures = await seedLocalAdmin(page);
        await page.addInitScript((style) => {
          localStorage.setItem("hakwonplus:appearance", JSON.stringify({ version: 1, theme: style, accent: "#ffedaa" }));
        }, theme);
        await page.goto(`${BASE}/workspace/lectures`, { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "강의 추가", exact: true }).click();

        const modal = page.getByRole("dialog", { name: "강의 추가" });
        await modal.getByLabel("강의 이름 (필수)").fill("고2 물리 안전확인반");
        await modal.getByLabel("과목 (필수)").fill("물리");
        await modal.locator("button.shared-date-picker-trigger").first().click();
        const datePopover = page.getByRole("dialog", { name: "날짜 선택" });
        await expectPortalSurface(page, datePopover);
        await expectReadableControl(datePopover.locator(".shared-date-picker-title"));
        await datePopover.locator(".shared-date-picker-cell-today").click();
        await modal.locator("button.shared-date-picker-trigger").first().click();
        await expectReadableControl(datePopover.locator(".shared-date-picker-cell-selected"));
        if (theme === "focus-dark" && width === 390) await page.screenshot({ path: info.outputPath("dark-date-popup-390.png") });
        await datePopover.locator(".shared-date-picker-cell-selected").click();

        const timePopover = page.getByRole("dialog", { name: "시간 선택" });
        await modal.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
        await expectPortalSurface(page, timePopover);
        await expectReadableControl(timePopover.getByRole("button", { name: "적용", exact: true }));
        if (theme === "focus-dark" && width === 390) await page.screenshot({ path: info.outputPath("dark-time-popup-390.png") });
        await timePopover.getByLabel("분 단위 직접 입력").fill("16:30");
        await timePopover.getByRole("button", { name: "적용", exact: true }).click();
        await modal.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
        await timePopover.getByLabel("분 단위 직접 입력").fill("17:00");
        await timePopover.getByRole("button", { name: "적용", exact: true }).click();

        const mode = modal.getByLabel("수업 운영 방식");
        await expect(mode).toHaveValue("SINGLE");
        if (split) {
          await mode.scrollIntoViewIfNeeded();
          await mode.selectOption("SPLIT");
          const add = modal.getByRole("button", { name: "반 추가", exact: true });
          const count = modal.getByText("2 / 20개 반", { exact: true });
          const firstName = modal.getByLabel("1번째 반 이름", { exact: true });
          for (const control of [add, count]) {
            await expect(control).toBeInViewport({ ratio: 1 });
            expect(await control.evaluate(el => el.getBoundingClientRect().bottom))
              .toBeLessThanOrEqual(await firstName.evaluate(el => el.getBoundingClientRect().top));
          }
          await modal.getByLabel("1번째 반 기본 요일").selectOption("3");
          await modal.getByLabel("2번째 반 기본 요일").selectOption("4");
          await add.click();
          const thirdName = modal.getByLabel("3번째 반 이름", { exact: true });
          await expect(thirdName).toBeFocused();
          await expect(thirdName).toBeInViewport({ ratio: 1 });
          await expect(modal.getByText("3 / 20개 반", { exact: true })).toBeVisible();
          await page.keyboard.insertText("C반");
        }
        await modal.getByRole("button", { name: "등록", exact: true }).click();
        const confirmation = page.getByRole("alertdialog", { name: "강의 생성 최종 확인" });
        await expectReadableControl(confirmation.getByRole("button", { name: "확인하고 만들기" }));
        await expect(confirmation.getByText("고2 물리 안전확인반", { exact: true })).toBeVisible();
        await expect(confirmation.getByText("16:30~17:00", { exact: true })).toBeVisible();
        if (split) await expect(confirmation.getByText("A반 (수) · B반 (목) · C반 (금)", { exact: true })).toBeVisible();
        await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeFocused();
        expect(await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
        expect(createdLectures).toHaveLength(0);
        await confirmation.getByRole("button", { name: "다시 확인" }).click();
        expect(createdLectures).toHaveLength(0);

        await modal.getByRole("button", { name: "등록", exact: true }).click();
        await page.getByRole("alertdialog", { name: "강의 생성 최종 확인" })
          .getByRole("button", { name: "확인하고 만들기" })
          .click();
        await expect.poll(() => createdLectures.length).toBe(1);
        if (split) expect(createdLectures[0]).toMatchObject({
          schedule_mode: "SPLIT",
          schedule_defaults: [{ label: "A반", weekday: 3 }, { label: "B반", weekday: 4 }, { label: "C반", weekday: 5 }],
        });
      });
    }
  }
});
