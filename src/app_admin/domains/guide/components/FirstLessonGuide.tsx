import { useEffect, useId, useMemo, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { Link } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { ATTENDANCE_META } from "@/shared/ui/badges/attendanceStatus";
import { hasPendingRegistration, useRegistrationScope } from "@/shared/ui/enrollment/useNoticeRegistration";
import { getTenantUserLocalKey } from "@/shared/utils/safeLocalStorage";
import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";
import {
  lessonScopeCurrent, loadFirstLesson, searchLessonStudents,
  type LessonChoice, type LessonScope, type LessonSelection, type LessonSnapshot,
} from "../api/firstLesson";
import styles from "./FirstLessonGuide.module.css";

const lecturesPath = "/workspace/lectures";

function readSelection(key: string): LessonSelection {
  try {
    const { studentId, lectureId, sessionId } = JSON.parse(getSessionItem(key) ?? "{}");
    if (!Number.isSafeInteger(studentId) || studentId <= 0) return {};
    if (!Number.isSafeInteger(lectureId) || lectureId <= 0) return { studentId };
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) return { studentId, lectureId };
    return { studentId, lectureId, sessionId };
  } catch {
    return {};
  }
}

export default function FirstLessonGuide() {
  const { user } = useAuth();
  const userId = user?.id;
  const role = user?.tenantRole;
  const tenant = getTenantCodeForApiRequest();
  const generation = readActiveAuthGenerationSafely();
  const scope = useMemo(() => tenant && userId && generation && role
    ? { tenant, userId, generation, role } : null, [tenant, userId, generation, role]);
  if (!scope || !lessonScopeCurrent(scope)) return null;
  const storageKey = getTenantUserLocalKey(`guide:first-lesson:${role}:${generation}`, userId);
  return storageKey && <LessonEntry key={storageKey} scope={scope} storageKey={storageKey} />;
}

type EntryProps = { scope: LessonScope; storageKey: string };

function LessonEntry(props: EntryProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className={styles.guide} aria-label="첫 수업 준비 확인" data-expanded={open}>
      <div className={styles.row}>
        <button type="button" className={styles.primary} aria-expanded={open} aria-controls={id}
          aria-describedby={`${id}-detail`}
          onClick={() => setOpen(value => !value)}>
          {open ? "준비 확인 닫기" : "첫 수업 이어가기"}
        </button>
        <span id={`${id}-detail`}>{open ? "저장한 뒤 이 안내로 돌아와 다시 열면 결과를 확인할 수 있어요." : "학생 한 명의 수강부터 첫 출결까지 확인합니다."}</span>
      </div>
      <div id={id} hidden={!open}>
        {open && <LessonPanel {...props} />}
      </div>
    </section>
  );
}

type Lookup = { selected: LessonSelection; search: string; page: number };
type Result =
  | { kind: "students"; items: LessonChoice[]; hasNext: boolean }
  | { kind: "lesson"; snapshot: LessonSnapshot }
  | { kind: "failed" | "denied" };

