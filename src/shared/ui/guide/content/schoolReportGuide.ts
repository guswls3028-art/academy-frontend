import type { GuideArticle } from "../types";

// Both staff screens use SchoolReportRoster. Keep the entry and the next task role-specific.
export function schoolReportGuide(mobile: boolean): GuideArticle {
  return {
    id: "school-report",
    icon: null,
    category: mobile ? "평가·보충" : "학습·평가",
    audience: "학교 성적표를 취합하는 교직원",
    title: "학교 성적표 취합과 미제출자 재알림",
    summary: "내신·모의고사별로 제출 현황을 보고 미제출 학생에게 앱 알림을 보냅니다.",
    path: mobile ? "/workspace/mobile/results?tab=school-report" : "/workspace/students/surveys/collection",
    prerequisites: [
      "학년도와 시험을 확인합니다. 대시보드의 ‘성적 취합’은 선택한 시험의 누적 현황입니다.",
      mobile ? "성적 → 성적표 취합으로 들어갑니다." : "학생 관리 → 설문·성적 취합 → 성적표 취합으로 들어갑니다.",
    ],
    steps: [
      { title: "시험 선택", description: "대시보드의 ‘성적 취합 요청’에서도 열 수 있습니다. 내신은 학기와 중간·기말, 모의고사는 종류와 시행 월을 확인합니다." },
      { title: "미제출자 구분", description: "강의나 학교로 명단을 좁힙니다. 처음 알릴 때는 ‘첫 요청’, 이미 요청한 학생에게는 ‘재알림’을 고릅니다." },
      { title: "학생 선택", description: "조건에 맞는 전체 인원을 선택하면 다른 페이지도 포함됩니다. 제외할 학생은 선택을 해제합니다. 검색 조건을 바꾸면 다시 선택합니다." },
      { title: "앱 알림 보내기", description: "‘앱으로 제출 요청’ 또는 ‘앱으로 다시 알림’을 누릅니다. 시험과 인원을 읽고 ‘앱 알림 보내기’ 또는 ‘다시 알림 보내기’로 확정합니다." },
      { title: "점수 비교", description: "제출한 학생의 ‘점수 보기’를 펼쳐 과목별 점수를 비교합니다. 이름을 누르면 학생별 원본과 확인 상태를 볼 수 있습니다." },
    ],
    completion: ["보낸 인원과 제외 인원을 확인하고 같은 시험의 명단에서 제출 여부를 확인합니다."],
    troubleshooting: [
      { title: "전송이 끊겼어요", description: "전송 확인 인원을 보고 ‘남은 대상 다시 시도’를 누릅니다." },
      { title: "선택이 안 돼요", description: "이미 제출했거나 앱 계정이 없는 학생은 앱 알림 대상에서 빠집니다." },
      { title: "점수가 통계에 없어요", description: "직접 입력한 내신 점수는 참고용입니다. 원본과 대조해 승인한 점수만 통계에 반영됩니다." },
    ],
    nextIds: mobile ? ["scores", "messages"] : ["surveys", "check-grades"],
    keywords: ["성적 수집", "학교 시험", "전국연합", "평가원", "제출률"],
  };
}
