// PATH: src/app_admin/domains/messages/components/TemplatePickerModal.tsx
//
// 알림톡 양식 선택 전용 큰 모달 — SendMessageModal에서 분리 (2026-05-13).
// 좁은 인라인 패널 대신 별도 1040px 모달로 띄워 카테고리 필터·검색·미리보기 공간 확보.
//
// 구조:
//   좌: 카테고리 필터 + 검색 + 양식 카드 리스트 (직접 작성 / 내 양식 / 시스템 기본)
//   우: 선택한 양식의 본문 미리보기 + 액션 버튼
//
// 저장한 내 문구는 모든 수동 발송 유형에서 재사용하고, 시스템 문구만 blockCategory로 제한.
//
// 부모 책임: templates 목록 fetch + handlers (set default/duplicate/delete) 제공.
// 자식 책임: 필터·검색·미리보기·픽킹 UX만.
//
// SendMessageModal의 좁은 우측 패널을 그대로 이관 + 검색·필터·미리보기 영역 확장.
// 학원장 임근혁 보고: "양식 선택 영역이 좁고 불편" — 별도 큰 팝업으로 격리.

import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "antd";
import { Search, Check, Edit3, Star, Copy, Trash2, Shield, Tag } from "lucide-react";
import { AdminModal, ModalHeader, ModalBody, ModalFooter } from "@/shared/ui/modal";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import KakaoAlimtalkPreview from "@/shared/ui/notifications/KakaoAlimtalkPreview";
import { renderPlainMessagePreview, TEMPLATE_CATEGORY_LABELS } from "../constants/templateBlocks";
import type { TemplateCategory } from "../constants/templateBlocks";
import type { MessageTemplateItem } from "../api/messages.api";
import type { ProvidedTemplatePreset } from "../constants/templatePresets";
import {
  getAlimtalkTemplateLabel,
  renderAlimtalkFullPreview,
} from "./AlimtalkTemplateInfoPanel";
import {
  hideInternalAlimtalkMemoToken,
  resolveManualAlimtalkTemplateType,
} from "../constants/alimtalkEnvelope";
import {
  isSystemMessageTemplate,
  isTemplateVisibleInPicker,
  savedTemplatePickerPriority,
} from "../utils/templatePicker";

export type TemplatePickerModalProps = {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  templates: MessageTemplateItem[];
  defaultPresets?: ProvidedTemplatePreset[];
  blockCategory: TemplateCategory;
  selectedTemplateId: number | null;
  selectedPresetId?: string | null;
  alimtalkExtraVars?: Record<string, string>;
  getPreviewData?: (body: string) => Record<string, string>;
  /** 양식 선택 — 모달은 자동 닫힘 */
  onPick: (t: MessageTemplateItem) => void;
  /** 기본 제공 편지지 선택 — 모달은 자동 닫힘 */
  onPickPreset?: (preset: ProvidedTemplatePreset) => void;
  /** 직접 작성 모드 선택 — 모달은 자동 닫힘 */
  onPickFreeForm: () => void;
  onSetDefault: (id: number) => Promise<void> | void;
  onRename: (id: number, name: string) => Promise<void>;
  onDuplicate: (id: number) => Promise<void> | void;
  onDelete: (id: number) => Promise<void> | void;
};

function isSystemTpl(t: MessageTemplateItem): boolean {
  return isSystemMessageTemplate(t);
}

