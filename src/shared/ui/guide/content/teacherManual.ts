import type { HandbookChapter, HandbookPage } from "../handbookData";
import type { GuideArticle } from "../types";
import { findGuideMedia } from "../guideMediaData";
import { studentQuickGuide } from "@/app_student/domains/guide/data/studentQuickGuide";
import { ADMIN_WORKFLOWS } from "./adminWorkflows";
import { TEACHER_WORKFLOWS } from "./teacherWorkflows";
import { applyTeacherGuideReviewCases } from "./teacherGuideReviewCases";
import { teacherPcHandbook } from "./teacherPcHandbook";
import { frameNotes, featureNotes } from "./manualScreenNotes";
import { frameFocus } from "./frameFocus";
import { manualCases } from "./manualCases";
import featureBooks from "./feature-guide-books.json";
import procedures from "./teacherProcedures.json";
import parentSelect from "./manual-images/parent-select.jpg";
import parentReport from "./manual-images/parent-report.jpg";

function guidePage(article: GuideArticle): HandbookPage {
  return {
    title: article.title, start: article.summary, menuPath: article.path,
    example: { title: "시작 전 확인", rows: [
      ["사용 대상", article.audience], ...article.prerequisites.map((text, i) => [i === 0 ? "준비" : "함께 확인", text]),
    ] },
    steps: article.steps.map(step => step.title + " · " + step.description),
    done: article.completion.join(" "),
    recovery: article.troubleshooting.map(item => item.title + " — " + item.description).join("\n"),
  };
}

function framePages(scope: string, topic: string, start: string): HandbookPage[] {
  const media = findGuideMedia(scope, topic);
  if (!media) return [];
  const cues = frameNotes[scope + "/" + topic];
  if (cues?.length !== media.screens.length) throw new Error("Recording and handbook frames differ: " + topic);
  return media.screens.map((shot, index) => ({
    title: shot.title, start: start + " · " + media.title + " (" + (index + 1) + "/" + media.screens.length + ")",
    image: frameFocus(scope, topic, index) ?? shot.src,
    fullImage: shot.src, alt: shot.description, video: media.video, videoLabel: scope === "admin" && topic === "attendance" ? "첫 출결 전체 과정" : undefined, steps: [cues[index]],
  }));
}

const detailGroups: Record<string, number[]> = {
  "send-message": [5, 6, 7, 8, 9], "upload-video": [11, 12, 13, 14, 15],
  "bulk-students": [17, 18, 19, 20, 21, 22], "grade-exam": [24, 25, 26, 27],
};

function topicPages(article: GuideArticle, group: string): HandbookPage[] {
  const media = findGuideMedia("admin", article.id);
  const details = (detailGroups[article.id] ?? []).map(number => {
    const page = featureBooks.detail.pages[number - 1];
    const title = page.title.replace(/^.*?\d{2} - /, "");
    return { title, start: article.title + " · 확대 화면", image: page.fallbackSrc,
      fullImage: page.fallbackLargeSrc, alt: title, steps: [featureNotes[number]] };
  });
  const tasks = procedures.workflows.filter(item => item.topic === article.id).map(item => ({
    title: item.title, start: item.start, menuPath: item.menuPath,
    example: { title: "시작 전 확인", rows: [["사용 대상", item.audience], ...item.prerequisites.map(text => ["준비", text])] },
    steps: item.steps, done: item.done, recovery: item.recovery,
  }));
  const practice = [
    ...tasks,
    ...manualCases.filter(item => item.topic === article.id),
  ];
  const practiceGroup: Record<string, string> = {
    homework: "제출물 검토", clinic: "예약 변경과 후속 처리", "upload-video": "시청 시간 조정",
  };
  return [
    { ...guidePage(article), group, video: media?.video },
    ...framePages("admin", article.id, "선생님 PC"),
    ...details, ...practice.map(page => ({ ...page, group: practiceGroup[article.id] })),
  ];
}

const groups: { id: string; title: string; topics: Record<string, string> }[] = [
  { id: "students", title: "학생 등록과 계정", topics: { "getting-started": "첫 로그인", "register-student": "개별 등록", "bulk-students": "엑셀과 명부 관리", surveys: "설문과 응답" } },
  { id: "classes", title: "강의·수강생·출결", topics: { "create-lecture": "강의와 수강생", attendance: "출결과 마감" } },
  { id: "homework", title: "과제와 제출물", topics: { homework: "과제 배정과 평가" } },
  { id: "exams", title: "시험·채점·성적표", topics: { "create-exam": "시험 준비", "grade-exam": "답안 채점", "check-grades": "성적표와 출력" } },
  { id: "clinic", title: "클리닉과 보충", topics: { clinic: "일정과 배정" } },
  { id: "video", title: "수업 영상", topics: { "upload-video": "영상 등록과 재생" } },
  { id: "communication", title: "알림톡·공지·상담", topics: { "send-message": "알림톡 발송", community: "공지와 상담" } },
  { id: "resources", title: "자료 저장소와 수업 도구", topics: { storage: "자료와 매치업", tools: "수업 도구" } },
  { id: "operations", title: "수납·직원·설정", topics: { fees: "수납", staff: "직원 관리", settings: "학원 설정" } },
];

