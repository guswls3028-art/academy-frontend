import { createContext, useContext } from "react";
import { useLocation } from "react-router";
import { useSectionMode } from "@/shared/hooks/useSectionMode";
import type { GuideArticle } from "./types";
import type { GuideBookScope } from "./GuideBookPresets";
import { screenTopics } from "./screenTopics";

// Layouts load their own text before editing begins. No import or permission request on first open.
export const GuideArticlesContext = createContext<readonly GuideArticle[]>([]);

export function useScreenTopics(scope: GuideBookScope, explicitTopic?: string) {
  const { pathname, search } = useLocation();
  const articles = useContext(GuideArticlesContext);
  const { sectionMode } = useSectionMode();
  const topics = explicitTopic ? [explicitTopic] : screenTopics(scope, pathname, search, sectionMode);
  return topics.filter(id => articles.some(article => article.id === id));
}
