import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { createFolder, renameFile, renameFolder } from "../api/storage.api";
import type { InventoryMoveSource } from "./InventoryMoveDialog";
import styles from "./MyStorageExplorer.module.css";

export type NameTarget = InventoryMoveSource | { type: "create"; parentId: string | null };

type Props = {
  target: NameTarget;
  scope: "admin" | "student";
  studentPs?: string;
  ready: boolean;
  stale: boolean;
  readFailed: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onSaved: () => void;
};

export default function InventoryNameDialog({
  target, scope, studentPs, ready, stale, readFailed, onRefresh, onClose, onSaved,
}: Props) {
  const creating = target.type === "create";
  const label = target.type === "file" ? "파일 이름" : "폴더 이름";
  const [name, setName] = useState(creating ? "" : target.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const value = name.trim();
  const enabled = ready && !saving && !stale && !!value && (creating || target.name !== value);

  async function submit() {
    if (!enabled) return;
    setSaving(true);
    setError("");
    try {
      if (creating) await createFolder(scope, target.parentId, value, studentPs);
      else if (target.type === "file") await renameFile(scope, target.id, value, studentPs);
      else await renameFolder(scope, target.id, value, studentPs);
      onSaved();
    } catch (e) {
      setError(getApiErrorMessage(e, "저장하지 못했습니다. 이름을 확인하고 다시 시도해 주세요."));
      setSaving(false);
    }
  }

  return (
    <AdminModal open noMinimize trapFocus closeDisabled={saving} onClose={onClose}>
      <ModalHeader title={creating ? "폴더 생성" : `${label} 수정`} />
      <ModalBody>
        <div className={styles.modalBody}>
          <label>
            {label}
            <input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(""); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit();
                }
              }}
              disabled={saving}
              placeholder="이름 입력"
            />
          </label>
          {readFailed ? (
            <div role="alert">
              목록을 불러오지 못했습니다.
              <Button intent="secondary" onClick={onRefresh}>목록 다시 불러오기</Button>
            </div>
          ) : !ready ? <p role="status">목록을 확인하고 있습니다.</p>
            : stale ? <p role="alert">항목이 변경되었습니다. 창을 닫고 다시 선택해 주세요.</p>
            : error && <p role="alert">{error}</p>}
        </div>
      </ModalBody>
      <ModalFooter right={
        <>
          <Button intent="secondary" onClick={onClose} disabled={saving}>취소</Button>
          <Button intent="primary" onClick={submit} disabled={!enabled}>
            {saving ? "저장 중…" : creating ? "생성" : "저장"}
          </Button>
        </>
      } />
    </AdminModal>
  );
}
