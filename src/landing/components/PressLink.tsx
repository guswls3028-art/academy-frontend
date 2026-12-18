import { ExternalLink } from "lucide-react";
import { ICON_FOR_BUTTON } from "@/shared/ui/ds/iconSize";
import styles from "../pages/PublicResources.module.css";

import { articleSource } from "../utils/articleSource";

export default function PressLink({ value }: { value?: string | null }) {
  const url = articleSource(value);
  if (!url) return <p role="alert" className={styles.error}>기사 원문 주소를 확인해주세요.</p>;
  return <a className={styles.pressLink} href={url.href} target="_blank" rel="noopener noreferrer">
    <span>기사 원문 보기 <ExternalLink aria-hidden="true" size={ICON_FOR_BUTTON.sm} /></span>
    <small>{url.hostname} · 새 탭</small>
  </a>;
}
