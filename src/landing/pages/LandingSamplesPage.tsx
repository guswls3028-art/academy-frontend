import PublicBrandLink from "@/shared/ui/PublicBrandLink";
// PATH: src/app_admin/domains/landing/pages/LandingSamplesPage.tsx
// 1번 tenant 프로모 내 랜딩 샘플 갤러리.
// PromoLayout 바깥에서 렌더링되므로 자체 헤더/네비 제공.

import { useState, useEffect, type FormEvent, type MouseEvent } from "react";
import { Link } from "react-router";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { cx } from "@/shared/utils/cx";
import { studioMenu } from "../templates/studio";
import { getTemplateComponent } from "../templates";
import type { LandingConfig, TemplateKey } from "../types";
import styles from "./LandingSamplesPage.module.css";
import instructor from "./samples/instructor.svg";
import classroom from "./samples/classroom.svg";

const SAMPLE_CONFIGS: Record<TemplateKey, { meta: { name: string; mood: string; description: string }; config: LandingConfig }> = {
  minimal_tutor: {
    meta: { name: "강사 소개형", mood: "밝음 · 정돈 · 안내", description: "세로 사진과 한 줄 소개를 나란히 놓고 강사의 수업 방식을 소개합니다." },
    config: {
      studio: { layout: "portrait", menu: studioMenu(undefined) },
      brand_name: "수학의 정석",
      tagline: "체계적인 수학 교육의 시작",
      subtitle: "15년 경력의 강사가 학생별 학습 상황을 확인합니다. 기초부터 심화까지 단계에 맞춰 수업합니다.",
      primary_color: "#2563EB",
      hero_image_url: instructor,
      logo_url: "",
      cta_text: "수업 시작하기",
      cta_link: "/login",
      contact: { phone: "02-1234-5678", email: "math@example.com", address: "서울시 강남구 대치동" },
      sections: [
        { type: "hero", enabled: true, order: 0 },
        { type: "features", enabled: true, order: 1, items: [
          { icon: "book", title: "체계적인 커리큘럼", description: "교과서부터 경시대회까지, 수준별 맞춤 학습 로드맵을 제공합니다" },
          { icon: "chart", title: "성적 기록 확인", description: "정기 테스트 결과와 취약한 부분을 확인해 다음 학습에 반영합니다" },
          { icon: "users", title: "밀착 관리", description: "소수 정예 수업과 1:1 상담으로 학생 개인에 집중합니다" },
        ] },
        { type: "about", enabled: true, order: 2, title: "선생님 소개", description: "서울대학교 수학교육과를 졸업하고, 15년간 중·고등학생을 가르쳐왔습니다.\n\n학생이 수학을 '이해'하는 것을 넘어 '좋아하게' 되는 수업을 목표로 합니다." },
        { type: "testimonials", enabled: true, order: 3, items: [
          { name: "김OO 학부모", text: "아이가 수학 시간을 기다리게 되었어요. 성적도 올랐지만, 자신감이 생긴 게 가장 큰 변화입니다.", role: "중2 학부모" },
          { name: "이OO 학부모", text: "꼼꼼한 관리와 정확한 피드백 덕분에 부모로서 안심이 됩니다.", role: "고1 학부모" },
        ] },
        { type: "faq", enabled: true, order: 4, items: [
          { question: "수업은 어떻게 진행되나요?", answer: "주 2회 정규 수업과 주 1회 자습 관리로 진행됩니다. 수준별 반편성으로 최적의 학습 환경을 제공합니다." },
          { question: "상담은 어떻게 받을 수 있나요?", answer: "전화 또는 카카오톡으로 언제든 상담 예약이 가능합니다." },
        ] },
        { type: "contact", enabled: true, order: 5 },
      ],
    },
  },
  premium_dark: {
    meta: { name: "수업 현장형", mood: "차분 · 집중 · 전문", description: "가로 사진을 크게 보여 주고 수업 소식과 모집 공지를 카드로 배치합니다." },
    config: {
      studio: { layout: "classroom", menu: studioMenu(undefined) },
      brand_name: "엘리트 영어",
      tagline: "목표에 맞춘 영어 수업",
      subtitle: "수능, 내신과 특목고 입시를 학생의 현재 수준과 목표에 맞춰 준비합니다.",
      primary_color: "#1E3A5F",
      hero_image_url: classroom,
      logo_url: "",
      cta_text: "상담 신청",
      cta_link: "/login",
      contact: { phone: "02-555-1234", email: "elite@example.com", address: "서울시 서초구 반포동" },
      sections: [
        { type: "hero", enabled: true, order: 0 },
        { type: "hero_carousel", enabled: true, order: 1, items: [
          { kind: "custom", category: "수업 이야기", title: "영어 원서로 시작하는 토론", subtitle: "이번 주에는 등장인물의 선택을 두고 각자 근거를 들어 의견을 나눴습니다." },
          { kind: "custom", category: "강좌 안내", title: "중등 서술형 집중반", subtitle: "매주 화요일과 목요일, 학교별 기출 문장을 쓰고 개별 첨삭을 받습니다." },
          { kind: "custom", category: "공지", title: "학부모 공개 수업", subtitle: "이번 달 마지막 토요일에 수업 참관과 개별 상담을 진행합니다." },
        ] },
        { type: "features", enabled: true, order: 2, items: [
          { icon: "star", title: "원어민 수준 커리큘럼", description: "미국 교과서 기반 리딩과 에세이 작성 중심 수업" },
          { icon: "shield", title: "입시 전략 컨설팅", description: "학생별 맞춤 입시 전략과 로드맵 설계" },
          { icon: "award", title: "학습 기록 관리", description: "시험 결과와 상담 내용을 바탕으로 다음 학습 계획을 조정합니다" },
        ] },
        { type: "programs", enabled: true, order: 3, items: [
          { title: "수능 영어 과정", description: "수능 영어 목표 등급에 맞춘 학습 과정", badge: "수능" },
          { title: "내신 대비반", description: "학교별 시험 범위와 서술형을 준비하는 과정", badge: "내신" },
          { title: "특목고 대비반", description: "입학 시험 대비 집중 프로그램", badge: "" },
        ] },
        { type: "testimonials", enabled: true, order: 4, items: [
          { name: "박OO", text: "시험 범위와 취약 부분을 정리해 주어 공부할 순서가 분명했습니다.", role: "고3 학생" },
          { name: "최OO 학부모", text: "수업 내용과 다음 학습 계획을 꾸준히 안내받아 아이의 상황을 이해하기 좋았습니다.", role: "중3 학부모" },
        ] },
        { type: "contact", enabled: true, order: 5 },
      ],
    },
  },
  academic_trust: {
    meta: { name: "Academic Trust", mood: "체계 · 기록 · 상담", description: "성적과 수업 기록을 중심으로 교육 과정을 설명하는 형식입니다." },
    config: {
      brand_name: "정석학원",
      tagline: "학습 기록으로 확인하는 교육",
      subtitle: "학생별 학습 기록을 확인하고 현재 수준과 목표에 맞춰 다음 학습 계획을 세웁니다.",
      primary_color: "#4F46E5",
      hero_image_url: "",
      logo_url: "",
      cta_text: "학습 상담 받기",
      cta_link: "/login",
      contact: { phone: "031-789-1234", email: "info@jeongsuk.com", address: "경기도 성남시 분당구" },
      sections: [
        { type: "hero", enabled: true, order: 0 },
        { type: "features", enabled: true, order: 1, items: [
          { icon: "chart", title: "성적 기록 확인", description: "정기 시험 결과와 취약 문항을 확인합니다" },
          { icon: "clock", title: "출석 관리", description: "실시간 출석 알림과 학습 시간 관리" },
          { icon: "check", title: "클리닉 관리", description: "오답과 수업 기록을 바탕으로 필요한 보강을 정합니다" },
          { icon: "users", title: "학부모 소통", description: "상담 기록과 성적 내용을 확인해 안내합니다" },
        ] },
        { type: "about", enabled: true, order: 2, title: "교육 철학", description: "우리는 '가르치는 것'이 아니라 '학습하게 하는 것'이 교육이라고 믿습니다.\n\n모든 학생은 자신만의 속도가 있습니다. 그 속도를 존중하면서도 목표에 도달할 수 있도록 체계적으로 관리합니다." },
        { type: "faq", enabled: true, order: 3, items: [
          { question: "성적이 오르지 않으면 어떻게 하나요?", answer: "4주 단위로 학습 성과를 분석하고, 필요 시 커리큘럼을 즉시 조정합니다." },
          { question: "학부모는 어떻게 확인하나요?", answer: "전용 앱을 통해 출석, 성적, 상담 기록을 실시간으로 확인할 수 있습니다." },
          { question: "수업 규모는 어떻게 되나요?", answer: "반당 최대 8명의 소수 정예로 운영합니다." },
        ] },
        { type: "contact", enabled: true, order: 4 },
      ],
    },
  },
  program_promo: {
    meta: { name: "Program Promo", mood: "프로그램 소개 · 명확한 안내", description: "과정별 대상과 수업 내용을 중심으로 상담 정보를 안내하는 형식입니다." },
    config: {
      brand_name: "코딩랩",
      tagline: "미래를 코딩하는 아이들",
      subtitle: "초등학생도 쉽게 배우는 코딩 교육. 스크래치부터 파이썬까지, 단계별로 성장합니다.",
      primary_color: "#F97316",
      hero_image_url: "",
      logo_url: "",
      cta_text: "체험 수업 문의",
      cta_link: "/login",
      contact: { phone: "070-1234-5678", email: "hello@codinglab.kr", address: "" },
      sections: [
        { type: "hero", enabled: true, order: 0 },
        { type: "features", enabled: true, order: 1, items: [
          { icon: "target", title: "프로젝트 기반 학습", description: "매 수업 실제 프로젝트를 완성하며 성취감을 경험합니다" },
          { icon: "heart", title: "재미있는 수업", description: "게임, 앱, 로봇 등 아이가 좋아하는 주제로 코딩을 배웁니다" },
          { icon: "award", title: "대회 준비", description: "정보올림피아드, 코딩 경진대회 준비까지 지원합니다" },
        ] },
        { type: "programs", enabled: true, order: 2, items: [
          { title: "스크래치 입문반", description: "코딩이 처음인 아이를 위한 블록 코딩 과정 (초1~초3)", badge: "입문" },
          { title: "파이썬 기초반", description: "텍스트 코딩의 세계로! 게임 만들며 배우는 파이썬 (초4~초6)", badge: "인기" },
          { title: "알고리즘반", description: "정보올림피아드와 대회 준비를 위한 심화 과정 (중등)", badge: "심화" },
        ] },
        { type: "testimonials", enabled: true, order: 3, items: [
          { name: "정OO 학부모", text: "아이가 집에서도 코딩을 할 정도로 좋아합니다. 자기주도적으로 학습하는 습관이 생겼어요.", role: "초4 학부모" },
          { name: "한OO", text: "정보올림피아드 본선에 진출할 수 있었던 건 코딩랩 덕분입니다!", role: "중2 학생" },
        ] },
        { type: "faq", enabled: true, order: 4, items: [
          { question: "코딩을 처음 배우는데 괜찮을까요?", answer: "물론입니다! 스크래치 입문반은 코딩 경험이 전혀 없는 아이도 쉽게 시작할 수 있도록 설계되었습니다." },
          { question: "수업 준비물이 있나요?", answer: "노트북은 학원에서 제공합니다. 별도 준비물은 없습니다." },
        ] },
        { type: "contact", enabled: true, order: 5 },
      ],
    },
  },
};

