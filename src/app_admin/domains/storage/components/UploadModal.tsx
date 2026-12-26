// PATH: src/app_admin/domains/storage/components/UploadModal.tsx
// 파일 업로드 모달 — 단일/다중 파일 지원, 매치업 토글

import { useEffect, useRef, useState } from "react";
import { FileText, Image, File, Sparkles, X } from "lucide-react";
import { Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import FileUploadZone from "@/shared/ui/upload/FileUploadZone";
import { formatCompactFileSize as formatBytes } from "@/shared/utils/fileSize";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import type { InventoryFile } from "../api/storage.api";
import styles from "./UploadModal.module.css";

const ICON_OPTIONS = [
  { id: "file-text", label: "문서", Icon: FileText },
  { id: "image", label: "이미지", Icon: Image },
  { id: "file", label: "파일", Icon: File },
] as const;

const MATCHUP_SUPPORTED_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
]);

type UploadPayload = {
  displayName: string;
  description: string;
  icon: string;
  file: File;
  promoteToMatchup?: boolean;
};

type PendingUpload = UploadPayload & { error?: string; uncertain?: boolean };

type UploadModalProps = {
  inventoryReady: boolean;
  inventoryError: boolean;
  currentFiles: InventoryFile[];
  folderMissing: boolean;
  canUpload: () => boolean;
  onRefresh: () => void;
  onBatchComplete: (promoted: boolean) => void;
  allowMatchup?: boolean;
  onClose: () => void;
  onUpload: (payload: UploadPayload) => Promise<void>;
};

function defaultDisplayName(name: string): string {
  return name.replace(/\.[^.]+$/, "") || name;
}

// axios timeout / 네트워크 에러를 사용자 언어로 변환.
// raw "timeout of 300000ms exceeded" 같은 메시지가 토스트에 노출되는 것을 차단.
function describeUploadError(err: unknown): string {
  const e = err as {
    code?: string;
    message?: string;
    response?: { data?: { detail?: string } };
  } | null | undefined;
  if (!e) return "업로드에 실패했습니다";
  const detail = e.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  if (e.code === "ECONNABORTED" || /timeout/i.test(e.message ?? "")) {
    return "5분 이상 걸려 중단됐습니다. 파일이 크거나 네트워크가 느릴 수 있어요.";
  }
  if (e.code === "ERR_NETWORK" || /network/i.test(e.message ?? "")) {
    return "네트워크가 끊겨 업로드에 실패했습니다.";
  }
  return "업로드에 실패했습니다.";
}