const firstTopics = ["register-student", "", "", "", "attendance", "homework", "create-exam", "grade-exam", "send-message"];
const chapters: HandbookChapter[] = [
  { id: "first", title: "첫 수업 준비", pages: teacherPcHandbook.map((page, i) => ({
    ...page, video: findGuideMedia("admin", firstTopics[i])?.video,
    videoLabel: firstTopics[i] === "attendance" ? "첫 출결 전체 과정" : undefined,
  })) },
  ...groups.map(group => ({
    id: group.id, title: group.title, pages: Object.entries(group.topics).flatMap(([id, title]) => {
      const article = ADMIN_WORKFLOWS.find(item => item.id === id);
      if (!article) throw new Error("Missing teacher handbook topic: " + id);
      const pages = topicPages(article, title);
      if (id === "clinic") pages.push(...framePages("student", "check-clinic", "학생앱에서 확인할 예약 과정")
        .map(page => ({ ...page, group: "학생앱 예약" })));
      return pages;
    }),
  })),
  { id: "mobile", title: "선생님 모바일", pages: TEACHER_WORKFLOWS.flatMap(article => [
    { ...guidePage(article), group: article.id === "profile" ? "내 정보와 설정" : article.category, video: findGuideMedia("teacher", article.id)?.video },
    ...framePages("teacher", article.id, "선생님 모바일"),
  ]) },
  { id: "student-view", title: "학생·학부모 화면 안내", pages: [
    ...studentQuickGuide.map((page, i) => ({ ...page, group: "학생에게 안내할 업무",
      section: i === 0 ? { title: "학생에게 안내할 업무" } : undefined, start: "학생앱 · " + page.start })),
    ...framePages("student", "submit-assignment", "학생앱").map(page => ({ ...page, group: "과제 제출 과정" })),
    {
      section: { title: "학부모에게 보여 줄 두 쪽", shortcut: "학부모에게 보여 줄 두 쪽" },
      title: "학부모에게 자녀 선택 안내하기", start: "학부모 계정 → 학생앱 → 자녀 선택",
      image: parentSelect, alt: "두 자녀가 연결된 예시에서 확인할 자녀의 이름을 고르는 화면",
      steps: [
        "학부모 계정으로 로그인하세요. 자녀가 두 명 이상이고 아직 선택한 자녀가 없으면 ‘확인할 자녀를 선택해 주세요’가 표시됩니다. 확인할 자녀의 이름을 누르세요.",
        "이미 앱을 보고 있다면 화면 상단 ‘자녀’에서 다른 이름을 누르세요. 홈에서 성적이나 과제를 열어 방금 선택한 자녀의 기록을 확인하세요.",
        "연결된 자녀가 한 명이면 그 자녀의 화면이 바로 열립니다.",
      ],
      done: "형제·자매가 함께 다닌다면 상단에서 선택한 이름을 학부모와 먼저 맞춘 뒤 성적이나 과제를 설명하세요.",
      recovery: "‘연결된 자녀가 없습니다’가 나오거나 필요한 이름이 목록에 없으면, 로그인한 학부모 계정과 누락된 자녀 이름을 학원에 알려 연결을 확인하세요.",
    },
    {
      title: "학부모가 알림톡에서 주간 리포트 읽기", start: "학부모가 받은 알림톡 → 리포트 링크 → 주간 학습 리포트",
      image: parentReport, alt: "김바다 학생의 중등 수학 3차시 예시 리포트에서 이름, 공개일과 학습 내용을 확인하는 화면",
      steps: [
        "알림톡의 리포트 링크를 열고 해당 자녀가 연결된 학부모 계정으로 로그인하세요.",
        "자녀 선택 안내가 보이면 알림을 받은 자녀 이름을 누르세요. 리포트의 학생 이름·강의명·차시가 알림 내용과 맞는지 확인하세요.",
        "공개일 아래에서 선생님이 작성한 내용을 읽으세요. 이어서 점수를 확인하려면 ‘성적 보드 열기’를 누르세요.",
      ],
      done: "예시에서는 ‘김바다 · 중등 수학’ 아래에 3차시 학습 내용과 다음 수업 전에 풀어 볼 문제가 보입니다.",
      recovery: "학생 계정으로 열었다면 학부모 계정으로 접속해 알림 링크를 다시 여세요. 조회 오류가 뜨면 ‘다시 조회’를 누르세요.",
    },
  ] },
];

export const teacherChapters = chapters.map(chapter => ({
  ...chapter, pages: chapter.pages.map(page => applyTeacherGuideReviewCases(chapter.id, page)),
}));
