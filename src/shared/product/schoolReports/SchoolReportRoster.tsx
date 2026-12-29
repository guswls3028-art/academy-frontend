import StudentPushSchedule from "@/shared/ui/submissions/StudentPushSchedule";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { lazy, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useReportPeriod } from "./useReportPeriod";
import {
  fetchSchoolReportRoster, requestSchoolReports, schoolReportKeys, type SchoolReportPeriod, type SchoolReportStatus,
} from "@/shared/api/contracts/schoolReports";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { useConfirm } from "@/shared/ui/confirm";
import { Button, EmptyState } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import RosterFilters, { type Criteria } from "./RosterFilters";
import SchoolReportPeriodPicker from "./SchoolReportPeriodPicker";
import { periodKey, schoolReportPeriodLabel } from "./period";
import SchoolReportRosterTable from "./SchoolReportRosterTable";
import SchoolReportChannels, { type AlimtalkReview, type ReportMessage } from "./SchoolReportChannels";
import AttachmentDownloads from "@/shared/ui/surveys/AttachmentDownloads";
import styles from "./Roster.module.css";

const NotificationPreviewModal = lazy(() => import("@/shared/ui/notifications/NotificationPreviewModal"));
type Dispatch = { original: number[]; ids: number[]; key?: string; sent: number; skipped: number };
type Student = { id: number; name: string; period: SchoolReportPeriod };
const empty = { lectures: [], schools: [], grades: [], classes: [], tags: [] };
const initialPhotoMemo = "로그인 없이 아래 개인 링크를 열고 성적표 사진 한 장을 제출해 주세요. 링크는 7일간 유효하며 다른 사람에게 전달하지 마세요.";

