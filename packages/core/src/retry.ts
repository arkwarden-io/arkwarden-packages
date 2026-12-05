import { setTimeout as sleep } from "node:timers/promises";
import { log } from "./logger.ts";

/** Default upper bound on a honored server Retry-After hint (ms). A hostile or
 *  buggy `Retry-After` could otherwise stall a run for its full value (GitHub
 *  secondary-rate-limit responses have carried multi-minute hints); 20s matches
 *  octokit's throttling-plugin ceiling. */
export const DEFAULT_RETRY_AFTER_CAP_MS = 20_000;

type RetryOptions = {
  maxAttempts?: number;
  delayMs?: number;
  /**
   * explicit delay schedule — one entry per retry (length N ⇒ N+1 attempts).
   * when set, overrides `maxAttempts` and `delayMs`. e.g. `[1_000, 3_000]`
   * means up to 3 attempts, sleeping 1s before retry 2 and 3s before retry 3.
   */
  delaysMs?: readonly number[];
  shouldRetry?: (error: unknown) => boolean;
  /** cap (ms) on a honored server Retry-After / rate-limit-reset hint. default
   *  {@link DEFAULT_RETRY_AFTER_CAP_MS}. The fixed backoff is never capped —
   *  this only bounds how long a *server-suggested* delay can extend it. */
  retryAfterCapMs?: number;
  label?: string;
};

/** A numeric HTTP status carried on an error (some clients set `.status`/`.statusCode`). */
function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const e = error as { status?: unknown; statusCode?: unknown };
  if (typeof e.status === "number") return e.status;
  if (typeof e.statusCode === "number") return e.statusCode;
  return undefined;
}

/**
 * A broad transient predicate for octokit/GitHub calls: an HTTP 5xx (an upstream
 * blip) OR a network-class error. Distinct from a deterministic 4xx (404/401/403/
 * 422), which fails fast. Pass as `shouldRetry` for idempotent GitHub reads/
 * dispatches whose client carries no 5xx retry of its own.
 */
export function isTransientServerError(error: unknown): boolean {
  const status = statusOf(error);
  if (status !== undefined) return status >= 500;
  if (!(error instanceof Error)) return false;
  return (
    error.name === "AbortError" ||
    error.message.includes("fetch failed") ||
    error.message.includes("ECONNRESET") ||
    error.message.includes("ETIMEDOUT")
  );
}

/** Response headers hung off a thrown HTTP error (octokit sets `error.response.headers`). */
function errorResponseHeaders(error: unknown): Record<string, unknown> | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const response = (error as { response?: unknown }).response;
  if (typeof response !== "object" || response === null) return undefined;
  const headers = (response as { headers?: unknown }).headers;
  if (typeof headers !== "object" || headers === null) return undefined;
  return headers as Record<string, unknown>;
}

/**
 * A server-suggested retry delay in ms, resolved from (in order):
 *   1. an explicit `retryAfterMs` property a caller stashed on the error (e.g.
 *      {@link parseRetryAfter} off a `Response`);
 *   2. the `retry-after` response header (RFC-9110 delta-seconds / HTTP-date) —
 *      an explicit backoff directive whenever present (covers secondary rate
 *      limits, which carry it with `x-ratelimit-remaining > 0`);
 *   3. `x-ratelimit-reset` (epoch seconds) but ONLY when `x-ratelimit-remaining`
 *      is `"0"` — GitHub returns the reset header on ~every response (~1h ahead),
 *      so honoring it unconditionally would balloon EVERY retried error (even a
 *      permissions 403) to the cap. Gating on real exhaustion matches octokit's
 *      throttling plugin.
 * Returns `undefined` when no applicable hint is present/parseable.
 */
function retryAfterMsOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const r = (error as { retryAfterMs?: unknown }).retryAfterMs;
  if (typeof r === "number" && Number.isFinite(r) && r >= 0) return r;

  const headers = errorResponseHeaders(error);
  if (!headers) return undefined;
  const retryAfter = headers["retry-after"];
  if (typeof retryAfter === "string" && retryAfter.trim() !== "") {
    const parsed = parseRetryAfter(retryAfter);
    if (parsed !== undefined) return parsed;
  }
  if (headers["x-ratelimit-remaining"] === "0") {
    const reset = headers["x-ratelimit-reset"];
    if (typeof reset === "string" && reset.trim() !== "") {
      const resetEpoch = Number(reset);
      if (Number.isFinite(resetEpoch)) return Math.max(0, resetEpoch * 1000 - Date.now());
    }
  }
  return undefined;
}

