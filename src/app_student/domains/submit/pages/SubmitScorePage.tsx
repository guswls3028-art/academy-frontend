import { useJeongseongwonProgram } from "@/shared/program";
/**
 * 성적표 제출 — 시험 정보 + 원본 증빙을 함께 제출하고 교직원 확인 상태를 조회한다.
 */
import { useSearchParams } from "react-router";
import { parseSchoolReportPeriod } from "@/shared/product/schoolReports/period";
import { schoolReportKeys } from "@/shared/api/contracts/schoolReports";
import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import { fetchMyProfile } from "@student/domains/profile/api/profile.api";
import {
  fetchMyInventory,
  getMyFileUrl,
  uploadMyFile,
  type InventoryFile,
} from "@student/domains/inventory/api/inventory.api";
import { IconDownload, IconFileText, IconImage } from "@student/shared/ui/icons/Icons";
import { studentToast } from "@student/shared/ui/feedback/studentToast";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import type {
  StudentSchoolExamRound,
  StudentScoreSource,
  StudentScoreSubmissionPayload,
} from "@/shared/api/contracts/storage";
import { formatCompactFileSize as formatBytes } from "@/shared/utils/fileSize";
import { extractApiError } from "@/shared/utils/extractApiError";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import styles from "./SubmitScorePage.module.css";
import type { SurveyScoreDefaults } from "@/shared/api/surveys";
import { Camera, ImagePlus } from "lucide-react";
import EvidenceReader from "../ocr/EvidenceReader";
import type { ScoreProposal } from "../ocr/scoreProposals";

const ACCEPT = "image/png,image/jpeg,.pdf";
const MAX_SIZE_MB = 20;
const CURRENT_YEAR = new Date().getFullYear();
const SUBJECTS = ["국어", "수학", "영어", "과학", "사회", "한국사", "기타"];

const SOURCE_OPTIONS: Array<{
  value: StudentScoreSource;
  title: string;
  description: string;
}> = [
  { value: "school_exam", title: "학교 내신", description: "1·2학기 지필평가" },
  { value: "national_mock", title: "전국연합", description: "교육청 학력평가" },
  { value: "kice_mock", title: "평가원 모의", description: "시행연도별 공식 월" },
];

const STATUS_COPY = {
  pending: { label: "확인 대기", description: "선생님이 성적표를 확인하고 있어요." },
  verified: { label: "반영 완료", description: "확인된 성적이 누적 통계에 반영됐어요." },
  rejected: { label: "반영 보류", description: "제출 내용을 확인해 주세요." },
  voided: { label: "통계 제외", description: "선생님이 사유를 기록하고 누적 통계에서 제외했어요." },
} as const;

type ScoreItemDraft = {
  id: number;
  fromOcr?: boolean;
  subject: string;
  score: string;
  maxScore: string;
  standardScore: string;
  percentile: string;
  gradeRank: string;
  subjectRank: string;
  gradeScale: "" | "five" | "nine";
  achievementLevel: string;
  subjectAverage: string;
  standardDeviation: string;
  cohortSize: string;
};

function newScoreItem(id: number, subject = ""): ScoreItemDraft {
  return {
    id,
    subject,
    score: "",
    maxScore: "100",
    standardScore: "",
    percentile: "",
    gradeRank: "",
    subjectRank: "",
    gradeScale: "",
    achievementLevel: "",
    subjectAverage: "",
    standardDeviation: "",
    cohortSize: "",
  };
}

function FileIcon({ file }: { file: InventoryFile }) {
  const ct = file.contentType || "";
  if (ct.startsWith("image/")) return <IconImage className={styles.fileIcon} />;
  return <IconFileText className={styles.fileIcon} />;
}

function formatDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function validRank(value: string) {
  return /^[1-9]\d{0,5}$/.test(value) && Number(value) <= 100000;
}

function optionalNumber(value: string): number | undefined {
  return value.trim() === "" ? undefined : Number(value);
}

