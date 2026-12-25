import { useEffect, useState } from "react";

/** Tick only while a time label is visible. A resumed tab uses wall time immediately. */
export function useVisibleNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    let timer: number | undefined;
    const tick = () => setNow(Date.now());
    const sync = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      tick();
      timer = window.setInterval(tick, 1000);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [running]);
  return now;
}
