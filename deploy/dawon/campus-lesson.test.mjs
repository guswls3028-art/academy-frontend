import { test } from "node:test"
import assert from "node:assert/strict"
import { applyLesson, attendanceRows } from "./campus-lesson.mjs"

const date = "2026-12-15"
const extra = "2026-12-17"
const roster = [{ id: "s1" }, { id: "s2" }]

function fixture() {
  const lesson = { id: "l1", date, time: "17:00", title: "정적분" }
  const save = (op, data, students = roster) =>
    applyLesson(lesson, students, { action: "lesson", lessonId: "l1", day: date, op, ...data })
  const reject = (op, data, students) => {
    const before = structuredClone(lesson)
    assert.throws(() => save(op, data, students), error => error.constructor === Error && /[가-힣]/.test(error.message))
    assert.deepEqual(lesson, before)
  }
  return { lesson, save, reject }
}

test("출결은 변경한 학생만 수정하고 이전 수강생의 기록과 다른 차시를 보존한다", () => {
  const { lesson, save, reject } = fixture()
  assert.deepEqual(attendanceRows(lesson), {})
  assert.match(save("attendance", { values: { s1: "출석", s2: "결석" } }), /출결/)
  save("attendance", { values: { s1: "동영상" } }, roster.slice(0, 1))
  assert.deepEqual(attendanceRows(JSON.parse(JSON.stringify(lesson))), { s1: "동영상", s2: "결석" })
  reject("attendance", { lessonId: "l2", values: { s1: "출석" } })
  reject("attendance", { values: { s2: "출석" } }, roster.slice(0, 1))
  save("attendance", { values: { s1: "" } })
  assert.deepEqual(attendanceRows(lesson), { s2: "결석" })
})

test("알 수 없는 수강생, 잘못된 값, 키 오염은 일부 저장 없이 거부한다", () => {
  const { save, reject } = fixture()
  save("attendance", { values: { s1: "출석" } })
  for (const id of ["s3", "__proto__", "prototype", "constructor", "toString"]) {
    reject("attendance", { values: { s1: "결석", [id]: "지각" } })
  }
  for (const values of [null, [], {}, "출석", { s1: "지각", s2: "미정" }, { s1: { id: "출석" } }])
    reject("attendance", { values })
  reject("attendance", { values: { s1: "지각" }, ["__proto__"]: {} })
  reject("constructor", {})
  reject("attendance", { day: extra, values: { s1: "지각" } })
})

test("보강 대상은 등록한 수강생의 일부로 제한하고 정규 수업일과 분리한다", () => {
  const { lesson, save, reject } = fixture()
  const makeup = { day: extra, time: "15:25", studentIds: ["s1"] }
  for (const invalid of [
    { day: date }, { day: "2026-02-29" }, { day: "constructor" }, { time: "24:00" },
    { studentIds: [] }, { studentIds: ["s1", "s1"] }, { studentIds: ["s3"] },
  ]) reject("day", { ...makeup, ...invalid })
  save("day", makeup)
  reject("day", makeup)
  reject("attendance", { day: extra, values: { s2: "출석" } })
  save("attendance", { day: extra, values: { s1: "출석" } })
  assert.equal(lesson.days[extra].time, "15:25")
  assert.deepEqual(attendanceRows(lesson, extra), { s1: "출석" })
  assert.deepEqual(attendanceRows(lesson), {})
  reject("homework", { day: extra, title: "교재", values: { s2: "제출" } })
})

test("시험별 만점 검증, 0점과 미입력 구분, 일부 점수 수정 및 과제 기록", () => {
  const { lesson, save, reject } = fixture()
  const exam = { title: "쪽지 시험", max: 20 }
  reject("scores", { examIndex: 0, values: { s1: 1 } })
  reject("exam", { ...exam, max: 0 })
  save("exam", exam)
  reject("exam", exam)
  save("exam", { title: "단원 시험", max: 100 })
  save("scores", { examIndex: 0, values: { s1: "0", s2: "19.25" } })
  save("scores", { examIndex: 1, values: { s1: 99 } })
  for (const invalid of [null, false, -1, 21, 0.001, " ", "1e1", {}, []])
    reject("scores", { examIndex: 0, values: { s1: 20, s2: invalid } })
  reject("scores", { examIndex: "constructor", values: { s1: 10 } })
  reject("scores", { examIndex: 1, values: { s3: 10 } })
  save("scores", { examIndex: 0, values: { s2: "" } })
  save("homework", { title: "1~2번", values: { s1: "제출", s2: "미제출" } })
  save("homework", { title: "1~3번", values: { s1: "완료" } })
  reject("homework", { title: "4번", values: { s1: "기타" } })
  const work = JSON.parse(JSON.stringify(lesson)).days[date]
  assert.deepEqual(work.exams.map(row => row.scores), [{ s1: 0 }, { s1: 99 }])
  assert.equal(work.homeworkTitle, "1~3번")
  assert.deepEqual(work.homework, { s1: "완료", s2: "미제출" })
})

test("공지 본문과 표준 YouTube 링크 저장, 잘못된 주소·중복 거부", () => {
  const { lesson, save, reject } = fixture()
  save("notice", { title: " 확인 ", body: "1쪽\n2쪽" })
  reject("notice", { title: "확인", body: " " })
  const canonical = "https://www.youtube.com/watch?v=abc1234_-EF"
  save("video", { title: "풀이", url: "https://youtu.be/abc1234_-EF?si=123" })
  for (const url of [canonical, canonical.replace("https:", "http:"), "javascript:alert(1)",
    "https://youtube.com.evil.invalid/watch?v=abc1234_-EF", "https://youtu.be/short",
    "https://user@youtu.be/abc1234_-EF", "https://youtu.be/abc1234_-E%22"])
    reject("video", { title: "새 영상", url })
  assert.deepEqual(lesson.days[date].videos, [{ title: "풀이", url: canonical }])
  assert.deepEqual(lesson.days[date].notices, [{ title: "확인", body: "1쪽\n2쪽" }])
})
