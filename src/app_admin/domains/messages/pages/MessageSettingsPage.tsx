// PATH: src/app_admin/domains/messages/pages/MessageSettingsPage.tsx
// 검증된 우리 학원 채널과 공용 fallback 상태. 공급자 키/PFID 편집은 노출하지 않는다.

import {
  FiAlertCircle,
  FiCheckCircle,
  FiMessageCircle,
  FiSend,
  FiShield,
} from "react-icons/fi";
import { Link } from "react-router";
import { Button } from "@/shared/ui/ds";
import { getApiErrorStatus } from "@/shared/api/axios";
import { useMessagingInfo, useTestCredentials } from "../hooks/useMessagingInfo";
import type { TestCredentialsCheck } from "../api/messages.api";
import { useState, type ReactNode } from "react";
import styles from "./MessageSettingsPage.module.css";

function KpiCard({
  icon,
  label,
  value,
  status,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  status?: "ok" | "warn" | "none";
  tone: "channel" | "alimtalk" | "policy";
}) {
  return (
    <div className={styles.kpiCard}>
      <div className={styles.kpiHeader}>
        <div className={styles.kpiIcon} data-tone={tone}>
          {icon}
        </div>
        <span className={styles.kpiLabel}>{label}</span>
      </div>
      <div className={styles.kpiValueRow}>
        <span className={styles.kpiValue}>{value}</span>
        {status && status !== "none" && (
          <span className={styles.kpiStatus} data-status={status}>
            {status === "ok" ? <FiCheckCircle size={11} /> : <FiAlertCircle size={11} />}
            {status === "ok" ? "정상" : "확인 필요"}
          </span>
        )}
      </div>
    </div>
  );
}

function StatusChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={styles.statusChip} data-ok={ok}>
      {ok ? <FiCheckCircle size={12} aria-hidden /> : <FiAlertCircle size={12} aria-hidden />}
      {label}
    </span>
  );
}

function Card({ children, accent }: { children: ReactNode; accent?: "primary" | "success" }) {
  return (
    <div className={styles.card} data-accent={accent}>
      {children}
    </div>
  );
}

function SectionTitle({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.sectionTitle}>
      {icon && <span className={styles.sectionIcon}>{icon}</span>}
      {children}
    </div>
  );
}

function Desc({ children }: { children: ReactNode }) {
  return <p className={styles.description}>{children}</p>;
}

function checkMessage(check: TestCredentialsCheck): string {
  switch (check.test) {
    case "operational_policy":
      return check.ok ? "알림톡 발송이 켜져 있습니다." : "현재 알림톡 발송이 중지되어 있습니다. 운영자에게 문의하세요.";
    case "api_credentials":
      return check.ok
        ? "알림톡 발송 서비스가 연결되어 있습니다."
        : "알림톡 발송 서비스 연결을 확인하지 못했습니다. 계속되면 운영자에게 문의하세요.";
    case "sender_number":
      return check.ok ? "발신번호가 준비되어 있습니다." : "발신번호가 준비되지 않았습니다. 운영자에게 문의하세요.";
    case "alimtalk_channel":
      return check.ok ? "카카오 채널이 연결되어 있습니다." : "카카오 채널 연결을 확인하지 못했습니다. 운영자에게 문의하세요.";
    case "approved_templates":
      return check.ok ? "보낼 수 있는 알림톡 양식이 준비되어 있습니다." : "보낼 수 있는 알림톡 양식이 없습니다. 운영자에게 문의하세요.";
    default:
      return check.ok ? "확인되었습니다." : "발송 준비 상태를 확인하지 못했습니다. 운영자에게 문의하세요.";
  }
}

