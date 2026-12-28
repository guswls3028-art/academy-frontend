import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { ArrowDown, ArrowRight, ArrowUpRight, Play } from "lucide-react";
import useAuth from "@/auth/hooks/useAuth";
import { isTenantAdminRole } from "@/shared/auth/tenantRoles";
import { ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds/iconSize";
import { InstallAppButton } from "@/shared/pwa/InstallAppButton";
import { LIMGLISH_PUBLIC_SITE as site, limglish } from "@/shared/tenant/tenants/limglish";
import LandingRoleFab from "../components/LandingRoleFab";
import NoticePopup from "../components/NoticePopup";
import { usePublicLanding } from "../hooks/usePublicLanding";
import { ConsultRequestForm } from "../templates/shared";
import { setLandingMeta } from "../utils/seoMeta";
import styles from "./LimglishLandingPage.module.css";

const BLOG = "https://blog.naver.com/fightingspirit7731";
const INTRO = "https://blog.naver.com/dugak111/224325828066";
const SCHOOLS = [
  {
    name: "단대부고", video: "YukVwrIWkWE", article: "224290433373",
    title: "아는 문법을 서술형 답안으로",
    summary: "문법을 안다고 해서 답안이 바로 떠오르지는 않습니다. 중간고사 서술형 문항과 수업에서 다룬 변형 문제를 비교해 보세요.",
    link: "단대부고 서술형 문항 비교",
  },
  {
    name: "언남고", video: "b5tDCzhnudc", article: "224273206074",
    title: "원문이 달라져도 뜻을 읽는 법",
    summary: "처음 보는 표현이 나와도 지문의 핵심은 남아 있습니다. 출제 방식이 달라진 중간고사에서 어떤 변형에 대비했는지 살펴보세요.",
    link: "언남고 중간고사 회고",
  },
];

const BOOKS = [
  ["어휘집", "지문별로 꼭 알아야 할 단어부터 익힙니다."],
  ["본문핵심부분암기집", "글의 흐름을 결정하는 핵심 표현을 기억합니다."],
  ["Razor 분석서", "문제가 될 만한 부분과 바꿔 쓸 수 있는 표현을 짚습니다."],
  ["데칼코마니", "서술형 조건에 맞게 원문을 바꿔 씁니다."],
  ["데자뷔 모의고사", "시험 전에 실전 문제로 마지막 약점을 찾습니다."],
];

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className={styles.source} href={href} target="_blank" rel="noopener noreferrer">
    {children}<ArrowUpRight size={ICON.sm} aria-hidden="true" />
  </a>;
}

function SchoolAnalysis() {
  const [school, setSchool] = useState(SCHOOLS[0]);
  const [failed, setFailed] = useState(false);
  return (
    <section id="schools" className={styles.split} aria-labelledby="schools-title">
      <div>
        <h2 id="schools-title">학교별 시험 분석</h2>
        <div className={styles.switcher} role="group" aria-label="학교 선택">
          {SCHOOLS.map((item) => (
            <button key={item.name} type="button" aria-pressed={item === school}
              onClick={() => { setSchool(item); setFailed(false); }}>{item.name}</button>
          ))}
        </div>
        <div aria-live="polite" className={styles.reading}>
          <h3 key={school.name}>{school.title}</h3>
          <p>{school.summary}</p>
          <SourceLink href={`${BLOG}/${school.article}`}>{school.link}</SourceLink>
        </div>
      </div>
      <a className={styles.video} key={school.video} target="_blank" rel="noopener noreferrer"
        href={`https://www.youtube.com/watch?v=${school.video}`}>
        <div className={styles.frame}>
          {!failed && <img alt="" width="1280" height="720" loading="lazy" referrerPolicy="no-referrer"
            src={`https://i.ytimg.com/vi/${school.video}/maxresdefault.jpg`} onError={() => setFailed(true)} />}
          <span><Play size={ICON.xs} fill="currentColor" aria-hidden="true" /> YouTube에서 보기</span>
        </div>
        <strong>{school.name} 1학년 중간 분석과 기말 전략</strong>
        <small>두각학원 · 2026년 1학기</small>
      </a>
    </section>
  );
}

