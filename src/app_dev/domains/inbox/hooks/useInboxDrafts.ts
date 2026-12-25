import { useState } from "react";
import { useOutletContext } from "react-router";
import { createClientRequestKey } from "@/shared/api/contracts/community";

import type { InboxItem } from "../api/inbox.api";

type Original = Pick<InboxItem, "status" | "admin_memo">;
type Draft = { text: string; requestKey: string; original?: Original };

// Scoped to the authenticated developer outlet. No customer text in browser storage.
export function useInboxDraftStore() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  function edit(key: string, text: string, item?: Original, acceptLatest = false) {
    const requestKey = createClientRequestKey();
    setDrafts(previous => {
      const next = { ...previous };
      const current = item && { status: item.status, admin_memo: item.admin_memo ?? "" };
      const original = acceptLatest ? current : previous[key]?.original ?? current;
      if (text === (current?.admin_memo ?? "")) delete next[key];
      else next[key] = { text, requestKey, original };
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
