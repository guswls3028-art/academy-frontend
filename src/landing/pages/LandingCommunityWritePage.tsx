// PATH: src/landing/pages/LandingCommunityWritePage.tsx
// 랜딩 커뮤니티 글 작성 — /landing/community/:boardType/write
//
// 권한:
//   - 학원장/admin/teacher → 모든 board_type
//   - 학생 → board(자유), qna(질문)만
//   - 학부모 → 차단(read-only)
//   - 비로그인 → 로그인 유도
//
// backend POST /community/posts/ (학부모 차단, post_type 검증). 성공 시 글 상세로 navigate.
/* eslint-disable no-restricted-syntax */

import DOMPurify from "dompurify";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { LockKeyhole } from "lucide-react";
import api, { type ApiRequestConfig } from "@/shared/api/axios";
import useAuth from "@/auth/hooks/useAuth";
import { useConfirm } from "@/shared/ui/confirm";
import { createClientRequestKey, uploadCommunityPostAttachments } from "@/shared/api/contracts/community";
import { selectCommunityFiles } from "@/shared/utils/selectCommunityFiles";
import { useDurableDraft } from "@/shared/hooks/useDurableDraft";
import { getTenantUserLocalKey } from "@/shared/utils/safeLocalStorage";
import { fetchLandingPublic } from "../api";
import type { LandingPublicResponse } from "../types";
import { LandingNavBar, type NavBarTokens } from "../templates/shared";
import LandingFooter, { FOOTER_TOKENS_DARK } from "../components/LandingFooter";
import LandingRoleFab from "../components/LandingRoleFab";
import { simpleMarkdownToHtml } from "../components/simpleMarkdown";
import {
  getLandingCommunityWriteBoards,
  isLandingCommunityBoard,
  isLandingStaffRole,
  LANDING_COMMUNITY_BOARD_LABEL,
  type LandingCommunityBoard,
} from "../utils/communityBoardPolicy";
import styles from "./LandingCommunity.module.css";

const NAV_TOKENS: NavBarTokens = {
  bg: "rgba(10,14,26,0.85)",
  border: "rgba(255,255,255,0.08)",
  textPrimary: "#F5F1E8",
  textSecondary: "#9CA3AF",
  primaryColor: "#D4A04C",
  primaryRgb: "212,160,76",
  ctaGradient: "linear-gradient(135deg, #D4A04C 0%, #B8862F 100%)",
  ctaTextColor: "#0A0E1A",
  panelBg: "#0F1525",
};

const EMPTY_PREVIEW_HTML = "<p style='color:#6B7280'>미리보기할 내용이 없습니다.</p>";

type LandingCommunityDraft = {
  title: string;
  content: string;
  board: LandingCommunityBoard;
  isUrgent?: boolean;
  isPinned?: boolean;
  hadAttachments?: boolean;
  attachments?: LandingDraftAttachmentMeta[];
  pendingUpload?: { postId: number; requestKey: string; attachments: LandingDraftAttachmentMeta[]; canReplace?: boolean } | null;
};

type LandingDraftAttachmentMeta = {
  name: string;
  size: number;
  type: string;
};

function isLandingDraftAttachmentMeta(value: unknown): value is LandingDraftAttachmentMeta {
  if (!value || typeof value !== "object") return false;
  const attachment = value as Record<string, unknown>;
  return typeof attachment.name === "string"
    && attachment.name.length <= 120
    && typeof attachment.size === "number"
    && Number.isFinite(attachment.size)
    && attachment.size >= 0
    && typeof attachment.type === "string"
    && attachment.type.length <= 100;
}

function toLandingDraftAttachmentMeta(files: File[]): LandingDraftAttachmentMeta[] {
  return files.slice(0, 5).map((file) => ({
    name: file.name.trim().slice(0, 120),
    size: Math.max(0, Math.round(file.size)),
    type: file.type.trim().slice(0, 100),
  }));
}

