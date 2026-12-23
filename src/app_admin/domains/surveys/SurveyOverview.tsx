import { BookOpen, ChartColumn, ChevronRight, ListChecks } from "lucide-react";
import { Link } from "react-router";
import { Badge, ICON } from "@/shared/ui/ds";
import { SURVEY_KIND_LABEL, SURVEY_STATUS_LABEL, surveyDate, type Survey, type SurveyStatistics } from "@/shared/api/surveys";
import ui from "./SurveyWorkspace.module.css";

const icons = { general: ListChecks, school_score: ChartColumn, memo: BookOpen };
const percent = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });

function Rate({ survey }: { survey: Survey }) {
  const total = survey.target_count;
  if (survey.status === "draft") return <span className={ui.subtle}>배포 전</span>;
  if (!total) return <span className={ui.subtle}>{total === 0 ? "대상 없음" : "대상 수 미확인"}</span>;
  return (
    <div className={ui.rate}>
      <div><b>{survey.response_count.toLocaleString("ko-KR")}</b> / {total.toLocaleString("ko-KR")}명
        <strong>{percent.format(survey.response_count / total)}</strong>
      </div>
      <progress max={total} value={survey.response_count} aria-label={survey.title + " 응답률"} />
    </div>
  );
}

export function SurveyList({ surveys }: { surveys: Survey[] }) {
  return (
    <div className={ui.list}>
      <div className={ui.labels} aria-hidden="true">
        <span>설문</span><span>상태</span><span>응답 현황</span><span>마감 일시</span>
      </div>
      {surveys.map(survey => {
        const Symbol = icons[survey.kind];
        return (
          <Link className={ui.entry} key={survey.id} to={`/workspace/students/surveys/${survey.id}`}>
            <div className={ui.name}>
              <span data-kind={survey.kind}><Symbol size={ICON.md} aria-hidden /></span>
              <div><strong>{survey.title}</strong><small>{SURVEY_KIND_LABEL[survey.kind]}</small></div>
            </div>
            <div className={ui.badge}><Badge size="md" tone={survey.status === "open" ? "success" : survey.status === "closed" ? "muted" : "info"}>
              {SURVEY_STATUS_LABEL[survey.status]}
            </Badge></div>
            <Rate survey={survey} />
            <span className={ui.due}>{survey.status === "closed" && !survey.closes_at ? "—" : surveyDate(survey.closes_at)}</span>
            <ChevronRight size={ICON.sm} aria-hidden />
          </Link>
        );
      })}
    </div>
  );
}

export function ResponseSummary({ survey }: { survey: Survey }) {
  const remaining = survey.response_limit == null ? null : Math.max(0, survey.response_limit - survey.response_count);
  return (
    <div className={ui.summary}>
      <div>
        <h2>응답 현황</h2>
        <Rate survey={survey} />
      </div>
      {survey.target_count != null && <div>
        <span>미응답</span><strong>{(survey.target_count - survey.response_count).toLocaleString("ko-KR")}명</strong>
      </div>}
      {remaining != null && <div>
        <span>정원 {survey.response_limit}명</span><strong>{remaining ? `잔여 ${remaining}명` : "정원 마감"}</strong>
      </div>}
    </div>
  );
}

export function ChoiceStatistics({ data }: { data: SurveyStatistics }) {
  if (!data.questions.length) return <p className={ui.subtle}>선택형 질문이 없습니다. 학생별 답변에서 내용을 확인하세요.</p>;
  return (
    <div className={ui.charts}>
      <p>전체 응답자 {data.response_count}명 기준입니다. 여러 개를 고르는 질문은 합계가 100%를 넘을 수 있습니다.</p>
      {data.questions.map(question => (
        <section key={question.id}>
          <h3>{question.label}</h3>
          {question.options.map(option => (
            <div className={ui.option} key={option.label}>
              <span>{option.label}</span>
              <progress aria-label={option.label} value={option.count} max={Math.max(data.response_count, 1)} />
              <strong>{option.count}명</strong>
              <span>{data.response_count ? percent.format(option.count / data.response_count) : "—"}</span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