export default function MessageSettingsPage() {
  const { data: info, isError, isFetching, refetch } = useMessagingInfo();
  const diagnostic = useTestCredentials();
  const [checked, setChecked] = useState(false);

  if (isError || !info) {
    return (
      <Card>
        {isError ? (
          <>
            <SectionTitle icon={<FiAlertCircle size={15} />}>설정을 불러오지 못했습니다</SectionTitle>
            <Desc>연결 상태를 확인한 뒤 다시 시도해 주세요.</Desc>
            <Button intent="secondary" disabled={isFetching} onClick={() => void refetch()}>다시 시도</Button>
          </>
        ) : <div role="status">알림톡 설정을 불러오는 중입니다.</div>}
      </Card>
    );
  }

  const canManage = info.can_manage_messaging === true;
  const isTesting = isFetching || diagnostic.isPending;
  const testResult = canManage && !isTesting ? diagnostic.data : undefined;
  const diagnosticStatus = getApiErrorStatus(diagnostic.error);

  async function refreshStatus() {
    setChecked(false);
    const result = await refetch();
    setChecked(result.isSuccess);
  }

  function checkStatus() {
    if (!canManage) {
      void refreshStatus();
      return;
    }
    diagnostic.mutate(undefined, {
      onError: (error) => {
        // The role may have changed since this page loaded.
        if (getApiErrorStatus(error) === 403) void refreshStatus();
      },
    });
  }

  const alimtalkAvailable = Boolean(info?.alimtalk_available);
  const messagingDisabled = Boolean(info?.messaging_disabled);
  const customChannelRegistered = Boolean(info?.custom_channel_registered);
  const customChannelActive = info?.custom_channel_status === "active";
  const customChannelPending = info?.custom_channel_status === "pending_templates";
  const customChannelSuspended = info?.custom_channel_status === "suspended";
  let channelSourceLabel = "공용 채널";
  if (customChannelActive) channelSourceLabel = "우리 학원 채널";
  if (customChannelPending) channelSourceLabel = "우리 학원 채널 준비 중";
  if (customChannelSuspended) channelSourceLabel = "우리 학원 채널 사용 중지";

  const setupSteps = [
    { done: alimtalkAvailable, label: "알림톡 발송 준비" },
    ...(customChannelRegistered
      ? [{ done: customChannelActive, label: "우리 학원 채널 양식" }]
      : []),
  ];
  const allSetupDone = setupSteps.every((s) => s.done);

  let setupAlertTitle = "알림톡 발송 상태를 확인해 주세요.";
  let setupAlertMessage = `${setupSteps.filter((step) => !step.done).map((step) => step.label).join(", ")} 준비가 필요합니다.`;
  if (customChannelPending) {
    setupAlertTitle = "우리 학원 채널 양식을 준비 중입니다.";
    setupAlertMessage = "준비가 끝나기 전에는 공용 카카오 채널로 보낼 수 있습니다.";
  }
  if (customChannelSuspended) {
    setupAlertTitle = "우리 학원 채널 발송을 확인해 주세요.";
    setupAlertMessage = "우리 학원 채널의 양식 상태가 달라 현재 해당 채널로 보낼 수 없습니다.";
  }
  if (messagingDisabled) {
    setupAlertTitle = "알림톡 발송이 운영 중지되었습니다.";
    setupAlertMessage = info?.messaging_disabled_reason || "운영 중지 상태입니다.";
  }

  let channelDescription = alimtalkAvailable
    ? "공용 카카오 채널로 알림톡을 보낼 수 있습니다. 보낼 내용은 발송 전 미리보기에서 확인하세요."
    : "현재 알림톡을 보낼 수 없습니다. 아래 발송 상태 확인에서 원인을 확인해 주세요.";
  if (customChannelPending) {
    channelDescription = `${info?.custom_channel_reference || "우리 학원 채널"} 확인 완료 · 승인 양식 ${info?.custom_channel_approved_templates ?? 0}/${info?.custom_channel_required_templates ?? 0}개를 준비하고 있습니다. 완료 전에는 공용 채널로 정상 발송됩니다.`;
  }
  if (customChannelSuspended) {
    channelDescription = `${info?.custom_channel_reference || "우리 학원 채널"} 발송 중지 · 승인 양식 ${info?.custom_channel_approved_templates ?? 0}/${info?.custom_channel_required_templates ?? 0}개를 확인하고 있습니다.`;
  }
  if (customChannelActive) {
    channelDescription = `${info?.custom_channel_reference || "우리 학원 채널"} 연결 완료 · 승인 양식 ${info?.custom_channel_approved_templates ?? 0}/${info?.custom_channel_required_templates ?? 0}개`;
  }
  if (messagingDisabled) {
    channelDescription = info?.messaging_disabled_reason || "운영 중지 상태입니다.";
  }

  return (
    <div className={styles.root}>
      {!allSetupDone && (
        <div className={styles.setupAlert}>
          <FiAlertCircle size={16} className={styles.setupAlertIcon} />
          <div className={styles.setupAlertText}>
            <strong className={styles.setupAlertTitle}>{setupAlertTitle}</strong>
            <span className={styles.setupMissing}>{setupAlertMessage}</span>
          </div>
        </div>
      )}

      <div className={styles.kpiGrid}>
        <KpiCard
          icon={<FiMessageCircle size={16} />}
          label="보내는 채널"
          value={channelSourceLabel}
          status={customChannelPending || customChannelSuspended ? "warn" : alimtalkAvailable ? "ok" : "warn"}
          tone="channel"
        />
        <KpiCard
          icon={<FiSend size={16} />}
          label="발송 상태"
          value={messagingDisabled ? "운영 중지" : alimtalkAvailable ? "사용 가능" : "확인 필요"}
          status={alimtalkAvailable ? "ok" : "warn"}
          tone="alimtalk"
        />
        <KpiCard
          icon={<FiShield size={16} />}
          label="안내 방식"
          value="카카오 알림톡"
          status="ok"
          tone="policy"
        />
      </div>

      <Card accent="primary">
        <SectionTitle icon={<FiShield size={15} />}>안전하게 보내기</SectionTitle>
        <Desc>
          발송 전에 받는 사람과 실제로 보낼 내용을 확인할 수 있습니다.
          카카오에서 승인된 양식으로만 보내며, 준비되지 않은 알림톡은 발송되지 않습니다.
        </Desc>
      </Card>

      <Card>
        <SectionTitle icon={<FiMessageCircle size={15} />}>카카오 알림톡 채널</SectionTitle>
        <Desc>{channelDescription}</Desc>
        {customChannelRegistered && info?.custom_channel_last_test_status && (
          <p className={styles.pfidCurrent}>
            최근 전용 채널 테스트: {info.custom_channel_last_test_status === "sent" ? "발송 접수 확인" : info.custom_channel_last_test_status === "ambiguous" ? "결과 확인 필요" : "실패"}
          </p>
        )}
      </Card>

      <Card accent="success">
        <SectionTitle icon={<FiCheckCircle size={15} />}>발송 상태 확인</SectionTitle>
        <Desc>
          {canManage
            ? "카카오 채널과 발신번호, 보낼 양식을 점검합니다."
            : "우리 학원의 발송 가능 여부를 확인합니다. 발신번호와 서비스 연결은 대표·관리자가 점검할 수 있습니다."}
          {" "}확인만으로 알림톡이 발송되지는 않습니다.
        </Desc>
        <div className={styles.testActions}>
          <Button intent="primary" onClick={checkStatus} disabled={isTesting}>
            {isTesting ? "확인 중…" : "발송 상태 확인"}
          </Button>
          {alimtalkAvailable && !isTesting && (
            <Link className={styles.composeLink} to="/workspace/students/home?compose=alimtalk">
              학생 목록에서 보내기
            </Link>
          )}
          {testResult && <StatusChip ok={testResult.all_ok} label={testResult.all_ok ? "정상" : "확인 필요"} />}
        </div>
        {!canManage && checked && !isTesting && (
          <p className={styles.testNote} role="status">
            {alimtalkAvailable ? "알림톡을 보낼 수 있습니다." : setupAlertMessage}
          </p>
        )}
        {canManage && diagnostic.isError && !isTesting && (
          <p className={styles.testNote} role="alert">
            {diagnosticStatus === 429
              ? "확인 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요."
              : diagnosticStatus === 403
                ? "발신번호와 서비스 연결은 대표·관리자만 확인할 수 있습니다."
                : "발송 상태를 확인하지 못했습니다. 다시 시도해 주세요."}
          </p>
        )}
        {testResult && (
          <div className={styles.testResultList} role="status">
            {testResult.checks.map((c, i) => (
              <div
                key={i}
                className={styles.testResultItem}
                data-ok={c.ok}
              >
                {c.ok ? (
                  <FiCheckCircle size={14} className={styles.testResultIcon} data-ok={c.ok} />
                ) : (
                  <FiAlertCircle size={14} className={styles.testResultIcon} data-ok={c.ok} />
                )}
                <span className={styles.testResultMessage}>{checkMessage(c)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
