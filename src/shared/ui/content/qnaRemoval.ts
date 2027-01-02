import type { Answer } from "@/shared/api/contracts/community";
import type { ConfirmOptions } from "@/shared/ui/confirm";
import { richHtmlToPreviewText } from "@/shared/utils/richHtml";

type Reply = Pick<Answer, "id" | "content" | "attachments" | "parent_reply">;

export function qnaReplyRemoval(reply: Reply, replies: readonly Reply[]): ConfirmOptions {
  const children = replies.filter(row => row.parent_reply === reply.id);
  const photos = [reply, ...children].reduce((count, row) => count + (row.attachments?.length ?? 0), 0);
  const preview = richHtmlToPreviewText(reply.content, 90);
  return {
    title: "이 답변을 삭제할까요?",
    message: children.length
      ? "학생 질문은 그대로 남습니다. 이 답변에 달린 답글과 첨부 사진도 함께 휴지통으로 옮깁니다."
      : "학생 질문과 다른 답변은 그대로 남습니다. 이 답변과 첨부 사진은 휴지통에서 복구할 수 있습니다.",
    review: {
      eyebrow: "답변 삭제",
      items: [
        { label: "선택한 답변", value: preview || "사진 답변" },
        ...(children.length ? [{ label: "함께 삭제할 답글", value: `${children.length}개` }] : []),
        { label: "첨부 사진", value: `${photos}장` },
      ],
    },
    confirmText: "이 답변 삭제",
    danger: true,
  };
}