function ScoreSubmissionFrame({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded ? <div>{children}</div> : <StudentPageShell title="성적표 제출" description="시험 정보와 성적표 원본을 보내면, 선생님 확인 후 내 성적 추이에 반영됩니다." descriptionMode="help" onBack={() => window.history.back()}>{children}</StudentPageShell>;
}

type Props = { embedded?: boolean; defaults?: SurveyScoreDefaults; onSubmitted?: (file: InventoryFile) => void; onBusyChange?: (busy: boolean) => void };

export default function SubmitScorePage(props: Props = {}) {
  const { data: profile, isLoading: profileLoading, isError, refetch } = useQuery({
    queryKey: studentQueryKeys.me, queryFn: fetchMyProfile,
  });
  const [search] = useSearchParams();
  const requested = !props.embedded && parseSchoolReportPeriod(Object.fromEntries(search));
  const defaults = requested ? { ...requested, source: requested.source ?? "school_exam" as const } : props.defaults;
  if (isError) return <div role="alert">학생 정보를 확인하지 못했어요.
    <button type="button" className="stu-btn stu-btn--secondary" onClick={() => void refetch()}>다시 시도</button>
  </div>;
  return <ScoreForm key={`${profile?.id}:${JSON.stringify(defaults)}`} {...props} defaults={defaults}
    profile={profile} profileLoading={profileLoading} />;
}

function ScoreForm({ embedded = false, defaults = {}, onSubmitted, onBusyChange, profile, profileLoading }: Props & {
  profile?: Awaited<ReturnType<typeof fetchMyProfile>>; profileLoading: boolean;
}) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextItemId = useRef(2);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileRevision, setFileRevision] = useState(0);
  const [schoolRank, setSchoolRank] = useState("");
  const manualSchoolRank = useRef(false);
  const userFields = useRef(new Map<number, Set<keyof ScoreItemDraft>>());
  const jsw = useJeongseongwonProgram();
  const subject = defaults.subject ?? (jsw ? "영어" : "수학");
  const [source, setSource] = useState<StudentScoreSource>(defaults.source ?? "school_exam");
  const [academicYear, setAcademicYear] = useState(defaults.academic_year ?? CURRENT_YEAR);
  const [semester, setSemester] = useState<1 | 2>(defaults.semester ?? 1);
  const [examRound, setExamRound] = useState<StudentSchoolExamRound>(defaults.exam_round ?? "first");
  const [examName, setExamName] = useState(defaults.exam_name ?? "");
  const [examMonth, setExamMonth] = useState(defaults.exam_month ?? 6);
  const [examDate, setExamDate] = useState("");
  const [scoreItems, setScoreItems] = useState<ScoreItemDraft[]>([newScoreItem(1, subject)]);
  const [error, setError] = useState<string | null>(null);

  const ps = profile?.ps_number || "";
  const selectedStudentId = profile?.isParentReadOnly ? profile.id : undefined;
  const inventoryQueryKey = studentQueryKeys.inventory(ps, selectedStudentId);
  const {
    data: inventory,
    isLoading: inventoryLoading,
    isError: inventoryError,
    refetch: refetchInventory,
  } = useQuery({
    queryKey: inventoryQueryKey,
    queryFn: () => fetchMyInventory(ps, selectedStudentId),
    // The survey already loads and lists compatible originals for its selected student.
    enabled: !!ps && !embedded,
  });

  const recentScores = useMemo(
    () => (inventory?.files ?? [])
      .filter((file) => file.scoreSubmission || file.scoreSubmissions?.length || file.description?.includes("성적표"))
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
      .slice(0, 5),
    [inventory?.files],
  );

  const updateScoreItem = <K extends keyof ScoreItemDraft>(id: number, key: K, value: ScoreItemDraft[K]) => {
    const fields = userFields.current.get(id) ?? new Set<keyof ScoreItemDraft>();
    fields.add(key);
    userFields.current.set(id, fields);
    setScoreItems((items) => items.map((item) => item.id === id ? { ...item, [key]: value } : item));
  };

  const addScoreItem = () => {
    const id = nextItemId.current++;
    setScoreItems((items) => [...items, newScoreItem(id)]);
  };

  const removeScoreItem = (id: number) => {
    userFields.current.delete(id);
    setScoreItems((items) => items.length === 1 ? items : items.filter((item) => item.id !== id));
  };

  function replaceOriginal(file: File | null) {
    uploadMut.reset();
    setError(null);
    setSelectedFile(file);
    if (file) setFileRevision(rev => rev + 1);
    if (!selectedFile) return;

    // An edited value stays with its subject. Never carry readings across originals.
    if (!manualSchoolRank.current) setSchoolRank("");
    const retained = scoreItems.flatMap<ScoreItemDraft>(item => {
      if (!item.fromOcr) return [item];
      const fields = userFields.current.get(item.id);
      if (!fields?.size) return [];
      // A manually corrected 18/20 must not turn into 18/100 when the photo is removed.
      const defaultMax = fields.has("score") && item.maxScore !== "100" ? "" : "100";
      return [{
        ...item, fromOcr: false,
        score: fields.has("score") ? item.score : "",
        maxScore: fields.has("maxScore") ? item.maxScore : defaultMax,
        subjectRank: fields.has("subjectRank") ? item.subjectRank : "",
        gradeRank: fields.has("gradeRank") ? item.gradeRank : "",
        gradeScale: fields.has("gradeScale") || fields.has("gradeRank") ? item.gradeScale : "",
      }];
    });
    setScoreItems(retained.length ? retained : [newScoreItem(nextItemId.current++, subject)]);
  }

  function applyProposal(values: ScoreProposal, scale: ScoreItemDraft["gradeScale"]) {
    const next = [...scoreItems];
    const untouched = next.length === 1 && !defaults.subject && !next[0].score && !userFields.current.has(next[0].id);
    let used = 0;
    for (const row of values.subjects) {
      if (defaults.subject && defaults.subject !== row.subject) continue;
      let index = next.findIndex(item => item.subject.trim() === row.subject);
      if (index < 0 && untouched && used === 0) index = 0;
      if (index < 0 && next.length === 20) break;
      if (index < 0) index = next.length;
      const item = next[index] ?? newScoreItem(nextItemId.current++);
      const fields = userFields.current.get(item.id);
      const canAddGrade = row.gradeRank && scale && !item.gradeRank && (!item.gradeScale || item.gradeScale === scale);
      if (!item.score) fields?.delete("score");
      if (!item.subjectRank && row.subjectRank) fields?.delete("subjectRank");
      if (canAddGrade) {
        fields?.delete("gradeRank");
        if (!item.gradeScale) fields?.delete("gradeScale");
      }
      next[index] = {
        ...item, fromOcr: true,
        subject: item.subject.trim() === row.subject ? item.subject : row.subject,
        score: item.score || row.score,
        maxScore: fields?.has("maxScore") || (item.score && item.maxScore) ? item.maxScore : row.maxScore || item.maxScore,
        subjectRank: item.subjectRank || row.subjectRank,
        ...(canAddGrade ? { gradeScale: scale, gradeRank: row.gradeRank } : {}),
      };
      used++;
    }
    if (values.schoolRank && !schoolRank) setSchoolRank(values.schoolRank);
    setScoreItems(next);
    return used < values.subjects.length
      ? "요청한 과목과 입력 가능한 항목만 연결했어요. 빠진 값은 직접 입력해 주세요."
      : "기존 값은 유지했어요. 아래에서 원본과 점수·만점·석차를 확인한 뒤 보내세요.";
  }

  const uploadMut = useMutation({
    onMutate: () => { setError(null); onBusyChange?.(true); },
    onSettled: () => onBusyChange?.(false),
    mutationFn: async () => {
      if (!ps) throw new Error("프로필을 불러오는 중입니다.");
      if (!selectedFile) throw new Error("성적표 원본을 선택해 주세요.");
      if (schoolRank && !validRank(schoolRank)) throw new Error("전교 석차는 1~100000 사이 정수로 입력해 주세요.");
      const selectedExam = { source, academic_year: academicYear, semester, exam_round: examRound, exam_name: examName, exam_month: examMonth };
      if (embedded && Object.entries(defaults).some(([key, value]) => key === "subject" ? !scoreItems.some((item) => item.subject.trim() === value) : selectedExam[key as keyof typeof selectedExam] !== value)) {
        throw new Error("설문에서 요청한 시험 정보와 과목을 유지해 주세요. 다른 시험은 일반 성적표 제출에서 보낼 수 있습니다.");
      }
      if (source === "school_exam" && (examRound === "performance" || examRound === "other")) {
        if (!examName.trim()) throw new Error("성적표에 적힌 학교 평가명을 입력해 주세요.");
        if (!examDate) throw new Error("수행평가·기타 학교 평가는 시험일을 입력해 주세요.");
      }
      const subjects = scoreItems.map((item) => item.subject.trim().toLocaleLowerCase("ko-KR"));
      if (subjects.some((item) => !item)) throw new Error("모든 과목명을 입력해 주세요.");
      if (new Set(subjects).size !== subjects.length) throw new Error("같은 과목은 한 번만 입력해 주세요.");
      const scoreSubmissions: StudentScoreSubmissionPayload[] = scoreItems.map((item, index) => {
        const scoreNumber = Number(item.score);
        const maxScoreNumber = Number(item.maxScore);
        const prefix = scoreItems.length > 1 ? `${index + 1}번째 과목: ` : "";
        if (!item.score.trim() || !Number.isFinite(scoreNumber) || scoreNumber < 0) throw new Error(`${prefix}받은 점수를 확인해 주세요.`);
        if (item.subjectRank && (!validRank(item.subjectRank) || (item.cohortSize && Number(item.subjectRank) > Number(item.cohortSize)))) {
          throw new Error(prefix + "과목 석차는 수강자 수 이하의 양의 정수로 입력해 주세요.");
        }
        if (!Number.isFinite(maxScoreNumber) || maxScoreNumber <= 0) throw new Error(`${prefix}만점을 확인해 주세요.`);
        if (scoreNumber > maxScoreNumber) throw new Error(`${prefix}받은 점수는 만점보다 클 수 없습니다.`);
        if (source === "school_exam" && item.cohortSize && !validRank(item.cohortSize)) {
          throw new Error(prefix + "수강자 수는 1~100000 사이 정수로 입력해 주세요.");
        }
        const metrics = source === "school_exam"
          ? [item.subjectAverage, item.standardDeviation]
          : [item.standardScore, item.percentile];
        if ([item.score, item.maxScore, ...metrics].some(value => value !== "" && (
          !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 99999.99
          || Number(value) !== Number(Number(value).toFixed(2))
        ))) throw new Error(prefix + "점수와 성적 지표는 0~99999.99 사이로 소수점 둘째 자리까지 입력해 주세요.");
        if (item.gradeRank && !item.gradeScale) throw new Error(`${prefix}성적표에 적힌 등급 체계를 선택해 주세요.`);
        return {
          source,
          academicYear,
          subject: item.subject.trim(),
          score: scoreNumber,
          maxScore: maxScoreNumber,
          semester: source === "school_exam" ? semester : undefined,
          examRound: source === "school_exam" ? examRound : undefined,
          examName: source === "school_exam" && (examRound === "performance" || examRound === "other") ? examName.trim() : undefined,
          examMonth: source !== "school_exam" ? examMonth : undefined,
          examDate: examDate || undefined,
          standardScore: source !== "school_exam" ? optionalNumber(item.standardScore) : undefined,
          percentile: source !== "school_exam" ? optionalNumber(item.percentile) : undefined,
          gradeRank: optionalNumber(item.gradeRank),
          subjectRank: optionalNumber(item.subjectRank),
          schoolRank: optionalNumber(schoolRank),
          gradeScale: item.gradeScale || undefined,
          achievementLevel: source === "school_exam" && item.achievementLevel
            ? item.achievementLevel as "A" | "B" | "C" | "D" | "E"
            : undefined,
          subjectAverage: source === "school_exam" ? optionalNumber(item.subjectAverage) : undefined,
          standardDeviation: source === "school_exam" ? optionalNumber(item.standardDeviation) : undefined,
          cohortSize: source === "school_exam" ? optionalNumber(item.cohortSize) : undefined,
        };
      });
      if (selectedFile.size > MAX_SIZE_MB * 1024 * 1024) {
        throw new Error(`파일 크기는 ${MAX_SIZE_MB}MB 이하여야 합니다.`);
      }
      const sourceTitle = SOURCE_OPTIONS.find((option) => option.value === source)?.title ?? "성적";
      return uploadMyFile(ps, selectedFile, {
        displayName: selectedFile.name,
        description: `성적표 제출 · ${sourceTitle} · ${scoreItems.length}과목`,
        icon: "file-text",
        selectedStudentId,
        scoreSubmissions,
      });
    },
    onSuccess: (file) => {
      setSelectedFile(null);
      setError(null);
      setScoreItems([newScoreItem(nextItemId.current++, subject)]);
      setSchoolRank("");
      manualSchoolRank.current = false;
      userFields.current.clear();
      void qc.invalidateQueries({ queryKey: inventoryQueryKey });
      void qc.invalidateQueries({ queryKey: schoolReportKeys.all });
      onSubmitted?.(file);
      studentToast.success(onSubmitted ? "성적표를 등록했습니다. 설문 응답을 마무리해 주세요." : "성적표를 선생님께 보냈습니다.");
    },
    onError: (e: Error) => setError(extractApiError(e, "성적표를 보내지 못했어요. 연결을 확인하고 다시 시도해 주세요.")),
  });

  const handleDownload = async (file: InventoryFile) => {
    try {
      const { url } = await getMyFileUrl(file.r2Key, selectedStudentId);
      if (url) window.open(url, "_blank", "noopener");
    } catch {
      studentToast.error("성적표를 열 수 없습니다.");
    }
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.size || !["image/jpeg", "image/png", "application/pdf"].includes(file.type)) {
      replaceOriginal(null);
      setError("내용이 있는 JPG·PNG 사진이나 PDF를 선택해 주세요.");
      return;
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      replaceOriginal(null);
      setError(`파일 크기는 ${MAX_SIZE_MB}MB 이하여야 합니다.`);
      return;
    }
    replaceOriginal(file);
  };

  function chooseFile(camera: boolean) {
    const input = fileInputRef.current;
    if (!input) return;
    if (camera) input.setAttribute("capture", "environment");
    else input.removeAttribute("capture");
    input.accept = camera ? "image/jpeg,image/png" : ACCEPT;
    input.click();
  }

  const requiresDate = source === "school_exam" && (examRound === "performance" || examRound === "other");
  const canSubmit = !profileLoading
    && !!ps
    && !!selectedFile
    && scoreItems.every((item) => !!item.subject.trim() && item.score !== "" && item.maxScore !== "")
    && (!requiresDate || (!!examName.trim() && !!examDate));
  const isMock = source !== "school_exam";

  return (
    <ScoreSubmissionFrame embedded={embedded}>
      <div className={`stu-section stu-section--nested ${styles.sectionStack} ${embedded ? styles.survey : ""}`}>
        {!embedded && <div className={styles.processStrip} aria-label="성적 반영 절차">
          <strong>원본 선택</strong><span aria-hidden>→</span><strong>점수 확인</strong><span aria-hidden>→</span><strong>제출</strong><span aria-hidden>→</span><strong>선생님 확인</strong>
        </div>}

        {profileLoading && <div className="stu-muted">프로필 불러오는 중…</div>}
        {!profileLoading && profile && !ps && (
          <div role="alert" className={`${styles.alert} ${styles.alertPlain}`}>
            제출 기능을 사용할 수 없습니다. 관리자에게 문의해 주세요.
          </div>
        )}
        {(uploadMut.isError || error) && (
          <div role="alert" className={`${styles.alert} ${styles.alertDanger}`}>
            {error || (uploadMut.error instanceof Error ? uploadMut.error.message : "제출에 실패했습니다.")}
          </div>
        )}
        {uploadMut.isSuccess && (
          <div className={styles.successBanner}>
            <strong>성적표를 보냈습니다.</strong>
            <span>선생님이 원본을 확인하면 누적 성적에 반영됩니다.</span>
          </div>
        )}

        <fieldset className={styles.submission} disabled={profileLoading || !ps || uploadMut.isPending} aria-label="제출할 성적표">
            <section className={styles.formSection} aria-labelledby="score-file-title">
              <header className={styles.formHeader}>
                <span>01</span>
                <div><h2 id="score-file-title">성적표 원본을 올려주세요</h2>
                  <p>이름·시험·점수가 선명하게 보이도록 찍어 주세요. JPG, PNG, PDF 한 개 · 최대 20MB</p>
                </div>
              </header>
              <input ref={fileInputRef} type="file" accept={ACCEPT} aria-label="성적표 원본" disabled={uploadMut.isPending}
                onChange={onFileChange} className={styles.hiddenInput} />
              <div className={styles.fileActions}>
                <button type="button" className="stu-btn stu-btn--secondary" disabled={profileLoading || uploadMut.isPending} onClick={() => chooseFile(true)}>
                  <Camera size={18} aria-hidden />사진 촬영
                </button>
                <button type="button" className="stu-btn stu-btn--secondary" disabled={profileLoading || uploadMut.isPending} onClick={() => chooseFile(false)}>
                  <ImagePlus size={18} aria-hidden />{selectedFile ? "다른 파일 선택" : "성적표 선택"}
                </button>
              </div>
              {selectedFile && <>
                <div className={styles.selectedFile}>
                  <span className={styles.selectedFileName}>{selectedFile.name}<small>{formatBytes(selectedFile.size)}</small></span>
                  <button type="button" className="stu-btn stu-btn--ghost stu-btn--sm" onClick={() => replaceOriginal(null)}>파일 빼기</button>
                </div>
                <EvidenceReader key={fileRevision} file={selectedFile} disabled={uploadMut.isPending} onApply={applyProposal} />
              </>}
            </section>

            <section className={styles.formSection} aria-labelledby="score-source-title">
              <header className={styles.formHeader}>
                <span>02</span>
                <div><h2 id="score-source-title">{embedded && defaults.source
                  ? SOURCE_OPTIONS.find(option => option.value === source)?.title
                  : "어떤 시험인가요?"}</h2>
                  {!embedded && <p>시험 종류에 맞는 성적 기준을 적용합니다.</p>}</div>
              </header>
              {!(embedded && defaults.source) && <div className={styles.sourceGrid} aria-label="시험 종류">
                {SOURCE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={source === option.value}
                    data-active={source === option.value ? "true" : "false"}
                    onClick={() => {
                      if (option.value !== source) {
                        setScoreItems((items) => items.map((item) => ({
                          ...item,
                          gradeRank: "",
                          gradeScale: "",
                        })));
                      }
                      setSource(option.value);
                    }}
                  >
                    <strong>{option.title}</strong><span>{option.description}</span>
                  </button>
                ))}
              </div>}
              <div className={styles.fieldGrid}>
                <label><span>학년도</span><select className="stu-input" disabled={embedded && defaults.academic_year != null} value={academicYear} onChange={(event) => setAcademicYear(Number(event.target.value))}>{Array.from(new Set([CURRENT_YEAR + 1, CURRENT_YEAR, CURRENT_YEAR - 1, CURRENT_YEAR - 2, defaults.academic_year ?? CURRENT_YEAR])).map((year) => <option key={year} value={year}>{year}년</option>)}</select></label>
                {source === "school_exam" ? (
                  <>
                    <label><span>학기</span><select className="stu-input" disabled={embedded && defaults.semester != null} value={semester} onChange={(event) => setSemester(Number(event.target.value) as 1 | 2)}><option value={1}>1학기</option><option value={2}>2학기</option></select></label>
                    <label><span>시험</span><select data-testid="score-exam-round" className="stu-input" disabled={embedded && defaults.exam_round != null} value={examRound} onChange={(event) => { setExamRound(event.target.value as StudentSchoolExamRound); setExamName(""); }}><option value="first">1차 지필평가 (중간고사)</option><option value="second">2차 지필평가 (기말고사)</option><option value="performance">수행평가</option><option value="other">기타 학교 평가</option></select></label>
                    {(examRound === "performance" || examRound === "other") && <label><span>성적표 기재 시험명</span><input data-testid="score-exam-name" className="stu-input" disabled={embedded && defaults.exam_name != null} value={examName} maxLength={80} onChange={(event) => setExamName(event.target.value)} placeholder={jsw ? "예: 영어 발표 수행평가" : "예: 수학 주제탐구 수행평가"} /></label>}
                  </>
                ) : (
                  <label><span>시험 월</span><select data-testid="score-exam-month" className="stu-input" disabled={embedded && defaults.exam_month != null} value={examMonth} onChange={(event) => setExamMonth(Number(event.target.value))}>{Array.from({ length: 12 }, (_, index) => index + 1).map((month) => <option key={month} value={month}>{month}월</option>)}</select>{source === "kice_mock" && <small className={styles.fieldHint}>공식 시행 월은 바뀔 수 있어 성적표에 적힌 월을 선택해 주세요.</small>}</label>
                )}
                <label className={styles.examDate}>
                  <span>시험일 <em>{requiresDate ? "필수" : "선택"}</em></span>
                  <input className="stu-input" type="date" required={requiresDate} value={examDate}
                    onChange={event => setExamDate(event.target.value)} />
                </label>
              </div>
            </section>

            <section className={styles.formSection} aria-labelledby="score-value-title">
              <header className={styles.formHeader}>
                <span>03</span>
                <div><h2 id="score-value-title">성적을 알려주세요</h2><p>원본과 비교할 수 있도록 성적표에 적힌 값을 입력합니다.</p></div>
              </header>
              <div className={styles.fieldGrid}>
                <label><span>전교 석차 <em>선택</em></span>
                  <input className="stu-input" inputMode="numeric" maxLength={6} value={schoolRank}
                    onChange={event => { manualSchoolRank.current = !!event.target.value; setSchoolRank(event.target.value); }} placeholder="표시된 경우만" />
                </label>
              </div>
              <datalist id="score-subjects">{SUBJECTS.map((item) => <option key={item} value={item} />)}</datalist>
              <div className={styles.scoreItems}>
                {scoreItems.map((item, index) => (
                  <article key={item.id} className={styles.scoreItem} data-testid="score-item">
                    <header className={styles.scoreItemHeader}>
                      <span><strong>{scoreItems.length === 1 ? "과목 성적" : `${index + 1}번째 과목`}</strong><small>성적표에 기재된 값만 입력</small></span>
                      {scoreItems.length > 1 && <button type="button" className="stu-btn stu-btn--ghost stu-btn--sm" onClick={() => removeScoreItem(item.id)}>과목 삭제</button>}
                    </header>
                    <div className={styles.fieldGrid}>
                      <label><span>과목</span><input className="stu-input" list="score-subjects" value={item.subject} maxLength={50} onChange={(event) => updateScoreItem(item.id, "subject", event.target.value)} placeholder={jsw ? "예: 영어" : "예: 수학"} /></label>
                      <label><span>받은 점수</span><input className="stu-input" type="number" min="0" step="0.01" value={item.score} onChange={(event) => updateScoreItem(item.id, "score", event.target.value)} inputMode="decimal" placeholder="예: 88" /></label>
                      <label><span>만점</span><input className="stu-input" type="number" min="0.01" step="0.01" value={item.maxScore} onChange={(event) => updateScoreItem(item.id, "maxScore", event.target.value)} inputMode="decimal" /></label>
                      <label><span>등급 체계 <em>성적표 기재값</em></span><select data-testid="score-grade-scale" className="stu-input" value={item.gradeScale} onChange={(event) => { updateScoreItem(item.id, "gradeScale", event.target.value as "" | "five" | "nine"); updateScoreItem(item.id, "gradeRank", ""); }}><option value="">등급 없음</option><option value="five">5등급제</option><option value="nine">9등급제</option></select></label>
                      <label><span>등급 <em>선택</em></span><select data-testid="score-grade-rank" className="stu-input" value={item.gradeRank} disabled={!item.gradeScale} onChange={(event) => updateScoreItem(item.id, "gradeRank", event.target.value)}><option value="">{!item.gradeScale ? "등급 체계를 먼저 선택" : "입력 안 함"}</option>{Array.from({ length: item.gradeScale === "five" ? 5 : 9 }, (_, rankIndex) => rankIndex + 1).map((rank) => <option key={rank} value={rank}>{rank}등급</option>)}</select></label>
                      <label><span>과목 석차 <em>선택</em></span>
                        <input className="stu-input" inputMode="numeric" maxLength={6} value={item.subjectRank}
                          onChange={event => updateScoreItem(item.id, "subjectRank", event.target.value)} placeholder="표시된 경우만" />
                      </label>
                    </div>
                    <details className={styles.optionalMetrics}>
                      <summary>성적표의 상세 지표 입력 <span>선택</span></summary>
                      <p>원본에 적혀 있는 항목만 입력하면 됩니다.</p>
                      <div className={styles.fieldGrid}>
                        {source === "school_exam" && <label><span>성취도 <em>선택</em></span><select className="stu-input" value={item.achievementLevel} onChange={(event) => updateScoreItem(item.id, "achievementLevel", event.target.value)}><option value="">입력 안 함</option>{["A", "B", "C", "D", "E"].map((level) => <option key={level} value={level}>{level}</option>)}</select></label>}
                        {source === "school_exam" && <label><span>과목 평균 <em>선택</em></span><input className="stu-input" type="number" min="0" step="0.01" value={item.subjectAverage} onChange={(event) => updateScoreItem(item.id, "subjectAverage", event.target.value)} inputMode="decimal" /></label>}
                        {source === "school_exam" && <label><span>표준편차 <em>선택</em></span><input className="stu-input" type="number" min="0" step="0.01" value={item.standardDeviation} onChange={(event) => updateScoreItem(item.id, "standardDeviation", event.target.value)} inputMode="decimal" /></label>}
                        {source === "school_exam" && <label><span>수강자 수 <em>선택</em></span><input className="stu-input" type="number" min="1" step="1" value={item.cohortSize} onChange={(event) => updateScoreItem(item.id, "cohortSize", event.target.value)} inputMode="numeric" /></label>}
                        {isMock && <label><span>표준점수 <em>선택</em></span><input className="stu-input" type="number" min="0" step="0.01" value={item.standardScore} onChange={(event) => updateScoreItem(item.id, "standardScore", event.target.value)} inputMode="decimal" /></label>}
                        {isMock && <label><span>백분위 <em>선택</em></span><input className="stu-input" type="number" min="0" max="100" step="0.01" value={item.percentile} onChange={(event) => updateScoreItem(item.id, "percentile", event.target.value)} inputMode="decimal" /></label>}
                      </div>
                    </details>
                  </article>
                ))}
              </div>
              <button type="button" className={`stu-btn stu-btn--secondary ${styles.addSubjectButton}`} onClick={addScoreItem} disabled={scoreItems.length >= 20}>+ 같은 성적표의 과목 추가</button>
            </section>


            <button type="button" disabled={!canSubmit || uploadMut.isPending} onClick={() => uploadMut.mutate()} className={`stu-btn stu-btn--primary ${styles.submitButton}`}>
              {uploadMut.isPending ? "성적표 보내는 중…" : "성적표 보내기"}
            </button>
        </fieldset>

        {!embedded && <section className={styles.recent} aria-labelledby="recent-score-title">
          <div className={styles.recentTitle}><h2 id="recent-score-title">최근 제출</h2><span>확인된 성적만 통계에 반영됩니다.</span></div>
          {inventoryLoading ? (
            <div className={styles.recentEmpty}>최근 제출을 불러오는 중…</div>
          ) : inventoryError ? (
            <div className={styles.recentEmpty}>최근 제출을 불러오지 못했습니다.<button type="button" className="stu-btn stu-btn--ghost stu-btn--sm" onClick={() => { void refetchInventory(); }}>다시 시도</button></div>
          ) : recentScores.length === 0 ? (
            <div className={styles.recentEmpty}>아직 제출한 성적표가 없습니다.</div>
          ) : (
            <div className={styles.recentList}>
              {recentScores.map((file) => {
                const submissions = file.scoreSubmissions?.length
                  ? file.scoreSubmissions
                  : file.scoreSubmission
                    ? [file.scoreSubmission]
                    : [];
                const submission = submissions[0];
                const status = submission ? STATUS_COPY[submission.status] : null;
                const mixed = submissions.some(row => row.status !== submission.status);
                return (
                  <article key={file.id} className={styles.recentItem}>
                    <FileIcon file={file} />
                    <span className={styles.fileName}>
                      <strong>{submission?.label || file.displayName || file.name}</strong>
                      <small>{submission
                        ? submissions.length > 1
                          ? `${submissions.map((item) => item.subject).join(" · ")} · ${submissions.length}과목`
                          : `${submission.subject} · ${submission.score}/${submission.max_score}점`
                        : file.displayName || file.name}</small>
                    </span>
                    {mixed ? (
                      <details className={styles.subjectStates}>
                        <summary>과목별 반영 상태</summary>
                        {submissions.map(row => (
                          <div key={row.id}>{row.subject} · {STATUS_COPY[row.status].label}
                            {row.review_note && <small>{richHtmlToPlainText(row.review_note)}</small>}
                          </div>
                        ))}
                      </details>
                    ) : status && <span className={styles.statusBadge} data-status={submission?.status}><strong>{status.label}</strong><small>{richHtmlToPlainText(submission?.review_note) || status.description}</small></span>}
                    <span className={styles.fileMeta}>{formatDate(file.createdAt)}</span>
                    <button type="button" className={`stu-btn stu-btn--ghost stu-btn--sm ${styles.iconButton}`} onClick={() => handleDownload(file)} title="성적표 원본 보기" aria-label="성적표 원본 보기">
                      <IconDownload className={styles.downloadIcon} />
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>}
      </div>
    </ScoreSubmissionFrame>
  );
}
