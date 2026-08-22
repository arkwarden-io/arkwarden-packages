/**
 * Sink-independent secret redaction for log output.
 *
 * GitHub Actions' `core.setSecret()` only masks on the `actions` log sink. Every
 * stdio MCP server logs to stderr (stdout is the JSON-RPC channel there) and
 * local dev prints to the console — neither is masked. So a stray `log.debug(env)`,
 * an error that stringifies a request, or any line that merely contains a bearer would
 * print it in cleartext on those sinks. This scrubs secret-shaped substrings from an
 * already-formatted log line BEFORE it reaches any sink, so redaction no longer depends
 * on which sink is active (it complements `core.setSecret`, it doesn't replace it).
 *
 * Two layers, applied in order:
 *  1. Registered literals — exact values handed to {@link registerSecret} (e.g. a
 *     minted managed-proxy token). Caught even when their shape is unusual.
 *  2. Shape patterns — known token formats (`tmpx_` proxy tokens, the GitHub
 *     `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_` family + fine-grained PATs, Anthropic
 *     keys, AWS access-key ids, `Bearer …` headers) plus any JSON property whose NAME
 *     names a credential — the sensitive-env patterns (so an `{"GITHUB_TOKEN":"…"}`
 *     env dump is masked by key even if the value shape is novel) unioned with the
 *     JSON-native spellings the env patterns structurally cannot match (`"token"`,
 *     `"apiKey"`, `"refresh"`). See {@link SENSITIVE_JSON_KEYS}.
 *
 * PRODUCT-SPECIFIC TOKEN PREFIXES ARE A PARAMETER, not a constant here: a host
 * whose API mints `xyz_`-prefixed tokens calls {@link registerTokenPrefix} once at
 * startup. The built-in list covers only third-party shapes every consumer sees.
 */

import { isSensitiveEnvName } from "./secrets.ts";

const REDACTED = "***";

// Literal secret values to scrub on sight — the sink-independent companion to
// core.setSecret, seeded by mint/auth code that already registers with @actions/core.
const registeredSecrets = new Set<string>();

/**
 * Register a literal secret value for sink-independent log redaction. Safe to call with
 * any string; values under 8 chars are ignored so we never scrub a common substring.
 * Complements `core.setSecret` (call both) — this one also masks on stderr/local sinks.
 */
export function registerSecret(value: string | undefined | null): void {
  if (typeof value === "string" && value.length >= 8) registeredSecrets.add(value);
}

/** Test-only: clear the literal registry between cases. Does NOT clear token
 *  prefixes — those are installed once at startup, not per-operation. */
export function _resetRegisteredSecrets(): void {
  registeredSecrets.clear();
}

// Token-shaped secrets: a recognizable scheme prefix (kept, so the line still reads)
// followed by secret material (masked). The trailing class spans the base64url/JWT
// alphabet so dotted `tmpx_` proxy tokens are consumed whole. Anthropic `sk-ant-` is
// included; the generic OpenAI `sk-` is deliberately NOT (too collision-prone with
// ordinary `sk-…` slugs).
//
// This is a regex ALTERNATION FRAGMENT, not a list of literals — `gh[pousr]_` is a
// character class. Host-registered prefixes are escaped before being appended.
const BUILTIN_TOKEN_SCHEMES = "tmpx_|gh[pousr]_|github_pat_|sk-ant-";

const registeredPrefixes = new Set<string>();
let tokenShapes: RegExp | null = null;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Register a product's own token prefix (e.g. `"iwvr_"`) so tokens it mints are
 * masked by shape as well as by literal value. Idempotent; call once at startup.
 * The prefix is escaped, so it is treated as a literal string, never a pattern.
 */
export function registerTokenPrefix(prefix: string): void {
  if (!prefix) return;
  if (registeredPrefixes.has(prefix)) return;
  registeredPrefixes.add(prefix);
  tokenShapes = null; // rebuilt lazily on next use
}

