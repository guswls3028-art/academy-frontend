import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

// Exercise the actual Pages handler and pure client functions without a network or DOM.
function moduleUrl(file, imports = {}) {
  const raw = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
  const src = stripTypeScriptTypes(raw).replace(/from "([^"]+)"/g, (_, name) => {
    const url = imports[name] ?? (name.startsWith("../src/") ? moduleUrl(name.slice(3) + ".ts") : null);
    assert.ok(url, "Unexpected dependency " + name);
    return 'from "' + url + '"';
  });
  return "data:text/javascript;base64," + Buffer.from(src).toString("base64");
}

test("both academy hosts use their own first HTML and fallback icons", async (t) => {
  const { onRequestGet } = await import(moduleUrl("functions/[[path]].ts"));
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const env = { ASSETS: { fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }) } };
  for (const host of ["xn--oj4bo6fugp3an0c.com", "www.xn--oj4bo6fugp3an0c.com", "hakwonplus.com"]) {
    const get = path => onRequestGet({ request: new Request("https://" + host + path), env });
    const academy = host !== "hakwonplus.com";
    const initial = await (await get("/login")).text();
    const title = initial.match(/<meta name="apple-mobile-web-app-title" content="([^"]+)"/)?.[1];
    assert.equal(title, academy ? "정성원영어" : "학원플러스");
    const prefix = academy ? "/tenants/jeongseongwon-lab/" : "/tenants/hakwonplus/";
    assert.ok(initial.includes('<link rel="apple-touch-icon" href="' + prefix));
    for (const path of ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/favicon.ico"]) {
      const icon = await get(path);
      assert.equal(icon.status, 307);
      const url = new URL(icon.headers.get("location"));
      assert.equal(url.host, host);
      assert.ok(url.pathname.startsWith(prefix));
      assert.ok(readFileSync(new URL("../../public" + url.pathname, import.meta.url)).length > 0);
    }
  }
});

test("worksheet print and preview escape the active academy name for all three outputs", async () => {
  const { buildWorksheetPdfHtml, buildWorksheetPreviewHtml } = await import(moduleUrl(
    "src/app_admin/domains/tools/problem-studio/utils/worksheetPdf.ts",
    { "@/shared/utils/pdfModules": "data:text/javascript,export const loadPdfModules=undefined" },
  ));
  const draft = { title: "영어", className: "", teacher: "", subject: "영어", instructions: "", questions: [], date: "" };
  for (const kind of ["questions", "answers", "explanations"]) {
    for (const build of [buildWorksheetPdfHtml, buildWorksheetPreviewHtml]) {
      assert.match(build(draft, kind), /HakwonPlus 문제 제작 스튜디오/);
      const output = build(draft, kind, {
        titleFontFamily: "a", bodyFontFamily: "a", academyName: "정성원영어 <검수>",
        titleSizePt: 14, bodySizePt: 11, lineSpacingPercent: 145, questionSpacingPt: 12,
      });
      assert.match(output, /정성원영어 &lt;검수&gt; 문제 제작 스튜디오/);
      assert.doesNotMatch(output, /HakwonPlus/);
    }
  }
});

