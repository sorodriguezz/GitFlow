import { useEffect, useState } from "react";

const KEPT = 40;
const cache = new Map<string, Promise<unknown>>();

/** Asks once for what several parts of the window show at the same time. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const known = cache.get(key) as Promise<T> | undefined;
  if (known) {
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const asked = load();
  cache.set(key, asked);
  // A failure is not an answer: the next one that asks tries again.
  asked.catch(() => cache.get(key) === asked && cache.delete(key));
  if (cache.size > KEPT) cache.delete(cache.keys().next().value!);
  return asked;
}

export interface Loaded<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
}

/**
 * What `load` gives for `key`, asked again when it changes. While `scope` is the same, what there was
 * stays on screen until the new one comes; with another, it goes at once: it was about something else.
 */
export function useLoaded<T>(scope: string | null, key: string, load: () => Promise<T>): Loaded<T> {
  const full = scope === null ? null : `${scope}\n${key}`;
  const [state, setState] = useState<{ scope: string | null; full: string | null; data?: T; error?: unknown }>({ scope: null, full: null });
  useEffect(() => {
    if (full === null) return;
    let live = true;
    cached(full, load).then(
      (data) => live && setState({ scope, full, data }),
      (error: unknown) => live && setState({ scope, full, error }),
    );
    return () => {
      live = false;
    };
    // `load` is made of what `full` says.
  }, [full]);
  if (scope === null || state.scope !== scope) return { data: undefined, error: undefined, loading: scope !== null };
  return { data: state.data, error: state.error, loading: state.full !== full };
}
