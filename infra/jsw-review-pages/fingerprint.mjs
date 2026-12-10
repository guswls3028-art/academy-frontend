import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const dist = path.resolve(process.argv[2] ?? "dist");
const entries = [];
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (entry.isSymbolicLink()) throw new Error("Unexpected symlink in the review upload");
  if (entry.isFile()) entries.push(path.relative(dist, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
}
if (!entries.includes("_worker.js") || !entries.includes("_routes.json")) throw new Error("Incomplete review upload");
const digest = createHash("sha256");
for (const entry of entries.sort()) {
  const content = createHash("sha256").update(readFileSync(path.join(dist, entry))).digest("hex");
  digest.update(entry + "\0" + content + "\n");
}
console.log(digest.digest("hex"));
