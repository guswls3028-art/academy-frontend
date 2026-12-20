import type { LandingConfig, LandingSection, StudioLayout, StudioLink } from "../types";

export const LAYOUTS: Record<StudioLayout, { title: string; hint: string; size: string }> = {
  portrait: { title: "강사 소개형", hint: "인물 사진과 소개", size: "세로 4:5 · 960 × 1200px" },
  classroom: { title: "수업 현장형", hint: "큰 사진과 수업 소식", size: "가로 16:9 · 1600 × 900px" },
};

export const DESTINATIONS = [
  { key: "about", label: "학원 소개", to: "/landing/about" },
  { key: "board", label: "게시판", to: "/landing/board" },
  { key: "resources", label: "공개 자료", to: "/landing/resources" },
  { key: "videos", label: "강의 영상", to: "/landing/videos" },
  { key: "reviews", label: "수강 후기", to: "/landing/reviews" },
  { key: "matchup", label: "매치업", to: "/landing/matchup-board" },
  { key: "analysis", label: "시험 분석", to: "/landing/analysis" },
  { key: "guide", label: "이용 안내", to: "/landing/guide" },
] as const;

export function isStudio(value: LandingConfig["studio"]): value is NonNullable<LandingConfig["studio"]> {
  return value?.layout === "portrait" || value?.layout === "classroom";
}

export const MENU_LIMIT = 5;
export const LABEL_LIMIT = 8;

export function studioMenu(studio: LandingConfig["studio"]): StudioLink[] {
  const links: StudioLink[] = [];
  if (Array.isArray(studio?.menu)) {
    for (const item of studio.menu) {
      const dest = DESTINATIONS.find(d => d.key === item?.key);
      if (!dest || links.some(l => l.key === dest.key)) continue;
      const label = typeof item.label === "string" ? item.label.trim().slice(0, LABEL_LIMIT) : "";
      links.push({ key: dest.key, label: label || dest.label });
      if (links.length === MENU_LIMIT) break;
    }
  }
  return links.length ? links : DESTINATIONS.slice(0, 4).map(({ key, label }) => ({ key, label }));
}

export function bannerImages(config: LandingConfig) {
  const photos = (config.hero_images ?? []).filter(Boolean);
  return photos.length ? photos : config.hero_image_url ? [config.hero_image_url] : [];
}

export function safeLandingLink(input?: string) {
  const link = input?.trim() || "";
  if (/[\\\s]/.test(link)) return "";
  if (/^\/(?!\/)/.test(link)) return link;
  try {
    const url = new URL(link);
    return ["https:", "tel:", "mailto:"].includes(url.protocol) ? link : "";
  } catch {
    return "";
  }
}

export function hasStudioContent(section: LandingSection) {
  switch (section.type) {
    case "hero":
    case "contact":
    case "testimonials":
      return true;
    case "about":
    case "notice":
      return Boolean(section.description?.trim());
    case "hero_carousel":
      return section.items?.some(item => "kind" in item &&
        (item.kind !== "custom" || item.image_url || item.title || item.subtitle)) ?? false;
    default:
      return Boolean(section.items?.length);
  }
}