test("unassigned grades and links stay empty after reading the student or registration again", async () => {
  const { mapStudent, fetchRegistrationRequests } = await import(moduleUrl("src/shared/api/contracts/students.ts", {
    "./publicRegistration": "data:text/javascript,export const normalizePhone=v=>v,submitRegistrationRequest=null,checkSignupDuplicate=null,sendExistingCredentials=null",
    "./accountPasswordDefaults": "data:text/javascript,export const fetchAccountPasswordSettings=null",
    "@/shared/auth/loginIdentifier": "data:text/javascript,export const normalizeLoginIdentifier=v=>v",
    "@/shared/api/axios": "data:text/javascript,export default {get:async()=>({data:{results:[{grade:null,student:null}]}})}",
  }));
  for (const value of [null, undefined, "", "  ", false]) {
    const student = mapStudent({ grade: value, enrollments: [{ lecture_id: value }] });
    assert.equal(student.grade, null);
    assert.equal(student.enrollments[0].lectureId, null);
  }
  const previous = { high_school: "이전고", high_school_class: "1", major: "문과", middle_school: "고양중학교" };
  assert.equal(mapStudent({ ...previous, school_type: "MIDDLE" }).school, "고양중학교");
  const empty = mapStudent({ ...previous, school_type: "ELEMENTARY" });
  assert.deepEqual([empty.school, empty.schoolClass, empty.major], [null, null, null]);
  assert.equal(mapStudent({ school_type: "ELEMENTARY", ...previous, elementary_school: "중앙" }).school, "중앙");
  assert.equal(mapStudent({ high_school: "한빛고" }).school, "한빛고");
  const student = mapStudent({ id: "30", grade: " 3 ", enrollments: [{ lecture_id: 6 }] });
  assert.equal(student.id, 30);
  assert.equal(student.grade, 3);
  assert.equal(student.enrollments[0].lectureId, 6);
  const { data } = await fetchRegistrationRequests();
  assert.equal(data[0].studentId, null);
  assert.equal(data[0].grade, null);
});

test("school suffixes outrank letters in the name and placeholder contacts never register", async () => {
  const { schoolLevelFromName, schoolLevelError, schoolEntryError, gradeError, schoolNameOrLevel } = await import(moduleUrl("src/shared/product/students/schoolLevel.ts"));
  const { contactError } = await import(moduleUrl("src/shared/product/students/contactError.ts"));
  assert.equal(schoolLevelFromName("고양중학교 "), "MIDDLE");
  assert.equal(schoolLevelFromName("중앙초등학교"), "ELEMENTARY");
  assert.equal(schoolLevelFromName("고운초"), "ELEMENTARY");
  assert.equal(schoolLevelFromName("중앙고등학교"), "HIGH");
  assert.equal(schoolLevelFromName("미정"), undefined);
  const levels = ["ELEMENTARY", "MIDDLE", "HIGH"];
  const legacy = { school: "고양중학교", schoolType: "HIGH" };
  assert.match(schoolEntryError(legacy, levels), /중등.*고등/);
  assert.equal(schoolEntryError(legacy, levels, legacy), null);
  assert.equal(schoolEntryError({ school: "중앙", schoolType: "ELEMENTARY" }, levels), null);
  assert.equal(schoolEntryError({ school: "", schoolType: "ELEMENTARY" }, levels), null);
  assert.equal(schoolLevelError("가상초", "ELEMENTARY", ["ELEMENTARY", "MIDDLE", "HIGH"]), null);
  assert.equal(schoolLevelError("", "ELEMENTARY", ["ELEMENTARY", "MIDDLE", "HIGH"]), null);
  assert.equal(schoolNameOrLevel({ school: null, schoolType: "ELEMENTARY", grade: 2 }), "초등");
  assert.equal(schoolNameOrLevel({ school: null, schoolType: "HIGH", grade: null }), null);
  assert.equal(schoolNameOrLevel({ school: "가상고", schoolType: "HIGH", grade: 2 }), "가상고");
  assert.match(schoolLevelError("가상고등학교", "MIDDLE", ["ELEMENTARY", "MIDDLE"]), /초등·중등/);
  assert.equal(schoolLevelError("가상초등학교", "ELEMENTARY", ["ELEMENTARY", "MIDDLE"]), null);
  assert.ok(gradeError("4", "MIDDLE"));
  assert.equal(gradeError("6", "ELEMENTARY"), null);
  for (const bad of ["01000000000", "010111122223", "0101111222"]) {
    assert.ok(contactError(bad, "", false));
    assert.ok(contactError("", bad, true));
  }
  assert.equal(contactError("01012340001", "", false), null);
  assert.equal(contactError("", "01012340001", true), null);
});

