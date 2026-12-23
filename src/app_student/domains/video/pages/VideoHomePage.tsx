/**
 * 영상 페이지 — DomainTabShell 기반 (홈 | 통계)
 * 홈: 강의 코스 그리드
 * 통계: 시청 분석 (완료율, 시청시간, 강좌별 진도)
 */
import { Link } from "react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import DomainTabShell from "@student/shared/ui/pages/DomainTabShell";
import { IconPlay } from "@student/shared/ui/icons/Icons";
import { fetchVideoHome, fetchVideoMe } from "../api/video.api";
import VideoHomeTab from "../components/VideoHomeTab";
import VideoStatsTab from "../components/VideoStatsTab";
import { STUDENT_VIDEO_CATALOG_STALE_MS, studentVideoQueryKeys, studentVideoQueryScope } from "../queryKeys";
import { useAuthContext } from "@/auth/context/AuthContext";

const TABS = [
  { key: "home", label: "강의" },
  { key: "stats", label: "통계" },
];

export default function VideoHomePage() {
  const [tab, setTab] = useState("home");
  const { user } = useAuthContext();
  const queryScope = studentVideoQueryScope(user);

  const videoMeQ = useQuery({
    queryKey: studentVideoQueryKeys.me(queryScope),
    queryFn: user?.tenantRole === "student" ? fetchVideoHome : fetchVideoMe,
    staleTime: user?.tenantRole === "student" ? 0 : STUDENT_VIDEO_CATALOG_STALE_MS,
  });
  const videoMe = videoMeQ.data;
  const isLoading = videoMeQ.isLoading;

  return (
    <div className="video-page-content">
      <DomainTabShell
        title="영상"
        variant="plain"
        icon={<IconPlay aria-hidden="true" />}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
      >
        {isLoading && videoMe == null && (
          <div className="stu-skel-stack stu-skel-stack--loose">
            <div className="stu-skel stu-skel--xxl" />
            <div className="stu-skel stu-skel--xxl" />
          </div>
        )}

        {videoMeQ.isError && (
          <div className="stu-emptystate" role="alert">
            <strong>영상 목록을 불러오지 못했습니다.</strong>
            <button type="button" onClick={() => void videoMeQ.refetch()}>다시 시도</button>
          </div>
        )}

        {!isLoading && !videoMeQ.isError && tab === "home" && (
          <>
            {user?.tenantRole === "student" && !videoMeQ.isFetching && !!videoMe?.watch_requests?.length && (
              <section aria-label="선생님의 시청 요청" className="video-home-stack">
                {videoMe.watch_requests.map((row) => {
                  const enrollment = row.enrollment_id;
                  const query = new URLSearchParams({ video: String(row.video_id), session: String(row.session_id) });
                  if (enrollment) query.set("enrollment", String(enrollment));
                  return (
                    <Link key={row.video_id + "-" + enrollment} to={"/student/video/play?" + query} className="video-lecture-notice">
                      <span className="video-lecture-notice__copy">
                        <strong className="video-lecture-notice__title">시청 요청 · {row.title}</strong>
                        <span className="video-lecture-notice__summary">{row.lecture_title} · {row.session_title}</span>
                      </span>
                      <span className="video-lecture-notice__action">시청하기</span>
                    </Link>
                  );
                })}
              </section>
            )}
            <VideoHomeTab
              lectures={videoMe?.lectures ?? []}
              publicData={videoMe?.public ?? null}
              archivedLectures={videoMe?.archived_lectures ?? []}
            />
          </>
        )}

        {!videoMeQ.isError && tab === "stats" && <VideoStatsTab />}
      </DomainTabShell>
    </div>
  );
}
