import { fetchMyProfile } from "@student/domains/profile/public/profile.api";
import type { WeeklyScan } from "./readWeeklyOmr";
import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useEffect, useRef, useState } from "react";
import { getTenantUserLocalKey } from "@/shared/utils/safeLocalStorage";
import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";
import { isStudentSupportWindow } from "@/shared/auth/supportPreviewSession";
import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import type { MyWeeklyOmrDay, WeeklyOmrReport, WeeklyOmrResult } from "@/shared/api/contracts/weeklyOmr";
import { useAuthContext } from "@/auth/context/AuthContext";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import WeeklyOmrReportDetails from "@/shared/ui/assessment/WeeklyOmrReportDetails";
import WeeklyOmrPhoto from "@/shared/ui/assessment/WeeklyOmrPhoto";
import { manualChoices, weeklyChoiceLabel } from "@/shared/ui/assessment/weeklyOmrChoices";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";
import { ChevronDown, ImagePlus } from "lucide-react";
import sheet from "./WeeklyOmrAssignments.module.css";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import { extractApiError } from "@/shared/utils/extractApiError";
import studentApi from "@student/shared/api/student.api";
import { fetchHomeworkMedia, fetchHomeworkMediaPreview } from "../api/homeworkMedia.api";
import { uploadHomeworkFile } from "../api/uploadHomeworkFile";

type WeeklyAnswer = {
  enrollment_id: number;
  revision: string;
  previous_revision?: string;
  choices?: string;
  photo_id?: number;
};

type PhotoScan = (WeeklyScan & { uncertain: boolean[] }) | { error: string };
type PhotoDraft = { file: File; id: string; forTeacher: boolean; scan?: PhotoScan };

function restoreAnswers(key: string | null, count: number) {
  const stored = key && getSessionItem(key);
  return stored && stored.length === count && /^[1-5_]+$/.test(stored) ? manualChoices(stored, count) : null;
}

function refreshResults(qc: QueryClient) {
  return Promise.all([qc.invalidateQueries({ queryKey: assessmentKeys.weekly("student") }),
    qc.invalidateQueries({ queryKey: studentQueryKeys.gradesSummary })]);
}