function isLandingCommunityDraft(value: unknown): value is LandingCommunityDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  const pending = draft.pendingUpload as LandingCommunityDraft["pendingUpload"];
  return typeof draft.title === "string"
    && typeof draft.content === "string"
    && typeof draft.board === "string"
    && isLandingCommunityBoard(draft.board)
    && (draft.isUrgent == null || typeof draft.isUrgent === "boolean")
    && (draft.isPinned == null || typeof draft.isPinned === "boolean")
    && (draft.hadAttachments == null || typeof draft.hadAttachments === "boolean")
    && (pending == null || (Number.isSafeInteger(pending.postId) && pending.postId > 0
      && typeof pending.requestKey === "string" && /^[a-zA-Z0-9._-]{1,128}$/.test(pending.requestKey)
      && (pending.canReplace == null || typeof pending.canReplace === "boolean")
      && Array.isArray(pending.attachments) && pending.attachments.length > 0 && pending.attachments.length <= 5 && pending.attachments.every(isLandingDraftAttachmentMeta)))
    && (draft.attachments == null || (
      Array.isArray(draft.attachments)
      && draft.attachments.length <= 5
      && draft.attachments.every(isLandingDraftAttachmentMeta)
    ));
}

function isLandingCommunityDraftEmpty(value: LandingCommunityDraft): boolean {
  return !value.title.trim()
    && !value.content.trim()
    && !value.isUrgent
    && !value.isPinned
    && !value.hadAttachments
    && !(value.attachments?.length);
}

