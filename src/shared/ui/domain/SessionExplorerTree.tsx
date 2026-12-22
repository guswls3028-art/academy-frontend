import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, FileText, Folder, FolderOpen, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ICON } from "@/shared/ui/ds/iconSize";
import { formatSessionBlockLabel, formatSessionTreeLabel } from "@/shared/ui/session-block";
import { TreeBranch, TreeChildren, TreeIconButton, TreeNav, TreeRow, TreeSearch, TreeStaticRow, TreeToolbar } from "./TreeNav";
import { treeMatches } from "./treeSearch";
import type { ExplorerLecture } from "./useSessionExplorer";
import styles from "./PanelWithTreeLayout.module.css";

type Folder = { id: number; name: string; parent_id: number | null };
type Node = {
  key: string;
  label: string;
  value?: string;
  date?: string;
  children?: Node[];
  matched?: boolean;
};

type Props = {
  lectures: ExplorerLecture[];
  selected: string | null;
  onSelect: (value: string) => void;
  sessionIcon?: LucideIcon;
  extraRoot?: { label: string; folders: Folder[] };
};

function folderNodes(folders: Folder[]): Node[] {
  const byParent = new Map<number | null, Folder[]>();
  for (const folder of folders) {
    const siblings = byParent.get(folder.parent_id) ?? [];
    siblings.push(folder);
    byParent.set(folder.parent_id, siblings);
  }
  function children(id: number | null): Node[] {
    return (byParent.get(id) ?? []).map((folder) => ({
      key: `folder-${folder.id}`,
      value: `folder-${folder.id}`,
      label: folder.name,
      children: children(folder.id),
    }));
  }
  return children(null);
}

function filterNodes(nodes: Node[], query: string, parent = ""): Node[] {
  if (!query) return nodes;
  const result: Node[] = [];
  for (const node of nodes) {
    const path = `${parent} ${node.label}`;
    if (treeMatches(query, path, node.date ?? "", node.date?.slice(5).replace("-", ".") ?? "")) {
      result.push({ ...node, matched: true });
    } else if (node.children) {
      const children = filterNodes(node.children, query, path);
      if (children.length) result.push({ ...node, children });
    }
  }
  return result;
}

function branchKeys(nodes: Node[], selected: string | null) {
  const all = new Set<string>();
  const path = new Set<string>();
  const matches = new Set<string>();
  function visit(node: Node, ancestorMatched = false): boolean {
    let active = node.value === selected;
    if (node.children?.length) {
      all.add(node.key);
      if (!ancestorMatched && !node.matched) matches.add(node.key);
      for (const child of node.children) {
        if (visit(child, ancestorMatched || node.matched)) active = true;
      }
      if (active) path.add(node.key);
    }
    return active;
  }
  nodes.forEach((node) => visit(node));
  return { all, path, matches };
}

