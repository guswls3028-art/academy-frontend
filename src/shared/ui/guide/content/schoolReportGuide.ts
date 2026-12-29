import type { GuideArticle } from "../types";

// Both staff screens use SchoolReportRoster. Keep the entry and the next task role-specific.
export function schoolReportGuide(mobile: boolean): GuideArticle {
  return {
    id: "school-report",
    icon: null,
    category: mobile ? "평가·보충" : "학습·평가",
    audience: "학교 성적표를 취합하는 교직원",
    title: "학교 성적표 취합과 미제출자 재알림",
    summary: "내신·모의고사별로 제출 현황을 봅니다. 학생 앱 알림과 내신 카카오 알림톡은 따로 보냅니다.",
    path: mobile ? "/workspace/mobile/results?tab=school-report" : "/workspace/students/surveys/collection",
    prerequisites: [
      "학년도와 시험을 확인합니다. 대시보드의 ‘성적 취합’은 선택한 시험의 누적 현황입니다.",
      mobile ? "성적 → 성적표 취합으로 들어갑니다." : "학생 관리 → 설문·성적 취합 → 성적표 취합으로 들어갑니다.",
    ],
    steps: [
      { title: "시험 선택", description: "대시보드의 ‘성적 취합 요청’에서도 열 수 있습니다. 내신 학기와 중간·기말 또는 모의고사 종류와 월을 확인합니다." },
      { title: "원본 요청 여부 결정", description: "내신 사진이나 PDF가 필요하면 ‘원본 필수’를 켜고 ‘미제출’을 고릅니다. 점수만 입력한 학생도 포함됩니다. 보낸 요청은 체크를 꺼도 유지됩니다." },
      { title: "학생 선택", description: "‘첫 요청’과 ‘재알림’을 구분합니다. 조건에 맞는 전체 선택은 다른 페이지도 포함합니다. 조건을 바꾸면 다시 선택합니다." },
      { title: "앱 알림 보내기", description: "‘앱으로 제출 요청’ 또는 ‘앱으로 다시 알림’을 누르고 시험과 인원을 확인합니다. 앱에만 알림이 갑니다. 모의고사는 앱을 이용합니다." },
      { title: "학생 카카오 알림톡 보내기", description: "내신에서 ‘알림톡 대상’을 골라 학생을 선택합니다. 앱 발송 직후라면 선택한 학생 중 알림톡을 받을 수 있는 미제출자가 남습니다. 현재 페이지만 가능하다는 안내가 있으면 다른 페이지도 따로 확인하세요." },
      { title: "사진 한 장으로 접수", description: "‘사진 한 장’은 학생이나 학부모가 로그인 없이 사진만 보내는 7일짜리 개인 링크입니다. ‘기본 문구’와 ‘직접 작성’은 로그인 후 제출합니다. 안내 문구를 수정할 때는 링크와 변수 없이 800자 이내로 씁니다." },
      { title: "문구 확인과 발송", description: "‘알림톡 미리보기’에서 대상과 문구를 확인하고 체크한 뒤 최대 100명씩 발송합니다. 사진 제출용 개인 링크는 발송할 때 학생별로 만들어집니다. 사진만 접수돼도 제출 완료입니다. ‘원본 보기’에서 사진과 인식한 초안을 대조하고, 인식 실패 시 ‘사진 다시 읽기’를 누르세요." },
      { title: "점수 비교", description: "‘점수 보기’ 또는 ‘점수·원본’을 펼쳐 과목별 점수와 원본을 대조합니다. ‘원본 묶음 받기’는 현재 페이지의 파일만 받습니다." },
    ],
    completion: ["보낸 인원과 제외 인원을 확인하고 같은 시험의 명단에서 제출 여부를 확인합니다."],
    troubleshooting: [
      { title: "전송이 끊겼어요", description: "전송 확인 인원을 보고 ‘남은 대상 다시 시도’를 누릅니다." },
      { title: "알림톡 문구를 바꾸려면요?", description: "미리보기에서 ‘취소’를 누르고 수정하세요. 접수 중 응답이 끊기면 ‘같은 요청으로 다시 확인’을 누르고 발송 기록을 확인하세요." },
      { title: "선택이 안 돼요", description: "제출 기준을 충족했거나 앱 계정이 없으면 대상에서 빠집니다." },
      { title: "점수가 통계에 없어요", description: "직접 입력한 내신 점수는 참고용입니다. 원본과 대조해 승인한 점수만 통계에 반영됩니다." },
    ],
    nextIds: mobile ? ["scores", "messages"] : ["surveys", "check-grades"],
    keywords: ["성적 수집", "학교 시험", "전국연합", "평가원", "제출률", "카카오 알림톡", "직접 작성"],
  };
}
