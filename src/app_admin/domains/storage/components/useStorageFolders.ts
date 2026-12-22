import { useMemo } from "react";
import type { InventoryFolder } from "../api/storage.api";
import type { PathCrumb } from "@/shared/ui/navigation/PathBreadcrumb";

export type FolderChildren = Map<string | null, InventoryFolder[]>;

export function useStorageFolders(
  folders: InventoryFolder[],
  currentFolderId: string | null,
  rootName: string,
) {
  const { byId, children } = useMemo(() => {
    const byId = new Map<string, InventoryFolder>();
    const children: FolderChildren = new Map();
    for (const folder of folders) {
      byId.set(folder.id, folder);
      const siblings = children.get(folder.parentId);
      if (siblings) siblings.push(folder);
      else children.set(folder.parentId, [folder]);
    }
    return { byId, children };
  }, [folders]);

  const path = useMemo(() => {
    const segments: PathCrumb[] = [];
    const seen = new Set<string>();
    let id = currentFolderId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const folder = byId.get(id);
      if (!folder) break;
      segments.push({ id, name: folder.name });
      id = folder.parentId;
    }
    return [{ id: null, name: rootName }, ...segments.reverse()];
  }, [byId, currentFolderId, rootName]);

  const subFolders = children.get(currentFolderId) ?? [];
  return { children, path, currentFolderId, count: folders.length, subFolders };
}
