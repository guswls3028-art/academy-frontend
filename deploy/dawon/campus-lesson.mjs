// The demo worker owns authorization, revision checks and committing the updated lesson.
const attendanceOptions = ["출석", "지각", "동영상", "결석"]
const homeworkOptions = ["제출", "미제출", "보완", "완료"]

function requireValue(valid, message) {
  if (!valid) throw new Error(message)
}

function cleanText(value, label, max) {
  requireValue(typeof value === "string" && value.trim() && value.trim().length <= max &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value), `${label}은 1~${max}자로 입력해 주세요.`)
  return value.trim()
}

function validateDay(day) {
  const date = new Date(typeof day === "string" ? day + "T00:00:00Z" : NaN)
  requireValue(typeof day === "string" && /^20\d\d-\d{2}-\d{2}$/.test(day) && Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === day, "올바른 수업일을 선택해 주세요.")
}

function youtubeURL(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error("YouTube 영상의 전체 주소를 입력해 주세요.")
  }
  let videoId
  if (url.hostname === "youtu.be") {
    videoId = url.pathname.slice(1)
  } else if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) {
    videoId = url.pathname === "/watch" ? url.searchParams.get("v") :
      url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)$/)?.[1]
  }
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.port &&
    typeof videoId === "string" && /^[\w-]{11}$/.test(videoId),
    "YouTube 영상의 https 링크를 확인해 주세요.")
  return "https://www.youtube.com/watch?v=" + videoId
}

function validId(id) {
  return typeof id === "string" && /^[a-z0-9]+$/.test(id) &&
    id !== "prototype" && !Object.hasOwn(Object.prototype, id)
}

export function attendanceRows(lesson, day = lesson.date) {
  const record = Object.hasOwn(lesson.days ?? {}, day) ? lesson.days[day] : null
  return Object.fromEntries(Object.entries(record?.attendance ?? {}).filter(([id, status]) =>
    validId(id) && attendanceOptions.includes(status) &&
    (day === lesson.date || record.studentIds?.includes(id))))
}

// Patch only submitted rows. A student who no longer attends keeps their past records.
function patchRows(current, changes, eligible, validate) {
  requireValue(changes && typeof changes === "object" &&
    [Object.prototype, null].includes(Object.getPrototypeOf(changes)), "학생별 입력을 확인해 주세요.")
  const result = { ...current }
  for (const [id, value] of Object.entries(changes)) {
    requireValue(validId(id) && eligible.has(id), "이 수업일에 참여하는 수강생만 기록할 수 있습니다.")
    if (value === "") delete result[id]
    else result[id] = validate(value)
  }
  return result
}

