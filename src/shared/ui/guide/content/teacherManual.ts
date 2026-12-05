import type { HandbookChapter, HandbookPage } from "../handbookData";
import type { GuideArticle } from "../types";
import { findGuideMedia } from "../guideMediaData";
import { studentQuickGuide } from "@/app_student/domains/guide/data/studentQuickGuide";
import { ADMIN_WORKFLOWS } from "./adminWorkflows";
import { TEACHER_WORKFLOWS } from "./teacherWorkflows";
import { teacherPcHandbook } from "./teacherPcHandbook";
import { frameNotes, featureNotes } from "./manualScreenNotes";
import { manualCases } from "./manualCases";
import featureBooks from "./feature-guide-books.json";
import procedures from "./teacherProcedures.json";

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

const focusedFrames = import.meta.glob<string>("./manual-focus/*.jpg", { eager: true, query: "?url", import: "default" });

function framePages(scope: string, topic: string, start: string): HandbookPage[] {
  const media = findGuideMedia(scope, topic);
  if (!media) return [];
  const cues = frameNotes[scope + "/" + topic];
  if (cues?.length !== media.screens.length) throw new Error("Recording and handbook frames differ: " + topic);
  return media.screens.map((shot, index) => ({
    title: shot.title, start: start + " · " + media.title + " (" + (index + 1) + "/" + media.screens.length + ")",
    image: focusedFrames[`./manual-focus/${scope}-${topic}-${index + 1}.jpg`] ?? shot.src,
    fullImage: shot.src, alt: shot.description, video: media.video, steps: [cues[index]],
  }));
}

const detailGroups: Record<string, number[]> = {
  "send-message": [5, 6, 7, 8, 9], "upload-video": [11, 12, 13, 14, 15],
  "bulk-students": [17, 18, 19, 20, 21, 22], "grade-exam": [24, 25, 26, 27],
};

function topicPages(article: GuideArticle): HandbookPage[] {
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
  return [
    { ...guidePage(article), video: media?.video },
    ...framePages("admin", article.id, "선생님 PC"), ...details, ...tasks,
    ...manualCases.filter(item => item.topic === article.id),
  ];
}

const groups = [
  { id: "students", title: "학생 등록과 계정", topics: ["getting-started", "register-student", "bulk-students"] },
  { id: "classes", title: "강의·수강생·출결", topics: ["create-lecture", "attendance"] },
  { id: "homework", title: "과제와 제출물", topics: ["homework"] },
  { id: "exams", title: "시험·채점·성적표", topics: ["create-exam", "grade-exam", "check-grades"] },
  { id: "clinic", title: "클리닉과 보충", topics: ["clinic"] },
  { id: "video", title: "수업 영상", topics: ["upload-video"] },
  { id: "communication", title: "알림톡·공지·상담", topics: ["send-message", "community"] },
  { id: "resources", title: "자료 저장소와 수업 도구", topics: ["storage", "tools"] },
  { id: "operations", title: "수납·직원·설정", topics: ["fees", "staff", "settings"] },
];

const firstTopics = ["register-student", "", "", "create-lecture", "attendance", "homework", "create-exam", "grade-exam", "send-message"];
export const teacherChapters: HandbookChapter[] = [
  { id: "first", title: "첫 수업 준비", pages: teacherPcHandbook.map((page, i) => ({
    ...page, video: findGuideMedia("admin", firstTopics[i])?.video,
  })) },
  ...groups.map(group => ({
    id: group.id, title: group.title, pages: group.topics.flatMap(id => {
      const article = ADMIN_WORKFLOWS.find(item => item.id === id);
      if (!article) throw new Error("Missing teacher handbook topic: " + id);
      const pages = topicPages(article);
      if (id === "clinic") pages.push(...framePages("student", "check-clinic", "학생앱에서 확인할 예약 과정"));
      return pages;
    }),
  })),
  { id: "mobile", title: "선생님 모바일", pages: TEACHER_WORKFLOWS.flatMap(article => [
    { ...guidePage(article), video: findGuideMedia("teacher", article.id)?.video },
    ...framePages("teacher", article.id, "선생님 모바일"),
  ]) },
  { id: "student-view", title: "학생·학부모 화면 안내", pages: [
    ...studentQuickGuide.map(page => ({ ...page, start: "학생앱 · " + page.start })),
    ...framePages("student", "submit-assignment", "학생앱"),
  ] },
];
