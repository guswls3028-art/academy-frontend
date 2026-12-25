/* eslint-disable no-restricted-syntax */
// PATH: src/app_teacher/domains/storage/pages/MyStoragePage.tsx
// 내 자료 — admin scope 인벤토리 조회/업로드/다운로드/삭제 (R-11 baseline 동결)
import { useState, useRef, useMemo, useEffect, useCallback } from "react";
import { useNavigate } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { EmptyState , ICON } from "@/shared/ui/ds";
import { setPreferFullWorkspace } from "@/core/router/MobileWorkspaceRedirect";
import { Card, SectionTitle, BackButton } from "@teacher/shared/ui/Card";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import {
  ChevronRight, Upload, Trash2, FolderPlus, Download, Search, Monitor,
} from "@teacher/shared/ui/Icons";
import {
  fetchInventoryList,
  fetchStorageQuota,
  uploadFile,
  deleteFile,
  deleteFolder,
  createFolder,
  getPresignedUrl,
  type InventoryFile,
  type InventoryFolder,
} from "../api";
import { useConfirm } from "@/shared/ui/confirm";
import { readTeacherInventoryQueryGuard, teacherStorageQueryKeys } from "../queryKeys";
import { formatStorageBytes as formatBytes } from "../storageFormat";

export default function MyStoragePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folderStack, setFolderStack] = useState<InventoryFolder[]>([]);
  const [search, setSearch] = useState("");
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [uploadMeta, setUploadMeta] = useState<{ file: File; displayName: string; description: string } | null>(null);

  const inventoryQ = useQuery({
    queryKey: teacherStorageQueryKeys.adminInventory,
    queryFn: () => fetchInventoryList("admin"),
  });
  const { data, isLoading, isError } = inventoryQ;
  const inventoryReady = inventoryQ.isSuccess && !isError && inventoryQ.fetchStatus === "idle";
  const readInventoryGuard = useCallback(
    () => readTeacherInventoryQueryGuard(qc, teacherStorageQueryKeys.adminInventory),
    [qc],
  );

  useEffect(() => {
    if (!isError) return;
    setCreateFolderOpen(false);
    setUploadMeta(null);
  }, [isError]);

  const { data: quota } = useQuery({
    queryKey: teacherStorageQueryKeys.quota,
    queryFn: fetchStorageQuota,
  });

  const items = useMemo(() => {
    const folders = (data?.folders ?? []).filter((f) => f.parentId === currentFolderId);
    const files = (data?.files ?? []).filter((f) => f.folderId === currentFolderId);
    const q = search.trim().toLowerCase();
    if (!q) return { folders, files };
    return {
      folders: folders.filter((f) => f.name.toLowerCase().includes(q)),
      files: files.filter((f) => f.displayName.toLowerCase().includes(q)),
    };
  }, [data, currentFolderId, search]);

  const uploadMut = useMutation({
    mutationFn: (u: { file: File; displayName: string; description: string }) =>
      uploadFile({
        scope: "admin",
        folderId: currentFolderId,
        displayName: u.displayName,
        description: u.description,
        icon: "file",
        file: u.file,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.adminInventory });
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.quota });
      teacherToast.success("업로드 완료");
      setUploadMeta(null);
    },
    onError: () => teacherToast.error("업로드에 실패했습니다."),
  });

  const deleteFileMut = useMutation({
    mutationFn: (file: InventoryFile) => deleteFile("admin", file.id),
    onSuccess: (_data, file) => {
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.adminInventory });
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.quota });
      teacherToast.success(`'${file.displayName || file.name}' 파일을 삭제했습니다.`);
    },
    onError: () => teacherToast.error("삭제에 실패했습니다."),
  });

  const deleteFolderMut = useMutation({
    mutationFn: (folder: InventoryFolder) => deleteFolder("admin", folder.id),
    onSuccess: (_data, folder) => {
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.adminInventory });
      teacherToast.success(`'${folder.name}' 폴더를 삭제했습니다.`);
    },
    onError: () => teacherToast.error("폴더 삭제에 실패했습니다. (내용이 있으면 먼저 비워 주세요)"),
  });

  const createFolderMut = useMutation({
    mutationFn: (name: string) => createFolder("admin", currentFolderId, name),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: teacherStorageQueryKeys.adminInventory });
      teacherToast.success("폴더 생성됨");
      setCreateFolderOpen(false);
      setFolderName("");
    },
    onError: () => teacherToast.error("폴더 생성에 실패했습니다."),
  });

  const handleDownload = async (file: InventoryFile) => {
    try {
      const { url } = await getPresignedUrl(file.r2Key);
      window.open(url, "_blank");
    } catch {
      teacherToast.error("다운로드 URL을 가져올 수 없습니다.");
    }
  };

  const enterFolder = (f: InventoryFolder) => {
    setFolderStack((s) => [...s, f]);
    setCurrentFolderId(f.id);
  };
  const goUp = () => {
    setFolderStack((s) => {
      const next = s.slice(0, -1);
      setCurrentFolderId(next.length > 0 ? next[next.length - 1].id : null);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 py-0.5">
        <BackButton onClick={() => (folderStack.length > 0 ? goUp() : navigate(-1))} />
        <h1 className="text-[17px] font-bold min-w-0 flex-1 [overflow-wrap:anywhere]" style={{ color: "var(--tc-text)" }}>
          {folderStack.length === 0 ? "자료 저장소" : folderStack[folderStack.length - 1].name}
        </h1>
        <button
          onClick={() => setCreateFolderOpen(true)}
          disabled={!inventoryReady}
          className="text-[12px] font-semibold cursor-pointer flex items-center gap-1"
          style={{
            padding: "8px 10px",
            minHeight: "var(--tc-touch-min)",
            borderRadius: "var(--tc-radius-sm)",
            border: "1px solid var(--tc-border)",
            background: "var(--tc-surface)",
            color: "var(--tc-text-secondary)",
          }}
        >
          <FolderPlus size={ICON.md} /> 폴더
        </button>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={!inventoryReady}
          className="text-[12px] font-bold cursor-pointer flex items-center gap-1"
          style={{
            padding: "8px 12px",
            minHeight: "var(--tc-touch-min)",
            borderRadius: "var(--tc-radius)",
            border: "none",
            background: "var(--tc-primary)",
            color: "var(--tc-primary-contrast)",
          }}
        >
          <Upload size={ICON.md} /> 업로드
        </button>
        <input
          ref={fileInputRef}
          type="file"
          disabled={!inventoryReady}
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setUploadMeta({ file, displayName: file.name, description: "" });
            e.target.value = "";
          }}
        />
      </div>

      {/* Quota bar */}
      {quota && (
        <Card>
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-[12px]" style={{ color: "var(--tc-text-muted)" }}>
              사용 공간 · 전체 기능
            </span>
            <span className="text-[12px] tabular-nums" style={{ color: "var(--tc-text)" }}>
              {formatBytes(quota.usedBytes)} / {formatBytes(quota.limitBytes)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="저장공간 사용률"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.min(100, (quota.usedBytes / Math.max(1, quota.limitBytes)) * 100))}
            style={{ height: 6, borderRadius: 3, background: "var(--tc-surface-soft)", overflow: "hidden" }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.min(100, (quota.usedBytes / Math.max(1, quota.limitBytes)) * 100)}%`,
                background: quota.usedBytes / quota.limitBytes > 0.9 ? "var(--tc-danger)" : "var(--tc-primary)",
                transition: "width 200ms",
              }}
            />
          </div>
        </Card>
      )}

      {/* Search */}
      <div className="flex items-center gap-2 rounded-xl"
        style={{ padding: "8px 12px", background: "var(--tc-surface)", border: "1px solid var(--tc-border)" }}>
        <Search size={ICON.sm} style={{ color: "var(--tc-text-muted)", flexShrink: 0 }} />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="이름으로 검색"
          className="flex-1 text-sm"
          style={{ border: "none", background: "transparent", color: "var(--tc-text)", outline: "none" }}
        />
      </div>

      {/* Breadcrumb */}
      {folderStack.length > 0 && (
        <div className="text-[12px] flex items-center gap-1 flex-wrap" style={{ color: "var(--tc-text-muted)" }}>
          <button onClick={() => { setFolderStack([]); setCurrentFolderId(null); }}
            className="cursor-pointer" style={{ background: "none", border: "none", padding: 0, color: "var(--tc-primary)" }}>
            자료 저장소
          </button>
          {folderStack.map((f, i) => (
            <span key={f.id}>
              <span> / </span>
              <button
                onClick={() => {
                  const next = folderStack.slice(0, i + 1);
                  setFolderStack(next);
                  setCurrentFolderId(f.id);
                }}
                className="cursor-pointer"
                style={{ background: "none", border: "none", padding: 0, color: i === folderStack.length - 1 ? "var(--tc-text)" : "var(--tc-primary)", fontWeight: i === folderStack.length - 1 ? 600 : 400 }}
              >
                {f.name}
              </button>
            </span>
          ))}
        </div>
      )}

      {isLoading && <EmptyState scope="panel" tone="loading" title="불러오는 중…" />}

      {!isLoading && isError && (
        <div role="alert">
          <EmptyState
            scope="panel"
            tone="error"
            title="자료 저장소를 불러오지 못했습니다"
            description="빈 저장소로 표시하지 않고 폴더 생성·업로드·삭제를 잠갔습니다."
            actions={
              <EmptyActionButton variant="secondary" onClick={() => void inventoryQ.refetch()}>
                다시 시도
              </EmptyActionButton>
            }
          />
        </div>
      )}

      {inventoryReady && items.folders.length === 0 && items.files.length === 0 && (
        <EmptyState
          scope="panel"
          tone="empty"
          title="자료가 없습니다"
          description="수업 자료를 올리면 커뮤니티 자료실이나 학생 인벤토리로 이어서 배포할 수 있습니다."
          actions={
            <EmptyActionButton onClick={() => fileInputRef.current?.click()}>
              파일 업로드
            </EmptyActionButton>
          }
        />
      )}

      {inventoryReady && items.folders.length > 0 && (
        <>
          <SectionTitle>폴더 ({items.folders.length})</SectionTitle>
          <div className="flex flex-col gap-1.5">
            {items.folders.map((f) => (
              <div key={f.id} className="flex items-center gap-3 rounded-xl"
                style={{
                  padding: "var(--tc-space-3) var(--tc-space-4)",
                  minHeight: "var(--tc-touch-min)",
                  background: "var(--tc-surface)",
                  border: "1px solid var(--tc-border)",
                }}>
                <button
                  onClick={() => enterFolder(f)}
                  className="flex-1 flex items-center gap-2 text-left cursor-pointer"
                  style={{ background: "none", border: "none", minWidth: 0 }}
                >
                  <span style={{ fontSize: 18 }}>📁</span>
                  <span className="text-sm font-semibold truncate" style={{ color: "var(--tc-text)" }}>
                    {f.name}
                  </span>
                </button>
                <button
                  onClick={async () => {
                    const confirmedInventory = readInventoryGuard();
                    const ok = await confirm({ title: "폴더 삭제", message: `'${f.name}' 폴더와 안의 파일을 함께 삭제합니다. 계속할까요?`, confirmText: "삭제", danger: true });
                    const currentInventory = readInventoryGuard();
                    if (ok && confirmedInventory.ready && currentInventory.ready && currentInventory.fence === confirmedInventory.fence) deleteFolderMut.mutate(f);
                  }}
                  aria-label={`${f.name} 폴더 삭제`}
                  title={`${f.name} 폴더 삭제`}
                  className="cursor-pointer shrink-0"
                  style={{ padding: 8, minWidth: 36, minHeight: 36, background: "none", border: "none", color: "var(--tc-text-muted)" }}
                >
                  <Trash2 size={ICON.md} />
                </button>
                <ChevronRight size={ICON.md} style={{ color: "var(--tc-text-muted)" }} />
              </div>
            ))}
          </div>
        </>
      )}

      {inventoryReady && items.files.length > 0 && (
        <>
          <SectionTitle>파일 ({items.files.length})</SectionTitle>
          <div className="flex flex-col gap-1.5">
            {items.files.map((f) => (
              <div key={f.id} className="flex items-center gap-3 rounded-xl"
                style={{
                  padding: "var(--tc-space-3) var(--tc-space-4)",
                  minHeight: "var(--tc-touch-min)",
                  background: "var(--tc-surface)",
                  border: "1px solid var(--tc-border)",
                }}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: "var(--tc-text)" }}>
                    {f.displayName || f.name}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--tc-text-muted)" }}>
                    {formatBytes(f.sizeBytes)} · {new Date(f.createdAt).toLocaleDateString("ko-KR")}
                  </div>
                </div>
                <button
                  onClick={() => handleDownload(f)}
                  aria-label={`${f.displayName || f.name} 다운로드`}
                  title={`${f.displayName || f.name} 다운로드`}
                  className="cursor-pointer shrink-0"
                  style={{ padding: 8, minWidth: 36, minHeight: 36, background: "none", border: "none", color: "var(--tc-primary)" }}
                >
                  <Download size={ICON.md} />
                </button>
                <button
                  onClick={async () => {
                    const confirmedInventory = readInventoryGuard();
                    const ok = await confirm({ title: "파일 삭제", message: `'${f.displayName || f.name}' 파일을 삭제합니다. 계속할까요?`, confirmText: "삭제", danger: true });
                    const currentInventory = readInventoryGuard();
                    if (ok && confirmedInventory.ready && currentInventory.ready && currentInventory.fence === confirmedInventory.fence) deleteFileMut.mutate(f);
                  }}
                  aria-label={`${f.displayName || f.name} 삭제`}
                  title={`${f.displayName || f.name} 삭제`}
                  className="cursor-pointer shrink-0"
                  style={{ padding: 8, minWidth: 36, minHeight: 36, background: "none", border: "none", color: "var(--tc-text-muted)" }}
                >
                  <Trash2 size={ICON.md} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {/* 매치업 canonical 작업 화면 진입 */}
      <SectionTitle>매치업</SectionTitle>
      <Card>
        <div className="text-[12px] leading-relaxed mb-2" style={{ color: "var(--tc-text-muted)" }}>
          문서를 선택하고 문제 영역을 직접 잘라 번호를 확인한 뒤 저장할 수 있습니다.
        </div>
        <button
          onClick={() => { setPreferFullWorkspace(true); navigate("/workspace/storage/matchup"); }}
          className="flex items-center justify-center gap-2 w-full text-sm font-semibold cursor-pointer"
          style={{
            padding: "10px",
            minHeight: "var(--tc-touch-min)",
            borderRadius: "var(--tc-radius)",
            border: "1px solid var(--tc-border-strong)",
            background: "var(--tc-surface)",
            color: "var(--tc-text)",
          }}
        >
          <Monitor size={ICON.md} /> 매치업 작업 열기
        </button>
      </Card>

      {/* Upload meta sheet */}
      <BottomSheet open={inventoryReady && uploadMeta != null} onClose={() => setUploadMeta(null)} title="업로드 정보">
        {uploadMeta && (
          <div className="flex flex-col gap-2 pb-3">
            <Field label="표시 이름">
              <input
                type="text"
                value={uploadMeta.displayName}
                onChange={(e) => setUploadMeta({ ...uploadMeta, displayName: e.target.value })}
                className="w-full text-sm"
                style={fieldStyle}
              />
            </Field>
            <Field label="설명 (선택)">
              <input
                type="text"
                value={uploadMeta.description}
                onChange={(e) => setUploadMeta({ ...uploadMeta, description: e.target.value })}
                className="w-full text-sm"
                style={fieldStyle}
              />
            </Field>
            <div className="text-[11px]" style={{ color: "var(--tc-text-muted)" }}>
              {uploadMeta.file.name} · {formatBytes(uploadMeta.file.size)}
            </div>
            <button
              onClick={() => uploadMut.mutate(uploadMeta)}
              disabled={uploadMut.isPending || !uploadMeta.displayName.trim()}
              className="text-sm font-bold cursor-pointer w-full disabled:opacity-50 mt-1"
              style={{
                padding: "14px",
                minHeight: "var(--tc-touch-min)",
                borderRadius: "var(--tc-radius)",
                border: "none",
                background: "var(--tc-primary)",
                color: "var(--tc-primary-contrast)",
              }}
            >
              {uploadMut.isPending ? "업로드 중…" : "업로드"}
            </button>
          </div>
        )}
      </BottomSheet>

      {/* Create folder sheet */}
      <BottomSheet open={inventoryReady && createFolderOpen} onClose={() => setCreateFolderOpen(false)} title="새 폴더">
        <div className="flex flex-col gap-2 pb-3">
          <Field label="폴더 이름">
            <input
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              className="w-full text-sm"
              style={fieldStyle}
              autoFocus
            />
          </Field>
          <button
            onClick={() => folderName.trim() && createFolderMut.mutate(folderName.trim())}
            disabled={createFolderMut.isPending || !folderName.trim()}
            className="text-sm font-bold cursor-pointer w-full disabled:opacity-50 mt-1"
            style={{
              padding: "14px",
              minHeight: "var(--tc-touch-min)",
              borderRadius: "var(--tc-radius)",
              border: "none",
              background: "var(--tc-primary)",
              color: "var(--tc-primary-contrast)",
            }}
          >
            생성
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-[11px] font-semibold block mb-1" style={{ color: "var(--tc-text-muted)" }}>
        {label}
      </label>
      {children}
    </div>
  );
}

const fieldStyle: React.CSSProperties = {
  padding: "10px 12px",
  minHeight: "var(--tc-touch-min)",
  borderRadius: "var(--tc-radius-sm)",
  border: "1px solid var(--tc-border-strong)",
  background: "var(--tc-surface)",
  color: "var(--tc-text)",
  outline: "none",
};
