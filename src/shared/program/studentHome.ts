export const studentHomeOptions = {
  accent: { default: "학원 기본", blue: "바다", green: "숲", plum: "자두", brick: "벽돌" },
  font_family: { default: "기본", sans: "고딕", serif: "명조" },
  text_size: { default: "기본", large: "크게", extra_large: "아주 크게" },
  shortcuts: { default: "기본", grid: "격자", list: "목록" },
} as const;

export type StudentHome = {
  [K in keyof typeof studentHomeOptions]: keyof typeof studentHomeOptions[K];
};

export const defaultStudentHome: StudentHome = {
  accent: "default", font_family: "default", text_size: "default", shortcuts: "default",
};

export function isStudentHome(value: unknown): value is StudentHome {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === Object.keys(studentHomeOptions).length && Object.entries(studentHomeOptions).every(([key, options]) => {
    const choice = record[key];
    return typeof choice === "string" && Object.prototype.hasOwnProperty.call(options, choice);
  });
}

export function homeAttributes(value: unknown, matchingTenant = true) {
  if (!matchingTenant || !isStudentHome(value)) return {};
  return {
    "data-home-accent": value.accent === "default" ? undefined : value.accent,
    "data-home-font": value.font_family === "default" ? undefined : value.font_family,
    "data-home-size": value.text_size === "default" ? undefined : value.text_size,
    "data-home-layout": value.shortcuts === "default" ? undefined : value.shortcuts,
  };
}
