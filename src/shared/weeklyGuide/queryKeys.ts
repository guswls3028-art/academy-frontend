export const weeklyGuideQueryKeys = {
  editor: (scope: string) => ["weekly-class-guide", scope],
  attendance: (editor: string[]) => [...editor, "attendance"],
  grants: (editor: string[]) => [...editor, "grants"],
  published: (tenant: string | null, parent: number | undefined, child: number | null, session: string | undefined) =>
    ["student-weekly-report", tenant, parent, child, session] as const,
};
