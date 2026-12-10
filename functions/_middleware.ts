import manifest from "../generated/asset-access.json";
import { assetAccess } from "../edge/asset-access.mjs";
import { assetAuthority } from "../edge/asset-authority.mjs";

interface Env {
  ASSETS: Fetcher;
  ACADEMY_APP_ASSET_SIGNING_KEY?: string;
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const options = assetAuthority({
    secret: context.env.ACADEMY_APP_ASSET_SIGNING_KEY,
    asset: (request: Request) => context.env.ASSETS.fetch(request),
  });
  const guarded = await assetAccess(context.request, manifest, options);
  if (guarded) return guarded;
  const response = await context.next();
  const path = new URL(context.request.url).pathname;
  if (
    response.status === 200 &&
    (manifest as Record<string, number>)[path] & 1
  ) {
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return result;
  }
  return response;
};