export function applyLesson(lesson, students, data) {
  requireValue(data?.action === "lesson" && validId(lesson.id) && lesson.id === data.lessonId,
    "저장할 차시를 다시 선택해 주세요.")
  requireValue(!Object.keys(data).some(key => ["__proto__", "constructor", "prototype"].includes(key)),
    "요청 항목을 확인해 주세요.")
  const { day, op, values } = data
  validateDay(day)
  const days = lesson.days ?? {}
  const regular = lesson.date === day
  const existing = Object.hasOwn(days, day)
  const record = existing ? { ...days[day] } : {}
  const roster = new Set(students.map(student => student.id).filter(validId))
  requireValue(op === "day" || regular || existing, "등록된 수업일을 선택해 주세요.")
  const eligible = regular ? roster : new Set((record.studentIds ?? []).filter(id => roster.has(id)))
  let summary

  switch (op) {
    case "day": {
      requireValue(!regular && !existing, "이미 등록된 수업일입니다. 다른 날짜를 선택해 주세요.")
      requireValue(typeof data.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.time),
        "보강 시간을 확인해 주세요.")
      const ids = data.studentIds
      requireValue(Array.isArray(ids) && ids.length && ids.length === new Set(ids).size &&
        ids.every(id => roster.has(id)), "보강에 참여할 수강생을 선택해 주세요.")
      record.studentIds = [...ids]
      record.time = data.time
      summary = `보강일 추가 (${ids.length}명)`
      break
    }
    case "attendance":
    case "homework": {
      const isHomework = op === "homework"
      if (isHomework) record.homeworkTitle = cleanText(data.title, "과제명", 100)
      const options = isHomework ? homeworkOptions : attendanceOptions
      record[op] = patchRows(record[op], values, eligible, value => {
        requireValue(options.includes(value), "목록에 있는 상태를 선택해 주세요.")
        return value
      })
      const count = Object.keys(values).length
      requireValue(isHomework || count, "출결을 먼저 입력해 주세요.")
      summary = isHomework ? "과제 저장" : `출결 저장 (${count}명)`
      break
    }
    case "exam": {
      const title = cleanText(data.title, "시험명", 80)
      requireValue(Number.isInteger(data.max) && data.max >= 1 && data.max <= 1000,
        "만점은 1~1000 사이 정수로 입력해 주세요.")
      requireValue(!record.exams?.some(exam => exam.title === title), "같은 이름의 시험이 있습니다.")
      record.exams = [...(record.exams ?? []), { title, max: data.max, scores: {} }]
      summary = "시험 생성"
      break
    }
    case "scores": {
      const index = data.examIndex
      requireValue(Number.isInteger(index) && index >= 0 && index < record.exams?.length,
        "성적을 입력할 시험을 선택해 주세요.")
      const exam = record.exams[index]
      const scores = patchRows(exam.scores, values, eligible, value => {
        requireValue((typeof value === "string" || typeof value === "number") &&
          /^\d+(?:\.\d{1,2})?$/.test(String(value)) && Number(value) <= exam.max,
          `점수는 0~${exam.max} 사이로 소수 둘째 자리까지 입력해 주세요.`)
        return Number(value)
      })
      requireValue(Object.keys(values).length, "성적을 먼저 입력해 주세요.")
      record.exams = [...record.exams]
      record.exams[index] = { ...exam, scores }
      summary = `성적 저장 (${Object.keys(values).length}명)`
      break
    }
    case "notice": {
      const title = cleanText(data.title, "공지 제목", 100)
      const body = cleanText(data.body, "공지 내용", 2000)
      record.notices = [{ title, body }, ...(record.notices ?? [])]
      summary = "공지 등록"
      break
    }
    case "video": {
      const title = cleanText(data.title, "영상 제목", 100)
      const url = youtubeURL(cleanText(data.url, "영상 주소", 1000))
      requireValue(!record.videos?.some(video => video.url === url), "이미 등록한 영상입니다.")
      record.videos = [{ title, url }, ...(record.videos ?? [])]
      summary = "영상 등록"
      break
    }
    default:
      throw new Error("저장할 수업 업무를 선택해 주세요.")
  }

  lesson.days = { ...days, [day]: record }
  return `${day} ${summary}`
}

