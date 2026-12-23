import { useEffect, useState } from "react";
import { academyDate } from "@/shared/utils/localDate";

const zone = { timeZone: "Asia/Seoul" };
const label = new Intl.DateTimeFormat("ko-KR", { ...zone, month: "long", day: "numeric", weekday: "long" });
const clock = new Intl.DateTimeFormat("en-GB", { ...zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function useAcademyDay() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const delay = () => 60_000 - Date.now() % 60_000;
    const tick = () => {
      refresh();
      timer = window.setTimeout(tick, delay());
    };
    let timer = window.setTimeout(tick, delay());
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { day: academyDate(now), dayLabel: label.format(now), time: clock.format(now) };
}