export default function SchoolReportRoster({ onOpenStudent, mobile = false }: {
  onOpenStudent: (student: Student) => void;
  mobile?: boolean;
}) {
  const [period, changePeriod] = useReportPeriod(mobile);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [criteria, setCriteria] = useState<Criteria>({});
  const [search, setSearch] = useState("");
  const settled = useDebouncedValue(search.trim());
  const [status, setStatus] = useState<SchoolReportStatus | undefined>();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [mode, setMode] = useState<"first" | "reminder" | "alimtalk">("first");
  const resend = mode === "reminder";
  const [originals, setOriginals] = useState(false);
  const requireEvidence = originals && !period.source;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [retry, setRetry] = useState<Dispatch | null>(null);
  const [alimtalk, setAlimtalk] = useState<AlimtalkReview | null>(null);
  const [includeToday, setIncludeToday] = useState(false);
  const [reviewed, setReviewed] = useState(new Set<number>());
  const [memo, setMemo] = useState("");
  const [photoMemo, setPhotoMemo] = useState(initialPhotoMemo);
  const [messageChoice, setMessageChoice] = useState<ReportMessage>();
  const filters = { ...criteria, search: settled, status, page, ...(requireEvidence ? { require_evidence: true } : {}) };
  const roster = useQuery({
    queryKey: schoolReportKeys.roster(period, filters),
    queryFn: ({ signal }) => fetchSchoolReportRoster(period, filters, signal),
    placeholderData: previous => previous,
  });
  const data = roster.data;
  const loading = search.trim() !== settled || roster.isPlaceholderData;
  const locked = busy || !!alimtalk;
  const frozen = locked || loading || roster.isFetching || roster.isError;
  const rows = data?.results ?? [];
  const files = rows.flatMap(row => (row.evidence_files ?? []).map(file => ({
    ...file, name: file.original_name, fileId: file.id, studentName: row.name, studentId: row.student_id,
  })));
  const firstIds = data?.eligible_ids ?? rows.filter(row => row.can_request).map(row => row.student_id);
  const reminderIds = data?.remindable_ids ?? [];
  const canTalk = !period.source && !!data?.alimtalk_available && (!requireEvidence || !!data.alimtalk_memo_available);
  const message = requireEvidence ? "photo" : messageChoice ?? (data?.alimtalk_memo_available ? "photo" : "standard");
  const currentPageOnly = !!data && !Array.isArray(data.alimtalk_eligible_ids) &&
    (data.count > rows.length || !!data.previous || !!data.next);
  const talkIds = Array.isArray(data?.alimtalk_eligible_ids) ? data.alimtalk_eligible_ids :
    rows.filter(row => row.can_request_alimtalk && row.status === "missing").map(row => row.student_id);
  const today = new Set(data?.alimtalk_requested_today_ids ?? []);
  const includePrior = includeToday && mode === "alimtalk";
  const talkEligible = canTalk ? [...new Set(talkIds)]
    .filter(id => Number.isSafeInteger(id) && id > 0 && !reviewed.has(id) && (includePrior || !today.has(id))) : [];
  const eligible = mode === "alimtalk" ? talkEligible : resend ? reminderIds : firstIds;
  const selectable = new Set(eligible);
  const selectedSet = new Set(selected.filter(id => selectable.has(id)));
  const talkSet = new Set(talkEligible);
  const alimtalkIds = [...selectedSet].filter(id => talkSet.has(id));

  function reset() {
    setIncludeToday(false);
    setSelected([]);
    setPage(1);
    setRetry(null);
    setResult("");
  }
  function updateSelection(next: number[]) {
    setSelected(next);
    setRetry(null);
    setResult("");
  }
  function selectGroup(next: typeof mode) {
    if (mode === next) return;
    updateSelection([]);
    setIncludeToday(false);
    setMode(next);
  }
  function choosePeriod(next: SchoolReportPeriod) {
    if (periodKey(period) === periodKey(next)) return;
    reset();
    setMode("first");
    setReviewed(new Set());
    setMessageChoice(undefined);
    setPhotoMemo(initialPhotoMemo);
    setMemo("");
    setOriginals(false);
    changePeriod(next);
  }

  async function dispatch(previous?: Dispatch) {
    if (frozen || mode === "alimtalk") return;
    const ids = previous?.ids ?? Array.from(selectedSet);
    if (!ids.length) return;
    setBusy(true);
    const command: Dispatch = previous ? { ...previous } : { original: ids, ids, sent: 0, skipped: 0 };
    try {
      if (!previous && !await confirm({
        title: resend ? "미제출 학생 재알림" : "성적표 제출 요청",
        message: (requireEvidence
          ? `${period.academic_year}학년도 ${schoolReportPeriodLabel(period)} 성적표 원본이 없는 학생 ${ids.length}명에게 학생 앱 알림을 ${resend ? "다시 " : ""}보낼까요? 점수만 입력한 학생도 사진이나 PDF를 제출해야 완료됩니다.`
          : `${period.academic_year}학년도 ${schoolReportPeriodLabel(period)} 성적표가 미제출된 학생 ${ids.length}명에게 학생 앱 알림을 ${resend ? "다시 " : ""}보낼까요? 이미 제출한 학생은 제외됩니다.`) + " 카카오 알림톡은 발송되지 않습니다.",
        confirmText: resend ? "다시 알림 보내기" : "앱 알림 보내기",
      })) return;
      if (resend && !command.key) command.key = crypto.randomUUID();
      setRetry(null);
      while (command.ids.length) {
        const batch = command.ids.slice(0, 100);
        setResult(`앱 알림 전송 중 · ${command.sent + command.skipped}명 처리`);
        const response = await requestSchoolReports(period, batch, command.key, requireEvidence);
        command.sent += response.requested;
        command.skipped += response.skipped;
        command.ids = command.ids.slice(batch.length);
      }
      setSelected(canTalk ? command.original : []);
      if (canTalk) setMode("alimtalk");
      setResult(`${command.sent}명에게 앱 알림을 보냈습니다.${command.skipped ? " 앱 알림에서 " + command.skipped + "명은 제외했습니다." : ""}` +
        (canTalk ? " 카카오 알림톡은 아직 보내지 않았습니다. 처음 선택한 학생 중 현재 발송 가능한 미제출자만 확인해 주세요." : ""));
      await qc.invalidateQueries({ queryKey: schoolReportKeys.all });
    } catch (failure) {
      setSelected(command.ids);
      setRetry(command);
      void qc.invalidateQueries({ queryKey: schoolReportKeys.all });
      setResult(extractApiError(failure, "앱 알림 전송을 완료하지 못했습니다.") + ` 전송 확인 ${command.sent}명 · 남은 대상 ${command.ids.length}명`);
    } finally {
      setBusy(false);
    }
  }

  const options = data?.filter_options ?? empty;
  const availableStatus = [
    { value: undefined, label: "전체", count: data?.total_count },
    { value: "submitted", label: "제출 완료", count: data?.submitted_count },
    { value: "missing", label: "미제출", count: data?.missing_count },
  ] as const;
  return (
    <div className={styles.page}>
      <SchoolReportPeriodPicker period={period} onChange={choosePeriod} disabled={locked}
        action={!requireEvidence && <StudentPushSchedule target={{ kind: "school-report", period }} disabled={locked} />} />
      <RosterFilters options={options} value={criteria} change={next => { reset(); setCriteria(next); }}
        search={search} onSearch={next => { reset(); setSearch(next); }} disabled={locked} />
      <div className={styles.tabs} role="group" aria-label="제출 상태">
        {availableStatus.map(item => (
          <button type="button" key={item.label} aria-pressed={item.value === status} disabled={locked}
            onClick={() => { reset(); setStatus(item.value); }}>
            {item.label} <b>{item.count == null || loading ? "…" : item.count + "명"}</b>
          </button>
        ))}
        {data && !loading && !roster.isError && (settled
          ? <strong className={styles.summary}>검색 결과 {data.count.toLocaleString("ko-KR")}명</strong>
          : data.total_count > 0 && (
            <span className={styles.summary}>
              <progress aria-label="제출률" max={data.total_count} value={data.submitted_count} />
              제출률 {Math.round(data.submitted_count / data.total_count * 1000) / 10}%
            </span>
          ))}
      </div>
      <div className={styles.originals}>
        {!period.source && <label>
          <input type="checkbox" checked={requireEvidence} disabled={locked} onChange={event => {
            reset(); setMode("first"); setOriginals(event.target.checked);
          }} />
          원본 필수
        </label>}
        {!period.source && <FeatureHelp tone={mobile ? "teacher" : "admin"} topic="school-report"
          title="원본 필수 안내" ariaLabel="원본 필수 도움말" />}
        {!loading && data?.evidence_count != null && <>
          <span>원본 제출 <b>{data.evidence_count}명</b></span>
          {!period.source && <span>점수만 입력 <b>{data.score_only_count}명</b></span>}
          {requireEvidence && <span>원본 미제출 <b>{data.evidence_missing_count}명</b></span>}
        </>}
        {!loading && files.length > 0 && <AttachmentDownloads
          key={periodKey(period) + files.map(file => file.id).join(",")}
          files={files} title="원본 묶음 받기"
          filename={`성적표-${period.academic_year}-${schoolReportPeriodLabel(period)}-${page}페이지`} />}
        {requireEvidence && <p>사진·PDF 기준으로 표시합니다. 앱으로 요청을 보내면 해당 학생에게 원본 제출이 필수가 됩니다.</p>}
      </div>
      {roster.isError ? <EmptyState scope="panel" tone="error" title="제출 현황을 불러오지 못했습니다"
        actions={<Button intent="secondary" onClick={() => void roster.refetch()}>다시 시도</Button>} /> :
        !data || roster.isPlaceholderData ? <p role="status">제출 현황을 불러오는 중…</p> : (
          <>
            {status !== "submitted" && (
              <div className={styles.actions} aria-busy={loading}>
                <div className={styles.modes} role="group" aria-label="알림 대상">
                  <button type="button" aria-pressed={mode === "first"} disabled={locked} onClick={() => selectGroup("first")}>첫 요청 {firstIds.length}명</button>
                  <button type="button" aria-pressed={resend} disabled={locked} onClick={() => selectGroup("reminder")}>재알림 {reminderIds.length}명</button>
                  {canTalk && <button type="button" aria-pressed={mode === "alimtalk"} disabled={locked}
                    onClick={() => selectGroup("alimtalk")}>알림톡 대상 {talkEligible.length}명</button>}
                  {!!data.unavailable_count && <small>앱 계정 없음 {data.unavailable_count}명</small>}
                </div>
                {(eligible.length > 0 || selectedSet.size > 0) && <div className={styles.tools}>
                  <Button size="sm" intent="secondary" disabled={frozen || !eligible.length}
                    onClick={() => updateSelection(selectedSet.size === eligible.length ? [] : eligible)}>
                    {selectedSet.size && selectedSet.size === eligible.length ? "전체 선택 해제" : mode === "alimtalk" && currentPageOnly
                      ? `이 페이지 ${eligible.length}명 선택` : `조건에 맞는 ${eligible.length}명 전체 선택`}
                  </Button>
                  <b aria-live="polite">{selectedSet.size}명 선택</b>
                </div>}
                {!eligible.length && !result && <small>{mode === "alimtalk" ? "현재 선택할 수 있는 알림톡 대상이 없습니다." : resend ? "이전에 요청한 미제출자가 없습니다." : reminderIds.length ? "이전에 요청한 학생은 재알림에서 선택하세요." : "현재 조건에서 처음 요청할 학생이 없습니다."}</small>}
                {canTalk && !!today.size && (
                  <div className={styles.prior}>
                    <span>오늘 이 시험의 알림톡을 {today.size}명에게 요청했습니다. <a href="/workspace/message/log" target="_blank" rel="noreferrer">발송 내역 확인</a></span>
                    {mode === "alimtalk" ? <label>
                      <input type="checkbox" checked={includePrior} disabled={frozen || !!retry} onChange={event => {
                        setIncludeToday(event.target.checked);
                        updateSelection([]);
                        setReviewed(new Set());
                      }} />
                      오늘 요청한 학생도 다시 선택할 수 있게 표시
                    </label> : <span>오늘 요청한 학생은 알림톡 대상에서 제외됩니다.</span>}
                  </div>
                )}
                {result && <div className={styles.feedback} role={retry ? "alert" : "status"}>{result}
                  {retry && <Button size="sm" intent="secondary" disabled={frozen} onClick={() => void dispatch(retry)}>남은 대상 다시 시도</Button>}
                </div>}
                <SchoolReportChannels
                  mode={mode} disabled={frozen || !!retry} busy={busy} selectedCount={mode === "alimtalk" ? selected.length : selectedSet.size}
                  onApp={() => void dispatch()} onPreview={review => setAlimtalk({
                    ...review, reviewedToday: data.alimtalk_requested_today_ids && review.ids.filter(id => today.has(id)),
                  })} ids={alimtalkIds}
                  unavailable={period.source ? "모의고사는 학생 앱에서 요청하세요." : requireEvidence && !canTalk
                    ? "원본 필수 요청은 학생 앱에서만 보냅니다." : !canTalk
                    ? "이 학원에서는 승인된 알림톡 양식을 사용할 수 없습니다." : ""}
                  currentPageOnly={currentPageOnly}
                  memoAvailable={!!data.alimtalk_memo_available} message={message} setMessage={setMessageChoice}
                  photoOnly={requireEvidence} memo={message === "photo" ? photoMemo : memo}
                  setMemo={value => {
                    if (message === "photo") {
                      setPhotoMemo(value);
                      if (!requireEvidence) setMessageChoice("photo");
                    } else setMemo(value);
                  }} reviewedCount={reviewed.size}
                />
              </div>
            )}
            {!rows.length ? <EmptyState scope="panel" tone="empty" title="조건에 맞는 학생이 없습니다"
              actions={<Button intent="secondary" onClick={() => { reset(); setSearch(""); setStatus(undefined); setCriteria({}); }}>전체 학생 보기</Button>} /> :
              <SchoolReportRosterTable key={periodKey(period) + ":" + page}
                rows={rows} period={period} requestedToday={today} selectable={selectable} selected={selectedSet}
                showSelection={status !== "submitted"} frozen={frozen} locked={locked}
                onSelection={updateSelection} onOpen={row => onOpenStudent({ id: row.student_id, name: row.name, period })} />}
            {(data.previous || data.next) && <nav className={styles.pages} aria-label="학생 목록 페이지">
              <Button intent="secondary" size="sm" disabled={!data.previous || frozen} onClick={() => setPage(page - 1)}>이전</Button>
              <span>{page}페이지 · {data.count}명</span>
              <Button intent="secondary" size="sm" disabled={!data.next || frozen} onClick={() => setPage(page + 1)}>다음</Button>
            </nav>}
          </>
        )}
      {alimtalk && !period.source && (
        <Suspense fallback={<p role="status">알림톡 미리보기를 여는 중…</p>}>
          <NotificationPreviewModal mode="manual" open label="학교 성적표 제출 요청" trigger="school_report_request" sendTo="student"
            contextSource={{ ...period, student_ids: alimtalk.ids, reviewed_today_ids: alimtalk.reviewedToday, ...(alimtalk.memo
              ? { type: "school_report_memo", teacher_memo: alimtalk.memo, ...(alimtalk.photo ? { photo_link: true } : {}) }
              : { type: "school_report_request" }) }}
            onClose={() => {
              setAlimtalk(null);
              void roster.refetch();
            }}
            onConfirmed={receipt => {
              const accepted = receipt.accepted_count ?? receipt.sent_count + (receipt.pending_count ?? 0);
              setMode("alimtalk");
              setReviewed(previous => new Set([...previous, ...alimtalk.ids]));
              setSelected(alimtalk.remaining);
              setResult(`알림톡 ${accepted}건 접수. 발송 기록에서 처리 상태를 확인하세요.` +
                (accepted !== alimtalk.ids.length ? " 제외·실패·차단된 학생은 다음 묶음에 자동으로 넣지 않습니다." : "") +
                (alimtalk.remaining.length ? " 남은 학생은 다시 미리보고 발송하세요." : ""));
              void qc.invalidateQueries({ queryKey: schoolReportKeys.all });
            }} />
        </Suspense>
      )}
    </div>
  );
}