export default function UploadModal({
  onClose, onUpload, onBatchComplete, allowMatchup = false,
  inventoryReady, inventoryError, currentFiles, folderMissing, canUpload, onRefresh,
}: UploadModalProps) {
  const [files, setFiles] = useState<PendingUpload[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [promoteToMatchup, setPromoteToMatchup] = useState(false);
  const [retryConfirmed, setRetryConfirmed] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const uploading = progress !== null;
  const isMulti = files.length > 1;
  const single = files.length === 1 ? files[0] : undefined;
  const matchupEligibleCount = files.filter(({ file }) => MATCHUP_SUPPORTED_TYPES.has(file.type)).length;
  const totalSize = files.reduce((sum, { file }) => sum + file.size, 0);
  const uncertain = files.some((item) => item.uncertain);
  const retry = files.some((item) => item.error);
  const canSubmit = files.length > 0 && !uploading && inventoryReady && !folderMissing && (!uncertain || retryConfirmed);

  // 원본 형식과 파일별 입력을 유지한다. 이름이 같은 두 파일도 별개로 처리한다.
  function handleFilesSelect(selected: File[]) {
    setFiles((previous) => [...previous, ...selected.map((file) => ({
      file, displayName: defaultDisplayName(file.name), description: "", icon: "file-text",
    }))]);
  }

  function updateSingle(changes: Partial<Pick<UploadPayload, "displayName" | "description" | "icon">>) {
    setFiles((previous) => previous.map((item) => ({ ...item, ...changes })));
  }

  const handleSubmit = async () => {
    if (!canSubmit || !canUpload()) return;
    const pending: PendingUpload[] = [];
    let succeeded = 0;
    let promoted = false;
    let refresh = false;
    setRetryConfirmed(false);
    try {
      for (const [index, item] of files.entries()) {
        if (!active.current) break;
        if (!canUpload()) {
          pending.push(...files.slice(index));
          break;
        }
        setProgress(index + 1);
        const { file, displayName, description, icon } = item;
        const promote = allowMatchup && promoteToMatchup && MATCHUP_SUPPORTED_TYPES.has(file.type);
        try {
          await onUpload({
            displayName: displayName.trim() || defaultDisplayName(file.name),
            file, description, icon, promoteToMatchup: promote,
          });
          succeeded++;
          promoted ||= promote;
          refresh = true;
        } catch (err) {
          const status = (err as { response?: { status?: number } } | null)?.response?.status;
          const unknown = !status || status >= 500 || status === 408;
          refresh ||= unknown;
          promoted ||= unknown && promote;
          pending.push({ ...item, error: describeUploadError(err), uncertain: unknown });
        }
      }
    } finally {
      // 성공 항목을 재시도 목록에서 빼고 배치당 한 번만 목록을 갱신한다.
      if (refresh) onBatchComplete(promoted);
      if (active.current) {
        setFiles(pending);
        setProgress(null);
      }
    }
    if (!active.current) return;
    if (succeeded && (isMulti || !promoted)) feedback.success(`${succeeded}개 업로드 완료`);
    if (!pending.length) onClose();
  };

  return (
    <AdminModal open noMinimize trapFocus closeDisabled={uploading} onClose={onClose}>
      <ModalHeader title="파일 업로드" />
      <ModalBody>
        <fieldset className={styles.fields} disabled={uploading}>
          {/* 드래그&드롭 + 클릭 업로드 영역 (SSOT: FileUploadZone) */}
          <div className={styles.field}>
            <label>
              파일
              {files.length > 0 && (
                <span className={styles.fileMeta}>
                  · {files.length}개 · {formatBytes(totalSize)}
                </span>
              )}
            </label>
            <FileUploadZone
              titleLabel="파일 업로드"
              multiple
              onFilesSelect={handleFilesSelect}
              hintText="여러 파일을 한 번에 드래그하거나 클릭으로 선택할 수 있습니다."
              disabled={uploading}
              onInvalidFile={(msg) => feedback.warning(msg)}
            />
            {files.length > 0 && (
              <div
                data-testid="upload-modal-file-list"
                className={styles.fileList}
              >
                {files.map(({ file: f, error, uncertain: unconfirmed }, i) => (
                  <div key={i} className={styles.fileRow}>
                    <div className={styles.fileInfo}>
                      <span className={styles.fileName} title={f.name}>{f.name}</span>
                      {error && (
                        <span className={styles.fileError} role="alert">
                          {unconfirmed ? "저장 여부를 확인하지 못했습니다." : error}
                          {unconfirmed && inventoryReady && currentFiles.some((saved) =>
                            saved.name === f.name && saved.sizeBytes === f.size,
                          ) && " 같은 이름과 크기의 파일이 폴더에 있습니다."}
                        </span>
                      )}
                    </div>
                    <span className={styles.fileSize}>{formatBytes(f.size)}</span>
                    {!uploading && (
                      <button
                        type="button"
                        onClick={() => setFiles((previous) => previous.filter((_, index) => index !== i))}
                        className={styles.removeFileButton}
                        title="제거"
                        aria-label={`${f.name} 제거`}
                      >
                        <X size={ICON_FOR_BUTTON.sm} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 한 파일일 때 편집하고, 추가 선택이나 재시도에도 입력값을 보존한다. */}
          {single && (
            <>
              <div className={styles.field}>
                <label>제목</label>
                <input
                  type="text"
                  aria-label="제목"
                  value={single.displayName}
                  onChange={(e) => updateSingle({ displayName: e.target.value })}
                  placeholder="제목"
                />
              </div>
              <div className={styles.field}>
                <label>설명</label>
                <textarea
                  aria-label="설명"
                  value={single.description}
                  onChange={(e) => updateSingle({ description: e.target.value })}
                  placeholder="설명 (선택)"
                  rows={2}
                />
              </div>
              <div className={styles.field}>
                <label>아이콘</label>
                <div className={styles.iconGrid}>
                  {ICON_OPTIONS.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      className={styles.iconBtn + (single.icon === id ? " " + styles.iconBtnActive : "")}
                      aria-pressed={single.icon === id}
                      onClick={() => updateSingle({ icon: id })}
                      title={label}
                    >
                      <Icon size={ICON.lg} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* 매치업 토글 — 매치업 가능 파일이 1개 이상일 때 노출 */}
          {allowMatchup && matchupEligibleCount > 0 && (
            <div className={styles.field}>
              <label
                className={styles.matchupLabel}
              >
                <input
                  type="checkbox"
                  data-testid="upload-modal-promote-matchup"
                  checked={promoteToMatchup}
                  onChange={(e) => setPromoteToMatchup(e.target.checked)}
                />
                <Sparkles size={ICON.sm} className={styles.matchupIcon} />
                <span>
                  매치업 자료로도 등록 (AI 분석)
                  {isMulti && matchupEligibleCount < files.length && (
                    <span className={styles.matchupPartial}>
                      · PDF/PNG/JPG {matchupEligibleCount}개만
                    </span>
                  )}
                </span>
              </label>
              {promoteToMatchup && (
                <span className={styles.matchupHint}>
                  저장 후 매치업 페이지에서 분석 진행률을 확인할 수 있습니다.
                </span>
              )}
            </div>
          )}
          {uncertain && (
            <label className={styles.uncertain}>
              <input type="checkbox" checked={retryConfirmed} onChange={(e) => setRetryConfirmed(e.target.checked)} />
              중복으로 저장될 수 있음을 확인했으며 다시 올립니다.
            </label>
          )}
        </fieldset>
        {inventoryReady && folderMissing && (
          <p role="alert">선택한 폴더가 없어졌습니다. 창을 닫고 다른 폴더를 선택해 주세요.</p>
        )}
        {!inventoryReady && (
          inventoryError ? (
            <div role="alert" className={styles.refresh}>
              파일 목록을 불러오지 못했습니다. 목록을 확인한 뒤 업로드할 수 있습니다.
              <Button size="sm" intent="secondary" onClick={onRefresh}>목록 다시 불러오기</Button>
            </div>
          ) : <p role="status">파일 목록을 확인하고 있습니다.</p>
        )}
      </ModalBody>
      <ModalFooter right={
        <>
          <Button size="sm" intent="secondary" onClick={onClose} disabled={uploading}>취소</Button>
          <Button size="sm" intent="primary" onClick={handleSubmit} disabled={!canSubmit}>
            {uploading ? `업로드 중… ${progress}/${files.length}`
              : retry ? `${files.length}개 다시 시도`
              : isMulti ? `${files.length}개 업로드` : "업로드"}
          </Button>
        </>
      } />
    </AdminModal>
  );
}
