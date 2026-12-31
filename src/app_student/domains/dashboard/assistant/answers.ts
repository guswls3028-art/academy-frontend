import { studentSchoolReportPath } from "@/shared/product/schoolReports/period";

export const suggestions = ["제출할 거 있어?", "영상 어디서 봐?", "숙제 어디서 해?", "성적 어디서 봐?"];

type Destination = [label: string, path: string];
export type Reply = { text: string; links: Destination[] } | "pending";

function answer(text: string, ...links: Destination[]): Reply {
  return { text, links };
}

const assignment: Destination = ["과제 제출", "/student/submit/assignment"];
const homeworkStatus: Destination = ["과제 현황", "/student/grades?view=homework"];
const grades: Destination = ["시험 성적", "/student/grades"];
const videos: Destination = ["영상 보기", "/student/video"];
const guide: Destination = ["사용 가이드", "/student/guide"];

// Only match supported student actions. The question never supplies a URL or an account.
export function messageSettings(parent: boolean): Exclude<Reply, "pending"> {
  return {
    text: "이 창을 닫고 화면 상단 ‘메시지 알림’에서 ‘설정’을 눌러 주세요. " + (parent
      ? "이 기기에서 학부모님께 직접 보낸 메시지 알림을 받을 수 있어요."
      : "이 기기에서 선생님의 메시지와 미제출 알림을 설정할 수 있어요."),
    links: [],
  };
}

export function academyNotice(question: string): Exclude<Reply, "pending"> | null {
  if (/납부|결제|수납|수강료|학원비/.test(question)) return {
    text: "상단 알림에서 최근 7일 납부 기록을 확인할 수 있어요. 전체 내역과 청구서는 수납/결제에서 확인하세요.",
    links: [["수납/결제", "/student/fees"], ["최근 알림", "/student/notifications"]],
  };
  if (/답변|알림함|알림목록/.test(question)) return {
    text: "상단의 종 모양 알림에서 새 답변과 학습 소식을 확인해요.",
    links: [["알림 보기", "/student/notifications"]],
  };
  return null;
}

