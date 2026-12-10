import { useEffect, useState } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import AuthUnavailableState from "@/auth/components/AuthUnavailableState";
import { ensurePublisherAssetAccess } from "@/auth/assetSession";
import RouteFallback from "@/core/router/RouteFallback";
import ResourceLayout, { ResourceFailure } from "../components/ResourceLayout";
import VideoLayout, { VideoAccess } from "../components/VideoLayout";
import { useResourcePublisher } from "../hooks/useResourcePublisher";
import { useVideoPublisher } from "../hooks/useVideoPublisher";
import resourceStyles from "../pages/PublicResources.module.css";

function PublisherOutlet() {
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
  if (state === "ready") return <Outlet />;
  if (state === "loading") return <RouteFallback />;
  return <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={() => {
    setState("loading");
    setAttempt((value) => value + 1);
  }} />;
}

export function VideoPublisherRoute() {
  const { user } = useAuth();
  const publisher = useVideoPublisher();
  if (publisher.state === "allowed") return <PublisherOutlet key={user?.id} />;
  return <VideoLayout title="영상 관리"><VideoAccess publisher={publisher} /></VideoLayout>;
}

export function ResourcePublisherRoute() {
  const { user, isLoading, authUnavailable, refreshMe } = useAuth();
  const publisher = useResourcePublisher();
  if (authUnavailable) return <AuthUnavailableState retry={refreshMe} />;
  if (!isLoading && publisher.state === "allowed") return <PublisherOutlet key={user?.id} />;
  return <ResourceLayout>
    {isLoading || publisher.state === "loading" ? <p role="status">게시 권한을 확인하는 중입니다…</p>
      : publisher.state === "error" ? <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={publisher.retry} />
      : <div className={resourceStyles.empty}><strong>지정된 두 게시자만 자료를 올릴 수 있습니다.</strong>
        <p>자료 열람과 다운로드는 누구나 이용할 수 있습니다.</p><Link to="/landing/resources">자료게시판 보기</Link></div>}
  </ResourceLayout>;
}

export function SignedInLandingRoute({ ownerOnly = false }: { ownerOnly?: boolean }) {
  const { isLoading, user, authUnavailable, refreshMe } = useAuth();
  const { pathname } = useLocation();
  if (isLoading) return <RouteFallback />;
  if (authUnavailable) return <AuthUnavailableState retry={refreshMe} />;
  if (!user) {
    if (pathname.startsWith("/landing/community/")) return <ResourceLayout>
      <p>글 작성은 로그인 후에 이용하실 수 있습니다.</p><Link to="/login">로그인하기</Link>
    </ResourceLayout>;
    return <Navigate to={"/login?next=" + encodeURIComponent(pathname)} replace />;
  }
  if (ownerOnly && !user.is_superuser && user.tenantRole !== "owner" && user.tenantRole !== "admin") {
    return <ResourceLayout><h2>접근 권한이 없습니다</h2>
      <p>학원장(원장/운영자)만 접근할 수 있는 페이지입니다.</p><Link to="/landing">홈으로 돌아가기</Link></ResourceLayout>;
  }
  return <Outlet />;
}
