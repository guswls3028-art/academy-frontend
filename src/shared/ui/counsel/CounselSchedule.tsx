import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { counselScope, type Change, type CounselSlot, type Draft } from "@/shared/api/counselSlots";
import { extractApiError } from "@/shared/utils/extractApiError";

import styles from "./CounselSchedule.module.css";

const days = 14;
const dayMs = 86_400_000;
const label = { book: "예약 확정", move: "예약 변경", close: "시간 닫기", cancel: "예약 취소", create: "시간 열기" };
const success = {
  book: "예약이 확정되었습니다.", move: "상담 시간을 변경했습니다.", close: "예약을 마감했습니다.",
  cancel: "예약을 취소했습니다.", create: "상담 시간을 열었습니다.",
};

function kstDate(ms: number) {
  return new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
}

function shift(date: string, count: number) {
  return kstDate(Date.parse(date + "T00:00:00+09:00") + count * dayMs);
}

const dateText = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Seoul",
});
const timeText = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Seoul",
});

function description(slot: CounselSlot) {
  const first = new Date(slot.starts_at);
  const end = new Date(slot.ends_at);
  const time = timeText.format(first) + "–" +
    (kstDate(+first) !== kstDate(+end) ? "다음 날 " : "") + timeText.format(end);
  return [dateText.format(first), time, slot.teacher_name, slot.location].filter(Boolean).join(" · ");
}

type Props = { staff: boolean; studentId?: number; onClose: () => void };

