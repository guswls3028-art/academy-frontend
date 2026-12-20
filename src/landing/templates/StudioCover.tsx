import type { CSSProperties } from "react";
import type { LandingConfig, LandingSection, InstructorProfileItem } from "../types";
import { bannerImages, safeLandingLink } from "./studio";
import { scrollToLandingSection } from "../utils/scrollToSection";
import { resolveHeroPrimaryCta } from "./shared";
import HeroImageSlider from "../components/HeroImageSlider";
import styles from "./StudioCover.module.css";

export default function StudioCover({ config, section }: { config: LandingConfig; section: LandingSection }) {
  const classroom = config.studio?.layout === "classroom";
  const photos = bannerImages(config);
  const person = config.sections.find(s => s.enabled && s.type === "instructor_profile")?.items?.[0] as InstructorProfileItem | undefined;
  const images = !classroom && !photos.length && person?.photo_url ? [person.photo_url] : photos;
  const button = resolveHeroPrimaryCta(config, section);
  const href = safeLandingLink(button.link);
  const title = config.tagline || section.title || config.brand_name;
  const subtitle = config.subtitle || section.description;
  return (
    <section data-stype="hero" data-layout={config.studio?.layout} className={styles.cover}
      style={{ "--ink": config.primary_color || "#2563EB" } as CSSProperties}>
      <div className={styles.wrap}>
        <div className={styles.copy}>
          {title !== config.brand_name && <strong>{config.brand_name}</strong>}
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
          {href && <a href={href} onClick={event => {
            if (href === "/landing#contact" && scrollToLandingSection("contact")) event.preventDefault();
          }}>{button.label}<span aria-hidden>↗</span></a>}
        </div>
        <div className={styles.visual} data-empty-photo={!images.length || undefined}>
          {images.length > 0 ? (
            <HeroImageSlider key={images.join("|")} images={images} aspectRatio={classroom ? "16/9" : "4/5"}
              borderRadius={0} shadow="none" altPrefix={config.brand_name} />
          ) : (
            <svg className={styles.art} viewBox="0 0 480 380" fill="none" aria-hidden="true">
              <path d="M40 300H460M40 230H460M40 160H460M40 90H460M100 30V350M170 30V350M240 30V350M310 30V350M380 30V350" stroke="currentColor" opacity=".16" />
              <circle cx="240" cy="195" r="147" stroke="currentColor" strokeWidth="2" />
              <ellipse cx="240" cy="195" rx="225" ry="74" transform="rotate(-32 240 195)" stroke="currentColor" strokeWidth="3" />
              <path d="m97 260 139-163 145 159-141 48z" fill="currentColor" opacity=".14"/>
              <path d="M97 260 236 97l145 159-141 48-143-44ZM236 97l4 207" stroke="currentColor" strokeWidth="3"/>
              <circle cx="236" cy="97" r="13" fill="currentColor"/><circle cx="381" cy="256" r="8" fill="currentColor"/>
            </svg>
          )}
          {!classroom && person?.name && <div className={styles.signature}>{person.name}<span>{person.title}</span></div>}
        </div>
      </div>
    </section>
  );
}
