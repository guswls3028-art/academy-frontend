// PATH: src/app_teacher/domains/comms/pages/MessagingSettingsPage.tsx
// 메시지 설정 — 검증된 우리 학원 채널 + 공용 fallback. 키/PFID 편집은 노출하지 않는다.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { EmptyState , ICON } from "@/shared/ui/ds";
import { ChevronLeft, Check, AlertCircle, Send, MessageCircle, Lock, Pencil, Eye } from "@teacher/shared/ui/Icons";
import { Card } from "@teacher/shared/ui/Card";
import { Badge } from "@teacher/shared/ui/Badge";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import {
  fetchMessagingInfo,
  fetchAutoSendConfigs, updateAutoSendConfig,
  AUTO_SEND_TRIGGER_LABELS,
  type AutoSendConfig,
} from "../api";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import { InlineHelp } from "@/shared/ui/guide";
import { teacherCommsQueryKeys } from "../queryKeys";
import { messageAutoSendQueryKey } from "@/shared/notifications/messageTemplateQueryKey";
import styles from "./MessagingSettingsPage.module.css";
import AutoSendPreviewSheet from "./AutoSendPreviewSheet";

function templateNameFromConfig(config: AutoSendConfig): string | undefined {
  if (config.template_name) return config.template_name;
  return typeof config.template === "object" && config.template ? config.template.name : undefined;
}

function timingForTrigger(trigger: string) {
  return trigger.includes("days_before") ? { unit: 1440, label: "일" }
    : trigger.includes("hours_before") ? { unit: 60, label: "시간" }
    : { unit: 1, label: "분" };
}