test("assistant and auto-send descriptions respect academy and recipient", async () => {
  const { replyTo, messageSettings } = await import(moduleUrl(
    "src/app_student/domains/dashboard/assistant/answers.ts",
    { "@/shared/product/schoolReports/period": moduleUrl("src/shared/product/schoolReports/period.ts") },
  ));
  assert.match(replyTo("알림 설정", true).text, /메시지 알림/);
  assert.match(replyTo("알림 설정").text, /미제출 알림/);
  assert.match(replyTo("답변 알림", true).text, /상단/);
  assert.doesNotMatch(replyTo("수업 시간표", true).text, /아래/);
  assert.equal(replyTo("학원비 납부 알림", true).links[0][1], "/student/fees");
  assert.doesNotMatch(replyTo("알림함", true).text, /메시지 알림/);
  assert.doesNotMatch(messageSettings(true).text, /미제출/);
  const { recipientDescription: label } = await import(moduleUrl("src/shared/product/recipientDescription.ts"));
  assert.match(label("clinic_check_in", true, ""), /학부모 번호로 대신/);
  assert.equal(label("clinic_check_in", false, "공용"), "공용");
  assert.equal(label("payment_complete", false, "기본", true), "기본");
  assert.match(label("payment_complete", true, "", true), /새로 완납.*학생에게.*휴대폰이 없으면.*학부모 계정과 일치/);
  assert.match(label("payment_complete", true, "", "off"), /꺼져 있습니다.*켜면 이후 새로 완납.*학생에게/);
  assert.equal(label("payment_complete", false, "기본", "off"), "기본");
  for (const ready of [false, undefined]) {
    const hint = label("payment_complete", true, "", ready);
    assert.match(hint, /보낼 수 없습니다.*수납\/결제/);
    assert.doesNotMatch(hint, /양식이 없어|보냅니다/);
  }
  assert.match(label("registration_approved_parent", true, ""), /별도로 선택/);
});

test("clinic destinations follow explicit fallback eligibility and show only the final four digits", async () => {
  const { clinicRecipientHint: hint } = await import(moduleUrl("src/shared/product/recipientDescription.ts"));
  const parent = { role: "parent", phone: "010-2222-1234" };
  const student = { role: "student", phone: "010-3333-5678" };
  const fallback = { ...parent, student_fallback: "parent" };
  assert.match(hint("student", [fallback]), /학부모 번호 끝 1234로 대신/);
  assert.doesNotMatch(hint("both", [fallback]), /2222|한 번/);
  assert.doesNotMatch(hint("student", [parent]), /대신|1234/);
  assert.match(hint("both", [parent]), /1234로만/);
  assert.match(hint("parent", [student]), /보낼 수 없/);
  assert.match(hint("both", [student, parent]), /5678.*1234/);
  assert.doesNotMatch(hint("student", [student, parent]), /3333|1234/);
  assert.match(hint("student"), /새로 불러/);
});

test("payment activity uses the selected child and drops stale responses", async () => {
  const { recentPayments, familyPayments } = await import(moduleUrl("src/app_student/shared/api/familyPayments.ts", {
    "@/shared/api/parentStudentSelection": "data:text/javascript,export const getParentStudentId=()=>globalThis.child",
    "@student/shared/api/student.api": "data:text/javascript,export default {get:async()=>{globalThis.child=2;return {data:[]}}}",
    "@student/shared/api/queryKeys": "data:text/javascript,export const studentQueryKeys={feesPayments:id=>['pay',id]}",
  }));
  const now = Date.parse("2026-12-31T09:00:00Z");
  const rows = ["12-31", "12-25", "12-24"].map(day => ({ paid_at: "2026-" + day + "T09:00:00Z" }));
  assert.deepEqual(recentPayments(rows, now), rows.slice(0, 2));
  globalThis.child = 1;
  try {
    const query = familyPayments(1);
    assert.deepEqual(query.queryKey, ["pay", 1]);
    await assert.rejects(query.queryFn({}), /자녀가 변경/);
    await assert.rejects(query.queryFn({}), /자녀가 변경/);
  } finally {
    delete globalThis.child;
  }
});
