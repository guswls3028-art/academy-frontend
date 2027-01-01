 
// PATH: src/app_admin/domains/staff/components/HeaderCenterStaffClock.tsx
// 헤더 중앙: 근무 중인 직원(직급 아바타 + 이름) + 총근무 시간 + 출근(초록)/휴식(노랑)/퇴근(빨강)

import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { endWork, fetchWorkCurrent } from "@/features/staff-clock/api";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { CurrentlyWorkingItem, WorkCurrentStatus } from "@/features/staff-clock/api";
import {
  useCurrentlyWorkingStaff,
  useStaffClock,
  useWorkElapsedLabel,
} from "@/features/staff-clock/useStaffClock";
import { Dropdown } from "antd";
import { Button } from "@/shared/ui/ds";
import { StaffRoleAvatar } from "@/shared/ui/avatars";
import type { StaffRoleType } from "@/shared/ui/avatars";

/** 직급 순서: 높은 순 좌측 배치 (대표 → 강사 → 조교) */
const ROLE_ORDER: Record<string, number> = { owner: 0, OWNER: 0, TEACHER: 1, ASSISTANT: 2 };

function CurrentWorkTime({ current }: { current?: WorkCurrentStatus }) {
  return <>{useWorkElapsedLabel(current?.status === "OFF" ? undefined : current)}</>;
}

/** 드롭다운 내용: 직급 아이콘 + 이름 + 근무시간 (해당 직원의 date/started_at/break 기준 경과 시간) */
type WorkingProps = {
  item: CurrentlyWorkingItem;
  jsw: boolean;
  clockOut?: (item: CurrentlyWorkingItem) => void;
  ending?: boolean;
};
function WorkingStaffDropdownContent({ item, jsw, clockOut, ending }: WorkingProps) {
  const normalized = item.role === "owner" || item.role === "OWNER" ? "owner" : item.role === "TEACHER" ? "TEACHER" : "ASSISTANT";
  const roleForAvatar: StaffRoleType = normalized as StaffRoleType;

  const elapsed = useWorkElapsedLabel(item);
  const timeLabel = item.date && item.started_at ? elapsed : "—";

  return (
    <div className="app-header__workingStaffDropdown">
      <div className="app-header__workingStaffDropdownRow">
        <StaffRoleAvatar role={roleForAvatar} size={20} className="text-[var(--color-primary)] shrink-0" />
        <span className="app-header__workingStaffDropdownName">{item.staff_name}</span>
      </div>
      <div className="app-header__workingStaffDropdownMeta">
        <span className="app-header__workingStaffDropdownLabel">{jsw ? (item.break_started_at ? "휴식 중" : "근무 중") : "근무시간"}</span>
        <span className="app-header__workingStaffDropdownValue">{timeLabel}</span>
      </div>
      {clockOut && <Button type="button" size="sm" disabled={ending}
        onClick={() => clockOut(item)} aria-label={item.staff_name + " 퇴근"}>
        {ending ? "처리 중…" : "퇴근"}
      </Button>}
    </div>
  );
}

/** 직급 아바타 위, 이름 아래 + 온라인 느낌 초록 애니메이션.
 * role은 API(직원관리와 동일한 실제 데이터) 기준: owner=대표(왕관), TEACHER=강사(학사모), ASSISTANT=조교. */
function WorkingAvatar(props: WorkingProps) {
  const { item, jsw } = props;
  const onBreak = jsw && Boolean(item.break_started_at);
  const title = jsw ? item.staff_name + (onBreak ? " 휴식 중" : " 근무 중") : item.staff_name;
  const normalized = item.role === "owner" || item.role === "OWNER" ? "owner" : item.role === "TEACHER" ? "TEACHER" : "ASSISTANT";
  const roleForAvatar: StaffRoleType = normalized as StaffRoleType;
  return (
    <Dropdown
      trigger={["click"]}
      destroyOnHidden
      placement="bottomLeft"
      popupRender={() => (
        <div className="ds-header-dropdown app-header__workingStaffDropdownWrap">
          <WorkingStaffDropdownContent {...props} />
        </div>
      )}
    >
      <button
        type="button"
        className={`app-header__centerClockAvatarCard app-header__centerClockAvatarCard--${onBreak ? "break" : "online"} app-header__centerClockAvatarCard--clickable`}
        title={title}
        aria-label={`${title} 근무 정보 보기`}
      >
        <span className="app-header__centerClockAvatarIcon">
          <StaffRoleAvatar role={roleForAvatar} size={12} className="text-[var(--color-primary)]" />
        </span>
        <span className="app-header__centerClockAvatarName">{item.staff_name}</span>
      </button>
    </Dropdown>
  );
}

