import { useState } from "react";
import { isAxiosError } from "axios";
import { AdminModal, ModalHeader, ModalBody, ModalFooter } from "@/shared/ui/modal";
import { Button } from "@/shared/ui/ds";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { feedback } from "@/shared/ui/feedback/feedback";
import { confirmSchedule, previewSchedule, type CommandRow, type SchedulePreview } from "../../api/scheduleCommands.api";
import styles from "./ScheduleCommands.module.css";

type Props = { selectedDate: string; onApplied: (date: string) => void };
const names = { create: "생성", move: "이동", delete: "삭제", inspect: "조회" };
const participantLabels: Record<string, string> = {
  booked: "예약", pending: "신청 대기", attended: "참석", no_show: "불참", cancelled: "취소", rejected: "거절",
};

export function ScheduleCommands(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button intent="secondary" size="md" aria-haspopup="dialog" onClick={() => setOpen(true)}>문장으로 일정 관리 Beta</Button>
    {open && <Review {...props} onClose={() => setOpen(false)} />}
  </>;
}

function hours(value: NonNullable<CommandRow["before"]>) {
  const overnight = value.start.slice(0, 10) !== value.end.slice(0, 10);
  return `${value.start.slice(11, 16)}–${overnight ? "다음 날 " : ""}${value.end.slice(11, 16)}`;
}

function ScheduleRow({ row, operation }: { row: CommandRow; operation: SchedulePreview["operation"] }) {
  return (
    <li className={styles.row} data-blocked={row.blocked.length > 0}>
      <div className={styles.when}>
        <strong>{row.date}</strong>
        <span>{row.location}{row.title && ` · ${row.title}`}</span>
        <small>정원 {row.capacity}명 · {row.booking_mode === "time_range" ? "시간 범위" : "고정 시간대"}</small>
      </div>
      <div className={styles.time}>
        {row.before && <span>{operation === "inspect" ? "현재" : "변경 전"} {hours(row.before)}</span>}
        {row.after && <strong>{operation === "create" ? "신규" : "변경 후"} {hours(row.after)}</strong>}
        {operation === "delete" && <strong className={styles.warning}>회차 삭제</strong>}
      </div>
      <div className={styles.people}>
        <span>예약 알림 담당 · {row.notification_teacher || "미지정"}</span>
        {row.participants.length > 0 ? (
          <details open={operation === "inspect"}>
            <summary>참가·신청 이력 {row.participants.length}명</summary>
            {row.participants.map((person, index) => (
              <div key={index}>{person.name} · {participantLabels[person.status] ?? "상태 확인 필요"}</div>
            ))}
          </details>
        ) : <small>표시할 참가자 없음</small>}
      </div>
      {row.blocked.map((reason) => <div key={reason} className={styles.reason}>{reason}</div>)}
    </li>
  );
}