function LessonPanel({ scope, storageKey }: EntryProps) {
  const [query, setQuery] = useState<Lookup>(() => ({ selected: readSelection(storageKey), search: "", page: 1 }));
  const [result, setResult] = useState<Result | null>(null);
  const [keyword, setKeyword] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const { selected, page } = query;
  const { studentId, lectureId, sessionId } = selected;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function lookup() {
      if (signal.aborted) return;
      if (!lessonScopeCurrent(scope)) return setResult({ kind: "denied" });
      try {
        const next: Result = query.selected.studentId
          ? { kind: "lesson", snapshot: await loadFirstLesson(scope, query.selected, signal) }
          : { kind: "students", ...await searchLessonStudents(scope, query.search, query.page, signal) };
        if (!signal.aborted) setResult(lessonScopeCurrent(scope) ? next : { kind: "denied" });
      } catch (error) {
        if (signal.aborted) return;
        const status = isAxiosError(error) ? error.response?.status : null;
        setResult({ kind: status === 401 || status === 403 || !lessonScopeCurrent(scope) ? "denied" : "failed" });
      }
    }
    queueMicrotask(() => void lookup());
    function checkOwner() {
      if (lessonScopeCurrent(scope)) return;
      controller.abort();
      setResult({ kind: "denied" });
    }
    window.addEventListener("storage", checkOwner);
    window.addEventListener("pageshow", checkOwner);
    return () => {
      controller.abort();
      window.removeEventListener("storage", checkOwner);
      window.removeEventListener("pageshow", checkOwner);
    };
  }, [scope, query]);

  useEffect(() => {
    if (!result || document.activeElement !== document.body) return;
    panel.current?.querySelector<HTMLElement>("select, a, button")?.focus();
  }, [result]);

  function request(next: Lookup) {
    setResult(null);
    setQuery(next);
  }

  function choose(selection: LessonSelection) {
    if (!lessonScopeCurrent(scope)) return setResult({ kind: "denied" });
    const hint = selection.studentId ? JSON.stringify(selection) : null;
    if (hint) setSessionItem(storageKey, hint);
    else removeSessionItem(storageKey);
    const failed = getSessionItem(storageKey) !== hint;
    if (failed) removeSessionItem(storageKey);
    setUnsaved(failed);
    setKeyword("");
    request({ selected: selection, search: "", page: 1 });
  }

  const snapshot = result?.kind === "lesson" ? result.snapshot : undefined;
  const lecture = snapshot?.lectures.find(item => item.id === lectureId);
  const session = snapshot?.sessions.find(item => item.id === sessionId);
  const denied = result?.kind === "denied";
  return (
    <div className={styles.panel} ref={panel} onClickCapture={event => {
      if (lessonScopeCurrent(scope)) return;
      event.preventDefault();
      setResult({ kind: "denied" });
    }}>
      {unsaved && <p role="alert">이 탭에서 선택을 기억하지 못했습니다. 돌아오면 학생과 수업을 다시 선택해 주세요.</p>}
      {!studentId && !denied && (
        <form className={styles.row} onSubmit={event => {
          event.preventDefault();
          if (result) request({ selected: {}, search: keyword.trim(), page: 1 });
        }}>
          <label className={styles.field}>학생 명부
            <input type="search" placeholder="이름으로 검색" maxLength={100} value={keyword}
              onChange={event => setKeyword(event.target.value)} />
          </label>
          <button type="submit" disabled={!result}>검색</button>
        </form>
      )}
      {!result && <p role="status">저장된 내용을 확인하고 있습니다.</p>}
      {denied && <p role="alert">현재 계정으로 조회할 수 없습니다. 로그인과 업무 권한을 확인해 주세요.</p>}
      {result?.kind === "failed" && <p role="alert">명부나 수업 정보를 확인하지 못했습니다. 다시 조회하거나 선택을 변경해 주세요.</p>}
      {result?.kind === "students" && <>
        <div className={styles.row}>
          {result.items.length > 0
            ? <Picker label="학생 선택" items={result.items} onPick={id => choose({ studentId: id })} />
            : <p role="status">{query.search ? "검색 결과가 없습니다. 이름을 다시 확인해 주세요." : "명부에 학생을 먼저 등록해 주세요."}</p>}
          {page > 1 && <button type="button" onClick={() => request({ ...query, page: page - 1 })}>이전 학생</button>}
          {result.hasNext && <button type="button" onClick={() => request({ ...query, page: page + 1 })}>다음 학생</button>}
          <Link to="/workspace/students">학생 명부 열기</Link>
        </div>
      </>}
      {snapshot && <>
        <dl className={styles.context}>
          <div><dt>학생</dt><dd>{snapshot.student?.label}</dd></div>
          {lecture && <div><dt>강의</dt><dd>{lecture.label}</dd></div>}
          {session && <div><dt>차시</dt><dd>{session.label}</dd></div>}
        </dl>
        {!lectureId || !sessionId ? (
          <div className={styles.row}>
            {(lectureId ? snapshot.sessions : snapshot.lectures).length > 0
              ? <Picker label={lectureId ? "차시 선택" : "강의 선택"} items={lectureId ? snapshot.sessions : snapshot.lectures}
                  onPick={id => choose(lectureId ? { studentId, lectureId, sessionId: id } : { studentId, lectureId: id })} />
              : <p role="status">{lectureId ? "강의에 수업 날짜와 시간을 추가해 주세요." : "진행 중인 강의가 없습니다. 강의를 먼저 추가해 주세요."}</p>}
            <Link to={lectureId ? `${lecturesPath}/${lectureId}/sessions` : lecturesPath}>{lectureId ? "차시 목록 열기" : "강의 목록 열기"}</Link>
          </div>
        ) : <NextStep snapshot={snapshot} lectureId={lectureId} sessionId={sessionId} />}
      </>}
      {result && (studentId || result.kind === "failed" || denied) && (
        <div className={styles.row}>
          <button type="button" onClick={() => request({ ...query })}>다시 조회</button>
          {!denied && sessionId && <button type="button" onClick={() => choose({ studentId, lectureId })}>차시 변경</button>}
          {!denied && lectureId && <button type="button" onClick={() => choose({ studentId })}>강의 변경</button>}
          {!denied && studentId && <button type="button" onClick={() => choose({})}>학생 다시 선택</button>}
        </div>
      )}
    </div>
  );
}

