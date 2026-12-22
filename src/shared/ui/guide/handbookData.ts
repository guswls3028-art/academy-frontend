import { studentQuickGuide } from "@/app_student/domains/guide/data/studentQuickGuide";
import type { GuideMediaSource } from "./guideMediaData";
import { teacherChapters } from "./content/teacherManual";

export type HandbookPage = {
  title: string;
  start: string;
  menuPath?: string;
  section?: { title: string; shortcut?: string };
  /** Reading groups are independent of printed chapter breaks and page numbers. */
  group?: string;
  related?: string[];
  videoLabel?: string;
  resultImage?: { image: string; fullImage: string; alt: string; linkLabel?: string };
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

export function handbookSections(chapter: HandbookChapter) {
  const groups: { title?: string; start: number; pages: HandbookPage[] }[] = [];
  for (const [index, page] of chapter.pages.entries()) {
    const title = page.section?.title ?? page.group;
    if (!groups.length || page.section || (title && title !== groups[groups.length - 1].title)) {
      groups.push({ title, start: index, pages: [] });
    }
    groups[groups.length - 1].pages.push(page);
  }
  return groups;
}

export const teacherShortcuts = teacherChapters.flatMap(chapter =>
  chapter.pages.flatMap((page, index) => page.section?.shortcut
    ? [{ chapterId: chapter.id, index, label: page.section.shortcut }] : []));
