// The enrollment number is the same one teachers cross-check in their workbook.
export function duplicateStudentNames(rows: Iterable<{ student_name: string | null }>) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const name = row.student_name?.trim();
    if (!name) continue;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}
