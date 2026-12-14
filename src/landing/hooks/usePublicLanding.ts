import { useEffect, useState } from "react";
import { fetchLandingPublic } from "../api";
import type { LandingPublicResponse } from "../types";

type PublicLandingState =
  | { status: "loading"; data: null }
  | { status: "error"; data: null }
  | { status: "ready"; data: LandingPublicResponse };

export function usePublicLanding(refresh = false) {
  const [state, setState] = useState<PublicLandingState>({
    status: "loading",
    data: null,
  });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading", data: null });
    fetchLandingPublic({ refresh })
      .then((data) => {
        if (!cancelled) setState({ status: "ready", data });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", data: null });
      });
    return () => { cancelled = true; };
  }, [reloadKey, refresh]);
  return { state, retry: () => setReloadKey((current) => current + 1) };
}
