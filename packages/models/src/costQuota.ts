/**
 * Per-run cost ceiling (OWASP **LLM10**, unbounded consumption — the money half).
 *
 * WHY A SECOND QUOTA. `max_run_tokens` bounds volume, but tokens are a poor
 * proxy for money: ten million cache-read tokens and ten million Opus output
 * tokens differ by roughly an order of magnitude in cost, so a token limit
 * generous enough for cache-heavy runs is loose enough to let an output-heavy
 * runaway spend hundreds of dollars first. The harnesses already collect the
 * authoritative per-run cost figure (`total_cost_usd` from Claude Code, summed
 * per-message `cost` from opencode) — this module is the missing comparison
 * against a ceiling. On a **self-hosted** run there is no Cloud meter watching,
 * so this and the token quota are the only bounds there are.
 *
 * FAIL-CLOSED, NOT TRUNCATED. Same contract as the token quota: on exhaustion
 * the run STOPS and reports itself INCOMPLETE via {@link RunCostQuota.gap} —
 * never a quietly-finished result that reads as a clean assessment.
 *
 * WHY MONOTONIC-BY-SOURCE. Identical reasoning to tokenQuota.ts: harnesses
 * report running TOTALS, not deltas — Claude Code replaces its accumulation
 * with the terminal `result` figure, opencode restarts an accumulator on retry
 * — so the quota charges only the increase per stable source key.
 *
 * WHERE IT CAN TRIP. Claude Code reports cost only on the terminal `result`
 * event, so within one spawn the ceiling is checked when that figure lands;
 * what the quota bounds tightly is the RUN — the next spawn (retry, subagent,
 * follow-on turn) observes the accumulated total on its first event and stops
 * before spending anything. opencode reports cost per turn, so it trips
 * mid-run too.
 *
 * INPUT-ONLY, NEVER `.infraweaver.yml`. A spend limit a pull request could
 * raise in the run that reviews it would not be a limit.
 */

import { createMonotonicQuota } from "./monotonicQuota.ts";

/**
 * Thrown (as an abort reason) when a run reaches its cost ceiling.
 *
 * A distinct class for the same reason as `TokenQuotaExceededError`: retry
 * paths must never retry a run stopped for spending too much — that would
 * double the spend the quota exists to bound.
 */
export class CostQuotaExceededError extends Error {
  readonly code = "COST_QUOTA_EXCEEDED";
  constructor(message: string) {
    super(message);
    this.name = "CostQuotaExceededError";
  }
}

/**
 * Default ceiling on model spend for one run, in USD.
 *
 * Sized like the token default: to bound a runaway, not to ration real work.
 * The heaviest legitimate run we expect (a large Review on a premium model)
 * lands in the low tens of dollars; this sits roughly an order of magnitude
 * above that. The token quota alone would let the same runaway reach several
 * hundred dollars on an output-heavy premium model before tripping.
 */
const DEFAULT_RUN_COST_QUOTA_USD = 200;

/** The workflow input that overrides {@link DEFAULT_RUN_COST_QUOTA_USD}. */
export const RUN_COST_QUOTA_INPUT = "max_run_cost_usd";

export interface RunCostQuota {
  /** The ceiling, in USD. */
  readonly limit: number;
  /** USD charged so far across every source. */
  used(): number;
  /**
   * Report a source's running TOTAL cost in USD (not a delta) and return
   * whether the quota is exhausted as of this observation. `source` must be
   * stable for the life of one accumulator — an attempt id, not a message id.
   */
  observe(source: string, totalUsd: number): boolean;
  /** True once {@link used} has reached the limit. Latches: a quota cannot
   *  un-exhaust, so a late-arriving smaller figure can't reopen a stopped run. */
  exhausted(): boolean;
  /** The operator-facing sentence. Stable text — the error renderer and the
   *  tests both key on it. */
  gap(): string;
  /**
   * How many observations carried no usable cost (`undefined`, `NaN`, a non-number).
   * Each was charged as $0, so a run where this is not zero may have spent more than
   * {@link used} says: report "cost unknown" rather than a small number.
   */
  unusable(): number;
}

/** Whether a provider-reported cost figure is a finite number. */
function isUsableUsd(totalUsd: number): boolean {
  return typeof totalUsd === "number" && Number.isFinite(totalUsd);
}

/** Clamp a provider-reported cost figure. Negative and non-finite values are
 *  dropped rather than trusted — the number comes from a provider response,
 *  which is not ours. */
function sanitizeUsd(totalUsd: number): number {
  return typeof totalUsd === "number" && Number.isFinite(totalUsd) && totalUsd > 0 ? totalUsd : 0;
}

