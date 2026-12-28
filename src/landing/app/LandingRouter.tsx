import { Navigate, Route, Routes, useLocation } from "react-router";

import { lazyWithRetry as lazy } from "@/shared/utils/lazyWithRetry";
import { PublishedLandingRoute, ResourcePublisherRoute, SignedInLandingRoute, VideoPublisherRoute } from "./LandingAccessRoutes";
import { resolveTenantCode } from "@/shared/tenant";

const PublicResourcesPage = lazy(() => import("@/landing/pages/PublicResourcesPage"));
const PublicVideosPage = lazy(() => import("@/landing/pages/PublicVideosPage"));
const VideoStudioPage = lazy(() => import("@/landing/pages/VideoStudioPage"));
const VideoEditorPage = lazy(() => import("@/landing/pages/VideoEditorPage"));
const PublicResourceDetailPage = lazy(() => import("@/landing/pages/PublicResourceDetailPage"));
const PublicResourceWritePage = lazy(() => import("@/landing/pages/PublicResourceWritePage"));
const PublicLandingPage = lazy(() => import("@/landing/pages/PublicLandingPage"));
const LimglishLandingPage = lazy(() => import("@/landing/pages/LimglishLandingPage"));
const GodminLandingPage = lazy(() => import("@/landing/pages/GodminLandingPage"));
const LandingReportDetailPage = lazy(() => import("@/landing/pages/LandingReportDetailPage"));
const LandingReportsListPage = lazy(() => import("@/landing/pages/LandingReportsListPage"));
const LandingShareReportPage = lazy(() => import("@/landing/pages/LandingShareReportPage"));
const LandingCommunityListPage = lazy(() => import("@/landing/pages/LandingCommunityListPage"));
const LandingCommunityPostPage = lazy(() => import("@/landing/pages/LandingCommunityPostPage"));
const LandingCommunityWritePage = lazy(() => import("@/landing/pages/LandingCommunityWritePage"));
const LandingBoardPage = lazy(() => import("@/landing/pages/LandingBoardPage"));
const LandingBoardDetailPage = lazy(() => import("@/landing/pages/LandingBoardDetailPage"));
const LandingBoardWritePage = lazy(() => import("@/landing/pages/LandingBoardWritePage"));
const LandingBoardEditPage = lazy(() => import("@/landing/pages/LandingBoardEditPage"));
const LandingReviewsPage = lazy(() => import("@/landing/pages/LandingReviewsPage"));
const LandingReviewDetailPage = lazy(() => import("@/landing/pages/LandingReviewDetailPage"));
const LandingReviewWritePage = lazy(() => import("@/landing/pages/LandingReviewWritePage"));
const LandingScoresListPage = lazy(() =>
  import("@/landing/pages/LandingScoresPage").then((m) => ({ default: m.LandingScoresListPage }))
);
const LandingScoresDetailPage = lazy(() =>
  import("@/landing/pages/LandingScoresPage").then((m) => ({ default: m.LandingScoresDetailPage }))
);
const LandingMatchupBoardAdminPage = lazy(() => import("@/landing/admin/LandingMatchupBoardAdminPage"));
const LandingMatchupBoardPage = lazy(() => import("@/landing/pages/LandingMatchupBoardPage"));
const LandingMatchupBoardDetailPage = lazy(() => import("@/landing/pages/LandingMatchupBoardDetailPage"));
const LandingProblemAnalysisPage = lazy(() => import("@/landing/pages/LandingProblemAnalysisPage"));
const LandingProblemAnalysisDetailPage = lazy(() => import("@/landing/pages/LandingProblemAnalysisDetailPage"));
const LandingAboutPage = lazy(() => import("@/landing/pages/LandingAboutPage"));
const LandingGuidePage = lazy(() => import("@/landing/pages/LandingGuidePage"));

export default function LandingRouter() {
  const location = useLocation();
  const tenantResult = resolveTenantCode();
  const tenantCode = tenantResult.ok ? tenantResult.code : null;
  const isPromoTenant = tenantCode === "hakwonplus" || tenantCode === "9999";
  const isGodmin = tenantCode === "godmin";
  const Home = isGodmin ? GodminLandingPage
    : tenantCode === "limglish" ? LimglishLandingPage
    : PublicLandingPage;
  const pressEnabled = isGodmin || tenantCode?.startsWith("qa-ymath-realuse-fe-");

  if (isPromoTenant && !location.pathname.startsWith("/landing/admin")) {
    return <Navigate to="/promo" replace />;
  }

  return (
    <Routes>
      <Route path="videos" element={<PublicVideosPage />} />
      <Route path="videos/:id" element={<PublicVideosPage />} />
      <Route element={<VideoPublisherRoute />}>
        <Route path="admin/videos" element={<VideoStudioPage />} />
        <Route path="admin/videos/new" element={<VideoEditorPage key="new-video" />} />
        <Route path="admin/videos/:id" element={<VideoEditorPage key="edit-video" />} />
      </Route>
      <Route path="resources" element={<PublicResourcesPage />} />
      {pressEnabled && <Route path="press" element={<PublicResourcesPage key="press" />} />}
      <Route element={<ResourcePublisherRoute />}>
        {pressEnabled && <Route path="press/write" element={<PublicResourceWritePage key="create-press" />} />}
        <Route path="resources/write" element={<PublicResourceWritePage key="create" />} />
        <Route path="resources/:id/edit" element={<PublicResourceWritePage key="edit" />} />
      </Route>
      <Route path="resources/:id" element={<PublicResourceDetailPage />} />
      <Route index element={<Home />} />
      <Route path="share/:token" element={<LandingShareReportPage />} />
      <Route path="community/:boardType" element={<LandingCommunityListPage />} />
      <Route element={<PublishedLandingRoute />}>
        <Route path="reports" element={<LandingReportsListPage />} />
        <Route path="reports/:reportId" element={<LandingReportDetailPage />} />
        <Route path="community/:boardType/posts/:postId" element={<LandingCommunityPostPage />} />
        <Route element={<SignedInLandingRoute />}>
          <Route path="community/:boardType/write" element={<LandingCommunityWritePage />} />
          <Route path="board/write" element={<LandingBoardWritePage />} />
          <Route path="board/:postId/edit" element={<LandingBoardEditPage />} />
          <Route path="reviews/write" element={<LandingReviewWritePage />} />
        </Route>
        <Route path="board" element={<LandingBoardPage />} />
        <Route path="board/:postId" element={<LandingBoardDetailPage />} />
        <Route path="reviews" element={<LandingReviewsPage />} />
        <Route path="reviews/:reviewId" element={<LandingReviewDetailPage />} />
        <Route path="scores" element={<LandingScoresListPage />} />
        <Route path="scores/:id" element={<LandingScoresDetailPage />} />
        <Route path="about" element={<LandingAboutPage />} />
        <Route path="guide" element={<LandingGuidePage />} />
        <Route path="matchup-board" element={<LandingMatchupBoardPage />} />
        <Route path="matchup-board/:id" element={<LandingMatchupBoardDetailPage />} />
        <Route path="analysis" element={<LandingProblemAnalysisPage />} />
        <Route path="analysis/:id" element={<LandingProblemAnalysisDetailPage />} />
      </Route>
      <Route element={<SignedInLandingRoute ownerOnly />}>
        <Route path="admin/matchup-board" element={<LandingMatchupBoardAdminPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/landing" replace />} />
    </Routes>
  );
}
