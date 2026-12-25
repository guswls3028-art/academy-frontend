import { useState } from "react";
import { useOutletContext } from "react-router";
import { createClientRequestKey } from "@/shared/api/contracts/community";

type Draft = { text: string; requestKey: string; originalMemo?: string };

// Scoped to the authenticated developer outlet. No customer text in browser storage.
export function useInboxDraftStore() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  function edit(key: string, text: string, originalMemo?: string) {
    const requestKey = createClientRequestKey();
    setDrafts(previous => {
      const next = { ...previous };
      const original = previous[key]?.originalMemo ?? originalMemo;
      if (text === (original ?? "")) delete next[key];
      else next[key] = { text, requestKey, originalMemo: original };
      return next;
    });
  }
  function discard(key: string, submitted?: Draft) {
    setDrafts(previous => {
      if (!submitted || previous[key] !== submitted) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  return { drafts, edit, discard };
}

export function useInboxDrafts() {
  return useOutletContext<ReturnType<typeof useInboxDraftStore>>();
}