// Serialized into the demo browser by the worker. Keep all browser helpers local.
export function renderLesson({ lesson, students, el, escape, save, confirmLeave }) {
  const tabs = { attendance: "출결", scores: "성적", exam: "시험", homework: "과제", notice: "공지·게시판", video: "영상" }
  const days = [...new Set([lesson.date, ...Object.keys(lesson.days ?? {})])].sort()
  const cacheKey = "dawon:lesson:" + lesson.id
  let cached
  try { cached = JSON.parse(sessionStorage.getItem(cacheKey)) } catch { /* Private browsing */ }
  let day = days.includes(cached?.day) ? cached.day : lesson.date
  let op = typeof cached?.op === "string" && Object.hasOwn(tabs, cached.op) ? cached.op : "attendance"
  let examIndex = Number.isInteger(cached?.examIndex) ? cached.examIndex : 0
  let addingDay = false
  const text = value => escape(String(value ?? ""))

  function remember(next = {}) {
    try { sessionStorage.setItem(cacheKey, JSON.stringify({ day, op, examIndex, ...next })) } catch { /* Optional */ }
  }

  function dateLabel(value) {
    const regular = value === lesson.date
    const weekday = "일월화수목금토"[new Date(value + "T00:00:00Z").getUTCDay()]
    const time = regular ? lesson.time : lesson.days[value].time
    return `${text(value)} (${weekday}) ${text(time)} · ${regular ? "정규" : "보강"}`
  }

  function studentName(student) {
    return `<span class="lesson-name"><strong>${text(student.name)}</strong>
      <small>${text([student.school, student.grade].filter(Boolean).join(" "))}</small></span>`
  }

  function submit(label, status = "") {
    return `<div class="lesson-submit">
      <span class="lesson-count" aria-live="polite">${status}</span>
      <button type="submit" class="primary">${label}</button></div>
      <div class="lesson-error" role="alert" tabindex="-1"></div>`
  }

  function dayForm() {
    return `<form class="lesson-form">
      <div class="lesson-between"><h3>보강일 추가</h3>
        <button type="button" data-cancel>취소</button></div>
      ${students.length ? `<div class="lesson-fields">
        <label>보강 날짜<input name="day" type="date" min="2000-01-01" max="2099-12-31" required></label>
        <label>시작 시간<input name="time" type="time" required value="${text(lesson.time)}"></label></div>
        <fieldset class="lesson-checks"><legend>참여 수강생 선택</legend>
        ${students.map(student => `<label><input type="checkbox" name="studentIds" value="${text(student.id)}">
          ${studentName(student)}</label>`).join("")}</fieldset>
        ${submit("보강일 저장", "0명 선택")}` : "<p>강의에서 수강생을 먼저 등록해 주세요.</p>"}
    </form>`
  }

  function rosterForm(record, roster, exams) {
    const scoring = op === "scores"
    const homework = op === "homework"
    const exam = exams[examIndex]
    if (scoring && !exam) return `<div class="lesson-between"><p>시험을 만들면 학생별 성적을 입력할 수 있습니다.</p>
      <button type="button" data-go="exam">시험 만들기</button></div>`
    const options = homework ? ["제출", "미제출", "보완", "완료", ""] : ["출석", "지각", "동영상", "결석", ""]
    const values = scoring ? exam.scores : record[op]
    const rows = roster.map((student, index) => {
      const previous = values?.[student.id] ?? ""
      const label = text(student.name + " " + tabs[op])
      const input = scoring
        ? `<label class="lesson-score"><input type="number" name="row${index}" aria-label="${label}"
          min="0" max="${text(exam.max)}" step="0.01" inputmode="decimal" placeholder="미입력"
          value="${text(previous)}"><span>/ ${text(exam.max)}점</span></label>`
        : `<div role="radiogroup" aria-label="${label}" class="lesson-options">
          ${options.map(value => `<label><input type="radio" name="row${index}" value="${value}"
            ${previous === value ? "checked" : ""}><span>${value || "미입력"}</span></label>`).join("")}</div>`
      return `<div class="lesson-row">${studentName(student)}${input}</div>`
    }).join("")
    return `${scoring ? `<label class="lesson-exam">시험 선택<select data-exam>
      ${exams.map((item, index) => `<option value="${index}" ${examIndex === index ? "selected" : ""}>
        ${text(item.title)} (${text(item.max)}점)</option>`).join("")}</select></label>` : ""}
      <form class="lesson-form">
        ${homework ? `<label>과제명<input name="title" maxlength="100" required placeholder="예시 · 교재 32~35쪽 풀기"
          value="${text(record.homeworkTitle)}"></label>` : ""}
        ${roster.length ? `<div class="lesson-between"><h3>수강생 ${roster.length}명</h3>
          ${op === "attendance" ? '<button type="button" data-fill>미입력만 출석 처리</button>' : ""}
          ${scoring ? '<span class="muted">점수를 지우고 저장하면 미입력으로 바뀝니다.</span>' : ""}
          </div><div>${rows}</div>` : "<p>참여 수강생이 없습니다. 강의의 수강 명단을 확인해 주세요.</p>"}
        ${roster.length || homework ? submit(tabs[op] + " 저장") : ""}
      </form>`
  }

  function resources(record, roster, exams) {
    if (op === "exam") return `<form class="lesson-form">
      <div class="lesson-fields"><label>시험명<input name="title" maxlength="80" required></label>
      <label>만점<input type="number" name="max" min="1" max="1000" step="1" required value="100"></label></div>
      ${submit("시험 만들기")}</form>
      ${exams.map((exam, index) => {
        const count = roster.filter(student => exam.scores?.[student.id] != null).length
        return `<div class="lesson-item lesson-between">
          <span><strong>${text(exam.title)}</strong><small>${text(exam.max)}점 만점 · ${count}/${roster.length}명 입력</small></span>
          <button type="button" data-go="scores" data-index="${index}">성적 입력</button></div>`
      }).join("") || "<p>등록된 시험이 없습니다.</p>"}`
    const notice = op === "notice"
    const label = notice ? "공지" : "영상"
    const items = notice ? record.notices : record.videos
    return `<form class="lesson-form">
      <label>${label} 제목<input name="title" maxlength="100" required></label>
      ${notice ? '<label>공지 내용<textarea name="body" rows="4" maxlength="2000" required></textarea></label>'
        : '<label>YouTube 영상 주소<input name="url" type="url" placeholder="https://youtu.be/…" maxlength="1000" required></label>'}
      ${submit(label + " 등록")}</form>
      ${items?.map(item => {
        if (notice) return `<details class="lesson-item"><summary>${text(item.title)}</summary>
          <p>${text(item.body)}</p></details>`
        const valid = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.url)
        return `<div class="lesson-item lesson-between"><strong>${text(item.title)}</strong>
          ${valid ? `<a href="${text(item.url)}" target="_blank" rel="noopener noreferrer">영상 열기 (새 창)</a>`
            : "영상 주소를 확인해 주세요."}</div>`
      }).join("") || `<p>등록된 ${notice ? "공지가" : "영상이"} 없습니다.</p>`}`
  }

  function draw(focusSelector) {
    const record = lesson.days?.[day] ?? {}
    const roster = day === lesson.date ? students : students.filter(student => record.studentIds?.includes(student.id))
    const exams = record.exams ?? []
    if (!exams[examIndex]) examIndex = 0
    const entry = ["attendance", "homework", "scores"].includes(op)
    remember()
    el.innerHTML = `<fieldset class="lesson-root" aria-label="차시 관리">
      <div class="lesson-between">
        <h2>${text(lesson.title)}</h2>
        <div class="lesson-days"><label>수업일<select data-day ${addingDay ? "disabled" : ""}>
          ${days.map(value => `<option value="${text(value)}" ${value === day ? "selected" : ""}>${dateLabel(value)}</option>`).join("")}
          </select></label>
          ${addingDay ? "" : '<button type="button" data-add>수업일 추가</button>'}</div>
      </div>
      ${addingDay ? dayForm() : `<nav class="lesson-nav" aria-label="차시 업무">
        ${Object.entries(tabs).map(([key, label]) =>
          `<button type="button" data-go="${key}" aria-pressed="${op === key}">${label}</button>`).join("")}
        </nav><div class="lesson-content">${entry ? rosterForm(record, roster, exams) : resources(record, roster, exams)}</div>`}
    </fieldset>`
    const root = el.querySelector(".lesson-root")
    const form = root.querySelector("form")
    const get = selector => root.querySelector(selector)
    if (focusSelector) get(focusSelector)?.focus({ preventScroll: true })
    for (const select of root.querySelectorAll("select")) {
      select.oninput = event => event.stopPropagation()
      select.onchange = event => {
        event.stopPropagation()
        const changeDay = select.hasAttribute("data-day")
        if (!confirmLeave()) {
          select.value = changeDay ? day : String(examIndex)
          return
        }
        if (changeDay) day = select.value
        examIndex = changeDay ? 0 : Number(select.value)
        draw(changeDay ? "[data-day]" : "[data-exam]")
      }
    }
    root.querySelectorAll("[data-go]").forEach(button => {
      button.onclick = () => {
        if (button.dataset.go === op || !confirmLeave()) return
        op = button.dataset.go
        if (button.dataset.index != null) examIndex = Number(button.dataset.index)
        draw(".lesson-nav [aria-pressed=true]")
      }
    })
    get("[data-add], [data-cancel]").onclick = () => {
      if (!confirmLeave()) return
      addingDay = !addingDay
      draw(addingDay ? '[name="day"]' : "[data-add]")
    }
    if (!form || !get("[type=submit]")) return
    const error = get(".lesson-error")
    const progress = get(".lesson-count")
    const values = op === "scores" ? exams[examIndex]?.scores : record[op]
    function refresh() {
      error.textContent = ""
      if (addingDay) {
        progress.textContent = form.querySelectorAll(":checked").length + "명 선택"
      } else if (entry) {
        const filled = roster.filter((_, index) => form.elements.namedItem("row" + index).value !== "").length
        progress.textContent = `${filled}명 입력 · ${roster.length - filled}명 미입력`
      }
    }
    form.oninput = refresh
    refresh()
    const fill = get("[data-fill]")
    if (fill) fill.onclick = () => {
      for (const row of form.querySelectorAll(".lesson-row")) {
        if (row.querySelector(":checked")?.value === "") row.querySelector('[value="출석"]').click()
      }
    }
    form.onsubmit = async event => {
      event.preventDefault()
      event.stopPropagation()
      if (root.disabled) return
      const fields = new FormData(form)
      const data = { action: "lesson", lessonId: lesson.id, op: addingDay ? "day" : op, day }
      let next = {}
      if (addingDay) {
        data.day = fields.get("day")
        data.time = fields.get("time")
        data.studentIds = fields.getAll("studentIds")
        next = { day: data.day, op: "attendance", examIndex: 0 }
      } else {
        if (fields.has("title")) data.title = fields.get("title").trim()
        if (entry) {
          if (op === "scores") data.examIndex = examIndex
          data.values = Object.create(null)
          roster.forEach((student, index) => {
            const value = fields.get("row" + index)
            if (value !== String(values?.[student.id] ?? "")) data.values[student.id] = value
          })
          if (!Object.keys(data.values).length &&
            (op !== "homework" || data.title === record.homeworkTitle)) {
            error.textContent = "변경된 내용이 없습니다."
            error.focus()
            return
          }
        } else if (op === "exam") {
          data.max = Number(fields.get("max"))
          next = { examIndex: exams.length }
        } else if (op === "notice") data.body = fields.get("body")
        else data.url = fields.get("url")
      }
      const submitButton = get("[type=submit]")
      const original = submitButton.textContent
      root.disabled = true
      submitButton.textContent = "저장 중…"
      remember(next)
      let saved = false
      try {
        saved = await save(data)
      } finally {
        if (!saved) {
          remember()
          root.disabled = false
          submitButton.textContent = original
          error.textContent = "입력 내용은 그대로입니다. 오류를 확인하고 다시 저장해 주세요."
          error.focus()
        }
      }
    }
  }
  draw()
}

