import { useJeongseongwonProgram } from "@/shared/program";
// PATH: src/app_admin/domains/messages/components/SendMessageModal.tsx
//
// 공용 알림톡 발송 모달 — 알림톡 단독 SSOT (학원장 임근혁 보고: 레거시 문자 경로 폐기, 2026-05-12)
//
// 좌: 수신자/일괄안내/적용양식/카톡 미리보기/변수 상태 (단일 카드 묶음)
// 우: 양식 선택 바 → 본문 textarea → (접이식 변수 팔레트)
// footer: [취소] [발송하기]
//
// 명시적인 학생·학부모 알림톡 진입점에서 동일 UX. 단발성 알림톡 SSOT.
//
// 2026-05-13 양식 선택 분리:
//   - 인라인 양식 패널/검색/카드리스트 제거 — `TemplatePickerModal`로 분리 (별도 1040px 팝업)
//   - 학원장 임근혁 보고: "양식 지정·선택 영역이 좁고 불편" → 별도 큰 모달로 격리
//   - 카테고리 필터 + "전체 보기" 토글로 다른 카테고리 양식 섞임 방지
//   - 명시적으로 저장한 같은 카테고리의 사용자 기본 문구만 초기화에 사용한다.

import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { Input } from "antd";
import { isAxiosError } from "axios";
import { Check, AlertCircle, AlertTriangle, Tag, Shield, CalendarClock } from "lucide-react";
import { AdminModal, ModalHeader, ModalBody, ModalFooter, MODAL_WIDTH } from "@/shared/ui/modal";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useConfirm } from "@/shared/ui/confirm";
import { asyncStatusStore } from "@/shared/ui/asyncStatus/asyncStatusStore";
import KakaoAlimtalkPreview from "@/shared/ui/notifications/KakaoAlimtalkPreview";
import { extractApiError } from "@/shared/utils/extractApiError";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import {
  compactGradesPayloadVars,
  compactGradesPerStudentPayloadVars,
} from "./scorePayloadVars";
import {
  fetchMessageTemplates,
  preflightSendMessage,
  sendMessage,
  createMessageTemplate,
  updateMessageTemplate,
  deleteMessageTemplate,
  setTemplateDefault,
  duplicateMessageTemplate,
  type MessageTemplateItem,
  type MessageTemplatePayload,
  type SendPreflightIssue,
  type SendPreflightResponse,
  type SendToType,
  type SendMessagePayload,
} from "../api/messages.api";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { messageQueryKeys } from "../queryKeys";
import {
  TEMPLATE_CATEGORY_LABELS,
  getBlocksForCategory,
  getBlockColor,
  ALWAYS_AVAILABLE_VARS,
} from "../constants/templateBlocks";
import type { TemplateCategory } from "../constants/templateBlocks";
import {
  getTemplatePresetsForCategory,
  toPersistedTemplateCategory,
  type ProvidedTemplatePreset,
} from "../constants/templatePresets";
import GradesBlockPanel from "./GradesBlockPanel";
import { absentScoreSlots, replaceScoreSlot, scoreBinding, scoreMessageItems, expandScoreMessageBlocks, missingScoreMessageItems, preserveScoreMessageBlocks } from "@/shared/messaging/scoreMessageEditor";
import TemplatePickerModal from "./TemplatePickerModal";
import MessageBodyEditor, { type MessageBodyEditorHandle } from "./MessageBodyEditor";
import { useMessageAcademyName } from "../hooks/useMessageAcademyName";
import {
  getAlimtalkTemplateLabel,
  getAlimtalkTemplateTypeFromCategory,
} from "./AlimtalkTemplateInfoPanel";
import {
  resolveManualAlimtalkTemplateType,
  stripInternalAlimtalkMemoToken,
} from "../constants/alimtalkEnvelope";
import { lintAlimtalkTemplateQuality, removeInputPrompts } from "../utils/templateQuality";
import { useTrackedTask } from "@/shared/productAnalytics";
import "../styles/templateEditor.css";

// ─── Types ───

export type SendMessageModalProps = {
  sessionId?: number;
  open: boolean;
  onClose: () => void;
  initialStudentIds?: number[];
  recipientLabel?: string;
  videoHomeworkStudentIds?: number[];
  scoreUnavailableReason?: { message: string; onExcludeUnentered?: () => void };
  blockCategory?: TemplateCategory;
  initialBody?: string;
  initialTemplateId?: number | null;
  initialTemplateUpdatedAt?: string;
  alimtalkExtraVars?: Record<string, string>;
  /** 학생별 개별 치환 변수 — key: student_id (대량 성적 발송 등) */
  alimtalkExtraVarsPerStudent?: Record<number, Record<string, string>>;
  /**
   * 학원장이 textarea에서 본문 수정 시 학생별 변수(_body_subst 포함) 재계산 callback.
   * 제공 시 body 변경마다 호출 → 최신 본문 기반 학생별 substituted body 생성.
   * 미제공 시 alimtalkExtraVarsPerStudent prop을 그대로 사용 (사전 계산값 고정).
   * ref 형태로 받아 SendMessageModalContext가 close 시 자동 cleanup.
   */
  recomputePerStudentVarsRef?: React.MutableRefObject<((currentBody: string) => Record<number, Record<string, string>>) | undefined>;
};

// ─── Helpers ───

function isSystemTpl(t: MessageTemplateItem): boolean {
  return t.is_system;
}

function isApprovedTpl(t: MessageTemplateItem): boolean {
  if (t.alimtalk_readiness) return t.alimtalk_readiness === "ready";
  return t.solapi_status === "APPROVED" && Boolean((t.solapi_template_id || "").trim());
}

function extractVars(body: string): string[] {
  const matches = body.match(/#\{([^}]+)\}/g) ?? [];
  return [...new Set(matches.map((m) => m.slice(2, -1)).filter((name) => name !== "선생님메모"))];
}

type VarStatus = { name: string; status: "auto" | "provided" | "missing"; value?: string };
type SendTiming = "now" | "scheduled";
type SendAttempt = {
  draftKey: string;
  skippedBeforeSend: number;
  payloads: Array<SendMessagePayload & { client_request_id: string }>;
  /** Responses already received. Retries only repeat the unacknowledged request and the remaining requests. */
  responses: Awaited<ReturnType<typeof sendMessage>>[];
  completed: boolean;
};

function sendDraftKey(payloads: SendMessagePayload[]): string {
  return JSON.stringify(payloads.map((payload) => ({
    ...payload,
    student_ids: [...(payload.student_ids ?? [])].sort((a, b) => a - b),
  })), (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  });
}
type ConfirmPreviewRecipient = {
  studentId: number;
  studentName: string;
  targetPhones: Array<{ sendTo: SendToType; phone: string; excluded: boolean; reason: string }>;
  excluded: boolean;
  fullMessageBody: string;
  videoHomework: boolean;
};
const EMPTY_ID_LIST: number[] = [];
const EDITABLE_ENVELOPE_OPTIONS: Array<{ category: TemplateCategory; label: string; hint: string }> = [
  { category: "attendance", label: "수업·운영 공지", hint: "주소·영상·일정·출결" },
  { category: "grades", label: "성적표", hint: "시험·과제 결과" },
  { category: "clinic", label: "클리닉", hint: "보강·상담" },
  { category: "exam", label: "시험/과제", hint: "안내·다시 알림" },
];

function categoryHasSolapiEnvelope(category: TemplateCategory): boolean {
  return Boolean(getAlimtalkTemplateTypeFromCategory(category));
}

function getVarStatuses(
  templateBody: string,
  extraVars?: Record<string, string>,
  freeContent?: string,
): VarStatus[] {
  return extractVars(templateBody).map((name) => {
    if (name === "내용") {
      return { name, status: freeContent?.trim() ? "provided" : "missing", value: freeContent?.trim() || undefined };
    }
    if (/^(현재차시|다음차시|[1-9]\d?차시후)(명|날짜)$/.test(name)) return { name, status: "auto" as const };
    if (ALWAYS_AVAILABLE_VARS.has(name)) return { name, status: "auto" as const };
    if (extraVars && name in extraVars && extraVars[name]) {
      return { name, status: "provided" as const, value: extraVars[name] };
    }
    return { name, status: "missing" as const };
  });
}

function toLocalDateTimeInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultScheduledLocalValue(): string {
  return toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000));
}

function minScheduledLocalValue(): string {
  return toLocalDateTimeInputValue(new Date(Date.now() + 60 * 1000));
}

