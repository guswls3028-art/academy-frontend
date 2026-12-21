export type WorkbookFormat = "pdf" | "hwpx";
export type DocumentOptions = {
  title: string;
  accent: string;
  writing_space_mm: number;
  layout?: "journal" | "compact";
  prompt?: string;
  template_id?: number;
};
export const journalDefaults: DocumentOptions = {
  title: "오답노트",
  accent: "#1D3957",
  layout: "journal",
  prompt: "틀린 이유와 다시 푼 과정을 적어 보세요.",
  writing_space_mm: 32,
};
export type PrintBox = [number, number, number, number];
export type PrintBoxes = Record<string, PrintBox>;
export type WorkbookForm = {
  id: number;
  name: string;
  kind: WorkbookFormat | "design";
  settings: Partial<DocumentOptions> & { boxes?: PrintBoxes; fields?: string[] };
};
export const marks = ["문제", "학생명", "문항번호", "차시", "시험명", "정답", "해설", "학원명", "제목", "순번", "총문항", "풀이안내"];
