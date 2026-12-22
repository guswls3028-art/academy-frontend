import { useEffect, useMemo, useState } from "react";
import { FolderOpen, Folder, Pencil, FolderPlus, Trash2, Home } from "lucide-react";
import { ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import {
  TreeBranch, TreeChildren, TreeIconButton, TreeNav, TreeRow, TreeSearch, treeMatches,
} from "@/shared/ui/domain";
import type { InventoryFolder } from "../api/storage.api";
import type { FolderChildren, useStorageFolders } from "./useStorageFolders";
import styles from "./FolderTree.module.css";

type FolderTreeProps = {
  tree: ReturnType<typeof useStorageFolders>;
  onSelect: (folderId: string | null) => void;
  ariaLabel?: string;
  rootLabel?: string;
  onRename?: (folderId: string, currentName: string) => void;
  onAddChild?: (parentId: string) => void;
  onDelete?: (folderId: string, name: string) => void;
};

// 경로에 걸친 검색어도 찾고, 결과에 도달하는 데 필요한 상위 폴더를 남긴다.
function filterFolders(children: FolderChildren, query: string): FolderChildren {
  if (!query) return children;
  const visible: FolderChildren = new Map();
  function visit(parentId: string | null, path: string): boolean {
    const matches = children.get(parentId)?.filter((folder) => {
      const nextPath = `${path} ${folder.name}`;
      return visit(folder.id, nextPath) || treeMatches(query, nextPath);
    });
    if (!matches?.length) return false;
    visible.set(parentId, matches);
    return true;
  }
  visit(null, "");
  return visible;
}

export default function FolderTree({
  tree: { children, path, currentFolderId, count },
  onSelect,
  ariaLabel = "저장소 폴더",
  rootLabel = "내 저장소",
  onRename,
  onAddChild,
  onDelete,
}: FolderTreeProps) {
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(new Set());
  const query = search.trim();
  const visible = useMemo(() => filterFolders(children, query), [children, query]);
  const roots = visible.get(null) ?? [];

  // 그리드나 검색 결과에서 이동한 폴더의 경로만 펼친다.
  useEffect(() => {
    if (path.length < 3) return;
    setCollapsed((previous) => {
      const next = new Set(previous);
      for (const { id } of path.slice(1, -1)) {
        if (id) next.delete(id);
      }
      return next.size === previous.size ? previous : next;
    });
  }, [path]);

  function toggle(id: string) {
    const update = query ? setSearchCollapsed : setCollapsed;
    update((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderFolder(folder: InventoryFolder) {
    const nested = visible.get(folder.id) ?? [];
    const expandable = nested.length > 0;
    const expanded = expandable && !(query ? searchCollapsed : collapsed).has(folder.id);
    const selected = currentFolderId === folder.id;
    const FolderIcon = selected || expanded ? FolderOpen : Folder;
    return (
      <TreeBranch key={folder.id}>
        <div className={styles.itemRow}>
          <TreeRow
            label={folder.name}
            icon={<FolderIcon size={ICON.sm} />}
            selected={selected}
            expandable={expandable}
            expanded={expanded}
            onToggle={expandable ? () => toggle(folder.id) : undefined}
            onClick={() => onSelect(folder.id)}
            count={expandable ? children.get(folder.id)?.length : undefined}
          />
          {(onAddChild || onRename || onDelete) && (
            <span className={styles.actions} role="group" aria-label={`${folder.name} 작업`}>
              {onAddChild && (
                <TreeIconButton
                  onClick={() => onAddChild(folder.id)}
                  title="하위 폴더 만들기"
                  aria-label="하위 폴더 만들기"
                >
                  <FolderPlus size={ICON_FOR_BUTTON.sm} />
                </TreeIconButton>
              )}
              {onRename && (
                <TreeIconButton
                  onClick={() => onRename(folder.id, folder.name)}
                  title="이름 변경"
                  aria-label="이름 변경"
                >
                  <Pencil size={ICON_FOR_BUTTON.sm} />
                </TreeIconButton>
              )}
              {onDelete && (
                <TreeIconButton
                  className={styles.delete}
                  onClick={() => onDelete(folder.id, folder.name)}
                  title="하위 포함 삭제"
                  aria-label="하위 포함 삭제"
                >
                  <Trash2 size={ICON_FOR_BUTTON.sm} />
                </TreeIconButton>
              )}
            </span>
          )}
        </div>
        {expanded && <TreeChildren>{nested.map(renderFolder)}</TreeChildren>}
      </TreeBranch>
    );
  }

  return (
    <TreeNav ariaLabel={ariaLabel}>
      {(count > 0 || search) && (
        <TreeSearch
          value={search}
          onChange={(value) => {
            setSearch(value);
            setSearchCollapsed(new Set());
          }}
          placeholder="폴더 검색"
        />
      )}
      <TreeRow
        label={rootLabel}
        icon={<Home size={ICON.sm} />}
        selected={currentFolderId === null}
        onClick={() => onSelect(null)}
        count={count}
      />
      {roots.map(renderFolder)}
      {query && roots.length === 0 && (
        <p role="status" className={styles.noResults}>일치하는 폴더가 없습니다.</p>
      )}
    </TreeNav>
  );
}