function formatScheduleLabel(iso: string | null): string {
  if (!iso) return "예약 시각 미정";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "예약 시각 확인 필요";
  return d.toLocaleString("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatSendTargetLabel(target: SendToType): string {
  return target === "parent" ? "학부모" : "학생";
}

function ConfirmRecipientContacts({ recipient }: { recipient: ConfirmPreviewRecipient }) {
  return (
    <table className="send-modal__contacts" aria-label="학생별 알림톡 수신처">
      <caption>{recipient.studentName} 수신처</caption>
      <thead>
        <tr><th scope="col">받는 사람</th><th scope="col">연락처</th><th scope="col">발송 여부</th></tr>
      </thead>
      <tbody>
        {recipient.targetPhones.map((target) => (
          <tr key={target.sendTo}>
            <th scope="row">{formatSendTargetLabel(target.sendTo)}</th>
            <td className="send-modal__contact-number">{target.excluded ? target.reason || "확인 필요" : target.phone}</td>
            <td><span className="send-modal__contact-state" data-excluded={target.excluded}>{target.excluded ? "제외" : "발송 가능"}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function handleRecipientRadioKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
  if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) {
    return;
  }
  const buttons = Array.from(
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [],
  );
  const currentIndex = buttons.indexOf(event.currentTarget);
  if (currentIndex < 0 || buttons.length === 0) return;

  event.preventDefault();
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : event.key === "ArrowDown" || event.key === "ArrowRight"
          ? (currentIndex + 1) % buttons.length
          : (currentIndex - 1 + buttons.length) % buttons.length;
  buttons[nextIndex]?.focus();
  buttons[nextIndex]?.click();
}

function trapDialogFocus(
  event: React.KeyboardEvent<HTMLDivElement>,
  closeDialog: () => void,
) {
  if (event.key === "Escape") {
    event.preventDefault();
    closeDialog();
    return;
  }
  if (event.key !== "Tab") return;

  const focusable = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  if (focusable.length === 0) {
    event.preventDefault();
    event.currentTarget.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── Main Component ───
// ═══════════════════════════════════════════════════════════════

export default function SendMessageModal({
  open,
  onClose,
  sessionId,
  initialStudentIds = EMPTY_ID_LIST,
  recipientLabel,
  videoHomeworkStudentIds = EMPTY_ID_LIST,
  scoreUnavailableReason,
  blockCategory = "default",
  initialBody,
  initialTemplateId,
  initialTemplateUpdatedAt,
  alimtalkExtraVars,
  alimtalkExtraVarsPerStudent,
  recomputePerStudentVarsRef,
}: SendMessageModalProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const runTrackedTask = useTrackedTask();
  const { data: academyName = "" } = useMessageAcademyName(open);

  // ─── State ───
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [freeContent] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const studentFirst = useJeongseongwonProgram();
  const [sendToParent, setSendToParent] = useState(!studentFirst);
  const [sendToStudent, setSendToStudent] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendTiming, setSendTiming] = useState<SendTiming>("now");
  const [scheduledAt, setScheduledAt] = useState(defaultScheduledLocalValue);
  const sendingRef = useRef(false);
  const [sendAttempt, setSendAttempt] = useState<SendAttempt | null>(null);
  const [sendAttemptError, setSendAttemptError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<MessageTemplateItem[]>([]);
  const templateListRequestRef = useRef<Promise<MessageTemplateItem[]> | null>(null);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [templatesRetry, setTemplatesRetry] = useState(0);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState("");
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateCreateAttempt, setTemplateCreateAttempt] = useState<{
    payload: MessageTemplatePayload & { client_request_id: string };
    makeDefault: boolean;
  } | null>(null);
  const templateEditingLocked = savingTemplate || templateCreateAttempt !== null;
  useEffect(() => {
    if (!templateCreateAttempt) return;
    const preserveUnconfirmedCreation = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preserveUnconfirmedCreation);
    return () => window.removeEventListener("beforeunload", preserveUnconfirmedCreation);
  }, [templateCreateAttempt]);
  const templateMutationRef = useRef(false);
  /** 양식 선택 모달 open */
  const [showPickerModal, setShowPickerModal] = useState(false);
  /** 양식 없이 자유 입력 모드 */
  const [alimtalkFreeForm, setAlimtalkFreeForm] = useState(false);
  const [manualEnvelopeCategory, setManualEnvelopeCategory] = useState<TemplateCategory>("attendance");
  const [templateBodySnapshot, setTemplateBodySnapshot] = useState<string | null>(null);
  const [scoreBlockSource, setScoreBlockSource] = useState("");
  const [subjectSnapshot, setSubjectSnapshot] = useState("");
  const [templateVersion, setTemplateVersion] = useState<string>();
  const [templateConflict, setTemplateConflict] = useState<MessageTemplateItem | null>(null);
  const discardConfirmPendingRef = useRef(false);
  // 변수 팔레트 default 접힘 (학원장 임근혁 보고 — 본문 편집 영역이 좁아 보임)
  const [showVarPalette, setShowVarPalette] = useState(false);
  const [preflightResults, setPreflightResults] = useState<SendPreflightResponse[]>([]);
  const [preflightResultKey, setPreflightResultKey] = useState("");
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [preflightRetry, setPreflightRetry] = useState(0);
  const [confirmPreviewStudentId, setConfirmPreviewStudentId] = useState<number | null>(null);
  const [confirmRecipientsExpanded, setConfirmRecipientsExpanded] = useState(false);
  const [includeVideoHomework, setIncludeVideoHomework] = useState(false);
  const [confirmVideoHomework, setConfirmVideoHomework] = useState(false);
  const [inspectedVideoHomework, setInspectedVideoHomework] = useState(false);
  const [reviewPendingSend, setReviewPendingSend] = useState(false);
  const [videoHomeworkSummaryLoading, setVideoHomeworkSummaryLoading] = useState(false);
  const [videoHomeworkSummaryError, setVideoHomeworkSummaryError] = useState<string | null>(null);
  const [videoHomeworkSummary, setVideoHomeworkSummary] = useState<SendPreflightResponse["video_makeup_homework_preview"]>();
  const bodyEditorRef = useRef<MessageBodyEditorHandle>(null);
  const composerSectionRef = useRef<HTMLDivElement>(null);
  const previewSectionRef = useRef<HTMLElement>(null);
  const prevOpenRef = useRef(false);
  const currentDraftRef = useRef({ body, selectedTemplateId, selectedPresetId, alimtalkFreeForm });
  currentDraftRef.current = { body, selectedTemplateId, selectedPresetId, alimtalkFreeForm };

  // ─── Derived ───
  const studentIds = initialStudentIds;
  const videoHomeworkOnly = studentIds.length === 0 && videoHomeworkStudentIds.length > 0;
  const sendsVideoHomework = videoHomeworkOnly || includeVideoHomework;
  const hasRecipients = studentIds.length > 0 || sendsVideoHomework;
  const recipientCount = videoHomeworkOnly ? videoHomeworkStudentIds.length : studentIds.length;
  const sendToTargets: SendToType[] = (() => {
    const t: SendToType[] = [];
    if (sendToParent) t.push("parent");
    if (sendToStudent) t.push("student");
    return t;
  })();
  const scheduledSendAtIso = useMemo(() => {
    if (sendTiming !== "scheduled" || !scheduledAt) return null;
    const d = new Date(scheduledAt);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }, [sendTiming, scheduledAt]);
  const scheduleError = useMemo(() => {
    if (sendTiming !== "scheduled") return null;
    if (!scheduledAt) return "예약 시각을 선택해 주세요";
    const d = new Date(scheduledAt);
    if (Number.isNaN(d.getTime())) return "예약 시각을 확인해 주세요";
    if (d.getTime() <= Date.now()) return "현재 이후 시각으로 예약해 주세요";
    return null;
  }, [sendTiming, scheduledAt]);

  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId);
  const needsEnvelopeChoice = !categoryHasSolapiEnvelope(blockCategory);
  const effectiveBlockCategory = needsEnvelopeChoice ? manualEnvelopeCategory : blockCategory;
  const prepareEditorBody = useCallback((value: string) => {
    const clean = stripInternalAlimtalkMemoToken(value);
    return effectiveBlockCategory === "grades" ? expandScoreMessageBlocks(clean, alimtalkExtraVars) : clean;
  }, [effectiveBlockCategory, alimtalkExtraVars]);
  const providedPresets = useMemo(() => getTemplatePresetsForCategory(effectiveBlockCategory), [effectiveBlockCategory]);
  const selectedPreset = providedPresets.find((p) => p.id === selectedPresetId) ?? null;
  const selectedTemplateConflict = templateConflict?.id === selectedTemplateId ? templateConflict : null;
  const bodyModified = selectedTemplate != null && templateBodySnapshot != null
    && body !== (selectedTemplateConflict ? prepareEditorBody(selectedTemplateConflict.body) : templateBodySnapshot);
  const presetBodyModified = selectedPreset != null && templateBodySnapshot != null && body !== templateBodySnapshot;
  const hasSelectedBodySource = videoHomeworkOnly || !!selectedTemplate || !!selectedPreset || alimtalkFreeForm;
  const gradeNotice = effectiveBlockCategory === "grades";
  const binding = useMemo(() => gradeNotice ? scoreBinding(body, alimtalkExtraVars) : null, [gradeNotice, body, alimtalkExtraVars]);
  const chooseResult = binding?.choice;
  const deliveryBody = binding?.body ?? body;
  const absent = gradeNotice ? absentScoreSlots(deliveryBody, alimtalkExtraVars) : [];
  const unresolved = !!chooseResult || absent.length > 0;
  const withoutPrompts = effectiveBlockCategory === "grades" ? removeInputPrompts(body) : body;
  const missingScoreItems = effectiveBlockCategory === "grades" && body.trim() && !unresolved
    ? missingScoreMessageItems(deliveryBody, alimtalkExtraVars) : [];
  const persistedBody = effectiveBlockCategory === "grades"
    ? preserveScoreMessageBlocks(body, scoreBlockSource, alimtalkExtraVars)
    : body;

  // Validate the draft actually sent. Registered student/score variables remain
  // automatic; the server preflight checks their recipient-specific values.
  const varStatuses = useMemo(() => {
    const sourceBody = prepareEditorBody(deliveryBody);
    if (!sourceBody) return [];
    const statuses = getVarStatuses(sourceBody, alimtalkExtraVars, freeContent);
    return gradeNotice ? statuses.map(v => absentScoreSlots("#{" + v.name + "}", alimtalkExtraVars).length
      ? { ...v, status: "missing" as const } : v) : statuses;
  }, [gradeNotice, deliveryBody, alimtalkExtraVars, freeContent, prepareEditorBody]);

  // ─── Can Send ───
  // missing 변수 — #{내용}/#{공지내용}/#{선생님메모} 등 학원장 편집 영역(편지)이 비어있거나
  // 자동 채움 외 카테고리 변수가 missing 이면 카카오 발송 시 빈 슬롯 또는 backend 차단.
  // 학원장이 발송 후 silent fail 보지 않도록 사전 차단.
  const missingVarNames = varStatuses
    .filter((v) => v.status === "missing")
    .map((v) => v.name);
  const hasMissingVars = missingVarNames.length > 0;
  const visibleVarStatuses = chooseResult
    ? varStatuses.filter(v => v.name !== "시험명" && v.name !== "과제명" && v.name !== "성적")
    : varStatuses;
  const qualityIssues = useMemo(() => {
    if (!body.trim()) return [];
    return lintAlimtalkTemplateQuality({
      body,
      renderedBody: body,
      blockCategory: effectiveBlockCategory,
      templateCategory: selectedTemplate?.category ?? (selectedPreset ? toPersistedTemplateCategory(selectedPreset.category) : undefined),
      templateName: selectedTemplate?.name ?? selectedPreset?.name,
      extraVars: alimtalkExtraVars,
    });
  }, [body, effectiveBlockCategory, selectedTemplate, selectedPreset, alimtalkExtraVars]);
  const qualityBlockers = qualityIssues.filter((issue) => issue.severity === "blocker");
  const hasQualityBlockers = qualityBlockers.length > 0;

  const frontendReady = (() => {
    if (!hasRecipients || sendToTargets.length === 0) return false;
    if (!hasSelectedBodySource) return false;
    if (!videoHomeworkOnly && (!body.trim() || unresolved || hasMissingVars || hasQualityBlockers)) return false;
    if (scheduleError) return false;
    return true;
  })();
  const sendTargetKey = sendToTargets.join("|");
  const videoHomeworkPayload = useCallback((sendTo: SendToType): SendMessagePayload => ({
    session_id: sessionId,
    student_ids: videoHomeworkStudentIds,
    send_to: sendTo,
    message_mode: "alimtalk",
    block_category: "assignment",
    video_makeup_homework: true,
    ...(scheduledSendAtIso ? { scheduled_send_at: scheduledSendAtIso } : {}),
  }), [scheduledSendAtIso, sessionId, videoHomeworkStudentIds]);
  const buildSendPayload = useCallback((sendTo: SendToType): Parameters<typeof sendMessage>[0] => {
    const payload: Parameters<typeof sendMessage>[0] = { send_to: sendTo, message_mode: "alimtalk" };
    payload.student_ids = studentIds;
    if (selectedTemplateId) payload.template_id = selectedTemplateId;
    if (sessionId != null) payload.session_id = sessionId;
    if (effectiveBlockCategory) payload.block_category = effectiveBlockCategory;
    const currentBody = deliveryBody.trim();
    payload.raw_body = currentBody;
    if (subject.trim()) payload.raw_subject = subject.trim();
    const computedPerStudentVars = recomputePerStudentVarsRef?.current
      ? recomputePerStudentVarsRef.current(currentBody)
      : alimtalkExtraVarsPerStudent;
    const perStudentVars = effectiveBlockCategory === "grades"
      ? compactGradesPerStudentPayloadVars(currentBody, computedPerStudentVars)
      : computedPerStudentVars;
    const payloadExtraVars = effectiveBlockCategory === "grades"
      ? compactGradesPayloadVars(
          currentBody,
          alimtalkExtraVars,
          Boolean(perStudentVars && Object.keys(perStudentVars).length > 0),
        )
      : alimtalkExtraVars;
    if (payloadExtraVars) payload.alimtalk_extra_vars = payloadExtraVars;
    if (scheduledSendAtIso) payload.scheduled_send_at = scheduledSendAtIso;
    if (perStudentVars && Object.keys(perStudentVars).length > 0) {
      payload.alimtalk_extra_vars_per_student = perStudentVars;
    }
    return payload;
  }, [
    alimtalkExtraVars,
    alimtalkExtraVarsPerStudent,
    deliveryBody,
    effectiveBlockCategory,
    recomputePerStudentVarsRef,
    scheduledSendAtIso,
    sessionId,
    selectedTemplateId,
    studentIds,
    subject,
  ]);


  const currentPayloads = useMemo(() => {
    const targets = sendTargetKey.split("|").filter(Boolean) as SendToType[];
    const result = videoHomeworkOnly ? [] : targets.map(buildSendPayload);
    if (sendsVideoHomework) result.push(...targets.map(videoHomeworkPayload));
    return result;
  }, [buildSendPayload, sendsVideoHomework, sendTargetKey, videoHomeworkOnly, videoHomeworkPayload]);
  const preflightKey = useMemo(() => sendDraftKey(currentPayloads), [currentPayloads]);
  const videoHomeworkAttempt = sendAttempt?.payloads.some((payload) => payload.video_makeup_homework) ?? false;
  const attemptMatchesDraft = sendAttempt?.draftKey === preflightKey;
  const canRetryAttempt = Boolean(sendAttempt && !sendAttempt.completed
    && !reviewPendingSend && attemptMatchesDraft && !sending);
  const reviewedPayloads = useMemo(() => reviewPendingSend && sendAttempt
    ? sendAttempt.payloads.slice(sendAttempt.responses.length).map((payload) => ({
        ...payload, client_request_id: undefined, video_makeup_homework_fingerprint: undefined,
      }))
    : currentPayloads, [currentPayloads, reviewPendingSend, sendAttempt]);
  const expectedPreflightCount = reviewedPayloads.length;
  const videoHomeworkPreview = preflightResults.find((result) => result.video_makeup_homework_preview)?.video_makeup_homework_preview
    ?? videoHomeworkSummary;
  const videoHomeworkCount = videoHomeworkPreview?.recipients.length ?? 0;
  const videoHomeworkTitles = [...new Set(videoHomeworkPreview?.recipients.flatMap((recipient) => recipient.homework_titles))];
  const unassignedVideoCount = videoHomeworkPreview?.excluded.filter((recipient) => recipient.reason === "no_homework").length ?? 0;
  const otherVideoExcludedCount = (videoHomeworkPreview?.excluded.length ?? 0) - unassignedVideoCount;
  const canSkipMissingPhone = preflightResults.some((result) => result.can_send && result.recipient.valid_phone > 0)
    || (reviewPendingSend && Boolean(sendAttempt?.responses.length));
  const skippedPhoneResults = preflightResults.filter((result) => canSkipMissingPhone
    && result.recipient.valid_phone === 0 && result.blockers.length === 1 && result.blockers[0].code === "no_valid_phone");
  const eligiblePreflightResults = preflightResults.filter((result) => {
    const homework = result.video_makeup_homework_preview;
    if (homework && (!videoHomeworkOnly || reviewPendingSend) && homework.recipients.length === 0
      && homework.excluded.length === videoHomeworkStudentIds.length) return false;
    return !skippedPhoneResults.includes(result);
  });
  const ordinaryPhoneExclusions = skippedPhoneResults.filter((result) => !result.video_makeup_homework_preview)
    .map((result) => `${formatSendTargetLabel(result.send_to)} 번호 없음 ${result.recipient.skipped_no_phone}건 제외`);
  const videoHomeworkPhoneExclusions = preflightResults.flatMap((result) => {
    const count = result.recipient.skipped_no_phone;
    return result.video_makeup_homework_preview && count > 0
      ? [`${formatSendTargetLabel(result.send_to)} 번호 없음 ${count}건 제외`]
      : [];
  });
  const apiPreflightBlockers = eligiblePreflightResults.flatMap((result) => result.blockers);
  const preflightWarnings = [
    ...ordinaryPhoneExclusions.map((detail) => ({ code: "missing_phone", title: "전화번호 없음", detail })),
    ...preflightResults.flatMap((result) => result.warnings),
  ];
  const preflightRecipientStats = preflightResults.reduce(
    (acc, result) => {
      acc.validPhone += result.recipient.valid_phone;
      acc.skippedNoPhone += result.recipient.skipped_no_phone;
      acc.duplicates += result.recipient.duplicate_phone;
      acc.invalidOrDeleted += result.recipient.invalid_or_deleted;
      return acc;
    },
    { validPhone: 0, skippedNoPhone: 0, duplicates: 0, invalidOrDeleted: 0 },
  );
  const remainingThisHour = preflightResults[0]?.limits.remaining_this_hour ?? null;
  const aggregatePreflightBlockers: SendPreflightIssue[] =
    preflightResults.length === expectedPreflightCount
    && !scheduledSendAtIso
    && remainingThisHour != null
    && preflightRecipientStats.validPhone > remainingThisHour
      ? [{
          code: "hourly_limit_total",
          title: "시간당 발송 한도 초과",
          detail: `이번 발송은 총 ${preflightRecipientStats.validPhone.toLocaleString()}건입니다. 최근 1시간 기준 ${remainingThisHour.toLocaleString()}건만 추가 발송할 수 있습니다.`,
        }]
      : [];
  const preflightBlockers = [...apiPreflightBlockers, ...aggregatePreflightBlockers];
  const preflightPreviewReady =
    preflightResults.length === expectedPreflightCount
    && preflightResults.every((result, index) =>
      (!reviewedPayloads[index]?.video_makeup_homework || Boolean(result.video_makeup_homework_preview))
      && (!eligiblePreflightResults.includes(result) || (
        (!reviewedPayloads[index]?.video_makeup_homework || Boolean(result.video_makeup_homework_preview?.fingerprint))
        &&
        Array.isArray(result.preview_recipients)
        && result.preview_recipients.length === result.recipient.resolved
        && result.preview_recipients.every((recipient) => recipient.full_message_body.trim())
      )),
    );
  const preflightReady = !frontendReady
    || (
      !preflightLoading
      && !preflightError
      && preflightResultKey === preflightKey
      && preflightResults.length === expectedPreflightCount
    );
  const preflightChecking = frontendReady
    && !preflightError
    && (
      preflightLoading
      || preflightResultKey !== preflightKey
      || preflightResults.length !== expectedPreflightCount
    );
  const canSend = frontendReady
    && !sending
    && !savingTemplate
    && !templateCreateAttempt
    && (!sendAttempt || reviewPendingSend || (!videoHomeworkAttempt && !attemptMatchesDraft))
    && preflightReady
    && preflightPreviewReady
    && eligiblePreflightResults.length > 0
    && preflightBlockers.length === 0;


  const blocks = useMemo(() => getBlocksForCategory(effectiveBlockCategory), [effectiveBlockCategory]);

  useEffect(() => {
    setVideoHomeworkSummary(undefined);
    setVideoHomeworkSummaryLoading(false);
    setVideoHomeworkSummaryError(null);
    // A teacher can check assignments while the score draft is still empty.
    if (!open || !includeVideoHomework || frontendReady || sending || videoHomeworkAttempt || !sendTargetKey || scheduleError) return;
    const controller = new AbortController();
    const { signal } = controller;
    setVideoHomeworkSummaryLoading(true);
    void preflightSendMessage(videoHomeworkPayload(sendTargetKey.startsWith("parent") ? "parent" : "student"), signal)
      .then((result) => {
        if (signal.aborted) return;
        if (!result.video_makeup_homework_preview) throw new Error("과제 배정 정보를 받지 못했습니다.");
        setVideoHomeworkSummary(result.video_makeup_homework_preview);
      })
      .catch((error: unknown) => {
        if (!signal.aborted) setVideoHomeworkSummaryError(extractApiError(error, "과제 배정을 확인하지 못했습니다."));
      })
      .finally(() => { if (!signal.aborted) setVideoHomeworkSummaryLoading(false); });
    return () => controller.abort();
  }, [frontendReady, includeVideoHomework, open, preflightRetry, scheduleError, sendTargetKey, sending, videoHomeworkAttempt, videoHomeworkPayload]);

  useEffect(() => {
    if (!open || !frontendReady || sending || (videoHomeworkAttempt && !reviewPendingSend)) {
      setPreflightResults([]);
      setPreflightResultKey("");
      setPreflightLoading(false);
      setPreflightError(null);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    setPreflightLoading(true);
    setPreflightResults([]);
    setPreflightError(null);

    const timer = window.setTimeout(async () => {
      try {
        const results = await Promise.all(
          reviewedPayloads.map((payload) => preflightSendMessage(payload, signal)),
        );
        if (signal.aborted) return;
        if (sessionId && results.some(result => result.blockers.some(issue => issue.code === "grade_homework_review_changed"))) {
          void queryClient.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sessionId) });
        }
        setPreflightResults(results);
        setPreflightResultKey(preflightKey);
      } catch (error: unknown) {
        if (signal.aborted) return;
        setPreflightResults([]);
        setPreflightResultKey("");
        setPreflightError(extractApiError(error, "발송 가능 여부를 확인하지 못했습니다."));
      } finally {
        if (!signal.aborted) setPreflightLoading(false);
      }
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [frontendReady, open, preflightKey, preflightRetry, queryClient, reviewedPayloads, reviewPendingSend, sending, sessionId, videoHomeworkAttempt]);

  // 양식 선택 팝업의 정보 블록 예시에만 사용한다. 발송 문구는 서버 preflight가 조립한다.
  const getPreviewData = useCallback((currentBody: string): Record<string, string> => {
    const perStudent = recomputePerStudentVarsRef?.current?.(currentBody) ?? alimtalkExtraVarsPerStudent;
    const firstStudent = perStudent?.[studentIds[0]];
    return {
      ...alimtalkExtraVars,
      ...firstStudent,
      학원명: academyName,
      학원이름: academyName,
    };
  }, [academyName, alimtalkExtraVars, alimtalkExtraVarsPerStudent, recomputePerStudentVarsRef, studentIds]);
  const previewData = useMemo(() => getPreviewData(body), [getPreviewData, body]);
  const activeAlimtalkType = resolveManualAlimtalkTemplateType(
    effectiveBlockCategory,
    selectedTemplate?.category,
    selectedTemplate?.name ?? selectedPreset?.name ?? "",
    alimtalkExtraVars,
  );
  const activeAlimtalkLabel = getAlimtalkTemplateLabel(activeAlimtalkType);
  const serverPreviewRecipients = useMemo(() => {
    const merged = new Map<number, ConfirmPreviewRecipient>();
    for (const result of preflightResults) {
      for (const recipient of result.preview_recipients ?? []) {
        const next: ConfirmPreviewRecipient = {
          studentId: recipient.student_id,
          studentName: recipient.student_name,
          targetPhones: result.video_makeup_homework_preview && recipient.excluded
            ? [] : [{ sendTo: result.send_to, phone: recipient.phone, excluded: recipient.excluded, reason: recipient.exclude_reason }],
          excluded: recipient.excluded,
          fullMessageBody: recipient.full_message_body,
          videoHomework: Boolean(result.video_makeup_homework_preview),
        };
        const existing = merged.get(next.studentId);
        if (!existing) {
          merged.set(next.studentId, next);
          continue;
        }
        const targetPhones = [
          ...existing.targetPhones.filter(({ sendTo }) => sendTo !== result.send_to),
          ...next.targetPhones,
        ];
        merged.set(
          next.studentId,
          existing.excluded && !next.excluded
            ? { ...next, targetPhones }
            : { ...existing, targetPhones },
        );
      }
    }
    return [...studentIds, ...videoHomeworkStudentIds]
      .map((studentId) => merged.get(studentId))
      .filter((recipient): recipient is ConfirmPreviewRecipient => Boolean(recipient));
  }, [preflightResults, studentIds, videoHomeworkStudentIds]);
  const confirmSendableRecipients = serverPreviewRecipients.filter((recipient) => !recipient.excluded);
  const inlinePreviewRecipient =
    preflightResultKey === preflightKey && preflightPreviewReady && !preflightLoading && !preflightError
      ? confirmSendableRecipients[0] ?? null
      : null;
  const confirmGroupRecipients = confirmSendableRecipients.filter((recipient) => recipient.videoHomework === confirmVideoHomework);
  const confirmGroupResults = preflightResults.filter((result) => Boolean(result.video_makeup_homework_preview) === confirmVideoHomework);
  const confirmExcludedCount = serverPreviewRecipients.filter((recipient) => recipient.videoHomework === confirmVideoHomework && recipient.excluded).length;
  const validParentCount = confirmGroupResults.find((result) => result.send_to === "parent")?.recipient.valid_phone ?? 0;
  const validStudentCount = confirmGroupResults.find((result) => result.send_to === "student")?.recipient.valid_phone ?? 0;
  const hasVideoHomeworkToConfirm = confirmSendableRecipients.some((recipient) => recipient.videoHomework);
  const confirmPreviewRecipient =
    confirmGroupRecipients.find((recipient) => recipient.studentId === confirmPreviewStudentId)
    ?? confirmGroupRecipients[0]
    ?? null;
  const confirmHomeworkTitles = confirmVideoHomework
    ? videoHomeworkPreview?.recipients.find((recipient) => recipient.student_id === confirmPreviewRecipient?.studentId)?.homework_titles
    : undefined;
  const confirmTemplate = confirmGroupResults.find((result) => result.template.ok)?.template;
  const pendingReviewIssue = reviewPendingSend
    ? preflightError || preflightBlockers[0]?.detail || preflightBlockers[0]?.title
    : null;

  const [showConfirm, setShowConfirm] = useState(false);
  const [confirmFullMessage, setConfirmFullMessage] = useState(false);
  const confirmMessageId = useId();
  const confirmDialogRef = useRef<HTMLDivElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!showConfirm) return undefined;
    confirmReturnFocusRef.current = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => {
      confirmDialogRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      confirmReturnFocusRef.current?.focus();
    };
  }, [showConfirm]);

  // ─── Reset on open ───
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    const initialDisplayBody = prepareEditorBody(initialBody ?? "");
    setScoreBlockSource(initialBody ?? "");
    currentDraftRef.current = {
      body: initialDisplayBody,
      selectedTemplateId: initialTemplateId ?? null,
      selectedPresetId: null,
      alimtalkFreeForm: Boolean(initialBody && !initialTemplateId),
    };
    setTemplatesError(null);
    setTemplateCreateAttempt(null);
    setTemplateVersion(initialTemplateId ? initialTemplateUpdatedAt : undefined);
    setTemplateConflict(null);
    setSubject("");
    setSubjectSnapshot("");
    setBody(initialDisplayBody);
    setSelectedTemplateId(initialTemplateId ?? null);
    setSelectedPresetId(null);
    setSendToParent(!studentFirst);
    setSendToStudent(true);
    setShowSaveForm(false);
    setSaveAsDefault(false);
    setShowVarPalette(blockCategory === "grades");
    setSaveTemplateName("");
    setShowPickerModal(false);
    setManualEnvelopeCategory(categoryHasSolapiEnvelope(blockCategory) ? blockCategory : "attendance");
    setAlimtalkFreeForm(Boolean(initialBody && !initialTemplateId));
    setTemplateBodySnapshot(initialBody ? initialDisplayBody : null);
    setShowConfirm(false);
    setSendTiming("now");
    setScheduledAt(defaultScheduledLocalValue());
    setPreflightResults([]);
    setPreflightResultKey("");
    setPreflightLoading(false);
    setPreflightError(null);
    setPreflightRetry(0);
    setConfirmPreviewStudentId(null);
    setConfirmRecipientsExpanded(false);
    setIncludeVideoHomework(false);
    setConfirmVideoHomework(false);
    setReviewPendingSend(false);
    sendingRef.current = false;
    setSendAttempt(null);
    setSendAttemptError(null);
  }, [open, blockCategory, initialBody, initialTemplateId, initialTemplateUpdatedAt, prepareEditorBody, studentFirst]);

  // Fetch saved content independently from the approved delivery envelope.
  useEffect(() => {
    if (!open || videoHomeworkOnly) return;
    let cancelled = false;
    setTemplatesError(null);
    const request = templateListRequestRef.current ?? fetchMessageTemplates().finally(() => {
      templateListRequestRef.current = null;
    });
    templateListRequestRef.current = request;
    request.then((list) => {
      if (cancelled) return;
      setTemplates(list);
      const draft = currentDraftRef.current;
      if (draft.selectedTemplateId) {
        // Background list refreshes must not advance the version of an edited draft.
        const initialTemplate = list.find(template => template.id === draft.selectedTemplateId);
        setTemplateVersion(current => current ?? initialTemplate?.updated_at);
      }
      // Only an explicitly designated user default may initialize a blank draft.
      // Missing/deleted content stays empty; approved envelopes are never editor content.
      if (!draft.selectedTemplateId && !draft.selectedPresetId && !draft.body && !draft.alimtalkFreeForm) {
        const match = list.find(t => !isSystemTpl(t) && t.is_user_default && t.category === toPersistedTemplateCategory(effectiveBlockCategory));
        if (match) {
          const nextBody = prepareEditorBody(match.body);
          setScoreBlockSource(match.body);
          setSelectedTemplateId(match.id);
          setBody(nextBody);
          setTemplateBodySnapshot(nextBody);
          setTemplateVersion(match.updated_at);
          setSubject(match.subject ?? "");
          setSubjectSnapshot(match.subject ?? "");
          setAlimtalkFreeForm(false);
        }
      }
    }).catch((error: unknown) => {
      if (!cancelled) setTemplatesError(extractApiError(error, "저장 문구를 불러오지 못했습니다."));
    });
    return () => { cancelled = true; };
  }, [open, effectiveBlockCategory, templatesRetry, prepareEditorBody, videoHomeworkOnly]);

  const hasDraftChanges = body !== (selectedTemplateConflict
    ? prepareEditorBody(selectedTemplateConflict.body) : templateBodySnapshot ?? "")
    || subject !== (selectedTemplateConflict?.subject ?? subjectSnapshot);
  const confirmDiscardDraft = useCallback(async (replacing = false, viewingResult = false) => {
    if (sendingRef.current || templateMutationRef.current || discardConfirmPendingRef.current) return false;
    const unresolvedAttempt = !viewingResult && sendAttempt != null && !sendAttempt.completed;
    const unresolvedTemplate = templateCreateAttempt !== null;
    if (!hasDraftChanges && !unresolvedAttempt && !unresolvedTemplate) return true;
    discardConfirmPendingRef.current = true;
    try {
      const accepted = await confirm({
        title: unresolvedAttempt ? "발송 결과 확인 전 나갈까요?" : unresolvedTemplate ? "문구 저장 결과 확인 전 나갈까요?" : replacing ? "작성한 문구를 바꿀까요?" : "작성한 문구를 닫을까요?",
        message: unresolvedAttempt
          ? "이미 접수된 대상이 있을 수 있습니다. 취소한 뒤 ‘이번 발송 결과 보기’ 또는 ‘같은 요청으로 재시도’를 이용해 주세요. 그대로 나가면 이 창의 재시도 정보가 사라지며 새 발송은 중복 접수될 수 있습니다."
          : unresolvedTemplate ? "문구는 이미 저장됐을 수 있습니다. ‘저장 확인·재시도’로 결과를 확인해 주세요. 확인하지 않고 나가면 같은 내용으로 새로 저장할 때 문구가 중복될 수 있습니다."
          : replacing ? "저장하지 않은 수정 내용은 사라집니다. 선택한 문구로 바꿀까요?" : "저장하지 않은 수정 내용은 사라집니다.",
        confirmText: unresolvedAttempt || unresolvedTemplate ? "결과 미확인 상태로 나가기" : replacing ? "수정 내용 버리고 바꾸기" : "수정 내용 버리고 닫기",
        cancelText: unresolvedAttempt || unresolvedTemplate ? "돌아가서 확인" : "계속 편집",
        danger: true,
      });
      if (accepted && unresolvedTemplate) setTemplateCreateAttempt(null);
      return accepted;
    } finally { discardConfirmPendingRef.current = false; }
  }, [confirm, hasDraftChanges, sendAttempt, templateCreateAttempt]);
  const requestClose = async () => {
    if (await confirmDiscardDraft()) onClose();
  };

  // ─── Actions ───
  const beginTemplateMutation = (creating = false) => {
    // A ref also rejects a second click before React commits the busy state.
    if (sendingRef.current || templateMutationRef.current || (!creating && templateCreateAttempt)) return false;
    templateMutationRef.current = true;
    setSavingTemplate(true);
    return true;
  };
  const finishTemplateMutation = () => {
    templateMutationRef.current = false;
    setSavingTemplate(false);
  };
  const insertBlock = useCallback((insertText: string) => {
    setScoreBlockSource(source => `${source}\n${insertText}`);
    setAlimtalkFreeForm(true);
    bodyEditorRef.current?.insert(prepareEditorBody(insertText));
  }, [prepareEditorBody]);

  const selectTemplate = useCallback(async (t: MessageTemplateItem) => {
    if (!await confirmDiscardDraft(true)) return;
    const nextBody = prepareEditorBody(t.body ?? "");
    // Reuse the text in the score envelope. Updates/default changes must never target a different category.
    const copyForGrades = effectiveBlockCategory === "grades" && t.category !== "grades" && !isSystemTpl(t);
    setScoreBlockSource(t.body ?? "");
    setSelectedTemplateId(copyForGrades ? null : t.id);
    setSelectedPresetId(null);
    setSubject(t.subject ?? "");
    setSubjectSnapshot(t.subject ?? "");
    setBody(nextBody);
    setTemplateBodySnapshot(nextBody);
    setTemplateVersion(copyForGrades ? undefined : t.updated_at);
    setTemplateConflict(null);
    setTemplates(previous => previous.map(template => template.id === t.id ? t : template));
    setAlimtalkFreeForm(copyForGrades);
    setSaveAsDefault(false);
    setShowSaveForm(false);
  }, [confirmDiscardDraft, effectiveBlockCategory, prepareEditorBody]);

  const selectPreset = useCallback(async (preset: ProvidedTemplatePreset) => {
    if (!await confirmDiscardDraft(true)) return;
    setSelectedTemplateId(null);
    setTemplateVersion(undefined);
    setTemplateConflict(null);
    setSelectedPresetId(preset.id);
    setSubject("");
    setSubjectSnapshot("");
    setBody(preset.body);
    setScoreBlockSource(preset.body);
    setTemplateBodySnapshot(preset.body);
    setAlimtalkFreeForm(false);
  }, [confirmDiscardDraft]);

  const selectFreeForm = useCallback(async () => {
    if (!await confirmDiscardDraft(true)) return;
    setSelectedTemplateId(null);
    setTemplateVersion(undefined);
    setTemplateConflict(null);
    setSelectedPresetId(null);
    setBody("");
    setSubject("");
    setSubjectSnapshot("");
    setTemplateBodySnapshot(null);
    setScoreBlockSource("");
    setAlimtalkFreeForm(true);
  }, [confirmDiscardDraft]);

  const selectEnvelopeCategory = useCallback(async (category: TemplateCategory) => {
    if (!await confirmDiscardDraft(true)) return;
    setManualEnvelopeCategory(category);
    setSelectedTemplateId(null);
    setTemplateVersion(undefined);
    setTemplateConflict(null);
    setSubject("");
    setSubjectSnapshot("");
    setSelectedPresetId(null);
    setBody("");
    setTemplateBodySnapshot(null);
    setScoreBlockSource("");
    setAlimtalkFreeForm(true);
  }, [confirmDiscardDraft]);

  const handleSaveTemplate = async () => {
    if (!saveTemplateName.trim() || !body.trim() || !beginTemplateMutation(true)) return;
    const attempt = templateCreateAttempt ?? {
      payload: {
        category: toPersistedTemplateCategory(effectiveBlockCategory),
        name: saveTemplateName.trim(), subject: subject || "", body: persistedBody,
        client_request_id: createRandomUuid(),
      },
      makeDefault: effectiveBlockCategory === "grades" && saveAsDefault,
    };
    setTemplateCreateAttempt(attempt);
    try {
      const created = await createMessageTemplate(attempt.payload);
      setTemplateCreateAttempt(null);
      let saved = created;
      let defaultFailed = false;
      // The server compares normalized creation fields with the current row.
      // Trimming accepted input is not evidence of another staff member's edit.
      const changedSinceCreate = created.creation_content_changed === true;
      if (attempt.makeDefault && !changedSinceCreate) {
        try {
          saved = await setTemplateDefault(created.id, true);
        } catch {
          defaultFailed = true;
        }
      }
      setTemplates((prev) => [saved, ...prev.filter(template => template.id !== saved.id).map((template) => (
        saved.is_user_default && template.category === saved.category
          ? { ...template, is_user_default: false }
          : template
      ))]);
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
      setSelectedTemplateId(saved.id);
      setSelectedPresetId(null);
      setTemplateBodySnapshot(prepareEditorBody(saved.body));
      setScoreBlockSource(saved.body);
      if (!changedSinceCreate) setBody(prepareEditorBody(saved.body));
      setTemplateVersion(saved.updated_at);
      setTemplateConflict(changedSinceCreate ? saved : null);
      setSubject(saved.subject ?? "");
      setSubjectSnapshot(saved.subject ?? "");
      if (changedSinceCreate) {
        feedback.error("문구는 저장됐으며 이후 다른 직원이 수정했습니다. 최신 문구와 내 초안을 확인해 주세요.");
      } else if (defaultFailed) {
        feedback.error(`"${saved.name}" 문구는 저장됐지만 기본 지정에 실패했습니다. 기본으로 사용을 다시 눌러 주세요.`);
      } else {
        feedback.success(attempt.makeDefault
          ? `"${saved.name}" 안내문이 성적 알림톡 기본 안내문으로 저장되었습니다.`
          : `"${saved.name}" 문구가 저장되었습니다.`);
      }
      setShowSaveForm(false);
      setSaveTemplateName("");
    } catch (error) {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (status && status >= 400 && status < 500 && status !== 408) {
        setTemplateCreateAttempt(null);
        feedback.error(extractApiError(error, "문구 저장에 실패했습니다."));
      } else {
        feedback.error("저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.");
      }
    } finally {
      finishTemplateMutation();
    }
  };

  const cancelTemplateSave = async () => {
    if (templateCreateAttempt && !await confirmDiscardDraft()) return;
    setShowSaveForm(false);
  };

  const saveSelectedTemplate = async () => {
    if (!selectedTemplate) return null;
    if (selectedTemplateConflict && !await confirm({
      title: "현재 초안으로 저장할까요?",
      message: "다른 직원이 저장한 최신 문구가 현재 초안으로 바뀝니다. 아래에 표시된 최신 문구의 내용을 필요한 만큼 반영했는지 확인해 주세요.",
      confirmText: "이 초안 저장", cancelText: "계속 편집",
    })) return null;
    const updated = await updateMessageTemplate(selectedTemplate.id, {
      body: persistedBody, expected_updated_at: selectedTemplateConflict?.updated_at ?? templateVersion,
    });
    setTemplates(previous => previous.map(template => template.id === updated.id ? updated : template));
    setTemplateBodySnapshot(prepareEditorBody(updated.body));
    setScoreBlockSource(updated.body);
    setSubject(updated.subject ?? "");
    setSubjectSnapshot(updated.subject ?? "");
    setTemplateVersion(updated.updated_at);
    setTemplateConflict(null);
    void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
    void queryClient.invalidateQueries({ queryKey: messageQueryKeys.autoSend });
    return updated;
  };

  const reportTemplateSaveError = (error: unknown, fallback: string) => {
    const data = isAxiosError(error) && error.response?.status === 409 ? error.response.data : null;
    if (data?.code === "template_conflict" && data.current_template?.id === selectedTemplateId
      && typeof data.current_template.body === "string" && typeof data.current_template.updated_at === "string") {
      setTemplateConflict(data.current_template as MessageTemplateItem);
      feedback.error("다른 직원이 문구를 수정했습니다. 내 초안은 유지됩니다.");
      return;
    }
    feedback.error(fallback);
  };

  const handleUpdateTemplate = async () => {
    if (!selectedTemplate || isSystemTpl(selectedTemplate) || !body.trim() || !beginTemplateMutation()) return;
    try {
      const updated = await saveSelectedTemplate();
      if (updated) feedback.success(`"${updated.name}" 문구가 업데이트되었습니다.`);
    } catch (error) {
      reportTemplateSaveError(error, "문구 업데이트에 실패했습니다.");
    } finally {
      finishTemplateMutation();
    }
  };

  const handleSetDefault = async (id: number) => {
    const target = templates.find(template => template.id === id);
    if (!target || !beginTemplateMutation()) return;
    // Preserve click intent if a committed response is lost and the user retries.
    const desired = !target.is_user_default;
    try {
      if (id === selectedTemplate?.id && bodyModified) {
        if (!await saveSelectedTemplate()) return;
      }
      const updated = await setTemplateDefault(id, desired);
      setTemplates((prev) => prev.map((t) => {
        if (t.id === id) return updated;
        if (updated.is_user_default && t.category === updated.category && t.is_user_default && t.id !== id) {
          return { ...t, is_user_default: false };
        }
        return t;
      }));
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
      feedback.success(updated.is_user_default ? `"${updated.name}" 을(를) 기본 문구로 지정했습니다.` : "기본 문구 지정을 해제했습니다.");
    } catch (error) {
      reportTemplateSaveError(error, "기본 문구 지정에 실패했습니다.");
    } finally {
      finishTemplateMutation();
    }
  };

  const handleRenameTemplate = async (id: number, name: string) => {
    const target = templates.find(template => template.id === id);
    if (!target || isSystemTpl(target) || target.category !== "grades") throw new Error("이 성적 안내문의 이름을 변경할 수 없습니다.");
    if (!beginTemplateMutation()) throw new Error("저장 중입니다. 잠시 후 다시 시도해 주세요.");
    try {
      const updated = await updateMessageTemplate(id, { name, expected_updated_at: target.updated_at });
      setTemplates(previous => previous.map(template => template.id === id ? updated : template));
      // A name-only edit must never acknowledge an unseen body revision.
      if (selectedTemplateId === id && updated.body === target.body && updated.subject === target.subject) {
        if (templateVersion === target.updated_at) setTemplateVersion(updated.updated_at);
        setTemplateConflict(previous => previous?.id === id && previous.updated_at === target.updated_at ? updated : previous);
      }
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.autoSend });
      feedback.success(`"${updated.name}" 이름으로 변경했습니다.`);
    } catch (error) {
      const data = isAxiosError(error) && error.response?.status === 409 ? error.response.data : null;
      if (data?.code === "template_conflict" && data.current_template?.id === id
        && typeof data.current_template.body === "string" && typeof data.current_template.updated_at === "string") {
        const current = data.current_template as MessageTemplateItem;
        setTemplates(previous => previous.map(template => template.id === id ? current : template));
        if (selectedTemplateId === id) setTemplateConflict(current);
        throw new Error(`다른 직원이 문구를 변경했습니다. 현재 이름은 "${current.name}"입니다. 입력한 이름으로 바꾸려면 다시 저장해 주세요.`);
      }
      throw new Error(extractApiError(error, "이름 변경을 확인하지 못했습니다. 입력한 이름을 유지했으니 다시 저장해 주세요."));
    } finally {
      finishTemplateMutation();
    }
  };

  const handleDuplicate = async (id: number) => {
    if (!beginTemplateMutation()) return;
    try {
      const dup = await duplicateMessageTemplate(id);
      setTemplates((prev) => [dup, ...prev]);
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
      feedback.success(`"${dup.name}" 문구가 복제되었습니다.`);
    } catch {
      feedback.error("문구 복제에 실패했습니다.");
    } finally {
      finishTemplateMutation();
    }
  };

  const handleDeleteTemplate = async (id: number) => {
    if (sendingRef.current || templateMutationRef.current) return;
    const target = templates.find((t) => t.id === id);
    if (!target) return;
    const ok = await confirm({
      title: "문구 삭제",
      message: `"${target.name}" 문구를 삭제할까요? 삭제하면 복구할 수 없습니다.`,
      confirmText: "삭제",
      cancelText: "취소",
      danger: true,
    });
    if (!ok || !beginTemplateMutation()) return;
    try {
      await deleteMessageTemplate(id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.templates });
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.autoSend });
      void queryClient.invalidateQueries({ queryKey: messageQueryKeys.suppressedDefaults });
      if (selectedTemplateId === id) {
        setSelectedTemplateId(null);
        setSelectedPresetId(null);
        setBody("");
        setSubject("");
        setSubjectSnapshot("");
        setTemplateBodySnapshot(null);
        setScoreBlockSource("");
        setTemplateVersion(undefined);
        setTemplateConflict(null);
        setAlimtalkFreeForm(true);
      }
      feedback.success("문구가 삭제되었습니다.");
    } catch {
      feedback.error("문구 삭제에 실패했습니다.");
    } finally {
      finishTemplateMutation();
    }
  };

  const requestSend = () => {
    if (!canSend || showConfirm || templateMutationRef.current) return;
    const startsWithVideoHomework = confirmSendableRecipients.every((recipient) => recipient.videoHomework);
    setConfirmVideoHomework(startsWithVideoHomework);
    setInspectedVideoHomework(startsWithVideoHomework);
    setConfirmPreviewStudentId(null);
    setConfirmRecipientsExpanded(false);
    setConfirmFullMessage(false);
    setShowConfirm(true);
  };

  const viewRequestResult = (requestId: string) => {
    navigate(`/workspace/message/log?request_id=${encodeURIComponent(requestId)}`);
  };

  const handleSend = async (retryAttempt = false) => {
    if (sendingRef.current || templateMutationRef.current || (retryAttempt ? !canRetryAttempt : !canSend)) return;
    const gradeRequestId = retryAttempt ? "" : createRandomUuid();
    const confirmedPayloads = retryAttempt ? [] : reviewedPayloads.flatMap((payload, index) => eligiblePreflightResults.includes(preflightResults[index]) ? [{
      ...payload,
      client_request_id: payload.video_makeup_homework ? createRandomUuid() : gradeRequestId,
      ...(payload.video_makeup_homework
        ? { video_makeup_homework_fingerprint: preflightResults[index]?.video_makeup_homework_preview?.fingerprint ?? undefined }
        : {}),
    }] : []);
    const responses = reviewPendingSend ? [...(sendAttempt?.responses ?? [])] : [];
    const attempt: SendAttempt = retryAttempt && sendAttempt ? sendAttempt : {
      draftKey: preflightKey,
      skippedBeforeSend: (reviewPendingSend ? sendAttempt?.skippedBeforeSend ?? 0 : 0)
        + skippedPhoneResults.reduce((count, result) => count + result.recipient.skipped_no_phone, 0),
      payloads: [...(sendAttempt?.payloads.slice(0, responses.length) ?? []), ...confirmedPayloads],
      responses,
      completed: false,
    };
    const requestId = attempt.payloads[0].client_request_id;
    setSendAttempt(attempt);
    setReviewPendingSend(false);
    setSendAttemptError(null);
    sendingRef.current = true;
    setSending(true);
    setShowConfirm(false);
    const taskId = `msg-${requestId}-${Date.now()}`;
    asyncStatusStore.addWorkerJob(sendTiming === "scheduled" ? "알림톡 예약 접수" : "알림톡 발송 접수", taskId, "messaging");
    const received = [...attempt.responses];
    const accepted = (result: SendAttempt["responses"][number]) => result.accepted_count ?? ((result.enqueued ?? 0) + (result.scheduled ?? 0));
    let totalAccepted = received.reduce((count, result) => count + accepted(result), 0);
    let totalScheduled = received.reduce((count, result) => count + (result.scheduled ?? 0), 0);
    let totalSkipped = received.reduce((count, result) => count + (result.skipped_no_phone ?? 0), attempt.skippedBeforeSend);
    let totalEnqueueFailed = received.reduce((count, result) => count + (result.enqueue_failed ?? 0), 0);
    try {
      await runTrackedTask("messaging.alimtalk.request", async () => {
        for (const payload of attempt.payloads.slice(received.length)) {
          const res = await sendMessage(payload);
          if (res.request_id && res.request_id !== payload.client_request_id) {
            throw new Error("발송 응답을 이번 요청과 연결하지 못했습니다.");
          }
          received.push(res);
          totalAccepted += accepted(res);
          totalScheduled += res.scheduled ?? 0;
          totalSkipped += res.skipped_no_phone ?? 0;
          totalEnqueueFailed += res.enqueue_failed ?? 0;
          asyncStatusStore.updateProgress(taskId, Math.round((received.length / attempt.payloads.length) * 90));
        }
      });

      if (totalAccepted === 0) {
        const detail = totalSkipped > 0
          ? "전화번호가 없어 접수할 수 있는 대상이 없습니다."
          : "발송 접수가 확인되지 않았습니다. 이번 발송 결과를 확인해 주세요.";
        setSendAttemptError(detail);
        setSendAttempt({ ...attempt, responses: received, completed: true });
        feedback.warning(detail);
        asyncStatusStore.completeTask(taskId, "error", "발송 접수 미확인");
        return;
      }
      setSendAttempt({ ...attempt, responses: received, completed: true });
      const targetKinds = new Set(attempt.payloads.map((payload) => payload.send_to));
      const sendToLabel = targetKinds.size === 2 ? "학부모·학생" : formatSendTargetLabel(attempt.payloads[0].send_to);
      const sentVideoHomework = attempt.payloads.some((payload) => payload.video_makeup_homework);
      const actionLabel = sendTiming === "scheduled"
        ? `${formatScheduleLabel(scheduledSendAtIso)} 예약 접수` : "발송 접수";
      const notes = [
        ...([false, true].flatMap((videoHomework) => {
          if (!sentVideoHomework) return [];
          const count = received.reduce((sum, result, index) => sum + (
            Boolean(attempt.payloads[index]?.video_makeup_homework) === videoHomework ? accepted(result) : 0
          ), 0);
          return count > 0 ? [`${videoHomework ? "과제 안내" : "수업결과"} ${count}건`] : [];
        })),
        totalScheduled > 0 ? `처리 대기 ${totalScheduled}건` : "",
        totalEnqueueFailed > 0 ? `처리 재확인 ${totalEnqueueFailed}건` : "",
        totalSkipped > 0 ? `전화번호 없음 ${totalSkipped}건 제외` : "",
        "실제 수신 여부는 아직 확인되지 않았습니다.",
      ].filter(Boolean).join(" · ");
      feedback.successWithAction({
        message: `${sendToLabel} 알림톡 ${totalAccepted}건 ${actionLabel}`,
        description: notes,
        action: {
          label: sentVideoHomework ? "발송 내역 보기" : "이번 발송 결과 보기",
          onClick: () => sentVideoHomework ? navigate("/workspace/message/log") : viewRequestResult(requestId),
        },
      });
      asyncStatusStore.setTaskLabel(taskId, `${sendToLabel} 알림톡 ${totalAccepted}건 접수`);
      asyncStatusStore.completeTask(taskId, "success");
      onClose();
    } catch (error: unknown) {
      const detail = extractApiError(error, "발송 응답을 확인하지 못했습니다.");
      const errorData = isAxiosError<{ accepted_count?: number; request_id?: string; code?: string }>(error)
        ? error.response?.data : undefined;
      if (errorData?.code === "grade_homework_review_changed") {
        if (sessionId) void queryClient.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sessionId) });
        const prefix = totalAccepted > 0 ? `이미 접수된 ${totalAccepted}건을 제외하고 ` : "";
        feedback.warning(`과제 상태가 변경되었습니다. ${prefix}최신 성적표에서 대상과 발송 문구를 다시 확인해 주세요.`);
        asyncStatusStore.completeTask(taskId, "error", detail);
        onClose();
        return;
      }
      const pending = attempt.payloads[received.length];
      if (errorData?.request_id === pending?.client_request_id && typeof errorData?.accepted_count === "number") {
        totalAccepted += errorData.accepted_count;
      }
      setSendAttempt({ ...attempt, responses: attempt.payloads.some((payload) => payload.video_makeup_homework) ? received : [] });
      const assignmentChanged = pending?.video_makeup_homework
        && (errorData?.code === "video_makeup_homework_changed" || errorData?.code === "session_context_missing");
      if (assignmentChanged) {
        setReviewPendingSend(true);
        setPreflightResults([]);
        setPreflightResultKey("");
        setPreflightRetry((value) => value + 1);
      }
      const recovery = assignmentChanged
        ? "남은 과제 안내의 내용을 다시 확인해 주세요."
        : "응답이 끊긴 대상은 이미 접수됐을 수 있습니다. 이번 결과를 확인하거나 같은 요청으로 재시도해 주세요.";
      const notice = `${totalAccepted > 0 ? `확인된 접수 ${totalAccepted}건. ` : ""}${detail} ${recovery}`;
      setSendAttemptError(notice);
      feedback.warning(notice);
      asyncStatusStore.completeTask(taskId, "error", detail);
    } finally {
      queryClient.invalidateQueries({ queryKey: messageQueryKeys.info });
      queryClient.invalidateQueries({ queryKey: messageQueryKeys.log });
      queryClient.invalidateQueries({ queryKey: messageQueryKeys.scheduled });
      queryClient.invalidateQueries({ queryKey: messageQueryKeys.operationsStatus });
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (!open) return null;

  // ─── Labels ───
  const fallbackLabel = hasRecipients ? `선택한 학생 ${studentIds.length}명` : "수신자 없음";
  const rawLabel = recipientLabel ?? fallbackLabel;
  const labelParts = rawLabel.split(" — ");
  const labelContext = labelParts.length > 1 ? labelParts[0] : null;
  const labelName = labelParts.length > 1 ? labelParts.slice(1).join(" — ") : rawLabel;
  const domainLabel = TEMPLATE_CATEGORY_LABELS[effectiveBlockCategory] ?? "사용자";

  const sendButtonText = (() => {
    if (sending) return "발송 중…";
    if (sendToTargets.length === 0) return "받는 사람 선택 필요";
    return sendTiming === "scheduled" ? "예약할 내용 확인" : "보낼 내용 확인";
  })();

  const disableReason = (() => {
    if (!hasRecipients) return "수신자를 선택해 주세요";
    if (sendToTargets.length === 0) return "발송 대상을 선택해 주세요";
    if (!hasSelectedBodySource) return "문구를 선택하거나 직접 작성해 주세요";
    if (!videoHomeworkOnly && !body.trim()) return "본문을 입력해 주세요";
    if (scheduleError) return scheduleError;
    if (absent.length) return "이번 수업에 없는 항목을 바꾸거나 지워 주세요";
    if (chooseResult) return chooseResult.choices.length ? "안내할 결과를 선택해 주세요" : "이번 수업에 없는 항목을 지워 주세요";
    if (hasMissingVars) {
      const list = missingVarNames.map((n) => `#{${n}}`).join(", ");
      return `빠진 정보: ${list} — 본문에서 채워 주세요`;
    }
    if (hasQualityBlockers) return qualityBlockers[0]?.title ?? "문구 확인이 필요합니다";
    if (preflightChecking) return "발송 가능 여부 확인 중입니다";
    if (preflightError) return preflightError;
    if (preflightBlockers.length > 0) return preflightBlockers[0]?.detail || preflightBlockers[0]?.title || "발송 조건 확인 필요";
    if (reviewPendingSend && preflightReady && eligiblePreflightResults.length === 0) return "남은 과제 안내 대상이 없습니다.";
    if (preflightReady && !preflightPreviewReady) return "실제 카카오 미리보기를 준비하지 못했습니다. 잠시 후 다시 시도해 주세요";
    return null;
  })();

  // ─── Render ───
  const moveToSection = (section: HTMLElement | null) => {
    if (!section) return;
    section.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    section.focus({ preventScroll: true });
  };

  return (
    <>
    <AdminModal open={open} onClose={() => {
      if (showConfirm) setShowConfirm(false);
      else void requestClose();
    }} closeDisabled={sending || savingTemplate} width={videoHomeworkOnly ? MODAL_WIDTH.form : 1080} onEnterConfirm={requestSend} className="send-message-modal" noMinimize>
      <ModalHeader
        noIcon
        title={
          <div className="send-modal__title">
            <span>알림톡 발송</span>
            <Badge tone="primary" size="sm">{domainLabel}</Badge>
          </div>
        }
        description={
          videoHomeworkOnly ? "배정된 과제와 받는 사람을 확인한 뒤 발송하세요." : hasRecipients
            ? "안내문을 작성하고, 받는 사람에게 보일 내용을 확인한 뒤 발송하세요. 학생별 정보는 받는 사람에 맞게 바뀝니다."
            : "왼쪽에서 수신자를 먼저 선택해 주세요."
        }
      />

      <ModalBody>
        <nav className="send-modal__section-nav" aria-label="알림톡 작성 영역 이동">
          {!videoHomeworkOnly && <Button intent="secondary" size="sm" onClick={() => moveToSection(composerSectionRef.current)} aria-label="본문 편집으로 이동">본문 편집</Button>}
          <Button intent="secondary" size="sm" onClick={() => moveToSection(previewSectionRef.current)} aria-label="미리보기로 이동">미리보기</Button>
        </nav>
        <div className="send-modal__layout" data-score-editor={gradeNotice} data-video-homework-only={videoHomeworkOnly} inert={videoHomeworkAttempt}>

          {/* ═══ 좌측: 수신자 + 미리보기 (2 카드 통합) ═══ */}
          <div className="send-modal__left">
            {/* 카드 1 — 수신자 (대상 토글 + 일괄안내 + 적용양식 통합) */}
            <section className="send-modal__card send-modal__card--recipient">
              <div className="send-modal__card-label">수신자</div>
              {labelContext && (
                <div className="send-modal__recipient-context">{labelContext}</div>
              )}
              <div className="send-modal__recipient-name">{labelName}</div>
              {scoreUnavailableReason && (
                <div className="send-modal__score-unavailable">
                  <strong>수업결과는 발송할 수 없습니다.</strong>
                  <p>{scoreUnavailableReason.message}</p>
                  {scoreUnavailableReason.onExcludeUnentered && (
                    <Button
                      intent="secondary"
                      size="sm"
                      onClick={() => {
                        scoreUnavailableReason.onExcludeUnentered?.();
                        onClose();
                      }}
                    >
                      미입력 학생 선택 해제
                    </Button>
                  )}
                </div>
              )}

              {videoHomeworkStudentIds.length > 0 && (
                <div className="send-modal__video-homework">
                  {!videoHomeworkOnly && (
                    <label className="send-modal__check">
                      <input
                        type="checkbox"
                        checked={includeVideoHomework}
                        onChange={(event) => setIncludeVideoHomework(event.target.checked)}
                        disabled={videoHomeworkAttempt || sending || savingTemplate}
                      />
                      <span>영상 학생에게 과제 안내도 보내기</span>
                    </label>
                  )}
                  {!sendsVideoHomework && <p className="send-modal__preflight-muted">선택한 영상 학생 {videoHomeworkStudentIds.length}명은 수업결과 발송에서 제외됩니다.</p>}
                  {sendsVideoHomework && (
                    <div className="send-modal__video-homework-summary" aria-live="polite">
                      {videoHomeworkPreview ? (
                        <>
                          <strong>과제 안내 {videoHomeworkCount}명</strong>
                          {videoHomeworkTitles.length > 0 && <p>{videoHomeworkTitles.join(" · ")}</p>}
                          {unassignedVideoCount > 0 && <p>과제 미배정 {unassignedVideoCount}명 제외</p>}
                          {otherVideoExcludedCount > 0 && <p>출결 변경 {otherVideoExcludedCount}명 제외</p>}
                          {videoHomeworkPhoneExclusions.map((reason) => <p key={reason}>{reason}</p>)}
                        </>
                      ) : videoHomeworkSummaryError ? (
                        <div role="alert">
                          <p>{videoHomeworkSummaryError}</p>
                          <Button intent="ghost" size="sm" onClick={() => setPreflightRetry((retry) => retry + 1)}>다시 확인</Button>
                        </div>
                      ) : (
                        <p>{preflightChecking || videoHomeworkSummaryLoading ? "과제 배정을 확인 중입니다…" : "이 차시에 배정된 과제를 안내합니다."}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!hasRecipients && (
                <div className="send-modal__hint send-modal__hint--warn">
                  수신자를 선택한 뒤 발송해 주세요.
                </div>
              )}

              {/* 학부모/학생 대상 토글 (학생 모드일 때만) */}
              {hasRecipients && (
                <div className="send-modal__recipient-targets">
                  {studentFirst ? <>
                    <label className="send-modal__check">
                      <input type="radio" name="contact-role" checked={sendToStudent} onChange={() => {
                        setSendToStudent(true); setSendToParent(false);
                      }} disabled={videoHomeworkAttempt || sending || savingTemplate} />
                      <span>학생</span>
                    </label>
                    <label className="send-modal__check">
                      <input type="radio" name="contact-role" checked={sendToParent} onChange={() => {
                        setSendToStudent(false); setSendToParent(true);
                      }} disabled={videoHomeworkAttempt || sending || savingTemplate} />
                      <span>학부모</span>
                    </label>
                    <span>{sendToStudent ? "휴대폰이 없는 학생은 학부모가 대신 받습니다." : "학부모에게만 보냅니다."}</span>
                  </> : <>
                  <label className="send-modal__check">
                    <input type="checkbox" checked={sendToParent} onChange={(e) => setSendToParent(e.target.checked)} disabled={videoHomeworkAttempt || sending || savingTemplate} />
                    <span>학부모</span>
                  </label>
                  <label className="send-modal__check">
                    <input type="checkbox" checked={sendToStudent} onChange={(e) => setSendToStudent(e.target.checked)} disabled={videoHomeworkAttempt || sending || savingTemplate} />
                    <span>학생</span>
                  </label>
                  </>}
                  {sendToTargets.length === 0 && (
                    <span className="send-modal__targets-warn">선택 필요</span>
                  )}
                </div>
              )}
              {/* 적용된 양식 — inline */}
              {hasRecipients && (selectedTemplate || selectedPreset) && (
                <div className="send-modal__applied-tpl">
                  <Check size={ICON.xs} className="send-modal__icon-success" />
                  <span className="send-modal__applied-tpl-name">{selectedTemplate?.name ?? selectedPreset?.name}</span>
                  {selectedTemplate?.is_user_default && <Badge tone="primary" size="xs">기본</Badge>}
                  {selectedPreset && <Badge tone="primary" size="xs">{effectiveBlockCategory === "grades" ? "작성 예시" : "기본 제공"}</Badge>}
                  {selectedTemplate && isSystemTpl(selectedTemplate) && <Badge tone="info" size="xs">시스템</Badge>}
                </div>
              )}

              {/* 일괄 발송 안내 — 변수 치환 인지 보조 */}
              {!videoHomeworkOnly && recipientCount > 1 && (
                <div className="send-modal__bulk-hint">
                  <div className="send-modal__bulk-hint-title">
                    일괄 발송 · {recipientCount}명
                  </div>
                  <div className="send-modal__bulk-hint-desc">
                    {effectiveBlockCategory === "grades"
                      ? "학생마다 이름과 성적은 자동으로 맞춰 들어갑니다."
                      : "학생마다 이름과 필요한 정보는 자동으로 맞춰 들어갑니다."}
                  </div>
                </div>
              )}
            </section>

            {/* 카드 2 — 서버가 수신자별로 조립한 문구만 발송 미리보기로 표시한다. */}
            <section ref={previewSectionRef} tabIndex={-1} aria-label="받는 사람에게 보일 내용" className="send-modal__card send-modal__card--preview">
              <div className="send-modal__card-label">
                받는 사람에게 보일 내용
                {inlinePreviewRecipient && (
                  <span className="send-modal__card-sublabel">
                    {` · ${inlinePreviewRecipient.studentName} 기준`}
                  </span>
                )}
              </div>
              <p className="send-modal__preview-help">
                실제로 발송될 내용입니다. 다른 학생의 내용은 마지막 확인에서 선택해 보세요.
              </p>
              {inlinePreviewRecipient ? (
                <div className="send-modal__actual-message" aria-label="현재 학생의 실제 발송 문구">
                  {inlinePreviewRecipient.fullMessageBody}
                </div>
              ) : (
                <div className="template-preview-kakao__card">
                  <div className="template-preview-kakao__body" aria-live="polite">
                    {!hasSelectedBodySource ? "문구를 선택하거나 직접 작성해 주세요."
                      : !videoHomeworkOnly && !body.trim() ? "안내문을 입력해 주세요."
                      : !hasRecipients ? "수신자를 선택하면 실제 문구를 확인할 수 있습니다."
                      : unresolved ? (chooseResult?.label === "시험" ? "안내할 시험을 선택하면 학생별 성적을 확인할 수 있습니다." : "본문에 사용할 결과를 확인해 주세요.")
                      : withoutPrompts !== body ? "입력 안내를 바꾸거나 지우면 실제 발송 문구가 표시됩니다."
                      : preflightError ? (
                        <span role="alert">
                          {preflightError} <Button intent="ghost" size="sm" onClick={() => setPreflightRetry((retry) => retry + 1)}>다시 확인</Button>
                        </span>
                      ) : preflightChecking ? "수신자별 발송 문구를 확인 중입니다…"
                        : preflightBlockers.length > 0 ? "발송 가능 상태의 문제를 해결하면 실제 문구가 표시됩니다."
                          : "실제 발송 문구를 준비하지 못했습니다. 입력 내용을 확인해 주세요."}
                  </div>
                </div>
              )}

              {/* 변수 상태 — 미리보기 카드 하단 inline */}
              {(selectedTemplate || selectedPreset) && visibleVarStatuses.length > 0 && (
                <div className="send-modal__var-status">
                  {visibleVarStatuses.map((v) => (
                    <div key={v.name} className="send-modal__var-row" data-status={v.status}>
                      {v.status === "missing"
                        ? <AlertCircle size={ICON.xs} className="send-modal__icon-warning" />
                        : <Check size={ICON.xs} className="send-modal__icon-success" />}
                      <span className="send-modal__var-name">{v.name}</span>
                      <span className="send-modal__var-value">
                        {v.status === "auto" ? "자동" : v.status === "provided" ? (v.value ? `"${v.value}"` : "제공됨") : "미제공"}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {qualityIssues.length > 0 && (
                <div className="send-modal__quality-status">
                  <div className="send-modal__quality-title">
                    <AlertTriangle size={ICON.xs} />
                    확인이 필요한 내용
                  </div>
                  {qualityIssues.map((issue) => (
                    <div key={issue.id} className="send-modal__quality-row" data-severity={issue.severity}>
                      <span className="send-modal__quality-row-title">{issue.title}</span>
                      <span className="send-modal__quality-row-detail">{issue.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="send-modal__card send-modal__card--timing">
              <div className="send-modal__card-label">발송 시점</div>
              <div className="send-modal__timing-toggle" role="group" aria-label="발송 시점">
                <button
                  type="button"
                  className="send-modal__timing-option"
                  data-active={sendTiming === "now"}
                  onClick={() => setSendTiming("now")}
                  disabled={sending || savingTemplate}
                >
                  즉시
                </button>
                <button
                  type="button"
                  className="send-modal__timing-option"
                  data-active={sendTiming === "scheduled"}
                  onClick={() => setSendTiming("scheduled")}
                  disabled={sending || savingTemplate}
                >
                  예약
                </button>
              </div>
              {sendTiming === "scheduled" && (
                <div className="send-modal__schedule-box">
                  <div className="send-modal__schedule-icon">
                    <CalendarClock size={ICON.sm} />
                  </div>
                  <input
                    type="datetime-local"
                    value={scheduledAt}
                    min={minScheduledLocalValue()}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    disabled={sending || savingTemplate}
                    className="send-modal__schedule-input"
                    aria-label="예약 발송 시각"
                  />
                  {scheduleError && (
                    <div className="send-modal__schedule-error">
                      {scheduleError}
                    </div>
                  )}
                  {!scheduleError && scheduledSendAtIso && (
                    <div className="send-modal__schedule-note">
                      <strong>{formatScheduleLabel(scheduledSendAtIso)} 예약</strong>
                      <span>발송 전에는 발송 내역의 예약 발송에서 취소할 수 있습니다.</span>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section
              className="send-modal__card send-modal__card--preflight"
              data-status={
                !frontendReady
                  ? "idle"
                  : preflightChecking
                    ? "checking"
                    : preflightError || preflightBlockers.length > 0
                      ? "blocked"
                      : "ok"
              }
            >
              <div className="send-modal__card-label">보내기 전 확인</div>
              {!frontendReady ? (
                <div className="send-modal__preflight-muted">
                  수신자·본문·예약 시각이 준비되면 자동으로 확인합니다.
                </div>
              ) : preflightChecking ? (
                <div className="send-modal__preflight-state">
                  <span className="send-modal__preflight-spinner" />
                  확인 중…
                </div>
              ) : preflightError ? (
                <div className="send-modal__preflight-issue" data-tone="error">
                  <AlertCircle size={ICON.xs} />
                  <span>{preflightError}</span>
                </div>
              ) : (
                <>
                  <div className="send-modal__preflight-state">
                    <Check size={ICON.xs} className="send-modal__icon-success" />
                    <span>
                      {preflightBlockers.length === 0
                        ? `${preflightRecipientStats.validPhone.toLocaleString()}건 ${sendTiming === "scheduled" ? "예약 가능" : "발송 가능"}`
                        : "확인 필요"}
                    </span>
                  </div>
                  {preflightBlockers.map((issue, index) => (
                    <div key={`${issue.code}-${index}`} className="send-modal__preflight-issue" data-tone="error">
                      <AlertCircle size={ICON.xs} />
                      <span>{issue.detail || issue.title}</span>
                    </div>
                  ))}
                  {preflightWarnings.slice(0, 3).map((issue, index) => (
                    <div key={`${issue.code}-${index}`} className="send-modal__preflight-issue" data-tone="warning">
                      <AlertTriangle size={ICON.xs} />
                      <span>{issue.detail || issue.title}</span>
                    </div>
                  ))}
                </>
              )}
            </section>

          </div>

          {/* ═══ 우측: 양식 선택 + 본문 편집 ═══ */}
          {!videoHomeworkOnly && <div ref={composerSectionRef} tabIndex={-1} role="region" aria-label="안내문 편집 영역" className="send-modal__right">
            {needsEnvelopeChoice && (
              <div className="send-modal__envelope-selector">
                <div className="send-modal__envelope-head">
                  <span className="send-modal__envelope-label">알림톡 종류</span>
                  <span className="send-modal__envelope-current">
                    {getAlimtalkTemplateLabel(getAlimtalkTemplateTypeFromCategory(effectiveBlockCategory))}
                  </span>
                </div>
                <div className="send-modal__envelope-options" role="radiogroup" aria-label="알림톡 종류">
                  {EDITABLE_ENVELOPE_OPTIONS.map((option) => (
                    <button
                      key={option.category}
                      type="button"
                      className="send-modal__envelope-option"
                      data-active={manualEnvelopeCategory === option.category}
                      onClick={() => selectEnvelopeCategory(option.category)}
                      disabled={sending || templateEditingLocked}
                    >
                      <span>{option.label}</span>
                      <small>{option.hint}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ── 양식 바 — 양식 정보 + 저장 액션 + 변경 액션 (학원장 호소 2026-05-13: 칸 효율 통합) ── */}
            {templatesError && (
              <div className="send-modal__preflight-issue" data-tone="error" role="alert">
                <AlertCircle size={ICON.sm} aria-hidden />
                <span>{templatesError} 작성 중인 내용은 유지됩니다.</span>
                <Button intent="ghost" size="sm" onClick={() => setTemplatesRetry((value) => value + 1)}>
                  문구 다시 불러오기
                </Button>
              </div>
            )}
            <div className="send-modal__tpl-bar">
              {selectedTemplate && isSystemTpl(selectedTemplate) ? (
                <Shield size={ICON.sm} className="send-modal__icon-info" />
              ) : (
                <Tag size={ICON.sm} className="send-modal__icon-primary" />
              )}
              <div className="send-modal__tpl-bar-label">
                {selectedTemplate ? (
                  <div className="send-modal__tpl-bar-name-row">
                    <span className="send-modal__tpl-bar-name" title={selectedTemplate.name}>{selectedTemplate.name}</span>
                    {isApprovedTpl(selectedTemplate) && <Badge tone="success" size="xs">사용 가능</Badge>}
                    {isSystemTpl(selectedTemplate) && <Badge tone="info" size="xs">시스템</Badge>}
                    {bodyModified && <Badge tone="warning" size="xs">수정됨</Badge>}
                  </div>
                ) : selectedPreset ? (
                  <div className="send-modal__tpl-bar-name-row">
                    <span className="send-modal__tpl-bar-name" title={selectedPreset.name}>{selectedPreset.name}</span>
                    <Badge tone="primary" size="xs">{effectiveBlockCategory === "grades" ? "작성 예시" : "기본 제공"}</Badge>
                    {selectedPreset.recommended && <Badge tone="success" size="xs">추천</Badge>}
                    {presetBodyModified && <Badge tone="warning" size="xs">수정됨</Badge>}
                  </div>
                ) : alimtalkFreeForm ? (
                  <span className="send-modal__tpl-bar-freeform">직접 작성</span>
                ) : (
                  <span className="send-modal__tpl-bar-empty">문구를 선택하거나 직접 작성하세요</span>
                )}
              </div>

              <div className="send-modal__tpl-bar-actions">
                {/* 저장 액션 — 양식/본문 상태에 따라 분기. 양식 변경 버튼과 같은 라인에 묶어 칸 효율. */}
                {!showSaveForm && body.trim() && hasSelectedBodySource && (
                  <div className="send-modal__tpl-bar-save">
                    {bodyModified && selectedTemplate && !isSystemTpl(selectedTemplate) ? (
                      <>
                        <Button size="sm" intent="secondary" onClick={handleUpdateTemplate} disabled={sending || templateEditingLocked}>
                          변경 내용 저장
                        </Button>
                        <button
                          type="button"
                          onClick={() => { setShowSaveForm(true); setSaveTemplateName(""); }}
                          disabled={sending || templateEditingLocked}
                          className="send-modal__save-bar-link"
                        >
                          새 문구로 저장
                        </button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        intent="secondary"
                        onClick={() => { setShowSaveForm(true); setSaveTemplateName(""); }}
                        disabled={sending || templateEditingLocked}
                      >
                        {effectiveBlockCategory === "grades" ? "성적 안내문 저장" : "내 문구로 저장"}
                      </Button>
                    )}
                  </div>
                )}
                {effectiveBlockCategory === "grades" && selectedTemplate && !isSystemTpl(selectedTemplate) && !selectedTemplate.is_user_default && (
                  <Button size="sm" intent="secondary" onClick={() => void handleSetDefault(selectedTemplate.id)} disabled={sending || templateEditingLocked}>
                    성적 안내 기본으로 지정
                  </Button>
                )}

                <Button
                  size="sm"
                  intent="primary"
                  onClick={() => setShowPickerModal(true)}
                  disabled={sending || templateEditingLocked}
                >
                  {effectiveBlockCategory === "grades" ? "안내문 바꾸기" : hasSelectedBodySource ? "다른 문구 선택" : "문구 선택"}
                </Button>
              </div>
            </div>

            {effectiveBlockCategory === "grades" && <p className="send-modal__editor-hint">기본 성적 안내문은 이 학원 직원 공통입니다. 저장만으로 발송되지 않습니다.</p>}
            {savingTemplate && <p className="send-modal__editor-hint" role="status">문구 변경을 저장하고 있어요. 잠시만 기다려 주세요.</p>}
            {selectedTemplateConflict && (
              <section className="send-modal__template-conflict" aria-label="문구 수정 충돌">
                <p role="alert">다른 직원이 문구를 수정했습니다. 내 초안은 아래 편집창에 유지됩니다.</p>
                <strong>다른 직원이 저장한 최신 문구</strong>
                <div className="send-modal__template-conflict-body">{prepareEditorBody(selectedTemplateConflict.body)}</div>
                <p>필요한 내용을 초안에 반영한 뒤 변경 내용을 저장하거나 최신 문구로 바꿔 주세요.</p>
                <Button size="sm" intent="secondary" onClick={() => void selectTemplate(selectedTemplateConflict)} disabled={sending || templateEditingLocked}>최신 문구로 바꾸기</Button>
              </section>
            )}
            {/* ── 양식 이름 입력 form — 저장 액션 클릭 시에만 노출 ── */}
            {showSaveForm && (
              <div className="send-modal__save-form">
                <div className="send-modal__save-form-label">
                  {effectiveBlockCategory === "grades"
                    ? "이 학원의 모든 직원이 함께 사용하는 성적 안내문입니다. 저장과 발송은 별도입니다."
                    : "새 문구 이름을 입력하세요"}
                </div>
                {templateCreateAttempt && !savingTemplate && <p role="alert">저장 결과를 확인하지 못했습니다. 같은 내용으로 확인·재시도하면 중복 저장되지 않습니다.</p>}
                {effectiveBlockCategory === "grades" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={saveAsDefault} onChange={e => setSaveAsDefault(e.target.checked)} disabled={templateEditingLocked} />성적 안내 기본으로 지정 · 이 학원 직원 공통</label>}
                <div className="send-modal__save-form-row">
                  <Input
                    size="small"
                    placeholder="예: 출결 알림, 성적표 안내"
                    value={saveTemplateName}
                    onChange={(e) => setSaveTemplateName(e.target.value)}
                    onPressEnter={handleSaveTemplate}
                    disabled={templateEditingLocked}
                    className="send-modal__save-form-input"
                    autoFocus
                  />
                  <Button size="sm" intent="primary" onClick={handleSaveTemplate} disabled={!saveTemplateName.trim() || !body.trim() || savingTemplate}>
                    {savingTemplate ? "저장 중…" : templateCreateAttempt ? "저장 확인·재시도" : "저장"}
                  </Button>
                  <Button size="sm" intent="secondary" onClick={() => void cancelTemplateSave()} disabled={savingTemplate}>취소</Button>
                </div>
              </div>
            )}

            {/* ── 본문 영역 라벨 — 일괄 발송 의도 명시 ── */}
            {!gradeNotice && <div className="send-modal__editor-label">
              <span className="send-modal__editor-label-title">안내문</span>
              {hasRecipients && recipientCount > 1 ? (
                <span className="send-modal__editor-label-hint">
                  학생 {recipientCount}명의 공통 안내문입니다. 이름과 성적은 학생별로 바뀝니다.
                </span>
              ) : (
                <span className="send-modal__editor-label-hint">
                  학원명·학생명·강의명 등은 자동으로 채워집니다. <strong>학원장님 안내문은 여기서 직접 수정</strong>할 수 있습니다.
                </span>
              )}
            </div>}

            {chooseResult && <div className="send-modal__missing-results" role="region" aria-label={`안내할 ${chooseResult.label} 선택`}>
              <strong>{chooseResult.choices.length ? `${chooseResult.line}번째 줄의 ${chooseResult.label}에 넣을 결과를 선택하세요.` : `이번 수업에는 해당 결과가 없습니다. 본문에서 ${chooseResult.label} 항목을 지워 주세요.`}</strong>
              <div className="grades-block-panel__tag-row">{chooseResult.choices.map(item =>
                <button key={item.kind + item.number} type="button" className="grades-block-panel__add-btn" disabled={sending || templateEditingLocked}
                  onClick={() => setBody(chooseResult.apply(item))}>{chooseResult.label === "성적" && item.kind + " "}{item.number}. {item.name}</button>)}</div>
            </div>}
            {absent.map(slot => <div key={slot} className="send-modal__missing-results" role="region" aria-label={slot + " 변경"}>
              <strong>{slot} 항목이 이번 수업에 없습니다. 본문에서 지우거나 다른 결과를 선택하세요.</strong>
              <div className="grades-block-panel__tag-row">{scoreMessageItems(alimtalkExtraVars).filter(item => slot.startsWith(item.kind)).map(item =>
                <button key={item.number} type="button" className="grades-block-panel__add-btn" disabled={sending || templateEditingLocked}
                  onClick={() => setBody(current => replaceScoreSlot(current, slot, item))}>{item.number}. {item.name}</button>)}</div>
            </div>)}
            {withoutPrompts !== body && <div className="send-modal__missing-results">
              <p>예시만 지우고 작성한 문장은 유지합니다.</p>
              <Button size="sm" intent="secondary" disabled={sending || templateEditingLocked}
                onClick={() => setBody(removeInputPrompts)}>입력 안내 지우기</Button>
            </div>}
            {missingScoreItems.length > 0 && <div className="send-modal__missing-results" role="region" aria-label="본문에 없는 수업 결과">
              <div className="send-modal__missing-names"><strong>본문에 없는 결과 {missingScoreItems.length}개</strong>
                <p>{missingScoreItems.map(item => item.name).join(" · ")}</p>
              </div>
              <Button size="sm" intent="secondary" disabled={sending || templateEditingLocked}
                onClick={() => {
                  setBody(current => {
                    return `${current}${current.endsWith("\n") ? "" : "\n"}${missingScoreItems.map(item => item.text).join("\n")}`;
                  });
                  setAlimtalkFreeForm(true);
                }}>빠진 결과를 본문 끝에 넣기</Button>
            </div>}

            {/* ── 본문 + 변수 팔레트 ── */}
            <div className="send-modal__editor">
              <div className="send-modal__editor-body">
                <MessageBodyEditor
                  key={`${open}:${selectedTemplateId ?? selectedPresetId ?? "free"}`}
                  ref={bodyEditorRef}
                  value={body}
                  previewValues={binding?.previewValues ?? alimtalkExtraVars}
                  onChange={(value) => { setBody(value); if (!alimtalkFreeForm && !selectedTemplate && !selectedPreset) setAlimtalkFreeForm(true); }}
                  disabled={sending || templateEditingLocked}
                  placeholder={effectiveBlockCategory === "grades" ? "본문을 작성하거나 이번 수업의 시험·과제 결과를 넣으세요." : "학생/학부모에게 전할 안내 메시지를 입력하세요."}
                />
              </div>

              {showVarPalette ? (
                <div className="send-modal__var-palette">
                  <button
                    type="button"
                    onClick={() => setShowVarPalette(false)}
                    className="send-modal__var-palette-close"
                    title="정보 넣기 닫기"
                    aria-label="정보 넣기 닫기"
                  >✕</button>
                  <div className="send-modal__var-palette-title">정보 넣기</div>
                  <div className="send-modal__var-palette-desc">클릭하면 커서 위치에 추가됩니다</div>
                  {effectiveBlockCategory === "grades" ? (
                    <GradesBlockPanel blocks={blocks} onInsert={insertBlock} disabled={sending || templateEditingLocked} currentBody={body} values={alimtalkExtraVars} />
                  ) : (
                    <div className="send-modal__var-palette-list">
                      {blocks.map((block) => {
                        const bc = getBlockColor(block.id);
                        return (
                          <div key={block.id}>
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => { if (!alimtalkFreeForm && !selectedTemplate && !selectedPreset) setAlimtalkFreeForm(true); insertBlock(block.insertText); }}
                              disabled={sending || templateEditingLocked}
                              className="template-editor__block-tag send-modal__var-palette-block-btn"
                              // 블록 ID별 고유 색상 동적 적용 — getBlockColor() 반환값(static SSOT). className 으로는 N종 색상 표현 불가.
                              // eslint-disable-next-line no-restricted-syntax
                              style={{ background: bc.bg, color: bc.color, borderColor: bc.border }}
                            >
                              {block.label}
                            </button>
                            {block.description && <div className="send-modal__var-palette-block-desc">{block.description}</div>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowVarPalette(true)}
                  className="send-modal__var-palette-toggle"
                  title="정보 넣기 열기"
                >
                  <Tag size={ICON.xs} />
                  정보 넣기
                </button>
              )}
            </div>
          </div>}
        </div>
        {sendAttempt && sendAttemptError && (
          <section className="send-modal__schedule-note" role="status" aria-label="이번 발송 확인">
            <strong>이번 발송을 확인해 주세요</strong>
            <span>{sendAttemptError}</span>
            {pendingReviewIssue && <span>{pendingReviewIssue}</span>}
            {sendAttempt.draftKey !== preflightKey && (
              <span>내용이나 대상이 바뀌었습니다. 새 발송 전에 이전 결과를 확인해 주세요.</span>
            )}
            <div className="send-modal__footer-right">
              <Button intent="secondary" size="sm" disabled={sending || savingTemplate} onClick={async () => {
                if (!await confirmDiscardDraft(false, true)) return;
                onClose();
                if (sendsVideoHomework) navigate("/workspace/message/log");
                else viewRequestResult(sendAttempt.payloads[0].client_request_id);
              }}>{sendsVideoHomework ? "발송 내역 보기" : "이번 발송 결과 보기"}</Button>
              {!reviewPendingSend && <Button intent="primary" size="sm" disabled={!canRetryAttempt || savingTemplate} onClick={() => void handleSend(true)}>
                같은 요청으로 재시도
              </Button>}
              {pendingReviewIssue && (
                <Button intent="primary" size="sm" onClick={() => setPreflightRetry((retry) => retry + 1)}>
                  과제 안내 다시 확인
                </Button>
              )}
            </div>
          </section>
        )}
      </ModalBody>

      {/* ─── 발송 확인 오버레이 ─── */}
      {showConfirm && (
        <div className="send-modal__confirm-overlay">
          <div
            ref={confirmDialogRef}
            className="send-modal__confirm-card"
            data-video-homework={sendsVideoHomework}
            data-video-preview={confirmVideoHomework}
            role="dialog"
            aria-modal="true"
            aria-labelledby="send-modal-confirm-title"
            tabIndex={-1}
            onKeyDown={(event) => trapDialogFocus(event, () => setShowConfirm(false))}
          >
            <div className="send-modal__confirm-heading">
              <div>
                <div id="send-modal-confirm-title" className="send-modal__confirm-title">보내기 전 마지막 확인</div>
                <p>받는 사람과 발송 시점, 학생별로 실제 전송할 내용을 확인해 주세요.</p>
              </div>
              <span className="send-modal__confirm-count">
                {preflightResults.length > 0
                  ? `${preflightRecipientStats.validPhone.toLocaleString()}건 발송 가능`
                  : `${recipientCount.toLocaleString()}명 선택`}
              </span>
            </div>

            {sendsVideoHomework && videoHomeworkCount > 0 && (
              <div className="send-modal__notice-groups" role="group" aria-label="미리볼 안내 선택">
                {([false, true] as const).map((videoHomework) => {
                  const count = confirmSendableRecipients.filter((recipient) => recipient.videoHomework === videoHomework).length;
                  return count > 0 && (
                    <Button
                      key={String(videoHomework)}
                      size="sm"
                      intent={confirmVideoHomework === videoHomework ? "primary" : "secondary"}
                      aria-pressed={confirmVideoHomework === videoHomework}
                      onClick={() => {
                        setConfirmVideoHomework(videoHomework);
                        if (videoHomework) setInspectedVideoHomework(true);
                        setConfirmPreviewStudentId(null);
                        setConfirmRecipientsExpanded(false);
                      }}
                    >{videoHomework ? "과제 안내" : "수업결과"} {count}명</Button>
                  );
                })}
              </div>
            )}
            {ordinaryPhoneExclusions.length > 0 && (
              <p className="send-modal__confirm-note">{ordinaryPhoneExclusions.join(" · ")}</p>
            )}
            {sendsVideoHomework && (unassignedVideoCount > 0 || otherVideoExcludedCount > 0 || videoHomeworkPhoneExclusions.length > 0) && (
              <p className="send-modal__confirm-note">
                {[
                  unassignedVideoCount > 0 && `과제 미배정 ${unassignedVideoCount}명 제외`,
                  otherVideoExcludedCount > 0 && `출결 변경 ${otherVideoExcludedCount}명 제외`,
                  ...videoHomeworkPhoneExclusions.map((reason) => `과제 안내 ${reason}`),
                ].filter(Boolean).join(" · ")}
              </p>
            )}

            <div className="send-modal__confirm-layout">
              <section className="send-modal__confirm-kakao" data-full-message={confirmVideoHomework && confirmFullMessage}>
                <div className="send-modal__confirm-previewing">
                  <span>지금 보는 학생</span>
                  <strong>{confirmPreviewRecipient?.studentName ?? "선택 학생"}</strong>
                </div>
                {confirmHomeworkTitles && confirmHomeworkTitles.length > 0 && (
                  <div className="send-modal__confirm-homework">
                    <div className="send-modal__confirm-homework-heading">
                      <strong>배정 과제</strong>
                      <Button intent="ghost" size="sm" aria-controls={confirmMessageId} aria-expanded={confirmFullMessage} onClick={() => setConfirmFullMessage((value) => !value)}>
                        {confirmFullMessage ? "문구 접기" : "전체 문구 보기"}
                      </Button>
                    </div>
                    <ul aria-label="배정 과제">
                      {confirmHomeworkTitles.map((title, index) => <li key={index}>{title}</li>)}
                    </ul>
                  </div>
                )}
                <div id={confirmMessageId}>
                  <KakaoAlimtalkPreview
                    key={confirmPreviewRecipient?.studentId}
                    channelLabel={confirmTemplate?.template_type ? getAlimtalkTemplateLabel(confirmTemplate.template_type) : activeAlimtalkLabel}
                  >
                    {confirmPreviewRecipient?.fullMessageBody || "미리볼 문구가 없습니다."}
                  </KakaoAlimtalkPreview>
                </div>
              </section>

              <section className="send-modal__confirm-details">
                <div className="send-modal__confirm-meta">
                  <div className="send-modal__confirm-row">
                    <span className="send-modal__confirm-key">채널</span>
                    <span className="send-modal__confirm-val">카카오 알림톡</span>
                  </div>
                  <div className="send-modal__confirm-row">
                    <span className="send-modal__confirm-key">발송 시점</span>
                    <span className="send-modal__confirm-val">
                      {sendTiming === "scheduled" ? formatScheduleLabel(scheduledSendAtIso) : "즉시"}
                    </span>
                  </div>
                  {sendTiming === "scheduled" && (
                    <div className="send-modal__confirm-note">
                      발송 전까지 발송 내역의 예약 발송에서 취소할 수 있습니다.
                    </div>
                  )}
                  {(sendsVideoHomework || serverPreviewRecipients.length > 1) && <div className="send-modal__confirm-row">
                    <span className="send-modal__confirm-key">받는 사람</span>
                    <span className="send-modal__confirm-val">
                      {(() => {
                        const parts: string[] = [];
                        if (confirmVideoHomework ? validParentCount > 0 : sendToParent) parts.push(`학부모 ${validParentCount}명`);
                        if (confirmVideoHomework ? validStudentCount > 0 : sendToStudent) parts.push(`학생 ${validStudentCount}명`);
                        return parts.join(" + ");
                      })()}
                    </span>
                  </div>}
                  {!confirmVideoHomework && hasSelectedBodySource && (
                    <div className="send-modal__confirm-row">
                      <span className="send-modal__confirm-key">적용 문구</span>
                      <span className="send-modal__confirm-val send-modal__confirm-val--ellipsis">
                        {selectedTemplate?.name ?? selectedPreset?.name ?? "직접 작성"}
                      </span>
                    </div>
                  )}
                </div>

                <div className="send-modal__confirm-recipients">
                  {(sendsVideoHomework || serverPreviewRecipients.length > 1) && (
                    <div className="send-modal__confirm-recipients-head">
                      <div>
                        <span>발송 대상 학생</span>
                        <strong>{confirmGroupRecipients.length}명</strong>
                      </div>
                      {confirmGroupRecipients.length > 1 && <p>학생 선택은 미리보기만 바꿉니다.</p>}
                      {confirmExcludedCount > 0 && <p>발송 대상에서 {confirmExcludedCount}명 제외</p>}
                    </div>
                  )}

                  {confirmGroupRecipients.length > 1 ? (
                    <button
                      type="button"
                      className="send-modal__confirm-recipients-toggle"
                      aria-expanded={confirmRecipientsExpanded}
                      aria-controls="send-modal-confirm-recipient-list"
                      onClick={() => setConfirmRecipientsExpanded((current) => !current)}
                    >
                      <span>{confirmRecipientsExpanded ? "학생 명단 닫기" : "전체 학생 열기"}</span>
                      <span aria-hidden="true">{confirmRecipientsExpanded ? "−" : "+"}</span>
                    </button>
                  ) : null}

                  {(confirmRecipientsExpanded || (sendsVideoHomework && confirmGroupRecipients.length === 1)) && (
                    <div
                      id="send-modal-confirm-recipient-list"
                      className="send-modal__confirm-recipient-list"
                      role="radiogroup"
                      aria-label="미리보기 학생 선택"
                    >
                      {confirmGroupRecipients.map((recipient) => {
                        const selected = recipient.studentId === confirmPreviewRecipient?.studentId;
                        return (
                          <button
                            key={recipient.studentId}
                            type="button"
                            className="send-modal__confirm-recipient"
                            role="radio"
                            aria-checked={selected}
                            tabIndex={selected ? 0 : -1}
                            data-selected={selected ? "true" : "false"}
                            onClick={() => setConfirmPreviewStudentId(recipient.studentId)}
                            onKeyDown={handleRecipientRadioKeyDown}
                          >
                            <span>
                              {recipient.studentName}
                              <small>
                                {recipient.targetPhones.filter((target) => !target.excluded)
                                  .map(({ sendTo, phone }) => `${formatSendTargetLabel(sendTo)} ${phone}`)
                                  .join(" · ")}
                              </small>
                            </span>
                            <small>{selected ? "미리보기 중" : "보기"}</small>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!sendsVideoHomework && confirmPreviewRecipient && <ConfirmRecipientContacts recipient={confirmPreviewRecipient} />}
                </div>

                {!confirmVideoHomework && qualityIssues.length > 0 && (
                  <div className="send-modal__confirm-quality">
                    {qualityIssues.map((issue) => (
                      <div key={issue.id} className="send-modal__confirm-quality-row" data-severity={issue.severity}>
                        <AlertTriangle size={ICON.xs} />
                        <span>{issue.title}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="send-modal__confirm-actions">
              <Button intent="secondary" onClick={() => setShowConfirm(false)} className="send-modal__confirm-back-btn">
                돌아가기
              </Button>
              {hasVideoHomeworkToConfirm && !inspectedVideoHomework ? (
                <Button intent="primary" onClick={() => {
                  setConfirmVideoHomework(true);
                  setInspectedVideoHomework(true);
                  setConfirmPreviewStudentId(null);
                  setConfirmRecipientsExpanded(false);
                }} className="send-modal__confirm-send-btn">과제 안내 확인</Button>
              ) : (
                <Button intent="primary" onClick={() => void handleSend()} disabled={!canSend || sending || savingTemplate} className="send-modal__confirm-send-btn">
                  {sending ? "발송 중…" : sendTiming === "scheduled" ? "예약하기" : "발송하기"}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <ModalFooter
        right={
          <div className="send-modal__footer-right">
            {disableReason && !sending && (
              <span className="send-modal__footer-warn">
                <AlertTriangle size={ICON.xs} />
                {disableReason}
              </span>
            )}
            <Button intent="secondary" onClick={() => void requestClose()} disabled={sending || savingTemplate} size="lg">취소</Button>
            <Button
              intent="primary"
              onClick={requestSend}
              disabled={!canSend || sending}
              size="lg"
              className="send-modal__send-btn"
            >
              {sendButtonText}
            </Button>
          </div>
        }
      />
    </AdminModal>

    {/* ─── 양식 선택 큰 모달 (별도 1040px 팝업) ─── */}
    <TemplatePickerModal
      open={showPickerModal}
      busy={templateEditingLocked}
      onClose={() => { if (!templateMutationRef.current) setShowPickerModal(false); }}
      templates={templates}
      defaultPresets={providedPresets}
      blockCategory={effectiveBlockCategory}
      selectedTemplateId={selectedTemplateId}
      selectedPresetId={selectedPresetId}
      alimtalkExtraVars={previewData}
      getPreviewData={getPreviewData}
      onPick={selectTemplate}
      onPickPreset={selectPreset}
      onPickFreeForm={selectFreeForm}
      onSetDefault={handleSetDefault}
      onRename={handleRenameTemplate}
      onDuplicate={handleDuplicate}
      onDelete={handleDeleteTemplate}
    />
    </>
  );
}
