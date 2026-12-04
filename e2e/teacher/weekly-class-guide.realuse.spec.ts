import { expect, test } from "../fixtures/strictTest";
import { api, assertNoHorizontalOverflow, assertQaStudentParentRuntime, createQaFamily, expectApi,
  installQaStudentParentBoundary, loginAdmin, loginApi, seedBrowserAuth, selectParentStudentThroughUi,
  QA_BASE, QA_STUDENT_PASSWORD, STUDENT_PARENT_REALUSE_ENABLED } from "../helpers/qaStudentParentScenario";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { gotoAndSettle } from "../helpers/wait";
import type { Report, Member } from "../../src/shared/weeklyGuide/api";

test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });
test.setTimeout(300_000);
test("처음 사용하는 조교가 반 권한을 받아 두 학생의 학부모 리포트를 각각 발송하고 다시 확인한다", async ({ browser, page, request }, info) => {
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "격리 개발 배포에서 실행");
  assertQaStudentParentRuntime();
  const boundary = await installQaStudentParentBoundary(page, request);
  const admin = await loginAdmin(request);
  const stamp = Date.now();
  const family = await createQaFamily(request, admin.access, "weekly-guide-" + stamp, 2);
  const [first, second] = family.students;
  const feedback = [
    { student: first, completion: "0", exam: "계산식 다시 확인", homework: "단위까지 적어 보기" },
    { student: second, completion: "80", exam: "풀이 순서 정리", homework: "틀린 문제 다시 풀기" },
  ] as const;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const lecture = await expectApi<{id:number}>(request, "POST", "/lectures/lectures/", admin.access, {
    title: "QA 주간 과학 " + stamp, name: "QA 과학", subject: "과학", start_date: date, is_active: true,
  });
  const session = await expectApi<{id:number}>(request, "POST", "/lectures/sessions/", admin.access, {
    lecture: lecture.id, title: "1주차", order: 1, date,
  });
  const enrollments = await expectApi<{id:number}[]>(request, "POST", "/enrollments/bulk_create/", admin.access, {lecture: lecture.id, students: family.students.map(s => s.id)});
  await expectApi(request, "POST", "/enrollments/session-enrollments/bulk_create/", admin.access, {session: session.id, enrollments: enrollments.map(e => e.id)});
  const staffName = "QA 수업 담당 " + stamp;
  const account = "qa-weekly-" + stamp;
  const staff = await expectApi<{id:number}>(request, "POST", "/staffs/", admin.access, {
    name: staffName, phone: "", role: "ASSISTANT", position: "ASSISTANT", pay_type: "HOURLY", username: account, password: QA_STUDENT_PASSWORD,
  });
  const staffToken = await loginApi(request, account, QA_STUDENT_PASSWORD);
  const base = `/results/admin/sessions/${session.id}/weekly-guide/`;
  const entry = `/workspace/mobile/classes/${lecture.id}/sessions/${session.id}`;
  const url = QA_BASE + entry + "/weekly-guide";
  const ungranted = await api(request, "GET", base, staffToken.access);
  expect(ungranted.status).toBe(403);
  const members = await expectApi<{members:Member[]}>(request, "GET", base + "grants/", admin.access);
  const member = members.members.find(m => m.name === staffName);
  expect(member).toBeDefined();
  const grant = { membership_id: member!.membership_id, granted: true };
  let parentContext;
  let awaitingReceipts = false;
  try {
    const assistantContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      const assistant = await assistantContext.newPage();
      const staffBoundary = await installQaStudentParentBoundary(assistant, request);
      await seedBrowserAuth(assistant, staffToken);
      await gotoAndSettle(assistant, url);
      await acknowledgeInitialAccountPromptsIfVisible(assistant);
      await expect(assistant.getByRole("alert")).toContainText("발송 담당자 지정을 요청");
      await seedBrowserAuth(page, admin);
      await page.setViewportSize({ width: 1366, height: 900 });
      await gotoAndSettle(page, QA_BASE + `/workspace/lectures/${lecture.id}/sessions/${session.id}/scores`);
      await acknowledgeInitialAccountPromptsIfVisible(page);
      await page.getByRole("checkbox", { name: first.name + " 선택", exact: true }).check();
      await page.getByRole("button", { name: "주간 리포트 작성", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: first.name, exact: true })).toBeChecked();
      await page.getByRole("button", { name: "출결 안내", exact: true }).click();
      await page.getByRole("button", { name: "주간 리포트", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: first.name, exact: true })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: second.name, exact: true })).not.toBeChecked();
      await page.getByText("이 강의의 발송 담당자 관리", { exact: true }).click();
      const grantBox = page.getByRole("checkbox", { name: staffName, exact: true });
      await expect(grantBox).not.toBeChecked();
      await grantBox.click();
      await expect(grantBox).toBeChecked();
      await expect.poll(async () => (await api(request, "GET", base, staffToken.access)).status).toBe(200);
      await assistant.getByRole("button", { name: "다시 확인" }).click();
      await expect(assistant.getByRole("heading", { name: "학생별 리포트" })).toBeVisible();
      await gotoAndSettle(assistant, QA_BASE + entry);
      await acknowledgeInitialAccountPromptsIfVisible(assistant);
      await assistant.getByRole("button", { name: "수업 알림", exact: true }).click();
      await expect(assistant).toHaveURL(url);
      let attendanceReads = 0;
      assistant.on("request", req => {
        if (req.method() === "GET" && new URL(req.url()).pathname === `/api/v1/lectures/weekly-guide/${session.id}/attendance/`) attendanceReads++;
      });
      await assistant.getByRole("button", { name: "출결 안내", exact: true }).click();
      await expect(assistant.getByText("이 강의 자동 발송 꺼짐", { exact: true })).toBeVisible();
      expect(attendanceReads).toBe(1);
      await expect(assistant.getByLabel("기본 수업 시작 시각")).toBeVisible();
      await assistant.getByLabel("기본 수업 시작 시각").fill("23:58");
      await assistant.getByRole("button", { name: "이 강의 자동 발송 켜기" }).click();
      await expect(assistant.getByRole("status")).toHaveText("이 강의 출결 알림 시간을 저장했습니다.");
      await expect(assistant.getByText("이 강의 자동 발송 켜짐", { exact: true })).toBeVisible();
      await assistant.getByRole("button", { name: "자동 발송 끄기", exact: true }).click();
      await expect(assistant.getByRole("status")).toHaveText("이 강의의 자동 발송을 껐습니다.");
      await expect(assistant.getByText("이 강의 자동 발송 꺼짐", { exact: true })).toBeVisible();
      expect(attendanceReads).toBe(1);
      await assistant.getByRole("button", { name: "주간 리포트", exact: true }).click();
      await assistant.getByLabel("이번 수업 내용").fill("가상 과학 수업");
      const firstRecipient = assistant.getByRole("checkbox", { name: first.name, exact: true });
      const secondRecipient = assistant.getByRole("checkbox", { name: second.name, exact: true });
      await secondRecipient.uncheck();
      await assistant.getByLabel("다음 과제", { exact: true }).fill("가상 교재 연습문제");
      for (const { student, completion, exam, homework } of feedback) {
        await assistant.getByRole("spinbutton", { name: student.name + " 숙제 이행률" }).fill(completion);
        const row = assistant.getByRole("checkbox", { name: student.name, exact: true }).locator("xpath=ancestor::div[details][1]");
        await row.getByText("피드백 · 영역별 성취도 입력", { exact: true }).click();
        await row.getByLabel("시험에서 보완할 점").fill(exam);
        await row.getByLabel("과제에서 보완할 점").fill(homework);
      }
      await assistant.getByRole("button", { name: "작성 내용 저장" }).click();
      await expect(assistant.getByRole("status")).toHaveText("작성한 내용을 저장했습니다.");
      await assistant.getByRole("button", { name: "출결 안내", exact: true }).click();
      await assistant.reload();
      await expect(assistant.getByText("이 강의 자동 발송 꺼짐", { exact: true })).toBeVisible();
      await expect(assistant.getByLabel("기본 수업 시작 시각")).toHaveValue("23:58");
      await assistant.getByRole("button", { name: "주간 리포트", exact: true }).click();
      await expect(assistant.getByLabel("이번 수업 내용")).toHaveValue("가상 과학 수업");
      await expect(assistant.getByRole("spinbutton", { name: first.name + " 숙제 이행률" })).toHaveValue("0");
      await expect(firstRecipient).toBeChecked();
      await expect(secondRecipient).not.toBeChecked();
      await firstRecipient.uncheck();
      await assistant.reload();
      await expect(assistant.getByRole("button", { name: "학생별 미리보기" })).toBeDisabled();
      await firstRecipient.check();
      await assistant.getByRole("button", { name: "학생별 미리보기" }).click();
      await expect(assistant.getByLabel("미리볼 학생").locator("option")).toHaveText([first.name]);
      await expect(assistant.getByRole("button", { name: "학부모에게 1건 발송" })).toBeVisible();
      await assistant.getByRole("button", { name: "작성으로 돌아가기" }).click();
      await secondRecipient.check();
      await assertNoHorizontalOverflow(assistant);
      await assistant.screenshot({path: info.outputPath("weekly-editor-390.png")});
      await assistant.setViewportSize({ width: 1366, height: 900 });
      await assistant.getByRole("button", { name: "학생별 미리보기" }).click();
      const selected = await expectApi<Report>(request, "GET", base, staffToken.access);
      for (const [own, sibling] of [[feedback[0], feedback[1]], [feedback[1], feedback[0]]]) {
        await assistant.getByLabel("미리볼 학생").selectOption(String(selected.students.find(s => s.student_id === own.student.id)!.enrollment_id));
        const preview = assistant.locator("pre");
        await expect(preview).toContainText(own.exam);
        await expect(preview).toContainText(own.homework);
        await expect(preview).not.toContainText(sibling.exam);
        await expect(preview).not.toContainText(sibling.homework);
      }
      await assertNoHorizontalOverflow(assistant);
      await assistant.screenshot({path: info.outputPath("weekly-preview-1366.png")});
      awaitingReceipts = true;
      await assistant.getByRole("button", { name: "학부모에게 2건 발송" }).click();
      await expect(assistant.getByRole("status")).toContainText("2건이 접수되었습니다");
      staffBoundary.assertClean();
    } finally { await assistantContext.close(); }
    const expectedRecipients = family.students.map(s => String(s.id)).sort();
    await expect.poll(async () => {
      const receipts = new Map<number, string>();
      let pageNumber = 1;
      let total;
      do {
        const logs: { count: number; results: {id: number; notification_type: string; target_id: string; status: string; provider_evidence: boolean}[] } =
          await expectApi(request, "GET", `/messaging/log/?status=success&page_size=50&page=${pageNumber}`, admin.access);
        for (const row of logs.results) {
          if (row.notification_type === "weekly_class_guide" && row.status === "sent" && row.provider_evidence
            && expectedRecipients.includes(String(row.target_id))) receipts.set(row.id, String(row.target_id));
        }
        total = logs.count;
        pageNumber++;
      } while ((pageNumber - 1) * 50 < total);
      return [...receipts.values()].sort();
    }, { timeout: 110_000, intervals: [1000, 2500, 4500] }).toEqual(expectedRecipients);
    awaitingReceipts = false;
    parentContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const parentPage = await parentContext.newPage();
    await installQaStudentParentBoundary(parentPage, request);
    await seedBrowserAuth(parentPage, await loginApi(request, family.parentPhone, family.parentPassword));
    await gotoAndSettle(parentPage, QA_BASE + `/student/weekly-reports/${session.id}?student=${first.id}`);
    await acknowledgeInitialAccountPromptsIfVisible(parentPage);
    await selectParentStudentThroughUi(parentPage, first);
    const report = parentPage.locator("article");
    await expect(report).toContainText(feedback[0].exam);
    await expect(report).toContainText(feedback[0].homework);
    await expect(report).not.toContainText(feedback[1].exam);
    await expect(report).not.toContainText(feedback[1].homework);
    await parentPage.reload();
    await expect(parentPage.locator("article")).toContainText("0%");
    await assertNoHorizontalOverflow(parentPage);
    boundary.assertClean();
  } finally {
    await parentContext?.close();
    // The worker rechecks the original actor. Preserve the isolated fixture for cleanup if admission is unsettled.
    if (!awaitingReceipts) {
      await expectApi(request, "PUT", base + "grants/", admin.access, { ...grant, granted: false });
      expect((await api(request, "GET", base, staffToken.access)).status).toBe(403);
      await expectApi(request, "DELETE", `/staffs/${staff.id}/`, admin.access, undefined, [200,204]);
    }
    // The isolated tenant cleanup verifies mock receipts against their still-owned enrollment and
    // published report, then removes the entire disposable tenant and reads back zero.
  }
});