function sanitizePreviewHtml(html: string): string {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

function BrandMark({ name }: { name: string }) {
  const initial = (name || "").trim().charAt(0) || "•";
  return (
    <div style={{ width: 36, height: 36, borderRadius: 9, background: "linear-gradient(135deg, #D4A04C 0%, #8B5E1F 100%)", display: "flex", alignItems: "center", justifyContent: "center", color: "#0A0E1A", fontSize: 18, fontWeight: 800 }}>{initial}</div>
  );
}

export default function LandingCommunityWritePage() {
  const { boardType } = useParams<{ boardType: string }>();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { isAuthenticated, user } = useAuth();
  const isValid = isLandingCommunityBoard(boardType);
  const initialBoard = (isValid ? boardType : "board");
  const u = user as { tenantRole?: string | null; is_superuser?: boolean } | null;
  const role = (u?.tenantRole ?? "").toLowerCase();
  const isStaff = isLandingStaffRole(role, !!u?.is_superuser);
  const isParent = role === "parent";
  const allowedBoards = useMemo(
    () => getLandingCommunityWriteBoards(role, !!u?.is_superuser),
    [role, u?.is_superuser],
  );

  const [landing, setLanding] = useState<LandingPublicResponse | null>(null);
  const [selectedBoard, setSelectedBoard] = useState<LandingCommunityBoard>(initialBoard);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // 이미지 첨부 (P3) — backend는 PostAttachment multipart endpoint 완비.
  const [files, setFiles] = useState<File[]>([]);
  const [pendingUpload, setPendingUpload] = useState<LandingCommunityDraft["pendingUpload"]>(null);
  const pendingRef = useRef<LandingCommunityDraft["pendingUpload"]>(null);
  const submitLock = useRef(false);
  const filesMatch = Boolean(pendingUpload && JSON.stringify(toLandingDraftAttachmentMeta(files)) === JSON.stringify(pendingUpload.attachments));
  const [attachmentReselectRequired, setAttachmentReselectRequired] = useState(false);
  const [restoredAttachmentMeta, setRestoredAttachmentMeta] = useState<LandingDraftAttachmentMeta[]>([]);
  // 사용자 작성 초안은 테넌트+계정+board 단위로만 복원한다. 소유자를 증명할 수
  // 없는 기존 전역 키는 읽거나 지우지 않아 다른 학원/계정에 노출하지 않는다.
  const draftStorageKey = getTenantUserLocalKey(
    `landing-community-draft:${initialBoard}`,
    user?.id,
  );
  const [draftRestored, setDraftRestored] = useState(false);
  const promptedDraftAtRef = useRef(0);
  // markdown 미리보기 (#13)
  const [showPreview, setShowPreview] = useState(false);

  const attachmentMeta = useMemo(
    () => (files.length > 0 ? toLandingDraftAttachmentMeta(files) : restoredAttachmentMeta),
    [files, restoredAttachmentMeta],
  );
  const draftValue = useMemo<LandingCommunityDraft>(() => ({
    title,
    content,
    board: selectedBoard,
    isUrgent,
    isPinned,
    hadAttachments: attachmentMeta.length > 0 || attachmentReselectRequired,
    attachments: attachmentMeta,
    pendingUpload,
  }), [attachmentMeta, attachmentReselectRequired, content, isPinned, isUrgent, selectedBoard, title, pendingUpload]);
  const draft = useDurableDraft({
    storageKey: draftStorageKey,
    value: draftValue,
    isEmpty: isLandingCommunityDraftEmpty,
    isValid: isLandingCommunityDraft,
    onRestore: (restored) => {
      setTitle(restored.title);
      setContent(restored.content);
      setSelectedBoard(restored.board);
      setIsUrgent(!!restored.isUrgent);
      setIsPinned(!!restored.isPinned);
      setFiles([]);
      pendingRef.current = restored.pendingUpload ?? null;
      setPendingUpload(pendingRef.current);
      setRestoredAttachmentMeta(restored.attachments ?? []);
      setAttachmentReselectRequired(Boolean(restored.hadAttachments || restored.attachments?.length));
      setDraftRestored(true);
    },
  });
  const pendingDraft = draft.pendingDraft;
  const restorePendingDraft = draft.restorePendingDraft;
  const discardPendingDraft = draft.discardPendingDraft;

  useEffect(() => { fetchLandingPublic().then(setLanding).catch(() => setLanding(null)); }, []);

  // 소유 범위와 TTL 검증이 끝난 draft만 복구 여부를 묻는다.
  useEffect(() => {
    const pending = pendingDraft;
    if (!pending || promptedDraftAtRef.current === pending.savedAt) return;
    promptedDraftAtRef.current = pending.savedAt;
    let cancelled = false;
    (async () => {
      const yes = await confirm({
        title: "작성 중이던 글 복구",
        message: `작성 중이던 글이 있어요. 이어 작성할까요?\n\n제목: ${(pending.data.title || "(없음)").slice(0, 40)}\n저장: ${new Date(pending.savedAt).toLocaleString()}`,
        confirmText: "이어 작성",
        cancelText: "버리기",
      });
      if (cancelled) return;
      if (yes) restorePendingDraft();
      else discardPendingDraft();
    })();
    return () => { cancelled = true; };
  }, [confirm, discardPendingDraft, pendingDraft, restorePendingDraft]);

  // URL이나 draft가 현재 역할의 작성 가능 게시판과 다르면 첫 작성 가능 게시판으로 정리한다.
  useEffect(() => {
    const firstAllowed = allowedBoards[0];
    if (firstAllowed && !allowedBoards.includes(selectedBoard)) setSelectedBoard(firstAllowed);
  }, [allowedBoards, selectedBoard]);

  const previewHtml = useMemo(
    () => showPreview ? sanitizePreviewHtml(simpleMarkdownToHtml(content)) || EMPTY_PREVIEW_HTML : EMPTY_PREVIEW_HTML,
    [content, showPreview],
  );

  if (boardType && !isValid) return <Navigate to="/landing/community/board/write" replace />;
  if (!landing) {
    return (
      <div style={{ minHeight: "100vh", background: "#0A0E1A", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: 36, height: 36, border: "3px solid rgba(255,255,255,0.15)", borderTopColor: "#D4A04C", borderRadius: "50%", animation: "spin 0.6s linear infinite" }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
      </div>
    );
  }

  // 공개 홈페이지가 게시되지 않은 tenant의 직접 URL 진입도 메인 랜딩과
  // 같은 로그인 경계로 보낸다. config를 추정해 글쓰기 shell을 합성하지 않는다.
  if (!landing.has_landing || !landing.config) return <Navigate to="/login" replace />;

  const cfg = landing.config;
  const bg = "#0A0E1A";
  const bgAlt = "#0F1525";
  const border = "rgba(255,255,255,0.08)";
  const cardBg = "rgba(255,255,255,0.03)";
  const textPrimary = "#F5F1E8";
  const textSecondary = "#9CA3AF";
  const textMuted = "#6B7280";
  const gold = "#D4A04C";
  const draftStatusLabel = draft.status === "saving"
    ? "이 브라우저에 초안 저장 중…"
    : draft.status === "saved"
      ? `이 브라우저에 초안 저장됨${draft.savedAt ? ` · ${new Date(draft.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`
      : draft.status === "restored"
        ? "이 브라우저에 저장된 초안을 복구했어요."
        : null;

  // 권한 게이트
  const block: { reason: string; cta: { label: string; to: string } } | null = (() => {
    if (!isAuthenticated) {
      return { reason: "글 작성은 로그인 후에 이용하실 수 있습니다.", cta: { label: "로그인하기", to: "/login" } };
    }
    if (isParent) {
      return { reason: "학부모 계정은 글 작성이 제한됩니다. 학생 또는 강사 계정으로 작성해 주세요.", cta: { label: `${LANDING_COMMUNITY_BOARD_LABEL[initialBoard]} 목록으로`, to: `/landing/community/${initialBoard}` } };
    }
    if (allowedBoards.length === 0) {
      return { reason: "이 계정은 커뮤니티 글 작성 권한이 없습니다.", cta: { label: `${LANDING_COMMUNITY_BOARD_LABEL[initialBoard]} 목록으로`, to: `/landing/community/${initialBoard}` } };
    }
    return null;
  })();

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || draft.newerDraft) return;
    setErr(null);
    if (!title.trim()) { setErr("제목을 입력해주세요."); return; }
    if (!content.trim()) { setErr("내용을 입력해주세요."); return; }
    if (!allowedBoards.includes(selectedBoard)) { setErr("선택한 게시판에 글을 쓸 권한이 없습니다."); return; }
    draft.flush();
    submitLock.current = true;
    setSubmitting(true);
    try {
      // markdown → HTML 변환(#13). backend sanitize_html이 위험 태그 차단.
      const payload: Record<string, unknown> = {
        post_type: selectedBoard,
        title: title.trim(),
        content: simpleMarkdownToHtml(content.trim()),
      };
      if (isStaff) {
        payload.status = "published";
        payload.is_urgent = isUrgent;
        payload.is_pinned = isPinned;
      }
      let pending = pendingRef.current;
      const created = pending ? { id: pending.postId } : (await api.post("/community/posts/", payload as object, { } as ApiRequestConfig)).data as { id: number };
      const remember = (next: NonNullable<LandingCommunityDraft["pendingUpload"]>) => {
        pendingRef.current = next;
        setPendingUpload(next);
        draft.flush({ ...draftValue, pendingUpload: next });
      };
      if (files.length && (!pending || pending.canReplace)) {
        pending = { postId: created.id, requestKey: createClientRequestKey(), attachments: toLandingDraftAttachmentMeta(files) };
        remember(pending);
      }
      if (pending) {
        if (JSON.stringify(toLandingDraftAttachmentMeta(files)) !== JSON.stringify(pending.attachments)) {
          throw new Error("처음 선택한 사진을 같은 순서로 다시 선택해 주세요.");
        }
        try {
          await uploadCommunityPostAttachments(api, created.id, files, pending.requestKey);
        } catch (error) {
          if ((error as { response?: { status?: number } }).response?.status === 400) remember({ ...pending, canReplace: true });
          throw error;
        }
      }
      // 등록 성공 → unmount flush보다 먼저 exact draft 정리
      draft.markSubmitted();
      navigate(`/landing/community/${selectedBoard}/posts/${created.id}`);
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string | string[] } } })?.response?.data?.detail;
      const message = Array.isArray(detail) ? detail[0] : typeof detail === "string" ? detail : e instanceof Error ? e.message : "글 등록 실패. 잠시 후 다시 시도해주세요.";
      setErr(pendingRef.current ? `글은 저장됐습니다. 사진을 유지한 채 다시 시도해 주세요. ${message}` : message);
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: bg, color: textPrimary, fontFamily: "'Pretendard Variable', 'Pretendard', system-ui, sans-serif", letterSpacing: "-0.011em" }}>
      <LandingNavBar config={cfg} sections={cfg.sections || []} tokens={NAV_TOKENS} brandMark={<BrandMark name={cfg.brand_name} />} />

      <section style={{ padding: "40px 24px 24px", borderBottom: `1px solid ${border}` }}>
        <div style={{ maxWidth: 900, margin: "0 auto" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: gold, letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 10 }}>
            학원 커뮤니티 글쓰기
          </div>
          <h1 style={{ fontSize: "clamp(22px, 2.6vw, 30px)", fontWeight: 800, margin: 0, letterSpacing: "-0.025em", lineHeight: 1.3 }}>
            새 글 쓰기
          </h1>
        </div>
      </section>

      <section style={{ padding: "32px 24px 64px", background: bgAlt, minHeight: "60vh" }}>
        <div style={{ maxWidth: 900, margin: "0 auto" }}>
          {block ? (
            <div style={{ padding: "48px 24px", borderRadius: 14, background: cardBg, border: `1px solid ${border}`, textAlign: "center" }}>
              <LockKeyhole size={32} color={gold} strokeWidth={1.9} aria-hidden="true" className={styles.lockIcon} />
              <p className={styles.lockTitle} style={{ fontSize: 15.5, fontWeight: 700, margin: "0 0 18px", letterSpacing: "-0.01em" }}>{block.reason}</p>
              <Link to={block.cta.to} className={styles.loginLink} style={{ background: gold }}>
                {block.cta.label}&nbsp;→
              </Link>
            </div>
          ) : (
            <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {draft.errorMessage && (
                <div role="alert" style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(220,38,38,0.1)", border: "1px solid rgba(220,38,38,0.25)", color: "#fca5a5", fontSize: 12.5, fontWeight: 600, lineHeight: 1.5, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <span>{draft.errorMessage}</span>
                  <button type="button" disabled={submitting} onClick={draft.retrySave} style={{ padding: "7px 10px", borderRadius: 8, border: "none", background: gold, color: "#0A0E1A", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>다시 저장</button>
                </div>
              )}
              {draft.newerDraft && (
                <div role="alert" style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(212,160,76,0.10)", border: "1px solid rgba(212,160,76,0.25)", color: gold, fontSize: 12.5, fontWeight: 600, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <span>다른 탭에서 더 최신 초안이 저장되었습니다.</span>
                  <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button type="button" disabled={submitting} onClick={draft.acceptNewerDraft} style={{ padding: "7px 10px", borderRadius: 8, border: "none", background: gold, color: "#0A0E1A", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>다른 탭 초안 불러오기</button>
                    <button type="button" disabled={submitting} onClick={draft.keepCurrentDraft} style={{ padding: "7px 10px", borderRadius: 8, border: `1px solid ${border}`, background: "transparent", color: textSecondary, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>현재 내용 유지</button>
                  </span>
                </div>
              )}
              {draftStatusLabel && !draft.errorMessage && (
                <div role="status" style={{ color: textMuted, fontSize: 12, fontWeight: 600 }}>{draftStatusLabel}</div>
              )}
              {draftRestored && (
                <div style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(212,160,76,0.10)", border: "1px solid rgba(212,160,76,0.25)", color: gold, fontSize: 12, fontWeight: 600, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <span>✓ 이전에 저장된 작성 내용을 복구했어요.</span>
                  <button type="button" disabled={submitting} onClick={() => {
                    draft.clearDraft();
                    setTitle(""); setContent(""); setSelectedBoard(initialBoard); setDraftRestored(false);
                    setIsPinned(false); setIsUrgent(false); setFiles([]); setRestoredAttachmentMeta([]); setAttachmentReselectRequired(false);
                  }} style={{ background: "transparent", border: "none", color: textSecondary, fontSize: 11, cursor: "pointer", fontWeight: 500 }}>새로 작성</button>
                </div>
              )}
              {attachmentReselectRequired && (
                <div role="status" style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(212,160,76,0.08)", border: "1px solid rgba(212,160,76,0.2)", color: textSecondary, fontSize: 12, lineHeight: 1.5 }}>
                  본문 초안은 복구했습니다.
                  {restoredAttachmentMeta.length > 0 && ` 이전 첨부: ${restoredAttachmentMeta.map((attachment) => attachment.name).join(", ")}.`}
                  {" "}보안상 첨부파일은 다시 선택해 주세요.
                </div>
              )}
              {/* 게시판 선택 */}
              <Field label="게시판" textSecondary={textSecondary}>
                <select
                  value={selectedBoard}
                  onChange={(e) => setSelectedBoard(e.target.value as LandingCommunityBoard)}
                  disabled={submitting || pendingUpload != null}
                  data-testid="landing-community-write-board-select"
                  style={{
                    width: "100%", padding: "11px 14px", borderRadius: 10,
                    border: `1px solid ${border}`, background: cardBg,
                    color: textPrimary, fontSize: 14, fontFamily: "inherit", outline: "none",
                  }}
                >
                  {allowedBoards.map((b) => (
                    <option key={b} value={b} style={{ background: "#0A0E1A", color: textPrimary }}>{LANDING_COMMUNITY_BOARD_LABEL[b]}</option>
                  ))}
                </select>
                {!isStaff ? (
                  <p style={{ marginTop: 6, fontSize: 12, color: textMuted, lineHeight: 1.5 }}>
                    공지/자료실 작성은 강사·운영진만 가능합니다.
                  </p>
                ) : (
                  <p style={{ marginTop: 6, fontSize: 12, color: textMuted, lineHeight: 1.5 }}>
                    질문게시판(QnA)은 학생이 질문하고 강사가 답변하는 구조입니다. 강사·운영진은 학생 글에 답변으로 응대해 주세요.
                  </p>
                )}
              </Field>

              {/* 제목 */}
              <Field label="제목" textSecondary={textSecondary} required>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={submitting || pendingUpload != null}
                  maxLength={200}
                  placeholder="제목을 입력하세요"
                  data-testid="landing-community-write-title"
                  required
                  style={{
                    width: "100%", padding: "11px 14px", borderRadius: 10,
                    border: `1px solid ${border}`, background: cardBg,
                    color: textPrimary, fontSize: 15, fontFamily: "inherit", outline: "none",
                  }}
                />
              </Field>

              {/* 내용 */}
              <Field label="내용" textSecondary={textSecondary} required>
                <div className={styles.previewBar}>
                  <div className={styles.formatGuide} style={{ color: textSecondary }}>
                    <strong>**굵게**</strong> · <em>*기울임*</em> · <span>## 소제목</span> · <span>- 목록</span> · <span>[링크](url)</span> · <span>![이미지](url)</span>
                  </div>
                  <button type="button" onClick={() => setShowPreview((p) => !p)} disabled={submitting}
                    data-testid="landing-community-write-preview-toggle"
                    className={styles.previewButton}
                    aria-pressed={showPreview}
                    style={{ padding: "5px 12px", borderRadius: 999, background: showPreview ? gold : "transparent", color: showPreview ? "#0A0E1A" : textSecondary, border: `1px solid ${showPreview ? gold : border}`, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                  >{showPreview ? "✓ 미리보기" : "미리보기"}</button>
                </div>
                {showPreview ? (
                  <div
                    style={{
                      width: "100%", minHeight: 200, padding: "12px 14px", borderRadius: 10,
                      border: `1px solid ${border}`, background: cardBg,
                      color: textPrimary, fontSize: 14.5, fontFamily: "inherit",
                      lineHeight: 1.7, overflow: "auto",
                    }}
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                ) : (
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    disabled={submitting || pendingUpload != null}
                    rows={12}
                    maxLength={20000}
                    placeholder="본문 내용을 입력하세요. 줄바꿈은 그대로 표시됩니다."
                    data-testid="landing-community-write-content"
                    required
                    style={{
                      width: "100%", padding: "12px 14px", borderRadius: 10,
                      border: `1px solid ${border}`, background: cardBg,
                      color: textPrimary, fontSize: 14.5, fontFamily: "inherit", outline: "none",
                      resize: "vertical", lineHeight: 1.7,
                    }}
                  />
                )}
              </Field>

              {/* 이미지 첨부 (P3) — 최대 5장, 각 5MB. backend validation 따름. */}
              <Field label="이미지 첨부 (선택)" textSecondary={textSecondary}>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  disabled={submitting || Boolean(pendingUpload && !pendingUpload.canReplace && filesMatch)}
                  data-testid="landing-community-write-files"
                  onChange={(e) => {
                    const incoming = Array.from(e.target.files || []);
                    e.currentTarget.value = "";
                    const list = selectCommunityFiles([], incoming.filter((file) => file.type.startsWith("image/")).slice(0, 5), 0, setErr);
                    if (incoming.length > 5) setErr("사진은 최대 5장까지 첨부할 수 있습니다.");
                    if (incoming.some((file) => !file.type.startsWith("image/"))) setErr("이미지 파일만 첨부할 수 있습니다.");
                    setFiles(list);
                    setRestoredAttachmentMeta([]);
                    setAttachmentReselectRequired(false);
                  }}
                  style={{ fontSize: 13, color: textSecondary }}
                />
                {files.length > 0 && (
                  <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {files.map((f, i) => (
                      <span key={i} style={{ fontSize: 12, padding: "4px 10px", borderRadius: 999, background: cardBg, border: `1px solid ${border}`, color: textPrimary }}>
                        {f.name}
                      </span>
                    ))}
                  </div>
                )}
                <p style={{ marginTop: 6, fontSize: 11.5, color: textMuted, lineHeight: 1.5 }}>이미지만 업로드 가능합니다. 최대 5장, 한 장 5MB 이내.</p>
              </Field>

              {/* 학원장 옵션 */}
              {isStaff && (
                <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5, color: textPrimary, cursor: "pointer" }}>
                    <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} disabled={submitting || pendingUpload != null} />
                    상단 고정
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5, color: textPrimary, cursor: "pointer" }}>
                    <input type="checkbox" checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} disabled={submitting || pendingUpload != null} />
                    중요 표시
                  </label>
                </div>
              )}

              {err && (
                <div role="alert" style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(220,38,38,0.1)", border: "1px solid rgba(220,38,38,0.25)", color: "#fca5a5", fontSize: 13, fontWeight: 500 }}>{err}</div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                <button type="button" onClick={() => navigate(`/landing/community/${initialBoard}`)} disabled={submitting}
                  style={{ padding: "11px 22px", borderRadius: 10, background: "transparent", border: `1px solid ${border}`, color: textSecondary, fontSize: 14, fontWeight: 600, cursor: submitting ? "not-allowed" : "pointer" }}
                >취소</button>
                <button type="submit" disabled={submitting || draft.newerDraft != null || !title.trim() || !content.trim()}
                  data-testid="landing-community-write-submit"
                  style={{
                    padding: "11px 26px", borderRadius: 10, border: "none",
                    background: (submitting || !title.trim() || !content.trim()) ? "rgba(255,255,255,0.08)" : gold,
                    color: (submitting || !title.trim() || !content.trim()) ? textMuted : "#0A0E1A",
                    fontSize: 14, fontWeight: 700, letterSpacing: "-0.01em",
                    cursor: (submitting || !title.trim() || !content.trim()) ? "not-allowed" : "pointer",
                  }}
                >{submitting ? "저장 중..." : pendingUpload ? "첨부 다시 시도" : "글 등록"}</button>
              </div>
            </form>
          )}
        </div>
      </section>

      <LandingFooter config={cfg} sections={cfg.sections || []} tokens={FOOTER_TOKENS_DARK} />
      <LandingRoleFab />
    </div>
  );
}

function Field({ label, required, textSecondary, children }: { label: string; required?: boolean; textSecondary: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "block" }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: textSecondary, marginBottom: 7, letterSpacing: "0.02em" }}>
        {label}{required && <span style={{ color: "#ef4444", marginLeft: 4 }}>*</span>}
      </div>
      {children}
    </label>
  );
}
