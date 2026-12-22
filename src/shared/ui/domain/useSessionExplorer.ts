import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  fetchAllSessions,
  fetchLectures,
  sortSessionsByDisplayOrder,
  type Lecture,
  type Session,
} from "@/shared/api/contracts/sessions";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import type { PathCrumb } from "@/shared/ui/navigation/PathBreadcrumb";

export type ExplorerLecture = Lecture & { sessions: Session[] };

export function useSessionExplorer(
  root: string,
  lecturesKey: readonly unknown[],
  sessionsKey: readonly unknown[],
  hideSystem = false,
) {
  const [params, setParams] = useSearchParams();
  const lectures = useQuery({
    queryKey: lecturesKey,
    queryFn: () => fetchLectures({ is_active: undefined }),
  });
  const sessions = useQuery({
    queryKey: sessionsKey,
    queryFn: fetchAllSessions,
    staleTime: 60_000,
  });
  const loading = lectures.isLoading || sessions.isLoading;
  const failed = lectures.isError || sessions.isError;
  const groups = useMemo<ExplorerLecture[]>(() => {
    if (failed || !lectures.data || !sessions.data) return [];
    const grouped = new Map<number, Session[]>();
    for (const session of sessions.data) {
      const group = grouped.get(session.lecture) ?? [];
      group.push(session);
      grouped.set(session.lecture, group);
    }
    return lectures.data.filter((lecture) => !hideSystem || !lecture.is_system).map((lecture) => ({
      ...lecture,
      sessions: sortSessionsByDisplayOrder(grouped.get(lecture.id) ?? []),
    }));
  }, [lectures.data, sessions.data, failed, hideSystem]);

  // Resolve against the current user's list before querying any detail endpoint.
  const [initial, setInitial] = useState<string | null>(null);
  const requested = params.get("tree") ?? initial;
  const selection = useMemo(() => {
    for (const lecture of groups) {
      const session = requested === null
        ? lecture.sessions[0]
        : lecture.sessions.find((item) => String(item.id) === requested);
      if (session) return { lecture, session };
    }
    return null;
  }, [groups, requested]);

  // A background list refresh must not move an open action to another session.
  const selectedId = selection?.session.id;
  useEffect(() => {
    if (requested == null && selectedId != null) setInitial(String(selectedId));
  }, [requested, selectedId]);

  const path: PathCrumb[] = [{ id: null, name: root }];
  if (selection) {
    const { lecture, session } = selection;
    path.push({ id: "lecture", name: lecture.title || lecture.name || "강의" });
    path.push({ id: String(session.id), name: formatSessionBlockLabel(session) });
  }

  function select(value: string | number | null) {
    const next = new URLSearchParams(params);
    if (value == null) setInitial(null);
    const target = value === "lecture" ? selection?.lecture.sessions[0]?.id : value;
    if (target == null) next.delete("tree");
    else next.set("tree", String(target));
    setParams(next, { replace: true });
  }
  function retry() {
    void Promise.all([lectures.refetch(), sessions.refetch()]);
  }

  return { groups, selection, requested, path, select, retry, loading, failed };
}