export function replyTo(question: string, jsw = false): Reply {
  const q = question.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  const homework = /과제|숙제|숙재|풀이|homework/.test(q);
  const report = /성적표|내신|학교성적|모의고사/.test(q);
  const upload = /제출|올리|올려|올릴|업로드|내야|내는|내지|어디내|어떻게내|보내|입력|등록/.test(q);

  if (/친구|다른학생|다른사람|대신|제출해줘|풀어줘|정답알려/.test(q)) {
    return answer("내 계정의 할 일과 메뉴 위치를 안내해요. 제출이나 응시는 해당 화면에서 직접 해 주세요.", ["제출 메뉴", "/student/submit"], guide);
  }
  if (jsw) {
    const notice = academyNotice(q);
    if (notice) return notice;
    if (/알림|푸시/.test(q)) return messageSettings(false);
  }
  if (/알림|푸시/.test(q) && (homework || /미제출|설정|켜|끄|꺼|구독|받|시험|설문|성적표/.test(q))) {
    return answer("이 창 위쪽 ‘미제출 알림’을 열면 이 기기에서 알림을 켜거나 끌 수 있어요. 과제·시험·성적표·설문에 남은 일이 있으면 선생님이 정한 시각에 알려드려요.");
  }
  if (/미응시|미응답|미제출|안본시험|안푼시험|시험안봤|답안한설문|설문안했|안낸성적표|성적표안냈/.test(q)
    && !/어디|어떻|방법/.test(q)) return "pending";
  if (homework && /안냈|못냈|안낸|못낸|제출안했|제출못했|내지않|내지못/.test(q)) return "pending";
  if (homework && /제출했|제출됐|냈|낸파일|낸거|채점|검사|확인대기|결과|현황|점수|성적/.test(q)) {
    return answer("과제를 열어 ‘이미 제출한 파일’을 확인해요. 선생님의 검사 결과는 과제 현황에서 볼 수 있어요.", assignment, homeworkStatus);
  }
  if (/설문|취합|시험범위/.test(q) && !/미응답|남은|할거/.test(q)) {
    return answer("선생님이 보낸 요청을 골라 답하거나 이전 응답을 확인해요.", ["설문과 성적 취합", "/student/surveys"]);
  }
  if ((report || /성적|점수/.test(q)) && upload && !/제출할거|제출할게|제출해야할|미제출/.test(q)) {
    return answer("학교 성적은 시험을 골라 직접 입력할 수 있어요. 성적표 사진이나 PDF는 파일 제출을 이용해요.",
      ["학교 성적 입력", studentSchoolReportPath], ["성적표 파일 제출", "/student/submit/score"]);
  }
  if (!/어디|어떻|방법/.test(q) && (/할일|할거|할게|할것|해야할|뭐해야|뭘해야|미제출|미응시|미응답|안낸|안냈|뭐내|뭘내|뭐부터|제출할|낼거|낼게|낼것|남았|남은|제출해야|내야할|안한숙제|안한과제|할숙제|할과제|숙제있|과제있/.test(q)
    || (homework && /뭐|있어|있나|있니|있을|알려|몇개|뭔|있음|있냐|있지/.test(q)))) return "pending";
  if ((homework && (!/영상|인강/.test(q) || upload)) || /사진제출|동영상제출|영상제출|사진올리/.test(q)) {
    return answer("과제 제출에서 강의와 차시를 확인하고 과제를 골라요. 풀이 사진이나 동영상을 추가한 뒤 아래 제출 버튼까지 눌러 주세요.", assignment);
  }
  if (/영상|동강|인강|강의보기|강의어디|다시보기|복습|재생|이어보|녹화|비디오|강의보/.test(q)) {
    return answer("아래 ‘영상’에서 강의와 차시를 고른 뒤 재생할 영상을 눌러요. 이 기기에서 보던 영상은 홈에서도 이어 볼 수 있어요.", videos);
  }
  if (/성적|점수|등수|석차|시험결과|몇점|채점|오답|학습결과/.test(q)) {
    return answer("성적에서 ‘시험 성적’을 눌러 시험별 결과를 봐요. 과제 검사 결과는 ‘과제 현황’에 있어요.", grades, homeworkStatus);
  }
  if (/시험|테스트|응시/.test(q)) return answer("시험 목록에서 응시할 시험을 골라요. 기간과 재응시 가능 여부는 시험을 열어 확인해요.", ["시험 보기", "/student/exams"]);
  if (/qr|큐알|출석하기|출석어떻게|출석체크/.test(q)) return answer("교실의 QR을 스캔하고 수업과 시간을 확인한 뒤 출석하기를 눌러요.", ["QR 출석", "/student/attendance/scan"]);
  if (/출석|출결|결석|지각/.test(q)) return answer("출결 현황에서 날짜별 기록을 확인해요.", ["출결 현황", "/student/attendance"], ["QR 출석", "/student/attendance/scan"]);
  if (/클리닉|크리닉/.test(q)) return answer("클리닉에서 가능한 시간을 골라 예약하고 신청 내역을 확인해요.", ["클리닉", "/student/clinic"]);
  if (/일정|시간표|수업시간|언제수업|몇시|보강/.test(q)) return answer(jsw ? "일정 보기에서 날짜를 골라 수업 시간과 차시를 확인해요." : "아래 ‘일정’에서 날짜를 골라 수업 시간과 차시를 확인해요.", ["일정 보기", "/student/sessions"]);
  if (/자료|프린트|교재|학습지/.test(q)) return answer("자료실에서 수업에 맞는 글을 열어 첨부파일을 받아요.", ["자료실", "/student/community?tab=materials"]);
  if (/공지/.test(q)) return answer("학원과 강의별 소식은 공지사항에서 확인해요.", ["공지사항", "/student/notices"]);
  if (/알림|답변/.test(q)) return answer("아래 ‘알림’에서 새 답변과 학습 소식을 확인해요.", ["알림 보기", "/student/notifications"]);
  if (/선생님|쌤|상담|질문하기/.test(q)) return answer("커뮤니티에서 질문이나 상담을 선택해 글을 남겨요.", ["커뮤니티", "/student/community"]);
  if (upload) return answer("제출할 자료에 맞춰 과제, 성적표, 설문 중 하나를 선택해요.", ["제출 메뉴", "/student/submit"]);
  return answer("아직 어떤 메뉴인지 모르겠어요. ‘제출할 거 있어?’처럼 물어보거나 아래 질문을 골라 주세요.", guide);
}
