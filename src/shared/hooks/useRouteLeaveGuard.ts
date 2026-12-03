import { useContext, useEffect } from 'react';
import { UNSAFE_NavigationContext, type To } from 'react-router';

/** Guard a dirty form on links, replacements and browser Back under BrowserRouter. */
export function useRouteLeaveGuard(active: boolean, stays: (to: To) => boolean, approve: () => boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  useEffect(() => {
    if (!active) return;
    const originalPush = navigator.push;
    const originalReplace = navigator.replace;
    let currentIndex = Number(window.history.state?.idx ?? 0);
    let restoring = false;
    const push: typeof navigator.push = (...args) => {
      if (!stays(args[0]) && !approve()) return;
      originalPush.apply(navigator, args);
      currentIndex = Number(window.history.state?.idx ?? currentIndex);
    };
    const replace: typeof navigator.replace = (...args) => {
      if (!stays(args[0]) && !approve()) return;
      originalReplace.apply(navigator, args);
      currentIndex = Number(window.history.state?.idx ?? currentIndex);
    };
    const pop = (event: PopStateEvent) => {
      const nextIndex = Number(event.state?.idx ?? currentIndex);
      if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
      if (!stays(window.location.pathname) && !approve()) {
        event.stopImmediatePropagation();
        restoring = true;
        window.history.go(currentIndex - nextIndex);
        return;
      }
      currentIndex = nextIndex;
    };
    navigator.push = push;
    navigator.replace = replace;
    window.addEventListener('popstate', pop, true);
    return () => {
      if (navigator.push === push) navigator.push = originalPush;
      if (navigator.replace === replace) navigator.replace = originalReplace;
      window.removeEventListener('popstate', pop, true);
    };
  }, [active, approve, stays, navigator]);
}
