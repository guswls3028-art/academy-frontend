import { findGuideMedia } from "../guideMediaData";
import registrationFields from "./pc-images/registration-fields.jpg";
import registrationResult from "./pc-images/registration-result.jpg";
import registrationScreen from "./pc-images/registration-screen.jpg";
import registrationResultScreen from "./pc-images/registration-result-screen.jpg";
import classConfirm from "./pc-images/first-class-confirm.jpg";
import enrollAction from "./pc-images/first-enroll-action.jpg";
import enrollResult from "./pc-images/first-enroll-result.jpg";
import sessionConfirm from "./pc-images/first-session-confirm.jpg";
import sessionResult from "./pc-images/first-session-result.jpg";
import attendanceResult from "./pc-images/first-attendance-result.jpg";
import attendanceRow from "./pc-images/first-attendance-row.jpg";
import sessionRow from "./pc-images/first-session-row.jpg";
import homeworkSettings from "./pc-images/homework-settings.jpg";

function screenshot(topic: string, frame: number, alt: string, detail?: string) {
  const shot = findGuideMedia("admin", topic)?.screens[frame - 1];
  if (!shot) throw new Error(`Missing handbook illustration: ${topic}/${frame}`);
  return { image: detail ?? shot.src, fullImage: shot.src, alt };
}