export default function TemplatePickerModal({
  open,
  busy = false,
  onClose,
  templates,
  defaultPresets = [],
  blockCategory,
  selectedTemplateId,
  selectedPresetId,
  alimtalkExtraVars,
  getPreviewData,
  onPick,
  onPickPreset,
  onPickFreeForm,
  onSetDefault,
  onDuplicate,
  onRename,
  onDelete,
}: TemplatePickerModalProps) {
  const [search, setSearch] = useState("");
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(
    selectedPresetId ? `preset:${selectedPresetId}` : selectedTemplateId ? `template:${selectedTemplateId}` : null,
  );
  const [menuOpenId, setMenuOpenId] = useState<number | null>(null);
  const [renameId, setRenameId] = useState<number | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState("");
  const renamePending = useRef(false);
  const submitRename = async () => {
    if (renameId == null || !renameName.trim() || busy || renamePending.current) return;
    renamePending.current = true;
    setRenameError("");
    try {
      await onRename(renameId, renameName.trim());
      setRenameId(null);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : "이름 변경에 실패했습니다. 다시 저장해 주세요.");
    } finally {
      renamePending.current = false;
    }
  };
  const menuRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const prevOpenRef = useRef(false);

  // 발송 모달이 열린 시점의 selectedTemplateId를 미리보기 기본으로
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      setPreviewKey(
        selectedPresetId
          ? `preset:${selectedPresetId}`
          : selectedTemplateId
            ? `template:${selectedTemplateId}`
            : defaultPresets[0]
              ? `preset:${defaultPresets[0].id}`
              : null,
      );
      setSearch("");
      setShowAllCategories(false);
      setMenuOpenId(null);
      setRenameId(null);
      setRenameError("");
    }
  }, [open, selectedTemplateId, selectedPresetId, defaultPresets]);

  useEffect(() => {
    if (menuOpenId == null) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpenId(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpenId]);

  // ─── 카테고리 일치 판정 ───
  // backend가 발송 모달 카테고리와 1:1 매칭되는 카테고리만 보내주는 게 정상이지만
  // 안전망 — 클라이언트도 한 번 더 필터.
  const categoryMatches = (t: MessageTemplateItem): boolean => {
    return isTemplateVisibleInPicker(t, blockCategory, showAllCategories);
  };

  // ─── 필터링 + 그룹화 ───
  const grouped = useMemo(() => {
    const q = search.toLowerCase().trim();
    const presets = defaultPresets.filter((preset) => {
      if (!q) return true;
      return (
        preset.name.toLowerCase().includes(q)
        || preset.body.toLowerCase().includes(q)
        || preset.description.toLowerCase().includes(q)
      );
    });
    const matched = templates.filter((t) => {
      if (!categoryMatches(t)) return false;
      if (!q) return true;
      return t.name.toLowerCase().includes(q) || t.body.toLowerCase().includes(q);
    });
    const my: MessageTemplateItem[] = [];
    const sys: MessageTemplateItem[] = [];
    for (const t of matched) {
      if (isSystemTpl(t)) sys.push(t);
      else my.push(t);
    }
    my.sort((a, b) => {
      return savedTemplatePickerPriority(a, blockCategory)
        - savedTemplatePickerPriority(b, blockCategory);
    });
    return { presets, my, sys };
  }, [defaultPresets, templates, search, blockCategory, showAllCategories]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── 미리보기 대상 ───
  const previewTpl = useMemo(
    () => previewKey?.startsWith("template:")
      ? templates.find((t) => t.id === Number(previewKey.slice("template:".length))) ?? null
      : null,
    [templates, previewKey],
  );
  const previewPreset = useMemo(
    () => previewKey?.startsWith("preset:")
      ? defaultPresets.find((preset) => preset.id === previewKey.slice("preset:".length)) ?? null
      : null,
    [defaultPresets, previewKey],
  );

  const previewSourceBody = hideInternalAlimtalkMemoToken((previewTpl?.body ?? previewPreset?.body) || "");
  const previewSourceCategory = (previewTpl?.category ?? previewPreset?.category ?? blockCategory) as TemplateCategory;
  const previewTemplateName = previewTpl?.name ?? previewPreset?.name ?? "";
  const previewData = useMemo(
    () => open && getPreviewData ? getPreviewData(previewSourceBody) : alimtalkExtraVars,
    [open, getPreviewData, previewSourceBody, alimtalkExtraVars],
  );
  const previewAlimtalkType = resolveManualAlimtalkTemplateType(
    blockCategory,
    previewSourceCategory,
    previewTemplateName,
    alimtalkExtraVars,
  );
  const previewDisplayBody = previewAlimtalkType
    ? renderAlimtalkFullPreview(previewAlimtalkType, previewData?._body_subst ?? previewSourceBody, undefined, previewData)
    : previewSourceBody;
  const previewBody = previewTpl || previewPreset
    ? renderPlainMessagePreview(previewDisplayBody, previewData)
    : null;
  const previewChannelLabel = getAlimtalkTemplateLabel(previewAlimtalkType);

  const showPreview = (key: string) => {
    setPreviewKey(key);
    if (window.matchMedia("(max-width: 640px)").matches) {
      window.requestAnimationFrame(() => previewRef.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      }));
    }
  };

  const applyPreview = () => {
    if (busy) return;
    if (previewTpl) onPick(previewTpl);
    else if (previewPreset) onPickPreset?.(previewPreset);
    onClose();
  };

  if (!open) return null;

  const blockLabel = TEMPLATE_CATEGORY_LABELS[blockCategory] ?? "사용자";
  const totalMatched = grouped.presets.length + grouped.my.length + grouped.sys.length;
  const isGradeNotice = blockCategory === "grades";

  // ─── 카드 ───
  const renderCard = (t: MessageTemplateItem) => {
    const isSys = isSystemTpl(t);
    const copyForGrades = isGradeNotice && t.category !== "grades" && !isSys;
    const isPreview = previewKey === `template:${t.id}`;
    const isSelected = selectedTemplateId === t.id;
    return (
      <div
        key={t.id}
        className="tpl-picker__card"
        data-preview={isPreview || undefined}
        data-selected={isSelected || undefined}
        data-renaming={renameId === t.id || undefined}
      >
        <button disabled={busy}
          type="button"
          onClick={() => showPreview(`template:${t.id}`)}
          onDoubleClick={() => { onPick(t); onClose(); }}
          className="tpl-picker__card-body"
        >
          <div className="tpl-picker__card-title-row">
            {isSys && <Shield size={ICON.xs} className="tpl-picker__icon-sys" />}
            <span className="tpl-picker__card-name">{t.name}</span>
            {t.is_user_default && !copyForGrades && <Badge tone="primary" size="xs">기본</Badge>}
            {t.alimtalk_readiness === "ready" && <Badge tone="success" size="xs">알림톡 준비됨</Badge>}
            {t.alimtalk_readiness === "provider_template_missing" && <Badge tone="warning" size="xs">발송 준비 필요</Badge>}
            {t.alimtalk_readiness === "envelope_selection_required" && <Badge tone="info" size="xs">발송 시 유형 선택</Badge>}
            {isSelected && <Badge tone="info" size="xs">현재 적용</Badge>}
          </div>
          <div className="tpl-picker__card-preview">
            {hideInternalAlimtalkMemoToken(t.body).replace(/#\{[^}]+\}/g, "•").slice(0, 90)}
          </div>
          <div className="tpl-picker__card-meta">
            <Tag size={ICON.xs} className="tpl-picker__icon-muted" />
            <span>{TEMPLATE_CATEGORY_LABELS[t.category as TemplateCategory] ?? t.category}</span>
          </div>
        </button>

        {renameId === t.id && (
          <form className="tpl-picker__rename" aria-label="안내문 이름 변경" onSubmit={(event) => { event.preventDefault(); void submitRename(); }}>
            <label htmlFor={`template-rename-${t.id}`}>안내문 이름</label>
            <Input id={`template-rename-${t.id}`} value={renameName} maxLength={120} autoFocus
              disabled={busy} onChange={event => setRenameName(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
                if (event.key === "Escape" && !busy) { event.stopPropagation(); setRenameId(null); }
              }} />
            {renameError && <p role="alert">{renameError}</p>}
            <div className="tpl-picker__rename-actions">
              <Button type="submit" size="sm" intent="primary" disabled={busy || !renameName.trim()}>{busy ? "저장 중…" : "이름 저장"}</Button>
              <Button type="button" size="sm" intent="secondary" disabled={busy} onClick={() => setRenameId(null)}>취소</Button>
            </div>
          </form>
        )}

        {!copyForGrades && <div ref={menuOpenId === t.id ? menuRef : undefined} className="tpl-picker__card-menu">
          <button disabled={busy}
            type="button"
            onClick={(e) => { e.stopPropagation(); setMenuOpenId(menuOpenId === t.id ? null : t.id); }}
            className="tpl-picker__card-menu-btn"
            aria-label="더보기"
          >
            ⋯
          </button>
          {menuOpenId === t.id && (
            <div className="tpl-picker__card-menu-popup">
              <button disabled={busy} type="button" onClick={() => { onSetDefault(t.id); setMenuOpenId(null); }} className="tpl-picker__card-menu-item">
                <Star size={ICON.xs} className={t.is_user_default ? "tpl-picker__menu-star--active" : "tpl-picker__menu-star--idle"} />
                {t.is_user_default ? "기본 해제" : "기본으로 지정"}
              </button>
              {!isSys && t.category === "grades" && (
                <button disabled={busy} type="button" onClick={() => {
                  setRenameId(t.id); setRenameName(t.name); setRenameError(""); setMenuOpenId(null);
                }} className="tpl-picker__card-menu-item">
                  <Edit3 size={ICON.xs} className="tpl-picker__icon-muted" />이름 변경
                </button>
              )}
              <button disabled={busy} type="button" onClick={() => { onDuplicate(t.id); setMenuOpenId(null); }} className="tpl-picker__card-menu-item">
                <Copy size={ICON.xs} className="tpl-picker__icon-muted" />
                {isSys ? "복제해서 내 문구로" : "다른 이름으로 복제"}
              </button>
              {!isSys && (
                <button disabled={busy} type="button" onClick={() => { onDelete(t.id); setMenuOpenId(null); }} className="tpl-picker__card-menu-item tpl-picker__card-menu-item--danger">
                  <Trash2 size={ICON.xs} />
                  삭제
                </button>
              )}
            </div>
          )}
        </div>}
      </div>
    );
  };

  const renderPresetCard = (preset: ProvidedTemplatePreset) => {
    const isPreview = previewKey === `preset:${preset.id}`;
    const isSelected = selectedPresetId === preset.id;
    return (
      <div
        key={preset.id}
        className="tpl-picker__card tpl-picker__card--preset"
        data-preview={isPreview || undefined}
        data-selected={isSelected || undefined}
      >
        <button disabled={busy}
          type="button"
          onClick={() => showPreview(`preset:${preset.id}`)}
          onDoubleClick={() => { onPickPreset?.(preset); onClose(); }}
          className="tpl-picker__card-body"
        >
          <div className="tpl-picker__card-title-row">
            <Tag size={ICON.xs} className="tpl-picker__icon-primary" />
            <span className="tpl-picker__card-name">{preset.name}</span>
            <Badge tone="primary" size="xs">{isGradeNotice ? "작성 예시" : "기본 제공"}</Badge>
            {preset.recommended && <Badge tone="success" size="xs">추천</Badge>}
            {isSelected && <Badge tone="info" size="xs">현재 적용</Badge>}
          </div>
          <div className="tpl-picker__card-preview">
            {preset.description}
          </div>
          {preset.tags && preset.tags.length > 0 && (
            <div className="tpl-picker__card-meta">
              <span>{preset.tags.join(" · ")}</span>
            </div>
          )}
        </button>
      </div>
    );
  };

  return (
    <AdminModal open={open} onClose={onClose} closeDisabled={busy} width={1040} zIndex={1100} className="tpl-picker-modal" noMinimize>
      <ModalHeader
        noIcon
        title={
          <div className="tpl-picker__title">
            <span>{isGradeNotice ? "성적 안내문 선택" : "문구 선택"}</span>
            <Badge tone="primary" size="sm">{blockLabel}</Badge>
          </div>
        }
        description={isGradeNotice
          ? "여기서는 성적 알림톡에 넣을 안내문만 고릅니다. 카카오 승인 형식과 학생별 성적을 포함한 실제 문구는 작성 화면에서 확인하세요."
          : "보낼 내용을 선택하거나 직접 작성하세요. 발송 전에는 받는 사람에게 보일 내용을 미리 확인할 수 있습니다."}
      />

      <ModalBody>
        <p className="message-template-preview-help">계정·결제·퇴원 고정 안내는 해당 업무 화면에서 발송합니다.</p>
        <div className="tpl-picker__layout">

          {/* ═══ 좌측: 검색 + 필터 + 카드 리스트 ═══ */}
          <div className="tpl-picker__left">
            <div className="tpl-picker__search">
              <Search size={ICON.sm} className="tpl-picker__search-icon" />
              <Input
                size="middle"
                placeholder="문구 이름·본문 검색…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="tpl-picker__search-input"
                allowClear
                autoFocus
              />
            </div>

            <div className="tpl-picker__filter-bar">
              <label className="tpl-picker__filter-check">
                <input
                  type="checkbox"
                  checked={showAllCategories}
                  onChange={(e) => setShowAllCategories(e.target.checked)}
                />
                <span>전체 카테고리 보기</span>
              </label>
              <span className="tpl-picker__filter-count">{totalMatched}개</span>
            </div>

            <div className="tpl-picker__list">
              {/* 직접 작성 — 항상 최상단 */}
              <button disabled={busy}
                type="button"
                onClick={() => { onPickFreeForm(); onClose(); }}
                className="tpl-picker__freeform-btn"
              >
                <Edit3 size={ICON.sm} className="tpl-picker__icon-primary" />
                <div className="tpl-picker__freeform-text">
                  <div className="tpl-picker__freeform-title">직접 작성</div>
                  <div className="tpl-picker__freeform-desc">보낼 안내문을 처음부터 작성합니다</div>
                </div>
              </button>

              {grouped.my.length > 0 && (
                <>
                  <div className="tpl-picker__group-label">{isGradeNotice ? "저장한 안내문" : "내 문구"} · {grouped.my.length}</div>
                  {grouped.my.map(renderCard)}
                </>
              )}

              {grouped.presets.length > 0 && (
                <details className="tpl-picker__provided" open={grouped.my.length === 0 || Boolean(search) || Boolean(previewPreset)}>
                  <summary className="tpl-picker__group-label">{isGradeNotice ? "작성 예시" : "새 양식으로 시작"} · {grouped.presets.length}</summary>
                  {grouped.presets.map(renderPresetCard)}
                </details>
              )}

              {grouped.sys.length > 0 && (
                <details className="tpl-picker__provided" open={Boolean(search) || Boolean(previewTpl && isSystemTpl(previewTpl))}>
                  <summary className="tpl-picker__group-label">시스템 제공 문구 · {grouped.sys.length}</summary>
                  {grouped.sys.map(renderCard)}
                </details>
              )}

              {totalMatched === 0 && (
                <div className="tpl-picker__empty">
                  {search
                    ? "검색 결과가 없습니다."
                    : showAllCategories
                    ? "저장된 문구가 없습니다."
                    : `'${blockLabel}' 카테고리에 등록된 문구가 없습니다. 위 '전체 카테고리 보기'를 켜면 다른 카테고리 문구도 볼 수 있습니다.`}
                </div>
              )}
            </div>
          </div>

          {/* ═══ 우측: 미리보기 ═══ */}
          <div className="tpl-picker__right" ref={previewRef}>
            {previewTpl || previewPreset ? (
              <>
                <div className="tpl-picker__preview-header">
                  <p className="tpl-picker__preview-context">
                    {isGradeNotice && previewTpl && previewTpl.category !== "grades" && !isSystemTpl(previewTpl)
                      ? (previewTpl.category === "attendance" ? "출결 문구를 복사합니다. 변경한 내용은 성적 안내문으로 따로 저장할 수 있습니다." : "원본을 유지하고 성적 안내문으로 복사합니다.")
                      : isGradeNotice
                      ? "이 안내문만 편집창에 적용됩니다. 실제 발송 문구는 작성 화면에서 확인하세요."
                      : "문구 배치 예시 · 실제 수신자별 전체 문구는 발송 화면에서 확인합니다"}
                  </p>
                  <div className="tpl-picker__preview-title-row">
                    {previewTpl && isSystemTpl(previewTpl) && <Shield size={ICON.sm} className="tpl-picker__icon-sys" />}
                    {previewPreset && <Tag size={ICON.sm} className="tpl-picker__icon-primary" />}
                    <span className="tpl-picker__preview-name">{previewTpl?.name ?? previewPreset?.name}</span>
                  </div>
                  <div className="tpl-picker__preview-meta">
                    <span>
                      {previewTpl
                        ? (TEMPLATE_CATEGORY_LABELS[previewTpl.category as TemplateCategory] ?? previewTpl.category)
                        : (TEMPLATE_CATEGORY_LABELS[previewPreset!.category] ?? previewPreset!.category)}
                    </span>
                    {previewPreset && <Badge tone="primary" size="xs">{isGradeNotice ? "작성 예시" : "기본 제공"}</Badge>}
                    {previewPreset?.recommended && <Badge tone="success" size="xs">추천</Badge>}
                    {previewTpl?.alimtalk_readiness === "ready" && <Badge tone="success" size="xs">알림톡 준비됨</Badge>}
                    {previewTpl?.alimtalk_readiness === "provider_template_missing" && <Badge tone="warning" size="xs">발송 준비 필요</Badge>}
                    {previewTpl && isSystemTpl(previewTpl) && <Badge tone="info" size="xs">시스템</Badge>}
                  </div>
                </div>

                {isGradeNotice ? (
                  <div className="tpl-picker__preview-card" aria-label="선택할 안내문 내용">
                    {previewSourceBody}
                  </div>
                ) : (
                  <KakaoAlimtalkPreview channelLabel={previewChannelLabel} subject={previewTpl?.subject} className="tpl-picker__preview-chat">
                    {previewBody}
                  </KakaoAlimtalkPreview>
                )}

                <div className="tpl-picker__preview-actions">
                  <Button
                    intent="primary"
                    size="lg"
                    onClick={applyPreview}
                    disabled={busy}
                    className="tpl-picker__apply-btn"
                  >
                    <Check size={ICON.sm} className="tpl-picker__apply-icon" />
                    {isGradeNotice ? "이 안내문 적용" : "이 문구로 작성하기"}
                  </Button>
                </div>
              </>
            ) : (
              <div className="tpl-picker__preview-empty">
                <Tag size={ICON.xl} className="tpl-picker__icon-empty" />
                <div className="tpl-picker__preview-empty-text">
                  좌측에서 문구를 선택하면<br />여기에 미리보기가 표시됩니다
                </div>
              </div>
            )}
          </div>
        </div>
      </ModalBody>

      <ModalFooter
        left={busy ? <span role="status">문구 변경을 저장하고 있어요.</span> : undefined}
        right={
          <>
            {(previewTpl || previewPreset) && (
              <Button intent="primary" onClick={applyPreview} disabled={busy} size="lg" className="tpl-picker__mobile-apply" aria-label={isGradeNotice ? "이 안내문 적용" : "이 문구로 작성하기"}>{isGradeNotice ? "안내문 적용" : "문구 적용"}</Button>
            )}
            <Button intent="secondary" onClick={onClose} disabled={busy} size="lg">닫기</Button>
          </>
        }
      />
    </AdminModal>
  );
}