function Picker({ label, items, onPick }: { label: string; items: LessonChoice[]; onPick: (id: number) => void }) {
  return <label className={styles.field}>{label}
    <select value="" onChange={event => onPick(Number(event.target.value))}>
      <option disabled value="">목록에서 선택하세요</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
  </label>;
}

function NextStep({ snapshot, lectureId, sessionId }: {
  snapshot: LessonSnapshot; lectureId: number; sessionId: number;
}) {
  const lecture = `${lecturesPath}/${lectureId}`;
  const attendance = `${lecture}/sessions/${sessionId}/attendance`;
  const targeted = `${attendance}?enrollment=${snapshot.enrollmentId}`;
  const status = snapshot.attendanceStatus;
  const pending = hasPendingRegistration(useRegistrationScope(lectureId), lectureId);
  const steps = {
    enroll: ["강의 수강 등록", "수강생 등록에서 이 학생을 선택하세요. 첫 수강 안내 대상과 자동 수납 항목을 확인한 뒤 확정하세요.", lecture, "강의 수강생 열기"],
    reactivate: ["강의 수강 상태 확인", "현재 활성 수강생이 아닙니다. 기존 수강과 자동 수납 항목을 확인한 뒤 수강생 등록에서 진행하세요.", lecture, "강의 수강생 열기"],
    assign: ["차시 배정", "강의 수강이 확인됐습니다. 이 차시의 수강생 등록에서 해당 학생을 선택해 배정하세요.", attendance, "차시 출석부 열기"],
    withdrawn: ["차시 퇴원 확인", "이 차시에서 퇴원 처리된 학생입니다. 다시 참여하는 경우에만 출석부에서 복구하세요.", targeted, "퇴원 내역 열기"],
    inconsistent: ["명단 확인 필요", "차시 명단과 출석부가 일치하지 않습니다. 수업일과 배정 내역을 확인하고 다시 조회하세요.", attendance, "차시 출석부 열기"],
    attendance: ["첫 출결 입력", "차시 배정이 확인됐습니다. 학생의 실제 출결을 기록하세요.", targeted, "학생 출결 열기"],
    complete: ["첫 출결 확인 완료", status ? `출석부에 ‘${ATTENDANCE_META[status].label}’ 상태로 저장됐습니다.` : "출석부에서 저장된 상태를 확인하세요.", targeted, "저장된 출결 열기"],
  };
  if (snapshot.status === "student" || snapshot.status === "lecture" || snapshot.status === "session") return null;
  const [title, detail, to, label] = steps[snapshot.status];
  return (
    <div className={styles.next}>
      <div role="status">
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      <Link className={styles.primary} to={to}>{label}</Link>
      {pending && <p>이 강의에 확인 중인 수강 등록이 있습니다. <Link to={lecture}>강의 수강생</Link>의 수강생 등록에서 ‘등록 결과 다시 확인’을 눌러 주세요.</p>}
    </div>
  );
}
