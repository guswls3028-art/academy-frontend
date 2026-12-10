import { onRequestGet } from "../../functions/[[path]]";
import manifest from "../../generated/asset-access.json";
import { reviewPages } from "./gate.mjs";

export default reviewPages({
  async fetch(request: Request, env: { ASSETS: Fetcher }) {
    const head = request.method === "HEAD";
    const get = head ? new Request(request.url, { headers: request.headers }) : request;
    const response = await onRequestGet({ request: get, env } as Parameters<typeof onRequestGet>[0]);
    if (!head) return response;
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  },
}, manifest);
