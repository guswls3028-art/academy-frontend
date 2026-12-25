// PATH: src/shared/contexts/ClinicHighlightContext.tsx
// 전역 클리닉 하이라이트 컨텍스트 — SSOT
// enrollment_id 기준으로 클리닉 대상(미수강) 여부를 전역 제공.
// StudentNameWithLectureChip에서 자동 참조.

import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchClinicTargets, type ClinicTarget } from "@/shared/api/contracts/clinicTargets";
import { clinicQueryKeys } from "@/shared/api/queryKeys/clinic";
import { ClinicHighlightContext, type ClinicHighlightContextValue } from "./clinicHighlightContextCore";

function selectHighlightedIds(targets: ClinicTarget[]) {
  return targets.filter(t => t.name_highlight_clinic_target).map(t => t.enrollment_id);
}

export function ClinicHighlightProvider({ children }: { children: React.ReactNode }) {
  // One observer for all rows, and no polling when every row already has its own flag.
  const subscribers = useRef(0);
  const [enabled, setEnabled] = useState(false);
  const subscribe = useCallback(() => {
    if (++subscribers.current === 1) setEnabled(true);
    return () => {
      if (--subscribers.current === 0) setEnabled(false);
    };
  }, []);
  const { data } = useQuery({
    queryKey: clinicQueryKeys.highlightIds,
    queryFn: () => fetchClinicTargets(),
    enabled,
    select: selectHighlightedIds,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const value = useMemo<ClinicHighlightContextValue>(() => ({
    highlightIds: new Set(data),
    subscribe,
  }), [data, subscribe]);

  return (
    <ClinicHighlightContext.Provider value={value}>
      {children}
    </ClinicHighlightContext.Provider>
  );
}
