import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { useQuery } from "@tanstack/react-query";
import { useJeongseongwonProgram } from "@/shared/program";
import { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { readCoursePreview, requestCourseImport, type FirstNotices } from "@/shared/api/contracts/courseImport";
import { registrationSession } from "@/shared/api/contracts/registrationNotices";
import { fetchStudentCustomFields } from "@/shared/api/contracts/students";
import { useRegistrationPasswordConfirmation } from "@/shared/product/students/RegistrationPasswordConfirmation";
import { useChooseStudentWorksheet } from "@/shared/product/students/useChooseStudentWorksheet";
import { downloadStudentExcelTemplate, parseStudentExcel } from "@/shared/product/students/studentExcel";
import { asyncStatusStore } from "@/shared/ui/asyncStatus";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { useRegistrationScope } from "@/shared/ui/enrollment/useNoticeRegistration";
import ExcelUploadZone from "@/shared/ui/excel/ExcelUploadZone";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";
import { adminLectureQueryKeys } from "../queryKeys";
import LectureEnrollExcelModal from "./LectureEnrollExcelModal";
import CourseImportReview from "./CourseImportReview";
import styles from "./CourseImport.module.css";

function noticeLabel(value: "auto" | "skip") {
  return value === "auto" ? "첫 수강만 발송" : "보내지 않음";
}

type Props = {
  open: boolean;
  lectureId: number;
  lectureTitle: string;
  onOpen: () => void;
  onClose: () => void;
};
type Ticket = FirstNotices & { previewId: string; random: boolean };

function restore(key: string | null): Ticket | null {
  if (!key) return null;
  try {
    const hint = JSON.parse(getSessionItem(key) || "null");
    if (typeof hint?.previewId === "string" && hint.previewId && typeof hint.random === "boolean"
      && [hint.student_notice, hint.parent_notice].every(mode => mode === "auto" || mode === "skip")) return hint;
  } catch { /* Only the authenticated server can confirm an import. */ }
  return null;
}

const initialNotices: FirstNotices = { student_notice: "auto", parent_notice: "auto" };

export default function CourseImportModal(props: Props) {
  const scope = useRegistrationScope(props.lectureId);
  return <ImportFlow key={scope ?? props.lectureId} {...props} storageKey={scope && scope + ":excel"} />;
}

function ImportFlow({ lectureId, lectureTitle, open, onOpen, onClose, storageKey }: Props & { storageKey: string | null }) {
  const studentFirst = useJeongseongwonProgram();
  const slm = useSchoolLevelMode();
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const chooseWorksheet = useChooseStudentWorksheet();
  const confirm = useConfirm();
  const [legacy, setLegacy] = useState(false);
  const [pending, setPending] = useState(() => restore(storageKey));
  const [previewId, setPreviewId] = useState(pending?.previewId ?? "");
  const [sheet, setSheet] = useState<{ name: string; title?: string }>();
  const [file, setFile] = useState<File | null>(null);
  const [notices, setNotices] = useState<FirstNotices>(pending ?? initialNotices);
  const [accepted, setAccepted] = useState(!!pending);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const lock = useRef(false);
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);

  const review = useQuery({
    queryKey: adminLectureQueryKeys.courseImportPreview(storageKey, previewId),
    enabled: !!previewId && !busy && (open || !!pending),
    queryFn: ({ signal }) => readCoursePreview(lectureId, previewId, { ...registrationSession(), signal }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.data === null && !query.state.error ? 1500 : false,
  });
  const sheetChanged = !!sheet && !!review.data && review.data.worksheet_name !== sheet.name;
  // A labeled course name is stronger evidence than text inferred from a free-form heading.
  // Neither can change the destination or classify students.
  const plan = sheetChanged ? null : review.data && sheet?.title
    ? { ...review.data, file_lecture_title: sheet.title }
    : review.data;
  const studentNoticeOnly = plan?.student_first ?? studentFirst;
  const mismatch = !!plan?.file_lecture_title?.trim() && plan.file_lecture_title.trim() !== plan.lecture_title.trim();
  const count = plan ? plan.new_count + plan.existing_count : 0;

  function reset() {
    version.current++;
    lock.current = false;
    setBusy(false);
    setProblem("");
    setFile(null);
    setSheet(undefined);
    setAccepted(false);
    setPreviewId("");
    setNotices(initialNotices);
    setLegacy(false);
    setPending(null);
    if (storageKey) removeSessionItem(storageKey);
  }
  function close() {
    if (lock.current && previewId) return;
    if (!pending) reset();
    else setFile(null);
    onClose();
  }

  function track(jobId: string, ticket: Ticket) {
    if (!asyncStatusStore.getState().some(task => task.id === jobId)) {
      asyncStatusStore.addWorkerJob("엑셀 강의 등록", jobId, "excel_parsing", lectureId,
        { coursePreviewId: ticket.previewId, expectsCredentialDownload: ticket.random });
    }
    reset();
    onClose();
  }

  const confirmedId = plan?.confirmed_job_id;
  useEffect(() => {
    if (confirmedId && pending && !lock.current) track(confirmedId, pending);
  });

  async function preview(selected: File) {
    if (lock.current) return;
    if (pending) {
      setFile(selected);
      setProblem("");
      return;
    }
    const run = ++version.current;
    lock.current = true;
    setBusy(true);
    setProblem("");
    setFile(selected);
    try {
      const config = registrationSession();
      // Reuse the shared sheet/merged-contact checks. Only the server may classify a row.
      const { worksheetName, lectureNameFromExcel } = await parseStudentExcel(selected, false, studentFirst, names =>
        version.current === run ? chooseWorksheet(names) : Promise.resolve(""));
      if (version.current !== run) return;
      setSheet({ name: worksheetName, title: lectureNameFromExcel?.trim() });
      const id = await requestCourseImport(lectureId, selected, config, undefined, worksheetName);
      if (run === version.current) setPreviewId(id);
    } catch (error) {
      if (run === version.current) {
        if (!isAxiosError(error)) setFile(null);
        setProblem(extractApiError(error, "엑셀 검토를 시작하지 못했습니다. 다시 시도해 주세요."));
      }
    } finally {
      if (run === version.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  async function submit() {
    if (lock.current || !file || !plan || !count || (mismatch && !accepted) || confirmedId) return;
    if (!storageKey) return setProblem("로그인과 학원 정보를 확인하고 다시 시도해 주세요.");
    const run = version.current;
    lock.current = true;
    setBusy(true);
    setProblem("");
    let posting = false;
    try {
      const config = registrationSession();
      if (pending) {
        const latest = await readCoursePreview(lectureId, previewId, config);
        if (run !== version.current) return;
        if (latest?.confirmed_job_id) return track(latest.confirmed_job_id, pending);
        if (!latest) return setProblem("접수 여부를 조회하고 있습니다. 잠시 후 다시 확인해 주세요.");
      }
      const choices: FirstNotices = plan.first_count
        ? { student_notice: notices.student_notice, parent_notice: notices.parent_notice }
        : { student_notice: "skip", parent_notice: "skip" };
      const options = {
        title: "강의 등록 최종 확인",
        message: plan.new_count ? "신규 학생의 초기 비밀번호를 선택해 주세요." : "기존 학생의 계정과 비밀번호는 유지합니다.",
        review: {
          items: [
            { label: "파일", value: file.name },
            { label: "명단 시트", value: plan.worksheet_name },
            { label: "강의", value: plan.lecture_title },
            { label: "수강 추가", value: "신규 " + plan.new_count + "명 · 기존 " + plan.existing_count + "명" },
            { label: "첫 수강 안내", value: "학생 " + noticeLabel(choices.student_notice) + " · 학부모 " + (studentNoticeOnly ? "별도 자동 발송 없음" : noticeLabel(choices.parent_notice)) },
          ],
          note: "차시와 출결은 그대로 유지합니다." + (plan.fee_count ? " 수강료 " + plan.fee_count + "개 항목이 자동 배정됩니다." : "")
            + " 등록 결과는 작업박스에서 확인하세요.",
        },
        confirmText: count + "명 등록 요청",
        cancelText: "다시 확인",
      };
      const passwords = plan.new_count ? await confirmPasswords({
        ...options, studentPhoneAvailable: plan.student_phone_available,
        parentPhoneAvailable: plan.parent_phone_available, skipParent: !plan.parent_required,
        parentAccountRowCount: plan.parent_account_row_count != null && plan.parent_account_row_count < plan.new_count
          ? plan.parent_account_row_count : undefined,
      }) : null;
      if (plan.new_count ? !passwords : !await confirm(options)) return;
      if (run !== version.current) return;
      const ticket: Ticket = { ...choices, previewId, random: passwords?.initialPasswordMode === "random" };
      const hint = JSON.stringify(ticket);
      setSessionItem(storageKey, hint);
      if (getSessionItem(storageKey) !== hint) return setProblem("이 탭에서 복구 정보를 저장할 수 없습니다. 브라우저 저장 공간을 확인해 주세요.");
      posting = true;
      const id = await requestCourseImport(lectureId, file, config, { ...choices, passwords, previewId }, plan.worksheet_name);
      if (run === version.current) track(id, ticket);
    } catch (error) {
      if (run !== version.current) return;
      const code = isAxiosError(error) ? error.response?.status : undefined;
      if (posting && ![400, 403, 404, 410, 422].includes(code ?? 0)) {
        setPending(restore(storageKey));
        setProblem(code === 409 ? extractApiError(error, "파일이나 명단이 바뀌었습니다. 접수 여부를 확인해 주세요.") : "");
        void review.refetch();
      } else {
        if (!pending) removeSessionItem(storageKey);
        setProblem(extractApiError(error, "등록 요청을 확인하지 못했습니다. 명단을 다시 검토해 주세요."));
      }
    } finally {
      if (run === version.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  if (!open) return pending ? <div className={styles.recovery} role="status">
    엑셀 등록 요청의 접수 여부를 확인해 주세요.
    <Button size="sm" intent="secondary" onClick={onOpen}>등록 결과 다시 확인</Button>
  </div> : null;
  if (legacy) return <LectureEnrollExcelModal open lectureId={lectureId} lectureTitle={lectureTitle} onClose={close} />;
  const loading = (busy && !previewId) || (!!previewId && !review.isError && !review.data);
  return <AdminModal open type="action" noMinimize closeDisabled={busy && !!previewId} onClose={close}
    width={plan ? "min(960px, calc(100vw - 24px))" : "min(600px, calc(100vw - 24px))"}>
    <ModalHeader type="action" title={plan ? "수강생 명단 검토" : "엑셀로 일괄 등록"}
      description={plan ? "등록할 강의와 학생별 처리 내용을 확인하세요." : "신규 학생과 기존 학생을 한 파일로 추가합니다."} />
    <ModalBody>
      <div className={styles.body} key={previewId}>
        <div className={styles.line}><strong>등록할 강의 · {plan?.lecture_title || lectureTitle}</strong>
          {!!file && !pending && <Button size="sm" intent="ghost" disabled={busy && !!previewId} onClick={reset}>파일 다시 선택</Button>}
        </div>
        {file && <p>{file.name}{plan?.worksheet_name && " · 명단 시트 " + plan.worksheet_name}</p>}
        {sheetChanged && <p className={styles.warning} role="alert">선택한 명단 시트와 검토 결과가 다릅니다. 파일을 다시 선택해 주세요.</p>}
        {pending && <div role="status" className={styles.warning}>
          <b>{review.isFetching ? "이전 등록 요청의 접수 여부를 확인 중입니다." : "이전 요청의 접수 여부를 아직 확인하지 못했습니다."}</b>
          <p>같은 요청을 다시 시도해도 등록과 안내가 중복되지 않습니다. 발송 선택은 유지합니다.</p>
          <Button size="sm" intent="secondary" disabled={busy || review.isFetching} onClick={() => void review.refetch()}>접수 여부 다시 확인</Button>
          {file && <Button size="sm" intent="ghost" disabled={busy} onClick={() => setFile(null)}>원본 파일 다시 선택</Button>}
          {!file && plan && <><p>같은 요청으로 다시 시도하려면 원본 파일을 선택하세요.</p><ExcelUploadZone onFileSelect={preview} /></>}
        </div>}
        {problem && <div className={styles.warning} role="alert">{problem}</div>}
        {review.isError && <div className={styles.warning} role="alert">
          <p>{isAxiosError(review.error) ? extractApiError(review.error, "검토 결과를 조회하지 못했습니다.") : review.error.message}</p>
          <Button intent="secondary" size="sm" onClick={() => void review.refetch()}>검토 결과 다시 조회</Button>
        </div>}
        {!file && !previewId && <>
          <p>신규 학생은 명부에 등록하고 기존 학생은 계정을 유지합니다. 차시와 출결은 추가하지 않습니다.</p>
          <div className={styles.line}>
            <span>{studentFirst ? "이름 · 학생 전화번호 (없으면 학부모 번호)" : "필수 항목 · 이름, 학부모 전화번호"}</span>
            <Button intent="secondary" size="sm" onClick={() => void fetchStudentCustomFields(true)
              .then(fields => downloadStudentExcelTemplate(slm.mode, fields, studentFirst))
              .catch(() => feedback.error("양식을 내려받지 못했습니다. 다시 시도해 주세요."))}>엑셀 양식 다운로드</Button>
          </div>
          <ExcelUploadZone onFileSelect={preview} onInvalidFile={setProblem} />
          <div className={styles.alternative}>
            <p>기존 학생의 출결까지 등록하려면 1차시 등록을 선택하세요. 1차시가 없으면 새로 만듭니다.</p>
            <Button intent="secondary" onClick={() => setLegacy(true)}>기존 학생만 1차시에 등록</Button>
          </div>
        </>}
        {loading && !pending && <p role="status">학생 명부와 수강 내역을 대조하고 있습니다. 아직 등록되지 않았습니다.</p>}
        {plan && <CourseImportReview plan={plan} studentNoticeOnly={studentNoticeOnly} mismatch={mismatch} accepted={accepted} onAccept={setAccepted}
          notices={notices} onChange={setNotices} locked={busy || !!pending} />}
      </div>
    </ModalBody>
    <ModalFooter left={pending ? <Button size="sm" intent="ghost" disabled={busy} onClick={async () => {
      if (await confirm({ title: "이 요청의 확인을 그만할까요?", message: "접수된 등록은 취소되지 않습니다. 새로 등록하기 전에 수강생과 안내 결과를 확인하세요.", confirmText: "확인 그만하기" })) reset();
    }}>확인 그만하기</Button> : plan && count ? <span className={styles.hint}>{mismatch && !accepted ? "등록할 강의를 먼저 확인하세요." : "검토 후 30분 이내에 요청하세요."}</span> : null}
      right={<>
        <Button intent="secondary" disabled={busy && !!previewId} onClick={close}>{previewId ? "닫기" : "취소"}</Button>
        {file && problem && !previewId && <Button intent="primary" onClick={() => void preview(file)}>검토 다시 시도</Button>}
        {plan && count > 0 && file && <Button intent="primary" disabled={busy || review.isError || !!confirmedId || (mismatch && !accepted)} onClick={() => void submit()}>
          {busy ? "확인 중…" : pending ? "같은 요청으로 다시 시도" : count + "명 등록 검토"}
        </Button>}
      </>} />
  </AdminModal>;
}
