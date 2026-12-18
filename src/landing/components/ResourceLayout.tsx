import PublicBrandLink from "@/shared/ui/PublicBrandLink";
import { useEffect, type ReactNode } from "react";
import { useProgram } from "@/shared/program";
import { resolveTenantCodeString } from "@/shared/tenant";
import useAuth from "@/auth/hooks/useAuth";
import { saveReturnPath } from "@/shared/api/axios";
import { Link } from "react-router";
import styles from "../pages/PublicResources.module.css";

export default function ResourceLayout({ children, pageTitle, press = false }: { children: ReactNode; pageTitle?: string; press?: boolean }) {
  const { program } = useProgram();
  const { isAuthenticated } = useAuth();
  const board = press ? "언론보도" : "게시판";
  const brand = program?.display_name || "학습 자료";
  useEffect(() => {
    const previous = document.title; document.title = `${pageTitle || board} | ${brand}`;
    return () => { document.title = previous; };
  }, [brand, pageTitle, board]);
  return <div className={styles.shell}>
    <header className={styles.header}>
      <PublicBrandLink to="/landing" className={styles.brand}>{brand}<span>{board}</span></PublicBrandLink>
      <nav aria-label="게시판 메뉴">
        <Link to="/landing">홈페이지</Link>
        {press ? <Link to="/landing/resources">자료게시판</Link> : resolveTenantCodeString() === "godmin" && <Link to="/landing/press">언론보도</Link>}
        {!isAuthenticated && <Link to="/login" onClick={() => saveReturnPath()}>로그인</Link>}
      </nav>
    </header>
    <main className={styles.main}>{children}</main>
    <footer className={styles.footer}>{press ? "기사 원문은 외부 사이트에서 새 탭으로 열립니다." : "학생과 학부모님, 방문하신 모든 분이 로그인 없이 글과 보고서를 읽으실 수 있습니다."}</footer>
  </div>;
}

export function ResourceFailure({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className={styles.error} role="alert"><p>{message}</p>{onRetry && <button type="button" onClick={onRetry}>다시 시도</button>}</div>;
}
