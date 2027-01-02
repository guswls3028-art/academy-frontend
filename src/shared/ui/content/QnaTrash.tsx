import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import useAuth from "@/auth/hooks/useAuth";
import api from "@/shared/api/axios";
import { fetchQnaTrash, QNA_TRASH_PAGE_SIZE, restoreQnaItem, type QnaTrashItem } from "@/shared/api/contracts/community";
import { notificationQueryKeys } from "@/shared/api/queryKeys/notifications";
import { resolveTenantCodeString } from "@/shared/tenant";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import styles from "./QnaTrash.module.css";

type TrashProps = { refresh: (postId: number) => void };

export function QnaTrash({ refresh }: TrashProps) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" intent="secondary" size="sm" onClick={() => setOpen(true)}>휴지통</Button>
    {open && <TrashDialog refresh={refresh} close={() => setOpen(false)} />}
  </>;
}

const deletionTime = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Seoul",
});

function impact(item: QnaTrashItem) {
  const replies = item.kind === "question" ? `답변 ${item.reply_count}개 · ` : item.reply_count ? `답글 ${item.reply_count}개 · ` : "";
  return replies + `첨부 ${item.attachment_count}개`;
}

function TrashDialog({ refresh, close }: TrashProps & { close: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const key = ["qna-trash", resolveTenantCodeString(), user?.id, user?.tenantRole];
  const queryKey = [...key, page];
  const list = useQuery({
    queryKey, queryFn: () => fetchQnaTrash(api, page), gcTime: 0, retry: false,
  });
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / QNA_TRASH_PAGE_SIZE));
  useEffect(() => {
    if (list.isSuccess && page > pages) setPage(pages);
  }, [list.isSuccess, page, pages]);

  const restore = useMutation({
    mutationFn: (item: QnaTrashItem) => restoreQnaItem(api, item),
    retry: false,
    onSuccess: (_, item) => {
      feedback.success(item.kind === "question" ? "질문을 복구했습니다." : "원래 질문에 답변을 복구했습니다.");
      close();
    },
    onSettled: (_, __, item) => {
      // A lost response or another teacher's restore may already have changed both lists.
      refresh(item.post_id);
      void qc.invalidateQueries({ queryKey: notificationQueryKeys.operationalCounts });
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const busy = list.isFetching || restore.isPending;
  async function requestRestore(item: QnaTrashItem) {
    const question = item.kind === "question";
    if (busy || !await confirm({
      title: question ? "질문을 복구할까요?" : "답변을 복구할까요?",
      message: question ? "함께 삭제한 답변과 첨부파일도 학생에게 다시 보입니다."
        : "이 답변과 함께 삭제한 답글 및 첨부 사진이 원래 질문에 다시 표시됩니다.",
      review: { eyebrow: "복구 전 확인", items: [
        { label: question ? "질문 제목" : "원 질문", value: item.title },
        ...(item.preview ? [{ label: question ? "질문 내용" : "답변", value: item.preview }] : []),
        { label: "삭제 시각", value: deletionTime.format(new Date(item.deleted_at)) },
        { label: "함께 복구", value: impact(item) },
      ] },
      confirmText: question ? "질문 복구" : "답변 복구",
    })) return;
    restore.mutate(item);
  }

  return <AdminModal open type="action" trapFocus noMinimize width={MODAL_WIDTH.form}
    closeDisabled={restore.isPending} onClose={close}>
    <ModalHeader type="action" title="질문과 답변 휴지통"
      description="질문도 삭제했다면 먼저 질문을 복구하세요. 따로 삭제한 답변은 휴지통에서 다시 선택해 주세요." />
    <ModalBody>
      {list.isLoading && <p role="status">휴지통을 불러오는 중입니다.</p>}
      {(list.isError || restore.isError) && <div role="alert" className={styles.error}>
        <p>{restore.isError ? extractApiError(restore.error, "복구 결과를 확인할 수 없습니다. 목록을 다시 확인해 주세요.")
          : extractApiError(list.error, "휴지통을 불러오지 못했습니다.")}</p>
        <Button type="button" size="sm" intent="secondary" disabled={busy}
          onClick={() => { restore.reset(); void list.refetch(); }}>목록 다시 불러오기</Button>
      </div>}
      {list.isSuccess && (list.data.count === 0 ? <p role="status">복구할 질문이나 답변이 없습니다.</p> :
        <ul key={page} className={styles.list} aria-busy={busy}>
          {list.data.results.map(item => {
            const noun = item.kind === "question" ? "질문" : "답변";
            return <li key={item.id}>
              <div>
                <div className={styles.meta}>
                  <strong>{noun}</strong>
                  <time dateTime={item.deleted_at}>{deletionTime.format(new Date(item.deleted_at))} 삭제</time>
                </div>
                {item.kind === "question" ? <>
                  <strong>{item.title}</strong>
                  {item.preview && <p>{item.preview}</p>}
                </> : <>
                  <strong>답변 · <span>{item.preview || "사진 답변"}</span></strong>
                  <p>원 질문 · {item.title}</p>
                </>}
                <span className={styles.count}>{impact(item)}</span>
              </div>
              <Button type="button" size="sm" intent="secondary" disabled={busy} onClick={() => void requestRestore(item)}>
                {restore.isPending && restore.variables.id === item.id ? "복구 중…" : noun + " 복구"}
              </Button>
            </li>;
          })}
        </ul>)}
    </ModalBody>
    <ModalFooter left={page > 1 || pages > 1 ? <nav className={styles.pages} aria-label="휴지통 페이지">
      <Button type="button" intent="ghost" size="sm" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>이전</Button>
      <span aria-live="polite">{list.isSuccess ? `${page} / ${pages}` : `${page}쪽`}</span>
      <Button type="button" intent="ghost" size="sm" disabled={busy || page >= pages} onClick={() => setPage(page + 1)}>다음</Button>
    </nav> : null} right={<Button type="button" intent="secondary" disabled={restore.isPending} onClick={close}>닫기</Button>} />
  </AdminModal>;
}
