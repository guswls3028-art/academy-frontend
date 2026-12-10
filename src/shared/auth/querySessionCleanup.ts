import type { QueryClient } from "@tanstack/react-query";

// A feature registers its in-memory work only after the feature has loaded.
const cleanups = new WeakMap<QueryClient, Set<(client: QueryClient) => void>>();

export function onQuerySessionClear(client: QueryClient, cleanup: (client: QueryClient) => void) {
  const callbacks = cleanups.get(client) ?? new Set();
  callbacks.add(cleanup);
  cleanups.set(client, callbacks);
}

export function clearQuerySession(client: QueryClient) {
  const callbacks = cleanups.get(client);
  cleanups.delete(client);
  callbacks?.forEach((cleanup) => cleanup(client));
}
