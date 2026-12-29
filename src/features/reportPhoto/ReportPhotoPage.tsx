import { useEffect, useState } from "react";
import { getTenantDefById, getTenantIdFromCode } from "@/shared/tenant";
import { initialPhotoLink, takePhotoLink } from "./link";
import { PhotoError, requestPhotoLink, tenant, type PhotoReceipt } from "./photoLinkApi";
import ReportPhotoForm, { PhotoReceived } from "./ReportPhotoForm";
import styles from "./ReportPhoto.module.css";

const id = tenant && getTenantIdFromCode(tenant);
const school = id ? getTenantDefById(id)?.name : null;

function PhotoEntry({ token }: { token: string }) {
  const [receipt, setReceipt] = useState<PhotoReceipt | null>(null);
  const [error, setError] = useState<PhotoError | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void requestPhotoLink(token, controller.signal).then(result => {
      if (!controller.signal.aborted) setReceipt(result);
    }, failure => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [token, attempt]);

  async function submit(file: File, signal: AbortSignal) {
    try {
      const result = await requestPhotoLink(token, signal, file);
      if (!signal.aborted) setReceipt(result);
    } catch (failure) {
      if (!signal.aborted && failure instanceof PhotoError && failure.invalidLink) setError(failure);
      throw failure;
    }
  }

  return <main className={styles.page}>
    <div className={styles.content}>
      {school && <p className={styles.school}>{school}</p>}
      <h1>성적표 사진 제출</h1>
      {receipt && <p className={styles.exam}>{receipt.exam_label}</p>}
      {error ? <div className={styles.problem}>
        <p role="alert">{error.message}</p>
        {!error.invalidLink && <button type="button" className={styles.primary} onClick={() => setAttempt(value => value + 1)}>다시 시도</button>}
      </div> : !receipt ? <p role="status">제출 링크를 확인하는 중…</p> :
        receipt.status === "submitted" ? <PhotoReceived /> : <>
          <ReportPhotoForm upload={submit} />
          <p className={styles.private}>개인 제출 링크예요. 다른 사람에게 전달하지 마세요.</p>
        </>}
    </div>
  </main>;
}

export default function ReportPhotoPage() {
  const [link, setLink] = useState({ token: initialPhotoLink, version: 0 });
  useEffect(() => {
    document.title = "성적표 사진 제출" + (school ? " · " + school : "");
    // Opening a second recipient's link can be a same-document navigation.
    const change = () => {
      const token = takePhotoLink();
      setLink(previous => ({ token, version: previous.version + 1 }));
    };
    if (location.hash) change();
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return <PhotoEntry key={link.version} token={link.token} />;
}