export const teacherPcHandbook = [
  {
    section: { title: "첫 출결까지 · 5단계", shortcut: "첫 출결까지 5단계" },
    title: "학생 한 명 등록하기", start: "학생 → 학생 추가 → 1명만 등록", menuPath: "/workspace/students",
    image: registrationFields, fullImage: registrationScreen,
    alt: "이름과 학부모 전화번호를 입력하세요. 학생 전화번호는 아래의 선택 입력란에 적습니다.",
    resultImage: { image: registrationResult, fullImage: registrationResultScreen, alt: "등록 뒤 목록 오른쪽 위에 뜨는 알림입니다. 로그인 ID를 확인하세요." },
    steps: ["왼쪽 ‘학생’에서 기존 명단을 먼저 검색하세요. 이 안내에서는 예시학생을 중등 수학 기초반의 첫 출석부에 올립니다. 동명이인이 있으면 학부모 전화번호를 대조하세요.",
      "목록 오른쪽 위 ‘학생 추가’ → ‘1명만 등록’을 누르세요. 이름과 학부모 전화번호를 입력하세요. 학생 전화번호는 선택 사항입니다.",
      "‘등록’을 누르세요. ‘학생 등록 최종 확인’에서 학생과 학부모의 초기 비밀번호 방식을 각각 확인한 뒤 ‘확인하고 등록’을 누르세요."],
    done: "목록 오른쪽 위 ‘학생 계정 등록·ID 확인 완료’ 알림에서 로그인 ID를 확인하세요. 목록을 다시 열어 학생 이름을 찾으세요.",
    recovery: "완료 알림이 사라졌다면 학생 목록에서 이름을 검색하세요. 중복 안내가 뜨면 기존 학생의 연락처를 확인하세요.",
  },
  {
    title: "첫 강의 만들기", start: "강의 → 강의 추가", menuPath: "/workspace/lectures",
    image: classConfirm, alt: "중등 수학 기초반의 시작일과 시간을 읽고 ① 확인하고 만들기를 누릅니다.",
    steps: ["강의 목록에서 배정받은 반을 먼저 찾으세요. 이미 있는 반이면 그 강의를 열고 다음 쪽으로 이동하세요.",
      "새 반이라면 ‘강의 추가’에서 이름·담당 강사·과목·시작일·시간을 입력하고 ‘등록’을 누르세요. 예시는 중등 수학 기초반, 12월 9일 17:00~18:00입니다.",
      "최종 확인창의 반 이름과 일정을 대조하고 ① ‘확인하고 만들기’를 누르세요."],
    done: "강의 목록에서 ‘중등 수학 기초반’을 열 수 있습니다. 다음은 이 반에 학생을 넣는 단계입니다.",
    recovery: "등록 응답이 늦으면 강의 목록에서 같은 이름이 생겼는지 먼저 확인하세요.",
  },
  {
    title: "학생을 강의에 추가하기", start: "강의 → 중등 수학 기초반 → 출결 → 수강생 등록", menuPath: "/workspace/lectures",
    image: enrollAction, alt: "강의의 수강생 등록 창에서 예시학생을 선택하고 ① 1명 강의에 추가를 누릅니다.",
    resultImage: { image: enrollResult, fullImage: enrollResult, alt: "② 강의 수강생 명단에 예시학생과 학부모 연락처가 보입니다.", linkLabel: "반 명단에 들어간 학생 보기" },
    steps: ["‘중등 수학 기초반’을 열어 강의 화면의 ‘수강생 등록’을 누르세요. 이 단계에서는 이 반을 듣는 학생을 정합니다.",
      "예시학생을 검색해 학부모 전화번호가 맞는지 확인하고 선택하세요. ① ‘1명 강의에 추가’를 누르세요. 계정 안내 발송을 직접 선택했다면 버튼에 ‘1명 등록 및 안내 요청’이 표시됩니다.",
      "강의 화면으로 돌아가 수강생 명단에서 ② 예시학생을 찾으세요. 다음 쪽에서 실제 수업 날짜에도 배정합니다."],
    done: "반 명단에 예시학생이 보이면 강의 수강 등록이 끝났습니다.",
    recovery: "이미 수강 중인 학생이면 날짜 배정으로 넘어가세요. ‘등록 결과 다시 확인’이 나오면 그 버튼으로 명단을 다시 조회하세요.",
  },
  {
    title: "첫 차시와 출석부 준비하기", start: "강의 → 중등 수학 기초반 → 12월 9일 첫 수업 → 출결", menuPath: "/workspace/lectures",
    image: sessionConfirm, alt: "오늘 출석부에 배정할 학생을 확인하고 ① 1명 등록을 누릅니다.",
    resultImage: { image: sessionRow, fullImage: sessionResult, alt: "② 예시학생이 오늘 차시의 출석부에 나타납니다. 출결은 아직 미입력입니다.", linkLabel: "오늘 출석부에 들어간 학생 보기" },
    steps: ["차시는 수업 한 번을 뜻합니다. 12월 9일 ‘첫 수업’을 여세요. 같은 날짜에 차시가 없다면 ‘수업 추가’에서 정규 차시를 고르고 날짜·시간을 확인해 추가하세요.",
      "그 차시의 ‘출결’에서 ‘수강생 등록’을 누르세요. 앞쪽에서 반에 넣은 예시학생을 고르고 ‘1명 검토 후 등록’을 누르세요.",
      "‘차시 수강생으로 등록할까요?’에서 ① ‘1명 등록’을 누르세요. 출석부에서 ② 예시학생 옆의 미입력 상태를 확인하세요."],
    done: "반 명단과 12월 9일 출석부 양쪽에서 예시학생을 찾을 수 있습니다. 출결은 학생이 도착하면 기록하세요.",
    recovery: "반에는 있는데 출석부에 없으면 날짜와 차시 이름부터 확인하세요. 해당 차시의 ‘수강생 등록’을 열어 배정 여부를 확인하세요.",
  },
  {
    title: "수업 중 출결 기록하기", start: "강의 → 중등 수학 기초반 → 12월 9일 첫 수업 → 출결", menuPath: "/workspace/lectures",
    image: attendanceRow, fullImage: attendanceResult, alt: "출석부를 다시 열었을 때 예시학생 옆에 선택한 ① 현장 상태가 남아 있는 모습입니다.",
    steps: ["출석부 위에서 강의와 수업 날짜를 확인하세요. 예시학생의 상태는 처음에 ‘미입력’입니다.",
      "예시학생이 교실에 도착하면 이름과 같은 줄에서 ① ‘현장’을 누르세요. 아직 확인하지 못한 학생은 미입력으로 두세요.",
      "같은 차시를 다시 열어 예시학생 옆에 ‘현장’이 선택되어 있는지 확인하세요."],
    done: "첫 출결까지 마쳤습니다. 수업 준비는 여기까지입니다. 과제·시험·알림톡 안내는 해당 업무가 있는 날에 열어 보세요.",
    recovery: "다른 학생을 눌렀다면 그 학생의 실제 상태로 고치고, 예시학생 행을 다시 확인하세요.",
  },
  {
    section: { title: "수업에 필요할 때 · 과제·시험·알림톡" },
    title: "과제를 내고 제출물 확인하기", start: "강의 → 해당 차시 → 과제", menuPath: "/workspace/lectures",
    ...screenshot("homework", 2, "과제 제목 아래에서 채점 방식과 제출 기한을 정한 뒤 ‘1개 과제 만들기’를 누르세요.", homeworkSettings),
    steps: ["과제에서 ‘과제 추가’를 누르고 학생이 알아볼 제목을 입력하세요. 만점, 통과 기준과 제출 기한을 확인하세요.",
      "만들기 버튼을 누른 뒤 해당 차시의 과제와 대상 학생을 확인하세요.",
      "‘과제 제출 확인’ → ‘제출 현황 보기’에서 학생을 찾으세요. 파일을 모두 열어 보고 ‘직접 확인 완료’ → ‘확인 완료’를 누르면 학생이 파일을 바꿀 수 없습니다."],
    done: "같은 과제를 다시 열어 제출 파일과 ‘확인 완료’ 표시를 확인하세요. 점수는 차시 성적에서 따로 입력합니다.",
    recovery: "파일이 안 보이면 과제 이름과 대상 학생을 대조하세요. 학생에게는 학생앱 가이드의 ‘낸 파일과 검사 결과 확인하기’를 보여 주세요.",
  },
  {
    title: "시험을 만들고 답안 준비하기", start: "강의 → 해당 차시 → 성적 → 시험 추가", menuPath: "/workspace/lectures",
    ...screenshot("create-exam", 4, "문항별 정답과 배점을 입력한 뒤 합계가 시험지 총점과 맞는지 확인하세요."),
    steps: ["‘시험 추가’에서 시험 이름과 채점 방식을 정하고 시험을 만드세요.",
      "실제 시험에 맞춰 문항 수와 유형을 저장한 뒤 각 문항의 정답과 배점을 입력하세요.",
      "배점 합계를 원본 시험지와 비교하고 응시 대상 학생을 확인하세요. OMR을 쓰는 수업이면 답안지도 준비하세요."],
    done: "해당 차시에 시험이 표시되고 문항 수와 총점이 실제 시험지와 일치합니다.",
    recovery: "총점이 다르면 문항별 배점과 비어 있는 정답을 먼저 확인하세요.",
  },
  {
    title: "학생 답안을 채점하고 점수 확인하기", start: "강의 → 해당 차시 → 시험 → 채점·결과 → 채점·학생별 결과", menuPath: "/workspace/lectures",
    ...screenshot("grade-exam", 4, "선택한 학생의 점수와 저장 상태를 함께 확인하세요."),
    steps: ["해당 시험의 ‘채점·결과’에서 ‘채점·학생별 결과’를 여세요. 학생 이름과 원본 답안을 맞춰 보세요.",
      "정오 방식은 학생 한 줄의 모든 문항에 O 또는 X를 입력하고 ‘저장됨’을 확인하세요. 점수 방식은 문항별 배점 안에서 점수를 입력하고 확정하세요.",
      "같은 시험을 다시 열어 문항별 결과를 확인하고 차시 성적에서 총점을 대조하세요."],
    done: "다시 연 채점 화면에 해당 학생의 점수가 남아 있습니다.",
    recovery: "예상한 점수와 다르면 학생 이름, 정답, 배점과 서술형 입력을 대조한 뒤 결과를 안내하세요.",
  },
  {
    title: "알림톡 발송 결과 확인하기", start: "메시지 → 발송 내역", menuPath: "/workspace/message/log",
    ...screenshot("send-message", 5, "‘이번 발송 결과’의 접수·처리 현황을 보세요. ‘결과 새로 확인’을 누르면 최신 상태를 확인할 수 있습니다."),
    steps: ["새 안내를 보낼 때는 ‘알림톡 보내기’를 열고 학생 또는 학부모를 고르세요. 연락처와 승인된 알림톡 문구를 확인하세요.",
      "최종 확인창에서 대상 인원을 확인한 뒤 한 번만 발송하세요.",
      "발송 내역에서 같은 대상과 시각을 찾아 결과를 확인하세요. 대기 중이면 최종 상태가 나올 때까지 기다리세요."],
    done: "‘접수 완료’는 발송 요청이 접수된 상태입니다. 수신 결과는 화면에 표시된 별도 상태로 확인하세요.",
    recovery: "‘결과 확인 필요’라면 중복 발송을 피하도록 먼저 결과를 새로 확인하세요. ‘발송 실패’라면 대상과 실패 사유를 확인하세요.",
  },
];
