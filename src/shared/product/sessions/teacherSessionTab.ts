const baseTabs = ["students", "attendance", "scores", "exams", "homeworks", "videos"] as const;
const sectionTabs = [...baseTabs, "clinic"] as const;
export type TeacherSessionTab = (typeof sectionTabs)[number];

export function teacherSessionTabs(requested: string | null, sectionMode: boolean) {
  const tabs: readonly TeacherSessionTab[] = sectionMode ? sectionTabs : baseTabs;
  const active = tabs.find(tab => tab === requested) ?? "students";
  return { tabs, active };
}
