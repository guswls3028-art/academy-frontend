/**
 * PATH: src/app_admin/domains/videos/components/VideoTreeView.tsx
 *
 * 폴더·차시 트리 진입 화면 (보조 진입점)
 * — KPI 인박스(기본)에서 「폴더별 탐색」 토글 시 노출
 *
 */
import { useState, useMemo, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/shared/ui/confirm";
import { FilePlus, Video, Folder, Eye, ArrowUpDown, Play, FileVideo } from "lucide-react";
import { Badge, Button, EmptyState, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { AdminModal, ModalHeader, ModalBody, ModalFooter, MODAL_WIDTH } from "@/shared/ui/modal";
import Breadcrumb from "@/shared/ui/navigation/PathBreadcrumb";
import SessionExplorerTree from "@/shared/ui/domain/SessionExplorerTree";
import { useSessionExplorer } from "@/shared/ui/domain/useSessionExplorer";
import { TreeSearch, treeMatches } from "@/shared/ui/domain";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import { useVideoUploadDialogs } from "@/shared/media/video/videoUploadDialogs";
import VideoThumbnail from "../ui/VideoThumbnail";
import VideoStatusBadge from "../ui/VideoStatusBadge";
import {
  fetchSessionVideos,
  fetchPublicSession,
  preparePublicSession,
  fetchVideoFolders,
  createVideoFolder,
  deleteVideo,
  retryVideo,
  getRetryErrorMessage,
  type Video as ApiVideo,
  type VideoFolder,
} from "../api/videos.api";
import { canShowRetryButton } from "../constants/videoProcessing";
import { logRetryAttempt, logRetryError } from "@/shared/api/retryLogger";
import { feedback } from "@/shared/ui/feedback/feedback";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { asyncStatusStore } from "@/shared/ui/asyncStatus";
import VideoDetailOverlay from "../pages/VideoDetailOverlay";
import VideoEditModal from "./features/video-detail/modals/VideoEditModal";
import VideoReorderModal from "./VideoReorderModal";
import { adminVideoQueryKeys } from "../queryKeys";
import {
  formatRoundedVideoDuration,
  formatVideoTimeAgo,
  formatVideoViewCount,
} from "@/shared/media/video/videoFormat";
import panelStyles from "@/shared/ui/domain/PanelWithTreeLayout.module.css";
import styles from "./VideoExplorer.module.css";

const NO_FOLDERS: VideoFolder[] = [];

export default function VideoTreeView() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const tree = useSessionExplorer("영상", adminVideoQueryKeys.lectures, adminVideoQueryKeys.lectureSessionsAll, true);
  const [videoSearch, setVideoSearch] = useState("");
  const uploads = useVideoUploadDialogs();
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [addChoiceModalOpen, setAddChoiceModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ApiVideo | null>(null);
  const [reorderOpen, setReorderOpen] = useState(false);

  const overlayVideoId = searchParams.get("videoId") ? Number(searchParams.get("videoId")) : null;
  const overlayLectureId = searchParams.get("lectureId") ? Number(searchParams.get("lectureId")) : null;
  const overlaySessionId = searchParams.get("sessionId") ? Number(searchParams.get("sessionId")) : null;
  const isOverlayOpen = overlayVideoId != null && overlayLectureId != null && overlaySessionId != null;

  const openOverlay = useCallback(
    (videoId: number, lectureId: number, sessionId: number) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set("videoId", String(videoId));
          next.set("lectureId", String(lectureId));
          next.set("sessionId", String(sessionId));
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const closeOverlay = useCallback(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const name of ["videoId", "lectureId", "sessionId"]) next.delete(name);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const {
    data: publicSession,
    isLoading: publicSessionLoading,
    isError: publicSessionError,
    refetch: refetchPublicSession,
  } = useQuery({
    queryKey: adminVideoQueryKeys.publicSession,
    queryFn: fetchPublicSession,
    enabled: true,
    staleTime: 60_000,
  });

  const {
    data: publicFolders = NO_FOLDERS,
    isLoading: publicFoldersLoading,
    isError: publicFoldersError,
    refetch: refetchPublicFolders,
  } = useQuery({
    queryKey: adminVideoQueryKeys.foldersForSession(publicSession?.session_id),
    queryFn: () => fetchVideoFolders(publicSession!.session_id),
    enabled: !!publicSession?.session_id,
  });

  const selectedSession = tree.selection;
  const folder = publicFolders.find((item) => tree.requested === `folder-${item.id}`);
  const selectedPublicFolderId = folder?.id ?? null;
  const isPublicSelection = tree.requested === "public" || !!folder;
  const childFolders = isPublicSelection
    ? publicFolders.filter((item) => item.parent_id === selectedPublicFolderId)
    : [];
  const selectedFolderId = folder ? -folder.id : tree.requested === "public" ? "public" : selectedSession?.session.id ?? null;
  const publicRequested = tree.requested === "public" || tree.requested?.startsWith("folder-");
  const extraRoot = useMemo(() => ({ label: "전체공개영상", folders: publicFolders }), [publicFolders]);

  const {
    data: sessionVideos = [],
    isLoading: sessionVideosLoading,
    isError: sessionVideosError,
    refetch: refetchSessionVideos,
  } = useQuery({
    queryKey: adminVideoQueryKeys.sessionVideosScoped(selectedFolderId),
    queryFn: () => fetchSessionVideos(selectedFolderId as number),
    enabled: typeof selectedFolderId === "number" && selectedFolderId > 0,
  });

  const {
    data: publicVideos = [],
    isLoading: publicVideosLoading,
    isError: publicVideosError,
    refetch: refetchPublicVideos,
  } = useQuery({
    queryKey: adminVideoQueryKeys.sessionVideosInFolder(publicSession?.session_id, selectedPublicFolderId),
    queryFn: () => {
      if (selectedPublicFolderId) {
        return fetchSessionVideos(publicSession!.session_id).then((videos) =>
          videos.filter((v) => v.folder === selectedPublicFolderId)
        );
      }
      return fetchSessionVideos(publicSession!.session_id).then((videos) =>
        videos.filter((v) => !v.folder)
      );
    },
    enabled: isPublicSelection && !!publicSession?.session_id && !publicFoldersError && !publicSessionError,
  });

  const unsortedVideos = isPublicSelection ? publicVideos : sessionVideos;
  const videos = useMemo(
    () =>
      [...unsortedVideos].sort((a, b) => {
        const orderDiff = (a.order ?? 1) - (b.order ?? 1);
        if (orderDiff !== 0) return orderDiff;
        const titleCmp = (a.title ?? "").localeCompare(b.title ?? "", "ko");
        return titleCmp !== 0 ? titleCmp : a.id - b.id;
      }),
    [unsortedVideos]
  );
  const visibleVideos = videos.filter((video) => treeMatches(videoSearch, video.title ?? ""));
  const videosLoading = publicRequested
    ? publicSessionLoading || publicVideosLoading || publicFoldersLoading
    : sessionVideosLoading;
  const videosError = publicRequested
    ? publicSessionError || publicFoldersError || publicVideosError
    : sessionVideosError;
  const breadcrumbPath = [...tree.path];
  if (isPublicSelection) {
    breadcrumbPath.push({ id: "public", name: "전체공개영상" });
    const parents = new Map(publicFolders.map((item) => [item.id, item]));
    let current = folder;
    while (current) {
      breadcrumbPath.splice(2, 0, { id: `folder-${current.id}`, name: current.name });
      parents.delete(current.id);
      current = current.parent_id == null ? undefined : parents.get(current.parent_id);
    }
  }
  function selectFolder(id: string | null) {
    setVideoSearch("");
    tree.select(id);
  }

  const openVideoDetail = (video: ApiVideo) => {
    if (isPublicSelection && publicSession && video.session_id === publicSession.session_id) {
      openOverlay(video.id, publicSession.lecture_id, publicSession.session_id);
      return;
    }
    if (video.session_id && selectedSession) {
      openOverlay(video.id, selectedSession.lecture.id, selectedSession.session.id);
      return;
    }
    const lecWithSession = tree.groups.find((l) =>
      l.sessions.some((s) => s.id === video.session_id)
    );
    const sess = lecWithSession?.sessions.find((s) => s.id === video.session_id);
    if (lecWithSession && sess) {
      openOverlay(video.id, lecWithSession.id, sess.id);
    }
  };

  const openUploadModal = (sessionId: number) => {
    uploads.open(sessionId, isPublicSelection ? selectedPublicFolderId : null);
  };

  const publicSessionMutation = useMutation({
    mutationFn: () => preparePublicSession(),
    onSuccess: (session) => {
      queryClient.setQueryData(adminVideoQueryKeys.publicSession, session);
    },
  });
  const { mutateAsync: preparePublic } = publicSessionMutation;

  const startPublicUpload = async () => {
    try {
      const session = await preparePublic();
      setAddChoiceModalOpen(false);
      openUploadModal(session.session_id);
    } catch (error) {
      feedback.error(getApiErrorMessage(error, "공개 영상 공간을 준비하지 못했습니다. 다시 시도해 주세요."));
    }
  };

  const folderCreation = useMutation({
    mutationFn: async ({ name, parentId }: { name: string; parentId: number | null }) => {
      const session = await preparePublic();
      await createVideoFolder(session.session_id, name, parentId);
      return session.session_id;
    },
    onSuccess: async (sessionId) => {
      await queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.foldersForSession(sessionId) });
      setNewFolderName("");
      setNewFolderOpen(false);
    },
    onError: (e) => {
      feedback.error(getApiErrorMessage(e, "폴더 생성에 실패했습니다."));
    },
  });
  const canCreate = !!newFolderName.trim() && !folderCreation.isPending && !publicSessionMutation.isPending
    && isPublicSelection && !tree.failed && !videosLoading && !videosError;
  function handleCreateFolder() {
    if (canCreate) folderCreation.mutate({ name: newFolderName.trim(), parentId: selectedPublicFolderId });
  }

  const retryVideoMutation = useMutation({
    mutationFn: async (payload: { videoId: number; title?: string }) => {
      logRetryAttempt(payload.videoId);
      await retryVideo(payload.videoId);
      return payload;
    },
    onSuccess: (payload) => {
      queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.sessionVideos });
      queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.folders });
      asyncStatusStore.addWorkerJob(
        payload.title ? `${payload.title} 재시도` : `영상 ${payload.videoId} 재시도`,
        String(payload.videoId),
        "video_processing"
      );
      feedback.success("재시도 요청을 보냈습니다. 우상단 작업박스에서 확인할 수 있습니다.");
    },
    onError: (e: unknown, payload) => {
      const msg = getRetryErrorMessage(e);
      if (payload?.videoId != null) logRetryError(payload.videoId, msg);
      feedback.error(msg);
    },
  });

  const deleteVideoMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: (_data, videoId) => {
      queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.sessionVideos });
      queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.folders });
      asyncStatusStore.removeTask(String(videoId));
    },
    onError: (e) => {
      feedback.error((e as Error).message || "영상 삭제에 실패했습니다.");
    },
  });

  const handleDeleteVideo = useCallback(
    async (e: React.MouseEvent, videoId: number) => {
      e.preventDefault();
      e.stopPropagation();
      const ok = await confirm({ title: "영상 삭제", message: "이 영상을 삭제하시겠습니까? 학생 시청 기록과 진도 데이터도 함께 삭제됩니다." });
      if (!ok) return;
      deleteVideoMutation.mutate(videoId);
    },
    [deleteVideoMutation, confirm]
  );

  return (
    <>
      <div className={`${panelStyles.root} ${panelStyles.explorer}`}>
        <div className={panelStyles.toolbar}>
          <Breadcrumb path={breadcrumbPath} onSelect={selectFolder} />
          <div className={panelStyles.actions}>
            {!tree.failed && !videosError && selectedFolderId != null && videos.length > 1 && (
              <Button
                intent="secondary"
                size="sm"
                onClick={() => setReorderOpen(true)}
                leftIcon={<ArrowUpDown size={ICON_FOR_BUTTON.sm} />}
                title="학생에게 보이는 영상 재생 순서를 바꿉니다"
              >
                재생 순서 바꾸기
              </Button>
            )}
            <Button intent="secondary" size="sm" onClick={() => navigate("/workspace/lectures")}>
              강의 목록
            </Button>
          </div>
        </div>

        <div className={panelStyles.body}>
          <aside data-guide="videos-tree" className={panelStyles.tree}>
            <div className={panelStyles.treeScroll}>
              {!tree.loading && !tree.failed && (
                <SessionExplorerTree
                  lectures={tree.groups}
                  extraRoot={extraRoot}
                  selected={publicRequested ? tree.requested : selectedSession?.session.id.toString() ?? null}
                  onSelect={selectFolder}
                  sessionIcon={FileVideo}
                />
              )}
            </div>
          </aside>

          <div key={selectedFolderId} className={`${panelStyles.gridWrap} ${isPublicSelection ? styles.gridWrapPublic : ""}`}>
            {isPublicSelection && (
              <div className={styles.publicHeading}>
                <Badge tone="primary" size="sm">전체공개영상</Badge>
                {!tree.loading && !tree.failed && !videosLoading && !videosError && childFolders.length > 0 && (
                  <nav aria-label="하위 폴더" className={styles.childFolders}>
                    {childFolders.map((child) => (
                      <button key={child.id} type="button" onClick={() => selectFolder(`folder-${child.id}`)}>
                        <Folder size={ICON_FOR_BUTTON.sm} aria-hidden />
                        <span>{child.name}</span>
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            )}
            {tree.loading ? (
              <div className={panelStyles.placeholder}>불러오는 중…</div>
            ) : tree.failed ? (
              <div className={`${panelStyles.placeholder} ${styles.errorPlaceholder}`}>
                <p className={panelStyles.placeholderTitle}>강의·차시 목록을 불러오지 못했습니다</p>
                <p className={panelStyles.placeholderDesc}>영상 폴더를 안전하게 선택할 수 없어 목록을 표시하지 않았습니다.</p>
                <Button
                  intent="secondary"
                  size="sm"
                  onClick={tree.retry}
                >
                  다시 시도
                </Button>
              </div>
            ) : selectedFolderId === null && !videosLoading && !videosError ? (
              <div className={panelStyles.placeholder}>
                <div className={panelStyles.placeholderIcon}>
                  <Play size={28} />
                </div>
                <p className={panelStyles.placeholderTitle}>{tree.requested ? "선택한 폴더를 찾을 수 없습니다" : "폴더를 선택하세요"}</p>
                <p className={panelStyles.placeholderDesc}>
                  목록에서 전체공개영상 또는 강의·차시를 선택하면 영상을 확인할 수 있습니다.
                </p>
              </div>
            ) : videosError ? (
              <div className={`${panelStyles.placeholder} ${styles.errorPlaceholder}`}>
                <p className={panelStyles.placeholderTitle}>영상 목록을 불러오지 못했습니다</p>
                <p className={panelStyles.placeholderDesc}>
                  빈 폴더로 오인해 다시 업로드하지 않도록 목록을 복구한 뒤 작업해 주세요.
                </p>
                <Button
                  intent="secondary"
                  size="sm"
                  onClick={() => {
                    if (publicRequested) {
                      void refetchPublicSession();
                      if (publicSession?.session_id) {
                        void refetchPublicFolders();
                        if (isPublicSelection) void refetchPublicVideos();
                      }
                    } else {
                      void refetchSessionVideos();
                    }
                  }}
                >
                  다시 시도
                </Button>
              </div>
            ) : videosLoading ? (
              <div className={panelStyles.placeholder}>
                <p className={panelStyles.placeholderTitle}>영상 목록 불러오는 중…</p>
              </div>
            ) : videos.length === 0 ? (
              <div className="flex min-h-[200px] items-center justify-center">
                <EmptyState
                  scope="panel"
                  tone="empty"
                  title={
                    isPublicSelection
                      ? "등록된 영상이 없습니다"
                      : "이 차시에 등록된 영상이 없습니다"
                  }
                  description={
                    isPublicSelection
                      ? "아래 버튼으로 전체공개영상을 업로드하세요. 프로그램에 등록된 모든 학생이 시청할 수 있습니다."
                      : "아래 버튼으로 이 차시에 영상을 추가하세요."
                  }
                  actions={
                    isPublicSelection ? (
                      <>
                        <Button intent="primary" size="sm" disabled={publicSessionMutation.isPending} onClick={() => void startPublicUpload()}>
                          영상 추가
                        </Button>
                        <Button intent="secondary" size="sm" onClick={() => setNewFolderOpen(true)}>
                          폴더 생성
                        </Button>
                      </>
                    ) : selectedSession ? (
                      <Button intent="primary" size="sm" onClick={() => openUploadModal(selectedSession.session.id)}>
                        영상 추가
                      </Button>
                    ) : null
                  }
                />
              </div>
            ) : (
              <div className={styles.collection}>
                <div className={styles.tools}>
                  <strong role="status">영상 {videoSearch ? `${visibleVideos.length} / ` : ""}{videos.length}개</strong>
                  {(videos.length > 1 || videoSearch) && (
                    <TreeSearch value={videoSearch} onChange={setVideoSearch} placeholder="이 폴더에서 영상 검색" />
                  )}
                  {isPublicSelection && publicSession ? (
                    <Button data-guide="videos-add" intent="primary" size="sm" title="추가"
                      leftIcon={<FilePlus size={ICON_FOR_BUTTON.sm} />} onClick={() => setAddChoiceModalOpen(true)}>
                      영상·폴더 추가
                    </Button>
                  ) : selectedSession && (
                    <Button intent="primary" size="sm" title="영상 추가" leftIcon={<FilePlus size={ICON_FOR_BUTTON.sm} />}
                      onClick={() => openUploadModal(selectedSession.session.id)}>
                      영상 추가
                    </Button>
                  )}
                </div>
                {!visibleVideos.length && <p role="status">검색어와 일치하는 영상이 없습니다.</p>}
                <div className={styles.grid}>
                {visibleVideos.map((v) => {
                  const durationLabel = formatRoundedVideoDuration(v.duration);
                  const hasViewCount = v.view_count != null && Number.isFinite(v.view_count);

                  return (
                    <div key={v.id} className={styles.card}>
                      <div className={styles.thumbnailWrap}>
                        <VideoThumbnail
                          title={v.title}
                          status={v.status ?? "PENDING"}
                          thumbnail_url={v.thumbnail_url}
                        />
                        {durationLabel && v.status === "READY" && (
                          <span className={styles.duration}>{durationLabel}</span>
                        )}
                        <div className={styles.statusOverlay}>
                          <VideoStatusBadge status={v.status ?? "PENDING"} />
                        </div>
                      </div>

                      <div className={styles.cardBody}>
                        <button type="button" className={styles.cardTitle} title={v.title} onClick={() => openVideoDetail(v)}>
                          {v.title || "제목 없는 영상"}
                        </button>
                        <div className={styles.cardMeta}>
                          {v.source_type === "youtube" && (
                            <span className={styles.sourceChip}>YouTube</span>
                          )}
                          {v.source_type === "youtube" && (hasViewCount || v.created_at) && <span className={styles.metaDot}>·</span>}
                          {hasViewCount && (
                            <>
                              <span className={styles.viewCount}>
                                <Eye className={styles.viewIcon} />
                                조회수 {formatVideoViewCount(v.view_count!)}회
                              </span>
                            </>
                          )}
                          {hasViewCount && v.created_at && <span className={styles.metaDot}>·</span>}
                          {v.created_at && <span>{formatVideoTimeAgo(v.created_at)}</span>}
                        </div>
                      </div>

                      <div className={styles.cardActions}>
                        {canShowRetryButton(v) && (
                          <Button
                            intent="primary"
                            size="sm"
                            disabled={retryVideoMutation.isPending}
                            onClick={async (e) => {
                              e.stopPropagation();
                              const ok = await confirm({
                                title: "영상 재시도",
                                message: "재시도할까요? 진행 중인 작업이 있으면 취소 후 다시 제출됩니다.",
                                confirmText: "재시도",
                              });
                              if (ok) {
                                retryVideoMutation.mutate({ videoId: v.id, title: v.title });
                              }
                            }}
                            title="재시도"
                          >
                            {retryVideoMutation.isPending ? "요청 중…" : "재시도"}
                          </Button>
                        )}
                        <Button
                          intent="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditTarget(v);
                          }}
                          title="수정"
                        >
                          수정
                        </Button>
                        <Button
                          intent="ghost"
                          size="sm"
                          disabled={deleteVideoMutation.isPending}
                          onClick={(e) => handleDeleteVideo(e, v.id)}
                          title="삭제"
                        >
                          삭제
                        </Button>
                      </div>
                    </div>
                  );
                })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>


      {addChoiceModalOpen && (
        <AdminModal
          open={addChoiceModalOpen}
          onClose={() => setAddChoiceModalOpen(false)}
          width={MODAL_WIDTH.sm}
        >
          <ModalHeader title="추가하기" />
          <ModalBody>
            <div className="space-y-3">
              <button
                type="button"
                disabled={publicSessionMutation.isPending}
                onClick={() => void startPublicUpload()}
                className="w-full flex items-center gap-3 p-4 rounded-lg border border-[var(--color-border-divider)] hover:border-[var(--color-brand-primary)] hover:bg-[var(--color-bg-surface-hover)] transition-all text-left"
              >
                <div className="w-10 h-10 rounded-lg bg-[var(--color-brand-primary)]/10 flex items-center justify-center">
                  <Video size={20} className="text-[var(--color-brand-primary)]" />
                </div>
                <div className="flex-1">
                  <div className="text-sm font-semibold text-[var(--color-text-primary)]">영상 업로드</div>
                  <div className="text-xs text-[var(--color-text-muted)] mt-0.5">새로운 영상을 업로드합니다</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddChoiceModalOpen(false);
                  setNewFolderOpen(true);
                }}
                className="w-full flex items-center gap-3 p-4 rounded-lg border border-[var(--color-border-divider)] hover:border-[var(--color-brand-primary)] hover:bg-[var(--color-bg-surface-hover)] transition-all text-left"
              >
                <div className="w-10 h-10 rounded-lg bg-[var(--color-brand-primary)]/10 flex items-center justify-center">
                  <Folder size={20} className="text-[var(--color-brand-primary)]" />
                </div>
                <div className="flex-1">
                  <div className="text-sm font-semibold text-[var(--color-text-primary)]">폴더 생성</div>
                  <div className="text-xs text-[var(--color-text-muted)] mt-0.5">새로운 폴더를 생성합니다</div>
                </div>
              </button>
            </div>
          </ModalBody>
          <ModalFooter
            right={
              <Button intent="secondary" onClick={() => setAddChoiceModalOpen(false)}>
                취소
              </Button>
            }
          />
        </AdminModal>
      )}

      {newFolderOpen && (
        <AdminModal
          open={newFolderOpen}
          onClose={() => {
            setNewFolderOpen(false);
            setNewFolderName("");
          }}
          width={MODAL_WIDTH.sm}
          closeDisabled={folderCreation.isPending}
          onEnterConfirm={handleCreateFolder}
        >
          <ModalHeader title="새 폴더" />
          <ModalBody>
            <div className="space-y-3">
              <div>
                <label className="text-sm font-semibold text-[var(--color-text-primary)] mb-2 block">
                  폴더 이름
                </label>
                <input
                  type="text"
                  value={newFolderName}
                  disabled={folderCreation.isPending}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="폴더 이름을 입력하세요"
                  autoFocus
                  className="w-full px-3 py-2 border border-[var(--color-border-divider)] rounded-lg text-sm focus:outline-none focus:border-[var(--color-brand-primary)]"
                />
              </div>
            </div>
          </ModalBody>
          <ModalFooter
            left={
              <Button
                intent="secondary"
                disabled={folderCreation.isPending}
                onClick={() => {
                  setNewFolderOpen(false);
                  setNewFolderName("");
                }}
              >
                취소
              </Button>
            }
            right={
              <Button intent="primary" onClick={handleCreateFolder} disabled={!canCreate}>
                {folderCreation.isPending ? "생성 중…" : "생성"}
              </Button>
            }
          />
        </AdminModal>
      )}
      {editTarget && (
        <VideoEditModal
          open={!!editTarget}
          onClose={() => setEditTarget(null)}
          videoId={editTarget.id}
          initialTitle={editTarget.title}
          initialOrder={editTarget.order ?? 1}
          initialAllowSkip={editTarget.allow_skip}
          initialMaxSpeed={editTarget.max_speed}
        />
      )}
      {isOverlayOpen && (
        <VideoDetailOverlay
          videoId={overlayVideoId!}
          lectureId={overlayLectureId!}
          sessionId={overlaySessionId!}
          onClose={closeOverlay}
        />
      )}
      <VideoReorderModal
        open={reorderOpen}
        onClose={() => setReorderOpen(false)}
        videos={videos}
        sessionTitle={
          isPublicSelection
            ? "전체공개영상"
            : selectedSession
              ? formatSessionBlockLabel(selectedSession.session)
              : undefined
        }
        onSaved={() => {
          queryClient.invalidateQueries({ queryKey: adminVideoQueryKeys.sessionVideos });
        }}
      />
    </>
  );
}
