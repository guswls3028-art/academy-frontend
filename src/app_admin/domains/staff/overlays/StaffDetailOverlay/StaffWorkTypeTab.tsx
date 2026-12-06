// PATH: src/app_admin/domains/staff/overlays/StaffDetailOverlay/StaffWorkTypeTab.tsx
// 시급태그 — 학생 태그 디자인 카피 (뱃지 + 추가/제거)
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { feedback } from "@/shared/ui/feedback/feedback";
import {
  fetchStaffWorkTypes,
  fetchWorkTypes,
  createStaffWorkType,
  deleteStaffWorkType,
} from "../../api/staffWorkType.api";
import type { StaffWorkType } from "../../api/staffWorkType.api";

import { isLightColor, contrastTextColor } from "@/shared/ui/domain/constants";
import { staffQueryKeys } from "../../queryKeys";
import styles from "./StaffWorkTypeTab.module.css";
import { useConfirm } from "@/shared/ui/confirm";

function WageBadge({
  st,
  onRemove,
  isRemoving,
}: {
  st: StaffWorkType;
  onRemove: () => void;
  isRemoving: boolean;
}) {
  const wt = st.work_type;
  const color = wt?.color || "#6b7280";
  const name = wt?.name || "—";
  const wage =
    st.effective_hourly_wage ?? wt?.base_hourly_wage ?? null;
  const label =
    wage != null ? `${name} ${wage.toLocaleString()}원/시간` : name;
  const badgeStyle = {
    "--wage-tag-bg": color,
    "--wage-tag-fg": contrastTextColor(color),
    "--wage-tag-shadow": isLightColor(color) ? "none" : "0 0 1px rgba(0,0,0,0.2)",
  } as CSSProperties;

  return (
    <span
      className={`inline-flex items-center gap-1 group cursor-default ${styles.wageBadge}`}
      style={badgeStyle}
      title={wage != null ? `${wage.toLocaleString()}원/시` : name}
    >
      {label}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        disabled={isRemoving}
        aria-label={`${name} 근무유형 제거`}
        className={styles.removeButton}
        data-removing={isRemoving ? "true" : "false"}
      >
        ×
      </button>
    </span>
  );
}

export default function StaffWorkTypeTab({ staffId }: { staffId: number }) {
  const qc = useQueryClient();
  const confirm = useConfirm();

  const staffTypesQ = useQuery({
    queryKey: staffQueryKeys.staffWorkTypes(staffId),
    queryFn: () => fetchStaffWorkTypes(staffId),
  });

  const workTypesQ = useQuery({
    queryKey: staffQueryKeys.workTypeList("active"),
    queryFn: () => fetchWorkTypes({ is_active: true }),
  });

  const createM = useMutation({
    mutationFn: (payload: { work_type_id: number }) =>
      createStaffWorkType(staffId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffWorkTypes(staffId) });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffDetail(staffId) });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffs });
      qc.invalidateQueries({ queryKey: staffQueryKeys.payrollOverviews });
      qc.invalidateQueries({ queryKey: staffQueryKeys.me });
    },
    onError: () => feedback.error("근무유형 추가에 실패했습니다."),
  });

  const deleteM = useMutation({
    mutationFn: deleteStaffWorkType,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffWorkTypes(staffId) });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffDetail(staffId) });
      qc.invalidateQueries({ queryKey: staffQueryKeys.staffs });
      qc.invalidateQueries({ queryKey: staffQueryKeys.payrollOverviews });
      qc.invalidateQueries({ queryKey: staffQueryKeys.me });
    },
    onError: () => feedback.error("근무유형 제거에 실패했습니다."),
  });

  const staffTypes = staffTypesQ.data ?? [];
  const workTypes = workTypesQ.data ?? [];
  const availableToAdd = workTypes.filter(
    (wt) => !staffTypes.some((st) => st.work_type.id === wt.id)
  );

  if (staffTypesQ.isLoading || workTypesQ.isLoading) {
    return <div className="text-sm text-[var(--color-text-muted)]">근무유형을 불러오는 중…</div>;
  }
  if (staffTypesQ.isError || workTypesQ.isError) {
    return (
      <div role="alert" className="rounded-xl border border-[var(--color-error)] px-4 py-3 text-sm text-[var(--color-error)]">
        <div className="font-semibold">근무유형을 불러오지 못해 변경을 잠갔습니다.</div>
        <button type="button" className="mt-2 underline" onClick={() => { void staffTypesQ.refetch(); void workTypesQ.refetch(); }}>다시 시도</button>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-[640px]">
      <div className={styles.sectionLabel}>
        시급 · 근무유형
      </div>

      {staffTypes.length === 0 && (
        <div className="rounded-xl border border-[var(--border-divider)] bg-[var(--bg-surface-soft)] px-4 py-3 text-sm">
          <div className="font-semibold">근무유형이 없습니다.</div>
          <div className="text-xs text-[var(--color-text-muted)] mt-1">
            * 근무기록을 입력하려면 최소 1개의 근무유형이 필요합니다.
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {staffTypes.map((st) => (
          <WageBadge
            key={st.id}
            st={st}
            onRemove={() => {
              void (async () => {
                const ok = await confirm({
                  title: "근무유형 제거",
                  message: `"${st.work_type.name}" 근무유형을 제거하시겠습니까?`,
                  confirmText: "제거",
                  danger: true,
                });
                if (ok) deleteM.mutate(st.id);
              })();
            }}
            isRemoving={deleteM.isPending}
          />
        ))}
      </div>

      <div className="pt-4 border-t border-[var(--border-divider)]">
        <div className="text-xs text-[var(--color-text-muted)] mb-2">
          근무유형 추가
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {availableToAdd.length > 0 ? (
            <select
              className={`ds-input ${styles.workTypeSelect}`}
              value=""
              onChange={(e) => {
                const id = Number(e.target.value);
                if (!id) return;
                createM.mutate({ work_type_id: id });
                e.target.value = "";
              }}
              disabled={createM.isPending}
            >
              <option value="">기존 유형 선택…</option>
              {availableToAdd.map((wt) => (
                <option key={wt.id} value={wt.id}>
                  {wt.name} ({wt.base_hourly_wage != null ? `${wt.base_hourly_wage.toLocaleString()}원/시` : "시급 미설정"})
                </option>
              ))}
            </select>
          ) : (
            <span className="text-sm text-[var(--color-text-muted)]">
              추가할 근무유형이 없습니다.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