function WritingPractice() {
  const [shown, setShown] = useState(false);
  const attempt = useRef<HTMLInputElement>(null);
  const toggleAnswer = () => {
    if (shown && attempt.current) {
      attempt.current.focus();
      attempt.current.select();
    }
    setShown(!shown);
  };
  return (
    <section id="features" data-stype="features" className={styles.practice} aria-labelledby="example-title">
      <div>
        <h2 id="example-title">한 문장, 두 가지 표현</h2>
        <p>같은 뜻을 다른 구조로 써 볼까요?<br />빈칸에 <b lang="en">Despite</b> 뒤에 올 말을 써 보세요.</p>
        <SourceLink href="https://www.youtube.com/watch?v=aoK32MzrrLM">대치메카 영어 공부법 특강</SourceLink>
      </div>
      <div className={styles.paper}>
        <span>서술형 연습 예문</span>
        <p lang="en"><mark>Although it rained,</mark> we kept running.</p>
        <p lang="en"><span className={styles.clause}>Despite <input className={styles.blank} ref={attempt} aria-label="Despite 뒤에 올 표현" maxLength={60}
          autoComplete="off" spellCheck={false} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) setShown(true);
          }} />,</span> we kept running.</p>
        <div id="answer" aria-live="polite">
          {shown && (
            <div className={styles.answer}>
              <span>예시 답안</span>
              <p lang="en"><mark>Despite the rain,</mark> we kept running.</p>
              <div>‘비가 왔지만’이라는 뜻은 같아요. 접속사 <b>Although</b> 뒤의 절 <b>it rained</b>를 전치사 <b>Despite</b> 뒤에 올 수 있는 명사구 <b>the rain</b>으로 바꿨어요.</div>
            </div>
          )}
        </div>
        <button type="button" aria-controls="answer" aria-expanded={shown} onClick={toggleAnswer}>
          {shown ? "다시 풀어보기" : "예시 답안과 해설 보기"}<ArrowDown size={ICON.sm} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function Teacher() {
  return (
    <section className={styles.teacher} id="instructor_profile" data-stype="instructor_profile" aria-labelledby="teacher-title">
      <img width="225" height="284" src="/tenants/limglish/lim-geunhyeok.png" alt="영어 강사 임근혁 선생님" />
      <div>
        <h2 id="teacher-title">임근혁 선생님</h2>
        <p>고려대학교 · 현 두각학원, 대치메카학원</p>
      </div>
      <div className={styles.sources}>
        <SourceLink href="https://www.dugak.net/info/teacher.do">두각 강사 소개</SourceLink>
        <SourceLink href={BLOG}>임근혁 영어연구소 블로그</SourceLink>
      </div>
    </section>
  );
}

function SectionMenu({ contact }: { contact?: boolean }) {
  const [active, setActive] = useState("");
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const menu = nav.current;
    if (!menu || !("IntersectionObserver" in window)) return;
    // Track one narrow band below the header, including short sections such as the teacher profile.
    let observer: IntersectionObserver;
    const observe = () => {
      observer?.disconnect();
      const top = Math.max(116, Math.round(window.innerHeight * 0.24));
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (entry.isIntersecting) setActive(id);
          else setActive((current) => current === id ? "" : current);
        }
      }, { rootMargin: `-${top}px 0px -${Math.max(0, window.innerHeight - top - 1)}px 0px` });
      for (const link of menu.querySelectorAll("a")) {
        const section = document.getElementById(link.hash.slice(1));
        if (section) observer.observe(section);
      }
    };
    observe();
    window.addEventListener("resize", observe);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", observe);
    };
  }, [contact]);

  const links = [
    ["instructor_profile", "선생님", " 소개"],
    ["schools", "학교별 분석", ""],
    ["features", "서술형", " 연습"],
    ["books", "교재", " 소개"],
    ...(contact ? [["contact", "수강 상담", ""]] : []),
  ];
  return <nav ref={nav} aria-label="주요 메뉴">
    {links.map(([id, label, extra]) => (
      <a key={id} href={`#${id}`} aria-current={active === id ? "location" : undefined}>
        {label}<span>{extra}</span>
      </a>
    ))}
  </nav>;
}

function AcademyLinks() {
  return <nav className={styles.academy} aria-label="학원 이용 안내">
    <Link to="/landing/about">학원 소개</Link>
    <Link to="/landing/guide">가이드</Link>
    <Link to="/landing/matchup-board">매치업 자료실</Link>
    <Link to="/landing/analysis">시험 분석 노트</Link>
    <Link to="/landing/resources">분석자료</Link>
    <Link to="/landing/board">자유게시판</Link>
    <Link to="/landing/reviews">수강 후기</Link>
    <Link to="/landing/scores">성적 통계</Link>
    <Link to="/landing/community/notice">공지사항</Link>
    <Link to="/landing/community/qna">질문게시판</Link>
    <Link to="/landing/community/materials">자료실</Link>
  </nav>;
}

