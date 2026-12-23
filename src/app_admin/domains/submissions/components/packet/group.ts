export type Marker = { raw: string; exam: number; id: string; page: number; count: number };
export type Part = { name: string; marker: Marker | null; jpeg: Blob; key: string };
const fronts = new WeakMap<File, string>();

export function registerPacket(file: File, marker: Marker) {
  fronts.set(file, marker.raw);
  return file;
}
export const packetFront = (file: File) => fronts.get(file) ?? "";

export function parseMarker(raw: string): Marker | null {
  const match = /^H1:([1-9][0-9]{0,18}):([0-9A-F]{14}):([1-4])([234]):[A-F0-9]{20}$/.exec(raw);
  if (!match || Number(match[3]) > Number(match[4]) || !Number.isSafeInteger(Number(match[1]))) return null;
  return { raw, exam: Number(match[1]), id: match[2], page: Number(match[3]), count: Number(match[4]) };
}

export function groupParts(parts: Part[], examId: number, alreadyAdded: string[]) {
  const byId = new Map<string, Part[]>();
  const rejected: Part[] = [];
  for (const part of parts) {
    if (part.marker?.exam !== examId) { rejected.push(part); continue; }
    const id = part.marker.id;
    const group = byId.get(id) ?? [];
    group.push(part);
    byId.set(id, group);
  }
  const groups = [...byId].map(([id, pages]) => {
    pages.sort((a, b) => a.marker!.page - b.marker!.page);
    const total = pages[0].marker!.count;
    const issues: string[] = [];
    if (alreadyAdded.includes(id)) issues.push("등록 목록에 이미 추가됨");
    if (pages.some((part) => part.marker!.count !== total)) issues.push("쪽수 정보가 다름");
    for (let number = 1; number <= total; number++) {
      const matches = pages.filter((part) => part.marker!.page === number);
      if (!matches.length) issues.push(number + "쪽 누락");
      if (matches.length > 1) issues.push(number + "쪽 중복");
    }
    if (pages.reduce((sum, part) => sum + part.jpeg.size, 0) > 10 * 1024 * 1024) issues.push("10MB 초과");
    return { id, pages, issues, total };
  });
  return { groups, rejected };
}
