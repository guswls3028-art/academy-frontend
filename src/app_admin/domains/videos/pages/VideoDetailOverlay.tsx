/**
 * PATH: src/features/videos/pages/VideoDetailOverlay.tsx
 * 영상 상세 오버레이 — VideoExplorerPage 그리드 위에 우측 와이드 드로어로 표시
 * YouTube-style layout: Player → Title + Engagement → Comments → Settings
 */

import { useEffect, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { deleteVideo, getRetryErrorMessage } from "../api/videos.api";
import type { VideoStats } from "../api/videos.api";
import { canShowRetryButton } from "../constants/videoProcessing";
import { logRetryAttempt, logRetryError } from "@/shared/api/retryLogger";
import { feedback } from "@/shared/ui/feedback/feedback";
import { asyncStatusStore } from "@/shared/ui/asyncStatus/asyncStatusStore";
import { Button, CloseButton } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { openStudentSupportPreview } from "@/shared/studentSupport/studentSupport.api";
import {
  VIDEO_COMPLETION_PERCENT,
  isVideoProgressComplete,
  normalizeVideoProgressRatio,
} from "@/shared/api/contracts/videos";

import { styles } from "./VideoDetail.styles";
import { watchLogsPath } from "@/shared/media/video/watchLogs";

import PermissionModal from "@admin/domains/videos/components/features/video-detail/modals/PermissionModal";
import VideoPreviewSection from "@admin/domains/videos/components/features/video-detail/components/VideoPreviewSection";
import { LessonCaptions } from "../components/captions/LessonCaptions";
import VideoSourceDownload from "@/shared/media/video/VideoSourceDownload";
import VideoPolicySection from "@admin/domains/videos/components/features/video-detail/components/VideoPolicySection";
import VideoStudentsSection from "@admin/domains/videos/components/features/video-detail/components/VideoStudentsSection";
import VideoEngagementBar from "@admin/domains/videos/components/features/video-detail/components/VideoEngagementBar";
import AdminCommentSection from "@admin/domains/videos/components/features/video-detail/components/AdminCommentSection";
import type { TabKey } from "@admin/domains/videos/components/features/video-permission/permission.types";
import VideoEditModal from "@admin/domains/videos/components/features/video-detail/modals/VideoEditModal";
import VideoPlacementsModal from "@admin/domains/videos/components/features/video-detail/modals/VideoPlacementsModal";
import { formatVideoBytes, formatVideoDuration, formatVideoUploadedAt } from "@/shared/media/video/videoFormat";
import { adminVideoQueryKeys } from "../queryKeys";
import "./VideoDetailPage.css";

/* ── Chevron icon for collapsible ── */
function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={[
        "video-detail-chevron",
        open && "video-detail-chevron--open",
      ].filter(Boolean).join(" ")}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

interface VideoDetailOverlayProps {
  videoId: number;
  lectureId: number;
  sessionId: number;
  onClose: () => void;
}

export default function VideoDetailOverlay({
  videoId,
  sessionId,
  onClose,
}: VideoDetailOverlayProps) {
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const panelRef = useRef<HTMLDivElement>(null);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [permissionTab, setPermissionTab] = useState<TabKey>("permission");
  const [supportOpeningStudentId, setSupportOpeningStudentId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [placementsOpen, setPlacementsOpen] = useState(false);

  // Close on Escape
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && !permissionOpen && !placementsOpen) {
        onClose();
      }
    },
    [onClose, permissionOpen, placementsOpen]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prev;
    };
  }, [handleKeyDown]);

  const deleteMutation = useMutation({
    mutationFn: () => deleteVideo(videoId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminVideoQueryKeys.sessionVideos });
      qc.invalidateQueries({ queryKey: adminVideoQueryKeys.statsForVideo(videoId) });
      asyncStatusStore.removeTask(String(videoId));
      onClose();
    },
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (e as Error)?.message ||
        "\uC601\uC0C1 \uC0AD\uC81C\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4.";
      feedback.error(msg);
    },
  });

  const retryMutation = useMutation({
    mutationFn: async () => {
      logRetryAttempt(videoId);
      await api.post(`/media/videos/${videoId}/retry/`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminVideoQueryKeys.statsForVideo(videoId) });
      qc.invalidateQueries({ queryKey: adminVideoQueryKeys.sessionVideos });
      asyncStatusStore.addWorkerJob(
        `영상 ${videoId} 재시도`,
        String(videoId),
        "video_processing"
      );
      feedback.success("재시도 요청을 보냈습니다.");
    },
    onError: (e: unknown) => {
      const msg = getRetryErrorMessage(e);
      logRetryError(videoId, msg);
      feedback.error(msg);
    },
  });

  const { data, isLoading, isError, refetch } = useQuery<VideoStats>({
    queryKey: adminVideoQueryKeys.statsForVideo(videoId),
    queryFn: async () => {
      const res = await api.get(`/media/videos/${videoId}/stats/`);
      return res.data as VideoStats;
    },
    enabled: !!videoId,
    retry: 1,
  });

  const video = data?.video;
  const durationLabel = video ? formatVideoDuration(video.duration) : null;
  const students = data?.students ?? [];
  const total = students.length;
  const completed100 = students.filter((s) => normalizeVideoProgressRatio(s.progress) >= 1).length;
  const progressSum = students.reduce((a, s) => a + normalizeVideoProgressRatio(s.progress), 0);
  const avgProgress = total > 0 ? progressSum / total : 0;
  const completed90 = students.filter((s) => isVideoProgressComplete(s.progress, s.completed)).length;

  const openModal = (tab: TabKey) => {
    setPermissionTab(tab);
    setPermissionOpen(true);
  };

  const openStudentView = async (studentId: number) => {
    if (supportOpeningStudentId != null) return;
    setSupportOpeningStudentId(studentId);
    try {
      await openStudentSupportPreview(studentId);
    } catch (error) {
      feedback.error((error as Error)?.message || "학생 화면을 열지 못했습니다.");
    } finally {
      setSupportOpeningStudentId(null);
    }
  };

  const content = (
    <>
      <div className="ds-overlay-backdrop" onClick={onClose} aria-hidden />

      <div className="ds-overlay-wrap ds-overlay-wrap--drawer-wide">
        <div
          ref={panelRef}
          className="ds-overlay-panel"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="영상 상세"
        >
          <CloseButton
            className="ds-overlay-panel__close"
            onClick={onClose}
          />

          <div className="ds-overlay-body">
            {isLoading ? (
              <div className="space-y-4 p-4 animate-pulse">
                <div className="video-detail-skeleton video-detail-skeleton--title" />
                <div className="video-detail-skeleton video-detail-skeleton--subtitle" />
                <div className="video-detail-skeleton video-detail-skeleton--player" />
              </div>
            ) : isError || !video ? (
              <div className="video-detail-load-error" role="alert">
                <strong>영상 상세를 불러오지 못했습니다</strong>
                <span>네트워크 상태를 확인한 뒤 다시 시도해 주세요.</span>
                <Button type="button" intent="primary" size="sm" onClick={() => void refetch()}>
                  다시 시도
                </Button>
              </div>
            ) : (
              <>
                {/* ── YouTube-style layout ── */}
                <div className={styles.layout.root}>
                  {/* LEFT: Player → Title+Engagement → Comments → Settings */}
                  <div className={styles.layout.left}>
                    {/* 1. Video Player — cinematic, no card wrapper */}
                    <VideoPreviewSection
                      hlsSrc={video.hls_url ?? null}
                      status={video.status}
                      sourceType={video.source_type ?? null}
                      youtubeVideoId={video.youtube_video_id ?? null}
                      progressPercent={video.encoding_progress ?? null}
                      errorReason={video.error_reason ?? null}
                      onRetry={
                        canShowRetryButton(video)
                          ? () => retryMutation.mutate()
                          : undefined
                      }
                      isRetrying={retryMutation.isPending}
                    />

                    {/* 2. Title + Meta — YouTube style below player */}
                    <div className="video-detail-title-block">
                      <h1 className="video-detail-title">
                        {video.title}
                      </h1>
                      <div className="video-detail-meta">
                        {video.created_at && (
                          <time dateTime={video.created_at}>{formatVideoUploadedAt(video.created_at)}</time>
                        )}
                        {durationLabel && (
                          <>
                            <span className="video-detail-dot">·</span>
                            <span>{durationLabel}</span>
                          </>
                        )}
                        {video.file_size && (
                          <>
                            <span className="video-detail-dot">·</span>
                            <span>{formatVideoBytes(video.file_size)}</span>
                          </>
                        )}
                        <span className="video-detail-meta-spacer" />
                        {video.visibility === "ENROLLED" && video.status === "READY" && video.source_type !== "youtube" && (
                          <LessonCaptions key={`captions-${videoId}`} videoId={videoId} title={video.title} />
                        )}
                        {video.source_type !== "youtube" && <VideoSourceDownload key={videoId} videoId={videoId}
                          canExport={video.status === "READY"} styles={{ action: "video-detail-action", error: "video-detail-download-error" }} />}
                        {video.status === "READY" && video.source_type !== "youtube" && <button
                          type="button" className="video-detail-action" onClick={() => setPlacementsOpen(true)}
                        >사용 차시 관리</button>}
                        <button
                          type="button"
                          onClick={() => setEditOpen(true)}
                          className="video-detail-action"
                        >
                          수정
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await confirm({ title: "삭제 확인", message: "정말 삭제하시겠습니까?", danger: true, confirmText: "삭제" });
                            if (!ok) return;
                            deleteMutation.mutate();
                          }}
                          disabled={deleteMutation.isPending}
                          className="video-detail-action video-detail-action--danger"
                        >
                          {deleteMutation.isPending ? "\uC0AD\uC81C \uC911\u2026" : "\uC0AD\uC81C"}
                        </button>
                      </div>
                    </div>

                    {/* 3. Engagement Bar — directly under title */}
                    <VideoEngagementBar
                      videoId={videoId}
                      fallbackViewCount={video.view_count}
                    />

                    {/* 4. Comments — directly under engagement (YouTube style) */}
                    <div className="video-detail-card video-detail-comments-card">
                      <AdminCommentSection videoId={videoId} />
                    </div>

                    {/* 5. Settings (Policy + Memo) — collapsible */}
                    <div className="video-detail-card video-detail-settings-card">
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(!settingsOpen)}
                        className="video-detail-settings-toggle"
                      >
                        <span className="video-detail-settings-label">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="3" />
                            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                          </svg>
                          시청 정책 · 관리자 메모
                        </span>
                        <ChevronIcon open={settingsOpen} />
                      </button>
                      {settingsOpen && (
                        <div
                          className="video-detail-settings-body"
                        >
                          <div className="video-detail-settings-section">
                            <div className="video-detail-settings-section-title">
                              학생 시청 정책
                            </div>
                            <VideoPolicySection
                              videoId={videoId}
                              initial={{
                                allow_skip: video.allow_skip,
                                max_speed: video.max_speed,
                                show_watermark: video.show_watermark,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Bottom stats */}
                    <div className="video-detail-stats">
                      <span>
                        평균 진도율{" "}
                        <strong className="video-detail-stats-value">
                          {total > 0 ? `${(avgProgress * 100).toFixed(1)}%` : "\u2014"}
                        </strong>
                      </span>
                      <span className="video-detail-stats-dot">·</span>
                      <span>
                        100% 완료{" "}
                        <strong className="video-detail-stats-value">
                          {completed100}명
                        </strong>
                      </span>
                      <span className="video-detail-stats-dot">·</span>
                      <span>
                        {VIDEO_COMPLETION_PERCENT}% 이상{" "}
                        <strong className="video-detail-stats-value">
                          {completed90}명
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* RIGHT: Student watch status */}
                  <div className={styles.layout.right}>
                    <section
                      className={styles.section.wrapper}
                      aria-labelledby="video-watch-status-heading"
                    >
                      <h2 id="video-watch-status-heading" className={styles.section.header}>
                        학생 시청 현황
                      </h2>
                      <div className={styles.section.body}>
                        <VideoStudentsSection
                          students={students}
                          onOpenPermission={() => openModal("permission")}
                          onOpenAchievement={() => openModal("achievement")}
                          onOpenLog={() => navigate(watchLogsPath(videoId, location.pathname + location.search))}
                          openingStudentId={supportOpeningStudentId}
                          onOpenStudentView={(studentId) => void openStudentView(studentId)}
                        />
                      </div>
                    </section>
                  </div>
                </div>

                {video && placementsOpen && <VideoPlacementsModal
                    key={videoId} videoId={videoId} onClose={() => setPlacementsOpen(false)} onCurrentDetached={onClose}
                />}
                {video && (
                  <VideoEditModal
                    open={editOpen}
                    onClose={() => setEditOpen(false)}
                    videoId={videoId}
                    initialTitle={video.title ?? ""}
                    initialOrder={video.order ?? 1}
                    initialAllowSkip={video.allow_skip}
                    initialMaxSpeed={video.max_speed}
                    sessionId={sessionId}
                  />
                )}

                <PermissionModal
                  open={permissionOpen}
                  onClose={() => setPermissionOpen(false)}
                  videoId={videoId}
                  courseVideo={video.visibility === "ENROLLED"}
                  initialTab={permissionTab}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );

  return createPortal(content, document.body);
}