export default function MessagingSettingsPage() {
  const navigate = useNavigate();

  const { data: info, isLoading, isError, refetch } = useQuery({
    queryKey: teacherCommsQueryKeys.messagingInfo,
    queryFn: fetchMessagingInfo,
  });

  const { data: autoConfigs, isError: autoConfigsError, isFetching: loadingConfigs, refetch: reloadConfigs } = useQuery({
    queryKey: teacherCommsQueryKeys.autoSendConfigs,
    queryFn: fetchAutoSendConfigs,
    retry: false,
  });

  const messagingDisabled = Boolean(info?.messaging_disabled);
  const alimtalkAvailable = !messagingDisabled && Boolean(info?.alimtalk_available);
  const customChannelActive = info?.custom_channel_status === "active";
  const customChannelPending = info?.custom_channel_status === "pending_templates";
  const customChannelSuspended = info?.custom_channel_status === "suspended";
  const channelNeedsAttention = customChannelPending || customChannelSuspended;
  let channelLabel = "공용 채널";
  let channelSummary = alimtalkAvailable
    ? "공용 카카오 채널로 알림톡을 보낼 수 있습니다."
    : "공용 카카오 채널의 발송 상태를 확인해 주세요.";
  let channelBadge = alimtalkAvailable ? "연결됨" : "확인 필요";
  let channelStatusLabel: string | undefined;
  let noticeTitle = "알림톡 상태를 확인해 주세요.";
  let noticeMessage = "대표·관리자가 알림톡 발송 상태를 확인해 주세요.";
  if (customChannelPending) {
    channelLabel = "채널 준비 중";
    channelSummary = `${info?.custom_channel_reference || "우리 학원 채널"} · ${info?.custom_channel_approved_templates ?? 0}/${info?.custom_channel_required_templates ?? 0} 승인`;
    channelBadge = "준비 중";
    channelStatusLabel = "준비 중";
    noticeTitle = "우리 학원 채널 양식을 준비 중입니다.";
    noticeMessage = alimtalkAvailable
      ? "준비가 끝나기 전에는 공용 카카오 채널로 보낼 수 있습니다."
      : "현재 공용 카카오 채널로도 발송할 수 없습니다.";
  }
  if (customChannelSuspended) {
    channelLabel = "채널 사용 중지";
    channelSummary = `${info?.custom_channel_reference || "우리 학원 채널"} · 전용 발송 중지`;
    channelBadge = "점검 필요";
    channelStatusLabel = "점검";
    noticeTitle = "우리 학원 채널 발송을 확인해 주세요.";
    noticeMessage = "승인 양식 상태가 달라 전용 채널 발송을 안전하게 막았습니다.";
  }
  if (customChannelActive) {
    channelLabel = "우리 학원 채널";
    channelSummary = `${info?.custom_channel_reference || "우리 학원 채널"} · ${alimtalkAvailable ? "전용 발송" : "발송 상태 확인 필요"}`;
  }
  if (messagingDisabled) {
    channelLabel = "운영 중지";
    channelSummary = "현재 알림톡을 보낼 수 없습니다.";
    channelBadge = "운영 중지";
    channelStatusLabel = "중지";
    noticeTitle = "알림톡 발송이 중지되어 있습니다.";
    noticeMessage = info?.messaging_disabled_reason || "운영 중지 상태입니다.";
  }
  const readyAutoCount = (autoConfigs ?? []).filter((config) => config.effective_template_is_approved).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 py-0.5">
        <button type="button" onClick={() => navigate(-1)} aria-label="뒤로가기" className={`${styles.backButton} flex p-1 cursor-pointer`}>
          <ChevronLeft size={ICON.lg} />
        </button>
        <h1 className={`${styles.pageTitle} text-[17px] font-bold`}>메시지 설정</h1>
      </div>

      {isLoading && <EmptyState scope="panel" tone="loading" title="불러오는 중…" />}

      {isError && (
        <EmptyState
          scope="panel"
          tone="error"
          title="메시지 설정을 불러오지 못했습니다"
          description="연결 상태를 확인한 뒤 다시 시도해 주세요."
          actions={<button type="button" className={styles.secondaryButton} onClick={() => void refetch()}>다시 시도</button>}
        />
      )}

      {!isLoading && !isError && info && (
        <>
          {(!alimtalkAvailable || customChannelPending || customChannelSuspended) && (
            <div className={styles.setupNotice}>
              <AlertCircle size={ICON.sm} className={styles.warnIcon} />
              <div className={`${styles.setupNoticeText} text-[12px]`}>
                <strong className={styles.setupNoticeTitle}>{noticeTitle}</strong>
                <span className={styles.setupNoticeTail}>{noticeMessage}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <KpiStatCard icon={<MessageCircle size={ICON.xs} />} label="보내는 채널" value={channelLabel} status={channelNeedsAttention ? "warn" : alimtalkAvailable ? "ok" : "warn"} statusLabel={channelStatusLabel} tone="sender" />
            <KpiStatCard icon={<Send size={ICON.xs} />} label="발송 상태" value={messagingDisabled ? "운영 중지" : alimtalkAvailable ? "사용 가능" : "확인 필요"} status={alimtalkAvailable ? "ok" : "warn"} statusLabel={messagingDisabled ? "중지" : undefined} tone="kakao" />
          </div>

          <Card>
            <SectionHeader icon={<Lock size={ICON.sm} />} title="안전하게 보내기" desc="받는 사람과 내용을 확인한 뒤 카카오 알림톡으로 보냅니다." badge="알림톡" />
            <p className={`${styles.mutedText} text-[12px] leading-5`}>
              발송 전에 받는 사람에게 보일 내용을 확인할 수 있습니다. 보낼 수 있는 양식이 준비되지 않았다면 발송되지 않습니다.
            </p>
          </Card>

          <Card>
            <SectionHeader icon={<MessageCircle size={ICON.sm} />} title="알림톡 채널" desc="현재 적용되는 채널과 발송 준비 상태를 확인합니다." badge={channelBadge} />
            <div className="flex items-center justify-between gap-2">
              <span className={`${styles.mutedText} text-[12px]`}>{channelSummary}</span>
              <StatusChip ok={alimtalkAvailable && !channelNeedsAttention} label={channelBadge === "연결됨" ? "발송 가능" : channelBadge} />
            </div>
            <button type="button" onClick={() => navigate("/workspace/mobile/message-templates")}
              className={`${styles.secondaryButton} w-full text-xs font-semibold cursor-pointer mt-3`}>
              알림톡 문구 관리
            </button>
          </Card>

          {loadingConfigs && !autoConfigs && <EmptyState scope="panel" tone="loading" title="자동 발송 설정을 불러오는 중…" />}
          {autoConfigs && autoConfigs.length > 0 && (
            <Card>
              <SectionHeader icon={<Send size={ICON.sm} />} title="자동 발송" desc="승인 양식이 준비된 알림만 켤 수 있습니다." badge={`${readyAutoCount}/${autoConfigs.length} 준비`} />
              {!info?.can_manage_messaging && <p className={`${styles.mutedText} text-[12px]`}>
                자동발송 여부와 발송 시점은 대표 또는 관리자만 변경할 수 있습니다. 연결된 문구와 발송 형태는 확인할 수 있습니다.
              </p>}
              <div className="flex flex-col gap-1.5">
                {autoConfigs.map((cfg) => (
                  <AutoSendRow key={cfg.trigger} config={cfg} operationalDisabled={messagingDisabled} canManage={!autoConfigsError && Boolean(info?.can_manage_messaging)} />
                ))}
              </div>
            </Card>
          )}
          {autoConfigsError && (
            <EmptyState scope="panel" tone="error" title="자동 발송 설정을 불러오지 못했습니다"
              actions={<button type="button" className={styles.secondaryButton} disabled={loadingConfigs}
                onClick={() => void reloadConfigs()}>자동 발송 설정 다시 불러오기</button>} />
          )}
        </>
      )}
    </div>
  );
}

/* ─── Sub-components ─── */

function KpiStatCard({ icon, label, value, status, statusLabel, tone }: {
  icon: React.ReactNode; label: string; value: string; status: "ok" | "warn" | "none"; statusLabel?: string; tone: "provider" | "sender" | "kakao" | "sms";
}) {
  const toneClass = {
    provider: styles.kpiProvider,
    sender: styles.kpiSender,
    kakao: styles.kpiKakao,
    sms: styles.kpiSms,
  }[tone];
  const statusClass = {
    ok: styles.kpiStatusOk,
    warn: styles.kpiStatusWarn,
    none: styles.kpiStatusNone,
  }[status];

  return (
    <div className={styles.kpiCard}>
      <div className="flex items-center gap-1.5">
        <div className={`${styles.kpiIcon} ${toneClass}`}>{icon}</div>
        <span className={`${styles.kpiLabel} text-[11px] font-semibold`}>{label}</span>
      </div>
      <div className="flex items-center gap-1">
        <span className={`${styles.kpiValue} text-[13px] font-bold truncate`}>{value}</span>
        {status !== "none" && (
          <span className={`${statusClass} text-[10px] font-semibold flex items-center gap-0.5`}>
            {status === "ok" ? <Check size={9} /> : <AlertCircle size={9} />}
            {statusLabel ?? (status === "ok" ? "정상" : "확인 필요")}
          </span>
        )}
      </div>
    </div>
  );
}

function SectionHeader({ icon, title, desc, badge }: { icon: React.ReactNode; title: string; desc?: string; badge?: string }) {
  return (
    <div className="mb-2">
      <div className="flex items-center gap-1.5">
        <span className={styles.sectionIcon}>{icon}</span>
        <span className={`${styles.sectionTitle} text-[14px] font-bold`}>{title}</span>
        {desc && (
          <InlineHelp
            title={`${title} 안내`}
            ariaLabel={`${title} 도움말`}
            tone="teacher"
            align="left"
            iconSize={14}
          >
            <p>{desc}</p>
          </InlineHelp>
        )}
        {badge && (
          <span className={`${styles.sectionBadge} text-[10px] font-semibold`}>
            {badge}
          </span>
        )}
      </div>
    </div>
  );
}

function StatusChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`${styles.statusChip} ${ok ? styles.statusChipOk : styles.statusChipWarn} text-[11px] font-semibold flex items-center gap-0.5`}>
      {ok ? <Check size={10} /> : <AlertCircle size={10} />}
      {label}
    </span>
  );
}

