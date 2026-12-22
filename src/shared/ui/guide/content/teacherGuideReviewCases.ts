import type { HandbookPage } from "../handbookData";
import gradingResult from "./manual-images/grading-score-result.jpg";
import scoreBefore from "./manual-images/mobile-guide-score-before.jpg";
import scoreAfter from "./manual-images/mobile-guide-score-after.jpg";
import messageBefore from "./manual-images/mobile-guide-message-before.jpg";
import messageAfter from "./manual-images/mobile-guide-message-after.jpg";

const missingAnswer = "미입력 문항 확인";
const essayScore = "서술형 부분점수를 입력하고 성적 확정하기";
const reopenExam = "다시 열어 결과 확인";
const checkResult = "성적표에 반영된 결과를 확인합니다";

const gradingNotes: Record<string, Partial<Pick<HandbookPage, "steps" | "done" | "recovery" | "related">>> = {
  "제출물 검토와 직접 채점": {
    steps: [
      "시험 메뉴에서 강의·차시·시험을 열고 학생의 제출 상태를 확인하세요. 스캔 답안의 이름이나 인식 결과가 불분명하면 원본과 대조한 뒤 확정하세요.",
      "차시의 시험에서 ‘채점·결과’ → ‘채점·학생별 결과’를 여세요. 정오 방식은 학생 행에서 문항별 O/X를 입력합니다. 여러 답을 붙여넣을 때는 시작 칸과 문항 순서를 맞추세요.",
      "한 학생의 정오 입력을 마치면 ‘저장됨’을 기다리세요. 같은 시험을 다시 열어 문항 결과를 확인하고, 차시 성적에서 학생의 총점을 대조하세요.",
    ],
    recovery: "미입력 문항이 있고 답안이 손에 있으면 ‘미입력 문항 확인’을 여세요. 서술형 점수를 매기거나 답안이 아직 안 왔다면 ‘서술형 부분점수를 입력하고 성적 확정하기’를 여세요. 저장 오류가 뜨면 현재 행을 열어 둔 채 오류 원인을 확인한 뒤 다시 시도하세요.",
    related: [missingAnswer, essayScore],
  },
  [missingAnswer]: {
    steps: [
      "정오 방식의 예시입니다. 학생 이름과 원본의 2번 답을 대조하세요. 첫 문항 오른쪽의 빈칸을 눌러 정답이면 O, 오답이면 X를 입력하세요.",
      "행을 끝까지 확인하고 ‘저장됨’을 기다리세요. 서술형 답안을 아직 받지 않은 학생은 점수를 비워 두세요.",
    ],
    related: ["저장됨 확인", essayScore],
  },
  [reopenExam]: {
    steps: [
      "방금 채점한 차시와 시험의 직접 채점을 다시 여세요. 같은 학생 행에 1번 O와 2번 X가 남았는지 원본과 대조하세요.",
      "문항별 결과를 확인했으면 같은 차시의 성적으로 돌아가 이 학생의 시험 총점을 확인하세요.",
    ],
    related: [checkResult],
  },
  [checkResult]: {
    steps: [
      "차시 성적 목록에서 채점한 학생 이름과 시험 열이 만나는 칸을 찾으세요. 이 예시의 시험 점수는 80/100입니다.",
      "학생별 보고서가 필요하면 표 위의 ‘개인 성적표’를 여세요. 문항별 O/X는 해당 시험의 직접 채점을 다시 열어 확인하세요.",
    ],
    related: [reopenExam],
  },
  [essayScore]: {
    steps: [
      "‘주관식·서술형 점수 입력’에서 ‘주관식·서술형 입력하기’를 누르세요. OMR 시험에 서술형이 이미 등록되어 있다면 ‘서술형 채점 켜고 입력하기’를 누르세요.",
      "답안을 받은 학생 이름과 문항 번호를 맞추세요. 5점짜리 문항에서 3점을 받으면 3을 입력하세요. 아직 답안을 받지 않은 학생의 칸은 비워 두세요. 0은 실제로 채점한 점수입니다.",
      "‘입력 내용 확인’에서 변경한 학생과 점수를 대조한 뒤 ‘성적 확정’을 누르세요. 문항별 통계를 보려면 ‘문항별 정답률 보기’를 여세요.",
    ],
    related: [checkResult],
  },
};

