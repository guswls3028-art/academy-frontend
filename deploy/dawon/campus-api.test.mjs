import { test } from "node:test"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { campusApi, learning } from "./campus-api.mjs"

// Run the worker's actual SQL, including UPDATE ... WHERE revision=?, on an isolated database.
function environment(t) {
  const db = new DatabaseSync(":memory:")
  t.after(() => db.close())
  db.exec("CREATE TABLE reviews (id TEXT PRIMARY KEY, value TEXT NOT NULL, revision INTEGER NOT NULL)")
  return {
    CAMPUS: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          bind(...args) {
            return {
              first: async () => stmt.get(...args) ?? null,
              run: async () => ({ meta: stmt.run(...args) }),
            }
          },
        }
      },
    },
  }
}

const origin = "https://campus.example.invalid"
function browser(env) {
  let cookie = ""
  function request(body, headers = {}) {
    return new Request(origin + "/api/campus", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie, ...headers },
      body: JSON.stringify(body),
    })
  }
  async function send(body, expected = 200, headers) {
    const response = await campusApi(request(body, headers), env)
    assert.ok([expected].flat().includes(response.status),
      `${body.type} ${body.data?.action ?? ""} expected ${expected}, got ${response.status}`)
    assert.match(response.headers.get("cache-control"), /no-store/)
    const setCookie = response.headers.get("set-cookie")
    if (setCookie) {
      assert.ok(["Secure", "HttpOnly", "SameSite=Lax", "Path=/"].every(part => setCookie.includes(part)))
      cookie = setCookie.split(";")[0]
    }
    const result = await response.json()
    if (!response.ok) assert.ok(result.error)
    assert.equal(Object.hasOwn(result, "secret"), false)
    return result
  }
  const directory = () => send({ type: "directory" })
  async function account(id) {
    const { token } = await send({ type: "login", id })
    assert.ok(token)
    return {
      id, token,
      read: (scope = {}, status) => send({ type: "read", scope, id, token }, status),
      write: (rev, data, status) => send({ type: "write", rev, data, id, token }, status),
    }
  }
  const learn = original => learning(request({}), env, original)
  async function student() {
    const response = await learn(async () => Response.json({
      sessions: [{ id: "original" }], notices: [],
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  return { directory, send, account, student, learn }
}

test("지점 관리자, 두 지점 선생님, 조교의 조회·편집 범위와 관리자 이력", async t => {
  const b = browser(environment(t))
  await b.directory()
  const hq = await b.account("hq")
  const head = await b.account("headdc")
  const desk = await b.account("deskmd")
  const teacher = await b.account("t0")
  const assistant = await b.account("a0")
  const admin = await hq.read()
  assert.equal(admin.branches.length, 3)
  assert.equal(admin.total.teachers, new Set(admin.rooms.map(r => r.teacher)).size)
  assert.ok((await head.read()).rooms.every(r => r.branch === "dc"))
  assert.deepEqual((await teacher.read()).rooms.map(r => r.id), ["r0", "r4"])
  const restricted = await assistant.read({ room: "r0" })
  assert.deepEqual(restricted.rooms.map(r => r.id), ["r0"])
  assert.deepEqual(restricted.room.assistants, [])
  assert.equal(restricted.history, undefined)
  assert.equal(restricted.total, undefined)
  await head.read({ room: "r4" }, 403)
  await assistant.read({ room: "r4" }, 403)
  await teacher.read({ room: "r1" }, 403)
  const add = { action: "assistant", room: "r0", name: "예시 조교" }
  await desk.write(admin.rev, add, 422)
  await assistant.write(admin.rev, add, 422)
  await teacher.write(admin.rev, { action: "access", room: "r0", active: false }, 422)
  await head.write(admin.rev, { action: "assign", branch: "md", teacher: "t0" }, 422)
  await teacher.write(admin.rev, add)
  const result = await head.read({ room: "r0" })
  assert.equal(result.room.assistants.at(-1).name, add.name)
  assert.deepEqual(result.history.map(row => row.actor), ["t0"])
  assert.deepEqual((await desk.read()).history, [])
  assert.equal((await hq.read()).history[0].room, "r0")
})

test("이용 중지 직후 이미 열린 조교·교사 권한을 다시 검증하고 재개 시 자료를 보존한다", async t => {
  const b = browser(environment(t))
  await b.directory()
  const admin = await b.account("deskdc")
  const teacher = await b.account("t0")
  const assistant = await b.account("a0")
  const before = await admin.read({ room: "r0" })
  const toggle = { action: "assistantAccess", room: "r0", assistant: "a0" }
  let { rev } = await teacher.write(before.rev, toggle)
  await assistant.read({ room: "r0" }, 403)
  await assistant.write(rev, { action: "student", room: "r0" }, 403)
  assert.equal((await b.directory()).actors.some(actor => actor.id === "a0"), false)
  rev = (await admin.write(rev, toggle)).rev
  rev = (await admin.write(rev, { action: "access", room: "r0", active: false })).rev
  await assistant.read({ room: "r0" }, 403)
  await teacher.read({ room: "r0" }, 403)
  await teacher.write(rev, { action: "assistant", room: "r0", name: "예시" }, 422)
  assert.deepEqual((await teacher.read()).rooms.map(r => r.id), ["r4"])
  assert.equal((await admin.read({ room: "r0" })).room.active, false)
  await admin.write(rev, { action: "access", room: "r0", active: true })
  const after = await (await b.account("a0")).read({ room: "r0" })
  assert.deepEqual(after.room.students, before.room.students)
  assert.deepEqual(after.room.classes, before.room.classes)
})

test("등록·반 배정·퇴원과 재등록 후 총원, 좌석 및 기간별 증감", async t => {
  const b = browser(environment(t))
  await b.directory()
  const assistant = await b.account("a0")
  const admin = await b.account("hq")
  const room = "r0"
  const before = await admin.read({ room })
  const student = { action: "student", name: "체험 학생", grade: "고1", school: "가상고", room }
  let { rev } = await assistant.write(before.rev, student)
  await assistant.write(rev, student, 422)
  const state = await admin.read({ room })
  const id = state.room.students.at(-1).id
  const group = state.room.classes[0]
  const members = { action: "members", room, group: group.id, ids: [...group.ids, id], capacity: group.capacity + 1 }
  await assistant.write(rev, { ...members, capacity: 1 }, 422)
  await assistant.write(rev, { ...members, ids: [id, id] }, 422)
  await assistant.write(rev, { ...members, ids: ["s4n0"] }, 422)
  rev = (await assistant.write(rev, members)).rev
  const saved = await admin.read({ room })
  assert.deepEqual(saved.room.classes[0].ids, members.ids)
  for (const metric of ["count", "entered", "filled", "seats", "delta"])
    assert.equal(saved.total[metric], before.total[metric] + 1, metric)
  assert.equal(saved.total.count, saved.total.trend.at(-1))
  assert.equal(saved.total.delta, saved.total.count - saved.total.trend[0])
  assert.equal(saved.byRoom.find(row => row.id === room).count, before.byRoom.find(row => row.id === room).count + 1)
  assert.equal(saved.byBranch.reduce((n, row) => n + row.count, 0), saved.total.count)
  const leave = { action: "enroll", room, student: id, active: false }
  rev = (await assistant.write(rev, leave)).rev
  await assistant.write(rev, members, 422)
  const ended = await admin.read({ room })
  assert.equal(ended.room.classes[0].ids.includes(id), false)
  assert.equal(ended.total.count, before.total.count)
  assert.equal(ended.total.left, before.total.left + 1)
  await assistant.write(rev, { ...leave, active: true })
  const restored = await admin.read({ room })
  assert.equal(restored.room.students.at(-1).periods.length, 2)
  assert.equal(restored.total.count, before.total.count + 1)
  assert.equal(restored.total.entered, before.total.entered + 2)
  assert.equal(restored.total.filled, before.total.filled)
})

test("강의·차시 개설 후 교직원이 입력한 결과를 대표 학생의 수업일별 데이터로 읽는다", async t => {
  const b = browser(environment(t))
  await b.directory()
  const teacher = await b.account("t0")
  const assistant = await b.account("a0")
  const manager = await b.account("headdc")
  const room = "r0"
  const before = await teacher.read({ room })
  const group = before.room.classes[0].id
  const opened = await teacher.write(before.rev, { action: "course", room, group, name: "예시 수학" })
  const course = opened.focus.course
  const session = {
    action: "session", room, group, course, date: "2026-12-15", time: "17:00", title: "적분과 넓이",
  }
  const added = await assistant.write(opened.rev, session)
  const lessonId = added.focus.lesson
  let rev = added.rev
  const action = { action: "lesson", room, group, course, lessonId, day: session.date }
  async function save(actor, op, data) {
    rev = (await actor.write(rev, { ...action, op, ...data })).rev
  }
  await assistant.write(rev, { ...action, op: "attendance", values: { s4n0: "출석" } }, 422)
  await save(assistant, "attendance", { values: { s0n0: "지각", s0n1: "출석" } })
  await save(teacher, "exam", { title: "정적분", max: 10 })
  await save(manager, "scores", { examIndex: 0, values: { s0n0: "0", s0n1: 9 } })
  await save(assistant, "homework", { title: "두 문제", values: { s0n0: "완료", s0n1: "보완" } })
  await save(teacher, "notice", { title: "준비물 안내", body: "모눈종이" })
  await save(teacher, "video", { title: "풀이", url: "https://youtu.be/abc1234_-EF" })
  await save(teacher, "day", { day: "2026-12-16", time: "15:30", studentIds: ["s0n0"] })
  await save(assistant, "attendance", { day: "2026-12-16", values: { s0n0: "동영상" } })
  await save(teacher, "day", { day: "2026-12-17", time: "16:00", studentIds: ["s0n1"] })
  await save(teacher, "notice", { day: "2026-12-17", title: "다른 수강생", body: "보강 안내" })
  const result = await manager.read({ room })
  assert.equal(result.rev, rev)
  const lesson = result.room.classes[0].courses.find(c => c.id === course).lessons[0]
  assert.deepEqual(lesson.days[session.date].attendance, { s0n0: "지각", s0n1: "출석" })
  const payload = await b.student()
  assert.ok(payload.sessions.some(row => row.id === "original"))
  const sessions = payload.sessions.filter(row => row.lecture_id === course)
  assert.equal(sessions.length, 2)
  const regular = sessions.find(row => row.date === session.date)
  assert.equal(regular.attendance, "지각")
  assert.equal(regular.exams[0].score, 0)
  assert.equal(regular.exams[0].result_available, true)
  assert.equal(regular.homework[0].display, "완료")
  assert.equal(regular.video_items[0].url, "https://www.youtube.com/watch?v=abc1234_-EF")
  assert.deepEqual(payload.notices.map(n => n.detail), ["모눈종이"])
  assert.equal(JSON.stringify(sessions).includes("s0n1"), false)
  const makeup = sessions.find(row => row.date === "2026-12-16")
  assert.equal(makeup.attendance, "동영상")
  assert.equal(makeup.time, "15:30")
})

test("다른 브라우저의 계정·토큰·수업 기록을 섞지 않고 요청 출처를 확인한다", async t => {
  const env = environment(t)
  const first = browser(env)
  const second = browser(env)
  await first.send({ type: "directory" }, 403, { Origin: "https://other.invalid" })
  await first.send({ type: "directory" }, 403, { "Content-Type": "text/plain" })
  await first.send({ type: "read", id: "hq" }, 403)
  await first.directory()
  await second.directory()
  const teacher = await first.account("t0")
  await first.send({ type: "read", id: "hq", token: teacher.token }, 403)
  await second.send({ type: "read", id: teacher.id, token: teacher.token }, 403)
  const state = await teacher.read({ room: "r0" })
  const group = state.room.classes[0]
  const course = group.courses[0]
  const lesson = course.lessons[0]
  await teacher.write(state.rev, {
    action: "lesson", room: "r0", group: group.id, course: course.id, lessonId: lesson.id,
    day: lesson.date, op: "notice", title: "이 브라우저의 공지", body: "1번",
  })
  assert.equal((await first.student()).notices[0].detail, "1번")
  assert.equal((await second.student()).notices.some(item => item.detail === "1번"), false)
  assert.equal((await (await second.account("hq")).read()).rev, 0)
  assert.deepEqual((await browser(env).student()).sessions, [{ id: "original" }])
})

test("같은 버전의 동시 수정 중 하나만 저장하고 409 이후 최신본에서 재시도한다", async t => {
  const b = browser(environment(t))
  await b.directory()
  const hq = await b.account("hq")
  const teacher = await b.account("t0")
  const room = "r0"
  const before = await hq.read({ room })
  const data = { action: "assistant", room, name: "예시 1" }
  const writes = await Promise.all([
    teacher.write(before.rev, data, [200, 409]),
    hq.write(before.rev, { ...data, name: "예시 2" }, [200, 409]),
  ])
  assert.equal(writes.filter(row => row.error).length, 1)
  const committed = writes[0].error ? "예시 2" : "예시 1"
  const pending = writes[0].error ? "예시 1" : "예시 2"
  await hq.write(before.rev, { ...data, name: pending }, 409)
  const latest = await hq.read({ room })
  assert.equal(latest.rev, before.rev + 1)
  assert.equal(latest.room.assistants.at(-1).name, committed)
  assert.equal(latest.history.length, 1)
  await hq.write(latest.rev, { ...data, name: pending })
  const saved = await teacher.read({ room })
  assert.deepEqual(saved.room.assistants.slice(-2).map(row => row.name), [committed, pending])
})

test("본사의 지점 등록과 선생님 배정은 새 학원에 독립된 명단을 만든다", async t => {
  const b = browser(environment(t))
  await b.directory()
  const hq = await b.account("hq")
  const head = await b.account("headdc")
  const before = await hq.read()
  const create = { action: "branch", name: "예시관", address: "예시대로 25" }
  await head.write(before.rev, create, 422)
  await hq.write(before.rev, create)
  const current = await hq.read()
  const branch = current.branches.at(-1).id
  const assign = { action: "assign", teacher: "t0", branch }
  const { rev } = await hq.write(current.rev, assign)
  await hq.write(rev, assign, 422)
  const manager = await b.account("head" + branch)
  const teacher = await b.account("t0")
  const local = await manager.read()
  assert.equal(local.rooms.length, 1)
  assert.equal(local.total.count, 0)
  assert.equal(local.total.teachers, 1)
  assert.equal((await hq.read()).total.teachers, before.total.teachers)
  const room = local.rooms[0].id
  await head.read({ room }, 403)
  const group = { action: "group", room, name: "심화", track: "HYPER", capacity: 12 }
  await teacher.write(rev, group)
  assert.equal((await manager.read({ room })).room.classes[0].capacity, 12)
  assert.equal((await teacher.read({ room: "r0" })).room.classes.some(g => g.name === group.name), false)
})

test("학습 홈 원본의 오류를 유지하고 저장소 장애는 조회 실패로 전달한다", async t => {
  const env = environment(t)
  const b = browser(env)
  await b.directory()
  const original = () => Promise.resolve(Response.json({ error: "원본 조회 실패" }, { status: 403 }))
  const response = await b.learn(original)
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error, "원본 조회 실패")
  const db = env.CAMPUS
  env.CAMPUS = { prepare() { throw new Error("synthetic outage") } }
  assert.equal((await b.learn(async () => Response.json({ sessions: [], notices: [] }))).status, 503)
  await b.send({ type: "directory" }, 503)
  env.CAMPUS = db
  assert.ok((await b.directory()).actors.length > 0)
})

test("퇴원 전 수업 기록만 보존하고 이후 공지와 미래 수업은 공개하지 않는다", async t=>{
  const b=browser(environment(t))
  await b.directory()
  const user=await b.account("t0")
  const {room,rev}=await user.read({room:"r0"})
  const group=room.classes[0],course=group.courses[0],lesson=course.lessons[0]
  const action={action:"lesson",room:room.id,group:group.id,course:course.id,lessonId:lesson.id,day:lesson.date,op:"notice",body:"안내"}
  const first=await user.write(rev,{...action,title:"기존 공지"})
  const left=await user.write(first.rev,{action:"enroll",room:"r0",student:"s0n0",active:false})
  await user.write(left.rev,{...action,title:"이후 공지"})
  const payload=await b.student()
  assert.equal(payload.sessions.find(l=>l.date===lesson.date).attendance,"출석")
  assert.deepEqual(payload.notices.map(n=>n.title),["기존 공지"])
  assert.ok(!payload.sessions.some(l=>l.date===course.lessons[2].date))
})