function Review({ selectedDate, onApplied, onClose }: Props & { onClose: () => void }) {
  const [command, setCommand] = useState("");
  const [plan, setPlan] = useState<SchedulePreview | null>(null);
  const [checked, setChecked] = useState(false);
  const [status, setStatus] = useState<"idle" | "preview" | "saving" | "uncertain">("idle");
  const [error, setError] = useState("");
  const examples = [
    ["생성", "다음 주 화요일, 목요일 16:00 60분 301호 정원 8명 생성"],
    ["이동", "다음 주 화요일 전체를 1시간 뒤로"],
    ["조회", `${selectedDate} 담당자와 참가자 조회`],
    ["삭제", `${selectedDate} 301호 삭제`],
  ];
  const busy = status === "preview" || status === "saving";
  const retry = status === "uncertain";
  const clear = (value: string) => {
    setCommand(value);
    setChecked(false);
    setPlan(null);
    setError("");
  };

  const preview = async () => {
    if (busy || retry || !command.trim()) return;
    clear(command);
    setStatus("preview");
    try {
      setPlan(await previewSchedule(command));
    } catch (e) {
      setError(isAxiosError(e) && e.response && e.response.status < 500
        ? getApiErrorMessage(e, "문장을 확인해 주세요.")
        : "미리보기를 불러오지 못했습니다. 입력한 내용을 유지했으니 다시 시도해 주세요.");
    } finally {
      setStatus("idle");
    }
  };

  const confirm = async () => {
    if (busy || !checked || !plan?.proof || plan.operation === "inspect") return;
    setStatus("saving");
    setError("");
    try {
      const result = await confirmSchedule(command, plan);
      feedback.success(`${result.count}회차 ${names[result.operation]}${result.replayed ? " 결과를 확인했습니다." : " 완료"}`);
      onApplied(result.first_date);
      onClose();
    } catch (e) {
      if (isAxiosError(e) && e.response && [400, 401, 403, 404, 409].includes(e.response.status)) {
        setStatus("idle");
        setPlan(null);
        setChecked(false);
        setError(getApiErrorMessage(e, "일정이 변경되었습니다. 다시 미리보기해 주세요."));
      } else {
        setStatus("uncertain");
        setError("처리 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하거나 창을 닫고 일정을 새로 조회해 주세요.");
      }
    }
  };

  return (
    <AdminModal open onClose={() => { if (status !== "saving") onClose(); }} size="wide" type="action">
      <ModalHeader title="문장으로 일정 관리 Beta" description="한국 시간 기준으로 한 번에 20회차까지 확인합니다. 외부 AI로 보내지 않습니다." />
      <ModalBody>
        <div className={`modal-scroll-body ${styles.body}`}>
          <div className={styles.examples} aria-label="문장 예시">
            {examples.map(([label, text]) => (
              <Button key={label} size="sm" intent="secondary" disabled={busy || retry}
                onClick={() => clear(text)}>{label} 예시</Button>
            ))}
          </div>
          <label className={styles.input}>
            일정 문장
            <input className="ds-input" value={command} onChange={(e) => clear(e.target.value)}
              disabled={busy || retry} maxLength={400} placeholder="다음 주 화요일 전체를 1시간 뒤로"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void preview(); }} />
          </label>
          <p className={styles.help}>
            예시 형식만 지원합니다. 이동·삭제는 강의실 또는 전체를 지정하세요. 날짜는 쉼표로 구분하고 강의실은 공백 없이 입력하세요. 학생 이름과 연락처는 입력하지 마세요.
          </p>
          <div className={styles.actions}>
            <Button intent="secondary" disabled={!command.trim() || busy || retry} onClick={preview}>
              {status === "preview" ? "확인 중…" : "일정 미리보기"}
            </Button>
            {!plan && !error && <span>확정 전에는 일정이 바뀌지 않습니다.</span>}
          </div>
          {error && <div role="alert" className={styles.warning}>{error}</div>}
          {plan && (
            <section className={styles.results} aria-label="일정 검토 결과">
              <strong role="status">{names[plan.operation]} 대상 {plan.rows.length}회차</strong>
              {!plan.rows.length ? <p>해당 회차가 없습니다. 날짜와 강의실을 확인해 주세요.</p> : <>
                {plan.operation === "create" && <p>모든 학년·강의를 대상으로 만듭니다. 대상 지정은 기존 클리닉 만들기를 사용하세요.</p>}
                {plan.operation === "move" && <p>시작과 종료 시각만 이동하며 별도 접수 시작·마감 시각은 유지합니다.</p>}
                <ol className={styles.rows}>
                  {plan.rows.map((row, index) => <ScheduleRow row={row} operation={plan.operation} key={index} />)}
                </ol>
                {plan.operation !== "inspect" && !plan.proof && (
                  <p className={styles.warning}>전체 변경을 중단했습니다. 범위를 좁히거나 기존 일정에서 해당 회차를 개별 확인해 주세요.</p>
                )}
                {plan.proof && (
                  <label className={styles.check}>
                    <input type="checkbox" checked={checked} disabled={busy || retry}
                      onChange={(e) => setChecked(e.target.checked)} />
                    <span>
                      {plan.operation === "delete" ? "삭제하면 복구할 수 없습니다. " : ""}
                      {plan.rows.length}회차의 날짜와 {names[plan.operation]} 내용을 확인했습니다.
                      <small>{Math.floor(plan.valid_seconds / 60)}분 이내에 확정해 주세요.</small>
                    </span>
                  </label>
                )}
              </>}
            </section>
          )}
        </div>
      </ModalBody>
      <ModalFooter right={<>
        <Button intent="secondary" disabled={status === "saving"} onClick={onClose}>닫기</Button>
        {plan?.proof && (
          <Button intent={plan.operation === "delete" ? "danger" : "primary"} disabled={!checked || busy} onClick={confirm}>
            {status === "saving" ? "저장 중…" : retry ? "같은 요청 다시 확인" : `${plan.rows.length}회차 ${names[plan.operation]} 확정`}
          </Button>
        )}
      </>} />
    </AdminModal>
  );
}
