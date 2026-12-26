import { useCallback, useEffect, useMemo, useState } from "react";
import type { InventoryFile, InventoryFolder } from "../api/storage.api";

function toggle(ids: Set<string>, id: string, multi: boolean) {
  if (!multi) return new Set([id]);
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function visibleIds(ids: Set<string>, items: { id: string }[]) {
  if (!ids.size) return ids;
  const visible = items.filter(({ id }) => ids.has(id));
  return visible.length === ids.size ? ids : new Set(visible.map(({ id }) => id));
}

// 선택 수, 확인 문구, 실제 변경 요청에 현재 폴더에서 보이는 같은 항목만 사용한다.
export function useInventorySelection(
  subFolders: InventoryFolder[],
  subFiles: InventoryFile[],
  moving: boolean,
) {
  const [folderIds, setFolderIds] = useState<Set<string>>(new Set());
  const [fileIds, setFileIds] = useState<Set<string>>(new Set());
  const [menuFileId, setMenuFileId] = useState<string | null>(null);
  const selectedFolderIds = useMemo(() => visibleIds(folderIds, subFolders), [folderIds, subFolders]);
  const selectedFileIds = useMemo(() => visibleIds(fileIds, subFiles), [fileIds, subFiles]);
  const selectionCount = selectedFolderIds.size + selectedFileIds.size;
  const singleFile = selectionCount === 1 && selectedFileIds.size
    ? subFiles.find(({ id }) => selectedFileIds.has(id))
    : undefined;
  const fileActionTarget = singleFile?.id === menuFileId ? singleFile : undefined;

  // 낙관적 이동 중에는 원래 선택을 보관해 실패 시 복구한다.
  useEffect(() => {
    if (moving) return;
    if (selectedFolderIds !== folderIds) setFolderIds(selectedFolderIds);
    if (selectedFileIds !== fileIds) setFileIds(selectedFileIds);
    if (menuFileId && !fileActionTarget) setMenuFileId(null);
  }, [moving, selectedFolderIds, folderIds, selectedFileIds, fileIds, menuFileId, fileActionTarget]);

  const clearSelection = useCallback(() => {
    setFolderIds(new Set());
    setFileIds(new Set());
    setMenuFileId(null);
  }, []);

  function toggleFolderSelect(id: string, multi: boolean) {
    if (!multi) setFileIds(new Set());
    setFolderIds((ids) => toggle(ids, id, multi));
  }

  function toggleFileSelect(id: string, multi: boolean) {
    if (!multi) setFolderIds(new Set());
    setFileIds((ids) => toggle(ids, id, multi));
  }

  function handleSelectAll() {
    setFolderIds(new Set(subFolders.map(({ id }) => id)));
    setFileIds(new Set(subFiles.map(({ id }) => id)));
  }

  return {
    selectedFolderIds, selectedFileIds, selectionCount, singleFile,
    fileActionTarget, setMenuFileId, clearSelection,
    toggleFolderSelect, toggleFileSelect, handleSelectAll,
  };
}
