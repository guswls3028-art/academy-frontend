import AppearanceSettings from "@/shared/theme/AppearanceSettings";
import StudentHomeSettings from "./StudentHomeSettings";

export default function AppearancePage() {
  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold">테마</h1>
      <StudentHomeSettings />
      <AppearanceSettings />
    </div>
  );
}
