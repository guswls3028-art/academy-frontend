import { teacherSessionTabs, type TeacherSessionTab } from "../../product/sessions/teacherSessionTab";
import type { GuideBookScope } from "./GuideBookPresets";

// The destination in a guide is often the starting point of several different tasks.
// Match the active area instead. Never interpret a route parameter as an article id.
const admin = {
  dashboard: ["getting-started"], students: ["register-student", "bulk-students"],
  lectures: ["create-lecture"], exams: ["create-exam", "grade-exam"],
  results: ["check-grades"], videos: ["upload-video"], message: ["send-message"],
  clinic: ["clinic"], community: ["community"], storage: ["storage"],
  tools: ["tools"], fees: ["fees"], staff: ["staff"], settings: ["settings"],
};
const session = {
  attendance: ["attendance"], scores: ["check-grades", "grade-exam", "homework"],
  exams: ["create-exam", "grade-exam"], assignments: ["homework"],
  notice: ["community"], videos: ["upload-video"], clinic: ["clinic"],
};
const mobile = {
  "": ["today"], students: ["students"], attendance: ["attendance"], scores: ["scores"],
  submissions: ["submissions"], homeworks: ["submissions"], clinic: ["clinic"],
  comms: ["comms"], "message-log": ["messages"], "desktop-only": ["full-workspace"],
  tools: ["tools"], profile: ["profile"], "my-records": ["profile"], settings: ["profile"],
};
const classTabs: Record<TeacherSessionTab, string[]> = {
  students: ["today"], attendance: ["attendance"], scores: ["scores"],
  exams: ["submissions"], homeworks: ["submissions"], videos: ["today"], clinic: ["clinic"],
};
const student = {
  dashboard: ["daily-routine"], sessions: ["class-schedule"], attendance: ["class-schedule"],
  video: ["watch-video"], exams: ["take-exam"], grades: ["check-grades"],
  "weekly-reports": ["check-grades"], clinic: ["check-clinic"], idcard: ["passcard"],
  community: ["community"], qna: ["community"], notices: ["community"],
  surveys: ["surveys"], inventory: ["inventory"], notifications: ["inventory"],
  fees: ["fees"], profile: ["profile"], settings: ["profile"],
};
const submit = {
  "": ["submit-assignment", "submit-score", "wrong-notes", "surveys"],
  assignment: ["submit-assignment"], score: ["submit-score"],
  "school-report": ["submit-score"], "wrong-notes": ["wrong-notes"],
};

function lookup(table: Record<string, string[]>, key: string): string[] {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : [];
}

export function screenTopics(scope: GuideBookScope, pathname: string, search = "", sectionMode = false): string[] {
  const [, root, area = "", child = "", detail, action, leaf] = pathname.split("/");
  const query = new URLSearchParams(search);
  if (scope === "student") {
    if (root !== "student") return [];
    if (area === "submit") return lookup(submit, child);
    if (area === "exams" && detail === "result") return ["check-grades"];
    if (area === "attendance" && child === "scan") return [];
    return lookup(student, area);
  }
  if (root !== "workspace") return [];
  if (scope === "teacher") {
    if (area !== "mobile") return [];
    const tab = query.get("tab");
    if (child === "results") {
      if (tab === "school-report") return ["school-report"];
      return tab === "stats" || tab === "analytics" ? [] : ["scores"];
    }
    if (child === "classes") {
      if (action === "attendance-matrix") return ["attendance"];
      if (action === "sessions" && leaf) return classTabs[teacherSessionTabs(tab, sectionMode).active];
      return ["today", "attendance", "scores"];
    }
    return lookup(mobile, child);
  }
  if (area === "students") {
    if (child === "surveys") return [detail === "collection" ? "school-report" : "surveys"];
    if (query.get("compose") === "alimtalk") return ["send-message"];
  }
  if (area === "lectures") {
    if (detail === "sessions" && action && leaf) return lookup(session, leaf);
    if (detail === "community") return ["community"];
  }
  if (area === "results" && child === "submissions") return ["grade-exam"];
  if (area === "settings" && child === "messaging") return ["send-message"];
  return lookup(admin, area);
}
