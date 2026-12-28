import { extractYouTubeVideoId } from "@/shared/media/video/youtube";
import { directVideoSource } from "@/shared/api/axios";

export function youtubeLink(text: string) {
  const raw = text.trim();
  if (!/^(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtu\.be|youtube(?:-nocookie)?\.com)\//i.test(raw)) return null;
  const id = extractYouTubeVideoId(raw);
  return id ? "https://youtu.be/" + id : null;
}

export function privateInput(text: string) {
  const file = /(?:[a-z]:[\\/]|\\|(?:^|\s)(?:~?\/|\.\.?\/)|[a-z]+:\/\/|(?:^|\s)(?:www\.|[\w-]+\.[a-z]{2,}\b)|\.(?:mov|mp4|mkv|avi|m4v|webm|wmv|mts|jpg|png|heic|pdf)\b)/i.test(text);
  const withoutDates = text.replace(/(?<![\d.-])20\d\d-\d\d-\d\d(?![\d.-])/g, day => {
    const date = Date.parse(day);
    return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === day ? " " : day;
  });
  const contact = /@|\d(?:[.\s()+-]*\d){7,}|(?:비밀\s*번호|연락처|패스워드|암호|password|bearer)\s*[:= ]/i.test(withoutDates);
  const tokens = text.split(/\s+/);
  const links = [...new Set(tokens.map(youtubeLink).filter((link): link is string => !!link))];
  const direct = [...new Set(tokens.filter(token => !youtubeLink(token) && directVideoSource(token)))];
  return { file: file || links.length > 0, links, contact, direct };
}
