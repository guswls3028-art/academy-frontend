import { useEffect, useState, type ReactNode } from "react";
import { ensurePublisherAssetAccess } from "@/auth/assetSession";
import RouteFallback from "@/core/router/RouteFallback";
import { ResourceFailure } from "./ResourceLayout";

export default function PublisherAssetGate({ children, inline = false }: { children: ReactNode; inline?: boolean }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    ensurePublisherAssetAccess().then(
      () => { if (active) setState("ready"); },
      () => { if (active) setState("error"); },
    );
    return () => { active = false; };
  }, [attempt]);
  if (state === "ready") return children;
  if (state === "loading") return inline ? null : <RouteFallback />;
  return <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={() => {
    setState("loading");
    setAttempt((value) => value + 1);
  }} />;
}
