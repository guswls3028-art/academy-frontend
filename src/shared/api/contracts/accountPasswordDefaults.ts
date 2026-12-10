import api from "@/shared/api/axios";
import type { AccountPasswordPolicy } from "./students";

export async function fetchAccountPasswordSettings(): Promise<AccountPasswordPolicy> {
  return (await api.get("/students/account-password-settings/")).data;
}