export default function SessionExplorerTree({
  lectures, selected, onSelect, sessionIcon: SessionIcon = FileText, extraRoot,
}: Props) {
  const [query, setQuery] = useState("");
  const filter = query.trim();
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const [mobileOpen, setMobileOpen] = useState(selected == null);
  const nodes = useMemo(() => {
    const roots: Node[] = lectures.map((lecture) => ({
      key: `lecture-${lecture.id}`,
      label: lecture.title || lecture.name || "강의",
      children: lecture.sessions.map((session) => ({
        key: String(session.id),
        value: String(session.id),
        label: formatSessionBlockLabel(session),
        date: session.date ?? undefined,
      })),
    }));
    if (extraRoot) roots.unshift({
      key: "public",
      value: "public",
      label: extraRoot.label,
      children: folderNodes(extraRoot.folders),
    });
    return roots;
  }, [lectures, extraRoot]);
  const visible = useMemo(() => filterNodes(nodes, filter), [nodes, filter]);
  const { all, path, matches } = useMemo(() => branchKeys(visible, selected), [visible, selected]);
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [searchExpanded, setSearchExpanded] = useState<Set<string> | null>(null);
  const open = useMemo(() => filter
    ? searchExpanded ?? new Set([...matches, ...path])
    : expanded ?? path, [filter, searchExpanded, expanded, matches, path]);
  const setOpen = filter ? setSearchExpanded : setExpanded;

  // Keep the selected path visible on reload, breadcrumb navigation and clearing a search.
  const selectedPath = useMemo(() => branchKeys(nodes, selected).path, [nodes, selected]);
  useEffect(() => {
    setExpanded((prev) => {
      if (!prev || [...selectedPath].every((id) => prev.has(id))) return prev;
      return new Set([...prev, ...selectedPath]);
    });
  }, [selectedPath]);

  useEffect(() => {
    const container = list.current;
    if (!container) return;
    if (filter) return;
    const active = container.querySelector('[aria-current="page"]');
    if (!active) return;
    const rect = active.getBoundingClientRect();
    const bounds = container.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      container.scrollTop += rect.top - bounds.top - container.clientHeight / 3;
    }
  }, [filter, selected, open, mobileOpen]);

  function choose(value: string) {
    onSelect(value);
    if (picker.current?.offsetWidth) {
      setMobileOpen(false);
      picker.current.focus({ preventScroll: true });
    }
  }

  function toggle(key: string) {
    const next = new Set(open);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpen(next);
  }

  function renderNode(node: Node) {
    const { key, label, value, children } = node;
    const current = selected === value;
    if (!children) {
      const date = node.date?.slice(5, 10).replace("-", ".");
      return (
        <TreeRow key={key} label={label} meta={date}
          title={formatSessionTreeLabel({ title: label, date: node.date })}
          icon={<SessionIcon size={ICON.xs} />} selected={current}
          onClick={() => choose(key)} />
      );
    }
    const expandable = children.length > 0;
    const isOpen = expandable && open.has(key);
    const icon = isOpen ? <FolderOpen size={ICON.sm} /> : <Folder size={ICON.sm} />;
    if (!expandable && !value) {
      return <TreeStaticRow key={key} label={label} meta="차시 없음" icon={icon} tone="muted" />;
    }
    return (
      <TreeBranch key={key}>
        <TreeRow
          label={label}
          icon={icon}
          count={expandable ? children.length : undefined}
          expandable={expandable}
          expanded={isOpen}
          selected={current}
          active={path.has(key)}
          variant={key === "public" ? "hero" : "default"}
          aria-label={value ? undefined : `${label} ${isOpen ? "접기" : "펼치기"}`}
          onToggle={value ? () => toggle(key) : undefined}
          onClick={() => {
            if (!value) return toggle(key);
            if (expandable && !isOpen) toggle(key);
            choose(value);
          }}
        />
        {isOpen && <TreeChildren>{children.map(renderNode)}</TreeChildren>}
      </TreeBranch>
    );
  }

  const groups = visible.filter((node) => node.key !== "public");
  const folders = visible.find((node) => node.key === "public");
  const total = groups.reduce((count, node) => count + (node.children?.length ?? 0), 0);
  const collapseLabel = path.size ? "선택만 남기고 접기" : "전체 접기";
  return (
    <TreeNav ariaLabel={extraRoot ? "영상 폴더 트리" : "강의 차시 트리"} data-mobile-open={mobileOpen}>
      <button type="button" ref={picker} className={styles.picker} aria-expanded={mobileOpen}
        onClick={() => setMobileOpen((prev) => !prev)}>
        <Search size={ICON.sm} aria-hidden />
        {extraRoot ? "폴더·차시 찾기" : "강의·차시 찾기"}
        <ChevronDown size={ICON.sm} aria-hidden />
      </button>
      <TreeSearch value={query} onChange={(next) => {
        if (list.current) list.current.scrollTop = 0;
        setQuery(next);
        setSearchExpanded(null);
      }} placeholder={extraRoot ? "폴더, 강의, 차시, 날짜 검색" : "강의, 차시, 날짜 검색"} />
      <TreeToolbar
        meta={<span role="status">{folders && groups.length === 0 ? `공개 폴더 ${folders.children?.length ?? 0}개` : `강의 ${groups.length} · 차시 ${total}`}</span>}
        actions={all.size > 0 && (
          <>
            <TreeIconButton aria-label="전체 펼치기" title="전체 펼치기"
              onClick={() => setOpen(all)} disabled={[...all].every((id) => open.has(id))}>
              <ChevronsUpDown size={ICON.sm} aria-hidden />
            </TreeIconButton>
            <TreeIconButton aria-label={collapseLabel} title={collapseLabel}
              onClick={() => setOpen(path)} disabled={[...all].every((id) => open.has(id) === path.has(id))}>
              <ChevronsDownUp size={ICON.sm} aria-hidden />
            </TreeIconButton>
          </>
        )}
      />
      <div ref={list} className={styles.treeRows}>
        {visible.map(renderNode)}
        {!visible.length && <TreeStaticRow label={filter ? "검색 결과가 없습니다" : "강의가 없습니다"} tone="muted" />}
      </div>
    </TreeNav>
  );
}
