import { supportText } from "./supportTickets";

export const DESIGN_SUBJECT = "[홈페이지 디자인 요청]";

export function isDesignRequest(item: { source: string; inquiry_type: string; subject: string }) {
  return item.source === "support" && item.inquiry_type === "feedback" && item.subject.startsWith(DESIGN_SUBJECT);
}

export function referenceUrl(input: string): string | undefined {
  const value = input.trim();
  if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\<>"]/.test(value)) return;
  if (Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return;
  try {
    const url = new URL(value);
    if (url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}

export function designReference(content: string): string | undefined {
  const [label, url] = supportText(content).split(/\r?\n/, 2);
  return label === "참고 주소" && url ? referenceUrl(url) : undefined;
}

export type DesignBrief = { url: string; style: string; menu: string; notes: string };

export function designContent(brief: DesignBrief) {
  // The support endpoint stores sanitized HTML. Keep fields as literal text, including query strings.
  return [
    ["참고 주소", brief.url],
    ["분위기와 색상", brief.style],
    ["메뉴와 기능", brief.menu],
    ["추가 요청", brief.notes],
  ].filter(([, value]) => value.trim())
    .map(([label, value]) => label + "\n" + value.trim())
    .join("\n\n")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
