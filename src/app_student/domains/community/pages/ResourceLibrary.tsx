import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuthContext } from "@/auth/context/AuthContext";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import RichHtmlContent from "@/shared/ui/content/RichHtmlContent";
import api from "@student/shared/api/student.api";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import { fetchPostDetail } from "../api/community.api";
import { studentCommunityQueryKeys as keys } from "../queryKeys";
import { ResourceFiles } from "../public/ResourceFiles";
import styles from "./ResourceLibrary.module.css";

type Entry = {
  post_id: number; post_type: "notice" | "materials"; title: string; unread: boolean;
  created_at: string; folder_id: number | null;
  scopes: { lecture_id: number; lecture_title: string; session_id: number | null; session_title: string | null }[];
  attachments: { id: number; original_name: string; content_type: string; can_preview: boolean; unread: boolean }[];
};
type Library = {
  count: number; unread_count: number; folders: { id: number; name: string }[];
  lectures: { id: number; title: string }[]; results: Entry[];
};
type Filter = { q: string; lecture_id: string; folder_id: string; post_type: string; unread: boolean };
const empty = { q: "", lecture_id: "", folder_id: "", post_type: "", unread: false };
const size = 24;

function ResourceDetail({ row, scope, back }: { row: Entry; scope: string; back: () => void }) {
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: keys.libraryPost(scope, row.post_id),
    queryFn: () => fetchPostDetail(row.post_id), staleTime: 0, gcTime: 0, retry: false,
  });
  const pending = new Set(row.attachments.filter(item => item.unread).map(item => item.id));
  return <StudentPageShell title="공지·자료 모아보기" onBack={back}>
    <div className={styles.wrap}>
      <button type="button" onClick={back}>목록으로</button>
      {isFetching ? <p role="status">공개 상태 확인 중…</p>
        : isError || !data || data.post_type !== row.post_type ? <p role="alert">
          게시물과 수강 권한을 확인할 수 없습니다. <button type="button" onClick={() => void refetch()}>다시 시도</button>
        </p> : <>
          <h2>{richHtmlToPlainText(data.title)}</h2>
          <RichHtmlContent html={data.content} />
          <ResourceFiles postId={data.id} attachments={data.attachments?.map(file => ({
            ...file, unread: pending.has(file.id),
          }))} />
          {row.scopes.filter(item => item.session_id).map(item => (
            <Link key={item.session_id} to={"/student/sessions/" + item.session_id}>
              {item.lecture_title} · {item.session_title || "차시"}로 이동
            </Link>
          ))}
        </>}
    </div>
  </StudentPageShell>;
}

function Browser({ scope, back }: { scope: string; back: () => void }) {
  const [filter, setFilter] = useState<Filter>(empty);
  const [draft, setDraft] = useState("");
  const [page, setPage] = useState(1);
  const [grid, setGrid] = useState(false);
  const [selected, setSelected] = useState<Entry>();
  const query = useQuery({
    queryKey: keys.library(scope, filter, page),
    queryFn: async ({ signal }) => (await api.get<Library>("/community/resource-library/", {
      signal, params: { ...Object.fromEntries(Object.entries(filter).filter(([, value]) => !!value)), page, page_size: size },
    })).data,
    staleTime: 0, gcTime: 0, retry: false, enabled: !selected,
  });
  const change = (next: Partial<Filter>) => { setFilter({ ...filter, ...next }); setPage(1); };
  if (selected) return <ResourceDetail row={selected} scope={scope} back={() => setSelected(undefined)} />;
  const data = query.data;
  return <StudentPageShell title="공지·자료 모아보기" onBack={back}>
    <div className={styles.wrap}>
      <form className={styles.row} onSubmit={(event) => { event.preventDefault(); change({ q: draft.trim() }); }}>
        <input type="search" placeholder="제목 검색" aria-label="공지·자료 검색" maxLength={100}
          value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit">검색</button>
        <select aria-label="종류" value={filter.post_type} onChange={e => change({ post_type: e.target.value })}>
          <option value="">공지와 자료</option><option value="notice">공지</option><option value="materials">자료</option>
        </select>
        <select aria-label="강의" value={filter.lecture_id} onChange={e => change({ lecture_id: e.target.value })}>
          <option value="">전체 강의</option>
          {data?.lectures.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <select aria-label="폴더" value={filter.folder_id} onChange={e => change({ folder_id: e.target.value })}>
          <option value="">전체 폴더</option>
          {data?.folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <label><input type="checkbox" checked={filter.unread} onChange={e => change({ unread: e.target.checked })} /> 미확인만</label>
        <button type="button" onClick={() => { setDraft(""); change(empty); }}>조건 초기화</button>
      </form>
      {query.isError ? <div role="alert">목록을 열지 못했습니다.
        <button type="button" onClick={() => void query.refetch()}>다시 시도</button>
      </div> : query.isFetching || !data ? <p role="status">자료 확인 중…</p> : <>
        <div className={styles.row}>
          <span>총 {data.count}건 · 미확인 {data.unread_count}건</span>
          <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>목록</button>
          <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>격자</button>
        </div>
        <div className={grid ? styles.grid : styles.list}>
          {data.results.length === 0 && <p>조건에 맞는 자료가 없습니다.</p>}
          {data.results.map(row => <button key={row.post_id} type="button" onClick={() => setSelected(row)}>
            <span>{row.post_type === "notice" ? "공지" : "자료"} · {row.created_at.slice(0, 10)}
              {row.unread ? " · 미확인" : " · 확인"}</span>
            <strong>{richHtmlToPlainText(row.title)}</strong>
            <span>{row.scopes.map(s => [s.lecture_title, s.session_title].filter(Boolean).join(" · ")).join(", ") || "전체"}</span>
            {row.attachments.length > 0 && <span>첨부 {row.attachments.length}개</span>}
          </button>)}
        </div>
        {(page > 1 || data.count > size) && <div className={styles.row}>
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>이전</button>
          <span>{page}쪽</span>
          <button type="button" disabled={page * size >= data.count} onClick={() => setPage(page + 1)}>다음</button>
        </div>}
      </>}
    </div>
  </StudentPageShell>;
}

export default function ResourceLibrary({ back }: { back: () => void }) {
  const { user } = useAuthContext();
  const scope = [user?.id, user?.tenantRole, getParentStudentId()].join("-");
  return <Browser scope={scope} key={scope} back={back} />;
}
