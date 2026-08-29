/**
 * The accumulator shared by `costQuota.ts` and `tokenQuota.ts` — INTERNAL, and
 * deliberately absent from `index.ts`: the two quota modules are the public
 * surface, and this is only the mechanism they agree on.
 *
 * WHAT IS SHARED. The monotonic-by-source charging (harnesses report running
 * TOTALS, not deltas, so a source is charged only for its increase), the latch
 * (a quota cannot un-exhaust, so a late-arriving smaller figure can't reopen a
 * stopped run), and the unlimited opt-out.
 *
 * WHAT IS NOT. The normalizer, the operator-facing `gap()` sentence and the
 * input parsing stay in each module — those are what the two quotas actually
 * disagree about, and the sentences are text the error renderer and the tests
 * both key on.
 */

/** The shape both `RunCostQuota` and `RunTokenQuota` are declared as. */
interface MonotonicQuota<TObserved> {
  readonly limit: number;
  used(): number;
  observe(source: string, total: TObserved): boolean;
  exhausted(): boolean;
  gap(): string;
}

/**
 * Build a quota that charges each source only for the increase in the running
 * total it reports.
 *
 * `unlimited` is stated by the caller rather than inferred from `limit`,
 * because a caller that floors its ceiling can legitimately arrive here with
 * `limit: 0` and still mean a quota — inferring would silently turn that into
 * no quota at all, which is the one direction a safety limit must never fail.
 * An unlimited quota still accumulates `used()` (call sites read it for
 * reporting) but never latches, and its `gap()` is empty — there is no
 * coverage gap to announce when nothing was cut short.
 */
export function createMonotonicQuota<TObserved>(params: {
  limit: number;
  unlimited: boolean;
  /** Clamp a provider-reported figure into what counts against the quota. */
  normalize: (total: TObserved) => number;
  /** The operator-facing sentence, built from the final counters. */
  gap: (used: number, limit: number) => string;
}): MonotonicQuota<TObserved> {
  const { limit, unlimited, normalize } = params;
  let used = 0;
  let latched = false;
  const seen = new Map<string, number>();
  return {
    limit,
    used: () => used,
    observe(source, total) {
      const t = normalize(total);
      const prev = seen.get(source) ?? 0;
      if (t > prev) {
        used += t - prev;
        seen.set(source, t);
      }
      if (!unlimited && used >= limit) latched = true;
      return latched;
    },
    exhausted: () => latched,
    gap: () => (unlimited ? "" : params.gap(used, limit)),
  };
}