function AutoSendRow({ config, operationalDisabled, canManage }: { config: AutoSendConfig; operationalDisabled: boolean; canManage: boolean }) {
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const implStatus = config.implementation_status;
  const isUnimplemented = implStatus === "manual_only" || implStatus === "disabled";
  const isSystem = config.policy_mode === "SYSTEM_AUTO";
  const templateReady = Boolean(config.effective_template_is_approved);
  const enabled = !operationalDisabled && templateReady && !isUnimplemented && (isSystem || (config.enabled ?? false));

  const toggleMut = useMutation({
    mutationFn: () => updateAutoSendConfig(config.trigger, { enabled: !enabled }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: messageAutoSendQueryKey });
      teacherToast.success(!enabled ? "자동 발송을 켰습니다." : "자동 발송을 껐습니다.");
    },
  });

  const triggerKey: string = config.trigger ?? "";
  const triggerLabel = AUTO_SEND_TRIGGER_LABELS[triggerKey] || config.trigger_label || config.trigger_name || triggerKey || "트리거";
  const templateName = templateNameFromConfig(config);
  const modeLabel = "알림톡";
  const minutesBefore = config.minutes_before;
  const timing = timingForTrigger(triggerKey);

  return (
    <>
      <div className={`${styles.autoSendRow} flex items-start gap-2`} role="group" aria-label={triggerLabel}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`${styles.previewValue} text-[13px] font-semibold`}>{triggerLabel}</span>
            {modeLabel && <Badge tone="neutral" size="xs">{modeLabel}</Badge>}
            {isUnimplemented && (
              <Badge tone="neutral" size="xs">
                {implStatus === "disabled" ? "비활성" : "수동 전용"}
              </Badge>
            )}
            {!templateReady && !isUnimplemented && (
              <Badge tone="warning" size="xs">발송 준비 필요</Badge>
            )}
            {operationalDisabled && <Badge tone="warning" size="xs">운영 중지</Badge>}
            {isSystem && templateReady && !operationalDisabled && <Badge tone="success" size="xs">항상 활성</Badge>}
            {minutesBefore != null && minutesBefore > 0 && (
              <Badge tone="neutral" size="xs">{minutesBefore / timing.unit}{timing.label} 전</Badge>
            )}
          </div>
          {templateName && (
            <div className={`${styles.mutedText} text-[11px] truncate mt-0.5`}>
              템플릿: {templateName}
            </div>
          )}
          {toggleMut.isError && <p role="alert" className="text-xs mt-1">자동 발송 설정을 변경하지 못했습니다. 다시 시도해 주세요.</p>}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button onClick={() => setEditOpen(true)} type="button"
            className={`${styles.iconButton} flex p-1 cursor-pointer`}
            title={!canManage || config.template_is_system ? "내용 보기" : "설정 편집"}>
            {!canManage || config.template_is_system ? <Eye size={ICON.sm} /> : <Pencil size={ICON.sm} />}
          </button>
          <button
            onClick={() => { if (!isUnimplemented) toggleMut.mutate(); }}
            type="button"
            role="switch"
            aria-label={`${triggerLabel} 자동 발송`}
            aria-checked={enabled}
            className={`${styles.toggleButton} cursor-pointer`}
            disabled={!canManage || toggleMut.isPending || operationalDisabled || isUnimplemented || isSystem || !templateReady}
            aria-busy={toggleMut.isPending}
          >
            <div className={`${styles.toggleTrack} ${enabled ? styles.toggleTrackOn : ""} w-10 h-5 rounded-full relative`}>
              <div className={`${styles.toggleKnob} ${enabled ? styles.toggleKnobOn : ""} absolute top-0.5 w-4 h-4 rounded-full bg-white shadow`} />
            </div>
          </button>
        </div>
      </div>
      <AutoSendEditSheet open={editOpen} onClose={() => setEditOpen(false)} config={config} canManage={canManage} />
    </>
  );
}

