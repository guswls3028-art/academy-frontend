import { useEffect, useState } from "react";
import { clinicNow } from "./clinicTimeRange";

/** Refresh date discovery and ongoing-session labels while a clinic page stays open. */
export function useClinicClock() {
  const [now, setNow] = useState(clinicNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(clinicNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
