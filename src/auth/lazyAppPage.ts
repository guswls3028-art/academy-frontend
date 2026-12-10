import { ensureAppAssetAccess } from "./assetSession";
import { lazyWithRetry } from "@/shared/utils/lazyWithRetry";

// A suspended tab can resume directly into a new route before its renewal timer fires.
export function lazyAppPage(factory: Parameters<typeof lazyWithRetry>[0]) {
  return lazyWithRetry(async () => {
    await ensureAppAssetAccess();
    return factory();
  });
}