function DayAnswer({ day, readOnly, open, refresh }: { day: MyWeeklyOmrDay; readOnly: boolean; open: boolean; refresh: () => Promise<unknown> }) {
  const qc = useQueryClient();
  const { user } = useAuthContext();
  const canStore = !readOnly && user?.tenantRole === "student" && !isStudentSupportWindow() && day.online && !day.teacher_locked;
  const storageKey = canStore && day.revision ? getTenantUserLocalKey(
    `weekly-omr:${day.enrollment_id}:${day.homework_id}:${day.first_number}:${day.count}:${day.revision}:${day.response?.revision ?? "new"}`, user?.id,
  ) : null;
  const [initial] = useState(() => day.response ? null : restoreAnswers(storageKey, day.count));
  const [editing, setEditing] = useState(Boolean(initial));
  const [unsent, setUnsent] = useState(Boolean(initial));
  const [unconfirmed, setUnconfirmed] = useState<WeeklyAnswer | null>(null);
  const [draft, setDraft] = useState({ day: day.revision, response: day.response?.revision, storageKey });
  const stale = draft.day !== day.revision || draft.response !== day.response?.revision;
  // A POST and its first readback can both fail. Reconcile on the next successful read,
  // without losing edits made since the failed attempt.
  const changed = unconfirmed && day.response && day.response.revision !== draft.response ? day.response : null;
  const confirmed = Boolean(changed && unconfirmed && day.revision === draft.day && (changed.mode === "manual"
    ? changed.choices === unconfirmed.choices : changed.photo_id != null && changed.photo_id === unconfirmed.photo_id));
  useEffect(() => {
    if (!changed?.revision) return;
    if (confirmed && draft.storageKey) removeSessionItem(draft.storageKey);
    void refreshResults(qc);
  }, [changed?.revision, confirmed, draft.storageKey, qc]);
  function markEdited() {
    setUnconfirmed(null);
    setEditing(true);
    setUnsent(true);
  }
  const [mode, setMode] = useState<"photo" | "manual">(initial ? "manual" : "photo");
  const [choices, setChoices] = useState(() => initial ?? Array<string>(day.count).fill(""));
  const [saveHint, setSaveHint] = useState(initial ? "이 탭에 임시저장한 답안을 불러왔어요." : "");
  const missingRow = useRef<HTMLDivElement>(null);
  const firstMissing = choices.indexOf("");
  function changeChoice(index: number, value: string) {
    markEdited();
    const next = choices.map((old, i) => i === index ? old === value ? "" : value : old);
    setChoices(next);
    if (stale || !canStore) return;
    persistAnswers(next);
  }
  function persistAnswers(next: string[]) {
    const encoded = next.map(answer => answer || "_").join("");
    if (storageKey) setSessionItem(storageKey, encoded);
    setSaveHint(storageKey && getSessionItem(storageKey) === encoded
      ? "이 탭에 임시저장됨 · 제출 전"
      : "임시저장할 수 없어요. 이 화면에서 제출을 마쳐 주세요.");
  }
  const [file, setFile] = useState<PhotoDraft | null>(null);
  const [existingId, setExistingId] = useState("");
  const [progress, setProgress] = useState(0);
  const canScan = day.first_number >= 1 && day.count > 0 && day.first_number + day.count - 1 <= 50;
  const autoPhoto = mode === "photo" && canScan && !file?.forTeacher ? file : null;
  const result = autoPhoto?.scan;
  const profile = useQuery({
    queryKey: studentQueryKeys.me, queryFn: fetchMyProfile, retry: false,
    enabled: open && !readOnly && day.online && !day.teacher_locked && mode === "photo" && canScan,
    staleTime: 30_000,
  });
  const reading = !profile.isLoading && open && !readOnly && day.online && !day.teacher_locked && !stale && !result ? autoPhoto : null;
  useEffect(() => {
    if (!reading) return;
    let cancelled = false;
    function finish(scan: PhotoScan) {
      if (cancelled) return;
      setFile(current => current && current === reading ? { ...current, scan } : current);
    }
    void import("./readWeeklyOmr").then(async ({ readWeeklyOmr }) => {
      if (cancelled) return;
      const { answers, phone } = await readWeeklyOmr(reading.file, day.first_number, day.count, profile.data?.phone);
      if (answers.length !== day.count || answers.some(answer => !/^[1-5]?$/.test(answer))) {
        throw new Error("답안 수를 확인할 수 없어요. 답안지 전체를 다시 찍어 주세요.");
      }
      finish({ answers, phone, uncertain: answers.map(answer => !answer) });
    }).catch(error => finish({ error: error instanceof Error && /[가-힣]/.test(error.message)
      ? error.message : "사진을 읽지 못했어요. 다시 찍거나 직접 입력해 주세요." }));
    return () => { cancelled = true; };
  }, [reading, day.first_number, day.count, profile.data?.phone]);

  const scan = result && "answers" in result ? result : null;
  // An unresolved scan must never fall through to an upload of the original photo.
  const answers = mode === "manual" ? choices : autoPhoto ? scan?.answers ?? [] : null;
  const valid = answers ? scan?.phone !== "different" && answers.length === day.count && answers.every(Boolean) : Boolean(file || existingId);
  const media = useQuery({
    queryKey: assessmentKeys.media(day.homework_id, day.enrollment_id),
    queryFn: () => fetchHomeworkMedia(day.homework_id, day.enrollment_id),
    enabled: open && !readOnly && (!day.response || (editing && !confirmed)) && day.online && !day.teacher_locked && mode === "photo",
  });
  async function send() {
    if (!valid || stale || readOnly || day.teacher_locked || !day.online) throw new Error("제출할 답안을 다시 확인해 주세요.");
    const payload: WeeklyAnswer = { enrollment_id: day.enrollment_id, revision: draft.day };
    if (draft.response) payload.previous_revision = draft.response;
    if (answers) {
      payload.choices = answers.join("");
    } else if (file) {
      const collection = await fetchHomeworkMedia(day.homework_id, day.enrollment_id);
      const saved = collection.files.find((item) => item.client_file_id === file.id);
      let photoId = saved?.status === "uploaded" ? saved.id : null;
      if (!photoId) {
        const occupied = new Set(collection.files.filter((item) => item.status !== "removed").map((item) => item.position));
        let position = saved?.position ?? 0;
        if (!saved) while (occupied.has(position)) position += 1;
        const receipt = await uploadHomeworkFile({ id: day.homework_id, enrollmentId: day.enrollment_id, submissionKind: "weekly_omr" }, {
          file: file.file, clientFileId: file.id, uploadBatchId: file.id, position,
        }, new AbortController().signal, setProgress);
        const updated = await fetchHomeworkMedia(day.homework_id, day.enrollment_id);
        // A retry by content can retain an earlier client ID even after a failed upload.
        photoId = updated.files.find((item) => item.status === "uploaded" && item.media_kind === "image"
          && item.mime_type?.startsWith("image/") && !item.legacy && (item.client_file_id === file.id
            || (receipt?.id && item.id === receipt.id)))?.id ?? null;
      }
      if (!photoId) throw new Error("사진 저장을 확인하지 못했습니다. 다시 제출해 주세요.");
      payload.photo_id = Number(photoId);
    } else {
      payload.photo_id = Number(existingId);
    }
    try {
      return (await studentApi.post<WeeklyOmrResult>(`/homeworks/${day.homework_id}/weekly-omr/submit/`, payload)).data;
    } catch (error) {
      setUnconfirmed(payload);
      throw error;
    }
  }
  const submit = useMutation({
    mutationFn: send,
    onSuccess: async (saved) => {
      setUnconfirmed(null);
      if (draft.storageKey) removeSessionItem(draft.storageKey);
      setSaveHint("");
      if (saved?.revision && user) {
        qc.setQueryData<MyWeeklyOmrDay[]>(assessmentKeys.mine(user.id, null), (days) => days?.map((item) =>
          item.homework_id === day.homework_id && item.enrollment_id === day.enrollment_id
            && item.revision === draft.day && item.response?.revision === draft.response
            ? { ...item, response: saved } : item));
      }
      setFile(null);
      setUnsent(false);
      setEditing(false);
      await Promise.all([refresh(), refreshResults(qc)]);
    },
    onError: async () => { if (!answers) void media.refetch(); await refresh(); },
  });
  function resume() {
    setUnconfirmed(null);
    if (stale) { setFile(null); setExistingId(""); }
    if (draft.storageKey && draft.storageKey !== storageKey) removeSessionItem(draft.storageKey);
    setDraft({ day: day.revision, response: day.response?.revision, storageKey });
    if (unsent && choices.some(Boolean)) persistAnswers(choices);
    else setSaveHint("");
    submit.reset();
    setEditing(true);
  }
  // Retire a recovered draft once, even if a later fetch returns another attempt.
  if (confirmed && (unsent || editing)) {
    setUnsent(false);
    setEditing(false);
    setFile(null);
  }
  if (day.response && (!editing || day.teacher_locked || !day.online || readOnly)) {
    const r = day.response;
    return <div className={styles.day}>
      <strong>{r.correct == null ? "채점 전 · 선생님이 사진을 확인합니다" : `${r.correct}/${day.count}문항 정답 · ${r.achieved ? "Day 달성" : "Day 미달성"}`}</strong>
      <span>{r.attempt}차 제출 · {r.late ? "지각 제출" : "제출 완료"} · {new Date(r.submitted_at).toLocaleString("ko-KR")}</span>
      {r.choices && <div aria-label="제출한 답안">{Array.from(r.choices, (v, i) => `${day.first_number + i}번 ${weeklyChoiceLabel(v)}`).join(" · ")}</div>}
      {r.photo_id && <WeeklyOmrPhoto key={r.photo_id} load={async () => (await fetchHomeworkMediaPreview(day.homework_id, String(r.photo_id))).url} />}
      {unsent && !readOnly && (day.teacher_locked || !day.online) && <p role="alert" className={styles.error}>
        {day.teacher_locked ? "선생님이 과제 확인을 마쳤습니다." : "온라인 제출이 닫혔습니다."} 작성 중인 답안은 반영되지 않았어요.
      </p>}
      {!readOnly && day.online && !day.teacher_locked && (unsent ? <>
        <p role="status" className={sheet.hint}>이 화면에 제출하지 않은 답안이 있어요. 이어서 작성한 뒤 제출하면 새 차수로 저장돼요.</p>
        <div><button type="button" className="stu-btn stu-btn--secondary" disabled={submit.isPending} onClick={resume}>내 답안 이어서 작성</button></div>
      </> : <div><button type="button" className="stu-btn stu-btn--secondary" disabled={submit.isPending} onClick={() => {
        resume();
        const restored = restoreAnswers(storageKey, day.count);
        setMode(restored ? "manual" : r.mode); setChoices(restored ?? manualChoices(r.choices, day.count));
        setSaveHint(restored ? "이 탭에 임시저장한 답안을 불러왔어요." : "");
        setExistingId(""); setFile(null);
      }}>다시 제출</button></div>)}
    </div>;
  }
  if (day.teacher_locked) return <p>선생님이 과제 확인을 마쳤습니다.</p>;
  if (readOnly || !day.online) return <p>{day.online ? "아직 제출하지 않았습니다." : "온라인 제출이 닫혀 있습니다."}</p>;
  const picked = choices.filter(Boolean).length;
  function chooseScannedAnswer(index: number, value: string) {
    if (!autoPhoto || !scan) return;
    markEdited();
    const updated = scan.answers.map((answer, i) => index === i ? value : answer);
    setFile({ ...autoPhoto, scan: { ...scan, answers: updated } });
  }
  function question(answer: string, index: number) {
    return <div className={styles.question} key={index} role="group" aria-label={`${day.first_number + index}번`}
      ref={mode === "manual" && index === firstMissing ? missingRow : undefined}>
      <span>{day.first_number + index}번</span>{["1","2","3","4","5"].map((v) => <button type="button" key={v}
        className={styles.choice} aria-pressed={answer === v} disabled={submit.isPending || (mode === "photo" && stale)}
        onClick={() => mode === "manual" ? changeChoice(index, v) : chooseScannedAnswer(index, v)}>{v}</button>)}
    </div>;
  }
  return <div className={styles.day}>
    <div className={`${styles.actions} ${sheet.modes}`} aria-label="OMR 제출 방식">
      {(["photo", "manual"] as const).map((value) => <button key={value} type="button" className="stu-btn stu-btn--secondary"
        aria-pressed={mode === value} disabled={submit.isPending} onClick={() => setMode(value)}>{value === "manual" ? "직접 입력" : canScan ? "사진 자동 채점" : "OMR 사진 업로드"}</button>)}
    </div>
    {mode === "manual" ? <div className={styles.grid}>
      <b aria-live="polite">{picked} / {day.count}문항 선택</b>
      {saveHint && !stale && <small className={sheet.hint} role="status">{saveHint}</small>}
      {editing && day.response?.mode === "photo" && /[-*]/.test(day.response.choices) &&
        <p>사진에서 무응답이나 복수표시로 확인된 문항도 답을 하나씩 선택해 주세요.</p>}
      {choices.map(question)}
    </div> : <>
      {canScan && !existingId && <p className={sheet.hint}>30칸 또는 50칸 OMR 카드만 찍어 주세요. 검은 모서리 4개와 학생 전화번호가 모두 보여야 해요.</p>}
      <label className={sheet.photo}>
        <ImagePlus aria-hidden size={20} />
        <span>{file?.file.name || "답안지 전체 사진 선택"}</span>
        <input aria-label="답안지 전체 사진" type="file" accept="image/*" disabled={submit.isPending} onChange={(event) => {
          const selected = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!selected) return;
          markEdited();
          submit.reset();
          setFile({ file: selected, id: createRandomUuid(), forTeacher: false });
          setExistingId(""); setProgress(0);
        }} />
      </label>
      {media.data?.files.some((item) => item.media_kind === "image" && item.mime_type?.startsWith("image/") && item.status === "uploaded" && !item.legacy) && <label className={sheet.existing}>이미 올린 사진 선택 (선생님 확인용){" "}
        <select disabled={submit.isPending} value={existingId} onChange={(e) => {
          markEdited();
          submit.reset();
          setExistingId(e.currentTarget.value);
          if (e.currentTarget.value) { setFile(null); setProgress(0); }
        }}>
          <option value="">사진 선택</option>{media.data.files.filter((item) => item.media_kind === "image" && item.mime_type?.startsWith("image/") && item.status === "uploaded" && !item.legacy)
            .map((item) => <option key={item.id} value={item.id}>{item.original_filename}</option>)}</select></label>}
      {media.isError && <button type="button" className="stu-btn stu-btn--secondary" onClick={() => void media.refetch()}>기존 사진 다시 확인</button>}
      {autoPhoto && !result && !stale && <p role="status" className={sheet.hint}>사진에서 답안을 읽고 있어요…</p>}
      {result && "error" in result && <p role="alert" className={styles.error}>{result.error}</p>}
      {scan && <div className={`${styles.grid} ${sheet.scan}`}>
        {scan.phone !== "match" && <p role="alert" className={styles.error}>
          {scan.phone === "different" ? "카드 번호가 내 전화번호와 달라요. 본인 답안지와 번호 표시를 확인하고 다시 찍거나 직접 입력해 주세요."
            : scan.phone === "unclear" ? "전화번호를 읽지 못했어요. 사진이 선명한지, 전화번호 뒤 8자리를 바르게 표시했는지 확인해 주세요. 제출하면 내 계정으로 채점돼요."
              : "내 전화번호와 대조할 수 없어요. 본인 답안지와 번호 표시가 맞는지 확인해 주세요."}
        </p>}
        <strong role="status">{scan.answers.filter(Boolean).length} / {day.count}문항 확인</strong>
        <div className={sheet.answers} role="list" aria-label="사진에서 읽은 답안">
          {scan.answers.map((value, index) => <span role="listitem" key={index} data-missing={!value}>
            <small>{day.first_number + index}번</small> {value || "?"}
          </span>)}
        </div>
        {scan.answers.includes("") && <p className={sheet.hint}>물음표가 있는 문항의 답을 아래에서 선택해 주세요.</p>}
        {scan.answers.map((answer, i) => scan.uncertain[i] && question(answer, i))}
        {scan.uncertain.includes(false) && <details onToggle={event => event.stopPropagation()}>
          <summary>자동으로 읽은 답안 수정</summary>
          <div className={styles.grid}>{scan.answers.map((answer, i) => !scan.uncertain[i] && question(answer, i))}</div>
        </details>}
        {valid && <p className={sheet.hint}>제출하면 답안만 저장하고 바로 채점해요.</p>}
      </div>}
      {canScan && file && <label className={sheet.review}>
        <input type="checkbox" disabled={submit.isPending || stale} checked={file.forTeacher} onChange={event => {
          markEdited();
          submit.reset();
          setFile({ ...file, forTeacher: event.currentTarget.checked });
          setProgress(0);
        }} />
        선생님께 사진 제출
      </label>}
      {(existingId || file?.forTeacher || !canScan) && <p className={sheet.hint}>사진을 제출하면 선생님이 확인한 뒤 채점해요.</p>}
      {submit.isPending && progress > 0 && <progress value={progress} max={100} aria-label="OMR 사진 업로드" />}
    </>}
    {stale ? <p role="alert" className={styles.error}>
      {mode === "photo" && (file || existingId) ? "과제 또는 제출본이 바뀌었어요. 변경 내용을 확인한 뒤 사진을 다시 선택해 주세요."
        : day.response ? "제출본이 바뀌었어요. 작성 중인 답안은 유지됩니다. 최신 제출본을 확인해 주세요." : "과제 설정이 바뀌었습니다. 문항과 답안을 다시 확인해 주세요."}
    </p> : submit.isError && <p role="alert" className={styles.error}>{extractApiError(submit.error, "제출하지 못했습니다. 입력한 답안을 확인하고 다시 시도해 주세요.")}</p>}
    {mode === "manual" && !valid && !stale && !submit.isPending && (
      <p className={sheet.hint}>모든 문항의 답을 선택하면 제출할 수 있어요.</p>
    )}
    <div className={sheet.send}><button type="button" className="stu-btn stu-btn--primary" disabled={!valid || submit.isPending || stale} onClick={() => submit.mutate()}>
      {submit.isPending ? "제출 중…" : day.past_due ? "Day 답안 지각 제출하기" : "Day 답안 제출하기"}</button>
      {mode === "manual" && firstMissing >= 0 && !stale && <button type="button" className="stu-btn stu-btn--secondary"
        onClick={() => {
          missingRow.current?.scrollIntoView({ block: "center" });
          missingRow.current?.querySelector("button")?.focus({ preventScroll: true });
        }}>미응답 {day.count - picked}개 · {day.first_number + firstMissing}번으로 이동</button>}
      {day.response && <button type="button" className="stu-btn stu-btn--ghost" disabled={submit.isPending} onClick={() => setEditing(false)}>
        {stale ? "최신 제출본 보기" : "제출본으로 돌아가기"}
      </button>}
      {stale && !day.response && <button type="button" className="stu-btn stu-btn--ghost" disabled={submit.isPending}
        onClick={resume}>변경 내용 확인</button>}</div>
  </div>;
}

