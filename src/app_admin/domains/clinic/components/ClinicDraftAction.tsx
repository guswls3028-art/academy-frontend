import dayjs from "dayjs";
import { TeacherDraftButton } from "@/shared/ui/teacherDraft/TeacherDraftButton";
import { todayISO } from "./clinicCreatePanel.utils";

type Props = {
  currentDate: string;
  interval?: number;
  selectedCount: number;
  disabled: boolean;
  onApply: (fields: { date: string; range: string; room: string; capacity?: number }) => void;
};

export default function ClinicDraftAction({ currentDate, interval, selectedCount, disabled, onApply }: Props) {
  return (
    <TeacherDraftButton
      task="clinic"
      source={`clinic:new:${currentDate}:${interval ?? "fixed"}`}
      disabled={disabled}
      onApply={({ date, start_time: start, duration_minutes: duration, location, capacity }) => {
        if (!date || dayjs(date).format("YYYY-MM-DD") !== date || date < todayISO()) {
          throw new Error("오늘 이후의 날짜를 입력해 주세요.");
        }
        if (!start || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start) || duration == null ||
            !Number.isInteger(duration) || duration < 5 || duration > 480 || !location?.trim()) {
          throw new Error("시작 시간과 운영 시간, 장소를 모두 확인해 주세요.");
        }
        if (interval && duration % interval !== 0) {
          throw new Error(`선택한 예약 간격에 맞게 운영 시간을 ${interval}분 단위로 적어 주세요.`);
        }
        const minCapacity = Math.max(1, selectedCount);
        if (capacity != null && (!Number.isInteger(capacity) || capacity < minCapacity || capacity > 999)) {
          throw new Error(`정원은 ${minCapacity}명 이상 999명 이하로 입력해 주세요.`);
        }
        const end = dayjs.utc(`${date}T${start}`).add(duration, "minute").format("HH:mm");
        onApply({ date, range: `${start} ~ ${end}`, room: location.trim(), capacity: capacity ?? undefined });
      }}
    />
  );
}