export default function LimglishLandingPage() {
  const { hash, search } = useLocation();
  const { user } = useAuth();
  const { state, retry } = usePublicLanding();
  const config = state.data?.has_landing ? state.data.config : undefined;
  const contact = config?.sections?.some((item) => item.enabled && item.type === "contact");
  const login = user ? "/" : limglish.loginPath;
  useEffect(() => {
    document.title = site.title;
    const url = site.origin + "/landing";
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
    setLandingMeta("og:url", url);
    setLandingMeta("og:site_name", site.name);
    setLandingMeta("description", site.description);
    for (const network of ["og", "twitter"]) {
      setLandingMeta(network + ":title", site.title);
      setLandingMeta(network + ":description", site.description);
    }
    return () => { document.title = limglish.branding.windowTitle ?? site.name; };
  }, []);
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, contact]);

  if (isTenantAdminRole(user?.tenantRole) && new URLSearchParams(search).get("edit") === "1") {
    return <Navigate replace to="/workspace/settings/landing" />;
  }
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <a className={styles.brand} href="#hero">
          <img src="/tenants/limglish/icon.png" width="37" height="37" alt="" />{site.name}
        </a>
        <SectionMenu contact={contact} />
        <Link className={styles.login} to={login}>{user ? "내 화면" : "로그인"}</Link>
      </header>

      <main>
        <section className={styles.hero} id="hero" data-stype="hero">
          <div className={styles.copy}>
            <p className={styles.specialty}>단대부고 · 언남고 영어 내신</p>
            <h1>읽은 문장을<br />내 답으로 쓰다.</h1>
            <p className={styles.intro}>학교별 기출을 바탕으로 지문이 어떻게 바뀌는지 짚고, 서술형 답안을 직접 쓰는 힘을 기릅니다.</p>
            <div className={styles.actions}>
              <Link className={styles.primary} to={login}>
                {user ? "내 화면으로 이동" : "수강생·학부모 로그인"} <ArrowRight size={ICON_FOR_BUTTON.lg} aria-hidden="true" />
              </Link>
              <a className={styles.secondary} href="#schools">학교별 분석 보기</a>
            </div>
          </div>
          <img className={styles.book} alt="" fetchPriority="high" src="/tenants/limglish/study.webp" width="1402" height="1122" />
        </section>
        <Teacher />
        <SchoolAnalysis />
        <WritingPractice />
        <section id="books" className={styles.split} aria-labelledby="books-title">
          <div>
            <h2 id="books-title">어휘부터 모의고사까지</h2>
            <p>지문에서 배운 표현을 서술형 문제에 적용하고<br />모의고사로 확인하는 다섯 권의 교재입니다.</p>
            <SourceLink href={INTRO}>두각학원에서 교재와 수업 살펴보기</SourceLink>
          </div>
          <ol className={styles.books}>
            {BOOKS.map(([name, detail]) => <li key={name}><h3>{name}</h3><p>{detail}</p></li>)}
          </ol>
        </section>
        {contact && <section id="contact" data-stype="contact" className={styles.consult} aria-labelledby="contact-title">
          <div>
            <h2 id="contact-title">수강 상담</h2>
            <p>학교와 학년, 궁금한 점을 남겨 주세요.<br />수업 일정과 준비 방법을 안내해 드립니다.</p>
            <p>{[config?.contact?.phone, config?.contact?.email, config?.contact?.address].filter(Boolean).join(" · ")}</p>
          </div>
          <div aria-live="polite"><ConsultRequestForm accent="#182e4c" interestPlaceholder="예: 단대부고 1학년 영어" /></div>
        </section>}
        {state.status === "loading" && <p className={styles.status} role="status">학원 안내를 불러오고 있습니다.</p>}
        {state.status === "error" && <div className={styles.status} role="alert">
          상담과 학원 안내를 불러오지 못했습니다. <button type="button" onClick={retry}>다시 불러오기</button>
        </div>}
      </main>
      <footer className={styles.footer}>
        <div className={styles.bottom}>
          <strong>림글리쉬</strong>
          <Link to={login}>{user ? "내 화면" : "수강생 로그인"} <ArrowRight size={ICON.sm} aria-hidden="true" /></Link>
        </div>
        {config && <AcademyLinks />}
        <div className={styles.legal}>
          <Link to="/terms">이용약관</Link><Link to="/privacy">개인정보처리방침</Link><InstallAppButton />
        </div>
      </footer>
      <NoticePopup notice={config?.notice_popup} />
      <LandingRoleFab />
    </div>
  );
}
