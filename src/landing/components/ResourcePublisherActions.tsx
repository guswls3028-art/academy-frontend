import { Link, useNavigate } from "react-router";
import { deleteResource } from "../api/resourcePublishing";
import styles from "../pages/PublicResources.module.css";

type Props = {
  id: number;
  listPath: string;
  busy: boolean;
  runAction: (key: string, action: () => Promise<void>, failureMessage: string) => Promise<void>;
};

export default function ResourcePublisherActions({ id, busy, runAction, listPath }: Props) {
  const navigate = useNavigate();
  function removePost() {
    if (busy || !window.confirm("이 글을 삭제하시겠습니까? 삭제하면 방문자가 더 이상 볼 수 없습니다.")) return;
    void runAction("delete", async () => {
      await deleteResource(id);
      navigate(listPath, { replace: true });
    }, "삭제하지 못했습니다. 다시 시도해주세요.");
  }
  return <div className={listPath === "/landing/press" ? `${styles.actions} ${styles.pressActions}` : styles.actions}>
    <Link to={"/landing/resources/" + id + "/edit"}>수정</Link>
    <button type="button" disabled={busy} onClick={removePost}>삭제</button>
  </div>;
}