/** The operator-facing sentence. Stable text — the error renderer and the tests
 *  both key on it. */
function costGap(used: number, limit: number): string {
  return (
    `run cost quota exhausted: $${used.toFixed(2)} of $${limit.toFixed(2)} consumed, so the run was ` +
    "stopped before it finished. Its results are INCOMPLETE and must not be read as a clean " +
    "assessment — a finding that would have been raised after this point was never looked for. " +
    `Raise \`${RUN_COST_QUOTA_INPUT}\` if the run legitimately needs more budget, or set ` +
    `\`${RUN_COST_QUOTA_INPUT}: 0\` to remove the bound entirely. A run that reaches this limit ` +
    "without finishing is more often a remediation loop that cannot converge than a genuinely " +
    "large repository."
  );
}

/**
 * A quota that never trips. Reached through `createCostQuota(0)` — the operator
 * setting the input to `0`, and the call sites that have no quota to enforce
 * (subagent harnesses, tests) so they need no null checks.
 */
function unlimitedCostQuota(): RunCostQuota {
  return createMonotonicQuota({
    limit: 0,
    unlimited: true,
    normalize: sanitizeUsd,
    gap: costGap,
    isUsable: isUsableUsd,
  });
}

/**
 * Create a per-run cost quota.
 *
 * `limit === 0` (or `Infinity`) yields {@link unlimitedCostQuota} — the explicit opt-out, which
 * an operator has to ask for. There is no accidental path to unlimited: a `NaN`, a negative
 * number or a non-number is refused with a `RangeError`, because a bound that silently
 * never trips is the one outcome a miscomputed limit must not produce.
 */
export function createCostQuota(limit: number): RunCostQuota {
  if (typeof limit !== "number" || Number.isNaN(limit) || limit < 0) {
    throw new RangeError(
      `createCostQuota: the limit must be a number, 0 or more (0 means unlimited); got ${String(limit)}`,
    );
  }
  if (!Number.isFinite(limit) || limit === 0) return unlimitedCostQuota();
  return createMonotonicQuota({
    limit,
    unlimited: false,
    normalize: sanitizeUsd,
    gap: costGap,
    isUsable: isUsableUsd,
  });
}

/**
 * Parse the `max_run_cost_usd` input. A non-negative decimal; `0` means
 * unlimited. Anything unparseable returns undefined so the caller applies the
 * default — a typo'd limit must not silently become "no limit".
 *
 * Decimal (unlike `max_run_tokens`, which is integer-only) because dollar
 * limits are naturally fractional (`12.50`). Still strict: `1e2`, `.5`, `5.`,
 * `$5` and `-1` all fail to parse rather than prefix-parsing to something the
 * operator did not write. Underscore separators are accepted for the same
 * readability reason as the token parser.
 *
 * @deprecated Returns `undefined` for an unset input and for an unreadable one alike, so a
 * caller cannot warn about `"$5"` without re-reading the raw string. Use
 * {@link inspectRunCostQuota}, which keeps the two apart.
 */
export function parseRunCostQuota(raw: string | undefined): number | undefined {
  return readCostLimit(raw);
}

/** The shared reader behind {@link parseRunCostQuota} and {@link inspectRunCostQuota}. */
function readCostLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().replace(/_/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

/** What a `max_run_cost_usd` input said: nothing, something unreadable, or a limit. */
export type RunQuotaInput =
  | { kind: "absent" }
  | { kind: "invalid"; raw: string }
  | { kind: "ok"; value: number };

/**
 * Read the `max_run_cost_usd` input with the three outcomes kept apart. The deprecated
 * `parseRunCostQuota` returns `undefined` for an unset input and for `"$5"` alike, and
 * `resolveRunCostQuota` then applies the default to both, so a caller cannot warn about the
 * second without re-reading the raw string. A malformed limit becomes the default, never "no
 * limit" — `"$5"` is 40 times looser than written — so a host should fail the run, or at least
 * say so, on `invalid`. Pass `ok` values (and `undefined` for `absent`) to
 * {@link resolveRunCostQuota}.
 */
export function inspectRunCostQuota(raw: string | undefined): RunQuotaInput {
  if (raw === undefined || raw.trim() === "") return { kind: "absent" };
  const value = readCostLimit(raw);
  return value === undefined ? { kind: "invalid", raw } : { kind: "ok", value };
}

/** Resolve the effective limit from the parsed input, applying the default. */
export function resolveRunCostQuota(parsed: number | undefined): number {
  return parsed === undefined ? DEFAULT_RUN_COST_QUOTA_USD : parsed;
}
