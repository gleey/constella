/**
 * Bound memory used by Node's built-in fetch (undici).
 *
 * Undici's global Agent keeps one connection-pool client per origin for the
 * lifetime of the process. Catalog-wide wiki resolution probes thousands of
 * unique Fandom subdomains (wildcard DNS answers 404 for every guess), so the
 * pool alone grows to hundreds of MB and OOMs the 887 MB production VM
 * (batch11/12/29). Replacing the global dispatcher drops all idle clients.
 *
 * ponytail: relies on undici's well-known global symbol (no `undici` dep in
 * package.json). If Node ever renames it, swap to `undici`'s setGlobalDispatcher
 * with a fresh Agent; the try/catch keeps this a safe no-op meanwhile.
 */
const UNDICI_GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");

interface DispatcherLike {
  constructor?: new () => unknown;
  destroy?: () => unknown;
  close?: () => Promise<unknown>;
}

/** Drop all pooled HTTP clients. Call only when no fetch is in flight. */
export function resetFetchPool(): void {
  const g = globalThis as unknown as Record<symbol, DispatcherLike | undefined>;
  const old = g[UNDICI_GLOBAL_DISPATCHER];
  if (!old?.constructor) return;
  try {
    g[UNDICI_GLOBAL_DISPATCHER] = new old.constructor() as DispatcherLike;
    if (typeof old.destroy === "function") old.destroy();
    else void old.close?.().catch(() => {});
  } catch {
    // Unknown runtime/dispatcher shape: leave the existing pool untouched.
  }
}