export default function CounselSchedule({ staff, studentId, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const locked = useRef(false);
  const scope = useMemo(() => counselScope(staff, studentId), [staff, studentId]);
  const [now, setNow] = useState(Date.now);
  const today = kstDate(now);
  const [from, setFrom] = useState(today);
  const through = shift(from, days - 1);
  const [move, setMove] = useState<CounselSlot>();
  const [confirm, setConfirm] = useState<Change>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [openForm, setOpenForm] = useState(false);
  const [teacher, setTeacher] = useState("");
  const [when, setWhen] = useState(today);
  const [start, setStart] = useState("16:00");
  const [end, setEnd] = useState("16:30");
  const [location, setLocation] = useState("");
  const queryKey = [...scope.key, from, through];
  const list = useQuery({
    queryKey, queryFn: ({ signal }) => scope.load(from, through, signal),
    enabled: scope.current(), gcTime: 0, retry: false, refetchInterval: busy ? false : 30_000,
  });

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => { window.clearInterval(timer); node.close(); };
  }, []);

  useEffect(() => {
    if (error || confirm || message || move) {
      status.current?.scrollIntoView({ block: "nearest" });
      status.current?.focus({ preventScroll: true });
    }
  }, [error, confirm, message, move]);

  const rows = list.data?.items ?? [];
  const teachers = list.data?.teachers ?? [];
  const activeTeacher = teacher || (teachers.length === 1 ? String(teachers[0].id) : "");
  const clear = () => { setMessage(""); setError(""); setConfirm(undefined); };
  const range = (date: string) => {
    if (!date || locked.current || !Number.isFinite(Date.parse(date))) return;
    setFrom(date);
    clear();
  };
  const choose = (item: Change) => { clear(); setConfirm(item); };
  const create = (event: FormEvent) => {
    event.preventDefault();
    clear();
    const draft: Draft = {
      teacher_id: Number(activeTeacher),
      starts_at: when + "T" + start + ":00+09:00",
      ends_at: when + "T" + end + ":00+09:00",
      location: location.trim(),
    };
    const minutes = (Date.parse(draft.ends_at) - Date.parse(draft.starts_at)) / 60_000;
    if (!teachers.some((row) => row.id === draft.teacher_id)) return setError("담당자를 다시 골라 주세요.");
    if (!(Date.parse(draft.starts_at) > Date.now())) return setError("현재 시각 이후로 정해 주세요.");
    if (!(minutes > 0 && minutes <= 240)) return setError("시작보다 늦은 종료 시각을 선택해 주세요. 최대 4시간입니다.");
    choose({ action: "create", draft });
  };

  const save = async () => {
    const pending = confirm;
    if (locked.current || !pending || !scope.current()) return;
    locked.current = true;
    setBusy(true);
    clear();
    try {
      const result = await scope.change(pending);
      setMove(undefined);
      setOpenForm(false);
      const date = kstDate(Date.parse(result.starts_at));
      if (date < from || date > through) setFrom(date);
      else await list.refetch();
      setMessage(success[pending.action] + " " + description(result));
    } catch (reason) {
      setMove(undefined);
      setError(extractApiError(reason, "저장 결과를 확인할 수 없습니다.") + " 최신 시간표를 확인한 뒤 다시 시도해 주세요.");
      if (scope.current()) await list.refetch();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const blocked = busy || !!confirm;
  const available = rows.filter((slot) => slot.status === "open" && Date.parse(slot.starts_at) > now);

  return (
    <dialog className={styles.dialog} ref={dialog} aria-label="상담 시간표"
      onCancel={(event) => { event.preventDefault(); if (!locked.current) onClose(); }}>
      <header>
        <div><h2>상담 시간표</h2><p>한국 시간 · 한 시간대에 한 명씩 예약합니다. 별도 알림은 발송하지 않습니다.</p></div>
        <button type="button" onClick={onClose} disabled={busy}>닫기</button>
      </header>
      {!scope.current() ? <p role="alert">계정이 변경되었습니다. 시간표를 다시 열어 주세요.</p> :
      <div className={styles.content}>
        <div tabIndex={-1} ref={status} className={styles.notice}>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">저장 중…</p>}
          {message && <p role="status">{message}</p>}
          {move && !confirm && (
            <div className={styles.review}>
              <p>{description(move)}을 옮길 빈 시간을 선택하세요. 변경이 확정될 때까지 기존 예약을 유지합니다.</p>
              <button type="button" onClick={() => setMove(undefined)}>변경 그만두기</button>
            </div>
          )}
          {confirm && (
            <section className={styles.review} aria-label="상담 일정 확인">
              <h3>{label[confirm.action]}</h3>
              {confirm.action === "create" ? (
                <p>{teachers.find((row) => row.id === confirm.draft.teacher_id)?.name} · {when} {start}–{end} {location}</p>
              ) : <>
                <p>{description(confirm.slot)} {confirm.slot.booking?.student_name}</p>
                {confirm.action === "move" && <p>변경 후 {description(confirm.target)}</p>}
                {confirm.action === "cancel" && <p>취소하면 이 시간은 다른 학생이 예약할 수 있습니다.</p>}
                {confirm.action === "close" && <p>학생 시간표에서 사라집니다. 다시 접수하려면 새 시간을 열어 주세요.</p>}
              </>}
              <button type="button" onClick={clear}>돌아가기</button>
              <button type="button" className={styles.primary} onClick={() => void save()} disabled={busy || list.isError}>
                {label[confirm.action]} 확인
              </button>
            </section>
          )}
        </div>
        <fieldset disabled={blocked}>
          <div className={styles.toolbar}>
            <button type="button" aria-label="이전 2주" onClick={() => range(shift(from, -days))}>이전</button>
            <input type="date" aria-label="조회 시작일" value={from} onChange={(event) => range(event.target.value)} />
            <button type="button" aria-label="다음 2주" onClick={() => range(shift(from, days))}>다음</button>
            <button type="button" onClick={() => range(today)}>오늘</button>
            <button type="button" onClick={() => void list.refetch()} disabled={list.isFetching}>새로고침</button>
            {staff && teachers.length > 0 && !move && (
              <button type="button" className={styles.primary} aria-expanded={openForm}
                onClick={() => { setOpenForm(!openForm); clear(); if (!openForm) setWhen(from < today ? today : from); }}>
                {openForm ? "입력 접기" : "상담 시간 열기"}
              </button>
            )}
          </div>
          {staff && openForm && !move && (
            <form onSubmit={create} className={styles.form}>
              <label>담당자<select value={activeTeacher} required onChange={(e) => setTeacher(e.target.value)}>
                <option value="" disabled>담당자 선택</option>
                {teachers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label>상담 날짜<input type="date" required min={today} value={when} onChange={(e) => setWhen(e.target.value)} /></label>
              <label>시작 시각<input type="time" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
              <label>종료 시각<input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} /></label>
              <label>장소 (선택)<input type="text" value={location} maxLength={120} onChange={(e) => setLocation(e.target.value)} /></label>
              <button type="submit" className={styles.primary}>일정 검토</button>
              <p>예약 가능한 모든 학생에게 장소가 보입니다. 개인정보는 적지 마세요. 담당자의 다른 상담과 겹칠 수 없습니다.</p>
            </form>
          )}
          <p>{from} ~ {through}{list.isSuccess && " · 예약 가능 " + available.length + "건"}</p>
          {staff && list.isSuccess && !teachers.length && <p role="status">시간을 열 수 있는 담당자가 없습니다. 교직원 활성 상태를 확인해 주세요.</p>}
          {list.isPending ? <p role="status">시간표를 불러오고 있습니다.</p> :
            list.isError ? <p role="alert">시간표를 불러오지 못했습니다. 새로고침해 주세요.</p> :
            !rows.length ? <p>이 기간에는 상담 일정이 없습니다. 다른 날짜를 선택해 보세요.</p> :
            <ol className={styles.rows}>
              {rows.map((slot) => {
                const ended = Date.parse(slot.starts_at) <= now;
                const booked = slot.status === "booked";
                const open = slot.status === "open" && !ended;
                return (
                  <li key={slot.id} data-booked={booked}>
                    <div>
                      <strong>{description(slot)}</strong>
                      <p>{booked ? "예약 확정 · " + (slot.booking?.student_name ?? "") :
                        slot.status === "closed" ? "접수 마감" : open ? "예약 가능" : "시작 시각 지남"}</p>
                    </div>
                    <div>
                      {open && !move && <button type="button" className={staff ? undefined : styles.primary}
                        onClick={() => choose({ action: staff ? "close" : "book", slot })}>{staff ? "시간 닫기" : "예약하기"}</button>}
                      {open && move && <button type="button" className={styles.primary}
                        onClick={() => choose({ action: "move", slot: move, target: slot })}>이 시간으로 변경</button>}
                      {booked && !ended && !move && <>
                        <button type="button" onClick={() => { clear(); setOpenForm(false); setMove(slot); }}>시간 변경</button>
                        <button type="button" onClick={() => choose({ action: "cancel", slot })}>예약 취소</button>
                      </>}
                    </div>
                  </li>
                );
              })}
            </ol>}
        </fieldset>
      </div>}
    </dialog>
  );
}