/* ─── Auto Send Edit Sheet ─── */
function AutoSendEditSheet({ open, onClose, config, canManage }: { open: boolean; onClose: () => void; config: AutoSendConfig; canManage: boolean }) {
  const qc = useQueryClient();
  const { unit: timingUnit, label: timingLabel } = timingForTrigger(config.trigger);
  const [minutesBefore, setMinutesBefore] = useState<string>(
    config.minutes_before != null ? String(config.minutes_before / timingUnit) : ""
  );
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMinutesBefore(config.minutes_before != null ? String(config.minutes_before / timingUnit) : "");
  }, [open, config, timingUnit]);
  const rawMinutes = minutesBefore.trim() ? Number(minutesBefore) * timingUnit : null;
  const minutesValue = rawMinutes == null ? null : Math.round(rawMinutes);
  // Decimal day/hour input can carry a floating-point residue (1.1 days = 1584 minutes).
  const invalidTiming = rawMinutes != null && (!Number.isFinite(rawMinutes) || rawMinutes < 0 || Math.abs(rawMinutes - Math.round(rawMinutes)) > 0.000001);

  const saveMut = useMutation({
    mutationFn: () => {
      if (invalidTiming) throw new Error("발송 시점은 0 이상의 값으로 분 단위까지 입력해 주세요.");
      const payload: Record<string, unknown> = {
        message_mode: "alimtalk",
        minutes_before: minutesValue,
      };
      return updateAutoSendConfig(config.trigger, payload);
    },
    onSuccess: () => {
      teacherToast.success("자동 발송 설정이 저장되었습니다.");
      qc.invalidateQueries({ queryKey: messageAutoSendQueryKey });
      onClose();
    },
    onError: () => teacherToast.error("저장에 실패했습니다."),
  });

  const triggerKey: string = config.trigger ?? "";
  const triggerLabel = AUTO_SEND_TRIGGER_LABELS[triggerKey] || triggerKey;
  const templateName = templateNameFromConfig(config) || "정해진 알림톡";
  const canEditTiming = canManage && config.policy_mode !== "SYSTEM_AUTO" && config.implementation_status === "implemented";
  const showMinutesBefore = triggerKey.includes("minutes_before") || triggerKey.includes("reminder") || triggerKey.includes("days_before") || triggerKey.includes("hours_before");

  return (
    <>
      <BottomSheet open={open} onClose={onClose} title={triggerLabel}>
        <div className={`${styles.sheetContent} flex flex-col gap-3`}>
          {/* 메시지 모드 */}
          <div>
            <label className={`${styles.fieldLabel} text-[11px] font-semibold block mb-1.5`}>발송 채널</label>
            <div className="flex gap-1.5">
              <button
                type="button"
                aria-pressed="true"
                className={`${styles.channelButton} ${styles.channelButtonActive} flex-1 text-[12px] font-semibold`}
              >
                알림톡
              </button>
            </div>
          </div>

          {/* 분/시간 전 */}
          {showMinutesBefore && (
            <div>
              <label htmlFor={`auto-send-minutes-${triggerKey}`} className={`${styles.fieldLabel} text-[11px] font-semibold block mb-1`}>
                {timingLabel} 전
              </label>
              <input id={`auto-send-minutes-${triggerKey}`} type="number" value={minutesBefore} onChange={(e) => setMinutesBefore(e.target.value)}
                min={0} step="any" aria-invalid={invalidTiming}
                placeholder="예: 10"
                disabled={!canEditTiming}
                className={`${styles.input} w-full text-sm`} />
              <p className={`${styles.mutedText} text-[11px] mt-1`}>
                {minutesBefore.trim() ? `이벤트 발생 ${minutesBefore}${timingLabel} 전에 자동 발송합니다.` : "비워 두면 별도의 사전 발송 시점을 지정하지 않습니다."}
              </p>
              {invalidTiming && <p role="alert">0 이상의 값으로 분 단위까지 입력해 주세요.</p>}
            </div>
          )}

          {/* 템플릿 선택 */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className={`${styles.fieldLabel} text-[11px] font-semibold`}>템플릿</label>
              <button onClick={() => setPreviewOpen(true)} type="button"
                  className={`${styles.templatePreviewButton} flex items-center gap-0.5 text-[11px] font-semibold cursor-pointer`}>
                  <Eye size={ICON.xs} /> 미리보기
                </button>
            </div>
            <div className={`${styles.templateOption} text-left`}>
              <div className={`${styles.templateName} text-[13px] font-semibold`}>{templateName}</div>
              <div className={`${styles.mutedText} text-[11px] mt-0.5`}>
                승인된 알림톡 양식은 자동으로 연결됩니다.
              </div>
            </div>
          </div>

          {canEditTiming && showMinutesBefore && (
            <button type="button" onClick={() => saveMut.mutate()} disabled={saveMut.isPending || invalidTiming}
              className={`${styles.fullSaveButton} w-full text-sm font-bold cursor-pointer mt-1`}>
              {saveMut.isPending ? "저장 중…" : "발송 시점 저장"}
            </button>
          )}
        </div>
      </BottomSheet>

      {previewOpen && <AutoSendPreviewSheet trigger={config.trigger} onClose={() => setPreviewOpen(false)} />}
    </>
  );
}
