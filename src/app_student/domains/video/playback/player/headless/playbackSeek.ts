import type { Policy } from "./controllerTypes";

export function seekRestriction(policy: Policy, target: number, watched: number) {
  const mode = policy.seek?.mode;
  if (!policy.allow_seek || mode === "blocked") {
    return { mode: "blocked", limit: watched, message: "탐색이 제한된 영상입니다." };
  }
  const grace = Math.max(0, Number(policy.seek?.grace_seconds ?? 3));
  if ((mode === "bounded_forward" || mode === "budgeted_forward") && target > watched + grace + 0.001) {
    return {
      mode, grace, limit: watched + grace,
      message: mode === "budgeted_forward"
        ? "앞으로는 10초 건너뛰기 버튼으로 이동해 주세요."
        : "아직 시청하지 않은 구간으로 이동할 수 없습니다.",
    };
  }
  return null;
}