function tokenShapesPattern(): RegExp {
  if (!tokenShapes) {
    const schemes = [...[...registeredPrefixes].map(escapeRegExp), BUILTIN_TOKEN_SCHEMES].join("|");
    tokenShapes = new RegExp(`\\b(${schemes})[A-Za-z0-9._-]{12,}`, "g");
  }
  // `g` regexes are stateful via lastIndex; String.replace resets it, but a
  // cached instance shared across calls is only safe because every use below
  // goes through `replace`. Kept explicit so a future `.test()` doesn't
  // silently inherit a stale lastIndex.
  tokenShapes.lastIndex = 0;
  return tokenShapes;
}

// AWS access-key id (AKIA/ASIA + 16 upper-alnum) — a distinctive fixed shape.
const AWS_ACCESS_KEY = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;

// `Authorization: Bearer <token>` / bare `bearer <token>` — mask the credential, keep
// the scheme word. Catches JWTs and any bearer that the prefix patterns don't.
const BEARER = /\b(bearer\s+)[A-Za-z0-9._-]{8,}/gi;

// A JSON string property `"NAME":"VALUE"`; VALUE is masked only when NAME is
// judged sensitive (see `isSensitiveJsonKey`). Tolerates escaped quotes inside
// the value.
const JSON_STRING_PROP = /"([A-Za-z_][A-Za-z0-9_]*)"\s*:\s*"(?:[^"\\]|\\.)*"/g;

// JSON property names that ARE the credential, in the spellings a JSON payload
// actually uses. `isSensitiveEnvName` alone is not enough here: it was written
// for SCREAMING_SNAKE env vars, so every one of its patterns needs a `_`
// separator. That left the ordinary JSON spellings — `"token"`, `"password"`,
// `"apiKey"`, `"accessToken"`, `"authorization"` — completely unmasked.
//
// The concrete leak this closes: OpenCode's `auth.json`, which this repo writes
// and reads (see the action's `codexHome.ts`), has the shape
// `{"openai":{"type":"oauth","refresh":"…","access":"…"}}`. Neither `refresh`
// nor `access` matched anything, so any log line that stringified that object —
// an error dump, a `log.debug` of the parsed file — printed a live OAuth
// refresh token in cleartext on stderr, the one sink `core.setSecret` cannot
// mask. Comparison is case-insensitive after stripping `_`/`-`, so `apiKey`,
// `api_key`, `API-KEY` and `APIKEY` all collapse to one entry.
const SENSITIVE_JSON_KEYS = new Set([
  "access",
  "accesskey",
  "accesskeyid",
  "accesstoken",
  "apikey",
  "auth",
  "authorization",
  "clientsecret",
  "cookie",
  "credential",
  "credentials",
  "idtoken",
  "key",
  "passphrase",
  "passwd",
  "password",
  "privatekey",
  "pwd",
  "refresh",
  "refreshtoken",
  "secret",
  "secretkey",
  "sessiontoken",
  "signature",
  "token",
]);

/** Whether a JSON property name names a credential. Unions the env-var patterns
 *  (so `{"GITHUB_TOKEN":"…"}` still masks by key) with the JSON-native
 *  spellings above. */
function isSensitiveJsonKey(key: string): boolean {
  if (isSensitiveEnvName(key)) return true;
  return SENSITIVE_JSON_KEYS.has(key.replace(/[_-]/g, "").toLowerCase());
}

/**
 * Redact secret-shaped substrings from an already-formatted log line. Idempotent,
 * allocation-light on the common (no-secret) path, and never throws.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;

  for (const secret of registeredSecrets) {
    if (out.includes(secret)) out = out.split(secret).join(REDACTED);
  }

  out = out.replace(JSON_STRING_PROP, (full, key: string) =>
    isSensitiveJsonKey(key) ? `"${key}":"${REDACTED}"` : full,
  );
  out = out.replace(BEARER, (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(tokenShapesPattern(), (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(AWS_ACCESS_KEY, REDACTED);

  return out;
}
