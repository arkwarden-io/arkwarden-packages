/**
 * The one definition of "turn an unknown thrown value into a string".
 *
 * `catch (e)` binds `unknown`, so every call site that wants to log or surface a
 * failure has to narrow it first. Across the engine and the Cloud that narrowing
 * had been re-typed inline ~90 times as
 * `e instanceof Error ? e.message : String(e)`, plus three private
 * `getErrorMessage` helpers. The copies had already diverged: some fall back to
 * `String(e)`, some to a fixed "unknown error occurred", and none of them handle
 * the two shapes that actually reach production — an `AggregateError` (what
 * `Promise.any` and undici's happy-eyeballs connect failures throw, whose own
 * `.message` is the useless "All promises were rejected") and a rejected
 * non-Error object carrying a `message` field (what fetch/JSON-RPC layers throw).
 * `String(e)` on that second shape yields "[object Object]", which is how a real
 * cause reaches a job log as no information at all.
 *
 * Centralising it means the fallbacks improve everywhere at once instead of in
 * whichever copy someone happened to be reading.
 */

/** Depth cap for `cause` / `AggregateError` unwrapping — a cyclic or adversarially
 *  deep chain must not turn error formatting into a hang. */
const MAX_UNWRAP_DEPTH = 4;

/** The sentinel `errorMessageOr` swaps for the caller's copy. Also the last-resort
 *  return, so the result is never empty. */
const UNKNOWN = "unknown error";

/** Cap on a serialised message-less payload, so one hostile object can't dominate
 *  a job log. */
const MAX_MESSAGE_LENGTH = 512;

/** Extract a usable `message` from a non-Error object that carries one, e.g. a
 *  PostgREST `{ message, code }` or a rejected JSON-RPC error payload. */
function messageFromObject(value: object): string | null {
  const candidate = (value as { message?: unknown }).message;
  return typeof candidate === "string" && candidate.trim() ? candidate : null;
}

/**
 * Best-effort human-readable message for any thrown value.
 *
 * Never throws and never returns an empty string: a caller can always
 * interpolate the result straight into a log line or an error body.
 *
 * Resolution order:
 *  1. `AggregateError` → its own message plus each aggregated error, so a
 *     `Promise.any` / DNS-multi-address failure names the real causes.
 *  2. `Error` → `.message`, falling back to `.name` (a `new Error()` with no
 *     message would otherwise format as the empty string) and appending
 *     `.cause` when it adds something the message does not already say.
 *  3. An object with a string `message` → that message.
 *  4. Anything else → `String(value)`, with `null`/`undefined` spelled out.
 */
export function errorMessage(value: unknown, depth = 0): string {
  if (depth >= MAX_UNWRAP_DEPTH) return "…";

  if (value instanceof AggregateError) {
    const parts = value.errors.map((inner) => errorMessage(inner, depth + 1)).filter(Boolean);
    const own = value.message?.trim();
    if (parts.length === 0) return own || value.name || "AggregateError";
    return own ? `${own}: ${parts.join("; ")}` : parts.join("; ");
  }

  if (value instanceof Error) {
    const own = value.message?.trim() || value.name || "Error";
    if (value.cause === undefined || value.cause === null) return own;
    const cause = errorMessage(value.cause, depth + 1);
    // Node wraps a lot of I/O errors so that the outer message already quotes the
    // inner one ("fetch failed" / "connect ECONNREFUSED …"). Only append when the
    // cause actually adds information.
    return !cause || own.includes(cause) ? own : `${own} (cause: ${cause})`;
  }

  if (value === null) return "null";
  if (value === undefined) return "undefined";

  if (typeof value === "object") {
    const fromObject = messageFromObject(value);
    if (fromObject) return fromObject;
    // No `message` field. `String(value)` here is "[object Object]" unless the
    // object overrides toString — which is how a PostgREST `{ code, details,
    // hint }` body reaches a log as no information at all. Serialise instead,
    // and only fall through to UNKNOWN when that yields nothing either.
    const serialised = serialiseObject(value);
    if (serialised) return serialised;
    return UNKNOWN;
  }

  try {
    const asString = String(value);
    return asString.trim() ? asString : UNKNOWN;
  } catch {
    // A thrown value with a hostile `Symbol.toPrimitive` / `toString`.
    return UNKNOWN;
  }
}

/** JSON for a message-less thrown object, bounded so a large payload can't blow
 *  up a log line. Returns null for an empty object, a cycle, or a throwing
 *  `toJSON` — cases where the caller's fallback is the better answer. */
function serialiseObject(value: object): string | null {
  // An object that defines its own toString knows best how to describe itself.
  const own = Object.prototype.toString.call(value);
  if (own !== "[object Object]") {
    try {
      const asString = String(value);
      if (asString.trim() && asString !== own) return truncate(asString);
    } catch {
      return null;
    }
  }
  try {
    const json = JSON.stringify(value);
    if (!json || json === "{}" || json === "[]") return null;
    return truncate(json);
  } catch {
    // Cyclic, a BigInt field, or a throwing `toJSON`.
    return null;
  }
}

function truncate(text: string): string {
  return text.length <= MAX_MESSAGE_LENGTH ? text : `${text.slice(0, MAX_MESSAGE_LENGTH)}…`;
}

/**
 * `errorMessage` with a caller-chosen fallback for the case where the value
 * carries nothing usable. For surfaces whose copy matters — a PR comment, a job
 * summary — where "unknown error" is the wrong register.
 */
export function errorMessageOr(value: unknown, fallback: string): string {
  const resolved = errorMessage(value);
  return resolved === UNKNOWN ? fallback : resolved;
}
