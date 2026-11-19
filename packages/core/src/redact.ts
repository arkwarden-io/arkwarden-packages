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
// the same values, longest first, rebuilt lazily after a registration
let orderedSecrets: string[] | null = null;

/**
 * Register a literal secret value for sink-independent log redaction. Safe to call with
 * any string; values under 8 chars are ignored so we never scrub a common substring.
 * Complements `core.setSecret` (call both) — this one also masks on stderr/local sinks.
 */
export function registerSecret(value: string | undefined | null): void {
  if (typeof value !== "string") return;
  if (value.length >= 8) registeredSecrets.add(value);
  // a multi-line secret (a PEM key, a kubeconfig) is logged a line at a time as often
  // as whole, and a line of it is just as live
  if (value.includes("\n")) {
    for (const line of value.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 8) registeredSecrets.add(trimmed);
    }
  }
  orderedSecrets = null;
}

/** Test-only: clear the literal registry between cases. Does NOT clear token
 *  prefixes — those are installed once at startup, not per-operation. */
export function _resetRegisteredSecrets(): void {
  registeredSecrets.clear();
  orderedSecrets = null;
}

// Token-shaped secrets: a recognizable scheme prefix (kept, so the line still reads)
// followed by secret material (masked). The trailing class spans the base64url/JWT
// alphabet so dotted `tmpx_` proxy tokens are consumed whole. Anthropic `sk-ant-` is
// included; the generic OpenAI `sk-` is deliberately NOT (too collision-prone with
// ordinary `sk-…` slugs).
//
// This is a regex ALTERNATION FRAGMENT, not a list of literals — `gh[pousr]_` is a
// character class. Host-registered prefixes are escaped before being appended.
//
// The third-party shapes beyond the first four are the providers a consumer's models
// and tools are likely to hold a key for: OpenAI project and service-account keys
// (`sk-proj-`, `sk-svcacct-`, `sk-admin-`), Google API keys (`AIza`), Slack (`xox?-`) and
// GitLab (`glpat-`) tokens. The bare OpenAI `sk-` stays out, as above.
const BUILTIN_TOKEN_SCHEMES =
  "tmpx_|gh[pousr]_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|sk-admin-|AIza|xox[abeprs]-|glpat-";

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
// The class is RFC 6750's b64token: standard base64 (`+`, `/`, trailing `=`) as well as the
// URL-safe alphabet, so a bearer that is plain base64 is not cut short at the first `+`.
const BEARER = /\b(bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi;

// `Authorization: Basic <base64>` — the form actions/checkout writes into git config. Keyed
// on the header name, because "basic" alone is an ordinary word.
const BASIC_AUTH = /(\bauthorization\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+/_-]{8,}=*/gi;

// `scheme://user:password@host` — the password in a URL's userinfo, whatever the scheme.
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:)[^\s@/'"]+(@)/gi;

// `password=…`, `token: …`, `client_secret=…`: a key whose NAME ends in a credential word,
// followed by `=` or `:` and a value. The name must END with the word, so `max_tokens: 4096`
// and `author: x` stay readable. A value that already carries the mask is left alone, which
// keeps the scheme-preserving masks above (`token=iwvr_***`) and makes this idempotent.
const KEY_VALUE =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key))(\s*[=:]\s*)(?![^\s"',;&]*\*\*\*)([^\s"',;&]{3,})/gi;

// A bare JWT (header.payload.signature, each base64url; the header always starts `eyJ`).
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;

// A PEM private key block. An END marker that never arrives (a line cut off by the sink)
// masks to the end of the text, which fails closed.
const PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;

// A JSON string property `"NAME":"VALUE"`; VALUE is masked only when NAME is
// judged sensitive (see `isSensitiveJsonKey`). Tolerates escaped quotes inside
// the value.
// A hyphen is allowed in the name: `"x-api-key"` and `"proxy-authorization"` are ordinary
// header spellings, and `isSensitiveJsonKey` already strips hyphens when it compares.
const JSON_STRING_PROP = /"([A-Za-z_][A-Za-z0-9_-]*)"\s*:\s*"(?:[^"\\]|\\.)*"/g;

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
  "proxyauthorization",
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
  // a hyphenated header spelling (`x-api-key`) reads as the env var it mirrors
  if (isSensitiveEnvName(key) || isSensitiveEnvName(key.replace(/-/g, "_"))) return true;
  return SENSITIVE_JSON_KEYS.has(key.replace(/[_-]/g, "").toLowerCase());
}

/**
 * Redact secret-shaped substrings from an already-formatted log line. Idempotent,
 * allocation-light on the common (no-secret) path, and never throws.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;

  // longest first: when one registered value is a prefix of another, replacing the short
  // one first would leave the long one's tail in the output (`***12345678XYZ`)
  orderedSecrets ??= [...registeredSecrets].sort((a, b) => b.length - a.length);
  for (const secret of orderedSecrets) {
    if (out.includes(secret)) out = out.split(secret).join(REDACTED);
  }

  out = out.replace(PEM_PRIVATE_KEY, REDACTED);
  out = out.replace(JSON_STRING_PROP, (full, key: string) =>
    isSensitiveJsonKey(key) ? `"${key}":"${REDACTED}"` : full,
  );
  out = out.replace(BEARER, (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(tokenShapesPattern(), (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(AWS_ACCESS_KEY, REDACTED);
  out = out.replace(BASIC_AUTH, (_m, head: string) => `${head}${REDACTED}`);
  out = out.replace(URL_USERINFO, (_m, head: string, at: string) => `${head}${REDACTED}${at}`);
  out = out.replace(JWT, REDACTED);
  out = out.replace(KEY_VALUE, (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`);

  return out;
}
