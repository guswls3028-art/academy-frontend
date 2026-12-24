import { createContext, useContext } from "react";
import { useLocation } from "react-router";
import { useFeesEnabled } from "@/shared/hooks/useFeesEnabled";
import type { GuideBookScope } from "./GuideBookPresets";
import { screenTopics } from "./screenTopics";

// Reuse the menu already resolved by the workspace. A help button never fetches permissions.
export const GuideMenuContext = createContext<readonly string[]>([]);

export function useScreenTopics(scope: GuideBookScope, explicitTopic?: string) {
  const { pathname, search } = useLocation();
  const menu = useContext(GuideMenuContext);
  const feesEnabled = useFeesEnabled();
  const topics = explicitTopic ? [explicitTopic] : screenTopics(scope, pathname, search);
  if (scope === "student" && !feesEnabled) return topics.filter(id => id !== "fees");
  if (scope === "admin") {
    return topics.filter(id => (id !== "fees" && id !== "staff") || menu.includes("/workspace/" + id));
  }
  return topics;
}