/**
 * Parse an HTTP `Retry-After` header value into milliseconds. Accepts the two
 * RFC-9110 forms — delta-seconds (`"120"`) and an HTTP-date (`"Wed, 21 Oct 2026
 * 07:28:00 GMT"`) — and returns `undefined` for anything else. Callers that hold
 * the `Response` attach the result as `retryAfterMs` on the thrown error so
 * {@link retry} can floor its backoff to it.
 */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  return undefined;
}

// Statuses worth retrying: rate-limit (429) + transient server errors (502/503/504).
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

// A status in a MESSAGE counts only when it reads as one, because "PR #502 not found" and "line
// 429 of the plan" are not server errors and used to be retried. These are the readings that do:
//  - `HTTP 502`, `HTTPError: 503`, `status: 503`, `status code 504`;
//  - the code named as an error: `API Error: 503 {…}`, `Error: 502`, `error 503`, `code 429`
//    (not `#502`, which is an issue number);
//  - the code in parentheses (`API error (429): …`, `rate limit exceeded (429)`);
//  - the code introduced by a verb (`got 504 from upstream`, `returned 503`);
//  - the code at the start of the message (`429 You exceeded your current quota`);
//  - the reason phrase on its own (`Bad Gateway`, `Service Unavailable`, `Too Many Requests`).
// Spawned CLIs and fetch wrappers throw message-only errors with no `.status`, so the text is all
// there is to go on.
const RETRYABLE_STATUS_CODE = "(?:429|502|503|504)";
// The message is whatever the failing operation produced, so a quantifier here must not be
// unbounded: `HTTP\w*` and a lazy digit class overlap on digits, and over a long digit run that is
// quadratic in one synchronous regex execution. A real "HTTP/1.1 503" has a gap of a few characters.
const MESSAGE_GAP = 16;
const RETRYABLE_MESSAGE = new RegExp(
  [
    `\\b(?:HTTP\\w{0,${MESSAGE_GAP}}|status(?: code)?)[\\s:=/.\\d]{0,${MESSAGE_GAP}}?\\b${RETRYABLE_STATUS_CODE}\\b`,
    `\\b(?:error|code)\\b[\\s:=]{0,3}\\(?${RETRYABLE_STATUS_CODE}\\b`,
    `\\(${RETRYABLE_STATUS_CODE}\\)`,
    `\\b(?:got|gets|returned|returns|received|responded with|response was)\\s+(?:an?\\s+)?${RETRYABLE_STATUS_CODE}\\b`,
    `^\\s*${RETRYABLE_STATUS_CODE}\\b`,
    "\\b(?:Too Many Requests|Bad Gateway|Service Unavailable|Gateway Time-?out)\\b",
  ].join("|"),
  "i",
);

const defaultShouldRetry = (error: unknown): boolean => {
  const status = statusOf(error);
  if (status !== undefined && RETRYABLE_STATUSES.has(status)) return true;
  if (!(error instanceof Error)) return false;
  return (
    error.name === "AbortError" ||
    error.message.includes("fetch failed") ||
    error.message.includes("ECONNRESET") ||
    error.message.includes("ETIMEDOUT") ||
    RETRYABLE_MESSAGE.test(error.message)
  );
};

export async function retry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const shouldRetry = options.shouldRetry ?? defaultShouldRetry;
  const label = options.label ?? "operation";
  const delays = options.delaysMs
    ? Array.from(options.delaysMs)
    : Array.from(
        { length: (options.maxAttempts ?? 3) - 1 },
        (_, i) => (options.delayMs ?? 1000) * (i + 1),
      );
  const maxAttempts = delays.length + 1;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt === maxAttempts || !shouldRetry(error)) {
        throw error;
      }

      const scheduled = delays[attempt - 1] ?? options.delayMs ?? 1000;
      const serverDelay = retryAfterMsOf(error);
      // cap the server hint first, then floor at the fixed delay — so a hint
      // never shortens below `scheduled`, and an overlong one can't hang the
      // run. the fixed backoff itself is never capped.
      const cap = options.retryAfterCapMs ?? DEFAULT_RETRY_AFTER_CAP_MS;
      const base =
        serverDelay !== undefined ? Math.max(scheduled, Math.min(cap, serverDelay)) : scheduled;
      const delay = Math.round(base + Math.random() * base * 0.5);
      log.info(`» ${label} failed (attempt ${attempt}/${maxAttempts}), retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }

  throw lastError;
}
