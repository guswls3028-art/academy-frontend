import { useQuery } from "@tanstack/react-query";
import { useProgram } from "@/shared/program";
import { fetchLandingPublic } from "../api";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import AuthUnavailableState from "@/auth/components/AuthUnavailableState";
import PublisherAssetGate from "../components/PublisherAssetGate";
import RouteFallback from "@/core/router/RouteFallback";
import ResourceLayout, { ResourceFailure } from "../components/ResourceLayout";
import VideoLayout, { VideoAccess } from "../components/VideoLayout";
import { useResourcePublisher } from "../hooks/useResourcePublisher";
import { useVideoPublisher } from "../hooks/useVideoPublisher";
import resourceStyles from "../pages/PublicResources.module.css";

export function VideoPublisherRoute() {
  const { user } = useAuth();
  const publisher = useVideoPublisher();
  if (publisher.state === "allowed") return <PublisherAssetGate key={user?.id}><Outlet /></PublisherAssetGate>;
  return <VideoLayout title="영상 관리"><VideoAccess publisher={publisher} /></VideoLayout>;
}

export function ResourcePublisherRoute() {
  const { user, isLoading, authUnavailable, refreshMe } = useAuth();
  const publisher = useResourcePublisher();
  if (authUnavailable) return <AuthUnavailableState retry={refreshMe} />;
  if (!isLoading && publisher.state === "allowed") return <PublisherAssetGate key={user?.id}><Outlet /></PublisherAssetGate>;
  return <ResourceLayout>
    {isLoading || publisher.state === "loading" ? <p role="status">게시 권한을 확인하는 중입니다…</p>
      : publisher.state === "error" ? <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={publisher.retry} />
      : <div className={resourceStyles.empty}><strong>지정된 두 게시자만 자료를 올릴 수 있습니다.</strong>
        <p>자료 열람과 다운로드는 누구나 이용할 수 있습니다.</p><Link to="/landing/resources">자료게시판 보기</Link></div>}
  </ResourceLayout>;
}

function CommunityWriteLogin() {
  const { program } = useProgram();
  const landing = useQuery({
    queryKey: ["landing", "public", program?.tenantCode],
    queryFn: fetchLandingPublic,
    retry: false,
  });
  if (landing.isPending) return <RouteFallback />;
  if (landing.isError) return <ResourceLayout>
    <ResourceFailure message="홈페이지를 불러오지 못했습니다." onRetry={() => { void landing.refetch(); }} />
  </ResourceLayout>;
  if (!landing.data.has_landing || !landing.data.config) return <Navigate to="/login" replace />;
  return <ResourceLayout>
    <p>글 작성은 로그인 후에 이용하실 수 있습니다.</p><Link to="/login">로그인하기</Link>
  </ResourceLayout>;
}

export function SignedInLandingRoute({ ownerOnly = false }: { ownerOnly?: boolean }) {
  const { isLoading, user, authUnavailable, refreshMe } = useAuth();
  const { pathname } = useLocation();
  if (isLoading) return <RouteFallback />;
  if (authUnavailable) return <AuthUnavailableState retry={refreshMe} />;
  if (!user) {
    if (pathname.startsWith("/landing/community/")) return <CommunityWriteLogin />;
    return <Navigate to={"/login?next=" + encodeURIComponent(pathname)} replace />;
  }
  if (ownerOnly && !user.is_superuser && user.tenantRole !== "owner" && user.tenantRole !== "admin") {
    return <ResourceLayout><h2>접근 권한이 없습니다</h2>
      <p>학원장(원장/운영자)만 접근할 수 있는 페이지입니다.</p><Link to="/landing">홈으로 돌아가기</Link></ResourceLayout>;
  }
  return <Outlet />;
}