function groupWeeks(days: MyWeeklyOmrDay[]) {
  const weeks = new Map<string, MyWeeklyOmrDay[]>();
  for (const day of days) {
    if (!Number.isSafeInteger(day.enrollment_id) || !Number.isSafeInteger(day.week) || day.response === undefined) return null;
    const key = `${day.enrollment_id}:${day.week}`;
    const assigned = weeks.get(key) ?? [];
    assigned.push(day);
    weeks.set(key, assigned);
  }
  return Array.from(weeks, ([key, assigned]) => ({
    key,
    days: assigned.sort((a, b) => a.day - b.day),
    submitted: assigned.filter(day => day.response != null).length,
  }));
}

export default function WeeklyOmrAssignments({ query, readOnly, sessionId, homeworkId, studentName }: {
  query: UseQueryResult<MyWeeklyOmrDay[]>; readOnly: boolean; sessionId: number | null; homeworkId: number | null; studentName?: string;
}) {
  const [openDay, setOpenDay] = useState<string | null>();
  const { user } = useAuthContext();
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const days = query.data?.filter((d) => (!sessionId || sessionId === d.session_id) && (!homeworkId || homeworkId === d.homework_id)) ?? [];
  if (query.isSuccess && !days.length) return null;
  // Keep each Day under the same week when expanding a direct link to the full list.
  // A filtered subset must never show progress for the whole week.
  const scoped = Boolean(sessionId || homeworkId);
  const weeks = readOnly ? null : groupWeeks(days);
  function renderDay(day: MyWeeklyOmrDay) {
    const key = `${day.homework_id}:${day.enrollment_id}`;
    const open = openDay === undefined ? homeworkId === day.homework_id && days.length === 1 : openDay === key;
    return <details key={key} className={readOnly ? styles.disclosure : `${styles.disclosure} ${sheet.dayItem}`}
      open={open} onToggle={(event) => {
        if (event.currentTarget.open) {
          setVisited((current) => current.has(key) ? current : new Set(current).add(key));
          setOpenDay(key);
        }
        else setOpenDay((current) => current === key ? null : current);
      }}>
      <summary>
        <span>{(!weeks || scoped) && `WEEK ${day.week} · `}DAY {day.day}</span>{" "}<strong>{day.title}</strong>{" "}
        <span data-submitted={day.response != null}>{day.response ? "제출본 보기" : day.past_due ? "기한 지남 · 미제출" : "미제출"}</span>
      </summary>
      <p className={sheet.dayInfo}>
        <span>{day.lecture}</span>{" "}
        <span>{day.count}문항</span>{" "}
        <span>달성 기준 {day.threshold}%</span>{" "}
        {day.due_date && <span>마감 {day.due_date}</span>}
      </p>
      <p className={sheet.dayInfo}>
        <span>우리 반 제출 {day.class_submitted} / {day.class_assigned}명</span>{" "}
        <span>지각 {day.class_late}명</span>{" "}
        <span>미제출 {day.class_assigned - day.class_submitted}명</span>
      </p>
      {(open || visited.has(key)) && <DayAnswer key={`${user?.id}:${readOnly}:${day.first_number}:${day.count}`} day={day} open={open} readOnly={readOnly} refresh={query.refetch} />}
      {open && <WeeklyOmrReportDetails week={day.week} homeworkId={day.homework_id} enrollmentId={day.enrollment_id} viewer="student" name={studentName}
        load={async () => (await studentApi.get<WeeklyOmrReport>(`/homeworks/${day.homework_id}/weekly-omr/report/`, { params: { enrollment_id: day.enrollment_id } })).data} />}
    </details>;
  }
  return <section className={readOnly ? styles.panel : `${styles.panel} ${sheet.panel}`} aria-label="주간지 숙제 OMR">
    <div className={styles.header}><h2>주간지 숙제 OMR</h2><button type="button" className="stu-btn stu-btn--secondary" onClick={() => void query.refetch()}>새로고침</button></div>
    {query.isPending && <p role="status">배정된 Day 불러오는 중…</p>}
    {query.isError && <p role="alert">주간지 과제를 불러오지 못했습니다. 위의 새로고침을 눌러 다시 확인해 주세요.</p>}
    {weeks ? weeks.map(week => (
      <details key={week.key} className={scoped ? undefined : sheet.week} open={scoped || weeks.length === 1}>
        <summary hidden={scoped}>{!scoped && <>
          <span><strong>WEEK {week.days[0].week} 주간지</strong><small>{week.days[0].lecture}</small></span>
          {query.isSuccess && <span className={sheet.progress} data-complete={week.submitted === week.days.length}>
            제출 {week.submitted} / {week.days.length}
          </span>}
          <ChevronDown size={17} aria-hidden />
        </>}</summary>
        {week.days.map(renderDay)}
      </details>
    )) : days.map(renderDay)}
  </section>;
}
