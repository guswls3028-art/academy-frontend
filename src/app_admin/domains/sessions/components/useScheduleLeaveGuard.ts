import { useCallback } from 'react';
import type { To } from 'react-router';
import { useRouteLeaveGuard } from '@/shared/hooks/useRouteLeaveGuard';

export function useScheduleLeaveGuard(lectureId: number, sessionId: number, dirty: boolean, busy: boolean) {
  const prefix = `/workspace/lectures/${lectureId}/sessions/${sessionId}`;
  const stays = useCallback((to: To) => {
    const pathname = typeof to === 'string' ? new URL(to, window.location.href).pathname : to.pathname ?? window.location.pathname;
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  }, [prefix]);
  const approve = useCallback(() => !busy && window.confirm('저장하지 않은 수업일 설정이 있습니다. 작성 내용을 버리고 이동할까요?'), [busy]);
  useRouteLeaveGuard(dirty || busy, stays, approve);
}