const TEMPLATE_KEYS: TemplateKey[] = ["minimal_tutor", "premium_dark", "academic_trust", "program_promo"];

const toneClasses: Record<TemplateKey, string> = {
  minimal_tutor: styles.toneMinimal,
  premium_dark: styles.tonePremium,
  academic_trust: styles.toneAcademic,
  program_promo: styles.toneProgram,
};

function isPreviewRouteControl(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  if (target.closest("a[href]")) return true;

  const button = target.closest("button");
  if (!button) return false;

  const testId = button.getAttribute("data-testid") || "";
  if (
    testId.startsWith("landing-nav-top-") ||
    testId.startsWith("landing-nav-item-") ||
    testId === "landing-nav-login" ||
    testId === "landing-nav-myconsole"
  ) {
    return true;
  }

  return Boolean(button.closest("footer") && testId !== "landing-footer-scroll-top");
}

export default function LandingSamplesPage() {
  const [selectedKey, setSelectedKey] = useState<TemplateKey | null>(null);

  // 페이지 타이틀 설정
  useEffect(() => {
    document.title = selectedKey
      ? `${SAMPLE_CONFIGS[selectedKey].meta.name} 미리보기 — 학원플러스`
      : "랜딩 페이지 샘플 — 학원플러스";
    return () => { document.title = "학원플러스"; };
  }, [selectedKey]);

  // 풀스크린 프리뷰 모드
  if (selectedKey) {
    const sample = SAMPLE_CONFIGS[selectedKey];
    const Template = getTemplateComponent(selectedKey, sample.config);
    const currentIdx = TEMPLATE_KEYS.indexOf(selectedKey);
    const prevKey = currentIdx > 0 ? TEMPLATE_KEYS[currentIdx - 1] : null;
    const nextKey = currentIdx < TEMPLATE_KEYS.length - 1 ? TEMPLATE_KEYS[currentIdx + 1] : null;
    const stopPreviewNavigation = (event: MouseEvent<HTMLDivElement>) => {
      if (!isPreviewRouteControl(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const stopPreviewSubmit = (event: FormEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
    };

    return (
      <div className={styles.previewPage}>
        <div className={`${styles.topbar} ${styles.previewTopbar}`}>
          <div className={styles.topbarInner}>
            <button type="button" className={styles.backButton} onClick={() => setSelectedKey(null)}>
              <ArrowLeft size={18} aria-hidden />
              목록
            </button>

            <div className={styles.previewMeta}>
              <div className={`${styles.accentDot} ${toneClasses[selectedKey]}`} aria-hidden />
              <span className={styles.previewName}>{sample.meta.name}</span>
              <span className={styles.previewMood}>{sample.meta.mood}</span>
            </div>

            <div className={styles.previewActions}>
              {prevKey && (
                <button type="button" className={styles.navButton} onClick={() => setSelectedKey(prevKey)}>
                  <ChevronLeft size={14} aria-hidden />
                  이전
                </button>
              )}
              {nextKey && (
                <button type="button" className={styles.navButton} onClick={() => setSelectedKey(nextKey)}>
                  다음
                  <ChevronRight size={14} aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
        <div
          className={styles.previewCanvas}
          data-testid="landing-sample-preview-canvas"
          onClickCapture={stopPreviewNavigation}
          onSubmitCapture={stopPreviewSubmit}
        >
          <Template config={sample.config} isPreview />
        </div>
      </div>
    );
  }

  // 갤러리 목록
  return (
    <div className={styles.page}>
      <div className={styles.topbar}>
        <div className={styles.topbarInner}>
          <PublicBrandLink to="/promo" className={styles.brandLink}>
            <ArrowLeft size={18} aria-hidden />
            학원플러스
          </PublicBrandLink>
          <span className={styles.headerTitle}>랜딩 페이지 샘플</span>
          <Link to="/promo/demo" className={styles.smallPrimaryLink}>
            데모 요청
          </Link>
        </div>
      </div>

      <div className={styles.hero}>
        <div className={styles.badge}>
          <span>4가지 홈페이지 형식</span>
        </div>
        <h1 className={styles.heroTitle}>
          선생님 전용 랜딩 페이지
        </h1>
        <p className={styles.heroCopy}>
          각 템플릿을 클릭하면 실제 페이지를 미리 볼 수 있습니다.
          <br />설정에서 형식을 선택하고 학원에 맞게 내용을 수정할 수 있습니다.
        </p>
      </div>

      <div className={styles.gridShell}>
        <div className={styles.sampleGrid}>
          {TEMPLATE_KEYS.map((key) => {
            const sample = SAMPLE_CONFIGS[key];
            return (
              <div
                key={key}
                onClick={() => setSelectedKey(key)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setSelectedKey(key)}
                className={styles.sampleCard}
              >
                <div className={cx(styles.cardThumbnail, key === "premium_dark" ? styles.thumbnailDark : styles.thumbnailLight)}>
                  <div className={styles.previewScaler}>
                    {(() => { const T = getTemplateComponent(key, sample.config); return <T config={sample.config} isPreview />; })()}
                  </div>
                  <div className={cx(styles.thumbnailFade, key === "premium_dark" ? styles.thumbnailFadeDark : styles.thumbnailFadeLight)} />
                  <div className={styles.hoverOverlay}>
                    <span className={styles.hoverCta}>
                      미리보기 →
                    </span>
                  </div>
                </div>

                <div className={styles.cardInfo}>
                  <div className={styles.cardHeader}>
                    <div className={`${styles.accentSwatch} ${toneClasses[key]}`} aria-hidden />
                    <h3 className={styles.cardTitle}>{sample.meta.name}</h3>
                    <span className={styles.cardMood}>{sample.meta.mood}</span>
                  </div>
                  <p className={styles.cardDescription}>{sample.meta.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={styles.bottomCta}>
        <h2 className={styles.bottomTitle}>마음에 드는 템플릿이 있으신가요?</h2>
        <p className={styles.bottomCopy}>학원플러스 설정에서 홈페이지 형식을 선택해 사용할 수 있습니다.</p>
        <div className={styles.ctaActions}>
          <Link to="/promo/demo" className={styles.primaryCta}>
            데모 요청하기
          </Link>
          <Link to="/promo" className={styles.secondaryCta}>
            서비스 더 알아보기
          </Link>
        </div>
      </div>
    </div>
  );
}
