import { lazy, Suspense } from "react";
import useAuth from "@/auth/hooks/useAuth";

const LandingRoleActions = lazy(() => import("./LandingRoleActions"));

export default function LandingRoleFab() {
  const { user } = useAuth();
  return user ? <Suspense fallback={null}><LandingRoleActions /></Suspense> : null;
}