const mobilePages: Record<string, HandbookPage> = {
  "모바일 성적 입력과 확인": {
    title: "모바일 성적 입력과 확인",
    start: "선생님 모바일 → 강의 → 해당 차시 → 성적 입력",
    menuPath: "/workspace/mobile/classes",
    image: scoreBefore,
    alt: "주간 테스트 100점 만점에서 김바다의 점수 칸에 기존 점수 70이 표시됩니다.",
    resultImage: { image: scoreAfter, fullImage: scoreAfter, alt: "같은 차시를 다시 연 김바다의 행에 85/100이 표시됩니다.", linkLabel: "다시 연 85점 화면 보기" },
    steps: [
      "성적 입력 권한이 있는 교직원 계정에서 해당 차시의 ‘성적 입력’을 여세요. 시험 이름과 만점, 학생 이름을 원본과 맞추세요.",
      "예시에서는 김바다의 70을 눌러 85로 고칩니다. 입력 후 칸 밖을 누르거나 Enter를 누르고 ‘김바다 점수가 저장되었습니다.’ 안내를 확인하세요.",
      "같은 차시와 시험을 다시 열어 김바다의 점수가 85/100인지 확인하세요. ‘오답 미완료’는 오답 확인 상태이므로 점수와 따로 봅니다.",
    ],
    recovery: "‘서술형 입력 필요’가 보이면 학생의 서술형 답안을 채점해 해당 칸의 만점 안에서 입력하세요. 답안을 아직 받지 않았다면 비워 두세요. 저장 실패 시 점수와 만점, 오류 안내를 확인한 뒤 다시 시도하세요.",
  },
  "알림톡 발송 결과와 재확인": {
    title: "알림톡 발송 결과와 재확인",
    start: "선생님 모바일 → 메뉴 → 자료·메시지 → 발송 내역",
    menuPath: "/workspace/mobile/message-log",
    image: messageBefore,
    alt: "김바다 학부모의 주간 학습 리포트 안내가 ‘접수 완료’이고 카드 안에 ‘최종 상태 확인’이 보입니다.",
    resultImage: { image: messageAfter, fullImage: messageAfter, alt: "같은 기록에 ‘최종 전달 확인’과 확인 시각이 표시됩니다.", linkLabel: "최종 전달 확인 화면 보기" },
    steps: [
      "‘발송 내역’에서 양식 이름·수신 기록·발송 시각을 맞추세요. 예시는 김바다 학부모에게 보낸 ‘주간 학습 리포트 안내’입니다.",
      "‘접수 완료’는 공급사가 요청을 받은 단계입니다. 카드에 ‘최종 상태 확인’이 보이면 눌러 보세요. 예시에서는 ‘최종 전달 확인’과 확인 시각이 표시됩니다.",
      "‘최종 전달 실패’가 나오면 사유와 연락처를 확인하세요. ‘재시도 대기’는 자동 처리 순서를 기다리는 상태이므로 같은 건을 다시 보내지 마세요.",
    ],
    recovery: "확인 버튼이 없는 건은 기록에 표시된 상태를 읽고 ‘다시 불러오기’로 갱신하세요. ‘최종 상태 확인 불가’가 뜨면 나중에 같은 기록을 다시 확인하세요. ‘최종 전달 확인’만으로 학부모가 메시지를 읽었는지는 알 수 없습니다.",
  },
};

export function applyTeacherGuideReviewCases(chapterId: string, page: HandbookPage): HandbookPage {
  if (chapterId === "mobile" && mobilePages[page.title]) return { ...mobilePages[page.title], group: page.group };
  const notes = chapterId === "exams" ? gradingNotes[page.title] : undefined;
  if (notes && page.title === checkResult) return {
    ...page, ...notes, image: gradingResult, fullImage: gradingResult,
    alt: "성적표에서 학생의 시험 점수와 시험 총점이 모두 80/100입니다. 표 위에 개인 성적표 버튼이 있습니다.",
  };
  return notes ? { ...page, ...notes } : page;
}