export function HeaderCenterStaffClock() {
  const clock = useStaffClock();
  const workingQ = useCurrentlyWorkingStaff();
  const staffMe = clock.staffMeQ.data;
  const { program } = useProgram();
  const jsw = isJeongseongwon(program);
  const owner = jsw && staffMe?.is_owner && !clock.staffMeQ.isError;
  const closeShift = useMutation({
    mutationFn: async (item: CurrentlyWorkingItem) => {
      if (!owner || item.staff_id === staffMe?.staff_id || item.role === "owner" || item.role === "OWNER") {
        throw new Error("직원 근무 정보를 다시 확인해 주세요.");
      }
      const current = await fetchWorkCurrent(item.staff_id);
      // A poll or a second device may have ended the shift and started another.
      if (current.status === "OFF" || !Number.isSafeInteger(current.work_record_id)
        || !item.date || !item.started_at || current.date !== item.date
        || current.started_at !== item.started_at || current.work_type !== item.work_type) {
        throw new Error("근무 기록이 바뀌었어요. 목록에서 다시 확인해 주세요.");
      }
      return endWork(current.work_record_id);
    },
    onSuccess: (_, item) => feedback.success(item.staff_name + " 퇴근 처리를 마쳤습니다."),
    onError: (error: unknown) => feedback.error(extractApiError(error, "퇴근 처리에 실패했습니다. 근무 정보를 다시 확인해 주세요.")),
    onSettled: () => clock.invalidateTotals(),
  });
  const sortedWorkingList = useMemo(() => [...(workingQ.data ?? [])].sort(
    (a, b) => (ROLE_ORDER[a.role ?? ""] ?? 99) - (ROLE_ORDER[b.role ?? ""] ?? 99),
  ), [workingQ.data]);

  const showOwnClock = clock.staffMeQ.isLoading
    || clock.staffMeQ.isError
    || staffMe?.is_owner === false;
  const hasVisibleClockContent = sortedWorkingList.length > 0
    || workingQ.isError
    || showOwnClock;
  if (!hasVisibleClockContent) return null;

  return (
    <div className="app-header__centerClock">
      {workingQ.isError ? (
        <button
          type="button"
          className="app-header__centerClockRetry"
          onClick={() => void workingQ.refetch()}
        >
          근무 현황 오류 · 다시 시도
        </button>
      ) : sortedWorkingList.length > 0 && (
        <>
          <div className="app-header__centerClockAvatars" aria-label="근무 중인 직원">
            {sortedWorkingList.map((s) => (
              <WorkingAvatar key={s.staff_id} item={s} jsw={jsw}
                clockOut={owner && s.role !== "owner" && s.role !== "OWNER" && s.staff_id !== staffMe.staff_id
                  ? item => closeShift.mutate(item) : undefined}
                ending={closeShift.isPending} />
            ))}
          </div>
          <span className="app-header__centerClockDivider" />
        </>
      )}
      {/* 근무 시간 표기 + 본인 출퇴근 컨트롤은 owner 에게 잡음.
          "본인 시급 정산"이 필요 없는 학원장이 매번 노출되는 것을 hide (시각 검수 M-1).
          owner 도 본인 staff record가 있으면 staff/근태 페이지에서 등록 가능. */}
      {showOwnClock && (
        <div className="app-header__centerClockTime">
          <span className="app-header__centerClockLabel">근무 시간</span>
          {clock.staffMeQ.isError ? (
            <button
              type="button"
              className="app-header__centerClockRetry"
              onClick={() => void clock.staffMeQ.refetch()}
            >
              내 근무 정보 오류 · 다시 시도
            </button>
          ) : clock.currentQ.isError ? (
            <button
              type="button"
              className="app-header__centerClockRetry"
              onClick={() => void clock.currentQ.refetch()}
            >
              근무 상태 오류 · 다시 시도
            </button>
          ) : (
            <span className="app-header__centerClockValue" aria-live="polite">
              {clock.staffMeQ.isLoading || clock.currentQ.isLoading
                ? "확인 중..."
                : <CurrentWorkTime current={clock.current} />}
            </span>
          )}
        </div>
      )}
      {clock.canUseClock && !clock.currentQ.isLoading && !clock.currentQ.isError &&
        (clock.isWorking || clock.assignedWorkTypes.length > 0) && (
        <>
          <span className="app-header__centerClockDivider" />
          <div className="app-header__centerClockActions">
            {clock.isWorking ? (
              <>
                {clock.isOnBreak ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={clock.isMutating}
                    onClick={() => void clock.endBreak().catch(() => undefined)}
                    className="app-header__clockBtn app-header__clockBtn--resume"
                  >
                    {clock.isBreakEnding ? "..." : "근무"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={clock.isMutating}
                    onClick={() => void clock.startBreak().catch(() => undefined)}
                    className="app-header__clockBtn app-header__clockBtn--break"
                  >
                    {clock.isBreakStarting ? "..." : "휴식"}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={clock.isMutating}
                  onClick={() => void clock.endWork().catch(() => undefined)}
                  className="app-header__clockBtn app-header__clockBtn--end"
                >
                  {clock.isEnding ? "..." : "퇴근"}
                </Button>
              </>
            ) : (
              clock.assignedWorkTypes.length === 1 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={clock.isMutating}
                  onClick={() => void clock.startWork(clock.assignedWorkTypes[0]).catch(() => undefined)}
                  className="app-header__clockBtn app-header__clockBtn--start"
                  title={clock.assignedWorkTypes[0].name}
                >
                  {clock.isStarting ? "..." : "출근"}
                </Button>
              ) : (
                <Dropdown
                  trigger={["click"]}
                  menu={{
                    items: clock.assignedWorkTypes.map((workType) => ({
                      key: String(workType.id),
                      label: `${workType.name} · ${workType.hourly_wage.toLocaleString()}원`,
                    })),
                    onClick: ({ key }) => {
                      const selected = clock.assignedWorkTypes.find(
                        (workType) => workType.id === Number(key),
                      );
                      if (selected) void clock.startWork(selected).catch(() => undefined);
                    },
                  }}
                >
                  <Button
                    type="button"
                    size="sm"
                    disabled={clock.isMutating}
                    className="app-header__clockBtn app-header__clockBtn--start"
                  >
                    {clock.isStarting ? "..." : "출근 유형 선택"}
                  </Button>
                </Dropdown>
              )
            )}
          </div>
        </>
      )}
    </div>
  );
}
