import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import { normalizeSchoolInput, schools } from "@/auth/academyLogin";
import styles from "./AcademyLogin.module.css";

export function SharedLoginLink({ code }: { code: string }) {
  const destination = schools.find((school) => school.code === code.toLowerCase());
  useEffect(() => {
    if (destination) window.location.replace(destination.url);
  }, [destination]);
  return (
    <main className={styles.notice}>
      {destination ? (
        <a href={destination.url} referrerPolicy="no-referrer">{destination.name} 로그인으로 이동</a>
      ) : (
        <>
          <h1>학원 주소를 확인해 주세요</h1>
          <p>등록된 주소를 찾지 못했습니다. 학원 이름으로 다시 찾아보세요.</p>
          <AcademyFinder />
          <a href="/login">학원플러스 로그인으로 돌아가기</a>
        </>
      )}
    </main>
  );
}

export function AcademyFinder({ disabled = false }: { disabled?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const keyword = normalizeSchoolInput(query);
  const matches = keyword ? schools.filter(({ terms }) => terms.some((term) => term.includes(keyword))) : [];

  return (
    <div className={styles.finder}>
      <button type="button" className={styles.searchButton} disabled={disabled}
        onClick={() => { setQuery(""); dialog.current?.showModal(); input.current?.focus(); }}>
        <Search size={16} aria-hidden /> 내 학원 로그인 찾기
      </button>
      <dialog ref={dialog} aria-labelledby="academy-search-title" className={styles.dialog}>
        <div className={styles.heading}>
          <h2 id="academy-search-title">내 학원 찾기</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="닫기"><X size={20} /></button>
        </div>
        <p>학원 이름이나 주소를 검색한 뒤 전용 로그인 화면에서 로그인해 주세요.</p>
        <input type="search" aria-label="학원 이름 또는 주소" placeholder="학원 이름 또는 주소"
          ref={input} onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              dialog.current?.close();
            }
          }} value={query} onChange={(event) => setQuery(event.target.value)}
          autoComplete="off" autoCapitalize="none" maxLength={120} />
        <div aria-live="polite">
          {keyword && !matches.length && <p>일치하는 학원이 없습니다. 이름의 일부만 입력해 보세요.</p>}
          {matches.map(({ code, name, url, domain }) => (
            <a key={code} href={url} referrerPolicy="no-referrer">
              <span>{name}<small>{domain}</small></span><ArrowUpRight size={19} aria-hidden />
            </a>
          ))}
        </div>
        <p>휴대폰에서는 학원 전용 화면을 홈 화면에 추가해 두세요.</p>
      </dialog>
    </div>
  );
}
