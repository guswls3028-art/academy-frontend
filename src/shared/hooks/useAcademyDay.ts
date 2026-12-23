import { useEffect, useState } from "react";

const zone = { timeZone: "Asia/Seoul" };
const calendar = new Intl.DateTimeFormat("en-CA", zone);
const label = new Intl.DateTimeFormat("ko-KR", { ...zone, month: "long", day: "numeric", weekday: "long" });
const clock = new Intl.DateTimeFormat("en-GB", { ...zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function useAcademyDay() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { day: calendar.format(now), dayLabel: label.format(now), time: clock.format(now) };
}
