import { usePublicLanding } from "../hooks/usePublicLanding";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { isTenantAdminRole } from "@/shared/auth/tenantRoles";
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
  const press = useLocation().pathname.startsWith("/landing/press/");
  const { user, isLoading, authUnavailable, refreshMe } = useAuth();
  const publisher = useResourcePublisher();
  if (authUnavailable) return <AuthUnavailableState retry={refreshMe} />;
  if (!isLoading && publisher.state === "allowed") return <PublisherAssetGate key={user?.id}><Outlet /></PublisherAssetGate>;
  return <ResourceLayout press={press}>
    {isLoading || publisher.state === "loading" ? <p role="status">게시 권한을 확인하는 중입니다…</p>
      : publisher.state === "error" ? <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={publisher.retry} />
      : press ? <div className={resourceStyles.empty}><strong>지정된 두 게시자만 기사를 올릴 수 있습니다.</strong>
        <p>기사는 로그인 없이 읽을 수 있습니다.</p><Link to="/landing/press">언론보도 보기</Link></div>
      : <div className={resourceStyles.empty}><strong>지정된 두 게시자만 자료를 올릴 수 있습니다.</strong>
        <p>자료 열람과 다운로드는 누구나 이용할 수 있습니다.</p><Link to="/landing/resources">자료게시판 보기</Link></div>}
  </ResourceLayout>;
}

/** Standalone resources, videos and shared reports work without a published site. */
export function PublishedLandingRoute() {
  const { state, retry } = usePublicLanding();
  if (state.status === "loading") return <RouteFallback />;
  if (state.status === "error") {
    return (
      <main className="mx-auto max-w-md px-5 py-12 text-center break-keep">
        <ResourceFailure message="홈페이지를 불러오지 못했습니다." onRetry={retry} />
      </main>
    );
  }
  if (!state.data?.has_landing || !state.data.config) return <Navigate to="/login" replace />;
  return <Outlet context={state.data.config} />;
}

function CommunityWriteLogin() {
  const { state, retry } = usePublicLanding();
  if (state.status === "loading") return <RouteFallback />;
  if (state.status === "error") return <ResourceLayout>
    <ResourceFailure message="홈페이지를 불러오지 못했습니다." onRetry={retry} />
  </ResourceLayout>;
  if (!state.data.has_landing || !state.data.config) return <Navigate to="/login" replace />;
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
  if (ownerOnly && !isTenantAdminRole(user.tenantRole)) {
    return <ResourceLayout><h2>접근 권한이 없습니다</h2>
      <p>학원장(원장/운영자)만 접근할 수 있는 페이지입니다.</p><Link to="/landing">홈으로 돌아가기</Link></ResourceLayout>;
  }
  return <Outlet />;
}
