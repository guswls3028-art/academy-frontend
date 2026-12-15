import { useState } from "react";
import { useSearchParams } from "react-router";
import type { SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import { currentSchoolReportPeriod, parseSchoolReportPeriod, schoolReportParams } from "./period";

export function useReportPeriod(mobileTab = false) {
  const [params, setParams] = useSearchParams();
  // The router can defer navigation. Keep rapid year → exam changes in the same input state.
  const [period, setPeriod] = useState<SchoolReportPeriod>(() =>
    parseSchoolReportPeriod(Object.fromEntries(params)) ?? currentSchoolReportPeriod());
  function changePeriod(next: SchoolReportPeriod) {
    setPeriod(next);
    setParams({ ...(mobileTab ? { tab: "school-report" } : {}), ...schoolReportParams(next) }, { replace: true });
  }
  return [period, changePeriod] as const;
}
