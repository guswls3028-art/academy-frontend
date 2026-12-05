import { studentQuickGuide } from "@/app_student/domains/guide/data/studentQuickGuide";
import type { GuideMediaSource } from "./guideMediaData";
import { teacherChapters } from "./content/teacherManual";

export type HandbookPage = {
  title: string;
  start: string;
  menuPath?: string;
  resultImage?: { image: string; fullImage: string; alt: string };
  steps: string[];
  done?: string;
  recovery?: string;
  video?: GuideMediaSource["video"];
} & ({ image: string; fullImage?: string; alt: string } | { example: { title: string; rows: string[][] } });

export type HandbookChapter = { id: string; title: string; pages: HandbookPage[] };

export const handbooks = {
  teacher: { title: "선생님용 가이드", chapters: teacherChapters },
  student: { title: "학생앱 가이드", chapters: [{ id: "student", title: "학생앱 가이드", pages: studentQuickGuide }] as HandbookChapter[] },
};
