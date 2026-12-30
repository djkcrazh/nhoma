// "Latest request wins". An async lookup (is this tag free? search the pigs) can answer out of
// order: the answer for "AB" arrives after the answer for "ABC" and overwrites it. Take a token
// before each request; apply the answer only if the token is still the latest.
// `invalidate()` makes every request in flight stale (the box was cleared, the dialog closed).

export interface LatestGuard {
  /** Start a request; returns its token. */
  next(): number;
  /** Is this token the most recent one (and not invalidated)? */
  isLatest(token: number): boolean;
  /** Make everything in flight stale. */
  invalidate(): void;
}

export function createLatestGuard(): LatestGuard {
  let current = 0;
  return {
    next: () => ++current,
    isLatest: (token) => token === current,
    invalidate: () => {
      current++;
    },
  };
}
