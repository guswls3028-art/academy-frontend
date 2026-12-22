/**
 * PATH: src/features/exams/pages/ExamExplorerPage.tsx
 * 시험 — 좌(폴더 트리) | 우(탐색 영역)
 * 탭은 DomainLayout SSOT로 ExamDomainLayout에서 제공.
 */

import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { FilePlus, ClipboardList, FileCheck } from "lucide-react";
import { Button, EmptyState } from "@/shared/ui/ds";
import Breadcrumb from "@/shared/ui/navigation/PathBreadcrumb";
import SessionExplorerTree from "@/shared/ui/domain/SessionExplorerTree";
import { useSessionExplorer } from "@/shared/ui/domain/useSessionExplorer";
import { fetchExams } from "../api/exams.api";
import { buildAssessmentSearch } from "@/shared/lib/assessmentQueryParams";
import { adminExamsQueryKeys } from "../queryKeys";
import panelStyles from "@/shared/ui/domain/PanelWithTreeLayout.module.css";
import styles from "../components/ExamExplorer.module.css";

function formatDate(s: string | null): string {
  if (!s) return "—";
  try {
    return new Date(s).toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    return "—";
  }
}

export default function ExamExplorerPage() {
  const navigate = useNavigate();
  const tree = useSessionExplorer("시험", adminExamsQueryKeys.adminExamsLectures, adminExamsQueryKeys.lectureSessionsAll);
  const selectedSession = tree.selection;
  const selectedSessionId = selectedSession?.session.id ?? null;

  const {
    data: exams = [],
    isLoading: examsLoading,
    isError: examsError,
    refetch: refetchExams,
  } = useQuery({
    queryKey: adminExamsQueryKeys.adminExamsForSession(selectedSessionId),
    queryFn: () => fetchExams({ session_id: selectedSessionId! }),
    enabled: Number.isFinite(selectedSessionId),
  });

  return (
    <div className={`${panelStyles.root} ${panelStyles.explorer}`}>
      <div className={panelStyles.toolbar}>
        <Breadcrumb path={tree.path} onSelect={tree.select} />
        <div className={panelStyles.actions}>
          <Button intent="primary" size="sm" onClick={() => navigate("/workspace/lectures")}>
            강의 목록
          </Button>
        </div>
      </div>
      <div className={panelStyles.body}>
        <aside data-guide="exams-tree" className={panelStyles.tree}>
          <div className={panelStyles.treeScroll}>
            {tree.loading ? (
              <div className={panelStyles.placeholder}>
                <p className={panelStyles.placeholderTitle}>불러오는 중…</p>
              </div>
            ) : tree.failed ? (
              <EmptyState
                scope="panel"
                tone="error"
                title="강의·차시를 불러올 수 없습니다"
                actions={
                  <Button
                    intent="secondary"
                    size="sm"
                    onClick={tree.retry}
                  >
                    다시 시도
                  </Button>
                }
              />
            ) : tree.groups.length === 0 ? (
              <div className={panelStyles.placeholder}>
                <p className={panelStyles.placeholderTitle}>강의가 없습니다</p>
                <p className={panelStyles.placeholderDesc}>
                  강의를 만든 뒤 차시를 추가하면 여기에 표시됩니다.
                </p>
              </div>
            ) : (
              <SessionExplorerTree lectures={tree.groups} selected={selectedSessionId?.toString() ?? null} onSelect={tree.select} />
            )}
          </div>
        </aside>

        <div className={panelStyles.gridWrap}>
          {tree.loading || tree.failed ? null : !selectedSessionId ? (
            <div className={panelStyles.placeholder}>
              <ClipboardList size={28} aria-hidden />
              <p className={panelStyles.placeholderTitle}>
                {tree.requested ? "선택한 차시를 찾을 수 없습니다" : "등록된 차시가 없습니다"}
              </p>
              <p className={panelStyles.placeholderDesc}>다른 차시를 선택하거나 강의 목록에서 차시를 확인하세요.</p>
            </div>
          ) : examsLoading ? (
            <div className={panelStyles.placeholder}>
              <p className={panelStyles.placeholderTitle}>시험 목록 불러오는 중…</p>
            </div>
          ) : examsError ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <EmptyState
                scope="panel"
                tone="error"
                title="시험 목록을 불러올 수 없습니다"
                actions={<Button intent="secondary" size="sm" onClick={() => refetchExams()}>다시 시도</Button>}
              />
            </div>
          ) : exams.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <EmptyState
                scope="panel"
                tone="empty"
                title="이 차시에 시험이 없습니다"
                description="차시 시험을 추가하면 학생이 응시할 수 있습니다."
                actions={
                  selectedSession && (
                    <Button
                      intent="primary"
                      size="sm"
                      onClick={() =>
                        navigate(
                          `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams`
                        )
                      }
                    >
                      차시 시험 만들기
                    </Button>
                  )
                }
              />
            </div>
          ) : (
            <div className={styles.listWrap}>
              <div className={styles.listHeader}>
                <span className={styles.listCount}>{exams.length}건</span>
                {selectedSession && (
                  <Button
                    intent="primary"
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams`
                      )
                    }
                  >
                    시험 관리
                  </Button>
                )}
              </div>
              <div className={styles.list}>
                {exams.map((e) => {
                  return (
                    <div
                      key={e.id}
                      className={styles.listItem}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        selectedSession &&
                        navigate(
                          `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams${buildAssessmentSearch("exam", e.id)}`
                        )
                      }
                      onKeyDown={(event) => {
                        if (!selectedSession || (event.key !== "Enter" && event.key !== " ")) return;
                        event.preventDefault();
                        navigate(
                          `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams${buildAssessmentSearch("exam", e.id)}`
                        );
                      }}
                    >
                      <div className={styles.listItemIcon} data-tone="primary">
                        <FileCheck size={20} />
                      </div>
                      <div className={styles.listItemBody}>
                        <div className={styles.listItemTitle}>{e.title || "—"}</div>
                        <div className={styles.listItemMeta}>
                          {e.subject && <span>{e.subject}</span>}
                          <span className={styles.metaDot} aria-hidden>·</span>
                          <span>만점 {e.max_score}</span>
                          {e.pass_score > 0 && (
                            <>
                              <span className={styles.metaDot} aria-hidden>·</span>
                              <span>합격 {e.pass_score}점</span>
                            </>
                          )}
                          <span className={styles.metaDot} aria-hidden>·</span>
                          <span>{formatDate(e.created_at)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {selectedSession && (
                  <div
                    data-guide="exams-add"
                    className={styles.listItemAdd}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      navigate(
                        `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams`
                      )
                    }
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      navigate(
                        `/workspace/lectures/${selectedSession.lecture.id}/sessions/${selectedSession.session.id}/exams`
                      );
                    }}
                  >
                    <FilePlus size={18} />
                    <span>시험 추가</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
