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
// The scheme and user runs are bounded (they are names, and this starts at every word), and
// the password run is a single class that excludes `/`, so it ends at the next path
// separator: it is as long as the password is, and a start costs only that run.
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@/'"]{1,256}:)[^\s@/'"]+(@)/gi;

// `password=…`, `token: …`, `client_secret=…`: a credential word followed by `=` or `:` and a
// value. The separator must follow the word directly, so `max_tokens: 4096` and `author: x`
// stay readable, and the match starts AT the word, so a key name of any length is covered
// (whatever precedes the word is not secret and stays). A value that already carries the
// mask is left alone, which keeps the scheme-preserving masks above (`token=iwvr_***`) and
// makes this idempotent.
//
// Linear on hostile input: a start is a credential word, the separator allows at most 8
// spaces each side, the "already masked" lookahead looks at most 4096 characters in, and the
// value is a single class run that is masked to its end however long it is.
const KEY_VALUE =
  /(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)(\s{0,8}[=:]\s{0,8})(?![^\s"',;&]{0,4096}\*\*\*)([^\s"',;&]{3,})/gi;

const BASE64URL = /[A-Za-z0-9_-]/;

/** End index of the run of base64url characters that starts at `from`. */
function skipBase64Url(text: string, from: number): number {
  let i = from;
  while (i < text.length && BASE64URL.test(text[i]!)) i++;
  return i;
}

/**
 * Mask bare JWTs: `eyJ` + header, `.`, payload, `.`, signature, each base64url, header and
 * payload at least 8 characters. Scanned by hand rather than with one regex because the
 * runs are unbounded (a token of any length is masked whole, signature included) and a
 * regex would rescan a long run from every `eyJ` inside it. When a candidate fails, the
 * scan resumes at the end of the run it failed on: a later start inside that run ends at the
 * same character and fails the same way, so the whole pass is linear.
 */
function maskJwts(text: string): string {
  if (!text.includes("eyJ")) return text;
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const i = text.indexOf("eyJ", from);
    if (i < 0) break;
    // the `\b` the regex form had: not in the middle of a longer word
    if (i > 0 && /\w/.test(text[i - 1]!)) {
      from = i + 1;
      continue;
    }
    const headerEnd = skipBase64Url(text, i + 3);
    if (headerEnd - (i + 3) < 8 || text[headerEnd] !== ".") {
      from = headerEnd;
      continue;
    }
    const payloadEnd = skipBase64Url(text, headerEnd + 1);
    if (payloadEnd - (headerEnd + 1) < 8 || text[payloadEnd] !== ".") {
      from = payloadEnd;
      continue;
    }
    const end = skipBase64Url(text, payloadEnd + 1);
    out += text.slice(pos, i) + REDACTED;
    pos = end;
    from = end;
  }
  return out + text.slice(pos);
}

const PEM_BEGIN = "-----BEGIN ";
const PEM_END = "-----END ";
const PEM_HEADER = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----/y;
const PEM_FOOTER = /-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----/y;

/**
 * Mask PEM private key blocks, however long: from the BEGIN line to the matching END line, or
 * to the end of the text when no END ever arrives (a line cut off by the sink), which fails
 * closed. Found with `indexOf`, so there is no size cap to fall under and no pattern to
 * rescan the body, and a block with no END is masked in one step, so many BEGIN markers
 * cannot each scan to the end.
 */
function maskPrivateKeys(text: string): string {
  if (!text.includes(PEM_BEGIN)) return text;
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const begin = text.indexOf(PEM_BEGIN, from);
    if (begin < 0) break;
    PEM_HEADER.lastIndex = begin;
    if (!PEM_HEADER.test(text)) {
      from = begin + PEM_BEGIN.length; // a certificate or other block, not a private key
      continue;
    }
    let end = -1;
    for (let at = PEM_HEADER.lastIndex; ; ) {
      const footer = text.indexOf(PEM_END, at);
      if (footer < 0) break;
      PEM_FOOTER.lastIndex = footer;
      if (PEM_FOOTER.test(text)) {
        end = PEM_FOOTER.lastIndex;
        break;
      }
      at = footer + PEM_END.length;
    }
    out += text.slice(pos, begin) + REDACTED;
    if (end < 0) return out;
    pos = end;
    from = end;
  }
  return out + text.slice(pos);
}

// A JSON string property `"NAME":"VALUE"`; VALUE is masked only when NAME is
// judged sensitive (see `isSensitiveJsonKey`). Tolerates escaped quotes inside
// the value.
// A hyphen is allowed in the name: `"x-api-key"` and `"proxy-authorization"` are ordinary
// header spellings, and `isSensitiveJsonKey` already strips hyphens when it compares.
const JSON_STRING_PROP = /"([A-Za-z_][A-Za-z0-9_-]{0,127})"\s*:\s*"(?:[^"\\]|\\.)*"/g;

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

/** Every shape pattern, in order. Each is linear in the text, so the whole is too. */
function maskShapes(text: string): string {
  let out = text;
  out = out.replace(JSON_STRING_PROP, (full, key: string) =>
    isSensitiveJsonKey(key) ? `"${key}":"${REDACTED}"` : full,
  );
  out = out.replace(BEARER, (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(tokenShapesPattern(), (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(AWS_ACCESS_KEY, REDACTED);
  out = out.replace(BASIC_AUTH, (_m, head: string) => `${head}${REDACTED}`);
  out = out.replace(URL_USERINFO, (_m, head: string, at: string) => `${head}${REDACTED}${at}`);
  out = maskJwts(out);
  out = out.replace(KEY_VALUE, (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`);
  return out;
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

  out = maskPrivateKeys(out);
  return maskShapes(out);
}
