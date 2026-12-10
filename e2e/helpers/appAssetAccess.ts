import { readFileSync } from "node:fs";
import type { APIRequestContext } from "@playwright/test";
import { expect } from "../fixtures/strictTest";

export function appScreenFiles(manifestPath: string, base: string) {
  const manifest: Record<string, number> = JSON.parse(readFileSync(manifestPath, "utf8"));
  function screen(name: string, mask: number) {
    const file = Object.keys(manifest).find((key) =>
      key.startsWith("/assets/" + name + "-") && key.endsWith(".js") && manifest[key] === mask,
    );
    if (!file) throw new Error("Missing built screen for " + name);
    return new URL(file, base).href;
  }
  return { admin: screen("AdminRouter", 2), student: screen("StudentRouter", 4) };
}

export async function verifyRoleScreenFiles(
  request: APIRequestContext, files: ReturnType<typeof appScreenFiles>, role: "admin" | "student",
) {
  const own = await request.get(files[role], { maxRedirects: 0 });
  expect(own.status()).toBe(200);
  expect(own.headers()["content-type"]).toMatch(/javascript/);
  expect(own.headers()["cache-control"]).toContain("no-store");
  const other = await request.get(files[role === "admin" ? "student" : "admin"], { maxRedirects: 0 });
  expect(other.status()).toBe(403);
  expect(other.headers()["cache-control"]).toContain("no-store");
}
