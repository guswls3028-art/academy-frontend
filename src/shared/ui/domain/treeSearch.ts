/** Search across a path, so “수학 3차시” matches a child of “수학”. */
export function treeMatches(query: string, ...fields: string[]): boolean {
  const path = fields.join(" ").normalize("NFC").toLowerCase();
  return query.trim().normalize("NFC").toLowerCase().split(/\s+/).every((term) => path.includes(term));
}
