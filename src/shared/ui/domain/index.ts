// src/shared/ui/domain/index.ts
// 도메인 공통 UI · Design SSOT: docs/DESIGN_SSOT.md

export { default as DomainLayout } from "./DomainLayout";
export { default as DomainTabs } from "./DomainTabs";
export { default as DomainPanel } from "./DomainPanel";
export { default as DomainTable } from "./DomainTable";
export { default as DomainListToolbar } from "./DomainListToolbar";
export type { DomainTab } from "./DomainTabs";
export type { DomainCrumb } from "./DomainLayout";
export {
  STATUS_ACTIVE_COLOR,
  STATUS_INACTIVE_COLOR,
  PRESET_COLORS,
  DEFAULT_PRESET_COLOR,
  getDefaultColorForPicker,
} from "./constants";
export { default as ColorPickerField } from "./ColorPickerField";
export { TABLE_COL, STUDENTS_TABLE_COL } from "./tableColumnSpec";
export type { TableColKey } from "./tableColumnSpec";
export { getStoredTableOption, setStoredTableOption, useTableColumnPrefs } from "./useTableColumnPrefs";
export type { TableColumnDef } from "./useTableColumnPrefs";
export { default as ResizableTh } from "./ResizableTh";
export { default as TableColumnPicker } from "./TableColumnPicker";
export {
  TreeBranch,
  TreeChildren,
  TreeIconButton,
  TreeNav,
  TreeRow,
  TreeSearch,
  TreeStaticRow,
  TreeToolbar,
} from "./TreeNav";
export { treeMatches } from "./treeSearch";