export const lessonCSS = `
.lesson-root {
  margin: 0; padding: 0; border: 0; min-inline-size: 0; color: var(--ink); overflow-wrap: anywhere;
}
.lesson-root * { box-sizing: border-box; min-width: 0 }
.lesson-root :is(input, select, textarea, button, a, summary):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.lesson-root h2, .lesson-root h3 { margin: 0; line-height: 1.4; letter-spacing: -.025em }
.lesson-root h2 { font-size: 21px }
.lesson-root h3 { font-size: 16px }
.lesson-root small { display: block; color: var(--muted); margin-top: 2px; font-size: 13px }
.lesson-between, .lesson-days, .lesson-submit {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: space-between;
}
.lesson-root :is(input, select, textarea) { max-width: 100%; font: inherit; color: inherit }
.lesson-days label, .lesson-exam { display: flex; align-items: center; gap: 8px; white-space: nowrap }
.lesson-days select, .lesson-exam select { flex: 1; width: auto }
.lesson-exam { max-width: 520px; margin-bottom: 16px }
.lesson-nav {
  display: flex; border-block: 1px solid var(--line); margin: 16px 0 20px;
}
.lesson-nav button {
  color: var(--ink); background: none; border: 0; border-bottom: 2px solid transparent;
  min-height: 46px; padding: 8px 16px; border-radius: 0; font-weight: 650; box-shadow: none;
}
.lesson-nav button[aria-pressed=true] { border-color: var(--accent); color: var(--accent) }
.lesson-nav button:hover { background: var(--tint) }
.lesson-form { display: grid; gap: 14px; margin: 0 }
.lesson-root > .lesson-form { border-top: 1px solid var(--line); margin-top: 16px; padding-top: 16px }
.lesson-fields { display: grid; gap: 12px; grid-template-columns: 2fr 1fr }
.lesson-form > label, .lesson-fields label { display: grid; gap: 6px; font-weight: 600 }
.lesson-form > label > *, .lesson-fields input { width: 100%; font-weight: 400 }
.lesson-form textarea { resize: vertical }
.lesson-row {
  display: grid; grid-template-columns: minmax(0,1fr) minmax(350px,48%);
  align-items: center; gap: 12px; border-top: 1px solid var(--line); padding: 10px 4px;
}
.lesson-row:last-child { border-bottom: 1px solid var(--line) }
.lesson-name { display: flex; align-items: baseline; gap: 4px 16px; flex-wrap: wrap }
.lesson-options { display: grid; gap: 4px; grid-template-columns: repeat(5,1fr) }
.lesson-options label { cursor: pointer; position: relative; display: block; font-weight: 500 }
.lesson-options input { position: absolute; width: 1px; height: 1px; opacity: 0; margin: 0; padding: 0 }
.lesson-options span {
  display: grid; place-items: center; border: 1px solid var(--line); color: var(--muted);
  min-height: 36px; border-radius: 7px; font-size: 13px; letter-spacing: -.02em;
}
.lesson-options input:focus-visible + span { outline: 2px solid var(--ink); outline-offset: 1px }
.lesson-options input:checked + span, .lesson-options label:hover span {
  color: var(--accent); border-color: currentColor; background: var(--tint); font-weight: 700;
}
.lesson-options input[value=""]:checked + span { color: var(--muted); background: var(--bg) }
.lesson-score { display: flex; gap: 8px; align-items: center; color: var(--muted); justify-content: end }
.lesson-score input { width: 105px; text-align: right; color: var(--ink); font-variant-numeric: tabular-nums }
.lesson-score span { width: 68px }
.lesson-checks { margin: 0; padding: 0; border: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(230px,100%),1fr)) }
.lesson-checks legend { margin-bottom: 12px; font-weight: 650 }
.lesson-checks label { display: flex; align-items: center; gap: 10px; border-top: 1px solid var(--line); padding-block: 12px; cursor: pointer }
.lesson-checks input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--accent) }
.lesson-submit { position: sticky; bottom: 0; background: white; padding: 8px 0; z-index: 1 }
.lesson-count { color: var(--muted); font-variant-numeric: tabular-nums }
.lesson-error { color: #a33218 }
.lesson-error:empty { display: none }
.lesson-item { padding: 16px 0; border-top: 1px solid var(--line) }
.lesson-item summary { font-weight: 650; cursor: pointer }
.lesson-item p { white-space: pre-wrap; line-height: 1.65; margin-bottom: 0 }
.lesson-item a { color: var(--accent); text-decoration: underline; text-underline-offset: 3px }
@media (max-width: 760px) {
  .lesson-nav { display: grid; grid-template-columns: repeat(3,1fr); margin: 12px 0 16px }
  .lesson-nav button { padding: 6px 0; min-height: 42px; font-size: 14px }
  .lesson-days, .lesson-days label { width: 100% }
  .lesson-days button { margin-left: auto }
  .lesson-fields, .lesson-row { grid-template-columns: 1fr; gap: 8px; padding-inline: 0 }
  .lesson-row:has(.lesson-score) { grid-template-columns: 1fr 144px }
  .lesson-score input { width: 78px }
  .lesson-score span { width: 58px; font-size: 13px }
  .lesson-options span { min-height: 40px }
  .lesson-count { font-size: 13px }
  .lesson-root :is(input, select, textarea) { font-size: 16px }
  .lesson-days select { font-size: 14px }
}
@media (prefers-reduced-motion: no-preference) {
  .lesson-content, .lesson-root > .lesson-form { animation: lesson-reveal .14s ease-out }
  .lesson-options span, .lesson-nav button { transition: background-color .12s, border-color .12s, color .12s }
  @keyframes lesson-reveal { from { opacity: .5; transform: translateY(3px) } }
}
`
