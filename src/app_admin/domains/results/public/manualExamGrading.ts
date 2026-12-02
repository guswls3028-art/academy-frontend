/** Manual grading reads and cache identity used by the exam workspace. */
export { fetchManualGradeSheet } from "../api/manualExamGrading";
export { adminResultsQueryKeys } from "../queryKeys";
export type { ManualExamGradingGridHandle } from "../components/ManualExamGradingGrid";
export const loadManualExamGradingGrid = () => import("../components/ManualExamGradingGrid");
